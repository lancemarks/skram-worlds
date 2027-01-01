import { BadRequestException, HttpException, HttpStatus, Injectable, Logger, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import AdmZip from 'adm-zip';
import * as fs from 'fs-extra';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { parseUncompressed, simplify } from 'prismarine-nbt';
import { assertContained } from 'src/common/fs/contained-path';
import { readLevelName } from 'src/bedrock-addons/pack-files';
import { withFileMutation } from 'src/common/fs/server-file-operations';
import { DockerComposeService } from 'src/docker-compose/docker-compose.service';
import { WORLD_IMPORTS_DIR } from 'src/files/files.service';
import { MAX_WORLD_ENTRY_COUNT, MAX_WORLD_ENTRY_SIZE, MAX_WORLD_NAME_BYTES, MAX_WORLD_UNPACKED_SIZE } from './bedrock-worlds.limits';
import { ServerConfig } from './dto/server-config.model';
import type { MissingPack } from './world-packs';
import { missingPacksOf, packKeysIn, readPackNames } from './world-packs.files';

export interface BedrockWorld {
  name: string;
  levelName: string;
  displayName?: string;
  selected: boolean;
  missingPacks?: MissingPack[];
}

const SERVER_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const MAX_TEXT_FILE_BYTES = 4096;
const MAX_LEVEL_DAT_BYTES = 256 * 1024;
const LEVEL_DAT_HEADER_BYTES = 8;
const GAME_MODES = ['survival', 'creative', 'adventure'] as const;
const DIFFICULTIES = ['peaceful', 'easy', 'normal', 'hard'] as const;
const FILE_TYPE_MASK = 0o170000;
const SYMLINK_TYPE = 0o120000;
const STORED_METHOD = 0;

export type WorldRules = Pick<ServerConfig, 'gameMode' | 'difficulty' | 'allowCheats'>;

export function sanitizeWorldName(input: string): string {
  const cleaned = input
    .replaceAll(/§./g, '')
    .replaceAll(/[\p{Cc}/\\]/gu, '')
    .replace(/^[.\s]+/, '');

  let name = '';
  for (const char of cleaned) {
    if (Buffer.byteLength(name + char) > MAX_WORLD_NAME_BYTES) break;
    name += char;
  }
  return name.trim() || 'World';
}

@Injectable()
export class BedrockWorldsService {
  private readonly logger = new Logger(BedrockWorldsService.name);
  private readonly serversDir: string;
  private readonly dataDir: string;

  constructor(
    configService: ConfigService,
    private readonly dockerComposeService: DockerComposeService,
  ) {
    this.serversDir = configService.get('serversDir');
    this.dataDir = configService.get('dataDir');
    // No import survives a restart, so anything staged is what a crash left behind.
    fs.removeSync(path.join(this.serversDir, WORLD_IMPORTS_DIR));
  }

  // Read-only: mc-data/worlds holds the live world. `withPacks` false reads no pack list, so no world is marked as missing any.
  async list(serverId: string, withPacks = true): Promise<BedrockWorld[]> {
    const config = await this.getConfig(serverId);
    const mcData = this.mcDataPath(serverId);
    const worldsDir = path.join(mcData, 'worlds');
    await assertContained(mcData, worldsDir);

    const live = await this.liveWorldName(mcData, config);
    const entries = await fs.readdir(worldsDir, { withFileTypes: true }).catch(() => []);
    const worlds: BedrockWorld[] = [];
    const serverPacks = this.serverPacks(mcData);
    const packNames = this.packNames();

    for (const entry of entries) {
      // A name with control characters would break out of its line in server.properties.
      if (!entry.isDirectory() || /\p{Cc}/u.test(entry.name)) continue;
      const directory = path.join(worldsDir, entry.name);
      const levelDatPath = path.join(directory, 'level.dat');
      if (!(await this.isContained(mcData, levelDatPath))) continue;
      const levelDat = await fs.lstat(levelDatPath).catch(() => null);
      if (!levelDat?.isFile()) continue;

      const missing = withPacks ? await missingPacksOf(mcData, directory, serverPacks, packNames) : [];
      worlds.push(this.describe(entry.name, await this.readDisplayName(mcData, directory), entry.name === live, missing));
    }

    return worlds.sort((a, b) => a.name.localeCompare(b.name));
  }

  // server.properties holds one set of rules for every world, so a switch takes the world's own from its level.dat.
  async readRules(serverId: string, levelName: string): Promise<WorldRules> {
    const mcData = this.mcDataPath(serverId);
    const file = path.join(mcData, 'worlds', levelName, 'level.dat');
    if (!(await this.isContained(mcData, file))) return {};
    const stats = await fs.lstat(file).catch(() => null);
    if (!stats?.isFile() || stats.size > MAX_LEVEL_DAT_BYTES) return {};

    try {
      const level = simplify(parseUncompressed((await fs.readFile(file)).subarray(LEVEL_DAT_HEADER_BYTES), 'little'));
      const gameMode = GAME_MODES[level.GameType];
      const difficulty = DIFFICULTIES[level.Difficulty];
      return {
        ...(gameMode && { gameMode }),
        ...(difficulty && { difficulty }),
        ...(typeof level.commandsEnabled === 'number' && { allowCheats: level.commandsEnabled === 1 }),
      };
    } catch (error) {
      this.logger.warn(`Could not read the rules of world "${levelName}": ${(error as Error).message}`);
      return {};
    }
  }

  // Checked before a chunked upload starts, so a refused file costs no transfer.
  async assertImportTarget(serverId: string, fileName: string): Promise<void> {
    await this.getConfig(serverId);
    if (!/\.(mcworld|zip)$/i.test(fileName)) {
      throw new BadRequestException('A world must be a .mcworld or .zip file');
    }
  }

  async importArchive(serverId: string, fileName: string, archivePath: string): Promise<BedrockWorld> {
    await this.assertImportTarget(serverId, fileName);
    const config = await this.getConfig(serverId);

    return withFileMutation(this.serversDir, serverId, async () => {
      // Out of the game container's reach, and on mc-data's filesystem so a finished world is renamed into place.
      const staging = path.join(this.serversDir, WORLD_IMPORTS_DIR, randomUUID());
      try {
        await fs.ensureDir(staging);
        await this.unpack(archivePath, staging);
        const displayName = await this.readDisplayName(staging, staging);
        const name = await this.moveIntoPlace(serverId, config, staging, sanitizeWorldName(displayName ?? fileName.replace(/\.(mcworld|zip)$/i, '')));
        this.logger.log(`Imported world "${name}" for server ${serverId}`);
        const mcData = this.mcDataPath(serverId);
        const missing = await missingPacksOf(mcData, path.join(mcData, 'worlds', name), this.serverPacks(mcData), this.packNames());
        return this.describe(name, displayName, false, missing);
      } finally {
        await fs.remove(staging);
      }
    });
  }

  private describe(name: string, displayName: string | undefined, selected: boolean, missingPacks: MissingPack[]): BedrockWorld {
    return { name, levelName: name, ...(displayName && { displayName }), selected, ...(missingPacks.length > 0 && { missingPacks }) };
  }

  // Shelf, hand-copied and shipped packs all sit in these folders. Read on first need, then kept for the call.
  private serverPacks(mcData: string): () => Promise<Set<string>> {
    let ids: Promise<Set<string>> | undefined;
    return () => (ids ??= packKeysIn(mcData, mcData));
  }

  private packNames(): () => Promise<unknown> {
    let names: Promise<unknown> | undefined;
    return () => (names ??= readPackNames(this.dataDir));
  }

  private async getConfig(serverId: string): Promise<ServerConfig> {
    if (!SERVER_ID_PATTERN.test(serverId)) {
      throw new BadRequestException('Invalid server ID');
    }
    const config = await this.dockerComposeService.getServerConfig(serverId);
    if (!config) {
      throw new NotFoundException(`Server with ID "${serverId}" not found`);
    }
    if (config.edition !== 'BEDROCK') {
      throw new BadRequestException('World import is only available for Bedrock servers');
    }
    return config;
  }

  private mcDataPath(serverId: string): string {
    return path.join(this.serversDir, serverId, 'mc-data');
  }

  private async liveWorldName(mcData: string, config: ServerConfig): Promise<string | undefined> {
    return config.worldLevelName || readLevelName(mcData);
  }

  private isContained(root: string, target: string): Promise<boolean> {
    return assertContained(root, target).then(
      () => true,
      () => false,
    );
  }

  // The game container writes these folders: a link or a huge file is not read.
  private async readDisplayName(root: string, worldDir: string): Promise<string | undefined> {
    const file = path.join(worldDir, 'levelname.txt');
    if (!(await this.isContained(root, file))) return undefined;
    const stats = await fs.lstat(file).catch(() => null);
    if (!stats?.isFile() || stats.size > MAX_TEXT_FILE_BYTES) return undefined;

    const content = await fs.readFile(file, 'utf8');
    return content.split('\n')[0].trim() || undefined;
  }

  private openArchive(archivePath: string): AdmZip {
    return new AdmZip(archivePath);
  }

  private async unpack(archivePath: string, destination: string): Promise<void> {
    const tooLarge = () => new PayloadTooLargeException('The world in this archive is too large');

    try {
      const zip = this.openArchive(archivePath);
      if (zip.getEntryCount() > MAX_WORLD_ENTRY_COUNT) throw tooLarge();

      let declared = 0;
      const entries = zip.getEntries().map((entry) => {
        const name = entry.entryName.replaceAll('\\', '/');
        const isLink = ((entry.header.attr >>> 16) & FILE_TYPE_MASK) === SYMLINK_TYPE;
        if (isLink || name.startsWith('/') || /^[a-z]:/i.test(name) || name.includes('\0') || name.split('/').includes('..')) {
          throw new BadRequestException('The archive holds an unsafe path or link');
        }
        declared += entry.header.size;
        return { entry, name };
      });
      if (declared > MAX_WORLD_UNPACKED_SIZE) throw tooLarge();

      const prefix = this.findWorldPrefix(entries.map(({ name }) => name));
      let written = 0;
      for (const { entry, name } of entries) {
        if (!name.startsWith(prefix) || name.startsWith('__MACOSX/')) continue;
        const target = path.join(destination, name.slice(prefix.length));
        if (entry.isDirectory) {
          await fs.ensureDir(target);
          continue;
        }
        // getData() stops inflating at the declared size but copies a stored entry at its real length, so cap both.
        const { size, method, compressedSize } = entry.header;
        if (Math.max(size, method === STORED_METHOD ? compressedSize : 0) > MAX_WORLD_ENTRY_SIZE) throw tooLarge();
        const data = entry.getData();
        written += data.length;
        if (written > MAX_WORLD_UNPACKED_SIZE) throw tooLarge();
        await fs.ensureDir(path.dirname(target));
        await fs.writeFile(target, data, { flag: 'wx' });
      }
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if ((error as NodeJS.ErrnoException).code === 'ENOSPC') {
        throw new HttpException('Not enough free disk space for this world', HttpStatus.INSUFFICIENT_STORAGE);
      }
      this.logger.warn(`Could not unpack a world archive: ${(error as Error).message}`);
      throw new BadRequestException('The archive is damaged or cannot be read');
    }
  }

  private findWorldPrefix(names: string[]): string {
    if (names.includes('level.dat')) return '';

    const folders = names.filter((name) => /^[^/]+\/level\.dat$/.test(name) && !name.startsWith('__MACOSX/'));
    if (folders.length === 0) {
      throw new BadRequestException('This archive is not a world: it has no level.dat');
    }
    if (folders.length > 1) {
      throw new BadRequestException('This archive holds more than one world');
    }
    return folders[0].slice(0, -'level.dat'.length);
  }

  private async moveIntoPlace(serverId: string, config: ServerConfig, staging: string, baseName: string): Promise<string> {
    const mcData = this.mcDataPath(serverId);
    const worldsDir = path.join(mcData, 'worlds');
    await assertContained(mcData, worldsDir);

    const created: string[] = [];
    for (const directory of [mcData, worldsDir]) {
      if (!(await fs.pathExists(directory))) created.push(directory);
    }
    await fs.ensureDir(worldsDir);

    const [uid, gid] = [config.uid, config.gid].map((id) => (id && /^\d+$/.test(id) ? Number(id) : 1000));
    await this.giveTo(staging, created, uid, gid);

    // The live name counts as taken even before its folder exists.
    const live = await this.liveWorldName(mcData, config);
    const taken = new Set([...(await fs.readdir(worldsDir)), ...(live ? [live] : [])].map((name) => name.toLowerCase()));

    for (let attempt = 1; ; attempt++) {
      const name = attempt === 1 ? baseName : `${baseName} (${attempt})`;
      if (taken.has(name.toLowerCase())) continue;

      const target = path.join(worldsDir, name);
      await assertContained(mcData, target);
      // mkdir claims the name: two imports at once cannot land on one folder.
      try {
        await fs.mkdir(target);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        continue;
      }
      try {
        await fs.rename(staging, target);
      } catch (error) {
        await fs.rmdir(target);
        throw error;
      }
      return name;
    }
  }

  // The panel runs as root and the game as uid:gid. Start fixes ownership, restart does not.
  private async giveTo(staging: string, alsoOwn: string[], uid: number, gid: number): Promise<void> {
    const entries = await fs.readdir(staging, { recursive: true });
    const targets = [...alsoOwn, staging, ...entries.map((entry) => path.join(staging, String(entry)))];
    try {
      for (const target of targets) {
        await fs.chown(target, uid, gid);
      }
    } catch (error) {
      this.logger.warn(`Could not set the owner of an imported world: ${(error as Error).message}`);
    }
  }
}
