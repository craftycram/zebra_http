import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PARAM_CATALOG, ParamInfo } from './params.catalog';
import { ParamValue } from './ssi';

const byNum = new Map(PARAM_CATALOG.map((p) => [p.num, p]));
const byKey = new Map(PARAM_CATALOG.map((p) => [p.key, p]));

export const PARAM_GROUPS = [...new Set(PARAM_CATALOG.map((p) => p.group))];

/** 16-bit parameters (sent with the F4 prefix even for small values), per the IG */
const WORD_PARAMS = new Set([315, 316, 317, 318, 366, 367, 567, 720, 1118]);

/** { 'code-128': 1, '140': 2 } -> writes for the scanner */
export function toWrites(values: Record<string, number>) {
  const entries = Object.entries(values);
  if (!entries.length) throw new BadRequestException('values is empty');
  return entries.map(([key, value]) => {
    if (!Number.isInteger(value) || value < 0 || value > 65535)
      throw new BadRequestException(`${key}: value must be an integer 0-65535`);
    const num = resolveParam(key);
    return { num, value, word: WORD_PARAMS.has(num) };
  });
}

/** `8`, `code-128` -> 8. Unknown names 404; unknown numbers pass (the scanner decides). */
export function resolveParam(key: string | number): number {
  const s = String(key).trim().toLowerCase();
  if (/^\d+$/.test(s)) return Number(s);
  const p = byKey.get(s);
  if (!p)
    throw new NotFoundException(
      `Unknown parameter "${key}". See GET /params/catalog`,
    );
  return p.num;
}

export function catalog(group?: string): ParamInfo[] {
  return group ? PARAM_CATALOG.filter((p) => p.group === group) : PARAM_CATALOG;
}

export function paramInfo(num: number): ParamInfo | undefined {
  return byNum.get(num);
}

export interface DescribedParam extends Partial<ParamInfo> {
  num: number;
  type: ParamValue['type'];
  value: number | number[] | string;
  valueLabel?: string;
}

/** Merges a value read from the scanner with what the catalog knows about it. */
export function describe(v: ParamValue): DescribedParam {
  const info = byNum.get(v.num);
  const value =
    v.type === 'string' && Array.isArray(v.value)
      ? Buffer.from(v.value).toString('latin1')
      : v.value;
  return {
    ...info,
    num: v.num,
    type: v.type,
    value,
    valueLabel: typeof value === 'number' ? info?.options?.[value] : undefined,
  };
}
