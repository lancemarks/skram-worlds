import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import AdmZip from 'adm-zip';
import * as fs from 'fs-extra';
import { randomBytes } from 'node:crypto';
import * as os from 'node:os';
import * as path from 'node:path';
import request from 'supertest';
import { ApiTokensService } from 'src/auth/api-tokens.service';
import { DockerComposeService } from 'src/docker-compose/docker-compose.service';
import { AccessControlService } from 'src/users/services/access-control.service';
import { AuditLogService } from 'src/users/services/audit-log.service';
import { UsersService } from 'src/users/services/users.service';
import { BedrockExportController } from './bedrock-export.controller';
import { BedrockExportService } from './bedrock-export.service';
import { MAX_WORLD_ENTRY_SIZE } from './bedrock-worlds.limits';
import { BedrockWorldsService } from './bedrock-worlds.service';
import { ServerManagementService } from './server-management.service';

const MECHS = '11111111-1111-4111-8111-111111111111';
const LOOK = '22222222-2222-4222-8222-222222222222';
const HAND = '33333333-3333-4333-8333-333333333333';
const BOUGHT = '44444444-4444-4444-8444-444444444444';
const OWN = '55555555-5555-4555-8555-555555555555';
const manifest = (uuid: string, version = [1, 0, 0]) => JSON.stringify({ header: { uuid, version } });
const log = (...messages: string[]) => ({
  runId: 'run',
  running: true,
  truncated: false,
  logs: messages.map((message) => `2026-12-31T10:00:00.000000000Z [2026-12-31 10:00:00:000 INFO] ${message}`).join('\n'),
});
const quiet = () => log('Server started.');
const steve = () => log('Server started.', 'Player connected: Steve, xuid: 1');

