import { fromWorld, isAddonOn, packKey, removeAddonPacks, ShelfAddon, turnAddon, versionOf, WorldPackLists } from './world-pack-lists';

const addon = (id: string, ...packs: Array<[kind: 'behavior' | 'resource', uuid: string, version?: number]>): ShelfAddon => ({
  id,
  packs: packs.map(([kind, uuid, version = 1]) => ({ kind, uuid, version: [version, 0, 0] })),
});
const entry = (uuid: string, version = 1) => ({ pack_id: uuid, version: [version, 0, 0] });
const lists = (behavior: unknown[] = [], resource: unknown[] = []) => ({ behavior, resource }) as WorldPackLists;

const mechs = addon('mechs', ['behavior', 'mech-bp', 2], ['resource', 'mech-rp', 2]);
const dogs = addon('dogs', ['behavior', 'dog-bp']);
const cats = addon('cats', ['behavior', 'cat-bp'], ['resource', 'lib']);
const cows = addon('cows', ['behavior', 'cow-bp'], ['resource', 'lib']);
const copy = addon('copy', ['behavior', 'dog-bp']);
const shelf = [mechs, dogs, cats, cows, copy];

// Marketplace content, a pack inside the world, and lines nothing here understands.
const HAND = { pack_id: 'hand', version: [9, 0, 0], subpack: 'hd', pack_name: 'Mine' };
const ODD = { bogus: true };

