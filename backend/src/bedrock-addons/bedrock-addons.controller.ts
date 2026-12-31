import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseFilePipeBuilder,
  Post,
  Query,
  Request,
  UploadedFile,
  UseGuards,
  UseInterceptors,
  ValidationPipe,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { FileInterceptor } from '@nestjs/platform-express';
import { JwtAuthGuard } from 'src/auth/guards/auth.guard';
import { PayloadToken } from 'src/auth/models/token.model';
import { ServerManagementService } from 'src/server-management/server-management.service';
import { UsersService } from 'src/users/services/users.service';
import { AccessControlService } from 'src/users/services/access-control.service';
import { BedrockAddonsService, MAX_BEDROCK_ADDON_SIZE } from './bedrock-addons.service';
import { SearchBedrockAddonsQueryDto } from './dto/search-bedrock-addons.query.dto';
import { ImportBedrockAddonDto } from './dto/import-bedrock-addon.dto';
import { ToggleBedrockAddonDto } from './dto/toggle-bedrock-addon.dto';

@Controller('bedrock-addons')
@UseGuards(JwtAuthGuard)
export class BedrockAddonsController {
  constructor(
    private readonly bedrockAddonsService: BedrockAddonsService,
    private readonly usersService: UsersService,
    private readonly accessControlService: AccessControlService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private async assertServerAccess(req, serverId: string) {
    const user = await this.usersService.getRequestUser(req.user as PayloadToken);
    this.accessControlService.assertServerAccess(user, serverId);
  }

  @Get(':serverId')
  async listAddons(@Request() req, @Param('serverId') serverId: string, @Query('world') world?: string) {
    await this.assertServerAccess(req, serverId);
    return this.bedrockAddonsService.listAddons(serverId, world || undefined);
  }

  @Post(':serverId/upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_BEDROCK_ADDON_SIZE } }))
  async uploadAddon(
    @Request() req,
    @Param('serverId') serverId: string,
    @UploadedFile(
      new ParseFilePipeBuilder()
        .addMaxSizeValidator({ maxSize: MAX_BEDROCK_ADDON_SIZE })
        .build({ fileIsRequired: true }),
    )
    file: Express.Multer.File,
  ) {
    await this.assertServerAccess(req, serverId);
    return this.bedrockAddonsService.importUploadedAddon(serverId, file);
  }

  @Get(':serverId/curseforge/search')
  async searchCurseForgeAddons(
    @Request() req,
    @Param('serverId') serverId: string,
    @Query(new ValidationPipe({ transform: true, whitelist: true })) query: SearchBedrockAddonsQueryDto,
  ) {
    await this.assertServerAccess(req, serverId);
    const user = req.user as PayloadToken;
    return this.bedrockAddonsService.searchCurseForgeAddons(user.userId, serverId, query);
  }

  @Post(':serverId/curseforge/import')
  async importCurseForgeAddon(
    @Request() req,
    @Param('serverId') serverId: string,
    @Body(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true })) body: ImportBedrockAddonDto,
    @Query('enable') enable?: string,
  ) {
    await this.assertServerAccess(req, serverId);
    const user = req.user as PayloadToken;
    return this.bedrockAddonsService.importCurseForgeAddon(user.userId, serverId, body, enable === 'true');
  }

  @Post(':serverId/:addonId/enable')
  async enableAddon(
    @Request() req,
    @Param('serverId') serverId: string,
    @Param('addonId') addonId: string,
    @Body(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true })) body: ToggleBedrockAddonDto,
  ) {
    await this.assertServerAccess(req, serverId);
    return this.toggle(serverId, addonId, true, body?.world);
  }

  @Post(':serverId/:addonId/disable')
  async disableAddon(
    @Request() req,
    @Param('serverId') serverId: string,
    @Param('addonId') addonId: string,
    @Body(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true })) body: ToggleBedrockAddonDto,
  ) {
    await this.assertServerAccess(req, serverId);
    return this.toggle(serverId, addonId, false, body?.world);
  }

  @Delete(':serverId/:addonId')
  async deleteAddon(@Request() req, @Param('serverId') serverId: string, @Param('addonId') addonId: string, @Query('confirm') confirm?: string, @Query('worlds') worlds?: string | string[]) {
    await this.assertServerAccess(req, serverId);
    return this.bedrockAddonsService.deleteAddon(serverId, addonId, confirm === 'true', [worlds ?? []].flat());
  }

  // A running server reads the lists of its live world at its next start. Looked up late: server management imports this module.
  private async toggle(serverId: string, addonId: string, enabled: boolean, world?: string) {
    const { live, ...result } = await this.bedrockAddonsService.setAddonEnabled(serverId, addonId, enabled, world);
    const status = live ? await this.moduleRef.get(ServerManagementService, { strict: false }).getServerStatus(serverId) : undefined;
    return { ...result, restartNeeded: status === 'running' || status === 'starting' };
  }
}
