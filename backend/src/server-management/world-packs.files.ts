import * as path from 'node:path';
import { findPacks, PACK_KINDS, readGameJson } from 'src/bedrock-addons/pack-files';
import { packKey } from 'src/bedrock-addons/world-pack-lists';
import { MissingPack, missingPacks } from './world-packs';

const MAX_NAMES_FILE_BYTES = 256 * 1024;

/** `pack-names.json`, written by whoever runs the panel. Undefined, never an error, when it cannot be used. */
export function readPackNames(dataDir: string): Promise<unknown> {
  return readGameJson(dataDir, path.join(dataDir, 'pack-names.json'), MAX_NAMES_FILE_BYTES).catch(() => undefined);
}

/** Keys (uuid and version) of the packs under `base`. */
export async function packKeysIn(root: string, base: string): Promise<Set<string>> {
  return new Set((await findPacks(root, base)).flatMap(({ uuid, version }) => packKey(uuid, version) ?? []));
}

/** The packs a world needs that neither it nor the server holds. */
export async function missingPacksOf(root: string, world: string, serverPacks: () => Promise<Set<string>>, packNames: () => Promise<unknown>): Promise<MissingPack[]> {
  const read = (suffix: string) => Promise.all(PACK_KINDS.map((kind) => readGameJson(root, path.join(world, `world_${kind}_${suffix}.json`)).catch(() => undefined)));
  const lists = await read('packs');
  // Most worlds name no pack: no manifest is read for them.
  if (missingPacks(lists, [], new Set()).length === 0) return [];

  const present = new Set([...(await serverPacks()), ...(await packKeysIn(root, world))]);
  if (missingPacks(lists, [], present).length === 0) return [];
  return missingPacks(lists, await read('pack_history'), present, await packNames());
}
