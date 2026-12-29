import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { summarizeHedgeRace } from './hedge-race-report';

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

  recordDiagnostic(input: {
    provider: string; model: string; mode: string; attempts: number;
    promptChars: number; latencyMs: number; ok: boolean;
  }): void {
    const now = new Date();
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const { provider, model, mode, ok } = input;
    const attempts = Math.min(99, Math.max(0, input.attempts));
    const promptChars = Math.max(0, Math.round(input.promptChars));
    const latencyMs = Math.max(0, Math.round(input.latencyMs));
    void this.prisma.llmDiagnosticDaily.upsert({
      where: { day_provider_model_mode_attempts: { day, provider, model, mode, attempts } },
      create: { day, provider, model, mode, attempts, calls: 1, errors: ok ? 0 : 1, promptChars, latencyMs },
      update: {
        calls: { increment: 1 }, errors: { increment: ok ? 0 : 1 },
        promptChars: { increment: promptChars }, latencyMs: { increment: latencyMs },
      },
    }).catch((error: unknown) => {
      this.logger.warn(`Could not record LLM diagnostics: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  private async diagnosticReport(from: Date, to: Date) {
    const rows = await this.prisma.llmDiagnosticDaily.groupBy({
      by: ['provider', 'model', 'mode', 'attempts'],
      where: { day: { gte: from, lte: to } },
      _sum: { calls: true, errors: true, promptChars: true, latencyMs: true },
      orderBy: [{ provider: 'asc' }, { mode: 'asc' }, { attempts: 'asc' }],
    });
    return rows.map((row) => {
      const calls = row._sum.calls ?? 0;
      return {
        provider: row.provider, model: row.model, mode: row.mode, attempts: row.attempts,
        calls, errors: row._sum.errors ?? 0,
        avgPromptChars: calls ? Math.round((row._sum.promptChars ?? 0) / calls) : 0,
        avgLatencyMs: calls ? Math.round((row._sum.latencyMs ?? 0) / calls) : 0,
      };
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
    const timeoutFallback = new Map<string, {
      provider: string; calls: number; errors: number; responseMs: number; totalMs: number;
    }>();
    const hedge: Record<string, { calls: number; errors: number; totalMs: number }> = {};
    for (const row of rows) {
      if (row.provider.startsWith('hedge_')) {
        const stat = hedge[row.provider] ?? { calls: 0, errors: 0, totalMs: 0 };
        stat.calls += row.calls;
        stat.errors += row.errors;
        stat.totalMs += row.totalMs;
        hedge[row.provider] = stat;
        continue;
      }
      const experiment = /^timeout_ab_(response|total)_(gemini|together)$/.exec(row.provider);
      if (experiment) {
        const arm = experiment[2];
        const stats = timeoutFallback.get(arm) ?? {
          provider: arm, calls: 0, errors: 0, responseMs: 0, totalMs: 0,
        };
        if (experiment[1] === 'response') {
          stats.calls += row.calls;
          stats.errors += row.errors;
          stats.responseMs += row.totalMs;
        } else {
          stats.totalMs += row.totalMs;
        }
        timeoutFallback.set(arm, stats);
        continue;
      }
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
      diagnostics: await this.diagnosticReport(from, to),
      hedge,
      hedgeRace: summarizeHedgeRace(rows),
      timeoutFallback: [...timeoutFallback.values()].map((row) => ({
        provider: row.provider,
        calls: row.calls,
        errors: row.errors,
        avgResponseMs: row.calls ? Math.round(row.responseMs / row.calls) : 0,
        avgTotalMs: row.calls ? Math.round(row.totalMs / row.calls) : 0,
      })),
      daily: [...daily.values()],
    };
  }
}
