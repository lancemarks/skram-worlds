import { packKey } from 'src/bedrock-addons/world-pack-lists';

const PACK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_REFS_PER_LIST = 128;
const MAX_LINES = 32;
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

/** One line per pack that a world's lists name and `present` (pack keys) does not hold: its name, else its id. */
export function missingPacks(lists: unknown[], histories: unknown[], present: ReadonlySet<string>): string[] {
  const names = new Map<string, string>();
  for (const pack of histories.flatMap((history) => items(field(history, 'packs')))) {
    const id = String(field(pack, 'uuid')).toLowerCase();
    const name = readableName(field(pack, 'name'));
    if (name) names.set(id, name);
  }

  const lines = new Set<string>();
  for (const ref of lists.flatMap((list) => items(list).slice(0, MAX_REFS_PER_LIST))) {
    const id = field(ref, 'pack_id');
    if (typeof id !== 'string' || !PACK_ID.test(id) || present.has(packKey(id, field(ref, 'version')))) continue;
    lines.add(names.get(id.toLowerCase()) ?? readableName(field(ref, 'pack_name')) ?? id);
  }
  return [...lines].slice(0, MAX_LINES);
}
