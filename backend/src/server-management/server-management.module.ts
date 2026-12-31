import { Module } from '@nestjs/common';
import { DockerComposeModule } from 'src/docker-compose/docker-compose.module';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ServerManagementController } from './server-management.controller';
import { AutoScaleController } from './auto-scale.controller';
import { ServerDiagnosticsController } from './server-diagnostics.controller';
import { ServerDiagnosticsService } from './server-diagnostics.service';
import { ServerManagementService } from './server-management.service';
import { ServerStatusEventsService } from './server-status-events.service';
import { NotificationsModule } from 'src/notifications/notifications.module';
import { UsersModule } from 'src/users/users.module';
import { ProxyModule } from 'src/proxy/proxy.module';
import { BedrockAddonsModule } from 'src/bedrock-addons/bedrock-addons.module';
import { Settings } from 'src/users/entities/settings.entity';
import { FilesModule } from 'src/files/files.module';
import { BedrockWorldsController } from './bedrock-worlds.controller';
import { BedrockWorldsService } from './bedrock-worlds.service';
import { BedrockExportController } from './bedrock-export.controller';
import { BedrockExportService } from './bedrock-export.service';
import { AlertsModule } from 'src/alerts/alerts.module';
import { SettingsModule } from 'src/settings/settings.module';
import { VanillaTweaksModule } from 'src/vanilla-tweaks/vanilla-tweaks.module';

@Module({
  imports: [DockerComposeModule, TypeOrmModule.forFeature([Settings]), NotificationsModule, UsersModule, ProxyModule, BedrockAddonsModule, AlertsModule, SettingsModule, VanillaTweaksModule, FilesModule],
  controllers: [ServerManagementController, AutoScaleController, ServerDiagnosticsController, BedrockWorldsController, BedrockExportController],
  providers: [ServerManagementService, ServerDiagnosticsService, ServerStatusEventsService, BedrockWorldsService, BedrockExportService],
  exports: [ServerManagementService],
})
export class ServerManagementModule {}
