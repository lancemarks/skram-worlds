import * as fs from 'fs-extra';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { assertContained } from 'src/common/fs/contained-path';
import { PackKind, versionOf, WorldPackEntry, WorldPackLists } from './world-pack-lists';

// mc-data is the game container's to write: read contained, unfollowed and small. Bedrock's JSON may carry a byte order mark and comments.
const MAX_JSON_BYTES = 1024 * 1024;
const MAX_PROPERTIES_BYTES = 64 * 1024;
const MAX_PACK_FOLDERS = 512;
const MAX_NESTED_FOLDERS = 16;
export const PACK_KINDS: PackKind[] = ['behavior', 'resource'];

// `folder` is relative to its <kind>_packs, with forward slashes.
export type InstalledPack = { kind: PackKind; folder: string; uuid: string; version: number[] };
export type ReadLists = Record<PackKind, WorldPackEntry[] | null>;

const packsDir = (base: string, kind: PackKind) => path.join(base, `${kind}_packs`);
const listFile = (mcData: string, world: string, kind: PackKind) => path.join(mcData, 'worlds', world, `world_${kind}_packs.json`);
export const isFolderName = (name: string) => !!name && name !== '.' && name !== '..' && path.basename(name) === name && !name.includes('\\') && !/\p{Cc}/u.test(name);

// undefined when there is no file; throws when there is one that cannot be trusted.
async function readGameFile(root: string, file: string, maxBytes: number): Promise<string | undefined> {
  await assertContained(root, file);
  const stats = await fs.lstat(file).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (!stats) return undefined;
  if (!stats.isFile() || stats.size > maxBytes) throw new Error('not a small regular file');
  return fs.readFile(file, 'utf8');
}

/** undefined when there is no file; throws when there is one that cannot be trusted or understood. */
export async function readGameJson(root: string, file: string, maxBytes = MAX_JSON_BYTES): Promise<unknown> {
  const text = await readGameFile(root, file, maxBytes);
  if (text === undefined) return undefined;
  return JSON.parse(text.replace(/^\uFEFF/, '').replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_match, string) => string ?? ''));
}

