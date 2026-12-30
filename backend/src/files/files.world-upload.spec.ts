import { ForbiddenException, NotFoundException } from '@nestjs/common';
import * as fs from 'fs-extra';
import os from 'node:os';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import { AccessControlService } from 'src/users/services/access-control.service';
import { FilesController } from './files.controller';
import { UploadSessionsService, WORLD_UPLOAD_KIND } from './upload-sessions.service';

describe('FilesController without file rights', () => {
  const user = { id: 1, role: 'USER', permissions: {}, serverAccess: ['kid'] };
  const req = () => Object.assign(Readable.from([Buffer.from('data')]), { user: { userId: 1 }, headers: {} }) as any;
  let root: string;
  let sessions: UploadSessionsService;
  let controller: FilesController;
  let world: string;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'world-upload-'));
    const filesService = { assertUploadTarget: jest.fn() };
    sessions = new UploadSessionsService({ get: () => root } as any, filesService as any);
    controller = new FilesController(filesService as any, sessions, { getRequestUser: jest.fn().mockResolvedValue(user) } as any, new AccessControlService());
    ({ id: world } = await sessions.createFor(WORLD_UPLOAD_KIND, 1, 'kid', 'fort.mcworld', 4, async () => undefined));
  });

  afterEach(async () => {
    sessions.onModuleDestroy();
    await fs.remove(root);
  });

  it('takes the chunks, offset and abort of a world import', async () => {
    expect(await controller.getUpload(req(), 'kid', world)).toEqual({ offset: 0 });
    expect(await controller.appendUpload(req(), 'kid', world, 0)).toEqual({ offset: 4 });
    expect(await controller.abortUpload(req(), 'kid', world)).toEqual({ success: true });
  });

  it('still needs access to the server', async () => {
    const { id } = await sessions.createFor(WORLD_UPLOAD_KIND, 1, 'other', 'fort.mcworld', 4, async () => undefined);

    await expect(controller.getUpload(req(), 'other', id)).rejects.toThrow('access to this server');
    await expect(controller.appendUpload(req(), 'other', id, 0)).rejects.toThrow('access to this server');
    await expect(controller.abortUpload(req(), 'other', id)).rejects.toThrow('access to this server');
  });

  it('refuses the chunk routes for any other session', async () => {
    const { id: managed } = await sessions.create(1, 'kid', 'a.jar', 4, false);
    const { id: modpack } = await sessions.createFor('modpack', 1, 'kid', 'a.zip', 4, async () => undefined);

    for (const id of [managed, modpack, 'not-a-session']) {
      await expect(controller.getUpload(req(), 'kid', id)).rejects.toThrow(ForbiddenException);
      await expect(controller.appendUpload(req(), 'kid', id, 0)).rejects.toThrow(ForbiddenException);
      await expect(controller.abortUpload(req(), 'kid', id)).rejects.toThrow(ForbiddenException);
    }
  });

  it("does not lend a world session to another user or server", async () => {
    const { id } = await sessions.createFor(WORLD_UPLOAD_KIND, 2, 'kid', 'fort.mcworld', 4, async () => undefined);

    await expect(controller.getUpload(req(), 'kid', id)).rejects.toThrow(ForbiddenException);
    await expect(controller.getUpload(req(), 'other', world)).rejects.toThrow(ForbiddenException);
  });

  it('refuses every other file route, and finishing a world there', async () => {
    const res = {} as any;
    const calls: Array<() => Promise<unknown>> = [
      () => controller.listFiles(req(), 'kid'),
      () => controller.readFile(req(), 'kid', 'a'),
      () => controller.downloadFile(req(), 'kid', 'a', res),
      () => controller.downloadZip(req(), 'kid', 'a', res),
      () => controller.getFileInfo(req(), 'kid', 'a'),
      () => controller.writeFile(req(), 'kid', { path: 'a', content: '' }),
      () => controller.createDirectory(req(), 'kid', { path: 'a' }),
      () => controller.uploadFile(req(), 'kid', '', '', undefined as any),
      () => controller.uploadMultipleFiles(req(), 'kid', '', [], {}),
      () => controller.createUpload(req(), 'kid', { name: 'a', size: 4 }),
      () => controller.completeUpload(req(), 'kid', world),
      () => controller.rename(req(), 'kid', { path: 'a', newName: 'b' }),
      () => controller.deleteFile(req(), 'kid', 'a'),
    ];

    for (const call of calls) await expect(call()).rejects.toThrow(ForbiddenException);
  });

  it('keeps a finished world out of the file manager', async () => {
    await expect(sessions.complete(1, 'kid', world, false)).rejects.toThrow(NotFoundException);
  });
});
