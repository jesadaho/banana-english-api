import { bangkokDayKey } from './facebook-ad-spend';

/** Asia/Bangkok has no DST; wall time is UTC+7 year-round. */
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;

export const CFO_PERIODS = ['daily', 'weekly', 'monthly', 'custom'] as const;
export const CFO_COMPARES = ['previous_period', 'previous_month'] as const;

export type CfoPeriodKind = (typeof CFO_PERIODS)[number];
export type CfoCompareKind = (typeof CFO_COMPARES)[number];

export type CfoResolvedPeriod = {
  period: CfoPeriodKind;
  compare: CfoCompareKind;
  timezone: 'Asia/Bangkok';
  from: string;
  to: string;
  fromAt: Date;
  toAt: Date;
  days: string[];
  compareFrom: string;
  compareTo: string;
  compareFromAt: Date;
  compareToAt: Date;
  compareDays: string[];
};

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isCfoDay(value: string | undefined): value is string {
  if (!value || !DAY_RE.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Inclusive Bangkok calendar days from `from` through `to`. */
export function eachBangkokDay(from: string, to: string): string[] {
  const days: string[] = [];
  let cursor = from;
  while (cursor <= to) {
    days.push(cursor);
    cursor = addBangkokDays(cursor, 1);
  }
  return days;
}

export function addBangkokDays(day: string, count: number): string {
  const [year, month, date] = day.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, date + count));
  return next.toISOString().slice(0, 10);
}

/** 00:00 Asia/Bangkok on `YYYY-MM-DD`. */
export function bangkokDayStart(day: string): Date {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date, 0, 0, 0, 0) - BANGKOK_OFFSET_MS);
}

/** 23:59:59.999 Asia/Bangkok on `YYYY-MM-DD`. */
export function bangkokDayEnd(day: string): Date {
  return new Date(bangkokDayStart(addBangkokDays(day, 1)).getTime() - 1);
}

export function bangkokMonthOf(day: string): string {
  return day.slice(0, 7);
}

export function bangkokMonthStartDay(month: string): string {
  return `${month}-01`;
}

export function bangkokMonthEndDay(month: string): string {
  const [year, monthRaw] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year, monthRaw, 0)).getUTCDate();
  return `${month}-${String(last).padStart(2, '0')}`;
}

export function daysInBangkokMonth(month: string): number {
  const [year, monthRaw] = month.split('-').map(Number);
  return new Date(Date.UTC(year, monthRaw, 0)).getUTCDate();
}

export function previousBangkokMonth(month: string): string {
  const [year, monthRaw] = month.split('-').map(Number);
  if (monthRaw === 1) return `${year - 1}-12`;
  return `${year}-${String(monthRaw - 1).padStart(2, '0')}`;
}

export function nextBangkokMonth(month: string): string {
  const [year, monthRaw] = month.split('-').map(Number);
  if (monthRaw === 12) return `${year + 1}-01`;
  return `${year}-${String(monthRaw + 1).padStart(2, '0')}`;
}

/** Monday of the Bangkok week that contains `day`. */
export function bangkokWeekMonday(day: string): string {
  const [year, month, date] = day.split('-').map(Number);
  const utc = new Date(Date.UTC(year, month - 1, date));
  const dow = utc.getUTCDay();
  const offset = dow === 0 ? -6 : 1 - dow;
  return addBangkokDays(day, offset);
}

/** Same calendar day one month earlier, clamped to that month's last day. */
export function shiftBangkokMonth(day: string, deltaMonths: number): string {
  const [year, month, date] = day.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  const targetYear = shifted.getUTCFullYear();
  const targetMonth = shifted.getUTCMonth() + 1;
  const last = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const clamped = Math.min(date, last);
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`;
}

function parsePeriod(raw: string | undefined): CfoPeriodKind {
  if (raw == null || raw === '') return 'monthly';
  if ((CFO_PERIODS as readonly string[]).includes(raw)) return raw as CfoPeriodKind;
  throw new Error('period must be daily, weekly, monthly, or custom');
}

function parseCompare(raw: string | undefined): CfoCompareKind {
  if (raw == null || raw === '') return 'previous_period';
  if ((CFO_COMPARES as readonly string[]).includes(raw)) return raw as CfoCompareKind;
  throw new Error('compare must be previous_period or previous_month');
}

function windowFor(
  period: CfoPeriodKind,
  fromRaw: string | undefined,
  toRaw: string | undefined,
  today: string,
): { from: string; to: string } {
  if (period === 'daily') return { from: today, to: today };
  if (period === 'weekly') return { from: bangkokWeekMonday(today), to: today };
  if (period === 'monthly') {
    return { from: bangkokMonthStartDay(bangkokMonthOf(today)), to: today };
  }
  if (!isCfoDay(fromRaw) || !isCfoDay(toRaw)) {
    throw new Error('custom period requires from and to as YYYY-MM-DD');
  }
  if (fromRaw > toRaw) throw new Error('from must be <= to');
  const to = toRaw > today ? today : toRaw;
  if (fromRaw > to) throw new Error('from must be <= to');
  const span = eachBangkokDay(fromRaw, to).length;
  if (span > 367) throw new Error('custom period may cover at most 367 Bangkok days');
  return { from: fromRaw, to };
}

function compareWindow(
  from: string,
  to: string,
  compare: CfoCompareKind,
): { from: string; to: string } {
  if (compare === 'previous_month') {
    return { from: shiftBangkokMonth(from, -1), to: shiftBangkokMonth(to, -1) };
  }
  const length = eachBangkokDay(from, to).length;
  const compareTo = addBangkokDays(from, -1);
  const compareFrom = addBangkokDays(compareTo, 1 - length);
  return { from: compareFrom, to: compareTo };
}

/**
 * Resolve CFO query params on the Asia/Bangkok calendar.
 * Does not use the UTC `parseDateRange` helper from Overview.
 */
export function resolveCfoPeriod(input: {
  period?: string;
  from?: string;
  to?: string;
  compare?: string;
  now?: Date;
}): CfoResolvedPeriod {
  const now = input.now ?? new Date();
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new Error('invalid_cfo_now');
  }
  const period = parsePeriod(input.period);
  const compare = parseCompare(input.compare);
  const today = bangkokDayKey(now);
  const current = windowFor(period, input.from, input.to, today);
  const previous = compareWindow(current.from, current.to, compare);
  return {
    period,
    compare,
    timezone: 'Asia/Bangkok',
    from: current.from,
    to: current.to,
    fromAt: bangkokDayStart(current.from),
    toAt: bangkokDayEnd(current.to),
    days: eachBangkokDay(current.from, current.to),
    compareFrom: previous.from,
    compareTo: previous.to,
    compareFromAt: bangkokDayStart(previous.from),
    compareToAt: bangkokDayEnd(previous.to),
    compareDays: eachBangkokDay(previous.from, previous.to),
  };
}

/**
 * True when the Bangkok window is one calendar month: the full month, the
 * current month-to-date, or the same day-of-month in an earlier month.
 */
export function isSingleBangkokMonth(from: string, to: string, today: string): boolean {
  const month = bangkokMonthOf(from);
  if (bangkokMonthOf(to) !== month) return false;
  if (from !== bangkokMonthStartDay(month)) return false;
  const monthEnd = bangkokMonthEndDay(month);
  if (to > monthEnd) return false;
  if (to === monthEnd) return true;
  if (bangkokMonthOf(today) === month) return to === today;
  return to.slice(8) === today.slice(8);
}
