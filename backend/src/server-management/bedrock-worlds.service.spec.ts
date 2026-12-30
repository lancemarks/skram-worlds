import { BadRequestException, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import AdmZip from 'adm-zip';
import * as fs from 'fs-extra';
import fsExtra from 'fs-extra';
import os from 'node:os';
import * as path from 'node:path';
import * as nbt from 'prismarine-nbt';
import * as contained from 'src/common/fs/contained-path';
import { MAX_WORLD_ENTRY_COUNT, MAX_WORLD_ENTRY_SIZE, MAX_WORLD_UNPACKED_SIZE } from './bedrock-worlds.limits';
import { BedrockWorldsService, sanitizeWorldName } from './bedrock-worlds.service';

describe('BedrockWorldsService', () => {
  let root: string;
  let service: BedrockWorldsService;
  let config: Record<string, unknown> | null;

  const mcData = () => path.join(root, 'kid', 'mc-data');
  const worlds = (...parts: string[]) => path.join(mcData(), 'worlds', ...parts);
  const stagingDir = () => path.join(root, '.world-imports');

  const addWorld = async (name: string, levelName?: string) => {
    await fs.outputFile(worlds(name, 'level.dat'), 'dat');
    if (levelName !== undefined) await fs.outputFile(worlds(name, 'levelname.txt'), levelName);
  };

  const zipFile = async (files: Record<string, string>, tweak?: (zip: AdmZip) => void) => {
    const zip = new AdmZip();
    for (const [name, content] of Object.entries(files)) zip.addFile(name, Buffer.from(content));
    tweak?.(zip);
    const file = path.join(root, 'upload.part');
    await fs.writeFile(file, zip.toBuffer());
    return file;
  };

  const importZip = async (files: Record<string, string>, fileName = 'My Castle.mcworld', tweak?: (zip: AdmZip) => void) =>
    service.importArchive('kid', fileName, await zipFile(files, tweak));

  // A zip declares each entry's size twice: in its local and its central header.
  const declareSize = async (file: string, name: string, size: number) => {
    const data = await fs.readFile(file);
    for (const [signature, sizeAt, nameAt] of [[0x04034b50, 22, 30], [0x02014b50, 24, 46]]) {
      for (let at = 0; at + nameAt + name.length <= data.length; at++) {
        if (data.readUInt32LE(at) === signature && data.toString('utf8', at + nameAt, at + nameAt + name.length) === name) data.writeUInt32LE(size, at + sizeAt);
      }
    }
    await fs.writeFile(file, data);
  };

  const bigZip = async (size: number, stored = false) => {
    const zip = new AdmZip();
    zip.addFile('level.dat', Buffer.from('dat'));
    zip.addFile('big', Buffer.alloc(size));
    if (stored) zip.getEntry('big')!.header.method = 0;
    const file = path.join(root, 'upload.part');
    await fs.writeFile(file, zip.toBuffer());
    return file;
  };

  const expectNothingImported = async () => {
    expect(await fs.readdir(worlds()).catch(() => [])).toEqual([]);
    expect(await fs.readdir(stagingDir()).catch(() => [])).toEqual([]);
  };

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'bedrock-worlds-'));
    config = { edition: 'BEDROCK' };
    service = new BedrockWorldsService({ get: () => root } as any, { getServerConfig: jest.fn(async () => config) } as any);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await fs.remove(root);
  });

  describe('list', () => {
    it('is empty before the server has any world, and creates nothing', async () => {
      expect(await service.list('kid')).toEqual([]);
      expect(await fs.pathExists(path.join(root, 'kid'))).toBe(false);
    });

    it('lists only folders holding a level.dat, with their display names, and marks the configured one', async () => {
      await addWorld('Bedrock level', 'Our Island\r\n');
      await addWorld('castle');
      await fs.outputFile(worlds('empty', 'readme.txt'), 'x');
      await fs.outputFile(worlds('loose.mcworld'), 'x');
      await fs.symlink(worlds('castle'), worlds('linked'));
      config = { edition: 'BEDROCK', worldLevelName: 'castle' };

      expect(await service.list('kid')).toEqual([
        { name: 'Bedrock level', levelName: 'Bedrock level', displayName: 'Our Island', selected: false },
        { name: 'castle', levelName: 'castle', selected: true },
      ]);
    });

    // On Bedrock mc-data/worlds is the live world: the Java legacy migration must never touch it.
    it('leaves mc-data/worlds where it is', async () => {
      await addWorld('castle');
      await service.list('kid');
      expect(await fs.pathExists(worlds('castle', 'level.dat'))).toBe(true);
      expect(await fs.pathExists(path.join(root, 'kid', 'worlds'))).toBe(false);
    });

    it('falls back to level-name in server.properties', async () => {
      await addWorld('castle');
      await addWorld('island');
      await fs.outputFile(path.join(mcData(), 'server.properties'), 'server-name=x\nlevel-name=island\n');

      expect((await service.list('kid')).find((world) => world.selected)?.name).toBe('island');
    });

    it('ignores a levelname.txt that is a link or far too large', async () => {
      await addWorld('castle');
      await fs.writeFile(path.join(root, 'secret'), 'secret');
      await fs.symlink(path.join(root, 'secret'), worlds('castle', 'levelname.txt'));
      await addWorld('island', 'x'.repeat(5000));

      expect((await service.list('kid')).map((world) => world.displayName)).toEqual([undefined, undefined]);
    });

    // The game container can swap either file for a link between the check and the read.
    it('checks that the files it reads stay inside mc-data', async () => {
      await addWorld('castle', 'Castle');
      const check = jest.spyOn(contained, 'assertContained');

      await service.list('kid');

      for (const file of ['level.dat', 'levelname.txt']) expect(check).toHaveBeenCalledWith(mcData(), worlds('castle', file));
    });

    it('leaves out a world whose files resolve outside mc-data', async () => {
      await addWorld('castle', 'Castle');
      await addWorld('island', 'Island');
      const check = contained.assertContained;
      jest.spyOn(contained, 'assertContained').mockImplementation(async (root, target) => {
        if (target.endsWith(path.join('castle', 'level.dat')) || target.endsWith(path.join('island', 'levelname.txt'))) throw new BadRequestException('Invalid path');
        return check(root, target);
      });

      expect(await service.list('kid')).toEqual([{ name: 'island', levelName: 'island', selected: false }]);
    });

    it('refuses a worlds folder linked outside mc-data', async () => {
      await fs.ensureDir(mcData());
      await fs.ensureDir(path.join(root, 'other'));
      await fs.symlink(path.join(root, 'other'), worlds());

      await expect(service.list('kid')).rejects.toThrow(BadRequestException);
    });

    it('refuses a server id that is not a folder name', async () => {
      await expect(service.list('../kid')).rejects.toThrow(BadRequestException);
    });
  });

  describe('readRules', () => {
    const levelDat = (values: Record<string, nbt.Tags[nbt.TagType]>) => {
      const body = nbt.writeUncompressed(nbt.comp(values) as nbt.NBT, 'little');
      const header = Buffer.alloc(8);
      header.writeInt32LE(body.length, 4);
      return Buffer.concat([header, body]);
    };
    const save = (data: Buffer | string) => fs.outputFile(worlds('castle', 'level.dat'), data);

    it.each([
      [{ GameType: 1, Difficulty: 1, commandsEnabled: 1 }, { gameMode: 'creative', difficulty: 'easy', allowCheats: true }],
      [{ GameType: 0, Difficulty: 2, commandsEnabled: 0 }, { gameMode: 'survival', difficulty: 'normal', allowCheats: false }],
      [{ GameType: 5, Difficulty: 9 }, {}],
    ])('reads %j', async (level: Record<string, number>, rules) => {
      const { commandsEnabled, ...ints } = level;
      await save(levelDat({
        ...Object.fromEntries(Object.entries(ints).map(([key, value]) => [key, nbt.int(value)])),
        ...(commandsEnabled !== undefined && { commandsEnabled: nbt.byte(commandsEnabled) }),
      }));
      expect(await service.readRules('kid', 'castle')).toEqual(rules);
    });

    it('keeps the current rules when level.dat is missing, damaged, too large or a link', async () => {
      expect(await service.readRules('kid', 'castle')).toEqual({});
      await save('dat');
      expect(await service.readRules('kid', 'castle')).toEqual({});
      const good = levelDat({ GameType: nbt.int(1) });
      await save(Buffer.concat([good, Buffer.alloc(300 * 1024)]));
      expect(await service.readRules('kid', 'castle')).toEqual({});
      await fs.outputFile(path.join(root, 'outside.dat'), good);
      await fs.remove(worlds('castle', 'level.dat'));
      await fs.symlink(path.join(root, 'outside.dat'), worlds('castle', 'level.dat'));
      expect(await service.readRules('kid', 'castle')).toEqual({});
    });
  });

  describe('assertImportTarget', () => {
    it('accepts .mcworld and .zip for a Bedrock server', async () => {
      await expect(service.assertImportTarget('kid', 'a.MCWORLD')).resolves.toBeUndefined();
      await expect(service.assertImportTarget('kid', 'a.zip')).resolves.toBeUndefined();
    });

    it('refuses other files, Java servers and unknown servers', async () => {
      await expect(service.assertImportTarget('kid', 'a.tar')).rejects.toThrow('.mcworld or .zip');
      config = { edition: 'JAVA' };
      await expect(service.assertImportTarget('kid', 'a.zip')).rejects.toThrow('Bedrock');
      config = null;
      await expect(service.assertImportTarget('kid', 'a.zip')).rejects.toThrow(NotFoundException);
    });
  });

  describe('importArchive', () => {
    it('unpacks a world from the archive root, named by its levelname.txt', async () => {
      const world = await importZip({ 'level.dat': 'dat', 'levelname.txt': 'Sky Fort', 'db/CURRENT': 'c' });

      expect(world).toEqual({ name: 'Sky Fort', levelName: 'Sky Fort', displayName: 'Sky Fort', selected: false });
      expect(await fs.readFile(worlds('Sky Fort', 'db', 'CURRENT'), 'utf8')).toBe('c');
      expect(await fs.readdir(stagingDir())).toEqual([]);
    });

    it('unpacks a world one folder down, named by the file, leaving the rest of the archive', async () => {
      const world = await importZip({ 'export/level.dat': 'dat', 'export/db/CURRENT': 'c', '__MACOSX/export/level.dat': 'junk', 'notes.txt': 'x' }, 'My Castle.zip');

      expect(world.name).toBe('My Castle');
      expect(await fs.readdir(worlds('My Castle'))).toEqual(['db', 'level.dat']);
    });

    it('never overwrites: a taken name gets a number', async () => {
      await addWorld('castle');
      await fs.writeFile(worlds('castle', 'level.dat'), 'original');
      await fs.ensureDir(worlds('Castle (2)'));

      expect((await importZip({ 'level.dat': 'new' }, 'Castle.zip')).name).toBe('Castle (3)');
      expect(await fs.readFile(worlds('castle', 'level.dat'), 'utf8')).toBe('original');
    });

    it('never takes the live world name, even while that folder does not exist yet', async () => {
      config = { edition: 'BEDROCK', worldLevelName: 'world' };
      expect((await importZip({ 'level.dat': 'dat' }, 'world.mcworld')).name).toBe('world (2)');
    });

    it('gives the files to the game user', async () => {
      const chown = jest.spyOn(fsExtra, 'chown').mockImplementation(async () => undefined);
      config = { edition: 'BEDROCK', uid: '1234', gid: 'not-a-number' };

      await importZip({ 'level.dat': 'dat', 'db/CURRENT': 'c' });

      const chowned = chown.mock.calls.map(([target, uid, gid]) => [path.basename(String(target)), uid, gid]);
      expect(chowned).toEqual(expect.arrayContaining(['mc-data', 'worlds', 'db', 'CURRENT', 'level.dat'].map((name) => [name, 1234, 1000])));
    });

    it('keeps the import when ownership cannot be changed', async () => {
      jest.spyOn(fsExtra, 'chown').mockImplementation(async () => Promise.reject(new Error('EPERM')));
      await expect(importZip({ 'level.dat': 'dat' })).resolves.toMatchObject({ name: 'My Castle' });
    });

    it.each([
      ['no level.dat', { 'db/CURRENT': 'c' }, 'level.dat'],
      ['level.dat too deep', { 'a/b/level.dat': 'dat' }, 'level.dat'],
      ['several worlds', { 'a/level.dat': 'dat', 'b/level.dat': 'dat' }, 'more than one world'],
      ['a file and a folder of one name', { 'level.dat': 'dat', db: 'x', 'db/CURRENT': 'c' }, 'damaged'],
    ])('refuses an archive with %s and leaves nothing behind', async (_case, files, message) => {
      await expect(importZip(files as Record<string, string>)).rejects.toThrow(message);
      await expectNothingImported();
    });

    it.each(['../evil', '/etc/evil', 'db/../../evil', '..\\evil', 'C:/evil'])('refuses the path %s', async (name) => {
      const promise = importZip({ 'level.dat': 'dat', x: 'x' }, 'a.zip', (zip) => {
        zip.getEntry('x')!.entryName = name;
      });

      await expect(promise).rejects.toThrow('unsafe');
      await expectNothingImported();
      expect(await fs.pathExists(path.join(root, 'evil'))).toBe(false);
    });

    it('refuses a symlink', async () => {
      const promise = importZip({ 'level.dat': 'dat', link: '/etc' }, 'a.zip', (zip) => {
        zip.getEntry('link')!.header.attr = (0o120777 << 16) >>> 0;
      });

      await expect(promise).rejects.toThrow('unsafe');
      await expectNothingImported();
    });

    it('refuses an archive that declares too much data', async () => {
      const promise = importZip({ 'level.dat': 'dat' }, 'a.zip', (zip) => {
        const entry = zip.getEntry('level.dat')!;
        const packed = entry.header as any;
        const pack = packed.centralHeaderToBinary.bind(packed);
        packed.centralHeaderToBinary = () => {
          const header = pack();
          header.writeUInt32LE(MAX_WORLD_UNPACKED_SIZE + 1, 24);
          return header;
        };
      });

      await expect(promise).rejects.toThrow(PayloadTooLargeException);
      await expectNothingImported();
    });

    it('refuses one entry over the per-file cap', async () => {
      const file = await bigZip(MAX_WORLD_ENTRY_SIZE + 1);

      await expect(service.importArchive('kid', 'a.zip', file)).rejects.toThrow(PayloadTooLargeException);
      await expectNothingImported();
    });

    it('refuses a small file that declares more than the cap, before inflating it', async () => {
      const file = await bigZip(8);
      await declareSize(file, 'big', MAX_WORLD_ENTRY_SIZE + 1);

      await expect(service.importArchive('kid', 'a.zip', file)).rejects.toThrow(PayloadTooLargeException);
      await expectNothingImported();
    });

    it('stops inflating an entry that is longer than it declares', async () => {
      const file = await bigZip(MAX_WORLD_ENTRY_SIZE * 2);
      await declareSize(file, 'big', 10);

      await expect(service.importArchive('kid', 'a.zip', file)).rejects.toThrow('damaged');
      await expectNothingImported();
    });

    it('caps a stored entry by its real length, whatever it declares', async () => {
      const file = await bigZip(MAX_WORLD_ENTRY_SIZE + 1, true);
      await declareSize(file, 'big', 10);

      await expect(service.importArchive('kid', 'a.zip', file)).rejects.toThrow(PayloadTooLargeException);
      await expectNothingImported();
    });

    it('refuses an entry that does not match its checksum', async () => {
      const file = await zipFile({ 'level.dat': 'dat' });
      const data = await fs.readFile(file);
      data.writeUInt32LE(1, data.indexOf(Buffer.from('PK\x01\x02')) + 16);
      data.writeUInt32LE(1, 14);
      await fs.writeFile(file, data);

      await expect(service.importArchive('kid', 'a.zip', file)).rejects.toThrow('damaged');
      await expectNothingImported();
    });

    it('refuses too many entries', async () => {
      const file = await zipFile({ 'level.dat': 'dat' });
      const spy = jest.spyOn(service as any, 'openArchive').mockReturnValue({ getEntryCount: () => MAX_WORLD_ENTRY_COUNT + 1 });

      await expect(service.importArchive('kid', 'a.zip', file)).rejects.toThrow(PayloadTooLargeException);
      expect(spy).toHaveBeenCalled();
    });

    it('refuses a file that is not a zip', async () => {
      const file = path.join(root, 'upload.part');
      await fs.writeFile(file, 'not a zip');

      await expect(service.importArchive('kid', 'a.zip', file)).rejects.toThrow('damaged');
    });

    it('reports a full disk as such', async () => {
      const file = await zipFile({ 'level.dat': 'dat' });
      jest.spyOn(fsExtra, 'writeFile').mockImplementation(async () => Promise.reject(Object.assign(new Error('full'), { code: 'ENOSPC' })));

      await expect(service.importArchive('kid', 'a.zip', file)).rejects.toMatchObject({ status: 507 });
    });

    it('releases the reserved name when the world cannot be moved into place', async () => {
      const file = await zipFile({ 'level.dat': 'dat' });
      jest.spyOn(fsExtra, 'rename').mockImplementation(async () => Promise.reject(new Error('EXDEV')));

      await expect(service.importArchive('kid', 'a.zip', file)).rejects.toThrow('EXDEV');
      await expectNothingImported();
    });
  });

  it('clears staging left by an interrupted import on startup', async () => {
    await fs.outputFile(path.join(stagingDir(), 'old', 'level.dat'), 'dat');
    new BedrockWorldsService({ get: () => root } as any, {} as any);
    expect(await fs.pathExists(stagingDir())).toBe(false);
  });

  it.each([
    ['../..\\Castle', 'Castle'],
    ['  .hidden\u0000\n', 'hidden'],
    ['\u00a7aGreen', 'Green'],
    ['...', 'World'],
    ['é'.repeat(100), 'é'.repeat(40)],
  ])('sanitizes the world name %j', (input, expected) => {
    expect(sanitizeWorldName(input)).toBe(expected);
  });
});