describe('Bedrock world download', () => {
  let serversDir: string;
  let app: INestApplication;
  let calls: string[];
  let status: string;
  let server: { getServerStatus: jest.Mock; stopServer: jest.Mock; startServer: jest.Mock; readPlayerLogWindow: jest.Mock };

  const mcData = (...parts: string[]) => path.join(serversDir, 'kid', 'mc-data', ...parts);
  const inWorld = (world: string, ...parts: string[]) => mcData('worlds', world, ...parts);
  const staging = () => fs.readdir(path.join(serversDir, '.world-exports')).catch(() => [] as string[]);
  const http = () => request(app.getHttpServer());
  const as = (token: string) => ({ Authorization: `Bearer mp_${token}` });
  const start = (world: string, mayStop?: boolean, token = 'family') => http().post('/servers/kid/worlds/exports').set(as(token)).send({ world, mayStop });
  const statusOf = (id: string, token = 'family') => http().get(`/servers/kid/worlds/exports/${id}`).set(as(token));
  const fileOf = (id: string, token = 'family') =>
    http()
      .get(`/servers/kid/worlds/exports/${id}/file`)
      .set(as(token))
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });

  async function settled(id: string) {
    for (let tries = 0; tries < 500; tries++) {
      const { body } = await statusOf(id).expect(200);
      if (body.state !== 'preparing') return body;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error('the export never settled');
  }
  async function download(world: string, mayStop?: boolean): Promise<AdmZip> {
    const { body } = await start(world, mayStop).expect(200);
    expect(await settled(body.id)).toMatchObject({ state: 'ready' });
    return new AdmZip((await fileOf(body.id).expect(200)).body);
  }
  const names = (zip: AdmZip) =>
    zip
      .getEntries()
      .map((entry) => entry.entryName)
      .sort();
  async function eventually(check: () => Promise<unknown>) {
    for (let tries = 0; ; tries++) {
      try {
        return await check();
      } catch (error) {
        if (tries > 300) throw error;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
  }
  // Every file under a folder with its content, so "unchanged" means byte for byte.
  async function snapshot(under: string): Promise<Record<string, string>> {
    const files: Record<string, string> = {};
    for (const name of (await fs.readdir(under, { recursive: true })) as string[]) {
      const file = path.join(under, name);
      if ((await fs.lstat(file)).isFile()) files[name] = await fs.readFile(file, 'utf8');
    }
    return files;
  }

  async function boot() {
    const users = { id: 7, username: 'kid', role: 'USER', permissions: { useApiTokens: true }, serverAccess: ['kid', 'other'] };
    const module = await Test.createTestingModule({
      controllers: [BedrockExportController],
      providers: [
        BedrockExportService,
        BedrockWorldsService,
        AccessControlService,
        // Server access and nothing else: the family token has no file rights.
        { provide: UsersService, useValue: { getRequestUser: (payload) => UsersService.prototype.getRequestUser.call({ getRequiredUserById: async () => users }, payload) } },
        {
          provide: ApiTokensService,
          useValue: { authenticate: async (raw: string) => ({ userId: 7, username: 'kid', role: 'USER', apiToken: { id: 1, admin: false, readOnly: false, permissions: {}, serverAccess: raw === 'mp_family' ? ['kid'] : ['other'] } }) },
        },
        { provide: ConfigService, useValue: { get: (key: string) => (key === 'serversDir' ? serversDir : undefined) } },
        { provide: DockerComposeService, useValue: { getServerConfig: async () => ({ id: 'kid', edition: 'BEDROCK', worldLevelName: 'castle' }) } },
        { provide: ServerManagementService, useValue: server },
        { provide: AuditLogService, useValue: { record: jest.fn() } },
      ],
    }).compile();
    app = module.createNestApplication();
    await app.init();
  }

  beforeEach(async () => {
    serversDir = await fs.mkdtemp(path.join(os.tmpdir(), 'minepanel-world-export-'));
    for (const world of ['castle', 'island']) {
      await fs.outputFile(inWorld(world, 'level.dat'), `level of ${world}`);
      await fs.outputFile(inWorld(world, 'levelname.txt'), world);
      await fs.outputFile(inWorld(world, 'db', '000001.ldb'), 'blocks');
      await fs.outputFile(inWorld(world, 'db', 'LOCK'), '');
    }
    await fs.outputFile(mcData('server.properties'), 'level-name=castle\n');

    calls = [];
    status = 'running';
    server = {
      getServerStatus: jest.fn(async () => status),
      stopServer: jest.fn(async () => (calls.push('stop'), (status = 'stopped'), true)),
      startServer: jest.fn(async () => (calls.push('start'), (status = 'running'), true)),
      readPlayerLogWindow: jest.fn(async () => quiet()),
    };
    await boot();
  });

  afterEach(async () => {
    await app.close();
    await fs.remove(serversDir);
  });

  it('a world that is not live downloads at once, and the server is left alone', async () => {
    await fs.symlink(path.join(serversDir, 'kid'), inWorld('island', 'way-out'));
    await fs.symlink(mcData('server.properties'), inWorld('island', 'a-file-link'));
    const before = await snapshot(inWorld('island'));

    const zip = await download('island');

    expect(names(zip)).toEqual(['db/000001.ldb', 'level.dat', 'levelname.txt']);
    expect(zip.readAsText('level.dat')).toBe('level of island');
    expect(calls).toEqual([]);
    expect(await snapshot(inWorld('island'))).toEqual(before);
  });

  it('the family token can download; a token without that server is refused everywhere', async () => {
    await start('island', false, 'stranger').expect(403);
    const { body } = await start('island').expect(200);
    await settled(body.id);
    await statusOf(body.id, 'stranger').expect(403);
    await fileOf(body.id, 'stranger').expect(403);
    await fileOf(body.id).expect(200);
  });

  it('answers 404 for a world or a download it does not have', async () => {
    await start('nowhere').expect(404);
    await start('../castle').expect(404);
    await statusOf('nothing').expect(404);
    await fileOf('nothing').expect(404);
  });

  it('carries the turned-on add-ons inside the world, at the versions the lists name', async () => {
    await fs.outputFile(mcData('behavior_packs', 'Mech Suits (long name)', 'manifest.json'), manifest(MECHS, [1, 2, 0]));
    await fs.outputFile(mcData('behavior_packs', 'Mech Suits older', 'manifest.json'), manifest(MECHS, [1, 0, 0]));
    await fs.outputFile(mcData('behavior_packs', 'Mech Suits (long name)', 'scripts', 'main.js'), 'mech()');
    await fs.outputFile(mcData('resource_packs', 'looks', 'inner', 'manifest.json'), manifest(LOOK));
    await fs.outputFile(mcData('behavior_packs', 'by-hand', 'manifest.json'), manifest(HAND));
    await fs.outputFile(mcData('behavior_packs', 'not-on', 'manifest.json'), manifest('66666666-6666-4666-8666-666666666666'));
    await fs.outputFile(inWorld('island', 'behavior_packs', 'bp0', 'manifest.json'), manifest(OWN));
    await fs.outputFile(mcData('behavior_packs', 'own-again', 'manifest.json'), manifest(OWN, [9, 0, 0]));
    const bought = { pack_id: BOUGHT, version: [2, 0, 0], pack_name: 'Bought' };
    await fs.outputJson(inWorld('island', 'world_behavior_packs.json'), [{ pack_id: MECHS.toUpperCase(), version: [1, 2, 0], subpack: 'hd' }, { pack_id: HAND, version: [1, 0, 0] }, { pack_id: OWN, version: [1, 0, 0] }, bought]);
    await fs.outputFile(inWorld('island', 'world_resource_packs.json'), `[{"pack_id":"${LOOK}","version":[1,0,0]}]`);
    const before = await snapshot(mcData());

    const zip = await download('island');

    expect(names(zip)).toEqual(['behavior_packs/bp0/manifest.json', 'behavior_packs/bp1/manifest.json', 'behavior_packs/bp1/scripts/main.js', 'behavior_packs/bp2/manifest.json', 'db/000001.ldb', 'level.dat', 'levelname.txt', 'resource_packs/rp0/manifest.json', 'world_behavior_packs.json', 'world_resource_packs.json']);
    expect(JSON.parse(zip.readAsText('behavior_packs/bp1/manifest.json')).header).toEqual({ uuid: MECHS, version: [1, 2, 0] });
    // No list is rewritten.
    expect(zip.readAsText('world_behavior_packs.json')).toBe(before[path.join('worlds', 'island', 'world_behavior_packs.json')]);
    expect(zip.readAsText('world_resource_packs.json')).toBe(`[{"pack_id":"${LOOK}","version":[1,0,0]}]`);
    expect(await snapshot(mcData())).toEqual(before);
  });

  it('holds exactly the versions the lists name, not another one the world carries', async () => {
    await fs.outputFile(inWorld('island', 'behavior_packs', 'old', 'manifest.json'), manifest(MECHS, [1, 0, 0]));
    await fs.outputFile(inWorld('island', 'behavior_packs', 'bundle', 'older', 'manifest.json'), manifest(HAND, [1, 0, 0]));
    await fs.outputFile(mcData('behavior_packs', 'new', 'manifest.json'), manifest(MECHS, [2, 0, 0]));
    await fs.outputFile(mcData('behavior_packs', 'not-named', 'manifest.json'), manifest(HAND, [3, 0, 0]));
    await fs.outputJson(inWorld('island', 'world_behavior_packs.json'), [
      { pack_id: MECHS, version: [2, 0, 0] },
      { pack_id: HAND, version: [2, 0, 0] },
    ]);

    const zip = await download('island');

    expect(names(zip).filter((name) => name.startsWith('behavior_packs/'))).toEqual(['behavior_packs/bp0/manifest.json']);
    expect(JSON.parse(zip.readAsText('behavior_packs/bp0/manifest.json')).header.version).toEqual([2, 0, 0]);
    expect(await fs.pathExists(inWorld('island', 'behavior_packs', 'old'))).toBe(true);
  });

  it('reads a list with comments or a long one, like the game does', async () => {
    await fs.outputFile(mcData('behavior_packs', 'mechs', 'manifest.json'), manifest(MECHS));
    await fs.outputFile(inWorld('island', 'world_behavior_packs.json'), `// by hand\n[{ "pack_id": "${MECHS}", "version": [1, 0, 0] }]${' '.repeat(300 * 1024)}`);

    expect(names(await download('island'))).toContain('behavior_packs/bp0/manifest.json');
  });

  it.each([
    ['is not JSON', '[ {'],
    ['is not a list', '{}'],
    ['is too long to read', `[]${' '.repeat(1024 * 1024)}`],
  ])('fails, and starts the server again, when a list %s', async (_case, content) => {
    await fs.outputFile(inWorld('castle', 'world_resource_packs.json'), content);

    const { body } = await start('castle', true).expect(200);

    expect(await settled(body.id)).toMatchObject({ state: 'failed', reason: 'lists', message: expect.stringContaining('add-on list') });
    expect(calls).toEqual(['stop', 'start']);
    expect(await staging()).toEqual([]);
  });

  it('refuses a file an import would refuse, and starts the server again', async () => {
    await fs.truncate(inWorld('castle', 'db', '000001.ldb'), MAX_WORLD_ENTRY_SIZE + 1);

    const { body } = await start('castle', true).expect(200);

    expect(await settled(body.id)).toMatchObject({ state: 'failed', reason: 'big', message: expect.stringContaining('too big') });
    expect(calls).toEqual(['stop', 'start']);
    expect(await staging()).toEqual([]);
  });

  it('reads nothing through a link where the world keeps its packs', async () => {
    await fs.outputFile(path.join(serversDir, 'outside', 'bp0', 'manifest.json'), manifest(OWN));
    await fs.symlink(path.join(serversDir, 'outside'), inWorld('island', 'behavior_packs'));
    await fs.outputFile(mcData('behavior_packs', 'mechs', 'manifest.json'), manifest(MECHS));
    await fs.outputJson(inWorld('island', 'world_behavior_packs.json'), [{ pack_id: MECHS, version: [1, 0, 0] }]);

    // bp0 is free: the folder outside was never listed.
    expect(names(await download('island'))).toContain('behavior_packs/bp0/manifest.json');
  });

  it('does not believe a huge server.properties about which world is live', async () => {
    await fs.outputFile(mcData('server.properties'), `level-name=elsewhere\n${'#'.repeat(2 * 1024 * 1024)}`);

    // Unknown, so treated as live.
    expect((await start('island').expect(409)).body.reason).toBe('confirm');
  });

  it('import takes the file back as the same world, and finds no pack missing', async () => {
    await fs.outputFile(mcData('behavior_packs', 'mechs', 'manifest.json'), manifest(MECHS));
    await fs.outputJson(inWorld('island', 'world_behavior_packs.json'), [{ pack_id: MECHS, version: [1, 0, 0] }]);
    const { body } = await start('island').expect(200);
    await settled(body.id);
    const archive = path.join(serversDir, 'trip.mcworld');
    await fs.writeFile(archive, (await fileOf(body.id).expect(200)).body);
    // A device, or a server, that never saw the add-on.
    await fs.remove(mcData('behavior_packs'));

    const imported = await app.get(BedrockWorldsService).importArchive('kid', 'trip.mcworld', archive);

    expect(imported).toEqual({ name: 'island (2)', levelName: 'island (2)', displayName: 'island', selected: false });
    expect(await snapshot(inWorld('island (2)'))).toMatchObject({ 'level.dat': 'level of island', 'db/000001.ldb': 'blocks', [path.join('behavior_packs', 'bp0', 'manifest.json')]: manifest(MECHS) });
  });

  it('names the file after the world, whatever is in the name', async () => {
    await fs.outputFile(inWorld('island', 'levelname.txt'), '§aMia\'s "Ciudad" 🏰 año/2');

    const { body } = await start('island').expect(200);
    expect((await settled(body.id)).fileName).toBe('Mia\'s "Ciudad" 🏰 año2.mcworld');
    const res = await fileOf(body.id).expect(200);

    expect(res.headers['content-type']).toBe('application/octet-stream');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="Mia's _Ciudad_ __ a_o2.mcworld"; filename*=UTF-8''Mia%27s%20%22Ciudad%22%20%F0%9F%8F%B0%20a%C3%B1o2.mcworld`);
  });

  it('refuses the live world while someone is on it, and names them', async () => {
    server.readPlayerLogWindow.mockResolvedValue(steve());

    const res = await start('castle', true).expect(409);

    expect(res.body).toMatchObject({ reason: 'players', players: ['Steve'] });
    expect(calls).toEqual([]);
    expect(await staging()).toEqual([]);
    expect(server.readPlayerLogWindow.mock.calls[0][1]).toEqual(new Date(0));
  });

  it.each<[string, unknown]>([
    ['the log cannot be read', null],
    ['the log was cut short', { ...quiet(), truncated: true }],
    ['the log does not reach back to the start', log('Player disconnected: Steve, xuid: 1')],
  ])('leaves the server running when %s', async (_case, window) => {
    server.readPlayerLogWindow.mockResolvedValue(window);

    const res = await start('castle', true).expect(409);

    expect(res.body.reason).toBe('unknown');
    expect(calls).toEqual([]);
  });

  it.each([
    ['starting', 'starting'],
    ['not_found', 'unknown'],
  ])('copies nothing from a live world while the server is %s', async (state, reason) => {
    status = state;

    expect((await start('castle', true).expect(409)).body.reason).toBe(reason);
    expect(calls).toEqual([]);
  });

  it('asks before it stops the server, then stops, packs and starts it on the same world', async () => {
    expect((await start('castle').expect(409)).body.reason).toBe('confirm');
    expect(calls).toEqual([]);

    const zip = await download('castle', true);

    expect(zip.readAsText('level.dat')).toBe('level of castle');
    expect(calls).toEqual(['stop', 'start']);
    expect(server.stopServer).toHaveBeenCalledWith('kid');
    expect(server.startServer).toHaveBeenCalledWith('kid');
    expect(status).toBe('running');
  });

  it('counts the world the server is still running as live, before a restart moves it on', async () => {
    await fs.outputFile(mcData('server.properties'), 'level-name=island\n');

    expect((await start('island').expect(409)).body.reason).toBe('confirm');
  });

  it('copies the live world of a stopped server and leaves it stopped', async () => {
    status = 'stopped';

    await download('castle');

    expect(calls).toEqual([]);
  });

  it('checks again right before the stop', async () => {
    server.readPlayerLogWindow.mockResolvedValueOnce(quiet()).mockResolvedValue(steve());

    const { body } = await start('castle', true).expect(200);

    expect(await settled(body.id)).toMatchObject({ state: 'failed', reason: 'players', players: ['Steve'] });
    expect(calls).toEqual([]);
    expect(await staging()).toEqual([]);
  });

  it('starts the server again when packing fails', async () => {
    await fs.chmod(inWorld('castle', 'db', '000001.ldb'), 0);

    const { body } = await start('castle', true).expect(200);

    expect(await settled(body.id)).toMatchObject({ state: 'failed', reason: 'error' });
    expect(calls).toEqual(['stop', 'start']);
    expect(await staging()).toEqual([]);
  });

  it('packs nothing when the server does not stop', async () => {
    server.stopServer.mockImplementation(async () => (calls.push('stop'), false));

    const { body } = await start('castle', true).expect(200);

    expect((await settled(body.id)).state).toBe('failed');
    // Still running, so there is nothing to start.
    expect(calls).toEqual(['stop']);
    expect(await staging()).toEqual([]);
  });

  it('still hands the world over when the server does not start again, and says so', async () => {
    server.startServer.mockImplementation(async () => (calls.push('start'), false));

    const { body } = await start('castle', true).expect(200);

    expect(await settled(body.id)).toMatchObject({ state: 'ready', serverDown: true });
    await fileOf(body.id).expect(200);
  });

  it('throws the copy away when the server was started while it was being made', async () => {
    server.getServerStatus.mockResolvedValueOnce('stopped').mockResolvedValue('running');

    const { body } = await start('castle').expect(200);

    expect((await settled(body.id)).state).toBe('failed');
    expect(calls).toEqual([]);
    expect(await staging()).toEqual([]);
  });

  it('makes one at a time per server', async () => {
    let release: () => void;
    server.stopServer.mockImplementation(() => new Promise((resolve) => (release = () => ((status = 'stopped'), resolve(true)))));
    const { body } = await start('castle', true).expect(200);

    expect((await start('island').expect(409)).body.reason).toBe('busy');
    expect((await statusOf(body.id).expect(200)).body.state).toBe('preparing');
    await fileOf(body.id).expect(404);

    await eventually(async () => expect(release).toBeDefined());
    release();
    await settled(body.id);
    await start('island').expect(200);
  });

  it('keeps one prepared file per server, and sends it again when asked twice', async () => {
    const first = (await start('island').expect(200)).body;
    await settled(first.id);
    const second = (await start('island').expect(200)).body;
    await settled(second.id);
    await fileOf(first.id).expect(404);
    expect(await staging()).toHaveLength(1);

    await http().head(`/servers/kid/worlds/exports/${second.id}/file`).set(as('family')).expect(200);
    await fileOf(second.id).expect(200);
    await fileOf(second.id).expect(200);
    expect(await staging()).toHaveLength(1);
  });

  it('drops the file when its fifteen minutes are up', async () => {
    const timers = jest.spyOn(global, 'setTimeout');
    try {
      const { body } = await start('island').expect(200);
      await settled(body.id);
      const [expire] = timers.mock.calls.find(([, delay]) => delay === 15 * 60_000);
      expire();
      await eventually(async () => expect(await staging()).toEqual([]));
      await fileOf(body.id).expect(404);
    } finally {
      timers.mockRestore();
    }
  });

  it('still has the file after the connection is cut', async () => {
    // More than the sockets can buffer, so the server is still sending when the client leaves.
    await fs.outputFile(inWorld('island', 'db', '000002.ldb'), randomBytes(32 * 1024 * 1024));
    const { body } = await start('island').expect(200);
    await settled(body.id);
    const { port } = app.getHttpServer().listen(0).address() as { port: number };

    const abort = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}/servers/kid/worlds/exports/${body.id}/file`, { headers: as('family'), signal: abort.signal });
    await res.body.getReader().read();
    abort.abort();

    await fileOf(body.id).expect(200);
    expect(await staging()).toHaveLength(1);
  });

  it('clears what a crash left behind', async () => {
    await app.close();
    await fs.outputFile(path.join(serversDir, '.world-exports', 'old.mcworld'), 'left over');

    await boot();

    expect(await staging()).toEqual([]);
  });
});
