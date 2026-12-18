import {
  BadRequestException,
  BeforeApplicationShutdown,
  ConflictException,
  GatewayTimeoutException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  RequestTimeoutException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  EmptyError,
  firstValueFrom,
  Subject,
  takeUntil,
  timeout as rxTimeout,
  TimeoutError,
} from 'rxjs';
import { execFile } from 'child_process';
import { closeSync, constants, openSync, writeSync } from 'fs';
import { ReadStream } from 'tty';
import { promisify } from 'util';
import { Env, TRIGGER_MODES } from '../config';
import {
  Decode,
  ESC_SSI_PERMANENT,
  ESC_SSI_TEMPORARY,
  EVENTS,
  Image,
  NAK_CAUSE,
  OP,
  OP_NAME,
  Packet,
  packet,
  paramRequestPayloads,
  paramSendPayloads,
  ParamValue,
  ParamWrite,
  parseDecode,
  parseImage,
  parseParamData,
  parseRsmGet,
  rsmGetPayload,
  SsiFramer,
  STATUS_PERMANENT,
} from './ssi';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const run = promisify(execFile);
const START_AFTER_STOP_MS = 500;
const hex = (d: number[]) =>
  d.map((b) => b.toString(16).padStart(2, '0')).join(' ');

/** RSM attribute numbers (MS47 IG) */
export const RSM = {
  model: 533,
  serial: 534,
  manufactureDate: 535,
  firstProgrammed: 614,
  firmware: 20004,
  diagnostics: 10061,
} as const;

/** Simple no-payload control opcodes, by API name */
export const CONTROL = {
  'aim-on': OP.AIM_ON,
  'aim-off': OP.AIM_OFF,
  'illumination-on': OP.ILLUM_ON,
  'illumination-off': OP.ILLUM_OFF,
  'scan-enable': OP.SCAN_ENABLE,
  'scan-disable': OP.SCAN_DISABLE,
  'session-start': OP.START,
  'session-stop': OP.STOP,
  'flush-queue': OP.FLUSH_QUEUE,
  sleep: OP.SLEEP,
} as const;
export type ControlAction = keyof typeof CONTROL | 'wakeup';

