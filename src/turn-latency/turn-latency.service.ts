import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import {
  summarizeTurnLatency,
  TURN_LATENCY_BUCKET_COUNT,
  turnLatencyBucket,
  type TurnLatencyRow,
  type TurnLatencySample,
} from './turn-latency';

@Injectable()
export class TurnLatencyService {
  private readonly logger = new Logger(TurnLatencyService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Fire-and-forget. A metrics miss must never fail the learner's turn. */
  record(sample: TurnLatencySample, at = new Date()): void {
    void this.write(sample, at).catch((error) => {
      this.logger.warn(`Turn latency record failed: ${String(error).slice(0, 180)}`);
    });
  }

  private async write(sample: TurnLatencySample, at: Date): Promise<void> {
    const day = at.toISOString().slice(0, 10);
    const handlerMs = Math.max(0, Math.round(sample.handlerMs));
    const llmMs = sample.llmMs != null && sample.llmMs > 0 ? Math.round(sample.llmMs) : null;
    // Postgres arrays are 1-based.
    const bucket = turnLatencyBucket(handlerMs) + 1;
    const fresh = new Array<number>(TURN_LATENCY_BUCKET_COUNT).fill(0);
    fresh[bucket - 1] = 1;
    await this.prisma.$executeRaw`
      INSERT INTO "TurnLatencyDay"
        ("day", "sessionType", "audio", "turns", "handlerMsSum", "llmTurns", "llmMsSum", "handlerBuckets")
      VALUES
        (${day}, ${sample.sessionType}, ${sample.audio}, 1, ${handlerMs}, ${llmMs == null ? 0 : 1}, ${llmMs ?? 0}, ${fresh}::int[])
      ON CONFLICT ("day", "sessionType", "audio") DO UPDATE SET
        "turns" = "TurnLatencyDay"."turns" + 1,
        "handlerMsSum" = "TurnLatencyDay"."handlerMsSum" + EXCLUDED."handlerMsSum",
        "llmTurns" = "TurnLatencyDay"."llmTurns" + EXCLUDED."llmTurns",
        "llmMsSum" = "TurnLatencyDay"."llmMsSum" + EXCLUDED."llmMsSum",
        "handlerBuckets"[${bucket}::int] = COALESCE("TurnLatencyDay"."handlerBuckets"[${bucket}::int], 0) + 1
    `;
  }

  /** Inclusive UTC days, same range keys as the GA Latency report. */
  async summary(fromDay: string, toDay: string) {
    const raw = await this.prisma.turnLatencyDay.findMany({
      where: { day: { gte: fromDay, lte: toDay } },
    });
    const rows: TurnLatencyRow[] = raw.map((r) => ({
      day: r.day,
      sessionType: r.sessionType,
      audio: r.audio,
      turns: r.turns,
      handlerMsSum: Number(r.handlerMsSum),
      llmTurns: r.llmTurns,
      llmMsSum: Number(r.llmMsSum),
      handlerBuckets: r.handlerBuckets,
    }));
    const group = (key: (r: TurnLatencyRow) => string) => {
      const map = new Map<string, TurnLatencyRow[]>();
      for (const row of rows) {
        const k = key(row);
        map.set(k, [...(map.get(k) ?? []), row]);
      }
      return map;
    };
    return {
      from: fromDay,
      to: toDay,
      totals: summarizeTurnLatency(rows),
      daily: [...group((r) => r.day)]
        .map(([day, list]) => ({ day, ...summarizeTurnLatency(list) }))
        .sort((a, b) => a.day.localeCompare(b.day)),
      bySession: [...group((r) => r.sessionType)]
        .map(([sessionType, list]) => ({ sessionType, ...summarizeTurnLatency(list) }))
        .sort((a, b) => b.turns - a.turns),
    };
  }
}
