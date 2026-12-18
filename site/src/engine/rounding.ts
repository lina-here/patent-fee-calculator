import type { OfficeFile } from "./types";

export type RoundingRule = Pick<OfficeFile["rounding"][string], "step" | "mode">;

// Exact fraction num/den, den > 0. Amounts are worked in fractions so JPY base*2/3 and USD 0.005 round exactly;
// floating point would put 1.01*0.5 below 0.505.
export interface Fraction {
  num: bigint;
  den: bigint;
}

const DECIMAL_BASE = BigInt(10); // unit: positional base of decimal notation

function powerOfTen(exponent: number): bigint {
  return DECIMAL_BASE ** BigInt(exponent);
}

function reduce(num: bigint, den: bigint): Fraction {
  if (den < BigInt(0)) return reduce(-num, -den);
  let a = num < BigInt(0) ? -num : num;
  let b = den;
  while (b !== BigInt(0)) [a, b] = [b, a % b];
  return a === BigInt(0) ? { num: BigInt(0), den: BigInt(1) } : { num: num / a, den: den / a };
}

// Decimal value a number prints as (shortest round-trip form): 0.1 -> 1/10, 1e-7 -> 1/10000000.
export function exact(n: number): Fraction {
  if (!Number.isFinite(n)) throw new Error(`not a finite amount: ${n}`);
  const [mantissa, exponentText] = String(n).toLowerCase().split("e");
  const negative = mantissa.startsWith("-");
  const [whole, decimals = ""] = mantissa.replace("-", "").split(".");
  const shift = Number(exponentText ?? "0") - decimals.length;
  const digits = BigInt(whole + decimals) * (negative ? -BigInt(1) : BigInt(1));
  return shift >= 0 ? reduce(digits * powerOfTen(shift), BigInt(1)) : reduce(digits, powerOfTen(-shift));
}

export function multiply(a: Fraction, b: Fraction): Fraction {
  return reduce(a.num * b.num, a.den * b.den);
}

export function add(a: Fraction, b: Fraction): Fraction {
  return reduce(a.num * b.den + b.num * a.den, a.den * b.den);
}

export function subtract(a: Fraction, b: Fraction): Fraction {
  return reduce(a.num * b.den - b.num * a.den, a.den * b.den);
}

export function divide(a: Fraction, b: Fraction): Fraction {
  return reduce(a.num * b.den, a.den * b.num);
}

export function less(a: Fraction, b: Fraction): boolean {
  return a.num * b.den < b.num * a.den;
}

// Division of two integers is correctly rounded in IEEE 754 -> nearest number to the exact value.
export function toNumber(f: Fraction): number {
  return Number(f.num) / Number(f.den);
}

// Nearest multiple of step. Modes act on the magnitude: down = toward zero, up = away from zero,
// half_up = nearest, a tie away from zero.
export function roundExact(value: Fraction, rule: RoundingRule): Fraction {
  if (!(rule.step > 0)) throw new Error(`rounding step must be above 0: ${rule.step}`);
  const step = exact(rule.step);
  const steps = divide(value, step);
  const negative = steps.num < BigInt(0);
  const magnitude = negative ? -steps.num : steps.num;
  const whole = magnitude / steps.den;
  const remainder = magnitude - whole * steps.den;
  let count = whole;
  if (rule.mode === "up" && remainder > BigInt(0)) count = whole + BigInt(1);
  if (rule.mode === "half_up" && remainder + remainder >= steps.den) count = whole + BigInt(1);
  return multiply({ num: negative ? -count : count, den: BigInt(1) }, step);
}

export function round(amount: number, rule: RoundingRule): number {
  return toNumber(roundExact(exact(amount), rule));
}
