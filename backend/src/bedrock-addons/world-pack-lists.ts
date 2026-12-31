// Which shelf add-ons a world uses is what its own two pack lists say. Entries are kept whole.
// A list names a pack by uuid and version, and Bedrock loads it only when both match exactly.
export type PackKind = 'behavior' | 'resource';
export type ShelfPack = { uuid: string; kind: PackKind; version: number[] };
export type ShelfAddon = { id: string; packs: ShelfPack[] };
export type WorldPackEntry = { pack_id?: unknown; version?: unknown; [key: string]: unknown } | null;
export type WorldPackLists = Record<PackKind, WorldPackEntry[]>;

/** Three numbers from [1, 2, 3] or "1.2.3", else none. */
export function versionOf(version: unknown): number[] {
  const parts = Array.isArray(version) ? version : typeof version === 'string' ? version.split('.') : [];
  const numbers = parts.map((part) => Number.parseInt(String(part), 10));
  return numbers.length === 3 && numbers.every(Number.isFinite) ? numbers : [];
}

/** The one match rule: the same key is the same pack. Undefined matches nothing. */
export function packKey(uuid: unknown, version: unknown): string | undefined {
  const numbers = versionOf(version);
  return typeof uuid === 'string' && numbers.length ? `${uuid.trim().toLowerCase()}@${numbers.join('.')}` : undefined;
}

/** A pack key within one of the two lists. */
export function listKey(kind: PackKind, uuid: unknown, version: unknown): string | undefined {
  const key = packKey(uuid, version);
  return key && `${kind}:${key}`;
}

const NONE: ReadonlySet<string> = new Set();
const keyOf = (pack: ShelfPack) => listKey(pack.kind, pack.uuid, pack.version);
const keysOf = (addon: ShelfAddon) => new Set(addon.packs.map(keyOf).filter(Boolean));
const entryKey = (kind: PackKind, entry: WorldPackEntry) => listKey(kind, entry?.pack_id, entry?.version);
const names = (entry: WorldPackEntry, uuid: string) => typeof entry?.pack_id === 'string' && entry.pack_id.toLowerCase() === uuid.toLowerCase();

export function isAddonOn(addon: ShelfAddon, lists: WorldPackLists): boolean {
  return addon.packs.length > 0 && addon.packs.every((pack) => lists[pack.kind].some((entry) => entryKey(pack.kind, entry) === keyOf(pack)));
}

/**
 * Whether the add-on's switch belongs to the world, which lists a pack of it that it carries inside (`own`, list keys):
 * `same` is on and cannot go off, `other` is another version, which cannot be replaced.
 */
export function fromWorld(addon: ShelfAddon, lists: WorldPackLists, own: ReadonlySet<string>): 'same' | 'other' | undefined {
  const carried = addon.packs.flatMap((pack) => lists[pack.kind].filter((entry) => names(entry, pack.uuid) && own.has(entryKey(pack.kind, entry))).map((entry) => entryKey(pack.kind, entry) === keyOf(pack)));
  const on = isAddonOn(addon, lists);
  if (on && carried.includes(true)) return 'same';
  return !on && carried.includes(false) ? 'other' : undefined;
}

function without(lists: WorldPackLists, gone: Set<string>): WorldPackLists {
  const keep = (kind: PackKind) => lists[kind].filter((entry) => !gone.has(entryKey(kind, entry)));
  return { behavior: keep('behavior'), resource: keep('resource') };
}

export function turnAddon(shelf: ShelfAddon[], lists: WorldPackLists, addonId: string, on: boolean, own = NONE): WorldPackLists {
  const addon = shelf.find((item) => item.id === addonId);
  if (!addon) return lists;

  if (!on) {
    const gone = keysOf(addon);
    // A pack shared with another add-on that is on stays, as long as this one still ends up off.
    for (const other of shelf) {
      if (other === addon || !isAddonOn(other, lists)) continue;
      const theirs = keysOf(other);
      if ([...gone].every((key) => theirs.has(key)) || [...theirs].every((key) => keysOf(addon).has(key))) continue;
      for (const key of theirs) gone.delete(key);
    }
    for (const key of own) gone.delete(key);
    return without(lists, gone);
  }

  const next: WorldPackLists = { behavior: [...lists.behavior], resource: [...lists.resource] };
  const added: WorldPackLists = { behavior: [], resource: [] };
  for (const pack of addon.packs) {
    const wanted = keyOf(pack);
    const list = next[pack.kind];
    // Another version of this pack gives way, unless the world carries it inside.
    const replaced = (entry: WorldPackEntry) => names(entry, pack.uuid) && entryKey(pack.kind, entry) !== wanted && !own.has(entryKey(pack.kind, entry));
    const at = list.findIndex(replaced);
    const there = list.some((entry) => entryKey(pack.kind, entry) === wanted);
    next[pack.kind] = list.flatMap((entry, index) => (!replaced(entry) ? [entry] : index === at && !there ? [{ ...entry, version: pack.version }] : []));
    if (!there && at < 0) added[pack.kind].push({ pack_id: pack.uuid, version: pack.version });
  }
  // First in a list is the highest priority: what was turned on last wins.
  return { behavior: [...added.behavior, ...next.behavior], resource: [...added.resource, ...next.resource] };
}

export function removeAddonPacks(shelf: ShelfAddon[], lists: WorldPackLists, addonId: string, own = NONE): WorldPackLists {
  const addon = shelf.find((item) => item.id === addonId);
  if (!addon) return lists;
  const gone = keysOf(addon);
  for (const other of shelf) {
    if (other !== addon) for (const key of keysOf(other)) gone.delete(key);
  }
  for (const key of own) gone.delete(key);
  return without(lists, gone);
}
