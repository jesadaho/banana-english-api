import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AdminAuthGuard } from './admin-auth.guard';
import { parseDateRange } from './admin-metrics.util';

@Controller('admin/metrics')
@UseGuards(AdminAuthGuard)
export class AdminAudioFlowController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('audio-flow')
  async report(@Query('from') from?: string, @Query('to') to?: string) {
    let range: { from: Date; to: Date };
    try { range = parseDateRange(from, to); } catch { throw new BadRequestException('Invalid range'); }
    const rows = await this.prisma.$queryRaw`
      SELECT flow, route, codec, count(*)::int AS calls,
        count(*) FILTER (WHERE outcome = 'error')::int AS errors,
        round(avg("latencyMs") FILTER (WHERE outcome = 'ok'))::int AS "avgMs",
        round((percentile_cont(0.5) WITHIN GROUP (ORDER BY "latencyMs") FILTER (WHERE outcome = 'ok'))::numeric)::int AS "p50Ms",
        round((percentile_cont(0.95) WITHIN GROUP (ORDER BY "latencyMs") FILTER (WHERE outcome = 'ok'))::numeric)::int AS "p95Ms",
        round(avg("serverSttMs"))::int AS "avgServerSttMs",
        round(avg("serverTurnMs"))::int AS "avgServerTurnMs"
      FROM "AudioFlowMeasurement" WHERE "createdAt" >= ${range.from} AND "createdAt" <= ${range.to}
      GROUP BY flow, route, codec ORDER BY flow, route, codec
    `;
    const dailyByFlowRoute = await this.prisma.$queryRaw`
      SELECT to_char("createdAt", 'YYYY-MM-DD') AS day, flow, route,
        count(*)::int AS calls,
        count(*) FILTER (WHERE outcome = 'error')::int AS errors,
        round(avg("latencyMs") FILTER (WHERE outcome = 'ok'))::int AS "avgMs"
      FROM "AudioFlowMeasurement"
      WHERE "createdAt" >= ${range.from} AND "createdAt" <= ${range.to}
      GROUP BY day, flow, route ORDER BY day, flow, route
    `;
    const dailyByFlowRouteCodec = await this.prisma.$queryRaw`
      SELECT to_char("createdAt", 'YYYY-MM-DD') AS day, flow, route, codec,
        count(*)::int AS calls,
        count(*) FILTER (WHERE outcome = 'error')::int AS errors,
        round(avg("latencyMs") FILTER (WHERE outcome = 'ok'))::int AS "avgMs",
        count(*) FILTER (WHERE outcome = 'ok')::int AS "successCalls",
        sum("latencyMs") FILTER (WHERE outcome = 'ok')::float AS "successLatencySum"
      FROM "AudioFlowMeasurement"
      WHERE "createdAt" >= ${range.from} AND "createdAt" <= ${range.to}
      GROUP BY day, flow, route, codec ORDER BY day, flow, route, codec
    `;
    return { rows, dailyByFlowRoute, dailyByFlowRouteCodec };
  }
}
