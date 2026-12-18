import { readFileSync } from 'fs';
import { join } from 'path';
import { plainToInstance, Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  Min,
  MinLength,
  validateSync,
} from 'class-validator';

export const pkg = JSON.parse(
  readFileSync(join(__dirname, '..', 'package.json'), 'utf8'),
) as { name: string; version: string; description: string };

const toBool = ({ value }: { value: unknown }) =>
  value === undefined || value === '' ? undefined : value === 'true';
const toInt = ({ value }: { value: unknown }) =>
  value === undefined || value === '' ? undefined : Number(value);
const lower = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value ? value.toLowerCase() : undefined;
const emptyToUndefined = ({ value }: { value: unknown }) =>
  value === '' ? undefined : value;
const pipeList = ({ value }: { value: unknown }) =>
  typeof value === 'string'
    ? value
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean)
    : value;

export const TRIGGER_MODES = { host: 0, presentation: 7 } as const;
export type TriggerMode = keyof typeof TRIGGER_MODES;

/** All settings come from env vars; defaults target a scanner on /dev/ttyACM0 (Linux). */
export class Env {
  // --- HTTP ---
  @Transform(toInt) @IsInt() @Min(1) @Max(65535) PORT = 3001;
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MinLength(8)
  API_KEY?: string;
  /** Extra key accepted only on /mcp */
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MinLength(8)
  MCP_API_KEY?: string;
  @Transform(toBool) @IsBoolean() SWAGGER_ENABLED = true;
  @IsString() SWAGGER_PATH = 'swagger';
  @Transform(emptyToUndefined) @IsOptional() @IsString() CORS_ORIGIN?: string;

  // --- Scanner ---
  /** Serial device: /dev/ttyACM0 on Linux, /dev/cu.usbmodem* on macOS */
  @IsString() SCANNER_PORT = '/dev/ttyACM0';
  /** Retry interval while the port is missing or closed */
  @Transform(toInt) @IsInt() @Min(100) SCANNER_RECONNECT_MS = 3000;
  /** Set trigger mode on connect; empty = leave the scanner's setting alone */
  @Transform(lower)
  @IsOptional()
  @IsIn(Object.keys(TRIGGER_MODES))
  SCANNER_TRIGGER_MODE?: TriggerMode;
  /** Log every SSI packet in hex */
  @Transform(toBool) @IsBoolean() SCANNER_DEBUG = false;
  /** How many recent decodes GET /scans keeps (in memory) */
  @Transform(toInt) @IsInt() @Min(1) SCANS_BUFFER = 100;

  // --- Webhooks ---
  /** POST every decode to these URLs, separated by `|` */
  @Transform(pipeList)
  @IsUrl({ require_tld: false }, { each: true })
  WEBHOOK_URLS: string[] = [];
  /** Signs webhook bodies: `X-Signature: sha256=<hex hmac>` */
  @Transform(emptyToUndefined)
  @IsOptional()
  @IsString()
  @MinLength(8)
  WEBHOOK_SECRET?: string;
}

export function validateEnv(raw: Record<string, unknown>): Env {
  const env = plainToInstance(Env, raw, { exposeDefaultValues: true });
  const errors = validateSync(env, { skipMissingProperties: false });
  if (errors.length) {
    throw new Error(
      'Invalid configuration:\n' +
        errors
          .map(
            (e) =>
              `  ${e.property}: ${Object.values(e.constraints ?? {}).join(', ')}`,
          )
          .join('\n'),
    );
  }
  return env;
}

try {
  process.loadEnvFile(); // .env for local dev; real env vars take precedence
} catch {
  // no .env file
}

/** Validated once at startup: a bad config fails fast before anything listens. */
export const env = (() => {
  try {
    return validateEnv(process.env);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
})();
