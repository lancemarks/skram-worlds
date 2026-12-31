import { Body, Controller, Get, HttpCode, Param, Post, Request, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import * as fs from 'fs-extra';
import { JwtAuthGuard } from 'src/auth/guards/auth.guard';
import { attachmentHeader, uploadBodyPipe } from 'src/files/files.controller';
import { AccessControlService } from 'src/users/services/access-control.service';
import { AuditLogService } from 'src/users/services/audit-log.service';
import { UsersService } from 'src/users/services/users.service';
import { BedrockExportService } from './bedrock-export.service';
import { CreateWorldExportDto } from './dto/create-world-export.dto';

// Server access is enough, as for an import: a download changes no world.
@Controller('servers/:serverId/worlds/exports')
@UseGuards(JwtAuthGuard)
export class BedrockExportController {
  constructor(
    private readonly exports: BedrockExportService,
    private readonly usersService: UsersService,
    private readonly accessControlService: AccessControlService,
    private readonly auditLogService: AuditLogService,
  ) {}

  @Post()
  @HttpCode(200)
  async create(@Request() req, @Param('serverId') serverId: string, @Body(uploadBodyPipe) body: CreateWorldExportDto) {
    const user = await this.assertAccess(req, serverId);
    const job = await this.exports.create(serverId, body.world, body.mayStop);
    await this.auditLogService.record({
      actorUserId: user.id,
      actorUsername: user.username,
      category: 'servers',
      action: 'export_world',
      serverId,
      summary: `Asked to download world "${job.world}" of server ${serverId}`,
    });
    return job;
  }

  @Get(':exportId')
  async status(@Request() req, @Param('serverId') serverId: string, @Param('exportId') exportId: string) {
    await this.assertAccess(req, serverId);
    return this.exports.get(serverId, exportId);
  }

  @Get(':exportId/file')
  async download(@Request() req, @Param('serverId') serverId: string, @Param('exportId') exportId: string, @Res() res: Response) {
    await this.assertAccess(req, serverId);
    const { file, fileName } = this.exports.file(serverId, exportId);
    const { size } = await fs.stat(file);

    res.setHeader('Content-Disposition', attachmentHeader(fileName));
    // Not application/zip: Safari would add .zip to the name.
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', size);
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'HEAD') return res.end();

    const stream = fs.createReadStream(file);
    stream.on('error', (error) => res.destroy(error));
    // The file stays until it expires: Safari may ask for a download twice.
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  }

  private async assertAccess(req, serverId: string) {
    const user = await this.usersService.getRequestUser(req.user);
    this.accessControlService.assertServerAccess(user, serverId);
    return user;
  }
}
