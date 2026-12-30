import { BadRequestException, Injectable } from '@nestjs/common';
import { Currency, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PurchasesService } from '../purchases/purchases.service';
import { isKnownAvatarId } from '../users/avatar-catalog';
import {
  dateKey,
  eachUtcDateKey,
  estimatedThbForGrant,
  estimatedThbForProduct,
  filtersCacheKey,
  inDateRange,
  mergePlayCounts,
  mergePlayUsers,
  parseDateRange,
  pctChange,
  presalePaidAt,
  previousRange,
  startOfUtcDay,
  weekStartKey,
  type DateRange,
  type MetricsFilters,
} from './admin-metrics.util';
import { canonicalFoundationV7RewardId } from '../learn-path/foundation-v7-path.data';
import {
  acquisitionPlatform,
  latestFcmPlatformByUser,
  sourceDetailPlatformRows,
} from './acquisition-platform';
import {
  classifyContentCourse,
  CONTENT_COURSES,
  contentItemTitle,
  EMPTY_COURSE_COUNTS,
  foundationV7PathPosition,
  foundationV7StageCatalog,
  foundationV7StageIdForRating,
  foundationV7StageIdForSession,
  roundStars,
  type ContentCourse,
} from './content-course';
import {
  publicResultFromJson,
  summarizePlacementRows,
} from './admin-placement-summary';

type CacheEntry = { expiresAt: number; payload: unknown };

/** Excludes RevenueCat sandbox / license-tester purchases; unchecked (null) rows count. */
const REAL_PURCHASE: Prisma.PurchaseRecordWhereInput = {
  OR: [{ isSandbox: null }, { isSandbox: false }],
};

/** Store subscriptions only — admin comps are not money. Beam is counted separately. */
const REAL_SUB_GRANT: Prisma.SubscriptionGrantWhereInput = {
  source: 'revenuecat',
  OR: [{ isSandbox: null }, { isSandbox: false }],
};

const PAID_PRESALE: Prisma.PresaleOrderWhereInput = { status: 'paid' };

const EMPTY_FILTERS: MetricsFilters = {
  requireOnboarding: false,
  requireSignedIn: false,
  requireAppOpen: false,
  excludeUnsetSource: false,
};

@Injectable()
export class AdminMetricsService {
  private readonly cache = new Map<string, CacheEntry>();
  private readonly ttlMs = 120_000;

  invalidateUsers() {
    for (const key of [...this.cache.keys()]) {
      if (key.startsWith('users:')) this.cache.delete(key);
    }
  }

