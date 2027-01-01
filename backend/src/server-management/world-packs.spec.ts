import { packKey } from 'src/bedrock-addons/world-pack-lists';
import { MissingPack, missingPacks } from './world-packs';

const A = 'aaaaaaaa-1111-4111-8111-111111111111';
const B = 'bbbbbbbb-2222-4222-8222-222222222222';
const ref = (pack_id: unknown, extra = {}) => ({ pack_id, version: [1, 0, 0], ...extra });
const history = (...packs: [string, unknown][]) => ({ packs: packs.map(([uuid, name]) => ({ uuid, name })) });

const one = (name: string, ...ids: string[]) => ({ name, ids });
const bare = (id: string) => ({ ids: [id] });

describe('missingPacks', () => {
  it.each<[string, unknown[], unknown[], string[], MissingPack[]]>([
    ['a world with no lists', [undefined, undefined], [], [], []],
    ['empty lists', [[], []], [], [], []],
    ['a pack that is there', [[ref(A)], [ref(B)]], [], [A, B], []],
    ['ids compare without case', [[ref(A.toUpperCase())]], [], [A], []],
    ['the same version written as text', [[{ pack_id: A, version: '1.0.0' }]], [], [A], []],
    ['another version than the one here', [[ref(A, { version: [2, 0, 0] })]], [], [A], [bare(A)]],
    ['an entry with no version', [[{ pack_id: A }]], [], [A], [bare(A)]],
    ['no name anywhere: the id alone', [[ref(A)]], [], [], [bare(A)]],
    ['two packs with no name stay apart', [[ref(A)], [ref(B)]], [], [], [bare(A), bare(B)]],
    ['the history name', [[ref(A)]], [history([A, 'Robot Pals'])], [], [one('Robot Pals', A)]],
    ['a history id in another case', [[ref(A)]], [history([A.toUpperCase(), 'Robot Pals'])], [], [one('Robot Pals', A)]],
    ['a listed id in another case is shown lowercase', [[ref(A.toUpperCase())]], [], [], [bare(A)]],
    ['a name by locale, en_US first', [[ref(A)]], [history([A, { de_DE: 'Roboter', en_US: 'Robots' }])], [], [one('Robots', A)]],
    ['a name by locale without en_US', [[ref(A)]], [history([A, { de_DE: 'Roboter' }])], [], [one('Roboter', A)]],
    ['the history before pack_name', [[ref(A, { pack_name: 'Old' })]], [history([A, 'New'])], [], [one('New', A)]],
    ['pack_name without history', [[ref(A, { pack_name: 'Sky Boats' })]], [{ packs: 'junk' }], [], [one('Sky Boats', A)]],
    ['color codes and control characters go', [[ref(A)]], [history([A, '§l§aRobot\n Pals§'])], [], [one('Robot Pals', A)]],
    ['a name of codes only falls back', [[ref(A, { pack_name: '§a' })]], [history([A, '  '])], [], [bare(A)]],
    ['a long name is cut', [[ref(A)]], [history([A, 'x'.repeat(500)])], [], [one('x'.repeat(80), A)]],
    ['a behavior and resource pair with one name is one entry, ids sorted', [[ref(B)], [ref(A)]], [history([A, 'Robot Pals']), history([B, 'Robot Pals'])], [], [one('Robot Pals', A, B)]],
    ['one id in both lists is one entry', [[ref(A)], [ref(A.toUpperCase())]], [], [], [bare(A)]],
    ['one id named by only one of its list entries', [[ref(A)], [ref(A, { pack_name: 'Sky Boats' })]], [], [], [one('Sky Boats', A)]],
    ['a pair with one half here', [[ref(A)], [ref(B)]], [history([A, 'Robot Pals'], [B, 'Robot Pals'])], [A], [one('Robot Pals', B)]],
    ['junk entries are ignored', [[null, 3, {}, ref(7), ref('not-an-id')], { pack_id: A }, 'x'], [null, 'x', { packs: [null, 3] }], [], []],
  ])('%s', (_case, lists, histories, present, missing) => {
    expect(missingPacks(lists, histories, new Set(present.map((id) => packKey(id, [1, 0, 0]))))).toEqual(missing);
  });

  it.each<[string, unknown, unknown[], Record<string, unknown>, MissingPack[]]>([
    ['the names file names a pack', history([A, 'Robot Pals']), [], {}, [one('Robot Pals', A)]],
    ['the names file takes a map by locale', history([A, { de_DE: 'Roboter', en_US: 'Robots' }]), [], {}, [one('Robots', A)]],
    ['the world history beats the names file', history([A, 'From the file']), [history([A, 'From the world'])], {}, [one('From the world', A)]],
    ['the names file beats pack_name', history([A, 'From the file']), [], { pack_name: 'Old' }, [one('From the file', A)]],
    ['a names file of another shape names nothing', [{ uuid: A, name: 'Robot Pals' }], [], {}, [bare(A)]],
    ['a name that is not text names nothing', history([A, 7]), [], {}, [bare(A)]],
    ['no names file', undefined, [], {}, [bare(A)]],
    ['the names file is read up to its entry cap', history(...Array.from({ length: 4096 }, (): [string, string] => [B, 'Filler']), [A, 'Past the cap']), [], {}, [bare(A)]],
  ])('%s', (_case, names, histories, extra, missing) => {
    expect(missingPacks([[ref(A, extra)]], histories, new Set(), names)).toEqual(missing);
  });

  const many = Array.from({ length: 100 }, (_, i) => `${String(i).padStart(8, '0')}-1111-4111-8111-111111111111`);

  it('stops at 32 entries', () => {
    expect(missingPacks([many.map((id) => ref(id))], [], new Set())).toHaveLength(32);
  });

  it('reads 128 refs of each list', () => {
    const ids = many.concat(many.map((id) => id.replace('1111', '2222')));
    const names = history(...ids.map((id): [string, string] => [id, 'One Big Pack']));
    const refs = ids.map((id) => ref(id));
    expect(missingPacks([refs], [names], new Set())[0].ids).toHaveLength(128);
  });
});
