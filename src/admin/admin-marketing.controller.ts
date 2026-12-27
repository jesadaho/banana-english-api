import { BadRequestException, Body, Controller, Get, Put, Query, UseGuards } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AdminAuthGuard } from './admin-auth.guard';
import { estimatedThbForGrant, estimatedThbForProduct } from './admin-metrics.util';
import { FacebookAdSpendService } from './facebook-ad-spend.service';
import { FACEBOOK_SPEND_CHANNEL } from './facebook-ad-spend';
import { MARKETING_CHANNELS, marketingChannel, marketingRatios, validMarketingDay } from './marketing-funnel.rules';

@Controller('admin/marketing')
@UseGuards(AdminAuthGuard)
export class AdminMarketingController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly facebookSpend: FacebookAdSpendService,
  ) {}

  @Put('spend')
  async save(@Body() body: { day?: unknown; channel?: unknown; spend?: unknown; installs?: unknown }) {
    if (!validMarketingDay(body.day) || typeof body.channel !== 'string' ||
      !(MARKETING_CHANNELS as readonly string[]).includes(body.channel) ||
      typeof body.spend !== 'number' || !Number.isFinite(body.spend) ||
      body.spend < 0 || body.spend > 10_000_000 ||
      (body.installs != null && (!Number.isSafeInteger(body.installs) || Number(body.installs) < 0 || Number(body.installs) > 100_000_000))) {
      throw new BadRequestException('Invalid day, channel, spend or installs');
    }
    const day = body.day, channel = body.channel;
    const installs = body.installs == null ? null : Number(body.installs);
    if (channel === FACEBOOK_SPEND_CHANNEL && this.facebookSpend.connected()) {
      const current = await this.prisma.marketingSpendDay.findUnique({
        where: { day_channel: { day, channel } },
      });
      return this.prisma.marketingSpendDay.upsert({
        where: { day_channel: { day, channel } },
        create: { day, channel, spendSatang: current?.spendSatang ?? 0, installs },
        update: { installs },
      });
    }
    const data = { spendSatang: Math.round(body.spend * 100), installs };
    return this.prisma.marketingSpendDay.upsert({
      where: { day_channel: { day, channel } }, create: { day, channel, ...data }, update: data,
    });
  }

  @Get('funnel')
  async funnel(@Query('from') from?: string, @Query('to') to?: string) {
    if (!validMarketingDay(from) || !validMarketingDay(to) || from > to ||
      Date.parse(to) - Date.parse(from) > 366 * 86400000) {
      throw new BadRequestException('Use a valid date range of at most 367 days');
    }
    const start = new Date(from + 'T00:00:00.000Z');
    const end = new Date(to + 'T23:59:59.999Z');
    const cohort = { createdAt: { gte: start, lte: end } };
    const [users, spendRows, sessions, purchases, grants] = await Promise.all([
      this.prisma.user.findMany({ where: cohort, select: { id: true, acquisitionSource: true, onboardingCompleted: true } }),
      this.prisma.marketingSpendDay.findMany({ where: { day: { gte: from, lte: to } }, orderBy: [{ day: 'desc' }, { channel: 'asc' }] }),
      this.prisma.userSession.findMany({ where: { sessionType: 'training', completedAt: { lte: end }, user: cohort }, distinct: ['userId'], select: { userId: true } }),
      this.prisma.purchaseRecord.findMany({ where: { user: cohort, createdAt: { lte: end }, OR: [{ isSandbox: false }, { isSandbox: null }] }, select: { userId: true, productId: true } }),
      this.prisma.subscriptionGrant.findMany({ where: { user: cohort, createdAt: { lte: end }, source: 'revenuecat', OR: [{ isSandbox: false }, { isSandbox: null }] }, select: { userId: true, productId: true, priceThb: true } }),
    ]);
    const trained = new Set(sessions.map(s => s.userId));
    const revenueByUser = new Map<string, number>();
    const addRevenue = (id: string, amount: number) => revenueByUser.set(id, (revenueByUser.get(id) ?? 0) + amount);
    for (const p of purchases) addRevenue(p.userId, estimatedThbForProduct(p.productId));
    for (const g of grants) addRevenue(g.userId, estimatedThbForGrant(g));
    const groups = new Map<string, { channel: string; signups: number; onboarded: number; trained: number; payers: number; revenue: number }>();
    const group = (channel: string) => {
      let row = groups.get(channel);
      if (!row) { row = { channel, signups: 0, onboarded: 0, trained: 0, payers: 0, revenue: 0 }; groups.set(channel, row); }
      return row;
    };
    for (const c of MARKETING_CHANNELS) group(c);
    for (const u of users) {
      const row = group(marketingChannel(u.acquisitionSource));
      row.signups++; if (u.onboardingCompleted) row.onboarded++;
      if (trained.has(u.id)) row.trained++;
      const revenue = revenueByUser.get(u.id) ?? 0;
      if (revenue > 0) row.payers++;
      row.revenue += revenue;
    }
    const rows = [...groups.values()].map(row => {
      const entries = spendRows.filter(s => s.channel === row.channel);
      const spend = entries.length ? entries.reduce((n, s) => n + s.spendSatang, 0) : null;
      const installs = entries.length && entries.every(s => s.installs != null)
        ? entries.reduce((n, s) => n + (s.installs ?? 0), 0) : null;
      return { ...row, installs, ...marketingRatios(spend, installs, row.signups, row.revenue) };
    });
    return {
      from,
      to,
      rows,
      spendRows,
      facebookSpendAuto: this.facebookSpend.connected(),
      attribution: 'self_reported',
      revenueBasis: 'estimated_store_revenue_through_end_date',
    };
  }
}
