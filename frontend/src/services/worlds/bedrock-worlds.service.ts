import api from "../axios.service";
import { uploadInChunks } from "../files/files.service";
import { ServerConfig } from "@/lib/types/types";
import { getPublicEnv } from "@/lib/public-env";

export interface BedrockWorld {
  name: string;
  levelName: string;
  displayName?: string;
  selected: boolean;
  missingPacks?: MissingPack[];
}

export interface MissingPack {
  name?: string;
  ids: string[];
}

export type WorldExportRefusal = "confirm" | "players" | "unknown" | "starting" | "busy" | "lists" | "big" | "error";

export interface WorldExport {
  id: string;
  state: "preparing" | "ready" | "failed";
  reason?: WorldExportRefusal;
  players?: string[];
  serverDown?: boolean;
}

// Must match the backend's MAX_WORLD_ARCHIVE_SIZE.
export const MAX_WORLD_ARCHIVE_SIZE = 512 * 1024 * 1024;

export const bedrockWorldsService = {
  async list(serverId: string): Promise<BedrockWorld[]> {
    const { data } = await api.get(`/servers/${serverId}/worlds`);
    return data;
  },

  async select(serverId: string, levelName: string): Promise<{ success: boolean; restarted: boolean; config: ServerConfig }> {
    const { data } = await api.put(`/servers/${serverId}/worlds/select`, { worldSource: "", worldLevelName: levelName });
    return data;
  },

  async createExport(serverId: string, world: string, mayStop: boolean): Promise<WorldExport> {
    const { data } = await api.post(`/servers/${serverId}/worlds/exports`, { world, mayStop });
    return data;
  },

  async getExport(serverId: string, id: string): Promise<WorldExport> {
    const { data } = await api.get(`/servers/${serverId}/worlds/exports/${id}`);
    return data;
  },

  // A navigation, so the browser saves the file itself; it cannot renew a session, hence getExport first.
  saveExport(serverId: string, id: string): void {
    const link = document.createElement("a");
    link.href = `${getPublicEnv("NEXT_PUBLIC_BACKEND_URL")}/servers/${serverId}/worlds/exports/${id}/file`;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
  },

  import(serverId: string, file: File, onProgress: (percentage: number) => void): Promise<BedrockWorld> {
    const base = `/servers/${serverId}/worlds/uploads`;
    return uploadInChunks<BedrockWorld>(serverId, file, base, { name: file.name, size: file.size }, (id) => `${base}/${id}/complete`, {
      onProgress: (progress) => onProgress(progress.percentage),
    });
  },
};
