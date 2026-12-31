import { BedrockAddonsController } from './bedrock-addons.controller';

describe('BedrockAddonsController', () => {
  const req = { user: { userId: 3 } };
  let service: Record<string, jest.Mock>;
  let accessControl: { assertServerAccess: jest.Mock };
  let getServerStatus: jest.Mock;
  let controller: BedrockAddonsController;

  beforeEach(() => {
    service = {
      listAddons: jest.fn().mockResolvedValue('list'),
      importUploadedAddon: jest.fn().mockResolvedValue('uploaded'),
      searchCurseForgeAddons: jest.fn().mockResolvedValue('search'),
      importCurseForgeAddon: jest.fn().mockResolvedValue('imported'),
      setAddonEnabled: jest.fn().mockResolvedValue({ success: true, live: true }),
      deleteAddon: jest.fn().mockResolvedValue('deleted'),
    };
    accessControl = { assertServerAccess: jest.fn() };
    getServerStatus = jest.fn().mockResolvedValue('starting');
    controller = new BedrockAddonsController(
      service as any,
      { getRequestUser: jest.fn().mockResolvedValue({ id: 3 }) } as any,
      accessControl as any,
      { get: () => ({ getServerStatus }) } as any,
    );
  });

  it('checks server access on every route and delegates', async () => {
    const file = { originalname: 'a.mcaddon' } as Express.Multer.File;
    expect(await controller.listAddons(req, 'bed')).toBe('list');
    expect(await controller.uploadAddon(req, 'bed', file)).toBe('uploaded');
    expect(await controller.searchCurseForgeAddons(req, 'bed', { q: 'x' } as any)).toBe('search');
    expect(service.searchCurseForgeAddons).toHaveBeenCalledWith(3, 'bed', { q: 'x' });
    expect(await controller.importCurseForgeAddon(req, 'bed', { projectId: '1' } as any, 'true')).toBe('imported');
    expect(service.importCurseForgeAddon).toHaveBeenCalledWith(3, 'bed', { projectId: '1' }, true);
    expect(await controller.enableAddon(req, 'bed', 'a', { world: 'island' })).toEqual({ success: true, restartNeeded: true });
    expect(service.setAddonEnabled).toHaveBeenLastCalledWith('bed', 'a', true, 'island');
    expect(await controller.disableAddon(req, 'bed', 'a', {})).toEqual({ success: true, restartNeeded: true });
    expect(service.setAddonEnabled).toHaveBeenLastCalledWith('bed', 'a', false, undefined);
    expect(await controller.deleteAddon(req, 'bed', 'a')).toBe('deleted');
    expect(service.deleteAddon).toHaveBeenLastCalledWith('bed', 'a', false, []);
    expect(accessControl.assertServerAccess).toHaveBeenCalledTimes(7);
    expect(accessControl.assertServerAccess).toHaveBeenCalledWith({ id: 3 }, 'bed');
  });

  it('asks for no restart when another world was changed', async () => {
    service.setAddonEnabled.mockResolvedValue({ success: true, live: false });

    expect(await controller.enableAddon(req, 'bed', 'a', { world: 'island' })).toEqual({ success: true, restartNeeded: false });
    expect(getServerStatus).not.toHaveBeenCalled();
  });
});
