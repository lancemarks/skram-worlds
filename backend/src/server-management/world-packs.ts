import { packKey } from 'src/bedrock-addons/world-pack-lists';

const PACK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_REFS_PER_LIST = 128;
const MAX_ENTRIES = 32;
const MAX_NAMED_PACKS = 4096;
const MAX_NAME_CHARS = 80;

const field = (value: unknown, key: string): unknown => (value as Record<string, unknown> | null | undefined)?.[key];
const items = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

// A history name is a string or a map by locale.
function readableName(value: unknown): string | undefined {
  const text = typeof value === 'string' ? value : [field(value, 'en_US'), ...Object.values(value ?? {})].find((entry) => typeof entry === 'string');
  if (typeof text !== 'string') return undefined;
  const clean = text
    .replaceAll(/§.?/g, '')
    .replaceAll(/[\p{Cc}\s]+/gu, ' ')
    .trim();
  return [...clean].slice(0, MAX_NAME_CHARS).join('').trim() || undefined;
}

export interface MissingPack {
  name?: string;
  ids: string[];
}

/** The listed packs `present` (pack keys) lacks, one entry per title: from `histories`, else `namesFile` (same shape), else the list's `pack_name`. */
export function missingPacks(lists: unknown[], histories: unknown[], present: ReadonlySet<string>, namesFile?: unknown): MissingPack[] {
  const names = new Map<string, string>();
  // A later name wins.
  for (const pack of [namesFile, ...histories].flatMap((history) => items(field(history, 'packs')).slice(0, MAX_NAMED_PACKS))) {
    const id = String(field(pack, 'uuid')).toLowerCase();
    const name = readableName(field(pack, 'name'));
    if (name) names.set(id, name);
  }

  const missing = new Map<string, string | undefined>();
  for (const ref of lists.flatMap((list) => items(list).slice(0, MAX_REFS_PER_LIST))) {
    const packId = field(ref, 'pack_id');
    if (typeof packId !== 'string' || !PACK_ID.test(packId) || present.has(packKey(packId, field(ref, 'version')))) continue;
    const id = packId.toLowerCase();
    missing.set(id, names.get(id) ?? missing.get(id) ?? readableName(field(ref, 'pack_name')));
  }

  const entries = new Map<string, MissingPack>();
  for (const [id, name] of missing) {
    const key = name ? `name:${name}` : id;
    const entry = entries.get(key);
    if (entry) entry.ids.push(id);
    else entries.set(key, { ...(name && { name }), ids: [id] });
  }
  return [...entries.values()].slice(0, MAX_ENTRIES).map((entry) => ({ ...entry, ids: entry.ids.sort() }));
}
