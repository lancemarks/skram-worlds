import { Body, Controller, HttpCode, Param, Post, Request, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from 'src/auth/guards/auth.guard';
import { uploadBodyPipe } from 'src/files/files.controller';
import { UploadSessionsService, WORLD_UPLOAD_KIND } from 'src/files/upload-sessions.service';
import { AccessControlService } from 'src/users/services/access-control.service';
import { AuditLogService } from 'src/users/services/audit-log.service';
import { UsersService } from 'src/users/services/users.service';
import { BedrockWorldsService } from './bedrock-worlds.service';
import { CreateWorldUploadDto } from './dto/create-world-upload.dto';

// Chunks, offsets and aborts use the file manager's routes (/files/:serverId/uploads/:id).
@Controller('servers/:serverId/worlds/uploads')
@UseGuards(JwtAuthGuard)
export class BedrockWorldsController {
  constructor(
    private readonly bedrockWorlds: BedrockWorldsService,
    private readonly uploadSessions: UploadSessionsService,
    private readonly usersService: UsersService,
    private readonly accessControlService: AccessControlService,
    private readonly auditLogService: AuditLogService,
  ) {}

  @Post()
  async createUpload(@Request() req, @Param('serverId') serverId: string, @Body(uploadBodyPipe) body: CreateWorldUploadDto) {
    await this.assertCanImport(req, serverId);
    return this.uploadSessions.createFor(WORLD_UPLOAD_KIND, req.user.userId, serverId, body.name, body.size, () => this.bedrockWorlds.assertImportTarget(serverId, body.name));
  }

  @Post(':uploadId/complete')
  @HttpCode(200)
  async completeUpload(@Request() req, @Param('serverId') serverId: string, @Param('uploadId') uploadId: string) {
    const user = await this.assertCanImport(req, serverId);
    const world = await this.uploadSessions.completeFor(WORLD_UPLOAD_KIND, req.user.userId, serverId, uploadId, (staged, session) => this.bedrockWorlds.importArchive(serverId, session.path, staged));

    await this.auditLogService.record({
      actorUserId: user.id,
      actorUsername: user.username,
      category: 'servers',
      action: 'import_world',
      serverId,
      summary: `Imported world "${world.name}" into server ${serverId}`,
    });
    return world;
  }

  // Server access is enough: an import only ever adds a world.
  private async assertCanImport(req, serverId: string) {
    const user = await this.usersService.getRequestUser(req.user);
    this.accessControlService.assertServerAccess(user, serverId);
    return user;
  }
}
