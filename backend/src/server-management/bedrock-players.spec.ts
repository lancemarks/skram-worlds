import { bedrockPlayers } from './bedrock-players';

const at = (second: number, message: string) => `2026-12-31T10:00:${String(second).padStart(2, '0')}.000000000Z [2026-12-31 10:00:00:000 INFO] ${message}`;
const started = at(1, 'Server started.');
const joined = (name: string, xuid: string, second = 2) => at(second, `Player connected: ${name}, xuid: ${xuid}`);
const left = (name: string, xuid: string, second = 3) => at(second, `Player disconnected: ${name}, xuid: ${xuid}, pfid: abc`);

describe('who is connected on Bedrock, from the log since the last start', () => {
  it.each<[string, string[], string[] | null]>([
    ['nobody has joined', [started], []],
    ['one is on', [started, joined('Steve', '1')], ['Steve']],
    ['came and went', [started, joined('Steve', '1'), left('Steve', '1')], []],
    ['came back', [started, joined('Steve', '1'), left('Steve', '1'), joined('Steve', '1', 4)], ['Steve']],
    ['two, one left', [started, joined('Steve', '1'), joined('Alex Two', '2'), left('Steve', '1')], ['Alex Two']],
    ['connected twice, left once', [started, joined('Steve', '1'), joined('Steve', '1'), left('Steve', '1')], ['Steve']],
    ['connected twice, left twice', [started, joined('Steve', '1'), joined('Steve', '1'), left('Steve', '1'), left('Steve', '1')], []],
    ['a disconnect too many does not eat the next join', [started, left('Steve', '1'), joined('Steve', '1')], ['Steve']],
    ['offline server without ids', [started, joined('Steve', ''), joined('Alex', ''), left('Alex', '')], ['Steve']],
    ['a terminal log with returns and colors', [`${started}\r`, `${joined('\u001b[33mSteve\u001b[0m', '1')}\r`], ['Steve']],
    ['chat-like text is not a join', [started, at(2, '[Scripting] Player connected: Ghost, xuid: 9')], []],
    ['the log does not reach back to the start', [joined('Steve', '1'), left('Steve', '1')], null],
    ['an empty log', [], null],
    ['a join line it cannot read', [started, at(2, 'Player connected: Steve')], null],
  ])('%s', (_case, lines, expected) => {
    expect(bedrockPlayers(lines.join('\n'))).toEqual(expected);
  });
});
