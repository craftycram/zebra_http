import { createHmac } from 'crypto';
import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Subscription } from 'rxjs';
import { Env } from '../config';
import { ScannerService } from './scanner.service';
import { Decode } from './ssi';

export const sign = (body: string, secret: string) =>
  'sha256=' + createHmac('sha256', secret).update(body).digest('hex');

const RETRY_DELAYS_MS = [1000, 2000, 4000];

/** POSTs every decode to WEBHOOK_URLS. In memory only: pending retries die with the process. */
@Injectable()
export class WebhookService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WebhookService.name);
  private sub?: Subscription;

  constructor(
    private readonly env: Env,
    private readonly scanner: ScannerService,
  ) {}

  onModuleInit() {
    if (!this.env.WEBHOOK_URLS.length) return;
    this.sub = this.scanner.decodes$.subscribe((d) => {
      for (const url of this.env.WEBHOOK_URLS) void this.deliver(url, d);
    });
  }

  onModuleDestroy() {
    this.sub?.unsubscribe();
  }

  async deliver(url: string, decode: Decode) {
    const body = JSON.stringify(decode);
    const headers: Record<string, string> = {
      'content-type': 'application/json',
    };
    if (this.env.WEBHOOK_SECRET)
      headers['x-signature'] = sign(body, this.env.WEBHOOK_SECRET);
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers,
          body,
          signal: AbortSignal.timeout(5000),
        });
        if (res.ok) return true;
        throw new Error(`HTTP ${res.status}`);
      } catch (e) {
        const delay = RETRY_DELAYS_MS[attempt];
        if (delay === undefined) {
          this.logger.error(
            `Webhook ${url} failed, giving up: ${(e as Error).message}`,
          );
          return false;
        }
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }
}
