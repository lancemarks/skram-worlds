import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import AdmZip from 'adm-zip';
import { JwtAuthGuard } from 'src/auth/guards/auth.guard';
import { Test } from '@nestjs/testing';
import * as fs from 'fs-extra';
import * as os from 'node:os';
import * as path from 'node:path';
import request from 'supertest';
import { AuditLogService } from 'src/users/services/audit-log.service';
import { BedrockAddonsController } from 'src/bedrock-addons/bedrock-addons.controller';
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

const MECHS = '11111111-1111-4111-8111-111111111111';
const MECHS_LOOK = '22222222-2222-4222-8222-222222222222';
const DOGS = '44444444-4444-4444-8444-444444444444';
// A Marketplace pack: on no shelf, and with keys the panel knows nothing about.
const HAND = { pack_id: '33333333-3333-4333-8333-333333333333', version: [2, 0, 0], subpack: 'hd', pack_name: 'Bought' };
const named = (uuid: string, version = [1, 0, 0]) => ({ pack_id: uuid, version });

const manifest = (uuid: string, type: 'data' | 'resources', version = [1, 0, 0]) => JSON.stringify({ header: { name: uuid, uuid, version }, modules: [{ type }] });
const archive = (packs: Record<string, string>) => {
  const zip = new AdmZip();
  for (const [folder, content] of Object.entries(packs)) zip.addFile(`${folder}/manifest.json`, Buffer.from(content));
  return zip.toBuffer();
};
const mechs = () => archive({ bp: manifest(MECHS, 'data'), rp: manifest(MECHS_LOOK, 'resources') });

