import {
  encParam,
  OP,
  Packet,
  packet,
  paramSendPayloads,
  parseDecode,
  parseImage,
  parseParamData,
  parseRsmGet,
  rsmGetPayload,
  SsiFramer,
} from './ssi';

const bytes = (h: string) => h.split(' ').map((x) => parseInt(x, 16));
const hex = (b: ArrayLike<number>) =>
  Buffer.from(b as Uint8Array)
    .toString('hex')
    .match(/../g)!
    .join(' ');

describe('ssi', () => {
  it('builds packets with the checksums from the integrator guide', () => {
    expect(hex(packet(OP.MGMT, [0x00, 0x06, 0x20, 0x00, 0xff, 0xff]))).toBe(
      '0a 80 04 00 00 06 20 00 ff ff fd 4e',
    );
    expect(hex(packet(OP.MGMT, rsmGetPayload(10061)))).toBe(
      '0c 80 04 00 00 08 02 00 27 4d 42 00 fe b0',
    );
    expect(hex(packet(OP.ACK))).toBe('04 d0 04 00 ff 28');
  });

  it('encodes parameter numbers', () => {
    expect(encParam(138)).toEqual([138]);
    expect(encParam(304)).toEqual([0xf0, 48]);
    expect(encParam(700)).toEqual([0xf1, 188]);
    expect(encParam(1118)).toEqual([0xf8, 0x04, 0x5e]);
  });

  it('writes words with the F4 prefix', () => {
    expect(
      paramSendPayloads([
        { num: 138, value: 7 },
        { num: 1118, value: 5, word: true },
      ]),
    ).toEqual([[0xff, 138, 7, 0xf4, 0xf8, 0x04, 0x5e, 0, 5]]);
  });

  it('parses a PARAM_SEND reply (captured from an MS4777)', () => {
    const d = bytes('8a 07 8c 02 f0 30 01 f4 f8 04 5e 00 00 08 01');
    expect(parseParamData(d)).toEqual([
      { num: 138, type: 'byte', value: 7 },
      { num: 140, type: 'byte', value: 2 },
      { num: 304, type: 'byte', value: 1 },
      { num: 1118, type: 'word', value: 0 },
      { num: 8, type: 'byte', value: 1 },
    ]);
  });

  it('parses RSM string attributes (captured) and arrays (guide example)', () => {
    const model = bytes(
      '00 21 02 00 02 15 53 01 00 13 00 00 4d 53 34 37 37 37 2d 4c 55 30 30 30 52 20 20 20 20 20 00 ff ff',
    );
    expect(parseRsmGet(model)).toEqual({
      attr: 533,
      type: 'S',
      value: 'MS4777-LU000R',
    });
    const diag = bytes(
      '00 1d 02 00 27 4d 41 01 42 00 0e 00 00 00 00 01 03 02 03 03 03 04 03 05 03 06 03 ff ff',
    );
    expect(parseRsmGet(diag).value).toEqual(
      bytes('00 00 01 03 02 03 03 03 04 03 05 03 06 03'),
    );
  });

  it('parses decodes and images', () => {
    expect(parseDecode([0x0b, 0x34, 0x32], 'utf8')).toMatchObject({
      symbology: 'EAN-13',
      symbologyId: 11,
      data: '42',
      raw: 'NDI=',
    });
    const img = parseImage([
      0, 0, 0, 2, 0x05, 0x00, 0x03, 0x20, 0x31, 2, 9, 8, 7,
    ]);
    expect(img).toMatchObject({
      width: 1280,
      height: 800,
      format: 'jpeg',
      bpp: 8,
    });
    expect([...img.data]).toEqual([9, 8]);
  });

  describe('SsiFramer', () => {
    const run = (chunks: number[][]) => {
      const packets: Packet[] = [];
      const fragments: Packet[] = [];
      const garbage: number[] = [];
      const f = new SsiFramer(
        (p) => packets.push(p),
        (p) => fragments.push(p),
        (b) => garbage.push(b),
      );
      chunks.forEach((c) => f.push(c));
      return { packets, fragments, garbage };
    };

    it('waits for split packets and skips garbage', () => {
      const ack = [...packet(OP.ACK)];
      const { packets, garbage } = run([
        [0x00, 0x42, ...ack.slice(0, 3)],
        ack.slice(3),
      ]);
      expect(packets).toEqual([{ op: OP.ACK, status: 0, data: [] }]);
      expect(garbage).toEqual([0x00, 0x42]);
    });

    it('rejects a bad checksum and resyncs', () => {
      const bad = [...packet(OP.ACK)];
      bad[5] ^= 1;
      const { packets } = run([[...bad, ...packet(OP.NAK, [1])]]);
      expect(packets).toEqual([{ op: OP.NAK, status: 0, data: [1] }]);
    });

    it('reassembles multipacket PARAM_SEND without repeating the beep byte', () => {
      const { packets, fragments } = run([
        [...packet(OP.PARAM_SEND, [0xff, 138, 7], 0x02)],
        [...packet(OP.PARAM_SEND, [0xff, 140, 2], 0x00)],
      ]);
      expect(fragments).toHaveLength(1);
      expect(packets).toEqual([
        { op: OP.PARAM_SEND, status: 0, data: [0xff, 138, 7, 140, 2] },
      ]);
    });

    it('reassembles multipacket images', () => {
      const { packets } = run([
        [...packet(OP.IMAGE_DATA, [1, 2], 0x02)],
        [...packet(OP.IMAGE_DATA, [3, 4], 0x02)],
        [...packet(OP.IMAGE_DATA, [5], 0x00)],
      ]);
      expect(packets.map((p) => p.data)).toEqual([[1, 2, 3, 4, 5]]);
    });
  });
});
