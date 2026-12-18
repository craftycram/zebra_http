/**
 * Zebra SSI (Simple Serial Interface) protocol, as used over USB CDC.
 * Pure functions + a framer; no I/O. Ported from ms4777-webserial-tester.html.
 * Reference: SSI Programmer's Guide 72E-40451-04, MS47 Integrator Guide.
 */

export const OP = {
  ILLUM_OFF: 0xc0,
  ILLUM_ON: 0xc1,
  AIM_OFF: 0xc4,
  AIM_ON: 0xc5,
  PARAM_SEND: 0xc6,
  PARAM_REQUEST: 0xc7,
  PARAM_DEFAULTS: 0xc8,
  ACK: 0xd0,
  NAK: 0xd1,
  FLUSH_QUEUE: 0xd2,
  CAP_REQ: 0xd3,
  CAP_REPLY: 0xd4,
  START: 0xe4,
  STOP: 0xe5,
  BEEP: 0xe6,
  LED_ON: 0xe7,
  LED_OFF: 0xe8,
  SCAN_ENABLE: 0xe9,
  SCAN_DISABLE: 0xea,
  SLEEP: 0xeb,
  DECODE_DATA: 0xf3,
  EVENT: 0xf6,
  IMAGER_MODE: 0xf7,
  REQ_REV: 0xa3,
  REPLY_REV: 0xa4,
  IMAGE_DATA: 0xb1,
  VIDEO_DATA: 0xb4,
  MGMT: 0x80,
} as const;

export const OP_NAME: Record<number, string> = Object.fromEntries(
  Object.entries(OP).map(([k, v]) => [v, k]),
);

export const NAK_CAUSE: Record<number, string> = {
  1: 'RESEND (checksum failure)',
  2: 'BAD_CONTEXT (unknown/unexpected message)',
  6: 'DENIED (host directive denied)',
  10: 'CANCEL',
};

export const EVENTS: Record<number, string> = {
  0x01: 'decode',
  0x02: 'trigger-pull',
  0x03: 'boot',
  0x07: 'parameter-entry-error',
  0x08: 'parameter-stored',
  0x0a: 'parameter-defaults',
  0x0f: 'parameter-number-expected',
};

/** Barcode type byte in DECODE_DATA -> name */
export const SYMBOLOGIES: Record<number, string> = {
  0x01: 'Code 39',
  0x02: 'Codabar',
  0x03: 'Code 128',
  0x04: 'Discrete 2 of 5',
  0x05: 'IATA',
  0x06: 'Interleaved 2 of 5',
  0x07: 'Code 93',
  0x08: 'UPC-A',
  0x09: 'UPC-E',
  0x0a: 'EAN-8',
  0x0b: 'EAN-13',
  0x0c: 'Code 11',
  0x0d: 'Code 49',
  0x0e: 'MSI',
  0x0f: 'GS1-128',
  0x10: 'UPC-E1',
  0x11: 'PDF417',
  0x12: 'Code 16K',
  0x13: 'Code 39 Full ASCII',
  0x15: 'Trioptic',
  0x16: 'Bookland',
  0x17: 'Coupon',
  0x18: 'NW7',
  0x19: 'ISBT-128',
  0x1a: 'MicroPDF',
  0x1b: 'Data Matrix',
  0x1c: 'QR Code',
  0x1e: 'US Postnet',
  0x1f: 'US Planet',
  0x20: 'Code 32',
  0x21: 'ISBT-128 Concat',
  0x22: 'Japan Postal',
  0x23: 'Australia Post',
  0x24: 'Dutch Postal',
  0x25: 'MaxiCode',
  0x26: 'Canada Postbar',
  0x27: 'UK Postal',
  0x28: 'Macro PDF417',
  0x29: 'Macro QR',
  0x2c: 'Micro QR',
  0x2d: 'Aztec',
  0x2e: 'Aztec Rune',
  0x2f: 'French Lottery',
  0x30: 'GS1 DataBar-14',
  0x31: 'GS1 DataBar Limited',
  0x32: 'GS1 DataBar Expanded',
  0x34: 'USPS 4CB',
  0x35: 'USPS 4State',
  0x37: 'Scanlet',
  0x38: 'CueCAT',
  0x48: 'UPC-A+2',
  0x49: 'UPC-E+2',
  0x4a: 'EAN-8+2',
  0x4b: 'EAN-13+2',
  0x50: 'UPC-E1+2',
  0x51: 'Composite CC-A+GS1-128',
  0x52: 'Composite CC-A+EAN-13',
  0x53: 'Composite CC-A+EAN-8',
  0x54: 'Composite CC-A+DataBar Exp',
  0x55: 'Composite CC-A+DataBar Ltd',
  0x56: 'Composite CC-A+DataBar-14',
  0x57: 'Composite CC-A+UPC-A',
  0x58: 'Composite CC-A+UPC-E',
  0x61: 'Composite CC-C+GS1-128',
  0x62: 'TLC-39',
  0x88: 'UPC-A+5',
  0x89: 'UPC-E+5',
  0x8a: 'EAN-8+5',
  0x8b: 'EAN-13+5',
  0x90: 'UPC-E1+5',
  0x99: 'Multipacket format',
  0xb7: 'Han Xin',
  0xc1: 'GS1 Data Matrix',
  0xc2: 'GS1 QR',
  0xc3: 'Mailmark',
  0xc4: 'DotCode',
  0xc6: 'Multicode',
  0xc7: 'UK Plessey',
  0xc8: 'Grid Matrix',
  0xca: 'Telepen',
  0xcc: 'UDI Parsed',
};

