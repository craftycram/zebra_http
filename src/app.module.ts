import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ApiKeyGuard } from './api-key.guard';
import { Env, env } from './config';
import { McpController } from './mcp.controller';
import { ScannerController } from './scanner/scanner.controller';
import { ScannerService } from './scanner/scanner.service';
import { WebhookService } from './scanner/webhook.service';

@Module({
  controllers: [ScannerController, McpController],
  providers: [
    { provide: Env, useValue: env },
    ScannerService,
    WebhookService,
    { provide: APP_GUARD, useClass: ApiKeyGuard },
  ],
})
export class AppModule {}
