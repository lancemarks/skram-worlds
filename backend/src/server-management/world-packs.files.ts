import * as path from 'node:path';
import { findPacks, PACK_KINDS, readGameJson } from 'src/bedrock-addons/pack-files';
import { packKey } from 'src/bedrock-addons/world-pack-lists';
import { missingPacks } from './world-packs';

/** Keys (uuid and version) of the packs under `base`. */
export async function packKeysIn(root: string, base: string): Promise<Set<string>> {
  return new Set((await findPacks(root, base)).flatMap(({ uuid, version }) => packKey(uuid, version) ?? []));
}

/** Names of the packs a world needs that neither it nor the server holds. */
export async function missingPacksOf(root: string, world: string, serverPacks: () => Promise<Set<string>>): Promise<string[]> {
  const read = (suffix: string) => Promise.all(PACK_KINDS.map((kind) => readGameJson(root, path.join(world, `world_${kind}_${suffix}.json`)).catch(() => undefined)));
  const lists = await read('packs');
  // Most worlds name no pack: no manifest is read for them.
  if (missingPacks(lists, [], new Set()).length === 0) return [];

  const present = new Set([...(await serverPacks()), ...(await packKeysIn(root, world))]);
  if (missingPacks(lists, [], present).length === 0) return [];
  return missingPacks(lists, await read('pack_history'), present);
}
