import { describe as describeParam, resolveParam, toWrites } from './params';
import { PARAM_CATALOG } from './params.catalog';

describe('params', () => {
  it('has unique numbers and keys', () => {
    expect(new Set(PARAM_CATALOG.map((p) => p.num)).size).toBe(
      PARAM_CATALOG.length,
    );
    expect(new Set(PARAM_CATALOG.map((p) => p.key)).size).toBe(
      PARAM_CATALOG.length,
    );
  });

  it('resolves numbers and names', () => {
    expect(resolveParam('138')).toBe(138);
    expect(resolveParam('Trigger-Mode')).toBe(138);
    expect(resolveParam('99999')).toBe(99999); // unknown numbers are the scanner's call
    expect(() => resolveParam('nope')).toThrow('Unknown parameter');
  });

  it('explains values', () => {
    expect(describeParam({ num: 138, type: 'byte', value: 7 })).toMatchObject({
      key: 'trigger-mode',
      valueLabel: 'Presentation Mode',
    });
    expect(describeParam({ num: 4242, type: 'byte', value: 1 })).toEqual({
      num: 4242,
      type: 'byte',
      value: 1,
      valueLabel: undefined,
    });
  });

  it('builds writes, word params flagged, bad values rejected', () => {
    expect(toWrites({ 'trigger-mode': 0, 1118: 5 })).toEqual([
      { num: 1118, value: 5, word: true }, // integer-like keys sort first
      { num: 138, value: 0, word: false },
    ]);
    expect(() => toWrites({ 138: 70000 })).toThrow('0-65535');
    expect(() => toWrites({})).toThrow('empty');
  });
});
