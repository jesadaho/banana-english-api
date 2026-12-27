import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma, SubscriptionTier, User } from '@prisma/client';
import { EconomyService } from '../economy/economy.service';
import { FirebaseAdminService } from '../firebase/firebase-admin.service';
import { TelegramNotifier } from '../notifications/telegram.notifier';
import { placementRetestStatus } from '../placement/placement.access';
import { resolvePlacementStart } from '../placement/placement-catalog';
import { resultLabelFor } from '../placement/placement.routing';
import {
  PLACEMENT_MAPPING_VERSION,
  PLACEMENT_MODEL_VERSION,
  PLACEMENT_PROMPT_VERSION,
  PLACEMENT_QUESTION_VERSION,
  PLACEMENT_RUBRIC_VERSION,
  PLACEMENT_ROUTING_VERSION,
  type PlacementPublicResult,
} from '../placement/placement.types';
import { PrismaService } from '../prisma/prisma.service';
import { BeamClient } from './beam.client';
import { buyerMix } from './buyer-mix';
import { grantOs, playDaysBeforePurchase } from './grant-admin-row';
import { placementBandFromResult } from '../placement/placement-band';
import {
  addYears,
  beamSignatureMatches,
  effectiveSubscriptionTier,
  FOUNDER_PRESALE_CLOSES_AT,
  FOUNDER_PRESALE_HELD_SEATS,
  FOUNDER_PRESALE_OPENS_AT,
  FOUNDER_PRESALE_PRICE_THB,
  FOUNDER_PRESALE_SEATS,
  FOUNDER_PRESALE_YEARS,
  presaleChargeAmountOk,
  presaleIsClosed,
  presaleSeatsRemaining,
  PRESALE_QR_TTL_MS,
  SubscriptionTierName,
} from './subscription.constants';
import {
  EARLY_BIRD_PRODUCT_ID,
  earlyBirdReserveSource,
  mergeStorePeriod,
  subscriptionProduct,
} from './subscription-products';
import { bangkokDayKey } from '../admin/admin-early-bird.report';
import { parseDateRange } from '../admin/admin-metrics.util';

const PAID = 'paid';
const PENDING = 'pending_payment';
const EXPIRED = 'expired';

const ADMIN_PLACEMENT_BANDS = [
  'Seed',
  'Seed+',
  'Seed++',
  'A1',
  'A1+',
  'A2',
  'B1',
] as const satisfies readonly PlacementPublicResult[];

function isAdminPlacementBand(value: string): value is PlacementPublicResult {
  return (ADMIN_PLACEMENT_BANDS as readonly string[]).includes(value);
}

function adminBaseLevel(
  publicResult: PlacementPublicResult,
): 'A1' | 'A2' | 'B1' | null {
  if (publicResult === 'A1' || publicResult === 'A1+') return 'A1';
  if (publicResult === 'A2' || publicResult === 'A2+') return 'A2';
  if (publicResult === 'B1') return 'B1';
  return null;
}

function publicPlacementBand(value: unknown): string | null {
  return placementBandFromResult(value);
}

type SubsDailyBucket = {
  day: string;
  paidGrants: number;
  paidRevenueThb: number;
  earlyBirdGrants: number;
  adminGrants: number;
  presalePaid: number;
  presaleRevenueThb: number;
  totalRevenueThb: number;
};

