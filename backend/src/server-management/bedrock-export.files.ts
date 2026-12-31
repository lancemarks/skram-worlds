import { ConflictException } from '@nestjs/common';
import { ZipArchive } from 'archiver';
import * as fs from 'fs-extra';
import { once } from 'node:events';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import * as path from 'node:path';
import { finished } from 'node:stream/promises';
import { findPacks, PACK_KINDS, readWorldLists } from 'src/bedrock-addons/pack-files';
import { listKey } from 'src/bedrock-addons/world-pack-lists';
import { assertContained } from 'src/common/fs/contained-path';
import { MAX_WORLD_ARCHIVE_SIZE, MAX_WORLD_ENTRY_COUNT, MAX_WORLD_ENTRY_SIZE, MAX_WORLD_UNPACKED_SIZE } from './bedrock-worlds.limits';

const LOCK_FILE = /^(LOCK|.*\.lock)$/;

type Entry = { name: string; file: string; size: number };

export type ArchiveRefusal = 'lists' | 'big';

const MESSAGES: Record<ArchiveRefusal, string> = {
  lists: 'The add-on list of this world cannot be read, so it was not downloaded',
  big: 'This world is too big to download: it could not be added back',
};
const refusal = (reason: ArchiveRefusal) => new ConflictException({ statusCode: 409, error: 'Conflict', reason, message: MESSAGES[reason] });

// What an import takes: a file it would refuse is not handed out.
const LIMITS = { entry: MAX_WORLD_ENTRY_SIZE, count: MAX_WORLD_ENTRY_COUNT, archive: MAX_WORLD_ARCHIVE_SIZE };

/** Writes `worlds/<world>` as an importable world file, with the server's packs it names inside. Reads only. */
export async function writeWorldArchive(mcData: string, world: string, target: string, limits = LIMITS): Promise<void> {
  const worldDir = path.join(mcData, 'worlds', world);
  await assertContained(mcData, worldDir);

  const entries = await withServerPacks(mcData, world, await filesUnder(mcData, worldDir, ''));
  const total = entries.reduce((sum, entry) => sum + entry.size, 0);
  if (entries.length > limits.count || total > MAX_WORLD_UNPACKED_SIZE || entries.some((entry) => entry.size > limits.entry)) throw refusal('big');

  await zip(mcData, entries, target);
  if ((await fs.stat(target)).size > limits.archive) throw refusal('big');
}

// The game container writes these folders: links and special files are left out.
async function filesUnder(mcData: string, directory: string, prefix: string): Promise<Entry[]> {
  await assertContained(mcData, directory);
  const found: Entry[] = [];
  for (const item of await fs.readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, item.name);
    if (item.isDirectory()) {
      found.push(...(await filesUnder(mcData, file, `${prefix}${item.name}/`)));
    } else if (item.isFile() && !LOCK_FILE.test(item.name)) {
      found.push({ name: `${prefix}${item.name}`, file, size: (await fs.lstat(file)).size });
    }
    if (found.length > MAX_WORLD_ENTRY_COUNT) throw refusal('big');
  }
  return found;
}

// The file holds exactly the versions the world's lists name: the server's copy goes in where the world has none,
// and a copy inside the world at a version no list names is left out. The lists go as they are.
async function withServerPacks(mcData: string, world: string, files: Entry[]): Promise<Entry[]> {
  const lists = await readWorldLists(mcData, world);
  if (PACK_KINDS.some((kind) => !lists[kind])) throw refusal('lists');
  if (PACK_KINDS.every((kind) => !lists[kind].length)) return files;

  const named = new Set(PACK_KINDS.flatMap((kind) => lists[kind].flatMap((entry) => listKey(kind, entry?.pack_id, entry?.version) ?? [])));
  const namedPacks = new Set([...named].map((key) => key.split('@')[0]));
  const own = await findPacks(mcData, path.join(mcData, 'worlds', world));
  const carried = new Set(own.map((pack) => listKey(pack.kind, pack.uuid, pack.version)));
  const outdated = own.filter((pack) => pack.version.length && namedPacks.has(`${pack.kind}:${pack.uuid}`) && !named.has(listKey(pack.kind, pack.uuid, pack.version)));
  const entries = files.filter(({ name }) => !outdated.some((pack) => name.startsWith(`${pack.kind}_packs/${pack.folder}/`)));

  const server = await findPacks(mcData);
  const taken = new Set(entries.map(({ name }) => name.split('/').slice(0, 2).join('/').toLowerCase()));
  const next = { behavior: 0, resource: 0 };
  for (const key of named) {
    if (carried.has(key)) continue;
    const pack = server.find((found) => listKey(found.kind, found.uuid, found.version) === key);
    if (!pack) continue;
    let folder: string;
    do folder = `${pack.kind}_packs/${pack.kind[0]}p${next[pack.kind]++}`;
    while (taken.has(folder));
    entries.push(...(await filesUnder(mcData, path.join(mcData, `${pack.kind}_packs`, pack.folder), `${folder}/`)));
  }
  return entries;
}

// One file open at a time, so the world is never held in memory.
async function zip(mcData: string, entries: Entry[], target: string): Promise<void> {
  // Level 1: the database is already compressed, and the server may be waiting.
  const archive = new ZipArchive({ zlib: { level: 1 } });
  const output = fs.createWriteStream(target, { flags: 'wx' });
  const written = finished(output);
  // A full disk fails the output, and the archive would then wait forever.
  const failed = written.then(() => new Promise<never>(() => {}));
  failed.catch(() => {});
  archive.on('error', (error) => output.destroy(error));
  archive.pipe(output);

  try {
    for (const entry of entries) {
      const added = once(archive, 'entry');
      added.catch(() => {});
      archive.append(await sourceOf(mcData, entry), { name: entry.name });
      await Promise.race([added, failed]);
    }
    await Promise.race([archive.finalize(), failed]);
    await written;
  } catch (error) {
    archive.abort();
    output.destroy();
    throw error;
  }
}

async function sourceOf(mcData: string, entry: Entry) {
  await assertContained(mcData, entry.file);
  const handle = await open(entry.file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  if (entry.size === 0) {
    await handle.close();
    return Buffer.alloc(0);
  }
  // Never more than was measured, however the file grows. The stream closes the handle.
  return handle.createReadStream({ end: entry.size - 1 });
}