/** BEEP opcode codes 0x00..0x1D */
export const BEEPS = [
  '1 short high',
  '2 short high',
  '3 short high',
  '4 short high',
  '5 short high',
  '1 short low',
  '2 short low',
  '3 short low',
  '4 short low',
  '5 short low',
  '1 long high',
  '2 long high',
  '3 long high',
  '4 long high',
  '5 long high',
  '1 long low',
  '2 long low',
  '3 long low',
  '4 long low',
  '5 long low',
  'Fast warble',
  'Slow warble',
  'Mix 1 (high-low)',
  'Mix 2 (low-high)',
  'Mix 3 (high-low-high)',
  'Mix 4 (low-high-low)',
  'High-high-low-low',
  'Short high-high-high',
  'High click',
  'Low click',
];

/** Status byte bits */
export const STATUS_CONTINUATION = 0x02;
export const STATUS_PERMANENT = 0x08;
const HOST = 0x04;

/** Escapes understood by the scanner in USB CDC mode (not SSI packets). */
export const ESC_SSI_TEMPORARY = Buffer.from([0x1b, 0x73]); // ESC s
export const ESC_SSI_PERMANENT = Buffer.from([0x1b, 0x53]); // ESC S

export function checksum(bytes: ArrayLike<number>): [number, number] {
  let s = 0;
  for (let i = 0; i < bytes.length; i++) s += bytes[i];
  const c = -s & 0xffff;
  return [c >> 8, c & 0xff];
}

export function packet(op: number, data: number[] = [], status = 0): Buffer {
  const body = [4 + data.length, op, HOST, status, ...data];
  if (body[0] > 255) throw new Error('SSI packet too long');
  return Buffer.from([...body, ...checksum(body)]);
}

/** Parameter number encoding: 1 byte, F0/F1/F2 page prefix, or F8 + 16 bit. */
export function encParam(n: number): number[] {
  if (n <= 0xef) return [n];
  if (n >= 256 && n <= 495) return [0xf0, n - 256];
  if (n >= 512 && n <= 751) return [0xf1, n - 512];
  if (n >= 768 && n <= 1007) return [0xf2, n - 768];
  return [0xf8, (n >> 8) & 0xff, n & 0xff];
}

export type ParamType = 'byte' | 'word' | 'string' | 'array' | 'multi';
export interface ParamValue {
  num: number;
  type: ParamType;
  value: number | number[];
}

