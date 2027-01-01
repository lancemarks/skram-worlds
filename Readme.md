<div align="center">

# Skram Worlds

**A web panel for Minecraft Java and Bedrock servers that run in Docker**

A modified fork of [Minepanel](https://github.com/Ketbome/minepanel) by Ketbome, licensed [AGPL-3.0](LICENSE)

</div>

Not an official Minecraft product. Not approved by or associated with Mojang or Microsoft.

Skram Worlds is built for its maintainer's own household, and the source of each release is published. There is no public container image and no promise of support. Skram Worlds is not endorsed by Ketbome. For a supported panel with published images, use Minepanel.

## What differs from Minepanel

Modified since December 2026.

- The panel carries the Skram Worlds name and logo. Its source and bug-report links point to this project, and the sidebar links to Minepanel as "Based on Minepanel". The GitHub star counter is gone.
- The version label shows only in a build given `APP_VERSION`, and links to that release. The steps below give none. The panel shows no update notice and no one-click update.
- Three themes, Overworld (light, the default), Nether and The End, replace light and dark.
- Line icons replace the bundled pictures, with a new CC0 set for block-game ideas.
- Bedrock servers have a Worlds tab: add a `.mcworld` or `.zip`, and switch the world being played. Download gives a world back as a `.mcworld`, with the add-ons it uses inside. A switch brings the game mode, difficulty and cheats saved with that world. A world that uses packs the server does not have is marked, and names them by title and id. A `pack-names.json` in the data folder gives titles the world itself does not carry.
- A Bedrock server's add-ons are on or off for each world. Turning one on or off changes that world alone, and switching worlds changes none. An add-on is listed under the name Minecraft shows.
- Only administrators can change an existing server's edition, server type, port or restart policy (retries included), turn its backups or Auto-Stop on and off, or change its backup method and restic repository and password.
- The Files tab and two home page buttons (create server, files) are hidden from users who lack the right to use them.
- The server list and the server page header show a server's name instead of its ID.
- A server menu entry that is off says why, on hover, keyboard focus and tap, and in search.
- An API token can call `GET /auth/me` to read its own role and access.

Some text in the panel still says Minepanel.

## Build from source

You need Git, Docker with Compose v2, and OpenSSL.

```bash
git clone https://github.com/lancemarks/skram-worlds.git
cd skram-worlds
echo "JWT_SECRET=$(openssl rand -base64 32)" > .env
docker compose -f docker-compose.development.yml up --build -d
```

Open http://localhost:3000 and create the first administrator account.

`main` is the latest release, and each one is listed under [releases](https://github.com/lancemarks/skram-worlds/releases). To update, run `git pull`, then the `docker compose` line again.

Use `docker-compose.development.yml`, which builds this source. The other Compose files pull Minepanel's published images, so they run stock Minepanel.

To check and build the code without Docker, you need Node 24 or later and pnpm 10:

```bash
corepack enable
pnpm install
pnpm verify   # lint, typecheck and tests
pnpm build
```

To run the panel, use Docker: the backend writes under `/app`, which exists in its container.

Settings are the same as Minepanel's, so its [documentation](https://minepanel.ketbome.com) applies. That site describes stock Minepanel. The pages in [`doc/`](doc/) include this fork's changes to behavior, but their install and update steps are for stock Minepanel. Follow this page for those.

## Versions

A release is named `v<Minepanel version>-skram.<n>`. `v1.14.10-skram.2` is built on Minepanel 1.14.10, and `2` counts the Skram Worlds releases on that version. A release can also hold changes Minepanel made after that version.

Minepanel's releases are merged in from time to time, on no schedule. The history of `main` is Minepanel's plus one commit for each Skram Worlds release.

## Bugs and security

If a bug also happens on stock Minepanel, report it to [Minepanel](https://github.com/Ketbome/minepanel/issues). Report bugs in what differs [here](https://github.com/lancemarks/skram-worlds/issues/new/choose). Report a vulnerability privately, as the [security policy](SECURITY.md) says.

## Credits and license

[Minepanel](https://github.com/Ketbome/minepanel) is the work of [Ketbome](https://github.com/Ketbome) and its [contributors](https://github.com/Ketbome/minepanel/graphs/contributors), and most of this code is theirs. If it is useful to you, [buy Ketbome a coffee](https://buymeacoffee.com/pims2711y).

The server containers are [itzg](https://github.com/itzg)'s images: [Java](https://github.com/itzg/docker-minecraft-server), [Bedrock](https://github.com/itzg/docker-minecraft-bedrock-server), [backups](https://github.com/itzg/docker-mc-backup), [mc-router](https://github.com/itzg/mc-router) and [Velocity](https://github.com/itzg/docker-bungeecord). Sounds are CC0, listed in the [sound credits](frontend/public/sounds/CREDITS.md).

The code is licensed [AGPL-3.0](LICENSE). [TRADEMARK.md](TRADEMARK.md) is Minepanel's policy about the Minepanel name and logo. It is not a policy about Skram Worlds.
