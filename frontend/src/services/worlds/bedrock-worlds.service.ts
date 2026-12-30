import api from "../axios.service";
import { uploadInChunks } from "../files/files.service";
import { ServerConfig } from "@/lib/types/types";

export interface BedrockWorld {
  name: string;
  levelName: string;
  displayName?: string;
  selected: boolean;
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

  import(serverId: string, file: File, onProgress: (percentage: number) => void): Promise<BedrockWorld> {
    const base = `/servers/${serverId}/worlds/uploads`;
    return uploadInChunks<BedrockWorld>(serverId, file, base, { name: file.name, size: file.size }, (id) => `${base}/${id}/complete`, {
      onProgress: (progress) => onProgress(progress.percentage),
    });
  },
};