describe('Bedrock add-ons per world', () => {
  let serversDir: string;
  let app: INestApplication;
  let docker: { getServerConfig: jest.Mock; updateServerConfig: jest.Mock };
  let server: { getServerStatus: jest.Mock; restartServer: jest.Mock };
  let config: Record<string, unknown>;

  const serverDir = (...parts: string[]) => path.join(serversDir, 'kid', ...parts);
  const mcData = (...parts: string[]) => serverDir('mc-data', ...parts);
  const listFile = (world: string, kind: 'behavior' | 'resource') => mcData('worlds', world, `world_${kind}_packs.json`);
  const http = () => request(app.getHttpServer());
  const select = (worldLevelName: string) => http().put('/servers/kid/worlds/select').send({ worldSource: '', worldLevelName }).expect(200);
  const list = async (world?: string) => (await http().get('/bedrock-addons/kid').query(world ? { world } : {}).expect(200)).body;
  const upload = async (buffer: Buffer, name = 'mechs.mcaddon'): Promise<string> => (await http().post('/bedrock-addons/kid/upload').attach('file', buffer, name).expect(201)).body.addon.id;
  const turn = (id: string, action: 'enable' | 'disable', world?: string) => http().post(`/bedrock-addons/kid/${id}/${action}`).send(world ? { world } : {});

  // Every file under mc-data with its content, so "unchanged" means byte for byte.
  async function snapshot(under = 'worlds'): Promise<Record<string, string>> {
    const files: Record<string, string> = {};
    for (const name of (await fs.readdir(mcData(under), { recursive: true })) as string[]) {
      const file = mcData(under, name);
      if ((await fs.lstat(file)).isFile()) files[name] = await fs.readFile(file, 'utf8');
    }
    return files;
  }
  const folders = async (kind: 'behavior' | 'resource') => (await fs.readdir(mcData(`${kind}_packs`)).catch(() => [])).sort();

  beforeEach(async () => {
    serversDir = await fs.mkdtemp(path.join(os.tmpdir(), 'minepanel-addons-per-world-'));
    for (const world of ['castle', 'island']) await fs.outputFile(mcData('worlds', world, 'level.dat'), '');
    // The container rewrites this only when it starts, so after a switch it still names the old world.
    await fs.outputFile(mcData('server.properties'), 'level-name=castle\n');

    config = { id: 'kid', edition: 'BEDROCK', worldLevelName: 'castle' };
    docker = {
      getServerConfig: jest.fn(async () => config),
      updateServerConfig: jest.fn(async (_id, next) => (config = { ...config, ...next })),
    };
    server = { getServerStatus: jest.fn().mockResolvedValue('running'), restartServer: jest.fn().mockResolvedValue(true) };

    const module = await Test.createTestingModule({
      controllers: [ServerManagementController, BedrockAddonsController],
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

  it('switching the live world leaves every world’s pack lists byte-identical', async () => {
    const id = await upload(mechs());
    await fs.outputFile(listFile('castle', 'behavior'), `[ ${JSON.stringify(HAND)} ]`);
    await turn(id, 'enable', 'island').expect(201);
    const before = await snapshot();
    const top = (await fs.readdir(mcData())).sort();

    for (const world of ['island', 'castle', 'island', 'castle']) await select(world);

    expect(await snapshot()).toEqual(before);
    expect((await fs.readdir(mcData())).sort()).toEqual(top);
    expect((await list('island')).addons[0]).toMatchObject({ on: true, usedIn: ['island'] });
  });

  it('turns an add-on on and off for one world only, and keeps packs that are on no shelf', async () => {
    const id = await upload(mechs());
    for (const world of ['castle', 'island']) await fs.outputJson(listFile(world, 'behavior'), [HAND]);
    const castle = await fs.readFile(listFile('castle', 'behavior'), 'utf8');

    const on = await turn(id, 'enable', 'island').expect(201);

    expect(on.body).toMatchObject({ success: true, levelName: 'island', restartNeeded: false });
    expect(await fs.readJson(listFile('island', 'behavior'))).toEqual([named(MECHS), HAND]);
    expect(await fs.readJson(listFile('island', 'resource'))).toEqual([named(MECHS_LOOK)]);
    expect(await fs.readFile(listFile('castle', 'behavior'), 'utf8')).toBe(castle);
    expect(await fs.pathExists(listFile('castle', 'resource'))).toBe(false);
    expect((await fs.readdir(mcData('worlds', 'island'))).sort()).toEqual(['level.dat', 'world_behavior_packs.json', 'world_resource_packs.json']);

    await turn(id, 'disable', 'island').expect(201);
    expect(await fs.readJson(listFile('island', 'behavior'))).toEqual([HAND]);
    expect(await fs.readJson(listFile('island', 'resource'))).toEqual([]);
    // The files stay: they belong to the shelf, not to a world.
    expect(await folders('behavior')).toEqual([MECHS]);
  });

  it('changes the live world when no world is named, and says a running server needs a restart', async () => {
    const id = await upload(mechs());

    const res = await turn(id, 'enable').expect(201);

    expect(res.body).toMatchObject({ levelName: 'castle', restartNeeded: true });
    expect(await fs.readJson(listFile('castle', 'behavior'))).toEqual([named(MECHS)]);
    expect(server.restartServer).not.toHaveBeenCalled();
    server.getServerStatus.mockResolvedValue('stopped');
    expect((await turn(id, 'disable').expect(201)).body.restartNeeded).toBe(false);
  });

  it.each(['nowhere', '..', '../castle', ''])('refuses a world named "%s" that the server does not have', async (world) => {
    const id = await upload(mechs());
    await http().post(`/bedrock-addons/kid/${id}/enable`).send({ world }).expect(404);
    expect(await fs.readdir(mcData('worlds'))).toEqual(['castle', 'island']);
  });

  it.each([
    ['is not JSON', '[ {'],
    ['is not a list', '{}'],
  ])('leaves a world alone when one of its lists %s', async (_case, content) => {
    const id = await upload(mechs());
    await fs.outputFile(listFile('island', 'resource'), content);
    const before = await snapshot();

    await turn(id, 'enable', 'island').expect(409);

    expect(await snapshot()).toEqual(before);
    expect(await list('island')).toMatchObject({ readable: false, addons: [{ on: false }] });
  });

  it('does not write through a link planted in a world', async () => {
    const id = await upload(mechs());
    const outside = path.join(serversDir, 'outside.json');
    await fs.outputJson(outside, []);
    await fs.symlink(outside, listFile('island', 'behavior'));

    await turn(id, 'enable', 'island').expect(409);

    expect(await fs.readJson(outside)).toEqual([]);
    expect(await fs.pathExists(listFile('island', 'resource'))).toBe(false);
  });

  it('keeps both lists as they were when the second cannot be put in place', async () => {
    const id = await upload(mechs());
    const realFs = jest.requireActual('fs-extra');
    const rename = realFs.rename;
    await fs.outputJson(listFile('island', 'behavior'), [HAND]);
    const spy = jest.spyOn(realFs, 'rename').mockImplementation((async (from: string, to: string) => {
      if (to.endsWith('world_behavior_packs.json')) throw new Error('EIO');
      return rename(from, to);
    }) as never);

    await turn(id, 'enable', 'island').expect(500);

    spy.mockRestore();
    expect((await fs.readdir(mcData('worlds', 'island'))).sort()).toEqual(['level.dat', 'world_behavior_packs.json']);
    expect(await fs.readJson(listFile('island', 'behavior'))).toEqual([HAND]);
  });

  it('places an add-on’s files at install and names a newer shelf version when turned on', async () => {
    await fs.outputJson(listFile('island', 'behavior'), [named(MECHS, [0, 9, 0])]);
    const id = await upload(mechs());

    expect(await folders('behavior')).toEqual([MECHS]);
    expect(await folders('resource')).toEqual([MECHS_LOOK]);
    await turn(id, 'enable', 'island').expect(201);
    expect(await fs.readJson(listFile('island', 'behavior'))).toEqual([named(MECHS)]);
  });

  it('uses a copy added by hand of the same version instead of adding a second one, and never deletes it', async () => {
    // Comments are fine by Bedrock, and the folder is named after the download.
    await fs.outputFile(mcData('behavior_packs', 'Downloaded Pack', 'manifest.json'), `// by hand\n${manifest(MECHS, 'data')}`);
    const id = await upload(mechs());

    expect(await folders('behavior')).toEqual(['Downloaded Pack']);
    expect(await folders('resource')).toEqual([MECHS_LOOK]);
    await turn(id, 'enable', 'island').expect(201);
    expect(await fs.readJson(listFile('island', 'behavior'))).toEqual([named(MECHS)]);

    await http().delete(`/bedrock-addons/kid/${id}?confirm=true&worlds=island`).expect(200);
    expect(await folders('behavior')).toEqual(['Downloaded Pack']);
    expect(await folders('resource')).toEqual([]);
  });

  it('installs its own files beside a copy added by hand of another version', async () => {
    await fs.outputFile(mcData('behavior_packs', 'Downloaded Pack 1.1.2', 'manifest.json'), manifest(MECHS, 'data', [1, 1, 2]));
    await fs.outputJson(listFile('castle', 'behavior'), [named(MECHS, [1, 1, 2])]);
    const id = await upload(mechs());

    expect(await folders('behavior')).toEqual([MECHS, 'Downloaded Pack 1.1.2']);
    expect((await list('castle')).addons[0].on).toBe(false);
    await turn(id, 'enable', 'island').expect(201);
    expect(await fs.readJson(listFile('island', 'behavior'))).toEqual([named(MECHS)]);

    await http().delete(`/bedrock-addons/kid/${id}?confirm=true&worlds=island`).expect(200);
    expect(await folders('behavior')).toEqual(['Downloaded Pack 1.1.2']);
    expect(await fs.readJson(listFile('castle', 'behavior'))).toEqual([named(MECHS, [1, 1, 2])]);
  });

  it('keeps one folder per version when two add-ons share a pack, until the last one is removed', async () => {
    const first = await upload(mechs());
    const second = await upload(mechs(), 'again.mcaddon');
    const newer = await upload(archive({ bp: manifest(MECHS, 'data', [2, 0, 0]) }), 'newer.mcaddon');
    expect(await folders('behavior')).toEqual([MECHS, `${MECHS}_2.0.0`]);

    await http().delete(`/bedrock-addons/kid/${first}`).expect(200);
    expect(await folders('behavior')).toEqual([MECHS, `${MECHS}_2.0.0`]);
    await http().delete(`/bedrock-addons/kid/${second}`).expect(200);
    expect(await folders('behavior')).toEqual([`${MECHS}_2.0.0`]);
    await http().delete(`/bedrock-addons/kid/${newer}`).expect(200);
    expect(await folders('behavior')).toEqual([]);
  });

  it('says which worlds use an add-on before removing it, and removes it from them on confirmation', async () => {
    const id = await upload(mechs());
    const dogs = await upload(archive({ bp: manifest(DOGS, 'data') }), 'dogs.mcpack');
    await fs.outputJson(listFile('island', 'behavior'), [HAND]);
    await turn(id, 'enable', 'island').expect(201);
    await turn(dogs, 'enable', 'castle').expect(201);
    const before = await snapshot();

    const asked = await http().delete(`/bedrock-addons/kid/${id}`).expect(200);

    expect(asked.body).toMatchObject({ success: false, usedIn: ['island'] });
    expect(await snapshot()).toEqual(before);
    expect((await list()).addons).toHaveLength(2);

    await http().delete(`/bedrock-addons/kid/${id}?confirm=true&worlds=island`).expect(200);
    expect(await fs.readJson(listFile('island', 'behavior'))).toEqual([HAND]);
    expect(await fs.readJson(listFile('island', 'resource'))).toEqual([]);
    expect(await fs.readFile(listFile('castle', 'behavior'), 'utf8')).toBe(before[path.join('castle', 'world_behavior_packs.json')]);
    expect(await folders('behavior')).toEqual([DOGS]);
    expect((await list()).addons.map((addon: { id: string }) => addon.id)).toEqual([dogs]);
  });

  it('lists the chosen world, live first, without writing anything', async () => {
    const id = await upload(mechs());
    await turn(id, 'enable', 'island').expect(201);
    config.worldLevelName = 'island';
    await fs.remove(mcData('behavior_packs'));
    const before = await snapshot('.');

    expect(await list()).toMatchObject({ levelName: 'island', world: 'island', worlds: ['island', 'castle'], addons: [{ on: true, usedIn: ['island'] }] });
    expect(await list('castle')).toMatchObject({ world: 'castle', readable: true, addons: [{ on: false }] });
    expect(await snapshot('.')).toEqual(before);
    expect(await fs.pathExists(mcData('behavior_packs'))).toBe(false);
  });

  const remove = (id: string, ...shown: string[]) => http().delete(`/bedrock-addons/kid/${id}`).query(shown.length ? `confirm=true&${shown.map((world) => `worlds=${world}`).join('&')}` : '');
  const behaviorPack = (version: number[]) => archive({ bp: manifest(MECHS, 'data', version) });

  describe('two versions of one add-on', () => {
    let one: string;
    let two: string;

    beforeEach(async () => {
      one = await upload(behaviorPack([1, 0, 0]), 'one.mcaddon');
      await turn(one, 'enable', 'island').expect(201);
      two = await upload(behaviorPack([2, 0, 0]), 'two.mcaddon');
    });

    it('is on only in the worlds that name its own version', async () => {
      expect((await list('island')).addons).toMatchObject([
        { id: one, on: true, usedIn: ['island'], removedFrom: ['island'] },
        { id: two, on: false, usedIn: [], removedFrom: [] },
      ]);
    });

    it('turning on the other version replaces the entry', async () => {
      await turn(two, 'enable', 'island').expect(201);

      expect(await fs.readJson(listFile('island', 'behavior'))).toEqual([named(MECHS, [2, 0, 0])]);
    });

    it('deleting one names and changes only the worlds on its version', async () => {
      await turn(two, 'enable', 'castle').expect(201);
      const castle = await fs.readFile(listFile('castle', 'behavior'), 'utf8');

      expect((await remove(one).expect(200)).body).toMatchObject({ success: false, usedIn: ['island'] });
      await remove(one, 'island').expect(200);

      expect(await fs.readJson(listFile('island', 'behavior'))).toEqual([]);
      expect(await fs.readFile(listFile('castle', 'behavior'), 'utf8')).toBe(castle);
      expect(await folders('behavior')).toEqual([`${MECHS}_2.0.0`]);
    });
  });

  describe('deleting from the shelf', () => {
    it('names a world that uses half of the add-on', async () => {
      const id = await upload(mechs());
      await fs.outputJson(listFile('island', 'behavior'), [named(MECHS)]);

      expect((await list()).addons[0]).toMatchObject({ usedIn: [], removedFrom: ['island'] });
      expect((await remove(id).expect(200)).body).toMatchObject({ success: false, usedIn: ['island'] });
    });

    it('refuses when a world the person was not shown uses it by now, with the new list', async () => {
      const id = await upload(mechs());
      await turn(id, 'enable', 'island').expect(201);
      await turn(id, 'enable', 'castle').expect(201);
      const before = await snapshot('.');

      const refused = await remove(id, 'island').expect(409);

      expect(refused.body.usedIn).toEqual(['castle', 'island']);
      expect((await http().delete(`/bedrock-addons/kid/${id}?confirm=true`).expect(409)).body.usedIn).toEqual(['castle', 'island']);
      expect(await snapshot('.')).toEqual(before);
      await remove(id, 'island', 'castle').expect(200);
      expect((await list()).addons).toEqual([]);
    });

    it('removes nothing while a world’s list cannot be read, and names that world', async () => {
      const id = await upload(mechs());
      await turn(id, 'enable', 'castle').expect(201);
      await fs.outputFile(listFile('island', 'behavior'), '[ {');
      const before = await snapshot('.');
      const shelf = await fs.readFile(serverDir('addons', 'registry.json'), 'utf8');

      for (const shown of [[], ['castle']]) {
        expect((await remove(id, ...shown).expect(409)).body.message).toContain('"island"');
      }

      expect(await snapshot('.')).toEqual(before);
      expect(await fs.readFile(serverDir('addons', 'registry.json'), 'utf8')).toBe(shelf);
    });

    it('reads a list with comments, like the game does', async () => {
      const id = await upload(mechs());
      await fs.outputFile(listFile('island', 'behavior'), `// kept by hand\n[{ "pack_id": "${MECHS}", /* v */ "version": [1, 0, 0] }]`);

      expect((await remove(id).expect(200)).body.usedIn).toEqual(['island']);
    });
  });

  describe('a pack the world carries inside', () => {
    const carry = async (version = [1, 0, 0]) => {
      await fs.outputFile(mcData('worlds', 'island', 'behavior_packs', 'bp0', 'manifest.json'), manifest(MECHS, 'data', version));
      await fs.outputFile(mcData('worlds', 'island', 'resource_packs', 'rp0', 'manifest.json'), manifest(MECHS_LOOK, 'resources', version));
      await fs.outputJson(listFile('island', 'behavior'), [named(MECHS, version)]);
      await fs.outputJson(listFile('island', 'resource'), [named(MECHS_LOOK, version)]);
    };

    it('reads as part of that world and cannot be turned off there', async () => {
      await carry();
      const id = await upload(mechs());
      const before = await snapshot();

      expect((await list('island')).addons[0]).toMatchObject({ on: true, fromWorld: 'same', usedIn: ['island'], removedFrom: [] });
      expect((await turn(id, 'disable', 'island').expect(409)).body.message).toContain('part of');
      expect(await snapshot()).toEqual(before);
    });

    it('stays when the shelf copy is deleted, and that world is not named', async () => {
      await carry();
      const id = await upload(mechs());
      await turn(id, 'enable', 'castle').expect(201);
      const island = await snapshot('worlds/island');

      expect((await remove(id).expect(200)).body.usedIn).toEqual(['castle']);
      await remove(id, 'castle').expect(200);

      expect(await snapshot('worlds/island')).toEqual(island);
    });

    it('is not replaced by another version from the shelf', async () => {
      await carry();
      const id = await upload(behaviorPack([2, 0, 0]));
      const before = await snapshot();

      expect((await list('island')).addons[0]).toMatchObject({ on: false, fromWorld: 'other' });
      await turn(id, 'enable', 'island').expect(409);
      expect(await snapshot()).toEqual(before);
    });
  });

  describe('a registry from before add-ons were per world', () => {
    const old = (id: string, enabled: boolean, uuid: string) => ({
      id,
      name: id,
      enabled,
      downloadPath: `downloads/${id}.mcaddon`,
      packs: [{ uuid, version: [1, 0, 0], kind: 'behavior', name: id, relativePath: `behavior_packs/${uuid}` }],
    });
    const registryFile = () => serverDir('addons', 'registry.json');
    const start = () => app.get(BedrockAddonsService).onApplicationBootstrap();

    beforeEach(async () => {
      for (const [id, uuid] of [['on', MECHS], ['off', DOGS]]) {
        await fs.outputFile(serverDir('addons', 'extracted', id, 'behavior_packs', uuid, 'manifest.json'), manifest(uuid, 'data'));
      }
      await fs.outputJson(registryFile(), { addons: [old('on', true, MECHS), old('off', false, DOGS)] });
      // What the old panel left: its copy of the enabled add-on, named in one of the worlds.
      await fs.outputFile(mcData('behavior_packs', MECHS, 'manifest.json'), manifest(MECHS, 'data'));
      await fs.outputJson(listFile('island', 'behavior'), [named(MECHS), HAND]);
    });

    it('can be listed as it is', async () => {
      expect((await list('island')).addons).toMatchObject([{ id: 'on', on: true }, { id: 'off', on: false }]);
      expect((await fs.readJson(registryFile())).version).toBeUndefined();
    });

    it('is moved once: no world changes, every shelf add-on gets its files and the flag goes', async () => {
      const worlds = await snapshot();

      await start();

      const registry = await fs.readJson(registryFile());
      expect(registry.version).toBe(2);
      expect(registry.addons.map((addon: object) => 'enabled' in addon)).toEqual([false, false]);
      expect(await folders('behavior')).toEqual([MECHS, DOGS]);
      expect(await snapshot()).toEqual(worlds);
      // Enabled, but the live world does not name it: left off.
      expect((await list('castle')).addons).toMatchObject([{ on: false }, { on: false }]);

      const bytes = await fs.readFile(registryFile(), 'utf8');
      await start();
      expect(await fs.readFile(registryFile(), 'utf8')).toBe(bytes);
    });

    it('tries again for files it could not place', async () => {
      await fs.remove(serverDir('addons', 'extracted', 'off'));
      await start();
      expect((await fs.readJson(registryFile())).version).toBeUndefined();

      await fs.outputFile(serverDir('addons', 'extracted', 'off', 'behavior_packs', DOGS, 'manifest.json'), manifest(DOGS, 'data'));
      await start();
      expect((await fs.readJson(registryFile())).version).toBe(2);
      expect(await folders('behavior')).toEqual([MECHS, DOGS]);
    });

    it('takes a disabled add-on’s folder for one added by hand', async () => {
      await fs.outputFile(mcData('behavior_packs', DOGS, 'manifest.json'), manifest(DOGS, 'data'));
      await start();

      await http().delete('/bedrock-addons/kid/off').expect(200);
      expect(await folders('behavior')).toEqual([MECHS, DOGS]);
    });
  });
});