/** A pack's name as Minecraft shows it: a name like `pack.name` is a key in the pack's own texts. Unchanged when they do not have it. */
export async function readPackName(root: string, folder: string, name: string): Promise<string> {
  if (!/^\w+(\.\w+)+$/.test(name)) return name;
  const text = await readGameFile(root, path.join(folder, 'texts', 'en_US.lang'), MAX_JSON_BYTES).catch(() => undefined);
  const line = text
    ?.replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .find((entry) => entry.startsWith(`${name}=`));
  return (
    line
      ?.slice(name.length + 1)
      .replace(/\t+#.*$/, '')
      .trim() || name
  );
}

/** `level-name` in server.properties, unless that file is missing or not a small regular file. */
export async function readLevelName(mcData: string): Promise<string | undefined> {
  const file = path.join(mcData, 'server.properties');
  await assertContained(mcData, file);
  const properties = await readGameFile(mcData, file, MAX_PROPERTIES_BYTES).catch(() => undefined);
  const line = properties?.split('\n').find((entry) => entry.trim().startsWith('level-name='));
  return line?.trim().slice('level-name='.length).trim() || undefined;
}

export async function listWorlds(mcData: string): Promise<string[]> {
  const worlds = path.join(mcData, 'worlds');
  await assertContained(mcData, worlds);
  const entries = await fs.readdir(worlds, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isDirectory() && isFolderName(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}

// null for a list that is there but cannot be read: it must never be rewritten.
export async function readWorldLists(mcData: string, world: string): Promise<ReadLists> {
  const read = async (kind: PackKind) => {
    try {
      const content = await readGameJson(mcData, listFile(mcData, world, kind));
      if (content === undefined) return [];
      return Array.isArray(content) ? (content as WorldPackEntry[]) : null;
    } catch {
      return null;
    }
  };
  return { behavior: await read('behavior'), resource: await read('resource') };
}

export const asLists = (lists: ReadLists): WorldPackLists => ({ behavior: lists.behavior ?? [], resource: lists.resource ?? [] });

// Only the lists that change. Both are written beside their target first, then renamed over it.
export async function writeWorldLists(mcData: string, world: string, before: ReadLists, after: WorldPackLists): Promise<void> {
  const staged: Array<[string, string]> = [];
  try {
    for (const kind of PACK_KINDS) {
      if (!before[kind] || JSON.stringify(before[kind]) === JSON.stringify(after[kind])) continue;
      const target = listFile(mcData, world, kind);
      await assertContained(mcData, target);
      const temp = `${target}.${randomUUID()}.tmp`;
      staged.push([temp, target]);
      await fs.writeFile(temp, `${JSON.stringify(after[kind], null, 2)}\n`, { flag: 'wx' });
    }
    for (const [temp, target] of staged) await fs.rename(temp, target);
  } finally {
    for (const [temp] of staged) await fs.remove(temp);
  }
}

async function foldersIn(root: string, directory: string, limit: number): Promise<string[]> {
  try {
    await assertContained(root, directory);
    const entries = await fs.readdir(directory, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isDirectory())
      .slice(0, limit)
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

// null: no manifest that can be read. A manifest without a uuid is still a manifest.
async function readPackFolder(root: string, base: string, kind: PackKind, folder: string): Promise<{ pack?: InstalledPack } | null> {
  const manifest = (await readGameJson(root, path.join(packsDir(base, kind), folder, 'manifest.json')).catch(() => undefined)) as { header?: { uuid?: unknown; version?: unknown } } | undefined;
  if (manifest === undefined) return null;
  const uuid = manifest?.header?.uuid;
  return typeof uuid === 'string' ? { pack: { kind, folder, uuid: uuid.trim().toLowerCase(), version: versionOf(manifest.header.version) } } : {};
}

/** The packs under `base` (mc-data or a world), each in its own folder or one folder further down. */
export async function findPacks(root: string, base = root): Promise<InstalledPack[]> {
  const packs: InstalledPack[] = [];
  for (const kind of PACK_KINDS) {
    const add = async (folder: string) => {
      const read = await readPackFolder(root, base, kind, folder);
      if (read?.pack) packs.push(read.pack);
      return read !== null;
    };
    for (const folder of await foldersIn(root, packsDir(base, kind), MAX_PACK_FOLDERS)) {
      if (await add(folder)) continue;
      for (const nested of await foldersIn(root, path.join(packsDir(base, kind), folder), MAX_NESTED_FOLDERS)) await add(`${folder}/${nested}`);
    }
  }
  return packs;
}

// Copied out of the container's sight and renamed in, so a half-copied pack never exists. Returns the folder taken.
export async function addPackFolder(mcData: string, stagingParent: string, kind: PackKind, source: string, names: string[]): Promise<string> {
  const directory = packsDir(mcData, kind);
  await assertContained(mcData, directory);
  await fs.ensureDir(directory);

  let folder: string | undefined;
  for (const name of names) {
    if (
      !(await fs.lstat(path.join(directory, name)).then(
        () => true,
        () => false,
      ))
    ) {
      folder = name;
      break;
    }
  }
  folder ??= `${names[0]}_${randomUUID()}`;

  const staging = path.join(stagingParent, `.placing-${randomUUID()}`);
  try {
    await fs.copy(source, staging, { errorOnExist: true });
    await fs.rename(staging, path.join(directory, folder));
  } finally {
    await fs.remove(staging);
  }
  return folder;
}

// Only a folder that still holds the pack put there; anything else is someone else's now.
export async function removePackFolder(mcData: string, kind: PackKind, folder: string, uuid: string): Promise<boolean> {
  if (!isFolderName(folder)) return false;
  const directory = packsDir(mcData, kind);
  await assertContained(mcData, directory);
  if ((await readPackFolder(mcData, mcData, kind, folder))?.pack?.uuid !== uuid.toLowerCase()) return false;
  await fs.remove(path.join(directory, folder));
  return true;
}