describe('a world’s pack lists', () => {
  it.each([
    ['turning on names every pack', 'mechs', true, lists(), lists([entry('mech-bp', 2)], [entry('mech-rp', 2)])],
    ['turning on goes first and leaves the rest as it was', 'dogs', true, lists([HAND, ODD, null]), lists([entry('dog-bp'), HAND, ODD, null])],
    ['turning on twice adds nothing', 'dogs', true, lists([HAND, entry('dog-bp')]), lists([HAND, entry('dog-bp')])],
    ['turning on fills in a missing half', 'mechs', true, lists([entry('mech-bp', 2)]), lists([entry('mech-bp', 2)], [entry('mech-rp', 2)])],
    [
      'turning on replaces an entry for another version, keeping its place and keys',
      'mechs',
      true,
      lists([HAND, { ...entry('mech-bp', 1), subpack: 'x' }], [entry('mech-rp', 2)]),
      lists([HAND, { ...entry('mech-bp', 2), subpack: 'x' }], [entry('mech-rp', 2)]),
    ],
    ['turning on replaces a newer entry too', 'mechs', true, lists([entry('mech-bp', 3)], [entry('mech-rp', 2)]), lists([entry('mech-bp', 2)], [entry('mech-rp', 2)])],
    ['turning on leaves one entry of the pack', 'dogs', true, lists([entry('dog-bp', 2), HAND, entry('dog-bp')]), lists([HAND, entry('dog-bp')])],
    ['turning on knows a version written as text', 'dogs', true, lists([{ pack_id: 'dog-bp', version: '1.0.0' }]), lists([{ pack_id: 'dog-bp', version: '1.0.0' }])],
    ['turning on knows a uuid in capitals', 'dogs', true, lists([entry('DOG-BP')]), lists([entry('DOG-BP')])],
    ['turning off removes its packs only', 'mechs', false, lists([HAND, entry('mech-bp', 2), ODD, entry('dog-bp')], [entry('mech-rp', 2)]), lists([HAND, ODD, entry('dog-bp')])],
    ['turning off leaves another version alone', 'mechs', false, lists([entry('mech-bp', 1)], [entry('mech-rp', 3)]), lists([entry('mech-bp', 1)], [entry('mech-rp', 3)])],
    ['turning off what is off changes nothing', 'mechs', false, lists([HAND]), lists([HAND])],
    ['turning off keeps a pack another add-on in the world needs', 'cats', false, lists([entry('cat-bp'), entry('cow-bp')], [entry('lib')]), lists([entry('cow-bp')], [entry('lib')])],
    ['turning off drops a shared pack when the other add-on is off', 'cats', false, lists([entry('cat-bp')], [entry('lib')]), lists()],
    ['turning off one of two copies turns both off', 'dogs', false, lists([entry('dog-bp'), HAND]), lists([HAND])],
    ['an add-on that is not on the shelf changes nothing', 'gone', false, lists([HAND]), lists([HAND])],
  ])('%s', (_case, id, on, before, after) => {
    const frozen = JSON.stringify(before);
    expect(turnAddon(shelf, before, id, on)).toEqual(after);
    expect(JSON.stringify(before)).toBe(frozen);
  });

  it.each([
    ['every pack is named', lists([entry('mech-bp', 2)], [entry('mech-rp', 2)]), true],
    ['one pack is named', lists([entry('mech-bp', 2)]), false],
    ['a pack is in the wrong list', lists([entry('mech-bp', 2), entry('mech-rp', 2)]), false],
    ['another version is named', lists([entry('mech-bp', 1)], [entry('mech-rp', 2)]), false],
    ['nothing is named', lists(), false],
  ])('is on when %s: %#', (_case, world, expected) => {
    expect(isAddonOn(mechs, world)).toBe(expected);
  });

  it('an add-on with no packs is never on', () => {
    expect(isAddonOn(addon('empty'), lists())).toBe(false);
  });

  it.each([
    ['takes half an add-on too', 'mechs', lists([HAND, entry('mech-bp', 2)]), lists([HAND])],
    ['leaves another version of its packs', 'mechs', lists([entry('mech-bp', 1)], [entry('mech-rp', 2)]), lists([entry('mech-bp', 1)])],
    ['keeps what another shelf add-on also has, on or off', 'cats', lists([entry('cat-bp')], [entry('lib')]), lists([], [entry('lib')])],
  ])('removing from the shelf %s', (_case, id, before, after) => {
    expect(removeAddonPacks(shelf, before, id)).toEqual(after);
  });

  // What the world carries inside its own folder, by list.
  const carries = (...packs: Array<[kind: 'behavior' | 'resource', uuid: string, version?: number]>) => new Set(packs.map(([kind, uuid, version = 1]) => `${kind}:${packKey(uuid, [version, 0, 0])}`));
  const both = lists([entry('mech-bp', 2)], [entry('mech-rp', 2)]);

  it.each<[string, boolean, WorldPackLists, WorldPackLists]>([
    ['off keeps what the world carries', false, both, lists([entry('mech-bp', 2)])],
    ['on never replaces what the world carries', true, lists([entry('mech-bp', 1)]), lists([entry('mech-bp', 1)], [entry('mech-rp', 2)])],
  ])('turning %s', (_case, on, before, after) => {
    const own = carries(['behavior', 'mech-bp', on ? 1 : 2]);
    const result = turnAddon(shelf, before, 'mechs', on, own);
    expect(result.resource).toEqual(after.resource);
    expect(result.behavior).toEqual(expect.arrayContaining(after.behavior));
  });

  it('removing from the shelf keeps what the world carries', () => {
    expect(removeAddonPacks(shelf, both, 'mechs', carries(['behavior', 'mech-bp', 2], ['resource', 'mech-rp', 2]))).toEqual(both);
    expect(removeAddonPacks(shelf, both, 'mechs', carries(['behavior', 'mech-bp', 2]))).toEqual(lists([entry('mech-bp', 2)]));
  });

  it.each<[string, WorldPackLists, Set<string>, 'same' | 'other' | undefined]>([
    ['on, and carried inside', both, carries(['behavior', 'mech-bp', 2]), 'same'],
    ['on from the shelf alone', both, carries(), undefined],
    ['off, with another version carried and named', lists([entry('mech-bp', 1)]), carries(['behavior', 'mech-bp', 1]), 'other'],
    ['off, with another version carried but not named', lists(), carries(['behavior', 'mech-bp', 1]), undefined],
    ['off, with half carried at its own version', lists([entry('mech-bp', 2)]), carries(['behavior', 'mech-bp', 2]), undefined],
  ])('an add-on %s is the world’s: %#', (_case, world, own, expected) => {
    expect(fromWorld(mechs, world, own)).toBe(expected);
  });

  it.each<[unknown, number[]]>([
    [[1, 2, 3], [1, 2, 3]],
    ['1.2.3', [1, 2, 3]],
    [['1', '2', '3'], [1, 2, 3]],
    [[1, 2], []],
    ['latest', []],
    [undefined, []],
  ])('reads the version %j', (version, expected) => {
    expect(versionOf(version)).toEqual(expected);
  });
});
