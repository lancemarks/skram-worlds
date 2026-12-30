import { ForbiddenException } from '@nestjs/common';
import { BedrockWorldsController } from './bedrock-worlds.controller';

describe('BedrockWorldsController', () => {
  const req = { user: { userId: 1 } };
  const user = { id: 1, username: 'kid' };
  const world = { name: 'Sky Fort', levelName: 'Sky Fort', selected: false };
  let service: { assertImportTarget: jest.Mock; importArchive: jest.Mock };
  let uploadSessions: { createFor: jest.Mock; completeFor: jest.Mock };
  let accessControl: { assertServerAccess: jest.Mock };
  let audit: { record: jest.Mock };
  let controller: BedrockWorldsController;

  beforeEach(() => {
    service = { assertImportTarget: jest.fn(), importArchive: jest.fn().mockResolvedValue(world) };
    uploadSessions = {
      createFor: jest.fn(async (_kind, _userId, _serverId, _path, _size, assertTarget: () => Promise<void>) => {
        await assertTarget();
        return { id: 'u1', offset: 0 };
      }),
      completeFor: jest.fn(async (_kind, _userId, _serverId, _id, move: (staged: string, session: { path: string }) => Promise<unknown>) => move('/staged.part', { path: 'fort.mcworld' })),
    };
    accessControl = { assertServerAccess: jest.fn() };
    audit = { record: jest.fn() };
    controller = new BedrockWorldsController(service as any, uploadSessions as any, { getRequestUser: jest.fn().mockResolvedValue(user) } as any, accessControl as any, audit as any);
  });

  it('opens an upload of its own kind, for anyone with access to the server', async () => {
    expect(await controller.createUpload(req, 'kid', { name: 'fort.mcworld', size: 10 })).toEqual({ id: 'u1', offset: 0 });
    expect(uploadSessions.createFor).toHaveBeenCalledWith('bedrock-world', 1, 'kid', 'fort.mcworld', 10, expect.any(Function));
    expect(service.assertImportTarget).toHaveBeenCalledWith('kid', 'fort.mcworld');
    expect(accessControl.assertServerAccess).toHaveBeenCalledWith(user, 'kid');
  });

  it('imports the finished upload and records it', async () => {
    expect(await controller.completeUpload(req, 'kid', 'u1')).toEqual(world);
    expect(uploadSessions.completeFor).toHaveBeenCalledWith('bedrock-world', 1, 'kid', 'u1', expect.any(Function));
    expect(service.importArchive).toHaveBeenCalledWith('kid', 'fort.mcworld', '/staged.part');
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'import_world', serverId: 'kid', actorUsername: 'kid', category: 'servers' }));
  });

  it('refuses a user without access to the server', async () => {
    accessControl.assertServerAccess.mockImplementation(() => {
      throw new ForbiddenException();
    });
    await expect(controller.createUpload(req, 'kid', { name: 'fort.mcworld', size: 10 })).rejects.toThrow(ForbiddenException);
    await expect(controller.completeUpload(req, 'kid', 'u1')).rejects.toThrow(ForbiddenException);
    expect(uploadSessions.createFor).not.toHaveBeenCalled();
    expect(service.importArchive).not.toHaveBeenCalled();
  });
});