/** Parses PARAM_SEND data (after the beep-code byte) into values. */
export function parseParamData(d: number[]): ParamValue[] {
  const out: ParamValue[] = [];
  let i = 0;
  const readNum = () => {
    const b = d[i++];
    if (b >= 0xf0 && b <= 0xf2) return (b - 0xf0 + 1) * 256 + d[i++];
    if (b === 0xf8) {
      const n = (d[i] << 8) | d[i + 1];
      i += 2;
      return n;
    }
    return b;
  };
  while (i < d.length) {
    const b = d[i];
    if (b === 0xf4) {
      i++;
      const num = readNum();
      out.push({ num, type: 'word', value: (d[i] << 8) | d[i + 1] });
      i += 2;
    } else if (b === 0xf3 || b === 0xf6) {
      i++;
      const num = readNum();
      const len = d[i++];
      out.push({
        num,
        type: b === 0xf3 ? 'string' : 'array',
        value: d.slice(i, i + len),
      });
      i += len;
    } else if (b === 0xf7) {
      i++;
      const num = readNum();
      const len = d[i++];
      i += 2;
      out.push({ num, type: 'multi', value: d.slice(i, i + len) });
      i += len;
    } else if (b === 0xf5) {
      i++; // unknown modifier, skip
    } else {
      const num = readNum();
      if (i >= d.length) break;
      out.push({ num, type: 'byte', value: d[i++] });
    }
  }
  return out;
}

export interface ParamWrite {
  num: number;
  value: number;
  /** 16-bit value (F4 prefix). Auto when value > 255. */
  word?: boolean;
}

/** Builds PARAM_SEND payloads (beep 0xFF = no beep), split to fit packets. */
export function paramSendPayloads(list: ParamWrite[]): number[][] {
  const chunks: number[][] = [];
  let cur: number[] = [];
  for (const { num, value, word } of list) {
    const e =
      word || value > 255
        ? [0xf4, ...encParam(num), (value >> 8) & 0xff, value & 0xff]
        : [...encParam(num), value & 0xff];
    if (cur.length + e.length > 230) {
      chunks.push(cur);
      cur = [];
    }
    cur.push(...e);
  }
  if (cur.length) chunks.push(cur);
  return chunks.map((c) => [0xff, ...c]);
}