  private sandboxBackfill: Promise<void> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly purchases: PurchasesService,
  ) {}

  /** Flags older purchases from RevenueCat; waits briefly so the first load is mostly clean. */
  private async ensureSandboxFlags(): Promise<void> {
    if (!this.sandboxBackfill) {
      this.sandboxBackfill = this.purchases
        .backfillSandboxFlags()
        .then(() => undefined)
        .catch(() => undefined)
        .finally(() => {
          this.sandboxBackfill = null;
        });
    }
    await Promise.race([
      this.sandboxBackfill,
      new Promise<void>((resolve) => setTimeout(resolve, 8_000)),
    ]);
  }

  async overview(
    fromRaw?: string,
    toRaw?: string,
    filters: MetricsFilters = EMPTY_FILTERS,
  ) {
    const range = this.safeRange(fromRaw, toRaw);
    return this.cached(
      `overview:${range.from.toISOString()}:${range.to.toISOString()}:${filtersCacheKey(filters)}`,
      () => this.buildOverview(range, filters),
    );
  }

  async acquisition(
    fromRaw?: string,
    toRaw?: string,
    filters: MetricsFilters = EMPTY_FILTERS,
  ) {
    const range = this.safeRange(fromRaw, toRaw);
    return this.cached(
      `acquisition:${range.from.toISOString()}:${range.to.toISOString()}:${filtersCacheKey(filters)}`,
      () => this.buildAcquisition(range, filters),
    );
  }

  async survey(
    fromRaw?: string,
    toRaw?: string,
    filters: MetricsFilters = EMPTY_FILTERS,
  ) {
    const range = this.safeRange(fromRaw, toRaw);
    return this.cached(
      `survey:${range.from.toISOString()}:${range.to.toISOString()}:${filtersCacheKey(filters)}`,
      () => this.buildSurvey(range, filters),
    );
  }

  async content(
    fromRaw?: string,
    toRaw?: string,
    filters: MetricsFilters = EMPTY_FILTERS,
  ) {
    const range = this.safeRange(fromRaw, toRaw);
    return this.cached(
      `content:${range.from.toISOString()}:${range.to.toISOString()}:${filtersCacheKey(filters)}`,
      () => this.buildContent(range, filters),
    );
  }

  async economy(
    fromRaw?: string,
    toRaw?: string,
    filters: MetricsFilters = EMPTY_FILTERS,
  ) {
    const range = this.safeRange(fromRaw, toRaw);
    return this.cached(
      `economy:${range.from.toISOString()}:${range.to.toISOString()}:${filtersCacheKey(filters)}`,
      () => this.buildEconomy(range, filters),
    );
  }

  async gemShop(
    fromRaw?: string,
    toRaw?: string,
    filters: MetricsFilters = EMPTY_FILTERS,
  ) {
    const range = this.safeRange(fromRaw, toRaw);
    return this.cached(
      `gem-shop:${range.from.toISOString()}:${range.to.toISOString()}:${filtersCacheKey(filters)}`,
      () => this.buildGemShop(range, filters),
    );
  }

  async placement(
    fromRaw?: string,
    toRaw?: string,
    filters: MetricsFilters = EMPTY_FILTERS,
  ) {
    const range = this.safeRange(fromRaw, toRaw);
    return this.cached(
      `placement:${range.from.toISOString()}:${range.to.toISOString()}:${filtersCacheKey(filters)}`,
      () => this.buildPlacement(range, filters),
    );
  }

  /** Top 100 by lifetime XP. Date range is accepted for cache/compat but ignored. */
  async users(
    fromRaw?: string,
    toRaw?: string,
    filters: MetricsFilters = EMPTY_FILTERS,
  ) {
    this.safeRange(fromRaw, toRaw);
    return this.cached(`users:${filtersCacheKey(filters)}`, () =>
      this.buildUsers(filters),
    );
  }

  private safeRange(fromRaw?: string, toRaw?: string): DateRange {
    try {
      return parseDateRange(fromRaw, toRaw, 30);
    } catch (e) {
      throw new BadRequestException(
        e instanceof Error ? e.message : 'Invalid date range',
      );
    }
  }

  private userWhere(filters: MetricsFilters): Prisma.UserWhereInput {
    const where: Prisma.UserWhereInput = {};
    if (filters.requireOnboarding) where.onboardingCompleted = true;
    if (filters.requireSignedIn) where.firebaseUid = { not: null };
    if (filters.requireAppOpen) where.lastAppOpenDate = { not: null };
    if (filters.excludeUnsetSource) {
      where.AND = [
        { acquisitionSource: { not: null } },
        { NOT: { acquisitionSource: '' } },
      ];
    }
    return where;
  }

  private async cached<T>(key: string, loader: () => Promise<T>): Promise<T> {
    const hit = this.cache.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      return hit.payload as T;
    }
    const payload = await loader();
    this.cache.set(key, { expiresAt: Date.now() + this.ttlMs, payload });
    return payload;
  }

  private async buildOverview(range: DateRange, filters: MetricsFilters) {
    await this.ensureSandboxFlags();
    const prev = previousRange(range);
    const now = new Date();
    const todayStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    // Complete calendar days only — "today" is still in progress.
    const yesterdayStart = new Date(todayStart.getTime() - 86_400_000);
    const dayBeforeYesterdayStart = new Date(
      yesterdayStart.getTime() - 86_400_000,
    );
    const weekStart = new Date(yesterdayStart.getTime() - 6 * 86_400_000);
    const monthStart = new Date(yesterdayStart.getTime() - 29 * 86_400_000);
    const userFilter = this.userWhere(filters);
    // New users KPI = onboarded; install/raw uses filters without forcing onboard.
    const installFilter = this.userWhere({
      ...filters,
      requireOnboarding: false,
    });

    const createdIn = (
      from: Date,
      to: Date,
      base: Prisma.UserWhereInput = userFilter,
    ): Prisma.UserWhereInput => ({
      ...base,
      createdAt: { gte: from, lte: to },
    });

    const onboardedIn = (from: Date, to: Date): Prisma.UserWhereInput => ({
      ...installFilter,
      createdAt: { gte: from, lte: to },
      onboardingCompleted: true,
    });

    const [
      dau,
      dauPrev,
      wau,
      mau,
      newUsers,
      newUsersPrev,
      activatedInRange,
      newInRange,
      lessonCompletions,
      lessonCompletionsPrev,
      missionCompletions,
      missionCompletionsPrev,
      purchases,
      purchasesPrev,
      subGrants,
      subGrantsPrev,
      lifetimePurchases,
      lifetimeGrants,
      signedInUsers,
      payingUsers,
      payingSubs,
      sandboxPurchases,
      sandboxSubs,
      paidPresaleOrders,
      dauSeriesRaw,
      completionsByDay,
      newUsersRaw,
      totalUsers,
      totalUsersAll,
      platformMix,
    ] = await Promise.all([
      this.countActiveOn(yesterdayStart, yesterdayStart, userFilter),
      this.countActiveOn(
        dayBeforeYesterdayStart,
        dayBeforeYesterdayStart,
        userFilter,
      ),
      this.countActiveOn(weekStart, yesterdayStart, userFilter),
      this.countActiveOn(monthStart, yesterdayStart, userFilter),
      this.prisma.user.count({ where: onboardedIn(range.from, range.to) }),
      this.prisma.user.count({ where: onboardedIn(prev.from, prev.to) }),
      this.prisma.user.count({ where: onboardedIn(range.from, range.to) }),
      this.prisma.user.count({
        where: createdIn(range.from, range.to, installFilter),
      }),
      this.countCompletions(range, 'training', userFilter),
      this.countCompletions(prev, 'training', userFilter),
      this.countCompletions(range, 'simulation', userFilter),
      this.countCompletions(prev, 'simulation', userFilter),
      // Money truth — do not apply cohort filters (source/onboarding/app-open).
      this.prisma.purchaseRecord.findMany({
        where: {
          ...REAL_PURCHASE,
          createdAt: { gte: range.from, lte: range.to },
        },
        select: { productId: true, platform: true, createdAt: true },
      }),
      this.prisma.purchaseRecord.findMany({
        where: {
          ...REAL_PURCHASE,
          createdAt: { gte: prev.from, lte: prev.to },
        },
        select: { productId: true },
      }),
      this.prisma.subscriptionGrant.findMany({
        where: {
          ...REAL_SUB_GRANT,
          createdAt: { gte: range.from, lte: range.to },
        },
        select: {
          productId: true,
          priceThb: true,
          platform: true,
          createdAt: true,
        },
      }),
      this.prisma.subscriptionGrant.findMany({
        where: {
          ...REAL_SUB_GRANT,
          createdAt: { gte: prev.from, lte: prev.to },
        },
        select: { productId: true, priceThb: true },
      }),
      this.prisma.purchaseRecord.findMany({
        where: REAL_PURCHASE,
        select: { productId: true },
      }),
      this.prisma.subscriptionGrant.findMany({
        where: REAL_SUB_GRANT,
        select: { productId: true, priceThb: true },
      }),
      this.prisma.user.count({
        where: { ...userFilter, firebaseUid: { not: null } },
      }),
      this.prisma.purchaseRecord.findMany({
        where: REAL_PURCHASE,
        distinct: ['userId'],
        select: { userId: true },
      }),
      this.prisma.subscriptionGrant.findMany({
        where: REAL_SUB_GRANT,
        distinct: ['userId'],
        select: { userId: true },
      }),
      this.prisma.purchaseRecord.count({
        where: {
          isSandbox: true,
          createdAt: { gte: range.from, lte: range.to },
        },
      }),
      this.prisma.subscriptionGrant.count({
        where: {
          source: 'revenuecat',
          isSandbox: true,
          createdAt: { gte: range.from, lte: range.to },
        },
      }),
      this.prisma.presaleOrder.findMany({
        where: PAID_PRESALE,
        select: {
          priceThb: true,
          userId: true,
          paidAt: true,
          createdAt: true,
        },
      }),
      this.prisma.user.findMany({
        where: {
          ...userFilter,
          OR: [
            { lastAppOpenDate: { gte: range.from, lte: range.to } },
            { lastSessionDate: { gte: range.from, lte: range.to } },
          ],
        },
        select: { lastAppOpenDate: true, lastSessionDate: true },
      }),
      this.completionsByDay(range, userFilter),
      this.prisma.user.count({
        where: { createdAt: { gte: range.from, lte: range.to } },
      }),
      this.prisma.user.count({ where: userFilter }),
      this.prisma.user.count(),
      this.platformMix(userFilter),
    ]);

    const packRevenue = purchases.reduce(
      (sum, p) => sum + estimatedThbForProduct(p.productId),
      0,
    );
    const subRevenue = subGrants.reduce(
      (sum, g) => sum + estimatedThbForGrant(g),
      0,
    );
    const beamOrders = paidPresaleOrders.filter((row) =>
      inDateRange(presalePaidAt(row), range),
    );
    const beamOrdersPrev = paidPresaleOrders.filter((row) =>
      inDateRange(presalePaidAt(row), prev),
    );
    const beamRevenue = beamOrders.reduce((sum, row) => sum + row.priceThb, 0);
    const beamRevenuePrev = beamOrdersPrev.reduce(
      (sum, row) => sum + row.priceThb,
      0,
    );
    const beamRevenueAllTime = paidPresaleOrders.reduce(
      (sum, row) => sum + row.priceThb,
      0,
    );
    const revenue = packRevenue + subRevenue + beamRevenue;
    const revenuePrev =
      purchasesPrev.reduce((sum, p) => sum + estimatedThbForProduct(p.productId), 0) +
      subGrantsPrev.reduce((sum, g) => sum + estimatedThbForGrant(g), 0) +
      beamRevenuePrev;
    const revenueAllTime =
      lifetimePurchases.reduce((sum, p) => sum + estimatedThbForProduct(p.productId), 0) +
      lifetimeGrants.reduce((sum, g) => sum + estimatedThbForGrant(g), 0) +
      beamRevenueAllTime;

    const activationRate =
      newInRange === 0
        ? 0
        : Math.round((activatedInRange / newInRange) * 1000) / 10;
    const payingCount = new Set([
      ...payingUsers.map((p) => p.userId),
      ...payingSubs.map((p) => p.userId),
      ...paidPresaleOrders
        .map((row) => row.userId)
        .filter((id): id is string => !!id),
    ]).size;
    const conversionRate =
      signedInUsers === 0
        ? 0
        : Math.round((payingCount / signedInUsers) * 1000) / 10;

    const dauByDay = new Map<string, Set<string>>();
    for (const key of eachUtcDateKey(range.from, range.to)) {
      dauByDay.set(key, new Set());
    }
    let i = 0;
    for (const u of dauSeriesRaw) {
      const open = u.lastAppOpenDate ?? u.lastSessionDate;
      if (!open) continue;
      const key = dateKey(open);
      const bucket = dauByDay.get(key);
      if (bucket) bucket.add(`u${i}`);
      i += 1;
    }
    const activeDayRows = await this.prisma.userActiveDay.groupBy({
      by: ['day'],
      where: {
        day: { gte: range.from, lte: range.to },
        user: userFilter,
      },
      _count: { _all: true },
    });
    const trueDau = new Map(
      activeDayRows.map((r) => [dateKey(r.day), r._count._all]),
    );
    // Last-open users are a subset of that day's openers, so max() also
    // covers the partial first day of UserActiveDay tracking.
    const dauSeries = eachUtcDateKey(range.from, range.to).map((day) => {
      const proxy = dauByDay.get(day)?.size ?? 0;
      const exact = trueDau.get(day);
      return exact != null
        ? { day, value: Math.max(exact, proxy), exact: true }
        : { day, value: proxy, exact: false };
    });

    const revenueByProduct: Record<string, { count: number; thb: number }> = {};
    const addProduct = (productId: string, thb: number) => {
      const id = productId.trim() || 'unknown';
      const cur = revenueByProduct[id] ?? { count: 0, thb: 0 };
      cur.count += 1;
      cur.thb += thb;
      revenueByProduct[id] = cur;
    };
    for (const p of purchases) addProduct(p.productId, estimatedThbForProduct(p.productId));
    for (const g of subGrants) {
      addProduct(g.productId ?? 'subscription', estimatedThbForGrant(g));
    }
    for (const row of beamOrders) addProduct('beam_presale', row.priceThb);

    return {
      range: { from: range.from.toISOString(), to: range.to.toISOString() },
      filters,
      kpis: {
        totalUsers: {
          value: totalUsers,
          deltaPct: null,
          all: totalUsersAll,
        },
        dau: {
          value: dau,
          deltaPct: pctChange(dau, dauPrev),
          asOf: dateKey(yesterdayStart),
        },
        wau: {
          value: wau,
          deltaPct: null,
          asOf: dateKey(yesterdayStart),
        },
        mau: {
          value: mau,
          deltaPct: null,
          asOf: dateKey(yesterdayStart),
        },
        newUsers: {
          value: newUsers,
          deltaPct: pctChange(newUsers, newUsersPrev),
          /** Always onboarded-complete in range (other filters still apply). */
          definition: 'onboarding_completed',
          rawUnfiltered: newUsersRaw,
          installs: newInRange,
        },
        activationRate: {
          value: activationRate,
          deltaPct: null,
          activated: activatedInRange,
          cohort: newInRange,
        },
        lessonCompletions: {
          value: lessonCompletions,
          deltaPct: pctChange(lessonCompletions, lessonCompletionsPrev),
        },
        missionCompletions: {
          value: missionCompletions,
          deltaPct: pctChange(missionCompletions, missionCompletionsPrev),
        },
        estRevenueThb: {
          value: revenue,
          allTime: revenueAllTime,
          deltaPct: pctChange(revenue, revenuePrev),
          purchases: purchases.length + subGrants.length + beamOrders.length,
          packs: purchases.length,
          subscriptions: subGrants.length,
          beam: beamOrders.length,
          sandboxExcluded: sandboxPurchases + sandboxSubs,
        },
        payingUsers: {
          value: payingCount,
          conversionRate,
          signedInUsers,
        },
      },
      charts: {
        activeUsersProxyByDay: dauSeries,
        completionsByDay,
        revenueByProduct: Object.entries(revenueByProduct).map(
          ([productId, v]) => ({
            productId,
            count: v.count,
            thb: v.thb,
          }),
        ),
        platformMix,
      },
      recentPurchases: [
        ...purchases.map((p) => ({
          productId: p.productId,
          platform: p.platform,
          thb: estimatedThbForProduct(p.productId),
          createdAt: p.createdAt,
        })),
        ...subGrants.map((g) => ({
          productId: g.productId ?? 'subscription',
          platform: g.platform,
          thb: estimatedThbForGrant(g),
          createdAt: g.createdAt,
        })),
      ]
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, 10)
        .map((p) => ({
          productId: p.productId,
          platform: p.platform,
          thb: p.thb,
          createdAt: p.createdAt.toISOString(),
        })),
    };
  }

  private async platformMix(userFilter: Prisma.UserWhereInput) {
    const [tokens, filteredUsers] = await Promise.all([
      this.prisma.userFcmToken.findMany({
        where: { user: userFilter },
        select: { userId: true, platform: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.user.count({ where: userFilter }),
    ]);

    // Latest token wins per user.
    const latest = new Map<string, string>();
    for (const row of tokens) {
      if (latest.has(row.userId)) continue;
      const raw = row.platform?.trim().toLowerCase() || 'unknown';
      let key = 'other';
      if (raw === 'ios' || raw === 'iphone') key = 'ios';
      else if (raw === 'android') key = 'android';
      else if (raw === 'unknown' || raw === '') key = 'unknown';
      latest.set(row.userId, key);
    }

    const counts: Record<string, number> = {
      ios: 0,
      android: 0,
      other: 0,
      unknown: 0,
    };
    for (const plat of latest.values()) {
      counts[plat] = (counts[plat] ?? 0) + 1;
    }
    const withToken = latest.size;
    return {
      withToken,
      withoutToken: Math.max(0, filteredUsers - withToken),
      totalUsers: filteredUsers,
      slices: [
        { platform: 'ios', count: counts.ios },
        { platform: 'android', count: counts.android },
        { platform: 'other', count: counts.other },
        { platform: 'unknown', count: counts.unknown },
      ].filter((s) => s.count > 0),
    };
  }

  private async countActiveOn(
    from: Date,
    toDayStart: Date,
    userFilter: Prisma.UserWhereInput,
  ): Promise<number> {
    const to = new Date(
      Date.UTC(
        toDayStart.getUTCFullYear(),
        toDayStart.getUTCMonth(),
        toDayStart.getUTCDate(),
        23,
        59,
        59,
        999,
      ),
    );
    return this.prisma.user.count({
      where: {
        ...userFilter,
        OR: [
          { lastAppOpenDate: { gte: from, lte: to } },
          { lastSessionDate: { gte: from, lte: to } },
        ],
      },
    });
  }

  private async countCompletions(
    range: DateRange,
    sessionType: string,
    userFilter: Prisma.UserWhereInput,
  ): Promise<number> {
    return this.prisma.userSession.count({
      where: {
        sessionType,
        rewardsApplied: true,
        completedAt: { gte: range.from, lte: range.to },
        user: userFilter,
      },
    });
  }

  private async completionsByDay(
    range: DateRange,
    userFilter: Prisma.UserWhereInput,
  ) {
    const inRange = { gte: range.from, lte: range.to };
    const [
      rows,
      dailySpeakRows,
      miniGameRows,
      turnRows,
      spokenDayRows,
      answerModeRows,
    ] = await Promise.all([
      this.prisma.userSession.findMany({
        where: {
          rewardsApplied: true,
          completedAt: inRange,
          sessionType: { in: ['training', 'simulation'] },
          user: userFilter,
        },
        select: { completedAt: true, sessionType: true, userId: true },
      }),
      this.prisma.economyTransaction.findMany({
        where: {
          source: 'daily_speak_reward',
          currency: Currency.XP,
          createdAt: inRange,
          user: userFilter,
        },
        select: { createdAt: true, userId: true },
      }),
      this.prisma.miniGameScoreAttempt.findMany({
        where: { createdAt: inRange, user: userFilter },
        select: { createdAt: true, userId: true },
      }),
      this.prisma.userSession.findMany({
        where: {
          completedAt: inRange,
          learnerTurnCount: { gt: 0 },
          user: userFilter,
        },
        select: { completedAt: true, learnerTurnCount: true, userId: true },
      }),
      this.prisma.userSpokenDay.findMany({
        where: { day: inRange, user: userFilter },
        select: {
          day: true,
          count: true,
          dailySpeakCompletions: true,
          userId: true,
        },
      }),
      this.prisma.answerModeDaily.findMany({
        where: { day: inRange, user: userFilter },
        select: { day: true, userId: true, mode: true, count: true },
      }),
    ]);
    const map = new Map<
      string,
      {
        lessons: number;
        missions: number;
        dailySpeak: number;
        miniGames: number;
        miniGameUsers: Set<string>;
        spokenSessions: number;
        spokenMiniGames: number;
        spokenDayRows: number;
        dailySpeakCompletions: number;
        lessonUsers: Set<string>;
        missionUsers: Set<string>;
        speakers: Set<string>;
        tapUsers: Set<string>;
        speakAnswerUsers: Set<string>;
        tapAnswers: number;
        speakAnswers: number;
      }
    >();
    for (const key of eachUtcDateKey(range.from, range.to)) {
      map.set(key, {
        lessons: 0,
        missions: 0,
        dailySpeak: 0,
        miniGames: 0,
        miniGameUsers: new Set(),
        spokenSessions: 0,
        spokenMiniGames: 0,
        spokenDayRows: 0,
        dailySpeakCompletions: 0,
        lessonUsers: new Set(),
        missionUsers: new Set(),
        speakers: new Set(),
        tapUsers: new Set(),
        speakAnswerUsers: new Set(),
        tapAnswers: 0,
        speakAnswers: 0,
      });
    }
    for (const row of rows) {
      if (!row.completedAt) continue;
      const bucket = map.get(dateKey(row.completedAt));
      if (!bucket) continue;
      if (row.sessionType === 'training') {
        bucket.lessons += 1;
        bucket.lessonUsers.add(row.userId);
      }
      if (row.sessionType === 'simulation') {
        bucket.missions += 1;
        bucket.missionUsers.add(row.userId);
      }
    }
    for (const row of dailySpeakRows) {
      const bucket = map.get(dateKey(row.createdAt));
      if (!bucket) continue;
      bucket.dailySpeak += 1;
      bucket.speakers.add(row.userId);
    }
    for (const row of miniGameRows) {
      const bucket = map.get(dateKey(row.createdAt));
      if (!bucket) continue;
      bucket.miniGames += 1;
      bucket.miniGameUsers.add(row.userId);
      bucket.speakers.add(row.userId);
    }
    for (const row of turnRows) {
      if (!row.completedAt) continue;
      const bucket = map.get(dateKey(row.completedAt));
      if (!bucket) continue;
      bucket.spokenSessions += row.learnerTurnCount ?? 0;
      bucket.speakers.add(row.userId);
    }
    for (const row of spokenDayRows) {
      const bucket = map.get(dateKey(row.day));
      if (!bucket) continue;
      bucket.spokenMiniGames += row.count;
      bucket.spokenDayRows += 1;
      bucket.dailySpeakCompletions += row.dailySpeakCompletions;
      if (row.count > 0 || row.dailySpeakCompletions > 0) {
        bucket.speakers.add(row.userId);
      }
    }
    for (const row of answerModeRows) {
      const bucket = map.get(dateKey(row.day));
      if (!bucket || row.count <= 0) continue;
      if (row.mode === 'tap') {
        bucket.tapAnswers += row.count;
        bucket.tapUsers.add(row.userId);
      } else if (row.mode === 'speak') {
        bucket.speakAnswers += row.count;
        bucket.speakAnswerUsers.add(row.userId);
      }
    }
    return [...map.entries()].map(
      ([
        day,
        {
          miniGameUsers,
          lessonUsers,
          missionUsers,
          speakers,
          tapUsers,
          speakAnswerUsers,
          spokenDayRows,
          ...v
        },
      ]) => ({
        day,
        ...v,
        // userSpokenDay.count already includes every session turn (all
        // sessions, not just completed) plus mini-game utterances; older days
        // without those rows fall back to completed-session learner turns.
        timesSpoken: spokenDayRows > 0 ? v.spokenMiniGames : v.spokenSessions,
        miniGameUsers: miniGameUsers.size,
        lessonUsers: lessonUsers.size,
        missionUsers: missionUsers.size,
        speakers: speakers.size,
        tapUsers: tapUsers.size,
        speakAnswerUsers: speakAnswerUsers.size,
      }),
    );
  }

  private async buildAcquisition(range: DateRange, filters: MetricsFilters) {
    const userFilter = this.userWhere(filters);
    const users = await this.prisma.user.findMany({
      where: {
        ...userFilter,
        createdAt: { gte: range.from, lte: range.to },
      },
      select: {
        id: true,
        acquisitionSource: true,
        acquisitionDetail: true,
        selfReportedEnglishLevel: true,
        avatarId: true,
        onboardingCompleted: true,
        createdAt: true,
        appPlatform: true,
      },
    });
    const fcmRows =
      users.length === 0
        ? []
        : await this.prisma.userFcmToken.findMany({
            where: { userId: { in: users.map((u) => u.id) } },
            select: { userId: true, platform: true, createdAt: true },
            orderBy: { createdAt: 'desc' },
          });
    const latestFcm = latestFcmPlatformByUser(fcmRows);

    const sources: Record<string, number> = {};
    const sourcePlatforms: Record<string, Record<string, number>> = {};
    const details: Record<string, number> = {};
    const sourceDetail: Record<string, Record<string, number>> = {};
    const levels: Record<string, number> = {};
    const avatars: Record<string, number> = {};
    const sourceLevel: Record<string, Record<string, number>> = {};
    let onboarded = 0;
    let unsetSource = 0;
    const addPlatform = (source: string, user: (typeof users)[number]) => {
      const platform = acquisitionPlatform(user.appPlatform, latestFcm.get(user.id));
      const row = sourcePlatforms[source] ?? { ios: 0, android: 0, unknown: 0 };
      row[platform] = (row[platform] ?? 0) + 1;
      sourcePlatforms[source] = row;
    };
    for (const u of users) {
      const raw = u.acquisitionSource?.trim();
      const src = raw || 'unknown';
      if (!raw) {
        unsetSource += 1;
        if (!filters.excludeUnsetSource) {
          sources.unknown = (sources.unknown ?? 0) + 1;
          addPlatform('unknown', u);
        }
      } else {
        sources[raw] = (sources[raw] ?? 0) + 1;
        addPlatform(raw, u);
      }
      const detailRaw = (u as { acquisitionDetail?: string | null }).acquisitionDetail?.trim();
      if (detailRaw) {
        details[detailRaw] = (details[detailRaw] ?? 0) + 1;
        if (raw) {
          const row = sourceDetail[raw] ?? {};
          row[detailRaw] = (row[detailRaw] ?? 0) + 1;
          sourceDetail[raw] = row;
        }
      }
      const level = u.selfReportedEnglishLevel?.trim() || 'unknown';
      levels[level] = (levels[level] ?? 0) + 1;
      const trimmed = u.avatarId?.trim();
      const avatar = trimmed && isKnownAvatarId(trimmed) ? trimmed : 'unset';
      avatars[avatar] = (avatars[avatar] ?? 0) + 1;
      if (!(filters.excludeUnsetSource && src === 'unknown')) {
        const row = sourceLevel[src] ?? {};
        row[level] = (row[level] ?? 0) + 1;
        sourceLevel[src] = row;
      }
      if (u.onboardingCompleted) onboarded += 1;
    }

    const userIds = users.map((u) => u.id);
    let firstLesson = 0;
    let firstMission = 0;
    if (userIds.length > 0) {
      const [lessonUsers, missionUsers] = await Promise.all([
        this.prisma.userSession.findMany({
          where: {
            userId: { in: userIds },
            sessionType: 'training',
            rewardsApplied: true,
          },
          distinct: ['userId'],
          select: { userId: true },
        }),
        this.prisma.userSession.findMany({
          where: {
            userId: { in: userIds },
            sessionType: 'simulation',
            rewardsApplied: true,
          },
          distinct: ['userId'],
          select: { userId: true },
        }),
      ]);
      firstLesson = lessonUsers.length;
      firstMission = missionUsers.length;
    }

    const signedUp = users.length;

    const onboardedCounts = new Map<string, number>();
    for (const key of eachUtcDateKey(range.from, range.to)) {
      onboardedCounts.set(key, 0);
    }
    for (const u of users) {
      if (!u.onboardingCompleted) continue;
      const key = dateKey(u.createdAt);
      if (!onboardedCounts.has(key)) continue;
      onboardedCounts.set(key, (onboardedCounts.get(key) ?? 0) + 1);
    }
    const onboardedByDay = [...onboardedCounts.entries()].map(([day, value]) => ({
      day,
      value,
    }));

    const byDay = new Map<string, Record<string, number>>();
    const byWeek = new Map<string, Record<string, number>>();
    for (const key of eachUtcDateKey(range.from, range.to)) {
      byDay.set(key, {});
    }
    for (const u of users) {
      const src = u.acquisitionSource?.trim() || 'unknown';
      if (filters.excludeUnsetSource && src === 'unknown') continue;
      const day = dateKey(u.createdAt);
      const week = weekStartKey(u.createdAt);
      const dayBucket = byDay.get(day) ?? {};
      dayBucket[src] = (dayBucket[src] ?? 0) + 1;
      byDay.set(day, dayBucket);
      const weekBucket = byWeek.get(week) ?? {};
      weekBucket[src] = (weekBucket[src] ?? 0) + 1;
      byWeek.set(week, weekBucket);
    }

    const toTrendRows = (map: Map<string, Record<string, number>>) =>
      [...map.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([period, srcMap]) => {
          const total = Object.values(srcMap).reduce((s, n) => s + n, 0);
          return { period, sources: srcMap, total };
        });

    const levelOrder = [
      'beginner',
      'elementary',
      'intermediate',
      'advanced',
      'unknown',
    ];
    const levelKeys = [
      ...levelOrder.filter((l) => (levels[l] ?? 0) > 0),
      ...Object.keys(levels)
        .filter((l) => !levelOrder.includes(l))
        .sort(),
    ];
    const sourceLevelMatrix = Object.entries(sourceLevel)
      .map(([source, byLevel]) => {
        const total = Object.values(byLevel).reduce((s, n) => s + n, 0);
        return {
          source,
          total,
          levels: Object.fromEntries(
            levelKeys.map((l) => [l, byLevel[l] ?? 0]),
          ),
        };
      })
      .sort((a, b) => b.total - a.total);

    const avatarOrder = [
      'bogy',
      'nana',
      'sunny',
      'zig',
      'bloo',
      'kenji',
      'sky',
      'ray',
      'linda',
      'captain_banana',
      'unset',
    ];
    const avatarRows = [
      ...avatarOrder
        .filter((id) => (avatars[id] ?? 0) > 0)
        .map((avatar) => ({ avatar, count: avatars[avatar] })),
      ...Object.entries(avatars)
        .filter(([id]) => !avatarOrder.includes(id))
        .map(([avatar, count]) => ({ avatar, count }))
        .sort((a, b) => b.count - a.count),
    ];

    return {
      range: { from: range.from.toISOString(), to: range.to.toISOString() },
      filters,
      excludedUnsetSourceCount: filters.excludeUnsetSource ? unsetSource : 0,
      sources: Object.entries(sources)
        .map(([source, count]) => ({
          source,
          count,
          platforms: sourcePlatforms[source] ?? { ios: 0, android: 0, unknown: 0 },
        }))
        .sort((a, b) => b.count - a.count),
      details: Object.entries(details)
        .map(([detail, count]) => ({ detail, count }))
        .sort((a, b) => b.count - a.count),
      sourceDetail: Object.entries(sourceDetail)
        .map(([source, byDetail]) => ({
          source,
          total: Object.values(byDetail).reduce((s, n) => s + n, 0),
          details: byDetail,
        }))
        .sort((a, b) => b.total - a.total),
      sourceDetailPlatforms: sourceDetailPlatformRows(
        users.map((u) => ({
          source: u.acquisitionSource,
          detail: u.acquisitionDetail,
          platform: acquisitionPlatform(u.appPlatform, latestFcm.get(u.id)),
        })),
      ),
      sourcesByDay: toTrendRows(byDay),
      sourcesByWeek: toTrendRows(byWeek),
      levels: Object.entries(levels)
        .map(([level, count]) => ({ level, count }))
        .sort((a, b) => b.count - a.count),
      levelKeys,
      sourceLevelMatrix,
      avatars: avatarRows,
      onboardedByDay,
      funnel: {
        signedUp,
        onboardingCompleted: onboarded,
        firstLessonCompleted: firstLesson,
        firstMissionCompleted: firstMission,
      },
      };
  }

  private async buildSurvey(range: DateRange, filters: MetricsFilters) {
    const userFilter = this.userWhere(filters);
    const users = await this.prisma.user.findMany({
      where: {
        ...userFilter,
        createdAt: { gte: range.from, lte: range.to },
      },
      select: {
        surveyGender: true,
        surveyAgeRange: true,
        onboardingCompleted: true,
      },
    });

    const genders: Record<string, number> = {};
    const ages: Record<string, number> = {};
    const genderAge: Record<string, Record<string, number>> = {};
    let answered = 0;
    let unset = 0;
    let onboarded = 0;

    for (const u of users) {
      if (u.onboardingCompleted) onboarded += 1;
      const gender = u.surveyGender?.trim() || 'unknown';
      const age = u.surveyAgeRange?.trim() || 'unknown';
      if (gender === 'unknown' && age === 'unknown') {
        unset += 1;
      } else {
        answered += 1;
      }
      genders[gender] = (genders[gender] ?? 0) + 1;
      ages[age] = (ages[age] ?? 0) + 1;
      const row = genderAge[gender] ?? {};
      row[age] = (row[age] ?? 0) + 1;
      genderAge[gender] = row;
    }

    const genderOrder = ['female', 'male', 'prefer_not_say', 'unknown'];
    const ageOrder = ['under_18', '18_24', '25_34', '35_44', '45_plus', 'unknown'];
    const genderKeys = [
      ...genderOrder.filter((k) => (genders[k] ?? 0) > 0),
      ...Object.keys(genders)
        .filter((k) => !genderOrder.includes(k))
        .sort(),
    ];
    const ageKeys = [
      ...ageOrder.filter((k) => (ages[k] ?? 0) > 0),
      ...Object.keys(ages)
        .filter((k) => !ageOrder.includes(k))
        .sort(),
    ];

    return {
      range: { from: range.from.toISOString(), to: range.to.toISOString() },
      filters,
      totals: {
        signedUp: users.length,
        onboardingCompleted: onboarded,
        answered,
        unset,
      },
      genders: genderKeys.map((gender) => ({
        gender,
        count: genders[gender] ?? 0,
      })),
      ages: ageKeys.map((ageRange) => ({
        ageRange,
        count: ages[ageRange] ?? 0,
      })),
      genderKeys,
      ageKeys,
      genderAgeMatrix: genderKeys.map((gender) => ({
        gender,
        total: Object.values(genderAge[gender] ?? {}).reduce((s, n) => s + n, 0),
        ages: Object.fromEntries(
          ageKeys.map((age) => [age, genderAge[gender]?.[age] ?? 0]),
        ),
      })),
    };
  }

  private async buildContent(range: DateRange, filters: MetricsFilters) {
    const userFilter = this.userWhere(filters);
    const playDay = {
      gte: startOfUtcDay(range.from),
      lte: startOfUtcDay(range.to),
    };
    const [lessonSessions, missionSessions, ratings, feedbackRows, streakBuckets, activeLearners, sessionMix, sessionMixUsers, dailySpeakActive, minigameStarts, minigameStartUsers, stageScoreRows, stageSessionRows, playDaySums, playDayUsers] =
      await Promise.all([
        this.prisma.userSession.groupBy({
          by: ['lessonId'],
          where: {
            sessionType: 'training',
            rewardsApplied: true,
            completedAt: { gte: range.from, lte: range.to },
            lessonId: { not: null },
            user: userFilter,
          },
          _count: { _all: true },
        }),
        this.prisma.userSession.groupBy({
          by: ['simulationId'],
          where: {
            sessionType: 'simulation',
            rewardsApplied: true,
            completedAt: { gte: range.from, lte: range.to },
            simulationId: { not: null },
            user: userFilter,
          },
          _count: { _all: true },
        }),
        this.prisma.lessonRating.groupBy({
          by: ['lessonId'],
          where: {
            createdAt: { gte: range.from, lte: range.to },
            user: userFilter,
          },
          _avg: { stars: true },
          _count: { _all: true },
        }),
        this.prisma.lessonRating.findMany({
          where: {
            createdAt: { gte: range.from, lte: range.to },
            user: userFilter,
            feedback: { not: null },
          },
          orderBy: { createdAt: 'desc' },
          select: {
            lessonId: true,
            stars: true,
            feedback: true,
            createdAt: true,
          },
        }),
        this.streakDistribution(userFilter),
        this.prisma.user.count({
          where: {
            ...userFilter,
            lastStudiedAt: {
              gte: new Date(Date.now() - 7 * 86_400_000),
            },
          },
        }),
        this.prisma.userSession.groupBy({
          by: ['sessionType'],
          where: {
            createdAt: { gte: range.from, lte: range.to },
            user: userFilter,
          },
          _count: { _all: true },
        }),
        this.prisma.userSession.groupBy({
          by: ['sessionType', 'userId'],
          where: {
            createdAt: { gte: range.from, lte: range.to },
            user: userFilter,
          },
          _count: { _all: true },
        }),
        this.prisma.user.count({
          where: {
            ...userFilter,
            dailySpeakCount: { gt: 0 },
            updatedAt: { gte: range.from, lte: range.to },
          },
        }),
        this.prisma.economyTransaction.groupBy({
          by: ['source'],
          where: {
            createdAt: { gte: range.from, lte: range.to },
            user: userFilter,
            OR: [
              {
                source: {
                  in: [
                    'say_it_start',
                    'explain_it_start',
                    'emoji_speak_start',
                    'emoji_speak_play',
                    'new_words_start',
                    'describe_it_start',
                    'listen_up_start',
                    'story_bites_start',
                    'info_task_start',
                    'word_cards_start',
                    'word_cards_play',
                  ],
                },
              },
              {
                source: 'daily_speak_reward',
                currency: Currency.XP,
              },
            ],
          },
          _count: { _all: true },
        }),
        this.prisma.economyTransaction.groupBy({
          by: ['source', 'userId'],
          where: {
            createdAt: { gte: range.from, lte: range.to },
            user: userFilter,
            OR: [
              {
                source: {
                  in: [
                    'say_it_start',
                    'explain_it_start',
                    'emoji_speak_start',
                    'emoji_speak_play',
                    'new_words_start',
                    'describe_it_start',
                    'listen_up_start',
                    'story_bites_start',
                    'info_task_start',
                    'word_cards_start',
                    'word_cards_play',
                  ],
                },
              },
              {
                source: 'daily_speak_reward',
                currency: Currency.XP,
              },
            ],
          },
          _count: { _all: true },
        }),
        this.prisma.miniGameScoreAttempt.findMany({
          where: {
            createdAt: { gte: range.from, lte: range.to },
            user: userFilter,
          },
          select: {
            gameId: true,
            kind: true,
            correctCount: true,
            totalCount: true,
            passed: true,
            userId: true,
          },
        }),
        this.prisma.userSession.groupBy({
          by: ['lessonId', 'simulationId', 'userId'],
          where: {
            sessionType: { in: ['training', 'simulation'] },
            rewardsApplied: true,
            completedAt: { gte: range.from, lte: range.to },
            user: userFilter,
          },
          _count: { _all: true },
        }),
        this.prisma.playDay.groupBy({
          by: ['source'],
          where: { day: playDay, user: userFilter },
          _sum: { count: true },
        }),
        this.prisma.playDay.groupBy({
          by: ['source', 'userId'],
          where: { day: playDay, user: userFilter },
        }),
      ]);

    const ratingByLesson = new Map(
      ratings.map((r) => [
        r.lessonId,
        {
          avgStars: roundStars(r._avg.stars ?? 0),
          count: r._count._all,
        },
      ]),
    );

    const playCounts = mergePlayCounts(
      minigameStarts,
      playDaySums.map((row) => ({
        source: row.source,
        count: row._sum.count ?? 0,
      })),
    );
    const playUsers = mergePlayUsers(minigameStartUsers, playDayUsers);
    const minigamePlays = this.minigamePlayCounts(playCounts);
    const usersBySessionType = this.uniqueUsersByKey(
      sessionMixUsers,
      'sessionType',
    );
    const minigameIds = new Set<string>([
      ...minigamePlays.keys(),
      ...ratings
        .map((r) => r.lessonId)
        .filter((id) => classifyContentCourse(id) === 'minigame'),
    ]);

    const lessons = [
      ...lessonSessions
        .filter((r) => r.lessonId)
        .map((r) => {
          const lessonId = r.lessonId!;
          return {
            lessonId,
            titleEn: contentItemTitle(lessonId),
            course: classifyContentCourse(lessonId),
            completions: r._count._all,
            rating: ratingByLesson.get(lessonId) ?? null,
          };
        }),
      ...[...minigameIds].map((lessonId) => ({
        lessonId,
        titleEn: contentItemTitle(lessonId),
        course: 'minigame' as const,
        completions: minigamePlays.get(lessonId) ?? 0,
        rating: ratingByLesson.get(lessonId) ?? null,
      })),
    ].sort((a, b) => b.completions - a.completions);

    const lowRated = ratings
      .filter((r) => (r._avg.stars ?? 5) <= 2 && r._count._all >= 2)
      .map((r) => ({
        lessonId: r.lessonId,
        titleEn: contentItemTitle(r.lessonId),
        course: classifyContentCourse(r.lessonId),
        avgStars: roundStars(r._avg.stars ?? 0),
        count: r._count._all,
      }))
      .sort((a, b) => a.avgStars - b.avgStars);

    const missions = missionSessions
      .filter((r) => r.simulationId)
      .map((r) => {
        const simulationId = r.simulationId!;
        return {
          simulationId,
          titleEn: contentItemTitle(simulationId),
          course: classifyContentCourse(simulationId),
          completions: r._count._all,
        };
      })
      .sort((a, b) => b.completions - a.completions);

    const writtenFeedback = feedbackRows
      .map((row) => ({
        lessonId: row.lessonId,
        titleEn: contentItemTitle(row.lessonId),
        course: classifyContentCourse(row.lessonId),
        stars: row.stars,
        feedback: row.feedback?.trim() ?? '',
        createdAt: row.createdAt.toISOString(),
      }))
      .filter((row) => row.feedback.length > 0);

    const feedbackSummary = this.buildFeedbackSummary(writtenFeedback);
    const courses = Object.fromEntries(
      CONTENT_COURSES.map((course) => [
        course,
        this.buildCourseContentSlice(
          course,
          lessons,
          missions,
          lowRated,
          writtenFeedback,
          ratings,
        ),
      ]),
    ) as Record<ContentCourse, ReturnType<AdminMetricsService['buildCourseContentSlice']>>;

    const stageScores = this.aggregateStageScores(
      stageScoreRows,
      stageSessionRows.map((row) => ({
        lessonId: row.lessonId,
        simulationId: row.simulationId,
        userId: row.userId,
        count: row._count._all,
      })),
      ratings,
    );

    return {
      range: { from: range.from.toISOString(), to: range.to.toISOString() },
      filters,
      lessons,
      topLessons: lessons.slice(0, 15),
      bottomLessons: [...lessons].sort((a, b) => a.completions - b.completions).slice(0, 10),
      topMissions: missions.slice(0, 20),
      lowRatedLessons: lowRated.slice(0, 10),
      writtenFeedback: writtenFeedback.slice(0, 80),
      feedbackSummary,
      courses,
      stageScores,
      retention: {
        activeLearners7d: activeLearners,
        streakBuckets,
        sessionMix: [
          ...sessionMix.map((s) => ({
            sessionType: s.sessionType,
            count: s._count._all,
            users: usersBySessionType[s.sessionType] ?? 0,
            source: 'user_session' as const,
          })),
          ...this.normalizeMinigameSessionMix(playCounts, playUsers),
        ].sort((a, b) => b.count - a.count),
        dailySpeakTouchedUsers: dailySpeakActive,
      },
    };
  }

  /** Aggregate append-only stage scores for admin Content. */
  private aggregateStageScores(
    rows: {
      gameId: string;
      kind: string;
      correctCount: number;
      totalCount: number;
      passed: boolean | null;
      userId: string;
    }[],
    sessionRows: {
      lessonId: string | null;
      simulationId: string | null;
      userId: string;
      count: number;
    }[] = [],
    ratings: {
      lessonId: string;
      _avg: { stars: number | null };
      _count: { _all: number };
    }[] = [],
  ) {
    type Acc = {
      gameId: string;
      kind: string;
      attempts: number;
      scoredAttempts: number;
      users: Set<string>;
      correctSum: number;
      totalSum: number;
      passedCount: number;
      scoredPass: number;
    };
    const byGame = new Map<string, Acc>();
    for (const row of rows) {
      let acc = byGame.get(row.gameId);
      if (!acc) {
        acc = {
          gameId: row.gameId,
          kind: row.kind,
          attempts: 0,
          scoredAttempts: 0,
          users: new Set(),
          correctSum: 0,
          totalSum: 0,
          passedCount: 0,
          scoredPass: 0,
        };
        byGame.set(row.gameId, acc);
      }
      acc.attempts += 1;
      acc.scoredAttempts += 1;
      acc.users.add(row.userId);
      acc.correctSum += row.correctCount;
      acc.totalSum += row.totalCount;
      if (row.passed != null) {
        acc.scoredPass += 1;
        if (row.passed) acc.passedCount += 1;
      }
    }

    const playedOrders = new Set<number>();
    for (const acc of byGame.values()) {
      const order = foundationV7PathPosition(acc.gameId)?.order;
      if (order != null) playedOrders.add(order);
    }
    const nodeIdByGame = new Map<string, string>();
    for (const stage of foundationV7StageCatalog()) {
      nodeIdByGame.set(stage.gameId, stage.nodeId);
      if (playedOrders.has(stage.order) || byGame.has(stage.gameId)) continue;
      byGame.set(stage.gameId, {
        gameId: stage.gameId,
        kind: stage.kind,
        attempts: 0,
        scoredAttempts: 0,
        users: new Set(),
        correctSum: 0,
        totalSum: 0,
        passedCount: 0,
        scoredPass: 0,
      });
    }
    for (const row of sessionRows) {
      const stageId = foundationV7StageIdForSession(row);
      if (!stageId) continue;
      // Catalog keys use canonical reward ids (say_it:…); sessions return node ids.
      const key = canonicalFoundationV7RewardId(stageId) ?? stageId;
      const acc = byGame.get(key) ?? byGame.get(stageId);
      if (!acc) continue;
      acc.attempts += row.count;
      acc.users.add(row.userId);
    }

    const ratingByStage = new Map<string, { starSum: number; count: number }>();
    for (const row of ratings) {
      const stageId =
        foundationV7StageIdForRating(row.lessonId) ?? row.lessonId;
      const count = row._count._all;
      if (!stageId || count <= 0) continue;
      const current = ratingByStage.get(stageId) ?? { starSum: 0, count: 0 };
      current.starSum += (row._avg.stars ?? 0) * count;
      current.count += count;
      ratingByStage.set(stageId, current);
    }

    return [...byGame.values()]
      .map((acc) => {
        const avgCorrect =
          acc.scoredAttempts === 0
            ? 0
            : Math.round((acc.correctSum / acc.scoredAttempts) * 10) / 10;
        const avgTotal =
          acc.scoredAttempts === 0
            ? 0
            : Math.round((acc.totalSum / acc.scoredAttempts) * 10) / 10;
        const avgPct =
          acc.totalSum === 0
            ? 0
            : Math.round((acc.correctSum / acc.totalSum) * 1000) / 10;
        const passRate =
          acc.scoredPass === 0
            ? null
            : Math.round((acc.passedCount / acc.scoredPass) * 1000) / 10;
        const pathPosition = foundationV7PathPosition(acc.gameId);
        const ratingAcc = ratingByStage.get(acc.gameId);
        const classified = classifyContentCourse(acc.gameId);
        return {
          gameId: acc.gameId,
          nodeId:
            pathPosition?.nodeId ??
            nodeIdByGame.get(acc.gameId) ??
            acc.gameId,
          titleEn: contentItemTitle(acc.gameId),
          pathCode: pathPosition?.code ?? null,
          pathOrder: pathPosition?.order ?? null,
          nodeOrder: pathPosition?.nodeOrder ?? null,
          chapterNumber: pathPosition?.chapterNumber ?? null,
          chapterTitleEn: pathPosition?.chapterTitleEn ?? null,
          kind: acc.kind,
          course: classified,
          attempts: acc.attempts,
          scoredAttempts: acc.scoredAttempts,
          users: acc.users.size,
          avgCorrect,
          avgTotal,
          avgPct,
          passRate,
          rating: ratingAcc
            ? {
                avgStars: roundStars(ratingAcc.starSum / ratingAcc.count),
                count: ratingAcc.count,
              }
            : null,
        };
      })
      .sort((a, b) => {
        if (a.pathOrder != null && b.pathOrder != null) {
          return a.pathOrder - b.pathOrder;
        }
        if (a.pathOrder != null) return -1;
        if (b.pathOrder != null) return 1;
        return b.attempts - a.attempts;
      });
  }

  private buildFeedbackSummary(
    rows: { course: ContentCourse; stars: number }[],
  ) {
    const byStars = [1, 2, 3, 4, 5].map((stars) => ({
      stars,
      count: rows.filter((row) => row.stars === stars).length,
    }));
    const byCourse: Record<ContentCourse, number> = { ...EMPTY_COURSE_COUNTS };
    for (const row of rows) {
      byCourse[row.course] += 1;
    }
    return {
      total: rows.length,
      byStars,
      byCourse,
    };
  }

  private buildCourseContentSlice(
    course: ContentCourse,
    lessons: {
      lessonId: string;
      titleEn: string;
      course: ContentCourse;
      completions: number;
      rating: { avgStars: number; count: number } | null;
    }[],
    missions: {
      simulationId: string;
      titleEn: string;
      course: ContentCourse;
      completions: number;
    }[],
    lowRated: {
      lessonId: string;
      titleEn: string;
      course: ContentCourse;
      avgStars: number;
      count: number;
    }[],
    feedback: { course: ContentCourse }[],
    ratings: {
      lessonId: string;
      _avg: { stars: number | null };
      _count: { _all: number };
    }[],
  ) {
    const courseLessons = lessons.filter((row) => row.course === course);
    const courseRatings = ratings.filter(
      (row) => classifyContentCourse(row.lessonId) === course,
    );
    const ratingCount = courseRatings.reduce((sum, row) => sum + row._count._all, 0);
    const starSum = courseRatings.reduce(
      (sum, row) => sum + (row._avg.stars ?? 0) * row._count._all,
      0,
    );
    return {
      completions: courseLessons.reduce((sum, row) => sum + row.completions, 0),
      ratings: ratingCount,
      avgStars: ratingCount > 0 ? roundStars(starSum / ratingCount) : null,
      withFeedback: feedback.filter((row) => row.course === course).length,
      topLessons: courseLessons.slice(0, 15),
      bottomLessons: [...courseLessons]
        .sort((a, b) => a.completions - b.completions)
        .slice(0, 10),
      topMissions: missions
        .filter((row) => row.course === course)
        .slice(0, 20),
      lowRatedLessons: lowRated.filter((row) => row.course === course).slice(0, 10),
      writtenFeedback: feedback.filter((row) => row.course === course).slice(0, 80),
    };
  }

  /** Plays for hub minigames that store ratings as LessonRating.game_*. */
  private minigamePlayCounts(
    rows: { source: string; _count: { _all: number } }[],
  ): Map<string, number> {
    const raw: Record<string, number> = {};
    for (const row of rows) {
      raw[row.source] = (raw[row.source] ?? 0) + row._count._all;
    }
    const plays = new Map<string, number>();
    if (raw.say_it_start) plays.set('game_say_it', raw.say_it_start);
    if (raw.explain_it_start) plays.set('game_explain_it', raw.explain_it_start);
    if (raw.new_words_start) plays.set('game_new_words', raw.new_words_start);
    if (raw.describe_it_start) plays.set('game_describe_it', raw.describe_it_start);
    if (raw.listen_up_start) plays.set('game_listen_up', raw.listen_up_start);
    if (raw.story_bites_start) plays.set('game_story_bites', raw.story_bites_start);
    if (raw.info_task_start) plays.set('game_info_task', raw.info_task_start);
    const wordCards =
      (raw.word_cards_play ?? 0) > 0
        ? raw.word_cards_play
        : (raw.word_cards_start ?? 0);
    if (wordCards) plays.set('game_word_cards', wordCards);
    const emoji =
      (raw.emoji_speak_play ?? 0) > 0
        ? raw.emoji_speak_play
        : (raw.emoji_speak_start ?? 0);
    if (emoji) plays.set('game_emoji_speak_endless', emoji);
    return plays;
  }

  /** Collapse economy sources into dashboard session-type rows. */
  private normalizeMinigameSessionMix(
    rows: { source: string; _count: { _all: number } }[],
    userRows: { source: string; userId: string }[] = [],
  ): {
    sessionType: string;
    count: number;
    users: number;
    source: 'economy_start';
  }[] {
    const raw: Record<string, number> = {};
    for (const row of rows) {
      raw[row.source] = (raw[row.source] ?? 0) + row._count._all;
    }
    const usersBySource = this.uniqueUsersByKey(userRows, 'source');

    const play = raw.emoji_speak_play ?? 0;
    const legacyStart = raw.emoji_speak_start ?? 0;
    // Prefer play pings (free + paid). Fall back to banana starts for older data.
    const emojiSpeak = play > 0 ? play : legacyStart;
    const emojiUsers =
      play > 0
        ? (usersBySource.emoji_speak_play ?? 0)
        : (usersBySource.emoji_speak_start ?? 0);

    const merged: Record<string, { count: number; users: number }> = {};
    if (emojiSpeak > 0) {
      merged.emoji_speak = { count: emojiSpeak, users: emojiUsers };
    }
    if (raw.say_it_start) {
      merged.say_it = {
        count: raw.say_it_start,
        users: usersBySource.say_it_start ?? 0,
      };
    }
    if (raw.explain_it_start) {
      merged.explain_it = {
        count: raw.explain_it_start,
        users: usersBySource.explain_it_start ?? 0,
      };
    }
    if (raw.new_words_start) {
      merged.new_words = {
        count: raw.new_words_start,
        users: usersBySource.new_words_start ?? 0,
      };
    }
    if (raw.describe_it_start) {
      merged.describe_it = {
        count: raw.describe_it_start,
        users: usersBySource.describe_it_start ?? 0,
      };
    }
    if (raw.listen_up_start) {
      merged.listen_up = {
        count: raw.listen_up_start,
        users: usersBySource.listen_up_start ?? 0,
      };
    }
    if (raw.story_bites_start) {
      merged.story_bites = {
        count: raw.story_bites_start,
        users: usersBySource.story_bites_start ?? 0,
      };
    }
    if (raw.info_task_start) {
      merged.info_task = {
        count: raw.info_task_start,
        users: usersBySource.info_task_start ?? 0,
      };
    }
    const wordCardsPlay = raw.word_cards_play ?? 0;
    const wordCardsStart = raw.word_cards_start ?? 0;
    const wordCards = wordCardsPlay > 0 ? wordCardsPlay : wordCardsStart;
    if (wordCards > 0) {
      merged.word_cards = {
        count: wordCards,
        users:
          wordCardsPlay > 0
            ? (usersBySource.word_cards_play ?? 0)
            : (usersBySource.word_cards_start ?? 0),
      };
    }
    if (raw.daily_speak_reward) {
      merged.daily_speak = {
        count: raw.daily_speak_reward,
        users: usersBySource.daily_speak_reward ?? 0,
      };
    }

    return Object.entries(merged).map(([sessionType, row]) => ({
      sessionType,
      count: row.count,
      users: row.users,
      source: 'economy_start' as const,
    }));
  }

  private uniqueUsersByKey<K extends string>(
    rows: Array<Record<K, string>>,
    key: K,
  ): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const row of rows) {
      const value = row[key];
      counts[value] = (counts[value] ?? 0) + 1;
    }
    return counts;
  }

  private async streakDistribution(userFilter: Prisma.UserWhereInput) {
    // Include users whose current streak is 0 but who once had a long streak.
    const rows = await this.prisma.user.findMany({
      where: {
        ...userFilter,
        OR: [{ streakDays: { gt: 0 } }, { longestStreakDays: { gt: 0 } }],
      },
      select: { streakDays: true, longestStreakDays: true },
    });
    const buckets = [
      { label: '1', min: 1, max: 1, current: 0, longest: 0 },
      { label: '2-3', min: 2, max: 3, current: 0, longest: 0 },
      { label: '4-6', min: 4, max: 6, current: 0, longest: 0 },
      { label: '7-13', min: 7, max: 13, current: 0, longest: 0 },
      { label: '14-29', min: 14, max: 29, current: 0, longest: 0 },
      { label: '30+', min: 30, max: 10_000, current: 0, longest: 0 },
    ];
    for (const row of rows) {
      for (const b of buckets) {
        if (row.streakDays >= b.min && row.streakDays <= b.max) b.current += 1;
        if (row.longestStreakDays >= b.min && row.longestStreakDays <= b.max) {
          b.longest += 1;
        }
      }
    }
    return buckets.map(({ label, current, longest }) => ({
      label,
      current,
      longest,
    }));
  }

  private async buildEconomy(range: DateRange, filters: MetricsFilters) {
    await this.ensureSandboxFlags();
    const userFilter = this.userWhere(filters);
    const [txns, purchases, subGrants, paidPresaleOrders] = await Promise.all([
      this.prisma.economyTransaction.findMany({
        where: {
          currency: Currency.BANANA,
          createdAt: { gte: range.from, lte: range.to },
          user: userFilter,
        },
        select: { amount: true, source: true },
      }),
      // Money truth — ignore cohort filters; date range only.
      this.prisma.purchaseRecord.findMany({
        where: {
          ...REAL_PURCHASE,
          createdAt: { gte: range.from, lte: range.to },
        },
        select: {
          productId: true,
          platform: true,
          userId: true,
          bananasGranted: true,
          createdAt: true,
        },
      }),
      this.prisma.subscriptionGrant.findMany({
        where: {
          ...REAL_SUB_GRANT,
          createdAt: { gte: range.from, lte: range.to },
        },
        select: {
          productId: true,
          priceThb: true,
          platform: true,
          userId: true,
        },
      }),
      this.prisma.presaleOrder.findMany({
        where: PAID_PRESALE,
        select: {
          priceThb: true,
          userId: true,
          paidAt: true,
          createdAt: true,
        },
      }),
    ]);
    const beamOrders = paidPresaleOrders.filter((row) =>
      inDateRange(presalePaidAt(row), range),
    );
    const referralClaims = await this.prisma.referral.groupBy({
      by: ['source'],
      where: {
        createdAt: { gte: range.from, lte: range.to },
        invitee: userFilter,
      },
      _count: { _all: true },
    });
    const referralQualified = await this.prisma.referral.groupBy({
      by: ['status'],
      where: {
        qualifiedAt: { gte: range.from, lte: range.to },
        invitee: userFilter,
      },
      _count: { _all: true },
    });

    const bySource: Record<string, { in: number; out: number; net: number }> =
      {};
    let bananaIn = 0;
    let bananaOut = 0;
    for (const t of txns) {
      if (t.source === 'banana_free_leg') continue;
      const cur = bySource[t.source] ?? { in: 0, out: 0, net: 0 };
      if (t.amount >= 0) {
        cur.in += t.amount;
        bananaIn += t.amount;
      } else {
        cur.out += Math.abs(t.amount);
        bananaOut += Math.abs(t.amount);
      }
      cur.net += t.amount;
      bySource[t.source] = cur;
    }

    const spendMixKeys = [
      'lesson_start',
      'mission_start',
      'free_talk_start',
      'say_it_start',
      'explain_it_start',
      'emoji_speak_start',
      'new_words_start',
      'describe_it_start',
      'listen_up_start',
      'story_bites_start',
      'info_task_start',
      'word_cards_start',
    ];
    const spendMix = spendMixKeys.map((source) => ({
      source,
      bananas: bySource[source]?.out ?? 0,
    }));

    const byProduct: Record<
      string,
      { count: number; thb: number; bananas: number }
    > = {};
    const byPlatform: Record<string, number> = {};
    const purchasesPerUser = new Map<string, number>();
    for (const p of purchases) {
      const cur = byProduct[p.productId] ?? {
        count: 0,
        thb: 0,
        bananas: 0,
      };
      cur.count += 1;
      cur.thb += estimatedThbForProduct(p.productId);
      cur.bananas += p.bananasGranted;
      byProduct[p.productId] = cur;
      const plat = p.platform?.trim() || 'unknown';
      byPlatform[plat] = (byPlatform[plat] ?? 0) + 1;
      purchasesPerUser.set(
        p.userId,
        (purchasesPerUser.get(p.userId) ?? 0) + 1,
      );
    }
    for (const g of subGrants) {
      const productId = g.productId?.trim() || 'subscription';
      const cur = byProduct[productId] ?? { count: 0, thb: 0, bananas: 0 };
      cur.count += 1;
      cur.thb += estimatedThbForGrant(g);
      byProduct[productId] = cur;
      const plat = g.platform?.trim() || 'unknown';
      byPlatform[plat] = (byPlatform[plat] ?? 0) + 1;
      purchasesPerUser.set(
        g.userId,
        (purchasesPerUser.get(g.userId) ?? 0) + 1,
      );
    }
    for (const row of beamOrders) {
      const cur = byProduct.beam_presale ?? { count: 0, thb: 0, bananas: 0 };
      cur.count += 1;
      cur.thb += row.priceThb;
      byProduct.beam_presale = cur;
      byPlatform.beam = (byPlatform.beam ?? 0) + 1;
      if (row.userId) {
        purchasesPerUser.set(
          row.userId,
          (purchasesPerUser.get(row.userId) ?? 0) + 1,
        );
      }
    }

    const buyerCount = purchasesPerUser.size;
    const repeatBuyers = [...purchasesPerUser.values()].filter(
      (n) => n > 1,
    ).length;
    const estRevenue = Object.values(byProduct).reduce((s, v) => s + v.thb, 0);
    const arpu =
      buyerCount === 0 ? 0 : Math.round((estRevenue / buyerCount) * 10) / 10;

    return {
      range: { from: range.from.toISOString(), to: range.to.toISOString() },
      filters,
      bananas: {
        in: bananaIn,
        out: bananaOut,
        net: bananaIn - bananaOut,
        bySource: Object.entries(bySource)
          .map(([source, v]) => ({ source, ...v }))
          .sort((a, b) => Math.abs(b.net) - Math.abs(a.net)),
        spendMix,
      },
      iap: {
        purchases: purchases.length + subGrants.length + beamOrders.length,
        estRevenueThb: estRevenue,
        packs: purchases.length,
        subscriptions: subGrants.length,
        beam: beamOrders.length,
        arpu,
        buyerCount,
        repeatBuyers,
        repeatRate:
          buyerCount === 0
            ? 0
            : Math.round((repeatBuyers / buyerCount) * 1000) / 10,
        byProduct: Object.entries(byProduct).map(([productId, v]) => ({
          productId,
          ...v,
        })),
        byPlatform: Object.entries(byPlatform).map(([platform, count]) => ({
          platform,
          count,
        })),
      },
      referrals: {
        claims: referralClaims.reduce((s, r) => s + r._count._all, 0),
        claimsBySource: referralClaims.map((r) => ({
          source: r.source,
          count: r._count._all,
        })),
        rewarded:
          referralQualified.find((r) => r.status === 'rewarded')?._count._all ?? 0,
        capped:
          referralQualified.find((r) => r.status === 'capped')?._count._all ?? 0,
      },
    };
  }

  private async buildGemShop(range: DateRange, filters: MetricsFilters) {
    const userFilter = this.userWhere(filters);
    const days = eachUtcDateKey(range.from, range.to);

    const [txns, shieldAgg, revivalAgg, senseiOwners, senseiActive] =
      await Promise.all([
        this.prisma.economyTransaction.findMany({
          where: {
            createdAt: { gte: range.from, lte: range.to },
            currency: Currency.BANANA_SEED,
            amount: { lt: 0 },
            user: userFilter,
            OR: [
              { source: 'gem_shop' },
              { source: 'avatar_unlock' },
            ],
          },
          select: {
            amount: true,
            source: true,
            referenceId: true,
            userId: true,
            createdAt: true,
          },
        }),
        this.prisma.user.aggregate({
          where: { ...userFilter, streakShieldCount: { gt: 0 } },
          _count: { _all: true },
          _sum: { streakShieldCount: true },
        }),
        this.prisma.user.aggregate({
          where: { ...userFilter, streakRevivalCount: { gt: 0 } },
          _count: { _all: true },
          _sum: { streakRevivalCount: true },
        }),
        this.prisma.user.count({
          where: {
            ...userFilter,
            unlockedAppIconIds: { has: 'app_icon_sensei_b' },
          },
        }),
        this.prisma.user.count({
          where: {
            ...userFilter,
            activeAppIconId: 'app_icon_sensei_b',
          },
        }),
      ]);

    type SkuRow = {
      sku: string;
      kind: string;
      purchases: number;
      gemsSpent: number;
      buyers: Set<string>;
    };
    const bySku = new Map<string, SkuRow>();
    const byKind = new Map<
      string,
      { kind: string; purchases: number; gemsSpent: number; buyers: Set<string> }
    >();
    const dailyMap = new Map<
      string,
      { day: string; purchases: number; gemsSpent: number; buyers: Set<string> }
    >();
    for (const d of days) {
      dailyMap.set(d, { day: d, purchases: 0, gemsSpent: 0, buyers: new Set() });
    }

    const allBuyers = new Set<string>();
    let purchases = 0;
    let gemsSpent = 0;

    for (const t of txns) {
      const spent = Math.abs(t.amount);
      const sku = this.gemShopSkuFromTxn(t.source, t.referenceId);
      const kind = this.gemShopKindFromSku(sku);
      purchases += 1;
      gemsSpent += spent;
      allBuyers.add(t.userId);

      const skuRow = bySku.get(sku) ?? {
        sku,
        kind,
        purchases: 0,
        gemsSpent: 0,
        buyers: new Set<string>(),
      };
      skuRow.purchases += 1;
      skuRow.gemsSpent += spent;
      skuRow.buyers.add(t.userId);
      bySku.set(sku, skuRow);

      const kindRow = byKind.get(kind) ?? {
        kind,
        purchases: 0,
        gemsSpent: 0,
        buyers: new Set<string>(),
      };
      kindRow.purchases += 1;
      kindRow.gemsSpent += spent;
      kindRow.buyers.add(t.userId);
      byKind.set(kind, kindRow);

      const day = dateKey(t.createdAt);
      const daily = dailyMap.get(day);
      if (daily) {
        daily.purchases += 1;
        daily.gemsSpent += spent;
        daily.buyers.add(t.userId);
      }
    }

    const buyerCount = allBuyers.size;
    return {
      range: { from: range.from.toISOString(), to: range.to.toISOString() },
      summary: {
        purchases,
        gemsSpent,
        uniqueBuyers: buyerCount,
        avgGemsPerBuyer:
          buyerCount > 0 ? Math.round((gemsSpent / buyerCount) * 10) / 10 : 0,
        avgGemsPerPurchase:
          purchases > 0 ? Math.round((gemsSpent / purchases) * 10) / 10 : 0,
      },
      bySku: [...bySku.values()]
        .map((r) => ({
          sku: r.sku,
          kind: r.kind,
          purchases: r.purchases,
          gemsSpent: r.gemsSpent,
          buyers: r.buyers.size,
        }))
        .sort((a, b) => b.gemsSpent - a.gemsSpent || b.purchases - a.purchases),
      byKind: [...byKind.values()]
        .map((r) => ({
          kind: r.kind,
          purchases: r.purchases,
          gemsSpent: r.gemsSpent,
          buyers: r.buyers.size,
        }))
        .sort((a, b) => b.gemsSpent - a.gemsSpent),
      daily: days.map((d) => {
        const row = dailyMap.get(d)!;
        return {
          day: row.day,
          purchases: row.purchases,
          gemsSpent: row.gemsSpent,
          buyers: row.buyers.size,
        };
      }),
      inventory: {
        shieldHolders: shieldAgg._count._all,
        shieldsOwned: shieldAgg._sum.streakShieldCount ?? 0,
        revivalHolders: revivalAgg._count._all,
        revivalsOwned: revivalAgg._sum.streakRevivalCount ?? 0,
        senseiIconOwners: senseiOwners,
        senseiIconActive: senseiActive,
      },
      notes: [
        'Purchases = gem spends: avatar_unlock + gem_shop ledger rows in range.',
        'Streak / app-icon spends are logged from the Gem Shop purchase endpoint.',
        'Inventory snapshot is current balances (not limited to the date range).',
      ],
    };
  }

  private gemShopSkuFromTxn(
    source: string,
    referenceId: string | null | undefined,
  ): string {
    const ref = (referenceId ?? '').trim();
    if (source === 'avatar_unlock') {
      if (ref.startsWith('avatar:')) return ref.slice('avatar:'.length) || 'avatar';
      return ref || 'avatar';
    }
    if (source === 'gem_shop') return ref || 'unknown';
    return ref || source;
  }

  private gemShopKindFromSku(sku: string): string {
    if (sku === 'streak_shield') return 'streak_shield';
    if (sku === 'streak_revival') return 'streak_revival';
    if (sku.startsWith('app_icon_')) return 'app_icon';
    if (isKnownAvatarId(sku)) return 'avatar';
    return 'other';
  }

  private async buildPlacement(range: DateRange, filters: MetricsFilters) {
    const userFilter = this.userWhere(filters);
    const inRange: Prisma.UserWhereInput = {
      OR: [
        {
          lastPlacementTestAt: { gte: range.from, lte: range.to },
        },
        {
          lastPlacementTestAt: null,
          placementResult: { not: Prisma.JsonNull },
          createdAt: { gte: range.from, lte: range.to },
        },
      ],
    };
    const rows = await this.prisma.user.findMany({
      where: { AND: [userFilter, inRange] },
      select: {
        id: true,
        displayName: true,
        email: true,
        lastPlacementTestAt: true,
        createdAt: true,
        placementEntryNodeId: true,
        placementEntryPathId: true,
        placementResult: true,
        acquisitionSource: true,
        acquisitionDetail: true,
        appPlatform: true,
      },
      take: 5000,
    });
    const fcmRows =
      rows.length === 0
        ? []
        : await this.prisma.userFcmToken.findMany({
            where: { userId: { in: rows.map((row) => row.id) } },
            select: { userId: true, platform: true, createdAt: true },
            orderBy: { createdAt: 'desc' },
          });
    const latestFcm = latestFcmPlatformByUser(fcmRows);
    const summary = summarizePlacementRows(
      rows.map((row) => ({
        ...row,
        platform: acquisitionPlatform(row.appPlatform, latestFcm.get(row.id)),
      })),
    );
    return {
      range: { from: range.from.toISOString(), to: range.to.toISOString() },
      filters,
      ...summary,
    };
  }

  private async buildUsers(filters: MetricsFilters) {
    const users = await this.prisma.user.findMany({
      where: this.userWhere(filters),
      orderBy: [{ xpBalance: 'desc' }, { createdAt: 'asc' }],
      take: 100,
      select: {
        id: true,
        displayName: true,
        email: true,
        anonymousId: true,
        xpBalance: true,
        bananaBalance: true,
        bananaSeedBalance: true,
        longestStreakDays: true,
        streakDays: true,
        lastAppOpenDate: true,
        acquisitionSource: true,
        spokenCount: true,
        avatarId: true,
        surveyGender: true,
        surveyAgeRange: true,
        selfReportedEnglishLevel: true,
        placementResult: true,
        freeTalkMemories: true,
        subscriptionTier: true,
        subscriptionExpiresAt: true,
      },
    });

    const ids = users.map((u) => u.id);
    const emptyStats = {
      durationSeconds: 0,
      perfectScoreSessions: 0,
      sessionCount: 0,
    };
    const statsByUser = new Map<string, typeof emptyStats>();
    for (const id of ids) {
      statsByUser.set(id, { ...emptyStats });
    }

    if (ids.length) {
      const [sums, perfects] = await Promise.all([
        this.prisma.userSession.groupBy({
          by: ['userId'],
          where: { userId: { in: ids }, completedAt: { not: null } },
          _sum: { durationSeconds: true },
          _count: { _all: true },
        }),
        this.prisma.userSession.groupBy({
          by: ['userId'],
          where: {
            userId: { in: ids },
            completedAt: { not: null },
            sessionType: 'simulation',
            overallScore: { gte: 100 },
          },
          _count: { _all: true },
        }),
      ]);

      for (const row of sums) {
        const stats = statsByUser.get(row.userId);
        if (!stats) continue;
        stats.durationSeconds = row._sum.durationSeconds ?? 0;
        stats.sessionCount = row._count._all;
      }
      for (const row of perfects) {
        const stats = statsByUser.get(row.userId);
        if (!stats) continue;
        stats.perfectScoreSessions = row._count._all;
      }
    }

    return {
      note: 'Ranked by lifetime XP. Date range is ignored. Filters still apply.',
      users: users.map((u, i) => {
        const stats = statsByUser.get(u.id) ?? emptyStats;
        const durationSeconds = stats.durationSeconds;
        return {
          rank: i + 1,
          userId: u.id,
          displayName: u.displayName,
          email: u.email,
          anonymousId: u.anonymousId,
          xp: u.xpBalance,
          bananas: u.bananaBalance,
          gems: u.bananaSeedBalance,
          perfectStars: stats.perfectScoreSessions,
          hours: Math.round((durationSeconds / 3600) * 10) / 10,
          sessions: stats.sessionCount,
          spoken: u.spokenCount,
          longestStreakDays: Math.max(u.longestStreakDays, u.streakDays),
          lastAppOpenDate: u.lastAppOpenDate?.toISOString() ?? null,
          acquisitionSource: u.acquisitionSource,
          avatarId: u.avatarId,
          gender: u.surveyGender,
          ageRange: u.surveyAgeRange,
          englishLevel: u.selfReportedEnglishLevel,
          placementResult: publicResultFromJson(u.placementResult),
          memories: u.freeTalkMemories,
          subscriptionTier: u.subscriptionTier,
          subscriptionExpiresAt: u.subscriptionExpiresAt?.toISOString() ?? null,
          subscriptionStatus:
            u.subscriptionTier === 'PRO' || u.subscriptionTier === 'PRO_MAX'
              ? u.subscriptionExpiresAt && u.subscriptionExpiresAt > new Date()
                ? 'active'
                : 'expired'
              : 'free',
        };
      }),
    };
  }
}
