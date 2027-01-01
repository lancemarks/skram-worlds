import AdmZip from 'adm-zip';
import { execFileSync } from 'node:child_process';
import * as fs from 'fs-extra';
import fsExtra from 'fs-extra';
import os from 'node:os';
import * as path from 'node:path';
import { BedrockWorldsService } from './bedrock-worlds.service';

const ROBOTS = 'aaaaaaaa-1111-4111-8111-111111111111';
const ROBOTS_LOOK = 'bbbbbbbb-2222-4222-8222-222222222222';
const BOATS = 'cccccccc-3333-4333-8333-333333333333';

const refs = (...ids: string[]) => JSON.stringify(ids.map((pack_id) => ({ pack_id, version: [1, 0, 0] })));
const history = (uuid: string, name: string) => JSON.stringify({ packs: [{ uuid, name, version: [1, 0, 0] }] });
const manifest = (uuid: string) => `// shipped manifests may carry comments\n{ "format_version": 2, "header": { "name": "p // not a comment", "uuid": "${uuid}", /* v */ "version": [1, 0, 0] } }`;

// A world with a pack the server cannot have: a behavior and resource pair of one invented add-on.
const needy = {
  'level.dat': 'dat',
  'levelname.txt': 'Robot Bay',
  'world_behavior_packs.json': refs(ROBOTS),
  'world_resource_packs.json': refs(ROBOTS_LOOK),
  'world_behavior_pack_history.json': history(ROBOTS, 'Robot Pals'),
  'world_resource_pack_history.json': history(ROBOTS_LOOK, '§aRobot Pals'),
};

