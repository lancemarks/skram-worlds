import { packKey } from 'src/bedrock-addons/world-pack-lists';
import { missingPacks } from './world-packs';

const A = 'aaaaaaaa-1111-4111-8111-111111111111';
const B = 'bbbbbbbb-2222-4222-8222-222222222222';
const ref = (pack_id: unknown, extra = {}) => ({ pack_id, version: [1, 0, 0], ...extra });
const history = (...packs: [string, unknown][]) => ({ packs: packs.map(([uuid, name]) => ({ uuid, name })) });

describe('missingPacks', () => {
  it.each<[string, unknown[], unknown[], string[], string[]]>([
    ['a world with no lists', [undefined, undefined], [], [], []],
    ['empty lists', [[], []], [], [], []],
    ['a pack that is there', [[ref(A)], [ref(B)]], [], [A, B], []],
    ['ids compare without case', [[ref(A.toUpperCase())]], [], [A], []],
    ['the same version written as text', [[{ pack_id: A, version: '1.0.0' }]], [], [A], []],
    ['another version than the one here', [[{ pack_id: A, version: [2, 0, 0] }]], [], [A], [A]],
    ['an entry with no version', [[{ pack_id: A }]], [], [A], [A]],
    ['no name anywhere: the id', [[ref(A)]], [], [], [A]],
    ['the history name', [[ref(A)]], [history([A, 'Robot Pals'])], [], ['Robot Pals']],
    ['a history id in another case', [[ref(A)]], [history([A.toUpperCase(), 'Robot Pals'])], [], ['Robot Pals']],
    ['a name by locale, en_US first', [[ref(A)]], [history([A, { de_DE: 'Roboter', en_US: 'Robots' }])], [], ['Robots']],
    ['a name by locale without en_US', [[ref(A)]], [history([A, { de_DE: 'Roboter' }])], [], ['Roboter']],
    ['the history before pack_name', [[ref(A, { pack_name: 'Old' })]], [history([A, 'New'])], [], ['New']],
    ['pack_name without history', [[ref(A, { pack_name: 'Sky Boats' })]], [{ packs: 'junk' }], [], ['Sky Boats']],
    ['color codes and control characters go', [[ref(A)]], [history([A, '§l§aRobot\n Pals§'])], [], ['Robot Pals']],
    ['a name of codes only falls back', [[ref(A, { pack_name: '§a' })]], [history([A, '  '])], [], [A]],
    ['a long name is cut', [[ref(A)]], [history([A, 'x'.repeat(500)])], [], ['x'.repeat(80)]],
    ['a behavior and resource pair with one name is one line', [[ref(A)], [ref(B)]], [history([A, 'Robot Pals']), history([B, 'Robot Pals'])], [], ['Robot Pals']],
    ['one id in both lists is one line', [[ref(A)], [ref(A)]], [], [], [A]],
    ['a pair with one half here', [[ref(A)], [ref(B)]], [history([A, 'Robot Pals'], [B, 'Robot Pals'])], [A], ['Robot Pals']],
    ['junk entries are ignored', [[null, 3, {}, ref(7), ref('not-an-id')], { pack_id: A }, 'x'], [null, 'x', { packs: [null, 3] }], [], []],
  ])('%s', (_case, lists, histories, present, missing) => {
    expect(missingPacks(lists, histories, new Set(present.map((id) => packKey(id, [1, 0, 0]))))).toEqual(missing);
  });

  it('stops at 32 lines', () => {
    const many = Array.from({ length: 100 }, (_, i) => ref(`${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`));
    expect(missingPacks([many], [], new Set())).toHaveLength(32);
  });
});
