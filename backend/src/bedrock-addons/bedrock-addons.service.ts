import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios, { AxiosInstance } from 'axios';
import AdmZip from 'adm-zip';
import * as fs from 'fs-extra';
import * as path from 'node:path';
import { DockerComposeService } from 'src/docker-compose/docker-compose.service';
import { assertContained } from 'src/common/fs/contained-path';
import { withFileMutation } from 'src/common/fs/server-file-operations';
import { SettingsService } from 'src/users/services/settings.service';
import { ImportBedrockAddonDto } from './dto/import-bedrock-addon.dto';
import { addPackFolder, asLists, findPacks, isFolderName, listWorlds, PACK_KINDS, readLevelName, readPackName, readWorldLists, removePackFolder, writeWorldLists } from './pack-files';
import { fromWorld, isAddonOn, listKey, removeAddonPacks, ShelfAddon, turnAddon, versionOf, WorldPackLists } from './world-pack-lists';

const PACK_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type AddonPackKind = 'behavior' | 'resource';
type AddonSource = 'upload' | 'curseforge';

export interface BedrockAddonPack {
  uuid: string;
  version: number[];
  kind: AddonPackKind;
  name: string;
  relativePath: string;
  // The folder under mc-data the panel put this pack in; absent when a copy was already there by hand.
  folder?: string;
}

export interface BedrockAddonRecord {
  id: string;
  name: string;
  source: AddonSource;
  fileName: string;
  // Only in a registry from before add-ons were per world.
  enabled?: boolean;
  createdAt: string;
  downloadPath: string;
  packs: BedrockAddonPack[];
  providerProjectId?: string;
  providerFileId?: number;
}

export interface BedrockAddonRegistry {
  addons: BedrockAddonRecord[];
  version?: number;
}

const REGISTRY_VERSION = 2;
const UNTRANSLATED = 'pack.name';

export const MAX_BEDROCK_ADDON_SIZE = 128 * 1024 * 1024;

export interface AddonSearchResult {
  projectId: string;
  fileId?: number;
  name: string;
  slug: string;
  summary: string;
  iconUrl?: string;
  downloads?: number;
  fileName?: string;
  importable: boolean;
}

