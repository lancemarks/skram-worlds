import { ConflictException, HttpException, Injectable, Logger, NotFoundException, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs-extra';
import { randomUUID } from 'node:crypto';
import * as path from 'node:path';
import { readLevelName } from 'src/bedrock-addons/pack-files';
import { withFileMutation } from 'src/common/fs/server-file-operations';
import { DockerComposeService } from 'src/docker-compose/docker-compose.service';
import { WORLD_EXPORTS_DIR } from 'src/files/files.service';
import { bedrockPlayers } from './bedrock-players';
import { ArchiveRefusal, writeWorldArchive } from './bedrock-export.files';
import { BedrockWorldsService, sanitizeWorldName } from './bedrock-worlds.service';
import { ServerManagementService } from './server-management.service';

// A prepared world nobody fetched does not stay on disk.
const KEEP_MS = 15 * 60_000;

export type ExportRefusal = 'confirm' | 'players' | 'unknown' | 'starting' | 'busy';

export interface WorldExport {
  id: string;
  world: string;
  fileName: string;
  state: 'preparing' | 'ready' | 'failed';
  reason?: ExportRefusal | ArchiveRefusal | 'error';
  players?: string[];
  message?: string;
  // The world is ready, but the server that was stopped for it did not come back.
  serverDown?: boolean;
}

const MESSAGES: Record<ExportRefusal, string> = {
  confirm: 'The server has to stop for a moment to copy this world',
  players: 'Someone is playing, so the server was left running',
  unknown: 'Cannot tell who is playing, so the server was left running',
  starting: 'The server is still starting',
  busy: 'A world of this server is already being prepared',
};

const refuse = (reason: ExportRefusal, players?: string[]) => new ConflictException({ statusCode: 409, error: 'Conflict', reason, message: MESSAGES[reason], ...(players && { players }) });

@Injectable()
export class BedrockExportService implements OnModuleDestroy {
  private readonly logger = new Logger(BedrockExportService.name);
  private readonly serversDir: string;
  private readonly directory: string;
  private readonly busy = new Set<string>();
  // One export per server, so disk use stays bounded.
  private readonly exports = new Map<string, { job: WorldExport; expires?: NodeJS.Timeout }>();

  constructor(
    configService: ConfigService,
    private readonly dockerComposeService: DockerComposeService,
    private readonly worlds: BedrockWorldsService,
    private readonly management: ServerManagementService,
  ) {
    this.serversDir = configService.get('serversDir');
    this.directory = path.join(this.serversDir, WORLD_EXPORTS_DIR);
    fs.removeSync(this.directory);
  }

  onModuleDestroy() {
    for (const { expires } of this.exports.values()) clearTimeout(expires);
  }

  // Refusals answer here, at once; the copy itself carries on after the answer.
  async create(serverId: string, worldName: string, mayStop = false): Promise<WorldExport> {
    const world = (await this.worlds.list(serverId, false)).find(({ name }) => name === worldName);
    if (!world) throw new NotFoundException('This server has no world with that name');

    if (this.busy.has(serverId)) throw refuse('busy');
    this.busy.add(serverId);
    let stops: boolean;
    try {
      stops = await this.mustStop(serverId, world.name);
      if (stops) {
        await this.assertNobodyPlaying(serverId);
        if (!mayStop) throw refuse('confirm');
      }
    } catch (error) {
      this.busy.delete(serverId);
      throw error;
    }

    await this.discard(serverId);
    const fileName = `${sanitizeWorldName(world.displayName ?? world.name)}.mcworld`;
    const job: WorldExport = { id: randomUUID(), world: world.name, fileName, state: 'preparing' };
    this.exports.set(serverId, { job });
    void this.build(serverId, job, stops).finally(() => this.busy.delete(serverId));
    return { ...job };
  }

  get(serverId: string, id: string): WorldExport {
    const found = this.exports.get(serverId);
    if (found?.job.id !== id) throw new NotFoundException('That download is gone. Press Download again.');
    return { ...found.job };
  }

  file(serverId: string, id: string): { file: string; fileName: string } {
    const job = this.get(serverId, id);
    if (job.state !== 'ready') throw new NotFoundException('That download is not ready');
    return { file: this.pathOf(job.id), fileName: job.fileName };
  }

  // Only the export named, when one is: a newer one is not an older download's to remove.
  async discard(serverId: string, id?: string): Promise<void> {
    const found = this.exports.get(serverId);
    if (!found || (id && found.job.id !== id)) return;
    clearTimeout(found.expires);
    this.exports.delete(serverId);
    await fs.remove(this.pathOf(found.job.id));
  }

  private pathOf(id: string) {
    return path.join(this.directory, `${id}.mcworld`);
  }

  private async build(serverId: string, job: WorldExport, stops: boolean): Promise<void> {
    try {
      await fs.ensureDir(this.directory);
      if (stops) await this.packStopped(serverId, job);
      else await this.pack(serverId, job);
      job.state = 'ready';
      const found = this.exports.get(serverId);
      found.expires = setTimeout(() => void this.discard(serverId, job.id), KEEP_MS).unref();
    } catch (error) {
      const response = error instanceof HttpException ? (error.getResponse() as Partial<WorldExport>) : {};
      // Only an answer with a reason was written for the person.
      const refusal = response.reason ? response : {};
      this.logger.warn(`Could not prepare world "${job.world}" of server ${serverId}: ${(error as Error).message}`);
      await fs.remove(this.pathOf(job.id)).catch(() => {});
      Object.assign(job, { state: 'failed', reason: refusal.reason ?? 'error', players: refusal.players, message: refusal.message ?? 'The world could not be copied' });
    }
  }

  private async packStopped(serverId: string, job: WorldExport): Promise<void> {
    await this.assertNobodyPlaying(serverId);
    try {
      if (!(await this.management.stopServer(serverId))) throw new Error('The server did not stop');
      await this.pack(serverId, job);
    } finally {
      if (!(await this.isUp(serverId)) && !(await this.management.startServer(serverId))) job.serverDown = true;
    }
  }

  private async pack(serverId: string, job: WorldExport): Promise<void> {
    await withFileMutation(this.serversDir, serverId, () => writeWorldArchive(this.mcDataPath(serverId), job.world, this.pathOf(job.id)));
    // Someone may have started the server meanwhile: a copy of a world being written is not handed out.
    if (await this.mustStop(serverId, job.world).catch(() => true)) {
      throw new Error('The server was started while the world was being copied');
    }
  }

  // Whether the server is writing this world. Throws when that cannot be known.
  private async mustStop(serverId: string, world: string): Promise<boolean> {
    const configured = (await this.dockerComposeService.getServerConfig(serverId))?.worldLevelName;
    // What the running server loaded: it lags the config until a restart.
    const loaded = await readLevelName(this.mcDataPath(serverId));
    if (loaded && loaded !== world && configured !== world) return false;

    const status = await this.management.getServerStatus(serverId);
    if (status === 'running') return true;
    if (status === 'stopped') return false;
    throw refuse(status === 'starting' ? 'starting' : 'unknown');
  }

  private async isUp(serverId: string): Promise<boolean> {
    const status = await this.management.getServerStatus(serverId);
    return status === 'running' || status === 'starting';
  }

  private async assertNobodyPlaying(serverId: string): Promise<void> {
    // The window is cut to the last start. A minute ahead covers a skewed Docker clock.
    const window = await this.management.readPlayerLogWindow(serverId, new Date(0), new Date(Date.now() + 60_000));
    const players = window && !window.truncated ? bedrockPlayers(window.logs) : null;
    if (!players) throw refuse('unknown');
    if (players.length) throw refuse('players', players);
  }

  private mcDataPath(serverId: string) {
    return path.join(this.serversDir, serverId, 'mc-data');
  }
}