interface Waiter {
  ops: Set<number>;
  resolve: (p: Packet) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

export interface ScannerInfo {
  revision?: string;
  model?: string;
  serial?: string;
  manufactureDate?: string;
  firmware?: string;
}

@Injectable()
export class ScannerService
  implements OnApplicationBootstrap, BeforeApplicationShutdown
{
  private readonly logger = new Logger(ScannerService.name);
  private port?: { fd: number; stream: ReadStream };
  private ready = false;
  private lastError?: string = 'not connected yet';
  private reconnectTimer?: NodeJS.Timeout;
  private stopping = false;
  // ponytail: one in-process queue; SSI is strictly request/response per command
  private queue: Promise<unknown> = Promise.resolve();
  private waiters: Waiter[] = [];
  private recent: Decode[] = [];
  private info: ScannerInfo = {};
  private scanning = false;
  private snapshotting = false;
  private videoViewers = 0;
  private dumping = false;
  /** Scanner's own decode session limit (param 136, 0.1 s units), caps POST /scan */
  private sessionTimeoutMs = 9900;
  private lastStopAt = 0;
  private dumpKick?: NodeJS.Timeout;
  private readonly lost$ = new Subject<void>();
  readonly decodes$ = new Subject<Decode>();
  readonly frames$ = new Subject<Image>();

  private readonly framer = new SsiFramer(
    (p) => this.onPacket(p),
    (p) => {
      if (this.env.SCANNER_DEBUG)
        this.logger.debug(
          `RX fragment ${OP_NAME[p.op] ?? p.op.toString(16)} st=${p.status} ${p.data.length}B`,
        );
      void this.ack();
      if (this.dumping && p.op === OP.PARAM_SEND) this.armDumpKick();
    },
    (b) => this.logger.debug(`dropped stray byte 0x${b.toString(16)}`),
  );

  constructor(private readonly env: Env) {}

  onApplicationBootstrap() {
    void this.open();
  }

  async beforeApplicationShutdown() {
    this.stopping = true;
    clearTimeout(this.reconnectTimer);
    await this.queue;
    this.port?.stream.destroy();
  }

  // ---------------------------------------------------------------- connection

  /**
   * Raw tty + non-blocking fd read through libuv. ponytail: not node-serialport, whose
   * macOS poller held CDC replies back until the next write; needs `stty` (coreutils).
   */
  private async open() {
    if (this.stopping) return;
    const path = this.env.SCANNER_PORT;
    let fd: number;
    try {
      const flag = process.platform === 'darwin' ? '-f' : '-F';
      await run('stty', [flag, path, 'raw', '-echo', '9600']);
      const { O_RDWR, O_NOCTTY, O_NONBLOCK } = constants;
      fd = openSync(path, O_RDWR | O_NOCTTY | O_NONBLOCK);
    } catch (e) {
      const err = e as { stderr?: string; message: string };
      return this.lost(err.stderr?.trim() || err.message);
    }
    let stream: ReadStream;
    try {
      stream = new ReadStream(fd);
    } catch (e) {
      closeSync(fd);
      return this.lost((e as Error).message);
    }
    const port = { fd, stream };
    this.port = port;
    this.framer.reset();
    stream.on('data', (d: Buffer) => {
      clearTimeout(this.dumpKick);
      this.framer.push(d);
    });
    stream.on('error', (e) => this.logger.warn(`Serial error: ${e.message}`));
    stream.on('close', () => {
      if (this.port === port) this.lost('port closed');
    });
    this.prepare().then(
      () => {
        this.ready = true;
        this.lastError = undefined;
        this.logger.log(
          `Scanner ready on ${path}: ${this.info.model ?? '?'} ` +
            `(serial ${this.info.serial ?? '?'}, fw ${this.info.firmware ?? '?'})`,
        );
      },
      (e: Error) => {
        this.logger.error(`Scanner setup failed: ${e.message}`);
        stream.destroy();
      },
    );
  }

  private lost(reason: string) {
    if (reason !== this.lastError)
      this.logger.warn(
        `Scanner unavailable (${this.env.SCANNER_PORT}): ${reason}`,
      );
    this.ready = false;
    this.port = undefined;
    this.lastError = reason;
    this.lost$.next();
    for (const w of this.waiters.splice(0)) {
      clearTimeout(w.timer);
      w.reject(new ServiceUnavailableException(`Scanner disconnected`));
    }
    if (!this.stopping && !this.reconnectTimer) {
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = undefined;
        void this.open();
      }, this.env.SCANNER_RECONNECT_MS);
    }
  }

  /** Switch to SSI, turn on ACK/NAK, packeted decodes and events; read identity. */
  private async prepare() {
    await this.write(ESC_SSI_TEMPORARY);
    await sleep(300);
    // Unconfirmed first: if ACK/NAK is off the scanner wouldn't answer
    await this.write(packet(OP.PARAM_SEND, [0xff, 159, 1]));
    await sleep(300);
    const mode = this.env.SCANNER_TRIGGER_MODE;
    await this.writeParams([
      { num: 159, value: 1 }, // software handshaking
      { num: 238, value: 1 }, // packeted decode data
      { num: 256, value: 1 }, // decode event
      { num: 258, value: 1 }, // boot event
      { num: 259, value: 1 }, // parameter event
      ...(mode ? [{ num: 138, value: TRIGGER_MODES[mode] }] : []),
    ]);
    this.info = await this.readInfo();
    const r = await this.cmd(OP.PARAM_REQUEST, [136], {
      expect: [OP.PARAM_SEND],
    });
    const v = parseParamData(r.data.slice(1)).find((p) => p.num === 136);
    if (typeof v?.value === 'number') this.sessionTimeoutMs = v.value * 100;
  }

  // ---------------------------------------------------------------- transport

  private write(data: Buffer): Promise<void> {
    const port = this.port;
    if (!port)
      return Promise.reject(
        new ServiceUnavailableException('Scanner not connected'),
      );
    if (this.env.SCANNER_DEBUG) this.logger.debug(`TX ${hex([...data])}`);
    try {
      // sync keeps packets in order; they are tiny and the fd is non-blocking
      writeSync(port.fd, data);
      return Promise.resolve();
    } catch (e) {
      return Promise.reject(e as Error);
    }
  }

  private ack() {
    if (this.port) return this.write(packet(OP.ACK)).catch(() => undefined);
  }

  private waitFor(ops: number[], ms: number, label: string) {
    let waiter!: Waiter;
    const promise = new Promise<Packet>((resolve, reject) => {
      waiter = {
        ops: new Set(ops),
        resolve,
        reject,
        timer: setTimeout(() => {
          this.waiters = this.waiters.filter((w) => w !== waiter);
          reject(
            new GatewayTimeoutException(
              `Scanner did not answer ${label} within ${ms} ms`,
            ),
          );
        }, ms),
      };
      this.waiters.push(waiter);
    });
    const cancel = () => {
      clearTimeout(waiter.timer);
      this.waiters = this.waiters.filter((w) => w !== waiter);
    };
    promise.catch(() => undefined); // callers that cancel never await
    return { promise, cancel };
  }

  private notify(p: Packet) {
    const w = this.waiters.find((x) => x.ops.has(p.op));
    if (!w) return false;
    clearTimeout(w.timer);
    this.waiters = this.waiters.filter((x) => x !== w);
    w.resolve(p);
    return true;
  }

  /** Sends one command and waits for its answer, one at a time. NAK -> 400. */
  private cmd(
    op: number,
    data: number[] = [],
    {
      status = 0,
      expect = [OP.ACK] as number[],
      timeout = 3000,
      nakOk = false,
    } = {},
  ): Promise<Packet> {
    const label = OP_NAME[op] ?? `0x${op.toString(16)}`;
    const job = async () => {
      if (!this.port)
        throw new ServiceUnavailableException('Scanner not connected');
      // ponytail: a START within ~300 ms of a STOP is ACKed but never runs (bench-measured)
      if (op === OP.START)
        await sleep(
          Math.max(0, this.lastStopAt + START_AFTER_STOP_MS - Date.now()),
        );
      if (op === OP.STOP) this.lastStopAt = Date.now();
      const { promise, cancel } = this.waitFor(
        [...expect, OP.NAK],
        timeout,
        label,
      );
      try {
        await this.write(packet(op, data, status));
      } catch (e) {
        cancel();
        throw e;
      }
      const reply = await promise;
      if (reply.op === OP.NAK && !nakOk)
        throw new BadRequestException(
          `Scanner rejected ${label}: ${NAK_CAUSE[reply.data[0]] ?? reply.data[0]}`,
        );
      return reply;
    };
    const result = this.queue.then(job, job);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private onPacket(p: Packet) {
    if (this.env.SCANNER_DEBUG)
      this.logger.debug(
        `RX ${OP_NAME[p.op] ?? p.op.toString(16)} st=${p.status} ${hex(p.data)}`,
      );
    if (p.op !== OP.ACK && p.op !== OP.NAK) void this.ack();
    switch (p.op) {
      case OP.DECODE_DATA:
        return this.onDecode(parseDecode(p.data, 'utf8'));
      case OP.VIDEO_DATA:
        try {
          this.frames$.next(parseImage(p.data));
        } catch (e) {
          this.logger.warn(`Bad video frame: ${(e as Error).message}`);
        }
        return;
      case OP.EVENT: {
        const name = EVENTS[p.data[0]] ?? `0x${p.data[0]?.toString(16)}`;
        this.logger.log(`Scanner event: ${name}`);
        if (name === 'boot' && this.ready) {
          // temporary settings (ACK/NAK, packeted data) are gone after a reboot
          this.prepare().catch((e: Error) =>
            this.logger.error(`Re-setup after boot failed: ${e.message}`),
          );
        }
        return;
      }
      default:
        if (!this.notify(p) && p.op === OP.NAK)
          this.logger.warn(
            `Unexpected NAK: ${NAK_CAUSE[p.data[0]] ?? p.data[0]}`,
          );
    }
  }

  private onDecode(d: Decode) {
    if (d.data.startsWith('MOTEVTHB:')) return; // heartbeat, not a barcode
    this.logger.log(`Decoded ${d.symbology}: ${d.data}`);
    this.recent.unshift(d);
    this.recent.length = Math.min(this.recent.length, this.env.SCANS_BUFFER);
    this.decodes$.next(d);
  }

  // ---------------------------------------------------------------- guards

  private assertReady() {
    if (!this.ready)
      throw new ServiceUnavailableException(
        `Scanner unavailable: ${this.lastError ?? 'not ready'}`,
      );
  }

  /** POST /scan and imaging exclude each other (imaging mode can't decode). */
  private assertIdle() {
    const reason = this.scanning
      ? 'a scan is in progress'
      : this.snapshotting
        ? 'a snapshot is in progress'
        : this.videoViewers
          ? 'video is streaming'
          : undefined;
    if (reason) throw new ConflictException(`Scanner busy: ${reason}`);
  }

  // ---------------------------------------------------------------- status & info

  status() {
    return {
      connected: this.ready,
      port: this.env.SCANNER_PORT,
      error: this.ready ? undefined : this.lastError,
      busy: this.scanning
        ? 'scan'
        : this.snapshotting
          ? 'snapshot'
          : this.videoViewers
            ? 'video'
            : undefined,
      scanTimeoutMs: this.sessionTimeoutMs,
      ...this.info,
    };
  }

  private async readInfo(): Promise<ScannerInfo> {
    const rev = await this.cmd(OP.REQ_REV, [], { expect: [OP.REPLY_REV] });
    const info: ScannerInfo = {
      // "PAAELS00-005-R01   F ..." followed by binary
      revision: /[ -~]+/
        .exec(Buffer.from(rev.data).toString('latin1'))?.[0]
        .trim()
        .replace(/\s+/g, ' '),
    };
    for (const key of [
      'model',
      'serial',
      'manufactureDate',
      'firmware',
    ] as const) {
      const v = await this.rsm(RSM[key]).catch(() => undefined);
      if (typeof v?.value === 'string') info[key] = v.value;
    }
    return info;
  }

  async deviceInfo() {
    this.assertReady();
    const caps = await this.cmd(OP.CAP_REQ, [], { expect: [OP.CAP_REPLY] });
    this.info = await this.readInfo();
    return {
      ...this.info,
      capabilities: [
        ...new Set(caps.data.map((b) => OP_NAME[b]).filter(Boolean)),
      ],
      capabilitiesRaw: hex(caps.data),
    };
  }

  /** Reads an RSM attribute (SSI_MGMT_COMMAND). */
  async rsm(attr: number) {
    const reply = await this.cmd(OP.MGMT, rsmGetPayload(attr), {
      expect: [OP.MGMT],
      timeout: 4000,
    });
    if (reply.data.length <= 6)
      // header + FF FF only
      throw new NotFoundException(`RSM attribute ${attr} not supported`);
    return { ...parseRsmGet(reply.data), raw: hex(reply.data) };
  }

  // ---------------------------------------------------------------- scans

  recentScans(limit = this.env.SCANS_BUFFER) {
    return this.recent.slice(0, limit);
  }

  /** Software-trigger one decode session and wait for the next barcode. */
  async scan(timeoutMs = this.sessionTimeoutMs): Promise<Decode> {
    this.assertReady();
    if (timeoutMs > this.sessionTimeoutMs)
      throw new BadRequestException(
        `timeout must be at most ${this.sessionTimeoutMs} ms: the scanner ends its decode ` +
          `session then (parameter 136 decode-session-timeout)`,
      );
    this.assertIdle();
    this.scanning = true;
    const next = firstValueFrom(
      this.decodes$.pipe(
        takeUntil(this.lost$),
        rxTimeout({ first: timeoutMs }),
      ),
    );
    next.catch(() => undefined);
    this.logger.log(`Scan triggered, waiting up to ${timeoutMs} ms`);
    try {
      await this.cmd(OP.START);
      return await next;
    } catch (e) {
      if (e instanceof TimeoutError) {
        this.logger.log('Scan timed out, stopping session');
        await this.cmd(OP.STOP).catch(() => undefined);
        throw new RequestTimeoutException(`No barcode within ${timeoutMs} ms`);
      }
      if (e instanceof EmptyError)
        throw new ServiceUnavailableException('Scanner disconnected');
      throw e;
    } finally {
      this.scanning = false;
    }
  }

  // ---------------------------------------------------------------- control

  async control(action: ControlAction) {
    this.assertReady();
    if (action === 'wakeup') await this.write(Buffer.from([0x00]));
    else await this.cmd(CONTROL[action]);
    return { success: true };
  }

  async beep(code: number) {
    this.assertReady();
    await this.cmd(OP.BEEP, [code]);
    return { success: true };
  }

  /** mask: LED bits, bit 0 = decode LED */
  async led(on: boolean, mask = 1) {
    this.assertReady();
    await this.cmd(on ? OP.LED_ON : OP.LED_OFF, [mask & 0xff]);
    return { success: true };
  }

  /** Factory defaults. The scanner leaves SSI mode, so this service loses it. */
  async factoryDefaults(confirm: boolean) {
    if (!confirm) throw new BadRequestException('confirm must be true');
    this.assertReady();
    await this.cmd(OP.PARAM_DEFAULTS);
    return { success: true };
  }

  /** Persist SSI over USB CDC as the host mode (ESC S). */
  async persistSsiMode() {
    this.assertReady();
    await this.write(ESC_SSI_PERMANENT);
    return { success: true };
  }

  /** Any SSI opcode; returns whatever the scanner answers (NAK included). */
  async raw(op: number, data: number[] = [], status = 0) {
    this.assertReady();
    const r = await this.cmd(op, data, {
      status,
      nakOk: true,
      timeout: 5000,
      expect: [OP.ACK, OP.PARAM_SEND, OP.REPLY_REV, OP.CAP_REPLY, OP.MGMT],
    });
    return {
      op: r.op,
      opName: OP_NAME[r.op],
      status: r.status,
      data: hex(r.data),
    };
  }

  // ---------------------------------------------------------------- params

  /** Reads parameters; no nums = every parameter the scanner has. */
  async getParams(nums?: number[]): Promise<ParamValue[]> {
    this.assertReady();
    const payloads = nums ? paramRequestPayloads(nums) : [[0xfe]];
    const out = new Map<number, ParamValue>();
    this.dumping = !nums;
    try {
      for (const p of payloads) {
        const r = await this.cmd(OP.PARAM_REQUEST, p, {
          expect: [OP.PARAM_SEND],
          timeout: nums ? 4000 : 15000,
        });
        for (const v of parseParamData(r.data.slice(1))) out.set(v.num, v);
      }
    } finally {
      this.dumping = false;
      clearTimeout(this.dumpKick);
    }
    return [...out.values()];
  }

  /**
   * ponytail: MS4777 fw PAAELS00-005-R01 stalls a full dump after its first fragment and
   * ignores the ACK; only a new command packet resumes it (it is then swallowed, not run).
   */
  private armDumpKick() {
    clearTimeout(this.dumpKick);
    this.dumpKick = setTimeout(() => {
      this.logger.debug('Parameter dump stalled, nudging the scanner');
      this.write(packet(OP.PARAM_REQUEST, [0xfe])).catch(() => undefined);
    }, 300);
  }

  async setParams(list: ParamWrite[], permanent = false) {
    this.assertReady();
    await this.writeParams(list, permanent);
    const session = list.find((p) => p.num === 136);
    if (session) this.sessionTimeoutMs = session.value * 100;
    return { success: true, permanent, written: list.length };
  }

  private async writeParams(list: ParamWrite[], permanent = false) {
    for (const p of paramSendPayloads(list))
      await this.cmd(OP.PARAM_SEND, p, {
        status: permanent ? STATUS_PERMANENT : 0,
      });
  }

  // ---------------------------------------------------------------- imaging

  async snapshot(): Promise<Image> {
    this.assertReady();
    this.assertIdle();
    this.snapshotting = true;
    const image = this.waitFor([OP.IMAGE_DATA], 20000, 'snapshot');
    try {
      await this.cmd(OP.IMAGER_MODE, [1]);
      await this.cmd(OP.START);
      return parseImage((await image.promise).data);
    } finally {
      image.cancel();
      // ponytail: scanner drops back to decode mode itself; this is belt and braces
      await this.cmd(OP.IMAGER_MODE, [0]).catch(() => undefined);
      this.snapshotting = false;
    }
  }

  /** Starts video for one viewer; call the returned function when it leaves. */
  async startVideo(): Promise<() => Promise<void>> {
    this.assertReady();
    if (!this.videoViewers) {
      this.assertIdle();
      this.videoViewers++;
      try {
        await this.cmd(OP.IMAGER_MODE, [2]);
        await this.cmd(OP.START);
      } catch (e) {
        this.videoViewers--;
        throw e;
      }
    } else this.videoViewers++;
    let released = false;
    return async () => {
      if (released) return;
      released = true;
      if (--this.videoViewers) return;
      await this.cmd(OP.STOP).catch(() => undefined);
      await this.cmd(OP.IMAGER_MODE, [0]).catch(() => undefined);
    };
  }
}
