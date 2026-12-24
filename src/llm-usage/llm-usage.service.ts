import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class LlmUsageService {
  private readonly logger = new Logger(LlmUsageService.name);

  constructor(private readonly prisma: PrismaService) {}

  record(
    provider: string,
    model: string,
    latencyMs: number,
    ok: boolean,
  ): void {
    const now = new Date();
    const day = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const safeLatency = Math.min(2_000_000_000, Math.max(0, Math.round(latencyMs)));
    void this.prisma.llmUsageDaily
      .upsert({
        where: { day_provider_model: { day, provider, model } },
        create: {
          day,
          provider,
          model,
          calls: 1,
          errors: ok ? 0 : 1,
          totalMs: safeLatency,
        },
        update: {
          calls: { increment: 1 },
          errors: { increment: ok ? 0 : 1 },
          totalMs: { increment: safeLatency },
        },
      })
      .catch((error: unknown) => {
        this.logger.warn(
          `Could not record LLM usage: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
  }

  async report(from: Date, to: Date) {
    const rows = await this.prisma.llmUsageDaily.findMany({
      where: { day: { gte: from, lte: to } },
      orderBy: [{ day: 'asc' }, { provider: 'asc' }, { model: 'asc' }],
      select: {
        day: true,
        provider: true,
        model: true,
        calls: true,
        errors: true,
        totalMs: true,
      },
    });
    const providers = new Map<
      string,
      { provider: string; model: string; calls: number; errors: number; totalMs: number }
    >();
    const daily = new Map<string, { day: string; calls: number; errors: number }>();
    for (const row of rows) {
      const key = `${row.provider}\u0000${row.model}`;
      const provider = providers.get(key) ?? {
        provider: row.provider,
        model: row.model,
        calls: 0,
        errors: 0,
        totalMs: 0,
      };
      provider.calls += row.calls;
      provider.errors += row.errors;
      provider.totalMs += row.totalMs;
      providers.set(key, provider);

      const dayKey = row.day.toISOString().slice(0, 10);
      const day = daily.get(dayKey) ?? { day: dayKey, calls: 0, errors: 0 };
      day.calls += row.calls;
      day.errors += row.errors;
      daily.set(dayKey, day);
    }

    const byProvider = [...providers.values()]
      .map((row) => ({
        ...row,
        avgMs: row.calls ? Math.round(row.totalMs / row.calls) : 0,
      }))
      .sort((a, b) => b.calls - a.calls || a.provider.localeCompare(b.provider));
    const calls = byProvider.reduce((sum, row) => sum + row.calls, 0);
    const errors = byProvider.reduce((sum, row) => sum + row.errors, 0);
    const totalMs = byProvider.reduce((sum, row) => sum + row.totalMs, 0);
    return {
      from: from.toISOString().slice(0, 10),
      to: to.toISOString().slice(0, 10),
      totals: {
        calls,
        errors,
        avgMs: calls ? Math.round(totalMs / calls) : 0,
      },
      byProvider,
      daily: [...daily.values()],
    };
  }
}