@Injectable()
export class BedrockAddonsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(BedrockAddonsService.name);
  private readonly SERVERS_DIR: string;
  private readonly CURSEFORGE_API_BASE = 'https://api.curseforge.com/v1';
  private readonly MAX_SCAN_DEPTH = 4;
  private curseForgeBedrockGameId?: number;
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(
    private readonly configService: ConfigService,
    private readonly settingsService: SettingsService,
    private readonly dockerComposeService: DockerComposeService,
  ) {
    this.SERVERS_DIR = this.configService.get<string>('serversDir');
    fs.ensureDirSync(this.SERVERS_DIR);
  }

  async onApplicationBootstrap() {
    const entries = await fs.readdir(this.SERVERS_DIR, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (!entry.isDirectory() || !/^[a-zA-Z0-9_-]+$/.test(entry.name)) continue;
      if (!(await fs.pathExists(this.getRegistryPath(entry.name)))) continue;
      await this.locked(entry.name, async () => {}).catch((error) => {
        this.logger.error(`Could not move the add-ons of server ${entry.name} to per world`, error as Error);
      });
    }
  }

  // Reads only: nothing here may write.
  async listAddons(serverId: string, world?: string) {
    const live = await this.requireServer(serverId);
    const mcData = this.getMcDataPath(serverId);
    const registry = await this.readRegistry(serverId);
    const worlds = await this.worldsOf(mcData, live);
    const chosen = this.pickWorld(worlds, world ?? live);
    const shelf = this.shelfOf(registry);
    const lists = new Map(await Promise.all(worlds.map(async (name) => [name, await readWorldLists(mcData, name)] as const)));

    const carried = new Map<string, Promise<Set<string>>>();
    const ownOf = (name: string) => carried.get(name) ?? carried.set(name, this.carriedKeys(mcData, name)).get(name);
    const addons = [];
    // Registry order is the order they were installed in
    for (const [index, addon] of registry.addons.entries()) {
      const removedFrom = [];
      for (const name of worlds) {
        const before = asLists(lists.get(name));
        // The world's folder is read only when deleting could change its lists.
        if (this.differs(before, removeAddonPacks(shelf, before, addon.id)) && this.differs(before, removeAddonPacks(shelf, before, addon.id, await ownOf(name)))) removedFrom.push(name);
      }
      addons.push({
        ...addon,
        on: isAddonOn(shelf[index], asLists(lists.get(chosen))),
        fromWorld: fromWorld(shelf[index], asLists(lists.get(chosen)), await ownOf(chosen)),
        usedIn: worlds.filter((name) => isAddonOn(shelf[index], asLists(lists.get(name)))),
        removedFrom,
      });
    }

    return { levelName: live, world: chosen, readable: PACK_KINDS.every((kind) => lists.get(chosen)[kind]), worlds, addons };
  }

  async importUploadedAddon(serverId: string, file: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException('File is required');
    }

    await this.ensureServerDirectories(serverId);
    const downloadsDir = this.getDownloadsPath(serverId);
    const safeFileName = await this.resolveAvailableFileName(downloadsDir, this.sanitizeFileName(file.originalname || 'addon.zip'));
    const downloadPath = path.join(downloadsDir, safeFileName);
    await fs.writeFile(downloadPath, file.buffer);

    return this.importStoredArchive(serverId, {
      source: 'upload',
      fileName: safeFileName,
      downloadPath,
      displayName: path.parse(safeFileName).name,
    });
  }

  async searchCurseForgeAddons(
    userId: number,
    serverId: string,
    query: { q?: string; pageSize?: number; index?: number },
  ) {
    await this.ensureServerDirectories(serverId);
    const apiKey = await this.getCurseForgeApiKey(userId);
    const client = this.getCurseForgeClient(apiKey);
    const gameId = await this.getCurseForgeBedrockGameId(client);
    const pageSize = Math.min(Math.max(query.pageSize ?? 12, 1), 50);
    const index = Math.max(query.index ?? 0, 0);

    try {
      const response = await client.get('/mods/search', {
        params: {
          gameId,
          searchFilter: query.q,
          pageSize,
          index,
          sortField: 2,
          sortOrder: 'desc',
        },
      });

      return {
        data: (response.data.data || []).map((item: any) => {
          const importableFile = this.pickImportableFile(item.latestFiles || []);
          return {
            projectId: String(item.id),
            fileId: importableFile?.id,
            name: item.name,
            slug: item.slug,
            summary: item.summary || '',
            iconUrl: item.logo?.thumbnailUrl || item.logo?.url,
            downloads: item.downloadCount,
            fileName: importableFile?.fileName,
            importable: !!importableFile,
          } satisfies AddonSearchResult;
        }),
        pagination: {
          index,
          pageSize,
          resultCount: response.data.pagination?.resultCount ?? 0,
          totalCount: response.data.pagination?.totalCount ?? 0,
        },
      };
    } catch (error) {
      this.handleCurseForgeError(error, 'Error searching Bedrock add-ons in CurseForge');
    }
  }

  async importCurseForgeAddon(userId: number, serverId: string, payload: ImportBedrockAddonDto, enable = false) {
    await this.ensureServerDirectories(serverId);
    const apiKey = await this.getCurseForgeApiKey(userId);
    const client = this.getCurseForgeClient(apiKey);
    const projectId = Number.parseInt(payload.projectId, 10);

    if (!Number.isFinite(projectId) || projectId <= 0) {
      throw new BadRequestException('Invalid projectId');
    }

    try {
      const file = payload.fileId
        ? await this.getCurseForgeFile(client, projectId, payload.fileId)
        : await this.getLatestCurseForgeImportableFile(client, projectId);

      if (!file?.downloadUrl) {
        throw new BadRequestException('CurseForge did not provide a downloadable add-on file');
      }

      const downloadsDir = this.getDownloadsPath(serverId);
      const safeFileName = await this.resolveAvailableFileName(downloadsDir, this.sanitizeFileName(file.fileName || `curseforge-addon-${projectId}.zip`));
      const destinationPath = path.join(downloadsDir, safeFileName);

      const response = await axios.get(file.downloadUrl, {
        responseType: 'arraybuffer',
        timeout: 60000,
        maxRedirects: 5,
        maxContentLength: MAX_BEDROCK_ADDON_SIZE,
        maxBodyLength: MAX_BEDROCK_ADDON_SIZE,
        validateStatus: (status) => status >= 200 && status < 300,
      });

      await fs.writeFile(destinationPath, response.data);
      const imported = await this.importStoredArchive(serverId, {
        source: 'curseforge',
        fileName: safeFileName,
        downloadPath: destinationPath,
        displayName: path.parse(safeFileName).name,
        providerProjectId: String(projectId),
        providerFileId: file.id,
      });

      if (enable) {
        await this.setAddonEnabled(serverId, imported.addon.id, true);
      }

      return imported;
    } catch (error) {
      this.handleCurseForgeError(error, 'Error importing Bedrock add-on from CurseForge');
    }
  }

  // Writes one world's two pack lists and nothing else.
  async setAddonEnabled(serverId: string, addonId: string, enabled: boolean, world?: string) {
    const live = await this.requireServer(serverId);

    return this.locked(serverId, async () => {
      const mcData = this.getMcDataPath(serverId);
      const registry = await this.readRegistryStrict(serverId);
      const addon = this.findAddon(registry, addonId);
      const worlds = await this.worldsOf(mcData, live);
      const target = this.pickWorld(worlds, world ?? live);
      const worldPath = path.join(mcData, 'worlds', target);
      await assertContained(mcData, worldPath);

      const before = await readWorldLists(mcData, target);
      if (!PACK_KINDS.every((kind) => before[kind])) {
        throw new ConflictException(`The add-on list of world "${target}" cannot be read, so it was left as it is`);
      }
      const shelf = this.shelfOf(registry);
      const own = await this.carriedKeys(mcData, target);
      const locked = fromWorld(shelf.find((item) => item.id === addonId), asLists(before), own);
      if (locked === 'same' && !enabled) throw new ConflictException(`This add-on is part of world "${target}", so it cannot be turned off there`);
      if (locked === 'other' && enabled) throw new ConflictException(`World "${target}" has its own version of this add-on, which stays`);
      const after = turnAddon(shelf, asLists(before), addonId, enabled, own);
      // The live world of a server that has never started has no folder yet.
      await fs.ensureDir(worldPath);
      await writeWorldLists(mcData, target, before, after);

      return { success: true, addon, levelName: target, live: target === live };
    });
  }

  // `shown`: the worlds the person was told would lose the add-on when they confirmed.
  async deleteAddon(serverId: string, addonId: string, confirmed = false, shown: string[] = []) {
    const live = await this.requireServer(serverId);

    return this.locked(serverId, async () => {
      const mcData = this.getMcDataPath(serverId);
      const registry = await this.readRegistryStrict(serverId);
      const addon = this.findAddon(registry, addonId);
      const shelf = this.shelfOf(registry);

      const changes = [];
      for (const world of await listWorlds(mcData)) {
        const before = await readWorldLists(mcData, world);
        if (!PACK_KINDS.every((kind) => before[kind])) {
          throw new ConflictException(`The add-on list of world "${world}" cannot be read, so nothing was deleted`);
        }
        const after = removeAddonPacks(shelf, asLists(before), addonId, await this.carriedKeys(mcData, world));
        if (this.differs(asLists(before), after)) changes.push({ world, before, after });
      }
      const usedIn = changes.map(({ world }) => world);
      if (usedIn.length && !confirmed) {
        return { success: false, usedIn, levelName: live };
      }
      if (usedIn.some((world) => !shown.includes(world))) {
        throw new ConflictException({ statusCode: 409, error: 'Conflict', message: 'More worlds use this add-on now', usedIn });
      }

      // Worlds first, so that a failure here leaves the add-on installed.
      for (const { world, before, after } of changes) await writeWorldLists(mcData, world, before, after);
      registry.addons = registry.addons.filter((item) => item !== addon);
      await this.removePlacedPacks(serverId, addon, registry);
      await fs.remove(path.join(this.getExtractedPath(serverId), addonId));

      const addonsPath = this.getAddonsPath(serverId);
      const downloadFile = path.resolve(addonsPath, addon.downloadPath ?? '');
      if (downloadFile.startsWith(addonsPath + path.sep)) {
        await fs.remove(downloadFile);
      } else {
        this.logger.warn(`Skipping unsafe addon download path for ${addonId}: ${addon.downloadPath}`);
      }

      await this.writeRegistry(serverId, registry);
      return { success: true, usedIn, levelName: live };
    });
  }

  // For cleared server data: the shelf stays installed, so its files go back.
  async restoreShelfFiles(serverId: string) {
    await this.requireServer(serverId);
    return this.locked(serverId, async () => {
      const registry = await this.readRegistryStrict(serverId);
      for (const addon of registry.addons) await this.placeAddon(serverId, registry, addon);
      if (registry.addons.length) await this.writeRegistry(serverId, registry);
      return { success: true };
    });
  }

  private async importStoredArchive(
    serverId: string,
    payload: {
      source: AddonSource;
      fileName: string;
      downloadPath: string;
      displayName: string;
      providerProjectId?: string;
      providerFileId?: number;
    },
  ) {
    return this.locked(serverId, () => this.unpackArchive(serverId, payload));
  }

  private async unpackArchive(serverId: string, payload: Parameters<BedrockAddonsService['importStoredArchive']>[1]) {
    this.ensureArchiveExtension(payload.fileName);

    const addonId = this.createAddonId();
    const extractedDir = path.join(this.getExtractedPath(serverId), addonId);
    const unpackedDir = path.join(extractedDir, 'unpacked');
    await fs.ensureDir(unpackedDir);

    try {
      const zip = new AdmZip(payload.downloadPath);
      zip.extractAllTo(unpackedDir, true);
      await this.expandNestedArchives(unpackedDir);
      const manifests = await this.findAddonManifests(unpackedDir);

      if (manifests.length === 0) {
        throw new BadRequestException('The add-on does not contain a valid Bedrock manifest.json');
      }

      const packs = await this.persistAddonPacks(extractedDir, unpackedDir, manifests);
      if (packs.length === 0) {
        throw new BadRequestException('No behavior or resource packs were found in the add-on');
      }

      const registry = await this.readRegistryStrict(serverId);
      const addon: BedrockAddonRecord = {
        id: addonId,
        name: this.resolveAddonName(payload.displayName, packs),
        source: payload.source,
        fileName: payload.fileName,
        createdAt: new Date().toISOString(),
        downloadPath: path.relative(this.getAddonsPath(serverId), payload.downloadPath),
        packs,
        providerProjectId: payload.providerProjectId,
        providerFileId: payload.providerFileId,
      };

      try {
        await this.placeAddon(serverId, registry, addon);
        // A new shelf has nothing from before to move.
        if (!registry.addons.length) registry.version = REGISTRY_VERSION;
        registry.addons.push(addon);
        await this.writeRegistry(serverId, registry);
      } catch (error) {
        await this.removePlacedPacks(serverId, addon, registry);
        throw error;
      }

      return { success: true, addon };
    } catch (error) {
      await fs.remove(extractedDir);
      throw error;
    }
  }

  private async persistAddonPacks(
    extractedDir: string,
    unpackedDir: string,
    manifests: Array<{ manifestPath: string; manifestDir: string; kind: AddonPackKind; name: string; uuid: string; version: number[] }>,
  ): Promise<BedrockAddonPack[]> {
    const packs: BedrockAddonPack[] = [];
    const seen = new Set<string>();

    for (const manifest of manifests) {
      const key = `${manifest.kind}:${manifest.uuid}`;
      if (seen.has(key)) {
        continue;
      }

      const targetDirName = manifest.kind === 'behavior' ? 'behavior_packs' : 'resource_packs';
      const destinationDir = path.join(extractedDir, targetDirName, manifest.uuid);
      await fs.ensureDir(path.dirname(destinationDir));
      await fs.copy(manifest.manifestDir, destinationDir, { overwrite: true, errorOnExist: false });

      packs.push({
        uuid: manifest.uuid,
        version: manifest.version,
        kind: manifest.kind,
        name: await readPackName(extractedDir, destinationDir, manifest.name),
        relativePath: path.relative(extractedDir, destinationDir),
      });
      seen.add(key);
    }

    await fs.remove(unpackedDir);
    return packs;
  }

  private async findAddonManifests(rootDir: string) {
    const manifests: Array<{ manifestPath: string; manifestDir: string; kind: AddonPackKind; name: string; uuid: string; version: number[] }> = [];
    await this.walkForManifests(rootDir, 0, manifests);
    return manifests;
  }

  private async expandNestedArchives(rootDir: string) {
    const archives = await this.findNestedArchives(rootDir);

    for (const archivePath of archives) {
      const archiveName = path.basename(archivePath, path.extname(archivePath));
      const destinationDir = path.join(path.dirname(archivePath), archiveName);

      if (await fs.pathExists(destinationDir)) {
        continue;
      }

      try {
        await fs.ensureDir(destinationDir);
        const zip = new AdmZip(archivePath);
        zip.extractAllTo(destinationDir, true);
      } catch (error) {
        this.logger.warn(`Could not extract nested Bedrock archive: ${archivePath}`);
        this.logger.debug(String(error));
        await fs.remove(destinationDir);
      }
    }
  }

  private async findNestedArchives(rootDir: string) {
    const archives: string[] = [];
    await this.walkForArchives(rootDir, 0, archives);
    return archives;
  }

  private async walkForArchives(currentDir: string, depth: number, archives: string[]): Promise<void> {
    if (depth > this.MAX_SCAN_DEPTH) {
      return;
    }

    const entries = await fs.readdir(currentDir, { withFileTypes: true });

    for (const entry of entries) {
      const entryPath = path.join(currentDir, entry.name);

      if (entry.isFile() && this.isSupportedArchive(entry.name)) {
        archives.push(entryPath);
        continue;
      }

      if (entry.isDirectory()) {
        await this.walkForArchives(entryPath, depth + 1, archives);
      }
    }
  }

  private async walkForManifests(
    currentDir: string,
    depth: number,
    manifests: Array<{ manifestPath: string; manifestDir: string; kind: AddonPackKind; name: string; uuid: string; version: number[] }>,
  ): Promise<void> {
    if (depth > this.MAX_SCAN_DEPTH) {
      return;
    }

    const entries = await fs.readdir(currentDir, { withFileTypes: true });
    const manifestEntry = entries.find((entry) => entry.isFile() && entry.name === 'manifest.json');
    if (manifestEntry) {
      const manifestPath = path.join(currentDir, manifestEntry.name);
      const parsed = await this.parseManifest(manifestPath);
      if (parsed) {
        manifests.push({
          manifestPath,
          manifestDir: currentDir,
          kind: parsed.kind,
          name: parsed.name,
          uuid: parsed.uuid,
          version: parsed.version,
        });
      }
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue;
      }
      await this.walkForManifests(path.join(currentDir, entry.name), depth + 1, manifests);
    }
  }

  private async parseManifest(manifestPath: string): Promise<{ kind: AddonPackKind; name: string; uuid: string; version: number[] } | null> {
    try {
      const content = await fs.readJson(manifestPath);
      const header = content?.header;
      const modules = Array.isArray(content?.modules) ? content.modules : [];
      const uuid = typeof header?.uuid === 'string' ? header.uuid.trim() : '';
      const version = versionOf(header?.version);
      const name = typeof header?.name === 'string' && header.name.trim() ? header.name.trim() : path.basename(path.dirname(manifestPath));

      // The uuid names directories on disk, so anything but a real UUID is refused.
      if (!PACK_UUID_PATTERN.test(uuid) || version.length === 0) {
        return null;
      }

      const types = modules
        .map((module: any) => module?.type)
        .filter((value: unknown): value is string => typeof value === 'string');

      if (types.some((type) => type === 'resources')) {
        return { kind: 'resource', name, uuid, version };
      }

      if (types.some((type) => type === 'data' || type === 'script' || type === 'client_data')) {
        return { kind: 'behavior', name, uuid, version };
      }

      return null;
    } catch {
      return null;
    }
  }

  // One change to a server's shelf or worlds at a time, on a registry that has been moved to per world.
  private locked<T>(serverId: string, operation: () => Promise<T>): Promise<T> {
    const run = (this.queues.get(serverId) ?? Promise.resolve()).then(() =>
      withFileMutation(this.SERVERS_DIR, serverId, async () => {
        await this.migrate(serverId);
        return operation();
      }),
    );
    this.queues.set(serverId, run.catch(() => {}));
    return run;
  }

  // Once: the server-wide `enabled` goes, and every shelf add-on gets its files. No world's lists change.
  private async migrate(serverId: string) {
    const registry = await this.readRegistryStrict(serverId).catch(() => null);
    if (!registry?.addons.length || registry.version >= REGISTRY_VERSION) return;

    const mcData = this.getMcDataPath(serverId);
    const installed = await findPacks(mcData);
    for (const addon of registry.addons) {
      // An enabled add-on's folders named by uuid were the panel's own copies.
      if (addon.enabled) {
        for (const pack of addon.packs) {
          if (installed.some((found) => found.kind === pack.kind && found.folder === pack.uuid && found.uuid === pack.uuid.toLowerCase())) pack.folder = pack.uuid;
        }
      }
      delete addon.enabled;
    }

    let complete = true;
    for (const addon of registry.addons) {
      await this.placeAddon(serverId, registry, addon).catch((error) => {
        complete = false;
        this.logger.error(`Could not place the files of add-on "${addon.name}" on server ${serverId}`, error as Error);
      });
    }
    // Without the version, the files that are missing are tried again.
    if (complete) registry.version = REGISTRY_VERSION;
    await this.writeRegistry(serverId, registry);
  }

  private ownedFolders(addons: BedrockAddonRecord[]) {
    return new Set(addons.flatMap((addon) => addon.packs.filter((pack) => pack.folder).map((pack) => `${pack.kind}/${pack.folder}`)));
  }

  // The same version already there by hand, under any folder name, gets no second copy.
  private async placeAddon(serverId: string, registry: BedrockAddonRegistry, addon: BedrockAddonRecord) {
    const mcData = this.getMcDataPath(serverId);

    for (const pack of addon.packs) {
      // The uuid becomes a folder name.
      if (!PACK_UUID_PATTERN.test(pack.uuid)) continue;
      const wanted = listKey(pack.kind, pack.uuid, pack.version);
      const installed = (await findPacks(mcData)).filter((found) => listKey(found.kind, found.uuid, found.version) === wanted);
      if (pack.folder && installed.some((found) => found.folder === pack.folder)) continue;

      delete pack.folder;
      const owned = this.ownedFolders([...registry.addons, addon]);
      if (installed.some((found) => !owned.has(`${pack.kind}/${found.folder}`))) continue;

      pack.folder = installed[0]?.folder
        ?? await addPackFolder(mcData, this.getAddonsPath(serverId), pack.kind, path.join(this.getExtractedPath(serverId), addon.id, pack.relativePath), [pack.uuid, `${pack.uuid}_${pack.version.join('.')}`]);
    }
  }

  // `registry` no longer holds the add-on; a folder another one shares stays.
  private async removePlacedPacks(serverId: string, addon: BedrockAddonRecord, registry: BedrockAddonRegistry) {
    const shared = this.ownedFolders(registry.addons.filter((item) => item !== addon));
    for (const pack of addon.packs) {
      if (!pack.folder || shared.has(`${pack.kind}/${pack.folder}`)) continue;
      const removed = await removePackFolder(this.getMcDataPath(serverId), pack.kind, pack.folder, pack.uuid);
      if (!removed) this.logger.warn(`Leaving ${pack.kind}_packs/${pack.folder}: it no longer holds the pack the panel put there`);
    }
  }

  private shelfOf(registry: BedrockAddonRegistry): ShelfAddon[] {
    return registry.addons.map(({ id, packs }) => ({ id, packs: packs.map(({ uuid, kind, version }) => ({ uuid, kind, version })) }));
  }

  // List keys of the packs a world carries inside its own folder: no add-on action removes those.
  private async carriedKeys(mcData: string, world: string): Promise<Set<string>> {
    const packs = await findPacks(mcData, path.join(mcData, 'worlds', world));
    return new Set(packs.flatMap((pack) => listKey(pack.kind, pack.uuid, pack.version) ?? []));
  }

  // Both ways of removing only ever filter, so the lengths tell.
  private differs(before: WorldPackLists, after: WorldPackLists) {
    return PACK_KINDS.some((kind) => after[kind].length !== before[kind].length);
  }

  private async worldsOf(mcData: string, live: string) {
    const worlds = await listWorlds(mcData);
    return [live, ...worlds.filter((name) => name !== live)];
  }

  private pickWorld(worlds: string[], name: string) {
    if (!worlds.includes(name)) throw new NotFoundException('This server has no world with that name');
    return name;
  }

  private findAddon(registry: BedrockAddonRegistry, addonId: string) {
    const addon = registry.addons.find((item) => item.id === addonId);
    if (!addon) throw new NotFoundException('Add-on not found');
    return addon;
  }

  private async readRegistry(serverId: string): Promise<BedrockAddonRegistry> {
    return this.readRegistryStrict(serverId).catch(() => ({ addons: [] }));
  }

  // No registry means no add-ons; one that cannot be read or understood throws.
  private async readRegistryStrict(serverId: string): Promise<BedrockAddonRegistry> {
    const content = await fs.readJson(this.getRegistryPath(serverId)).catch((error) => {
      if (error.code === 'ENOENT') return { addons: [] };
      throw error;
    });
    if (!Array.isArray(content?.addons)) {
      throw new Error('registry.json has no list of addons');
    }
    for (const addon of content.addons) await this.translateName(serverId, addon);
    return { addons: content.addons, version: content.version };
  }

  // Add-ons installed before names were looked up. Kept in the file at the next change.
  private async translateName(serverId: string, addon: BedrockAddonRecord) {
    if (addon?.name !== UNTRANSLATED || !Array.isArray(addon.packs)) return;
    const extractedDir = path.join(this.getExtractedPath(serverId), addon.id);
    for (const pack of addon.packs) pack.name = await readPackName(extractedDir, path.join(extractedDir, pack.relativePath), pack.name);
    addon.name = this.resolveAddonName(path.parse(addon.fileName).name, addon.packs);
  }

  private async writeRegistry(serverId: string, registry: BedrockAddonRegistry) {
    await fs.writeJson(this.getRegistryPath(serverId), registry, { spaces: 2 });
  }

  // Returns the live world. The config is the truth: server.properties names the old one until a restart.
  private async requireServer(serverId: string): Promise<string> {
    this.validateServerId(serverId);
    const config = await this.ensureBedrockServer(serverId);
    if (!await fs.pathExists(this.getServerPath(serverId))) {
      throw new NotFoundException('Server not found');
    }
    const configured = config.worldLevelName;
    return configured && isFolderName(configured) ? configured : this.resolveLevelName(serverId);
  }

  private async ensureServerDirectories(serverId: string) {
    await this.requireServer(serverId);

    await fs.ensureDir(this.getAddonsPath(serverId));
    await fs.ensureDir(this.getDownloadsPath(serverId));
    await fs.ensureDir(this.getExtractedPath(serverId));
    await fs.ensureDir(this.getMcDataPath(serverId));
  }

  private async ensureBedrockServer(serverId: string) {
    const config = await this.dockerComposeService.getServerConfig(serverId);

    if (!config) {
      throw new NotFoundException('Server not found');
    }

    if (config.edition !== 'BEDROCK') {
      throw new BadRequestException('Bedrock add-ons are only available for Bedrock servers');
    }
    return config;
  }

  private getCurseForgeClient(apiKey: string): AxiosInstance {
    return axios.create({
      baseURL: this.CURSEFORGE_API_BASE,
      timeout: 10000,
      headers: {
        'x-api-key': apiKey,
        Accept: 'application/json',
      },
    });
  }

  private async getCurseForgeApiKey(userId: number) {
    const cfApiKey = await this.settingsService.getCfApiKey(userId);
    if (!cfApiKey) {
      throw new BadRequestException('CurseForge API key not configured. Please add it in settings.');
    }
    return cfApiKey;
  }

  private async getCurseForgeBedrockGameId(client: AxiosInstance) {
    if (this.curseForgeBedrockGameId) {
      return this.curseForgeBedrockGameId;
    }

    for (let page = 0; page < 6; page++) {
      const response = await client.get('/games', {
        params: {
          index: page * 50,
          pageSize: 50,
        },
      });

      const game = (response.data.data || []).find((item: any) => {
        const slug = String(item.slug || '').toLowerCase();
        const name = String(item.name || '').toLowerCase();
        return slug.includes('minecraft-bedrock') || name.includes('minecraft bedrock');
      });

      if (game?.id) {
        this.curseForgeBedrockGameId = game.id;
        return game.id;
      }

      if ((response.data.data || []).length < 50) {
        break;
      }
    }

    throw new BadRequestException('Could not resolve the CurseForge Minecraft Bedrock game ID');
  }

  private async getCurseForgeFile(client: AxiosInstance, projectId: number, fileId: number) {
    const response = await client.get(`/mods/${projectId}/files/${fileId}`);
    const file = response.data?.data;
    if (!file) {
      throw new NotFoundException('CurseForge file not found');
    }

    if (!file.downloadUrl) {
      const downloadResponse = await client.get(`/mods/${projectId}/files/${fileId}/download-url`);
      file.downloadUrl = downloadResponse.data?.data;
    }

    return file;
  }

  private async getLatestCurseForgeImportableFile(client: AxiosInstance, projectId: number) {
    const response = await client.get(`/mods/${projectId}`);
    const project = response.data?.data;
    const latest = this.pickImportableFile(project?.latestFiles || []);

    if (latest) {
      return latest;
    }

    const filesResponse = await client.get(`/mods/${projectId}/files`, {
      params: { pageSize: 50, index: 0 },
    });
    const file = this.pickImportableFile(filesResponse.data?.data || []);
    if (!file) {
      throw new BadRequestException('No importable add-on archive was found in CurseForge');
    }

    return file;
  }

  private pickImportableFile(files: any[]) {
    return files.find((file) => {
      if (!file?.downloadUrl && !file?.id) {
        return false;
      }
      return this.isSupportedArchive(file.fileName);
    });
  }

  private handleCurseForgeError(error: unknown, message: string): never {
    if (error instanceof HttpException) {
      throw error;
    }

    this.logger.error(message, error as Error);
    if (axios.isAxiosError(error)) {
      if (error.response?.status === 403) {
        throw new HttpException('Invalid CurseForge API key', HttpStatus.FORBIDDEN);
      }

      throw new HttpException(
        error.response?.data?.message || message,
        error.response?.status || HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }

    throw new HttpException(message, HttpStatus.INTERNAL_SERVER_ERROR);
  }

  private validateServerId(serverId: string) {
    if (!/^[a-zA-Z0-9_-]+$/.test(serverId)) {
      throw new BadRequestException('Invalid server ID');
    }
  }

  private async resolveLevelName(serverId: string) {
    const value = await readLevelName(this.getMcDataPath(serverId));
    // server.properties is written by the game container, so the name must stay one path segment.
    return value && value !== '..' && path.basename(value) === value && !value.includes('\\') ? value : this.resolveFallbackLevelName(serverId);
  }

  private async resolveFallbackLevelName(serverId: string) {
    const worldsPath = path.join(this.getMcDataPath(serverId), 'worlds');

    if (await fs.pathExists(worldsPath)) {
      const entries = await fs.readdir(worldsPath, { withFileTypes: true });
      const directories = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);

      if (directories.includes('world')) {
        return 'world';
      }

      if (directories.length === 1) {
        return directories[0];
      }

      if (directories.includes('Bedrock level')) {
        return 'Bedrock level';
      }
    }

    return 'world';
  }

  private getServerPath(serverId: string) {
    return path.join(this.SERVERS_DIR, serverId);
  }

  private getAddonsPath(serverId: string) {
    return path.join(this.getServerPath(serverId), 'addons');
  }

  private getDownloadsPath(serverId: string) {
    return path.join(this.getAddonsPath(serverId), 'downloads');
  }

  private getExtractedPath(serverId: string) {
    return path.join(this.getAddonsPath(serverId), 'extracted');
  }

  private getRegistryPath(serverId: string) {
    return path.join(this.getAddonsPath(serverId), 'registry.json');
  }

  private getMcDataPath(serverId: string) {
    return path.join(this.getServerPath(serverId), 'mc-data');
  }

  private ensureArchiveExtension(fileName: string) {
    if (!this.isSupportedArchive(fileName)) {
      throw new BadRequestException('Only .mcaddon, .mcpack and .zip files are supported');
    }
  }

  private isSupportedArchive(fileName: string) {
    return /\.(mcaddon|mcpack|zip)$/i.test(fileName);
  }

  private sanitizeFileName(fileName: string) {
    const sanitized = fileName.replaceAll(/[^a-zA-Z0-9._-]/g, '-');
    return sanitized || 'addon.zip';
  }

  private async resolveAvailableFileName(dirPath: string, fileName: string) {
    const parsed = path.parse(fileName);
    let candidate = `${parsed.name}${parsed.ext}`;
    let counter = 1;

    while (await fs.pathExists(path.join(dirPath, candidate))) {
      candidate = `${parsed.name}-${counter}${parsed.ext}`;
      counter += 1;
    }

    return candidate;
  }

  private resolveAddonName(displayName: string, packs: BedrockAddonPack[]) {
    const firstNamedPack = packs.find((pack) => pack.name?.trim() && pack.name !== UNTRANSLATED);
    return firstNamedPack?.name || displayName;
  }

  private createAddonId() {
    return `addon-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  }
}
