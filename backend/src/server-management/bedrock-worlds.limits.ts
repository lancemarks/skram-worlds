// The whole archive is read into memory to unpack it.
export const MAX_WORLD_ARCHIVE_SIZE = 512 * 1024 * 1024;
export const MAX_WORLD_UNPACKED_SIZE = 2 * 1024 * 1024 * 1024;
// Each file is inflated whole in memory.
export const MAX_WORLD_ENTRY_SIZE = 64 * 1024 * 1024;
export const MAX_WORLD_ENTRY_COUNT = 50_000;
// Bytes, so that a " (999)" suffix still fits any filesystem's 255.
export const MAX_WORLD_NAME_BYTES = 80;
