import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtAuthGuard } from 'src/auth/guards/auth.guard';
import { Test } from '@nestjs/testing';
import * as fs from 'fs-extra';
import * as os from 'node:os';
import * as path from 'node:path';
import request from 'supertest';
import { AuditLogService } from 'src/users/services/audit-log.service';
import { BedrockAddonsService } from 'src/bedrock-addons/bedrock-addons.service';
import { DockerComposeService } from 'src/docker-compose/docker-compose.service';
import { ProxyRouterService } from 'src/proxy/proxy-router.service';
import { ProxyService } from 'src/proxy/proxy.service';
import { VelocityRuntimeService } from 'src/proxy/velocity-runtime.service';
import { InstanceSettingsService } from 'src/settings/instance-settings.service';
import { AccessControlService } from 'src/users/services/access-control.service';
import { SettingsService } from 'src/users/services/settings.service';
import { UsersService } from 'src/users/services/users.service';
import { VanillaTweaksService } from 'src/vanilla-tweaks/vanilla-tweaks.service';
import { BedrockWorldsService } from './bedrock-worlds.service';
import { ServerManagementController } from './server-management.controller';
import { ServerManagementService } from './server-management.service';
import { ServerStatusEventsService } from './server-status-events.service';

// The object behind the `fs` namespace, which cannot be spied on itself.
const realFs = jest.requireActual('fs-extra');
const BEHAVIOR = '11111111-1111-4111-8111-111111111111';
const RESOURCE = '22222222-2222-4222-8222-222222222222';
const HAND = { pack_id: '33333333-3333-4333-8333-333333333333', version: [2, 0, 0], subpack: 'hd' };
const managed = (uuid: string) => ({ pack_id: uuid, version: [1, 0, 0] });

