const PREFIX = /^\S+\s+\[[^\]]+ INFO\]\s+/;
const PLAYER_LINE = /^Player (connected|disconnected): (.{1,64}?), xuid: (\d*)(?:,.*)?$/;

/** Who is on, from the log since the server started; null when that log cannot say. */
export function bedrockPlayers(logs: string): string[] | null {
  // Sessions per player: a second join before the first one's leave must not end with that leave.
  const on = new Map<string, { name: string; sessions: number }>();
  let fromTheStart = false;

  for (const line of logs.split('\n')) {
    // eslint-disable-next-line no-control-regex -- Server consoles emit ANSI color escapes.
    const clean = line.replace(/\u001b\[[0-9;]*m|\r/g, '');
    const prefix = PREFIX.exec(clean);
    if (!prefix) continue;
    const message = clean.slice(prefix[0].length);
    // Proof that no earlier join was rotated or cut away.
    if (message.startsWith('Server started.')) fromTheStart = true;
    if (!/^Player (dis)?connected:/.test(message)) continue;
    const match = PLAYER_LINE.exec(message);
    if (!match) return null;
    const [, event, name, xuid] = match;
    const key = xuid || name;
    const sessions = (on.get(key)?.sessions ?? 0) + (event === 'connected' ? 1 : -1);
    if (sessions > 0) on.set(key, { name, sessions });
    else on.delete(key);
  }

  return fromTheStart ? [...on.values()].map((player) => player.name) : null;
}