@Injectable()
export class SubscriptionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly firebase: FirebaseAdminService,
    private readonly beam: BeamClient,
    private readonly telegram: TelegramNotifier,
    private readonly economy: EconomyService,
  ) {}

  async grant(params: {
    userId: string;
    tier: 'PRO' | 'PRO_MAX';
    expiresAt: Date;
    source: string;
    note?: string;
    priceThb?: number;
  }): Promise<User> {
    if (params.expiresAt.getTime() <= Date.now()) {
      throw new BadRequestException('Expiry must be in the future');
    }
    const tier = params.tier as SubscriptionTier;
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: params.userId } });
      if (!user) throw new NotFoundException('User not found');
      await tx.subscriptionGrant.create({
        data: {
          userId: user.id,
          tier,
          startsAt: new Date(),
          expiresAt: params.expiresAt,
          source: params.source,
          note: params.note?.trim() || null,
          priceThb: params.priceThb ?? null,
        },
      });
      return tx.user.update({
        where: { id: user.id },
        data: {
          subscriptionTier: tier,
          subscriptionExpiresAt: params.expiresAt,
        },
      });
    });
  }

  /**
   * Apply one store subscription period (purchase or renewal) from RevenueCat.
   * Idempotent per store transaction; never shortens or downgrades an active plan.
   */
  async applyStorePeriod(params: {
    userId: string;
    productId: string;
    storeTransactionId: string;
    expiresAt: Date;
    purchasedAt?: Date | null;
    platform?: string | null;
    isSandbox?: boolean | null;
  }): Promise<{ applied: boolean; user: User | null }> {
    const product = subscriptionProduct(params.productId);
    const txId = params.storeTransactionId.trim();
    if (!product || !txId) return { applied: false, user: null };
    if (params.expiresAt.getTime() <= Date.now()) return { applied: false, user: null };

    const result = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: params.userId } });
      if (!user) return { applied: false, user: null };
      const existing = await tx.subscriptionGrant.findUnique({
        where: { storeTransactionId: txId },
      });
      if (existing) {
        if (existing.userId !== user.id) return { applied: false, user };
        // Same receipt again (restore, webhook retry). The fill already
        // happened with the original purchase, so do not grant again.
        if (existing.expiresAt >= params.expiresAt) {
          return { applied: false, user };
        }
        await tx.subscriptionGrant.update({
          where: { id: existing.id },
          data: { expiresAt: params.expiresAt },
        });
      } else {
        await tx.subscriptionGrant.create({
          data: {
            userId: user.id,
            tier: product.tier as SubscriptionTier,
            startsAt: params.purchasedAt ?? new Date(),
            expiresAt: params.expiresAt,
            source: 'revenuecat',
            priceThb: product.priceThb,
            productId: product.productId,
            storeTransactionId: txId,
            platform: params.platform?.trim() || null,
            isSandbox: params.isSandbox ?? null,
            note: params.isSandbox ? 'sandbox' : null,
          },
        });
      }
      const merged = mergeStorePeriod({
        currentTier: effectiveSubscriptionTier(user),
        currentExpiresAt: user.subscriptionExpiresAt,
        newTier: product.tier,
        newExpiresAt: params.expiresAt,
      });
      const current = !merged.changed
        ? user
        : await tx.user.update({
            where: { id: user.id },
            data: {
              subscriptionTier: merged.tier as SubscriptionTier,
              subscriptionExpiresAt: merged.expiresAt,
            },
          });
      return {
        applied: true,
        user: await this.maybeFillProBananas(tx, product.tier, current, txId),
      };
    });
    return result;
  }

  /** Top the free pool up to 25 once per Pro store transaction. */
  private async maybeFillProBananas(
    tx: Prisma.TransactionClient,
    tier: 'PRO' | 'PRO_MAX',
    user: User,
    storeTransactionId: string,
  ): Promise<User> {
    if (tier !== 'PRO' || effectiveSubscriptionTier(user) !== 'PRO') return user;
    return this.economy.fillProBananas(user.id, storeTransactionId, tx);
  }

  /**
   * Store refund / early expiry: pull the plan back to [expiresAt] only when
   * the current expiry came from this store transaction.
   */
  async expireStorePeriod(params: {
    userId: string;
    storeTransactionId: string;
    expiresAt: Date;
  }): Promise<void> {
    const grant = await this.prisma.subscriptionGrant.findUnique({
      where: { storeTransactionId: params.storeTransactionId.trim() },
    });
    if (!grant || grant.userId !== params.userId) return;
    if (params.expiresAt >= grant.expiresAt) return;
    await this.prisma.subscriptionGrant.update({
      where: { id: grant.id },
      data: { expiresAt: params.expiresAt },
    });
    const user = await this.prisma.user.findUnique({ where: { id: params.userId } });
    if (!user?.subscriptionExpiresAt) return;
    if (user.subscriptionExpiresAt.getTime() !== grant.expiresAt.getTime()) return;
    await this.prisma.user.update({
      where: { id: user.id },
      data: { subscriptionExpiresAt: params.expiresAt },
    });
  }

  /** Idempotent: the first reservation time and source are kept. */
  async reserveEarlyBird(user: User, sourceRaw?: string): Promise<User> {
    if (user.earlyBirdReservedAt) return user;
    const source = earlyBirdReserveSource(sourceRaw);
    await this.prisma.user.updateMany({
      where: { id: user.id, earlyBirdReservedAt: null },
      data: { earlyBirdReservedAt: new Date(), earlyBirdReserveSource: source },
    });
    return this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  }

  async revoke(userId: string): Promise<User> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    return this.prisma.user.update({
      where: { id: userId },
      data: { subscriptionTier: SubscriptionTier.FREE, subscriptionExpiresAt: null },
    });
  }

  async adminReport(fromRaw?: string, toRaw?: string) {
    await this.backfillPresaleEmails();
    let range: { from: Date; to: Date };
    try {
      range = parseDateRange(fromRaw, toRaw, 30);
    } catch (error) {
      throw new BadRequestException(
        error instanceof Error ? error.message : 'Invalid date range',
      );
    }
    const now = new Date();
    const soon = new Date(now.getTime() + 7 * 86_400_000);
    const activeWhere = {
      subscriptionTier: { not: SubscriptionTier.FREE },
      subscriptionExpiresAt: { gt: now },
    };
    const [earlyBirdReserved, earlyBirdGrants] = await Promise.all([
      this.prisma.user.count({ where: { earlyBirdReservedAt: { not: null } } }),
      this.prisma.subscriptionGrant.findMany({
        where: { productId: EARLY_BIRD_PRODUCT_ID, isSandbox: { not: true } },
        select: { userId: true, priceThb: true },
      }),
    ]);
    const [pro, proMax, expiringSoon, paidOrders, grants, orders, rangeGrants, rangePresale, paidBuyerGrants] =
      await Promise.all([
        this.prisma.user.count({
          where: { ...activeWhere, subscriptionTier: SubscriptionTier.PRO },
        }),
        this.prisma.user.count({
          where: { ...activeWhere, subscriptionTier: SubscriptionTier.PRO_MAX },
        }),
        this.prisma.user.count({
          where: {
            ...activeWhere,
            subscriptionExpiresAt: { gt: now, lte: soon },
          },
        }),
        this.prisma.presaleOrder.findMany({
          where: { status: PAID },
          select: { priceThb: true },
        }),
        this.prisma.subscriptionGrant.findMany({
          orderBy: { createdAt: 'desc' },
          take: 50,
          include: {
            user: {
              select: {
                id: true,
                displayName: true,
                email: true,
                placementResult: true,
                surveyGender: true,
                surveyAgeRange: true,
                appPlatform: true,
              },
            },
          },
        }),
        this.prisma.presaleOrder.findMany({
          orderBy: { createdAt: 'desc' },
          take: 80,
          include: {
            user: {
              select: {
                id: true,
                displayName: true,
                email: true,
                placementResult: true,
                surveyGender: true,
                surveyAgeRange: true,
              },
            },
          },
        }),
        this.prisma.subscriptionGrant.findMany({
          where: { createdAt: { gte: range.from, lte: range.to } },
          select: {
            createdAt: true,
            source: true,
            priceThb: true,
            isSandbox: true,
            productId: true,
          },
        }),
        this.prisma.presaleOrder.findMany({
          where: {
            status: PAID,
            paidAt: { gte: range.from, lte: range.to },
          },
          select: { paidAt: true, priceThb: true },
        }),
        this.prisma.subscriptionGrant.findMany({
          where: {
            isSandbox: { not: true },
            source: { in: ['revenuecat', 'founder_presale'] },
          },
          select: {
            userId: true,
            platform: true,
            user: {
              select: {
                appPlatform: true,
                surveyAgeRange: true,
                acquisitionSource: true,
              },
            },
          },
        }),
      ]);
    const presaleRevenueThb = paidOrders.reduce((sum, row) => sum + row.priceThb, 0);
    const grantUserIds = [...new Set(grants.map((row) => row.userId))];
    const activeDays = grantUserIds.length
      ? await this.prisma.userActiveDay.findMany({
          where: { userId: { in: grantUserIds } },
          select: { userId: true, day: true },
        })
      : [];
    const activeDaysByUser = new Map<string, Date[]>();
    for (const row of activeDays) {
      const list = activeDaysByUser.get(row.userId) ?? [];
      list.push(row.day);
      activeDaysByUser.set(row.userId, list);
    }
    return {
      range: { from: range.from.toISOString(), to: range.to.toISOString() },
      kpis: {
        pro,
        proMax,
        expiringSoon,
        presalePaid: paidOrders.length,
        presaleRevenueThb,
        seatsRemaining: presaleSeatsRemaining(paidOrders.length),
        seatCap: FOUNDER_PRESALE_SEATS,
        seatsHeld: FOUNDER_PRESALE_HELD_SEATS,
        earlyBirdReserved,
        earlyBirdBuyers: new Set(earlyBirdGrants.map((row) => row.userId)).size,
        earlyBirdRevenueThb: earlyBirdGrants.reduce((sum, row) => sum + (row.priceThb ?? 0), 0),
      },
      daily: this.buildSubscriptionDaily(rangeGrants, rangePresale, range.from, range.to),
      buyerMix: buyerMix(
        paidBuyerGrants.map((row) => ({
          userId: row.userId,
          platform: row.platform,
          appPlatform: row.user.appPlatform,
          ageRange: row.user.surveyAgeRange,
          source: row.user.acquisitionSource,
        })),
      ),
      grants: grants.map((row) => ({
        id: row.id,
        userId: row.userId,
        displayName: row.user.displayName,
        email: row.user.email,
        placementResult: publicPlacementBand(row.user.placementResult),
        gender: row.user.surveyGender,
        ageRange: row.user.surveyAgeRange,
        tier: row.tier,
        startsAt: row.startsAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        source: row.source,
        note: row.note,
        priceThb: row.priceThb,
        productId: row.productId,
        platform: row.platform,
        os: grantOs(row.platform, row.user.appPlatform),
        playDaysBefore: playDaysBeforePurchase(
          activeDaysByUser.get(row.userId) ?? [],
          row.createdAt,
        ),
        createdAt: row.createdAt.toISOString(),
      })),
      orders: orders.map((row) => ({
        id: row.id,
        userId: row.userId,
        firebaseUid: row.firebaseUid,
        displayName: row.user?.displayName ?? null,
        email: row.email ?? row.user?.email ?? null,
        placementResult: publicPlacementBand(row.user?.placementResult),
        gender: row.user?.surveyGender ?? null,
        ageRange: row.user?.surveyAgeRange ?? null,
        tier: row.tier,
        priceThb: row.priceThb,
        status: row.status,
        beamChargeId: row.beamChargeId,
        createdAt: row.createdAt.toISOString(),
        paidAt: row.paidAt?.toISOString() ?? null,
      })),
    };
  }

  private buildSubscriptionDaily(
    grants: Array<{
      createdAt: Date;
      source: string;
      priceThb: number | null;
      isSandbox: boolean | null;
      productId: string | null;
    }>,
    presale: Array<{ paidAt: Date | null; priceThb: number }>,
    from: Date,
    to: Date,
  ): SubsDailyBucket[] {
    const days = new Map<string, SubsDailyBucket>();
    for (let t = from.getTime(); t <= to.getTime(); t += 86_400_000) {
      const day = bangkokDayKey(new Date(t));
      if (days.has(day)) continue;
      days.set(day, {
        day,
        paidGrants: 0,
        paidRevenueThb: 0,
        earlyBirdGrants: 0,
        adminGrants: 0,
        presalePaid: 0,
        presaleRevenueThb: 0,
        totalRevenueThb: 0,
      });
    }
    for (const row of grants) {
      const slot = days.get(bangkokDayKey(row.createdAt));
      if (!slot) continue;
      if (row.source === 'admin') {
        slot.adminGrants += 1;
        continue;
      }
      if (row.isSandbox === true) continue;
      if (row.source === 'revenuecat' || row.source === 'founder_presale') {
        slot.paidGrants += 1;
        slot.paidRevenueThb += row.priceThb ?? 0;
        if (row.productId === EARLY_BIRD_PRODUCT_ID) slot.earlyBirdGrants += 1;
      }
    }
    for (const row of presale) {
      if (!row.paidAt) continue;
      const slot = days.get(bangkokDayKey(row.paidAt));
      if (!slot) continue;
      slot.presalePaid += 1;
      slot.presaleRevenueThb += row.priceThb;
    }
    for (const slot of days.values()) {
      slot.totalRevenueThb = slot.paidRevenueThb + slot.presaleRevenueThb;
    }
    return [...days.values()];
  }

  async searchForAdmin(queryRaw?: string) {
    const query = queryRaw?.trim() ?? '';
    if (query.length < 2) {
      throw new BadRequestException('Search needs at least 2 characters');
    }
    const users = await this.prisma.user.findMany({
      where: {
        OR: [
          { id: query },
          { firebaseUid: query },
          { anonymousId: query },
          { email: { equals: query, mode: 'insensitive' } },
          { displayName: { contains: query, mode: 'insensitive' } },
          { email: { contains: query, mode: 'insensitive' } },
        ],
      },
      take: 20,
      orderBy: { updatedAt: 'desc' },
      select: {
        id: true,
        displayName: true,
        email: true,
        firebaseUid: true,
        bananaBalance: true,
        subscriptionTier: true,
        subscriptionExpiresAt: true,
        placementResult: true,
        surveyGender: true,
        surveyAgeRange: true,
        communityAdmin: true,
      },
    });
    return { users: users.map((user) => this.adminUserSummary(user)) };
  }

  async userInfo(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        displayName: true,
        email: true,
        firebaseUid: true,
        anonymousId: true,
        bananaBalance: true,
        freeBananaBalance: true,
        xpBalance: true,
        subscriptionTier: true,
        subscriptionExpiresAt: true,
        createdAt: true,
        lastAppOpenDate: true,
        timezone: true,
        lastPlacementTestAt: true,
        placementResult: true,
        placementEntryPathId: true,
        placementEntryNodeId: true,
        surveyGender: true,
        surveyAgeRange: true,
        communityAdmin: true,
      },
    });
    if (!user) throw new NotFoundException('User not found');
    const grants = await this.prisma.subscriptionGrant.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return {
      user: {
        ...this.adminUserSummary(user),
        anonymousId: user.anonymousId,
        freeBananaBalance: user.freeBananaBalance,
        xpBalance: user.xpBalance,
        createdAt: user.createdAt.toISOString(),
        lastAppOpenDate: user.lastAppOpenDate?.toISOString() ?? null,
        ...this.adminPlacementSummary(user),
      },
      grants: grants.map((row) => ({
        id: row.id,
        tier: row.tier,
        startsAt: row.startsAt.toISOString(),
        expiresAt: row.expiresAt.toISOString(),
        source: row.source,
        note: row.note,
        priceThb: row.priceThb,
        createdAt: row.createdAt.toISOString(),
      })),
    };
  }

  /** Sets the public Level Test band and the matching course entry node. */
  async setPlacementForAdmin(userId: string, publicResultRaw?: string) {
    const publicResult = publicResultRaw?.trim() ?? '';
    if (!isAdminPlacementBand(publicResult)) {
      throw new BadRequestException(
        `publicResult must be one of ${ADMIN_PLACEMENT_BANDS.join(', ')}`,
      );
    }
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    const route = resolvePlacementStart(publicResult);
    const contentRef = route.contentRef
      ? Object.fromEntries(
          Object.entries(route.contentRef).filter(
            (entry): entry is [string, string] => Boolean(entry[1]),
          ),
        )
      : null;
    const placementResult = {
      demonstratedBand:
        publicResult === 'B1'
          ? 'b1'
          : publicResult === 'A2' || publicResult === 'A2+'
            ? 'a2'
            : publicResult === 'A1' || publicResult === 'A1+'
              ? 'a1'
              : publicResult === 'Seed++'
                ? 'foundation_entry'
                : null,
      publicResult,
      baseLevel: adminBaseLevel(publicResult),
      resultStatus: 'completed',
      resultLabel: resultLabelFor(publicResult),
      recommendedStartKey: route.recommendedStartKey,
      recommendationType: route.recommendationType,
      intendedNextLevel: route.intendedNextLevel,
      recommendedPathId: route.pathId,
      recommendedChapterId: route.chapterId,
      recommendedNodeId: route.nodeId,
      recommendedTitleEn: route.titleEn,
      recommendedTitleTh: route.titleTh,
      recommendedAppRoute: route.appRoute,
      recommendedContentRef: contentRef,
      usedFallback: route.usedFallback,
      fallbackPathId: route.fallbackPathId,
      fallbackChapterId: route.fallbackChapterId,
      fallbackNodeId: route.fallbackNodeId,
      fallbackNoticeTh: route.fallbackNoticeTh,
      stopReason: 'band_not_confirmed',
      entrySource: 'profile_settings',
      completedQuestionIds: [],
      questionResults: [],
      taskEvidence: [],
      taskGaps: [],
      progressScores: [],
      questionVersion: PLACEMENT_QUESTION_VERSION,
      rubricVersion: PLACEMENT_RUBRIC_VERSION,
      routingVersion: PLACEMENT_ROUTING_VERSION,
      mappingVersion: PLACEMENT_MAPPING_VERSION,
      modelVersion: PLACEMENT_MODEL_VERSION,
      promptVersion: PLACEMENT_PROMPT_VERSION,
      resolvedCatalogVersion: route.resolvedCatalogVersion,
    };
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        lastPlacementTestAt: new Date(),
        placementResult: placementResult as Prisma.InputJsonValue,
        placementEntryPathId: route.pathId,
        placementEntryNodeId: route.nodeId,
      } as Prisma.UserUpdateInput,
    });
    return {
      user: {
        ...this.adminUserSummary(updated),
        ...this.adminPlacementSummary(updated),
      },
    };
  }

  /** Clears the Level Test cooldown and previous result so the learner can sit it again. */
  async resetPlacementForAdmin(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        lastPlacementTestAt: null,
        placementResult: Prisma.DbNull,
        placementEntryPathId: null,
        placementEntryNodeId: null,
      } as Prisma.UserUpdateInput,
    });
    return {
      user: {
        ...this.adminUserSummary(updated),
        ...this.adminPlacementSummary(updated),
      },
    };
  }

  private adminPlacementSummary(user: {
    timezone: string;
    lastPlacementTestAt?: Date | null;
    placementResult?: unknown;
    placementEntryPathId?: string | null;
    placementEntryNodeId?: string | null;
  }) {
    const retest = placementRetestStatus(user);
    return {
      placementResult: publicPlacementBand(user.placementResult),
      placementEntryPathId: user.placementEntryPathId ?? null,
      placementEntryNodeId: user.placementEntryNodeId ?? null,
      lastPlacementTestAt: user.lastPlacementTestAt?.toISOString() ?? null,
      placementRetestAvailable: retest.available,
      placementRetestDaysRemaining: retest.daysRemaining,
      placementRetestNextDateKey: retest.nextAvailableDateKey,
    };
  }

  private adminUserSummary(user: {
    id: string;
    displayName: string | null;
    email: string | null;
    firebaseUid: string | null;
    bananaBalance: number;
    subscriptionTier: string;
    subscriptionExpiresAt: Date | null;
    placementResult?: unknown;
    surveyGender?: string | null;
    surveyAgeRange?: string | null;
    communityAdmin?: boolean;
  }) {
    const now = new Date();
    const paid = user.subscriptionTier === 'PRO' || user.subscriptionTier === 'PRO_MAX';
    const active = paid && !!user.subscriptionExpiresAt && user.subscriptionExpiresAt > now;
    return {
      id: user.id,
      displayName: user.displayName,
      email: user.email,
      firebaseUid: user.firebaseUid,
      bananaBalance: user.bananaBalance,
      subscriptionTier: user.subscriptionTier,
      subscriptionExpiresAt: user.subscriptionExpiresAt?.toISOString() ?? null,
      subscriptionStatus: active ? 'active' : paid ? 'expired' : 'free',
      placementResult: publicPlacementBand(user.placementResult),
      gender: user.surveyGender ?? null,
      ageRange: user.surveyAgeRange ?? null,
      communityAdmin: user.communityAdmin === true,
    };
  }

  async publicStatus() {
    void this.backfillPresaleEmails().catch(() => undefined);
    const sold = await this.prisma.presaleOrder.count({ where: { status: PAID } });
    return {
      sold,
      cap: FOUNDER_PRESALE_SEATS,
      remaining: presaleSeatsRemaining(sold),
      held: FOUNDER_PRESALE_HELD_SEATS,
      priceThb: FOUNDER_PRESALE_PRICE_THB,
      opensAt: FOUNDER_PRESALE_OPENS_AT.toISOString(),
      closesAt: FOUNDER_PRESALE_CLOSES_AT.toISOString(),
    };
  }

  async createPresaleOrder(idToken: string) {
    const { uid, email } = await this.identityFromToken(idToken);
    const user = await this.prisma.user.findUnique({ where: { firebaseUid: uid } });
    if (Date.now() < FOUNDER_PRESALE_OPENS_AT.getTime()) {
      throw new BadRequestException({ code: 'SALE_NOT_OPEN', message: 'ยังไม่เปิดรับ' });
    }
    if (user && effectiveSubscriptionTier(user) === 'PRO_MAX') {
      return {
        alreadyActive: true,
        pendingClaim: false,
        orderId: null,
        status: PAID,
        qrImageBase64: null,
        priceThb: FOUNDER_PRESALE_PRICE_THB,
        expiresAt: user.subscriptionExpiresAt?.toISOString() ?? null,
      };
    }
    const paidBucket = await this.prisma.presaleOrder.findFirst({
      where: { firebaseUid: uid, status: PAID },
      orderBy: { paidAt: 'desc' },
    });
    if (paidBucket) {
      if (email && !paidBucket.email) {
        await this.prisma.presaleOrder.update({
          where: { id: paidBucket.id },
          data: { email },
        });
      }
      if (user) await this.claimPaidPresaleForUser(user);
      return {
        alreadyActive: true,
        pendingClaim: !user,
        orderId: paidBucket.id,
        status: PAID,
        qrImageBase64: null,
        priceThb: FOUNDER_PRESALE_PRICE_THB,
        expiresAt: paidBucket.paidAt?.toISOString() ?? null,
      };
    }

    await this.expireStaleOrders(uid);
    const reusable = await this.prisma.presaleOrder.findFirst({
      where: {
        firebaseUid: uid,
        status: PENDING,
        createdAt: { gt: new Date(Date.now() - PRESALE_QR_TTL_MS) },
        qrImageBase64: { not: null },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (reusable) {
      if (email && !reusable.email) {
        const withEmail = await this.prisma.presaleOrder.update({
          where: { id: reusable.id },
          data: { email },
        });
        return this.orderPayload(withEmail);
      }
      return this.orderPayload(reusable);
    }

    if (presaleIsClosed()) {
      throw new BadRequestException({ code: 'SALE_CLOSED', message: 'ปิดรับแล้ว' });
    }

    const order = await this.prisma.presaleOrder.create({
      data: {
        userId: user?.id ?? null,
        firebaseUid: uid,
        email,
        tier: SubscriptionTier.PRO_MAX,
        priceThb: FOUNDER_PRESALE_PRICE_THB,
        status: PENDING,
      },
    });
    const expiresAt = new Date(Date.now() + PRESALE_QR_TTL_MS);
    const charge = await this.beam.createPromptPayCharge({
      amountSatang: FOUNDER_PRESALE_PRICE_THB * 100,
      referenceId: order.id,
      expiresAt,
    });
    const saved = await this.prisma.presaleOrder.update({
      where: { id: order.id },
      data: { beamChargeId: charge.chargeId, qrImageBase64: charge.qrImageBase64 },
    });
    return this.orderPayload(saved);
  }

  async presaleOrderForToken(orderId: string, idToken: string) {
    const { uid } = await this.identityFromToken(idToken);
    const order = await this.prisma.presaleOrder.findUnique({
      where: { id: orderId },
      include: { user: true },
    });
    if (!order || order.firebaseUid !== uid) {
      throw new NotFoundException('Order not found');
    }
    if (order.status === PENDING && order.beamChargeId) {
      const synced = await this.syncPaidCharge(order);
      if (synced) return this.orderPayload(synced);
    }
    if (order.status === PENDING && this.isStale(order.createdAt)) {
      const expired = await this.prisma.presaleOrder.update({
        where: { id: order.id },
        data: { status: EXPIRED },
      });
      return this.orderPayload(expired);
    }
    return this.orderPayload(order);
  }

  async handleBeamWebhook(rawBody: Buffer, signature: string | undefined, event: string | undefined) {
    const secret = this.beam.webhookSecret();
    if (!secret || !beamSignatureMatches(rawBody, signature, secret)) {
      throw new UnauthorizedException('Invalid Beam signature');
    }
    if (event !== 'charge.succeeded') return { ok: true, ignored: true };
    const payload = JSON.parse(rawBody.toString('utf8')) as {
      referenceId?: string;
      status?: string;
      amount?: number;
      chargeId?: string;
    };
    if (payload.status !== 'SUCCEEDED' || !payload.referenceId) {
      return { ok: true, ignored: true };
    }
    const amount = payload.amount ?? 0;
    if (!presaleChargeAmountOk(amount)) {
      return { ok: true, ignored: true };
    }
    await this.markOrderPaid(payload.referenceId, payload.chargeId);
    return { ok: true };
  }

  private async markOrderPaid(orderId: string, beamChargeId?: string) {
    const order = await this.prisma.presaleOrder.findUnique({ where: { id: orderId } });
    if (!order || order.status === PAID) return;
    if (order.status !== PENDING && order.status !== EXPIRED) return;
    await this.prisma.presaleOrder.update({
      where: { id: order.id },
      data: {
        status: PAID,
        paidAt: new Date(),
        ...(beamChargeId ? { beamChargeId } : {}),
      },
    });
    this.telegram.notifyPurchase({
      kind: 'beam_presale',
      userId: order.userId,
      orderId: order.id,
      amountThb: order.priceThb,
      storeTransactionId: beamChargeId ?? null,
    });
    if (!order.userId) return;
    const user = await this.prisma.user.findUnique({ where: { id: order.userId } });
    if (!user) return;
    await this.grantPaidOrder(user, order.id, order.priceThb);
  }

  async claimPaidPresaleForUser(user: User): Promise<void> {
    const uid = user.firebaseUid?.trim();
    if (!uid) return;
    const orders = await this.prisma.presaleOrder.findMany({
      where: { firebaseUid: uid, status: PAID },
      orderBy: { paidAt: 'asc' },
    });
    for (const order of orders) {
      if (order.userId && order.userId !== user.id) continue;
      if (!order.userId) {
        await this.prisma.presaleOrder.update({
          where: { id: order.id },
          data: { userId: user.id },
        });
      }
      await this.grantPaidOrder(user, order.id, order.priceThb);
      const refreshed = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      user.subscriptionTier = refreshed.subscriptionTier;
      user.subscriptionExpiresAt = refreshed.subscriptionExpiresAt;
    }
  }

  private async grantPaidOrder(user: User, orderId: string, priceThb: number) {
    const already = await this.prisma.subscriptionGrant.findFirst({
      where: { userId: user.id, source: 'founder_presale', note: orderId },
    });
    if (already) return;
    const now = new Date();
    const base =
      effectiveSubscriptionTier(user, now) === 'PRO_MAX' &&
      user.subscriptionExpiresAt &&
      user.subscriptionExpiresAt > now
        ? user.subscriptionExpiresAt
        : now;
    await this.grant({
      userId: user.id,
      tier: 'PRO_MAX',
      expiresAt: addYears(base, FOUNDER_PRESALE_YEARS),
      source: 'founder_presale',
      priceThb,
      note: orderId,
    });
  }

  private async syncPaidCharge(order: {
    id: string;
    beamChargeId: string | null;
    status: string;
  }) {
    if (!order.beamChargeId) return null;
    const charge = await this.beam.getCharge(order.beamChargeId).catch(() => null);
    if (!charge || charge.status !== 'SUCCEEDED') return null;
    if (charge.referenceId !== order.id) return null;
    if (!presaleChargeAmountOk(charge.amount)) {
      return null;
    }
    await this.markOrderPaid(order.id, order.beamChargeId);
    return this.prisma.presaleOrder.findUnique({ where: { id: order.id } });
  }

  private async expireStaleOrders(firebaseUid: string) {
    await this.prisma.presaleOrder.updateMany({
      where: {
        firebaseUid,
        status: PENDING,
        createdAt: { lte: new Date(Date.now() - PRESALE_QR_TTL_MS) },
      },
      data: { status: EXPIRED },
    });
  }

  private isStale(createdAt: Date): boolean {
    return Date.now() - createdAt.getTime() > PRESALE_QR_TTL_MS;
  }

  private orderPayload(order: {
    id: string;
    status: string;
    qrImageBase64: string | null;
    priceThb: number;
    createdAt: Date;
  }) {
    return {
      alreadyActive: false,
      pendingClaim: false,
      orderId: order.id,
      status: order.status,
      qrImageBase64: order.status === PENDING ? order.qrImageBase64 : null,
      priceThb: order.priceThb,
      expiresAt: new Date(order.createdAt.getTime() + PRESALE_QR_TTL_MS).toISOString(),
    };
  }

  private async backfillPresaleEmails(): Promise<void> {
    if (typeof this.firebase.getAuthEmails !== 'function') return;
    const missing = await this.prisma.presaleOrder.findMany({
      where: { OR: [{ email: null }, { email: '' }] },
      select: { id: true, firebaseUid: true },
    });
    if (missing.length === 0) return;
    const emails = await this.firebase.getAuthEmails(
      missing.map((row) => row.firebaseUid),
    );
    if (emails.size === 0) return;
    await Promise.all(
      missing
        .filter((row) => emails.has(row.firebaseUid))
        .map((row) =>
          this.prisma.presaleOrder.update({
            where: { id: row.id },
            data: { email: emails.get(row.firebaseUid) },
          }),
        ),
    );
  }

  private async identityFromToken(idToken: string): Promise<{ uid: string; email: string | null }> {
    const trimmed = idToken.trim();
    if (!trimmed) throw new UnauthorizedException('Missing Firebase token');
    try {
      const decoded = await this.firebase.verifyIdToken(trimmed);
      const identities = decoded.firebase?.identities ?? {};
      const fromIdentities = [identities.email, identities['google.com'], identities['apple.com']]
        .flat()
        .find((value) => typeof value === 'string' && value.includes('@'));
      const email = (decoded.email || fromIdentities)?.trim().toLowerCase() || null;
      return { uid: decoded.uid, email };
    } catch {
      throw new UnauthorizedException('Invalid Firebase token');
    }
  }
}

export function earlyBirdPayload(user: User): {
  reserved: boolean;
  reservedAt: string | null;
} {
  const reservedAt = user.earlyBirdReservedAt ?? null;
  return { reserved: reservedAt != null, reservedAt: reservedAt?.toISOString() ?? null };
}

export function subscriptionPayload(user: User, now = new Date()): {
  tier: SubscriptionTierName;
  expiresAt: string | null;
} {
  const tier = effectiveSubscriptionTier(user, now);
  return {
    tier,
    expiresAt: tier === 'FREE' ? null : user.subscriptionExpiresAt?.toISOString() ?? null,
  };
}
