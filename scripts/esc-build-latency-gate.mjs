// Pure validation of private aggregate metrics rendered by WordPress.
// This module is safe to run with fixtures: no network, browser, CMS or secrets.
export const MIN_REGULAR_RELEASES = 20;
export const TARGET_P95_MS = 60_000;
export const MAX_HISTORY = 100;

function integer(value, key) {
  if (typeof value !== 'string' || !/^\d+$/.test(value))
    throw new Error('Invalid ' + key + ' count');
  const n = Number(value);
  if (!Number.isSafeInteger(n))
    throw new Error('Unsafe ' + key + ' count');
  return n;
}

export function evaluateEscBuildLatency(raw) {
  if (!raw || typeof raw !== 'object') throw Error('Missing latency metrics');
  const regular = integer(raw.regular, 'regular');
  const forced = integer(raw.forced, 'forced');
  const failures = integer(raw.failures, 'failure');
  const median = raw.median === '' ? null : integer(raw.median, 'median');
  const p95 = raw.p95 === '' ? null : integer(raw.p95, 'p95');
  const latest = raw.latest === '' ? null : integer(raw.latest, 'latest');
  if (regular > MAX_HISTORY || forced > MAX_HISTORY || failures > MAX_HISTORY)
    throw Error('History cap exceeded');
  if (regular + forced + failures > MAX_HISTORY)
    throw Error('Aggregate history cap exceeded');
  if ((regular === 0) !== (median === null))
    throw Error('Median availability inconsistent');
  if ((regular === 0) !== (latest === null))
    throw Error('Latest build duration availability inconsistent');
  if (regular < MIN_REGULAR_RELEASES && p95 !== null)
    throw Error('P95 incorrectly advertised with fewer than 20 regular releases');
  if (regular >= MIN_REGULAR_RELEASES && p95 === null)
    throw Error('Missing p95 despite sufficient sample count');
  if (p95 !== null && median !== null && p95 < median)
    throw Error('P95 below median');
  if (median !== null && median > 7_200_000 || p95 !== null && p95 > 7_200_000 || latest !== null && latest > 7_200_000)
    throw Error('Invalid latency beyond 2-hour build lock');
  return {
    regular, forced, failures, median, p95, latest,
    latestStatus: latest === null ? 'PENDING_REAL_SAMPLES' : latest > TARGET_P95_MS ? 'OVER_60_SECONDS' : 'PASS',
    status: p95 === null ? 'PENDING_REAL_SAMPLES' : p95 > TARGET_P95_MS ? 'OVER_60_SECONDS' : 'PASS'
  };
}
