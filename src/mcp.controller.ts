import { All, Controller, Post, Req, Res } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Request, Response } from 'express';
import { z } from 'zod';
import { AcceptsMcpKey } from './api-key.guard';
import { pkg } from './config';
import {
  catalog,
  describe,
  PARAM_GROUPS,
  resolveParam,
  toWrites,
} from './scanner/params';
import { CONTROL, ScannerService } from './scanner/scanner.service';
import { BEEPS } from './scanner/ssi';

type Content =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

/** Streamable HTTP MCP endpoint (stateless), so Claude Desktop/web can scan via a custom connector. */
@ApiExcludeController()
@AcceptsMcpKey()
@Controller('mcp')
export class McpController {
  constructor(private readonly scanner: ScannerService) {}

  private server() {
    const server = new McpServer({ name: pkg.name, version: pkg.version });
    const run = async (fn: () => unknown) => {
      try {
        const result = await fn();
        const content: Content[] = (result as { content?: Content[] })
          ?.content ?? [{ type: 'text', text: JSON.stringify(result) }];
        return { content };
      } catch (e) {
        const msg = (e as { response?: { message?: unknown } }).response
          ?.message;
        return {
          isError: true,
          content: [
            {
              type: 'text' as const,
              text: JSON.stringify(msg ?? (e as Error).message),
            },
          ],
        };
      }
    };

    server.registerTool(
      'scanner_status',
      {
        description:
          'Whether the barcode scanner is connected, busy, and its model/serial/firmware',
      },
      () => run(() => this.scanner.status()),
    );
    server.registerTool(
      'scan',
      {
        description:
          'Trigger the barcode scanner and wait for the next barcode. Ask the user to hold a barcode in front of it. Fails with "busy" if another scan or imaging runs.',
        inputSchema: {
          timeoutMs: z
            .number()
            .int()
            .min(100)
            .max(9900)
            .optional()
            .describe(
              "Default and maximum: the scanner's decode session timeout (see scanner_status scanTimeoutMs)",
            ),
        },
      },
      ({ timeoutMs }) => run(() => this.scanner.scan(timeoutMs)),
    );
    server.registerTool(
      'recent_scans',
      {
        description: 'Barcodes decoded recently, newest first',
        inputSchema: { limit: z.number().int().min(1).optional() },
      },
      ({ limit }) => run(() => this.scanner.recentScans(limit)),
    );
    server.registerTool(
      'beep',
      {
        description: `Play a beep code on the scanner. Codes: ${BEEPS.map((b, i) => `${i}=${b}`).join(', ')}`,
        inputSchema: {
          code: z
            .number()
            .int()
            .min(0)
            .max(BEEPS.length - 1),
        },
      },
      ({ code }) => run(() => this.scanner.beep(code)),
    );
    const actions = [
      ...Object.keys(CONTROL),
      'wakeup',
      'led-on',
      'led-off',
    ] as unknown as [string, ...string[]];
    server.registerTool(
      'scanner_control',
      {
        description:
          'Aimer, illumination, LED, scanning enable/disable, decode session start/stop, flush queue, sleep/wakeup',
        inputSchema: { action: z.enum(actions) },
      },
      ({ action }) =>
        run(() =>
          action === 'led-on' || action === 'led-off'
            ? this.scanner.led(action === 'led-on')
            : this.scanner.control(action as keyof typeof CONTROL),
        ),
    );
    server.registerTool(
      'device_info',
      {
        description:
          'Live revision, model, serial, manufacture date, firmware and supported SSI opcodes',
      },
      () => run(() => this.scanner.deviceInfo()),
    );
    server.registerTool(
      'param_catalog',
      {
        description:
          'Look up scanner parameters (number, key, options, default) without touching the scanner. Use before get_params/set_params.',
        inputSchema: {
          group: z.enum(PARAM_GROUPS as [string, ...string[]]).optional(),
          search: z
            .string()
            .optional()
            .describe('Substring of key, name or description'),
        },
      },
      ({ group, search }) =>
        run(() => {
          const s = search?.toLowerCase();
          return catalog(group).filter(
            (p) =>
              !s ||
              `${p.key} ${p.name} ${p.description}`.toLowerCase().includes(s),
          );
        }),
    );
    server.registerTool(
      'get_params',
      {
        description:
          'Read current parameter values from the scanner, with names and value labels',
        inputSchema: {
          keys: z
            .array(z.union([z.string(), z.number()]))
            .optional()
            .describe('Numbers or keys like "code-128"'),
          group: z.enum(PARAM_GROUPS as [string, ...string[]]).optional(),
        },
      },
      ({ keys, group }) =>
        run(async () => {
          const nums =
            keys?.map(resolveParam) ??
            (group ? catalog(group).map((p) => p.num) : undefined);
          return (await this.scanner.getParams(nums)).map(describe);
        }),
    );
    server.registerTool(
      'set_params',
      {
        description:
          'Change scanner parameters. Temporary (lost on reboot) unless permanent is true. Check param_catalog for valid values first.',
        inputSchema: {
          values: z
            .record(z.string(), z.number().int())
            .describe('{ "code-128": 1, "140": 2 }'),
          permanent: z.boolean().optional(),
        },
      },
      ({ values, permanent }) =>
        run(() => this.scanner.setParams(toWrites(values), permanent)),
    );
    server.registerTool(
      'snapshot',
      { description: 'Take a picture with the scanner camera' },
      () =>
        run(async () => {
          const img = await this.scanner.snapshot();
          if (img.format === 'jpeg' || img.format === 'bmp')
            return {
              content: [
                {
                  type: 'image',
                  data: img.data.toString('base64'),
                  mimeType: img.mime,
                },
              ],
            };
          return {
            format: img.format,
            bytes: img.data.length,
            note: 'Set parameter 304 to 1 (JPEG) to view images here',
          };
        }),
    );
    return server;
  }

  @Post()
  async handle(@Req() req: Request, @Res() res: Response) {
    const server = this.server();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }

  @All()
  notAllowed(@Res() res: Response) {
    res.status(405).set('Allow', 'POST').end();
  }
}