describe('worlds that name packs the server lacks', () => {
  let root: string;
  let service: BedrockWorldsService;

  const mcData = (...parts: string[]) => path.join(root, 'kid', 'mc-data', ...parts);
  const put = async (base: string, files: Record<string, string>) => {
    for (const [name, content] of Object.entries(files)) await fs.outputFile(path.join(base, name), content);
  };
  const addWorld = (name: string, files: Record<string, string>) => put(mcData('worlds', name), { 'level.dat': 'dat', ...files });
  const importWorld = async (files: Record<string, string>) => {
    const zip = new AdmZip();
    for (const [name, content] of Object.entries(files)) zip.addFile(name, Buffer.from(content));
    const file = path.join(root, 'upload.part');
    await fs.writeFile(file, zip.toBuffer());
    return service.importArchive('kid', 'a.mcworld', file);
  };
  const missing = async () => (await service.list('kid')).map((world) => world.missingPacks);

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'world-packs-'));
    service = new BedrockWorldsService({ get: () => root } as any, { getServerConfig: jest.fn(async () => ({ edition: 'BEDROCK' })) } as any);
  });

  afterEach(async () => {
    await fs.remove(root);
  });

  it('names them when the world is imported and in the list, and keeps the world playable', async () => {
    const world = await importWorld(needy);

    expect(world).toMatchObject({ name: 'Robot Bay', missingPacks: [{ name: 'Robot Pals', ids: [ROBOTS, ROBOTS_LOOK] }] });
    expect(await service.list('kid')).toEqual([world]);
  });

  it('lists none for a clean world', async () => {
    const world = await importWorld({ 'level.dat': 'dat', 'world_behavior_packs.json': '[]' });

    expect(world.missingPacks).toBeUndefined();
    expect(await missing()).toEqual([undefined]);
  });

  it.each([
    ['inside the world', () => 'world', 'behavior_packs/robots', 'resource_packs/robots'],
    ['one folder further inside the world', () => 'world', 'behavior_packs/bundle/robots', 'resource_packs/bundle/robots'],
    ['on the server', () => 'server', 'behavior_packs/robots', 'resource_packs/robots'],
    ['on the server, one folder further', () => 'server', 'behavior_packs/BoB/BP', 'resource_packs/BoB/RP'],
  ])('never reports a pack %s', async (_case, where, behavior, resource) => {
    const packs = { [`${behavior}/manifest.json`]: manifest(ROBOTS), [`${resource}/manifest.json`]: `\uFEFF${manifest(ROBOTS_LOOK.toUpperCase())}` };
    if (where() === 'server') await put(mcData(), packs);

    const world = await importWorld(where() === 'world' ? { ...needy, ...packs } : needy);

    expect(world.missingPacks).toBeUndefined();
    expect(await missing()).toEqual([undefined]);
  });

  it.each([
    ['the server', ['behavior_packs', 'boats', 'manifest.json']],
    ['the world', ['worlds', 'boats', 'behavior_packs', 'boats', 'manifest.json']],
  ])('reports a pack that %s only has in another version', async (_where, file) => {
    await addWorld('boats', { 'world_behavior_packs.json': JSON.stringify([{ pack_id: BOATS, version: [2, 0, 0] }]) });
    await fs.outputFile(mcData(...file), manifest(BOATS));

    expect(await missing()).toEqual([[{ ids: [BOATS] }]]);
  });

  it('reads no pack list when the caller wants only the worlds', async () => {
    await addWorld('boats', { 'world_resource_packs.json': refs(BOATS) });

    expect(await service.list('kid', false)).toEqual([{ name: 'boats', levelName: 'boats', selected: false }]);
  });

  it('does not wait on a pipe planted as server.properties', async () => {
    await addWorld('boats', {});
    execFileSync('mkfifo', [mcData('server.properties')]);

    expect(await service.list('kid')).toEqual([{ name: 'boats', levelName: 'boats', selected: false }]);
  });

  it('shows the id of a pack with no name, beside worlds that need nothing', async () => {
    await addWorld('boats', { 'world_resource_packs.json': refs(BOATS) });
    await addWorld('plain', {});

    expect(await missing()).toEqual([[{ ids: [BOATS] }], undefined]);
  });

  it('reads the server packs once for the whole list', async () => {
    await put(mcData(), { 'behavior_packs/robots/manifest.json': manifest(ROBOTS) });
    for (const name of ['one', 'two', 'three']) await addWorld(name, { 'world_behavior_packs.json': refs(ROBOTS, BOATS) });
    const read = jest.spyOn(fsExtra, 'readFile');

    expect(await missing()).toEqual([1, 2, 3].map(() => [{ ids: [BOATS] }]));
    expect(read.mock.calls.filter(([file]) => String(file).endsWith('manifest.json'))).toHaveLength(1);
    read.mockRestore();
  });

  it('reads no link and no huge file', async () => {
    await put(root, { 'outside/manifest.json': manifest(ROBOTS), 'outside/list.json': refs(ROBOTS), 'outside/pack/manifest.json': manifest(ROBOTS) });
    await addWorld('linked-list', {});
    await fs.symlink(path.join(root, 'outside', 'list.json'), mcData('worlds', 'linked-list', 'world_behavior_packs.json'));
    await addWorld('needy', { 'world_behavior_packs.json': refs(ROBOTS) });
    await addWorld('huge-list', { 'world_behavior_packs.json': `${refs(ROBOTS)}${' '.repeat(2 * 1024 * 1024)}` });
    await fs.ensureDir(mcData('behavior_packs'));
    await fs.symlink(path.join(root, 'outside'), mcData('behavior_packs', 'linked'));
    await put(mcData(), { 'resource_packs/huge/manifest.json': `${manifest(ROBOTS)}${' '.repeat(2 * 1024 * 1024)}` });
    await fs.symlink(path.join(root, 'outside'), mcData('worlds', 'needy', 'behavior_packs'));

    const worlds = await service.list('kid');

    expect(worlds.map(({ name, missingPacks }) => [name, missingPacks])).toEqual([
      ['huge-list', undefined],
      ['linked-list', undefined],
      ['needy', [{ ids: [ROBOTS] }]],
    ]);
  });

  describe('pack-names.json in the data folder', () => {
    const namesFile = () => path.join(root, 'pack-names.json');
    const names = (name: unknown) => JSON.stringify({ packs: [ROBOTS, ROBOTS_LOOK].map((uuid) => ({ uuid, name, version: [1, 0, 18] })) });
    const unnamed = { 'world_behavior_packs.json': refs(ROBOTS), 'world_resource_packs.json': refs(ROBOTS_LOOK) };
    const byId = [{ ids: [ROBOTS] }, { ids: [ROBOTS_LOOK] }];
    const titled = [{ name: 'Robot Pals', ids: [ROBOTS, ROBOTS_LOOK] }];

    it.each([
      ['a title', 'Robot Pals'],
      ['a title by locale', { de_DE: 'Roboter', en_US: 'Robot Pals' }],
    ])('gives %s in the list and on import', async (_case, name) => {
      await fs.writeFile(namesFile(), names(name));

      const world = await importWorld({ 'level.dat': 'dat', ...unnamed });

      expect(world.missingPacks).toEqual(titled);
      expect(await missing()).toEqual([titled]);
    });

    it('comes after the world pack history', async () => {
      await fs.writeFile(namesFile(), names('From the file'));
      await addWorld('needy', needy);

      expect(await missing()).toEqual([[{ name: 'Robot Pals', ids: [ROBOTS, ROBOTS_LOOK] }]]);
    });

    it.each<[string, () => Promise<unknown>]>([
      ['absent', async () => undefined],
      ['not JSON', () => fs.writeFile(namesFile(), '{ packs')],
      ['JSON of another shape', () => fs.writeFile(namesFile(), 'null')],
      ['over 256 KB', () => fs.writeFile(namesFile(), `${names('Robot Pals')}${' '.repeat(256 * 1024)}`)],
      ['a folder', () => fs.ensureDir(namesFile())],
      ['a pipe', async () => execFileSync('mkfifo', [namesFile()])],
      [
        'a link',
        async () => {
          await fs.writeFile(path.join(root, 'elsewhere.json'), names('Robot Pals'));
          await fs.symlink(path.join(root, 'elsewhere.json'), namesFile());
        },
      ],
    ])('names nothing, without an error, when it is %s', async (_case, make) => {
      await make();
      await addWorld('needy', unnamed);

      expect(await missing()).toEqual([byId]);
    });

    it('is read once for a whole list, and not at all when no pack is missing', async () => {
      await fs.writeFile(namesFile(), names('Robot Pals'));
      const read = jest.spyOn(fsExtra, 'readFile');
      const reads = () => read.mock.calls.filter(([file]) => file === namesFile()).length;
      await put(mcData(), { 'behavior_packs/boats/manifest.json': manifest(BOATS) });
      await addWorld('plain', {});
      await addWorld('served', { 'world_behavior_packs.json': refs(BOATS) });

      await service.list('kid');
      expect(reads()).toBe(0);

      for (const name of ['one', 'two', 'three']) await addWorld(name, unnamed);
      await service.list('kid');
      expect(reads()).toBe(1);
      read.mockRestore();
    });
  });
});