describe('Bedrock world switch and add-ons', () => {
  let serversDir: string;
  let app: INestApplication;
  let docker: { getServerConfig: jest.Mock; updateServerConfig: jest.Mock };
  let server: { getServerStatus: jest.Mock; restartServer: jest.Mock };
  let config: Record<string, unknown>;

  const mcData = (...parts: string[]) => path.join(serversDir, 'kid', 'mc-data', ...parts);
  const worldFile = (world: string, kind: 'behavior' | 'resource') => mcData('worlds', world, `world_${kind}_packs.json`);
  const select = (worldLevelName: string) => request(app.getHttpServer()).put('/servers/kid/worlds/select').send({ worldSource: '', worldLevelName });

  async function writeRegistry(enabled: boolean) {
    const addonDir = path.join(serversDir, 'kid', 'addons');
    await fs.outputJson(path.join(addonDir, 'extracted', 'a1', 'behavior_packs', BEHAVIOR, 'manifest.json'), {});
    await fs.outputJson(path.join(addonDir, 'extracted', 'a1', 'resource_packs', RESOURCE, 'manifest.json'), {});
    await fs.outputJson(path.join(addonDir, 'registry.json'), {
      addons: [
        {
          id: 'a1',
          enabled,
          packs: [
            { uuid: BEHAVIOR, version: [1, 0, 0], kind: 'behavior', relativePath: `behavior_packs/${BEHAVIOR}` },
            { uuid: RESOURCE, version: [1, 0, 0], kind: 'resource', relativePath: `resource_packs/${RESOURCE}` },
          ],
        },
      ],
    });
  }

  beforeEach(async () => {
    serversDir = await fs.mkdtemp(path.join(os.tmpdir(), 'minepanel-switch-addons-'));
    for (const world of ['castle', 'island']) await fs.outputFile(mcData('worlds', world, 'level.dat'), '');
    // The container rewrites this only when it starts, so during a switch it still names the old world.
    await fs.outputFile(mcData('server.properties'), 'level-name=castle\n');

    config = { id: 'kid', edition: 'BEDROCK', worldLevelName: 'castle' };
    docker = {
      getServerConfig: jest.fn(async () => config),
      updateServerConfig: jest.fn(async (_id, next) => (config = { ...config, ...next })),
    };
    server = { getServerStatus: jest.fn().mockResolvedValue('running'), restartServer: jest.fn().mockResolvedValue(true) };

    const module = await Test.createTestingModule({
      controllers: [ServerManagementController],
      providers: [
        BedrockWorldsService,
        BedrockAddonsService,
        // Server access and nothing else: no file rights.
        AccessControlService,
        { provide: UsersService, useValue: { getRequestUser: async () => ({ id: 7, username: 'kid', role: 'USER', permissions: {}, serverAccess: ['kid'] }) } },
        { provide: ConfigService, useValue: { get: (key: string) => (key === 'serversDir' ? serversDir : undefined) } },
        { provide: DockerComposeService, useValue: docker },
        { provide: ServerManagementService, useValue: server },
        { provide: InstanceSettingsService, useValue: { getComposeEdge: async () => false } },
        { provide: AuditLogService, useValue: { record: jest.fn() } },
        { provide: SettingsService, useValue: {} },
        { provide: ProxyService, useValue: {} },
        { provide: ProxyRouterService, useValue: {} },
        { provide: VelocityRuntimeService, useValue: {} },
        { provide: VanillaTweaksService, useValue: {} },
        { provide: ServerStatusEventsService, useValue: {} },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    await fs.remove(serversDir);
  });

  it('gives the new world the enabled add-ons before the restart', async () => {
    await writeRegistry(true);
    let atRestart: unknown;
    server.restartServer.mockImplementation(async () => {
      atRestart = await fs.readJson(worldFile('island', 'behavior'));
      return true;
    });

    await select('island').expect(200);

    expect(atRestart).toEqual([managed(BEHAVIOR)]);
    expect(await fs.readJson(worldFile('island', 'resource'))).toEqual([managed(RESOURCE)]);
    expect(await fs.pathExists(mcData('behavior_packs', BEHAVIOR, 'manifest.json'))).toBe(true);
    expect(await fs.pathExists(mcData('resource_packs', RESOURCE, 'manifest.json'))).toBe(true);
    expect(await fs.pathExists(worldFile('castle', 'behavior'))).toBe(false);
  });

  it('writes nothing into the world of a server with no add-ons', async () => {
    const res = await select('island').expect(200);

    expect(res.body).toMatchObject({ success: true, restarted: true });
    expect(await fs.readdir(mcData('worlds', 'island'))).toEqual(['level.dat']);
    expect(await fs.pathExists(mcData('behavior_packs'))).toBe(false);
  });

  it('keeps each world correct when switching back and forth, and keeps packs added by hand', async () => {
    await fs.outputJson(worldFile('castle', 'behavior'), [HAND]);
    await writeRegistry(true);

    await select('island').expect(200);
    await select('castle').expect(200);
    expect(await fs.readJson(worldFile('castle', 'behavior'))).toEqual([managed(BEHAVIOR), HAND]);
    expect(await fs.readJson(worldFile('island', 'behavior'))).toEqual([managed(BEHAVIOR)]);

    // An add-on disabled since leaves a world when that world is next selected.
    await writeRegistry(false);
    await select('island').expect(200);
    expect(await fs.readJson(worldFile('island', 'behavior'))).toEqual([]);
    await select('castle').expect(200);
    expect(await fs.readJson(worldFile('castle', 'behavior'))).toEqual([HAND]);
  });

  // castle has the add-on and is selected; returns a check that a refused switch touched none of it.
  async function playingCastle() {
    await writeRegistry(true);
    await select('castle').expect(200);
    await fs.outputFile(mcData('behavior_packs', BEHAVIOR, 'played'), '');
    docker.updateServerConfig.mockClear();
    server.restartServer.mockClear();
    const castle = await fs.readJson(worldFile('castle', 'behavior'));

    return async () => {
      expect(await fs.pathExists(mcData('behavior_packs', BEHAVIOR, 'played'))).toBe(true);
      expect(await fs.pathExists(mcData('resource_packs', RESOURCE, 'manifest.json'))).toBe(true);
      expect(await fs.readJson(worldFile('castle', 'behavior'))).toEqual(castle);
      expect(await fs.pathExists(worldFile('island', 'resource'))).toBe(false);
      expect((await fs.readdir(mcData())).sort()).toEqual(['behavior_packs', 'resource_packs', 'server.properties', 'worlds']);
      expect(docker.updateServerConfig).not.toHaveBeenCalled();
      expect(server.restartServer).not.toHaveBeenCalled();
    };
  }

  // The behavior pack is good and comes first; only the second source is broken.
  it('does not switch, and keeps the old packs, when a source pack is missing', async () => {
    const untouched = await playingCastle();
    await fs.remove(path.join(serversDir, 'kid', 'addons', 'extracted', 'a1', 'resource_packs'));

    const res = await select('island').expect(500);

    expect(res.body.message).toBe('Could not apply the add-ons, so the world was not switched');
    await untouched();
  });

  it('does not switch, and keeps the old packs, when the disk fills while staging', async () => {
    const untouched = await playingCastle();
    const copy = realFs.copy;
    const spy = jest.spyOn(realFs, 'copy').mockImplementation((async (from: string, to: string) => {
      if (from.includes('resource_packs')) throw new Error('ENOSPC');
      return copy(from, to);
    }) as never);

    await select('island').expect(500);

    spy.mockRestore();
    await untouched();
  });

  it('puts everything back when a file cannot be moved into place', async () => {
    const untouched = await playingCastle();
    const rename = realFs.rename;
    const spy = jest.spyOn(realFs, 'rename').mockImplementation((async (from: string, to: string) => {
      // The last move of all: both packs are already swapped by then.
      if (to.endsWith(path.join('island', 'world_resource_packs.json'))) throw new Error('EIO');
      return rename(from, to);
    }) as never);

    await select('island').expect(500);

    spy.mockRestore();
    await untouched();
  });

  it.each([
    ['is not JSON', '{"addons": ['],
    ['has no list of add-ons', '{}'],
  ])('does not switch when the add-on list %s', async (_case, content) => {
    const untouched = await playingCastle();
    await fs.writeFile(path.join(serversDir, 'kid', 'addons', 'registry.json'), content);

    const res = await select('island').expect(500);

    expect(res.body.message).toBe('The add-on list of this server cannot be read, so the world was not switched');
    await untouched();
  });

  it('does not write through a link planted in the new world', async () => {
    const untouched = await playingCastle();
    const outside = path.join(serversDir, 'outside.json');
    await fs.outputJson(outside, []);
    await fs.symlink(outside, worldFile('island', 'behavior'));

    await select('island').expect(500);

    expect(await fs.readJson(outside)).toEqual([]);
    await untouched();
  });
});
