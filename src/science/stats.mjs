export const LOW_POWER_N = 15;

/** Convert an exact dyadic fraction to a double, rounding once, including subnormals. */
function dyadicToNumber(numerator, exponent) {
  const bits = numerator.toString(2).length;
  const shift = Math.max(0, bits - 53, exponent - 1074);
  if (!shift) return Number(numerator) * 2 ** -exponent;

  const drop = BigInt(shift);
  const quotient = numerator >> drop;
  const remainder = numerator - (quotient << drop);
  const half = 1n << (drop - 1n);
  const roundUp = remainder > half || (remainder === half && (quotient & 1n) === 1n);
  return Number(quotient + BigInt(roundUp)) * 2 ** (shift - exponent);
}

/** Two-sided exact binomial McNemar test, including the no-discordance case. */
export function mcnemarExact(b, c) {
  const n = b + c;
  if (![b, c, n].every((v) => Number.isSafeInteger(v) && v >= 0)) throw new RangeError("Expected nonnegative paired counts");
  if (Math.abs(b - c) <= 1) return 1;

  let term = 1n;
  let tail = term;
  for (let i = 1; i <= Math.min(b, c); i++) {
    term = term * BigInt(n - i + 1) / BigInt(i);
    tail += term;
  }
  return dyadicToNumber(tail, n - 1);
}

/** Unbiased 1 − C(n−c, k)/C(n, k). Null when fewer than k attempts were observed. */
export function passAtK(n, c, k) {
  if (![n, c, k].every(Number.isSafeInteger) || k < 1 || c < 0 || c > n) throw new RangeError("Expected 0 ≤ c ≤ n and k ≥ 1");
  if (n < k) return null;
  if (!c) return 0;
  if (k === 1 || c === 1) return Math.max(c, k) / n;
  if (n - c < k) return 1;

  let logMiss = 0;
  for (let i = 0; i < Math.min(c, k); i++) logMiss += Math.log1p(-Math.max(c, k) / (n - i));
  return -Math.expm1(logMiss);
}

export function pairedStats(controlWins, treatmentWins, ties) {
  const n = controlWins + treatmentWins + ties;
  const low_power = n < LOW_POWER_N;
  return {
    n,
    control_wins: controlWins,
    treatment_wins: treatmentWins,
    ties,
    control_win_rate: n ? controlWins / n : null,
    treatment_win_rate: n ? treatmentWins / n : null,
    mcnemar_p: mcnemarExact(controlWins, treatmentWins),
    low_power,
    power_badge: low_power ? "Directional · n < 15" : "Powered",
  };
}
