import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export type AbDateWindow = { from: string; to: string };

/**
 * Admin From/To are Bangkok calendar days. Missing both means the whole test.
 * One side without the other is rejected so a half range cannot silently widen.
 */
export function parseAbDateWindow(
  fromRaw?: string,
  toRaw?: string,
): AbDateWindow | null {
  const from = fromRaw?.trim() ?? '';
  const to = toRaw?.trim() ?? '';
  if (!from && !to) return null;
  if (!DAY.test(from) || !DAY.test(to)) {
    throw new BadRequestException('from and to must be YYYY-MM-DD');
  }
  if (from > to) throw new BadRequestException('from must be <= to');
  return { from, to };
}

/** Inclusive Bangkok dates on a UTC timestamp column. */
export function bangkokDayFilter(
  column: Prisma.Sql,
  window: AbDateWindow | null,
): Prisma.Sql {
  if (!window) return Prisma.empty;
  return Prisma.sql`AND ((${column} AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok')::date >= ${window.from}::date
    AND ((${column} AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Bangkok')::date <= ${window.to}::date`;
}