/** Builds PARAM_REQUEST payloads, split to fit packets. [0xFE] requests all. */
export function paramRequestPayloads(nums: number[]): number[][] {
  const chunks: number[][] = [];
  let cur: number[] = [];
  for (const n of nums) {
    const e = encParam(n);
    if (cur.length + e.length > 240) {
      chunks.push(cur);
      cur = [];
    }
    cur.push(...e);
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

export interface Decode {
  symbologyId: number;
  symbology: string;
  data: string;
  raw: string;
  timestamp: string;
}

export function parseDecode(d: number[], encoding: BufferEncoding): Decode {
  const type = d[0];
  const bytes = Buffer.from(d.slice(1));
  return {
    symbologyId: type,
    symbology: SYMBOLOGIES[type] ?? `0x${type.toString(16).padStart(2, '0')}`,
    data: bytes.toString(encoding),
    raw: bytes.toString('base64'),
    timestamp: new Date().toISOString(),
  };
}

export interface Image {
  width: number;
  height: number;
  format: 'jpeg' | 'bmp' | 'tiff' | 'bin';
  mime: string;
  bpp: number;
  data: Buffer;
}

const IMAGE_FORMATS = {
  0x31: ['jpeg', 'image/jpeg'],
  0x33: ['bmp', 'image/bmp'],
  0x34: ['tiff', 'image/tiff'],
} as const;

/** IMAGE_DATA / VIDEO_DATA: 4B size, 2B width, 2B height, 1B type, 1B bpp, data */
export function parseImage(d: number[]): Image {
  if (d.length < 10) throw new Error('image packet too short');
  const size = ((d[0] << 24) | (d[1] << 16) | (d[2] << 8) | d[3]) >>> 0;
  const [format, mime] = IMAGE_FORMATS[d[8] as keyof typeof IMAGE_FORMATS] ?? [
    'bin',
    'application/octet-stream',
  ];
  let data = Buffer.from(d.slice(10));
  if (size && size <= data.length) data = data.subarray(0, size);
  return {
    width: (d[4] << 8) | d[5],
    height: (d[6] << 8) | d[7],
    format,
    mime,
    bpp: [1, 4, 8][d[9]] ?? d[9],
    data,
  };
}

/** RSM attribute GET, wrapped in SSI_MGMT_COMMAND. */
export function rsmGetPayload(attr: number): number[] {
  return [0x00, 0x08, 0x02, 0x00, (attr >> 8) & 0xff, attr & 0xff, 0x42, 0x00];
}

/**
 * RSM GET response: 00 LL 02 00 | attr(2) type(1) prop(1) <header> value | FF FF.
 * Header: 'S' string = len(2) offset(2); 'A' array = elemType(1) len(2) offset(2); scalars none.
 * (string layout verified against an MS4777-LU000R)
 */
export function parseRsmGet(d: number[]): {
  attr: number;
  type: string;
  value: number | number[] | string;
} {
  let i = 4;
  const attr = (d[i] << 8) | d[i + 1];
  const type = String.fromCharCode(d[i + 2]);
  i += 4;
  const end = d.length >= 2 && d.at(-1) === 0xff && d.at(-2) === 0xff;
  const body = d.slice(i, end ? -2 : undefined);
  switch (type) {
    case 'S': {
      const len = (body[0] << 8) | body[1];
      const value = Buffer.from(body.slice(4, 4 + len)).toString('latin1');
      return { attr, type, value: value.replace(/[\0\s]+$/, '') };
    }
    case 'A': {
      const len = (body[1] << 8) | body[2];
      return { attr, type, value: body.slice(5, 5 + len) };
    }
    case 'W':
    case 'I':
      return { attr, type, value: (body[0] << 8) | body[1] };
    case 'D':
    case 'L':
      return {
        attr,
        type,
        value:
          ((body[0] << 24) | (body[1] << 16) | (body[2] << 8) | body[3]) >>> 0,
      };
    default:
      return { attr, type, value: body[0] };
  }
}

export interface Packet {
  op: number;
  status: number;
  data: number[];
}

const KNOWN_IN = new Set<number>([
  OP.ACK,
  OP.NAK,
  OP.DECODE_DATA,
  OP.EVENT,
  OP.IMAGE_DATA,
  OP.VIDEO_DATA,
  OP.PARAM_SEND,
  OP.REPLY_REV,
  OP.CAP_REPLY,
  OP.MGMT,
]);

/**
 * Turns a byte stream into SSI packets. Bytes that don't form a valid packet are
 * dropped one at a time until the stream resyncs. Multipacket messages are reassembled:
 * `onPacket` gets the full message; `onFragment` fires for each intermediate one
 * (each must be ACKed too).
 */
export class SsiFramer {
  private rx: number[] = [];
  private partial = new Map<number, { head: number[]; bytes: number[] }>();

  constructor(
    private readonly onPacket: (p: Packet) => void,
    private readonly onFragment: (p: Packet) => void = () => {},
    private readonly onGarbage: (b: number) => void = () => {},
  ) {}

  reset() {
    this.rx = [];
    this.partial.clear();
  }

  push(chunk: ArrayLike<number>) {
    for (let i = 0; i < chunk.length; i++) this.rx.push(chunk[i]);
    while (this.rx.length >= 2) {
      const len = this.rx[0];
      if (len >= 4 && KNOWN_IN.has(this.rx[1])) {
        if (this.rx.length < len + 2) return; // wait for the rest
        const body = this.rx.slice(0, len);
        const [hi, lo] = checksum(body);
        if (this.rx[len] === hi && this.rx[len + 1] === lo) {
          this.rx.splice(0, len + 2);
          this.handle(body);
          continue;
        }
      }
      this.onGarbage(this.rx.shift()!);
    }
  }

  private handle(p: number[]) {
    const op = p[1];
    const status = p[3];
    const data = p.slice(4);
    // PARAM_SEND repeats its beep byte in each fragment; keep only the first
    const strip = op === OP.PARAM_SEND ? 1 : 0;
    const part = this.partial.get(op);
    if (status & STATUS_CONTINUATION) {
      if (part) part.bytes.push(...data.slice(strip));
      else
        this.partial.set(op, {
          head: data.slice(0, strip),
          bytes: data.slice(strip),
        });
      this.onFragment({ op, status, data });
      return;
    }
    if (part) {
      this.partial.delete(op);
      this.onPacket({
        op,
        status,
        data: [...part.head, ...part.bytes, ...data.slice(strip)],
      });
    } else {
      this.onPacket({ op, status, data });
    }
  }
}
