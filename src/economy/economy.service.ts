import type { ClientInfo } from '../common/client-info';
import { BadRequestException, ConflictException, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Currency, Prisma, User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { FirebaseAdminService } from '../firebase/firebase-admin.service';
import {
  PRO_BANANA_CAP,
  PRO_REFILL_HOURS,
  effectiveSubscriptionTier,
  proBananaTopUp,
} from '../subscriptions/subscription.constants';
import {
  ADS_BANANA_ARM_B_CAP,
  ENV_ADS_BANANA_AB,
  ENV_ADS_BANANA_AB_START,
  REWARDED_AD_BANANAS,
  REWARDED_AD_SOURCE,
  adsBananaArmFor,
  parseAdsBananaAbSettings,
  rewardedAdDailyLimit,
  rewardedAdsRemaining,
  type AdsBananaArm,
} from './ads-banana-ab';
import { canonicalFoundationV7RewardId, foundationV7RewardAliases } from '../learn-path/foundation-v7-path.data';
import {
  DAILY_BANANA_DROP,
  DAILY_SPEAK_REWARD_SEEDS,
  DAILY_SPEAK_REWARD_XP,
  DEBUG_BANANA_REFILL,
  ENV_DAILY_BANANA_DROP,
  ENV_BANANA_REFILL_HOURS,
  BANANA_REFILL_HOURS,
  timedBananaRefill,
  ENV_DEBUG_BANANA_REFILL,
  ENV_MAX_BANANA_BALANCE,
  ENV_ONBOARDING_BANANA_BONUS,
  LESSON_REWARD_SEEDS,
  LESSON_REWARD_XP,
  LESSON_REVIEW_REWARD_SEEDS,
  LESSON_REVIEW_REWARD_XP,
  MISSION_BANANA_COST,
  ONBOARDING_BANANA_BONUS,
  STREAK_MILESTONES,
  cappedBananaCredit,
  getMissionReward,
} from './economy.constants';
import {
  ENV_BANANA_BONUS_DAY0,
  ENV_BANANA_BONUS_DAY1,
  ENV_BANANA_BONUS_DAY2,
  ENV_BANANA_CAP_DAY0,
  ENV_BANANA_CAP_DAY1TO2,
  ENV_BANANA_CAP_DAY3PLUS,
  ENV_BANANA_DAY_BONUS,
  ENV_BANANA_DAY_CAPS,
  SIGNUP_DAY_BONUS_SOURCE,
  resolveBananaDayBonus,
  signupDayBonusAmount,
  signupDayBonusRef,
  signupDayEntitlement,
  signupLocalDayIndex,
  type BananaDayBonusConfig,
} from './banana-day-caps';
import {
  ENV_BANANA_BONUS_AB,
  ENV_BANANA_BONUS_AB_START,
  applyBananaBonusArm,
  bananaBonusArmFor,
  parseBananaBonusAbSettings,
  type BananaBonusArm,
} from './banana-bonus-ab';
import {
  ENV_DAY0_BANANA_AB,
  ENV_DAY0_BANANA_AB_START,
  applyDay0BananaArm,
  day0BananaArmFor,
  parseDay0BananaAbSettings,
  type Day0BananaArm,
} from './day0-banana-ab';
import {
  completedOnLocalDay,
  getUserLocalTime,
  isSameDateKey,
  parseDateKey,
  previousDateKey,
  resolveUserTimezone,
} from '../common/timezone.util';

export interface UserBalances {
  bananas: number;
  xp: number;
  seeds: number;
}

export interface StreakBonus {
  days: number;
  seedsEarned: number;
}

/** Infer analytics kind from a canonical / prefixed game id. */
export function inferMiniGameScoreKind(gameId: string): string {
  if (gameId.startsWith('say_it:')) return 'say_it';
  if (gameId.startsWith('describe_it:')) return 'describe_it';
  if (gameId.startsWith('emoji_speak:')) return 'emoji_speak';
  if (gameId.startsWith('new_words:')) return 'new_words';
  if (gameId.startsWith('interactive_scenario:')) return 'interactive_scenario';
  if (gameId.startsWith('listen_up:')) return 'listen_up';
  if (gameId.startsWith('story_bites:')) return 'story_bites';
  if (gameId.startsWith('info_task:')) return 'info_task';
  if (gameId.startsWith('word_cards:')) return 'word_cards';
  if (gameId.startsWith('listen_drill:')) return 'listen_drill';
  if (gameId.startsWith('skip_quiz:')) return 'skip_quiz';
  if (gameId.startsWith('speak_challenge')) return 'speak_challenge';
  if (gameId.startsWith('word_choice')) return 'word_choice';
  if (gameId.startsWith('story_builder')) return 'story_builder';
  if (gameId.startsWith('whats_happen')) return 'whats_happen';
  if (gameId.startsWith('emoji_speak')) return 'emoji_speak';
  return 'other';
}

export interface SessionRewardResult {
  xpEarned: number;
  seedsEarned: number;
  ratingLabel: string;
  streakDays: number;
  previousStreakDays: number;
  streakIncreased?: boolean;
  streakBonus?: StreakBonus;
  balances: UserBalances;
  isDailyMission: boolean;
}

export type SignupDayBonusResult = {
  user: User;
  credited: number;
  dayIndex: number | null;
};

/** Spend source that a `*_refund` row is undoing. */
export function spendSourceForRefund(refundSource: string): string {
  return refundSource.endsWith('_refund')
    ? refundSource.slice(0, -'_refund'.length)
    : refundSource;
}

/**
 * Free bananas to put back. A null freeAmount is a spend from before the
 * column existed, so the old banana_free_leg amount is the record.
 */
export function refundedFreeBananas(input: {
  refundAmount: number;
  freeAmount: number | null | undefined;
  legacyFreeLeg: number | null;
}): number {
  const recorded =
    input.freeAmount != null ? input.freeAmount : (input.legacyFreeLeg ?? 0);
  return Math.min(input.refundAmount, Math.max(0, recorded));
}

@Injectable()
export class EconomyService {
  private readonly logger = new Logger(EconomyService.name);
  private dayBonusCache: { at: number; cfg: BananaDayBonusConfig } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Optional() private readonly firebase?: FirebaseAdminService,
  ) {}

  private readonly progressListeners: ((userId: string) => Promise<void>)[] = [];

  /** Called after a lesson / mission / mini-game reward commits. */
  onLearnerProgress(listener: (userId: string) => Promise<void>): void {
    this.progressListeners.push(listener);
  }

  private notifyLearnerProgress(userId: string): void {
    for (const listener of this.progressListeners) {
      listener(userId).catch((error) => {
        this.logger.warn(`Learner progress listener failed: ${String(error)}`);
      });
    }
  }

  private envInt(key: string, fallback: number): number {
    const raw = this.config.get<string>(key);
    if (raw == null || raw.trim() === '') {
      return fallback;
    }
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return fallback;
    }
    return parsed;
  }

  private onboardingBananaBonus(): number {
    return this.envInt(ENV_ONBOARDING_BANANA_BONUS, ONBOARDING_BANANA_BONUS);
  }

  private dailyBananaDrop(): number {
    return this.envInt(ENV_DAILY_BANANA_DROP, DAILY_BANANA_DROP);
  }

  private debugBananaRefill(): number {
    return this.envInt(ENV_DEBUG_BANANA_REFILL, DEBUG_BANANA_REFILL);
  }

  /** Free pool soft cap (timed refill). Always baseCap for free users. */
  maxBananaBalance(): number {
    return this.dayBonus().baseCap;
  }

  private bananaRefillHours(): number {
    return this.envInt(ENV_BANANA_REFILL_HOURS, BANANA_REFILL_HOURS);
  }

  private dayBonusEnv() {
    return {
      bonusJson: this.config.get<string>(ENV_BANANA_DAY_BONUS),
      capsJson: this.config.get<string>(ENV_BANANA_DAY_CAPS),
      day0: this.config.get<string>(ENV_BANANA_BONUS_DAY0),
      day1: this.config.get<string>(ENV_BANANA_BONUS_DAY1),
      day2: this.config.get<string>(ENV_BANANA_BONUS_DAY2),
      capDay0: this.config.get<string>(ENV_BANANA_CAP_DAY0),
      capDay1to2: this.config.get<string>(ENV_BANANA_CAP_DAY1TO2),
      capDay3plus: this.config.get<string>(ENV_BANANA_CAP_DAY3PLUS),
      maxBananaBalance: this.config.get<string>(ENV_MAX_BANANA_BALANCE),
    };
  }

  private dayBonus(): BananaDayBonusConfig {
    return (
      this.dayBonusCache?.cfg ??
      resolveBananaDayBonus({ env: this.dayBonusEnv() })
    );
  }

  /** Signup-day bonus A/B test settings (env, read each call). */
  private bananaBonusAb() {
    return parseBananaBonusAbSettings(
      this.config.get<string>(ENV_BANANA_BONUS_AB),
      this.config.get<string>(ENV_BANANA_BONUS_AB_START),
    );
  }

  /** The user's A/B arm (null = not in the test, gets the bonus). */
  bananaBonusArm(user: Pick<User, 'id' | 'createdAt' | 'bananaBonusArm'>): BananaBonusArm | null {
    return bananaBonusArmFor(user, this.bananaBonusAb());
  }

  /** Day bonus config for this user: arm A has no signup-day bonus. */
  private dayBonusFor(
    user: Pick<User, 'id' | 'createdAt' | 'bananaBonusArm'> & {
      day0BananaArm?: string | null;
      adsBananaArm?: string | null;
    },
  ): BananaDayBonusConfig {
    const cfg = applyBananaBonusArm(this.dayBonus(), this.bananaBonusArm(user));
    const arm =
      user.day0BananaArm === 'A' || user.day0BananaArm === 'B'
        ? user.day0BananaArm
        : null;
    return applyDay0BananaArm(cfg, arm, user.adsBananaArm);
  }

  private day0BananaAb() {
    return parseDay0BananaAbSettings(
      this.config.get<string>(ENV_DAY0_BANANA_AB),
      this.config.get<string>(ENV_DAY0_BANANA_AB_START),
    );
  }

  /** Store the first-day arm before the day-0 bonus, and never after it. */
  private async persistDay0BananaArm(user: User, now = new Date()): Promise<User> {
    if (user.day0BananaArm === 'A' || user.day0BananaArm === 'B') return user;
    const paid = effectiveSubscriptionTier(user, now) !== 'FREE';
    const arm: Day0BananaArm | null = day0BananaArmFor(user, this.day0BananaAb(), paid);
    if (!arm) return user;
    const credited = await this.prisma.economyTransaction.findFirst({
      where: {
        userId: user.id,
        source: SIGNUP_DAY_BONUS_SOURCE,
        referenceId: signupDayBonusRef(0),
        currency: Currency.BANANA,
      },
    });
    if (credited) return user;
    await this.prisma.user.updateMany({
      where: { id: user.id, day0BananaArm: null },
      data: { day0BananaArm: arm, day0BananaArmAt: now },
    });
    const fresh = await this.prisma.user.findUnique({ where: { id: user.id } });
    return fresh ?? { ...user, day0BananaArm: arm, day0BananaArmAt: now };
  }

  /** Store the arm the first time it matters, so it never changes later. */
  private async persistBananaBonusArm<T extends Pick<User, 'id' | 'createdAt' | 'bananaBonusArm'>>(
    user: T,
  ): Promise<T> {
    if (user.bananaBonusArm) return user;
    const arm = this.bananaBonusArm(user);
    if (!arm) return user;
    await this.prisma.user.updateMany({
      where: { id: user.id, bananaBonusArm: null },
      data: { bananaBonusArm: arm },
    });
    return { ...user, bananaBonusArm: arm };
  }

  /** Refresh bonus config from RC then env (cached ~60s). */
  async ensureDayBonus(now = Date.now()): Promise<BananaDayBonusConfig> {
    if (this.dayBonusCache && now - this.dayBonusCache.at < 60_000) {
      return this.dayBonusCache.cfg;
    }
    const cfg = resolveBananaDayBonus({
      rc: await this.firebase?.getRemoteConfigStrings(),
      env: this.dayBonusEnv(),
    });
    this.dayBonusCache = { at: now, cfg };
    return cfg;
  }

  /**
   * Free-pool cap for timed refill.
   * Pro → PRO_BANANA_CAP (25). Free → baseCap (default 5) — signup bonuses are separate.
   */
  bananaCapFor(user: User, now = new Date()): number {
    if (effectiveSubscriptionTier(user, now) === 'PRO') return PRO_BANANA_CAP;
    if (this.adsBananaArm(user, now) === 'B') return ADS_BANANA_ARM_B_CAP;
    return this.dayBonus().baseCap;
  }

  private adsBananaAb() {
    return parseAdsBananaAbSettings(
      this.config.get<string>(ENV_ADS_BANANA_AB),
      this.config.get<string>(ENV_ADS_BANANA_AB_START),
    );
  }

  /** Null when the learner is paid or not in the ads test. Stored arm stays on the user. */
  adsBananaArm(user: User, now = new Date(), client?: ClientInfo): AdsBananaArm | null {
    if (effectiveSubscriptionTier(user, now) !== 'FREE') return null;
    return adsBananaArmFor(user, this.adsBananaAb(), false, client);
  }

  rewardedAdsLeft(user: User, now = new Date()): number {
    const today = getUserLocalTime(user.timezone, now).dateKey;
    const day = isSameDateKey(user.rewardedAdDay, today) ? today : null;
    return rewardedAdsRemaining(
      this.adsBananaArm(user, now),
      effectiveSubscriptionTier(user, now) !== 'FREE',
      day,
      user.rewardedAdCount,
      today,
      rewardedAdDailyLimit(),
    );
  }

  /** Store the ads arm once, so a later switch flip does not move anyone. */
  async persistAdsBananaArm(user: User, client?: ClientInfo, now = new Date()): Promise<User> {
    const arm = this.adsBananaArm(user, now, client);
    if (user.adsBananaArm === arm) return user;
    if (!arm) return user;
    if (
      !this.adsBananaAb().forceB &&
      (user.adsBananaArm === 'A' || user.adsBananaArm === 'B')
    ) {
      return user;
    }
    await this.prisma.user.updateMany({
      where: this.adsBananaAb().forceB
        ? { id: user.id }
        : { id: user.id, adsBananaArm: null },
      data: { adsBananaArm: arm, adsBananaArmAt: now },
    });
    const fresh = await this.prisma.user.findUnique({ where: { id: user.id } });
    return fresh ?? { ...user, adsBananaArm: arm, adsBananaArmAt: now };
  }

  /**
   * Credit 1 saved banana after a finished rewarded ad.
   * Arm B only. Production allows 2 per learner-local day; staging does not cap.
   * Saved bananas may exceed the free cap.
   */
  async claimRewardedAd(userId: string, now = new Date()): Promise<User> {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      const arm = this.adsBananaArm(user, now);
      if (arm !== 'B' || effectiveSubscriptionTier(user, now) !== 'FREE') {
        throw new BadRequestException('rewarded_ad_not_eligible');
      }
      if (!user.adsBananaArm) {
        await tx.user.updateMany({
          where: { id: user.id, adsBananaArm: null },
          data: { adsBananaArm: arm, adsBananaArmAt: now },
        });
      }
      const today = getUserLocalTime(user.timezone, now).dateKey;
      const day = parseDateKey(today);
      const sameDay = isSameDateKey(user.rewardedAdDay, today);
      const used = sameDay ? user.rewardedAdCount : 0;
      if (used >= rewardedAdDailyLimit()) {
        throw new BadRequestException('rewarded_ad_daily_limit');
      }
      const claimed = await tx.user.updateMany({
        where: {
          id: user.id,
          rewardedAdCount: sameDay ? used : user.rewardedAdCount,
          rewardedAdDay: user.rewardedAdDay,
        },
        data: {
          bananaBalance: { increment: REWARDED_AD_BANANAS },
          rewardedAdDay: day,
          rewardedAdCount: used + 1,
          adsBananaArm: arm,
        },
      });
      if (claimed.count !== 1) {
        throw new BadRequestException('rewarded_ad_daily_limit');
      }
      await this.recordTransaction(tx, {
        userId: user.id,
        currency: Currency.BANANA,
        amount: REWARDED_AD_BANANAS,
        source: REWARDED_AD_SOURCE,
        referenceId: `${today}:${used + 1}`,
      });
      return tx.user.findUniqueOrThrow({ where: { id: user.id } });
    });
  }

  private refillHoursFor(user: User): number {
    return effectiveSubscriptionTier(user) === 'PRO'
      ? PRO_REFILL_HOURS
      : this.bananaRefillHours();
  }

  /**
   * Pro purchase: fill the free pool to PRO_BANANA_CAP immediately.
   * One ledger row per store transaction, so webhook retries do not add again.
   */
  async fillProBananas(
    userId: string,
    referenceId: string,
    tx?: Prisma.TransactionClient,
  ): Promise<User> {
    const ref = referenceId.trim();
    if (!ref) {
      const db = tx ?? this.prisma;
      return db.user.findUniqueOrThrow({ where: { id: userId } });
    }
    if (tx) return this.fillProBananasIn(tx, userId, ref);
    return this.prisma.$transaction((inner) => this.fillProBananasIn(inner, userId, ref));
  }

  private async fillProBananasIn(
    tx: Prisma.TransactionClient,
    userId: string,
    referenceId: string,
  ): Promise<User> {
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    if (effectiveSubscriptionTier(user) !== 'PRO') return user;
    const existing = await tx.economyTransaction.findFirst({
      where: {
        userId,
        source: 'pro_banana_fill',
        referenceId,
        currency: Currency.BANANA,
      },
    });
    if (existing) return user;
    const credit = proBananaTopUp(user.freeBananaBalance);
    await this.recordTransaction(tx, {
      userId,
      currency: Currency.BANANA,
      amount: credit,
      source: 'pro_banana_fill',
      referenceId,
    });
    if (credit <= 0) return user;
    return tx.user.update({
      where: { id: userId },
      data: {
        bananaBalance: { increment: credit },
        freeBananaBalance: { increment: credit },
        lastBananaRefillAt: new Date(),
      },
    });
  }

  /** When the next free banana lands, or null while the free pool is full. */
  nextBananaRefillAt(user: User): Date | null {
    const anchor = user.lastBananaRefillAt;
    if (user.freeBananaBalance >= this.bananaCapFor(user) || !anchor) return null;
    return new Date(anchor.getTime() + this.refillHoursFor(user) * 3_600_000);
  }

  /** Rules shown in the Banana Ticket UI — env-overridable where applicable. */
  ticketRules(user?: User): {
    dailyDrop: number;
    maxBalance: number;
    missionCost: number;
    refillHours: number;
  } {
    const maxBalance = user ? this.bananaCapFor(user) : this.maxBananaBalance();
    const dailyDrop = user
      ? signupDayEntitlement(
          signupLocalDayIndex(user.createdAt, user.timezone),
          this.dayBonusFor(user),
        )
      : this.dailyBananaDrop();
    return {
      // Old builds: dailyDrop ≈ "bananas you get today" (base + signup bonus).
      dailyDrop,
      maxBalance,
      missionCost: MISSION_BANANA_COST,
      refillHours: user ? this.refillHoursFor(user) : this.bananaRefillHours(),
    };
  }

  async creditOnboardingBonus(userId: string, client?: ClientInfo): Promise<User> {
    await this.ensureDayBonus();
    const bonus = this.onboardingBananaBonus();
    const done = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      const existingBonus = await tx.economyTransaction.findFirst({
        where: { userId, source: 'onboarding_bonus' },
      });

      if (existingBonus) {
        if (user.onboardingCompleted) {
          return user;
        }

        return tx.user.update({
          where: { id: userId },
          data: { onboardingCompleted: true },
        });
      }

      const credit = cappedBananaCredit(
        user.freeBananaBalance,
        bonus,
        this.bananaCapFor(user),
      );

      // Always record so ensureOnboardingBonus does not retry when already at cap.
      await this.recordTransaction(tx, {
        userId,
        currency: Currency.BANANA,
        amount: credit,
        source: 'onboarding_bonus',
      });

      return tx.user.update({
        where: { id: userId },
        data: {
          onboardingCompleted: true,
          ...(credit > 0
            ? {
                bananaBalance: { increment: credit },
                freeBananaBalance: { increment: credit },
              }
            : {}),
        },
      });
    });
    // Day 0 signup bonus right away (it used to wait for the 09:00 Bangkok
    // job, so early-morning signups had only the free pool). Idempotent.
    // Store the ads arm first so a cap-3 learner is not put in the 6-banana test.
    const withAds = client ? await this.persistAdsBananaArm(done, client) : done;
    const withArm = await this.persistBananaBonusArm(withAds);
    const day0 = await this.maybeCreditSignupDayBonus({ ...withArm, timezone: 'Asia/Bangkok' });
    return day0.user;
  }

  async ensureOnboardingBonus(userId: string): Promise<User> {
    const existingBonus = await this.prisma.economyTransaction.findFirst({
      where: { userId, source: 'onboarding_bonus' },
    });
    if (existingBonus) {
      return this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    }

    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.onboardingCompleted) {
      return user;
    }

    return this.creditOnboardingBonus(userId);
  }

  /**
   * One-shot signup-day banana bonus (uncapped saved bananas, not the free pool).
   * Day 0 → +3, Day 1 → +2, Day 2 → +2. Idempotent per day index via ledger.
   */
  async maybeCreditSignupDayBonus(
    user: User,
    now = new Date(),
  ): Promise<SignupDayBonusResult> {
    await this.ensureDayBonus(now.getTime());
    if (effectiveSubscriptionTier(user, now) === 'PRO') {
      return { user, credited: 0, dayIndex: null };
    }
    user = await this.persistBananaBonusArm(user);
    const dayIndex = signupLocalDayIndex(user.createdAt, user.timezone, now);
    if (dayIndex === 0) user = await this.persistDay0BananaArm(user, now);
    const amount = signupDayBonusAmount(dayIndex, this.dayBonusFor(user));
    if (amount <= 0) return { user, credited: 0, dayIndex };

    const referenceId = signupDayBonusRef(dayIndex);
    const existing = await this.prisma.economyTransaction.findFirst({
      where: {
        userId: user.id,
        source: SIGNUP_DAY_BONUS_SOURCE,
        referenceId,
        currency: Currency.BANANA,
      },
    });
    if (existing) return { user, credited: 0, dayIndex };

    const updated = await this.prisma.$transaction(async (tx) => {
      const again = await tx.economyTransaction.findFirst({
        where: {
          userId: user.id,
          source: SIGNUP_DAY_BONUS_SOURCE,
          referenceId,
          currency: Currency.BANANA,
        },
      });
      if (again) return null;
      await this.recordTransaction(tx, {
        userId: user.id,
        currency: Currency.BANANA,
        amount,
        source: SIGNUP_DAY_BONUS_SOURCE,
        referenceId,
      });
      return tx.user.update({
        where: { id: user.id },
        data: { bananaBalance: { increment: amount } },
      });
    });
    if (!updated) {
      const fresh = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      return { user: fresh, credited: 0, dayIndex };
    }
    return { user: updated, credited: amount, dayIndex };
  }

  /** Timed free refill (+1 per interval up to the cap); safe to call on every profile load. */
  async maybeRefillFreeBananas(user: User, now = new Date()): Promise<User> {
    await this.ensureDayBonus(now.getTime());
    const intervalMs = this.refillHoursFor(user) * 3_600_000;
    const max = this.bananaCapFor(user, now);
    const anchorOf = (u: User) => u.lastBananaRefillAt ?? null;
    const preview = timedBananaRefill(user.freeBananaBalance, anchorOf(user), now, intervalMs, max);
    if (!preview.nextAnchor) return user;

    return this.prisma.$transaction(async (tx) => {
      const fresh = await tx.user.findUniqueOrThrow({ where: { id: user.id } });
      const { credit, nextAnchor } = timedBananaRefill(
        fresh.freeBananaBalance, anchorOf(fresh), now, intervalMs, max,
      );
      if (!nextAnchor) return fresh;
      if (credit > 0) {
        await this.recordTransaction(tx, {
          userId: user.id,
          currency: Currency.BANANA,
          amount: credit,
          source: 'timed_refill',
        });
      }
      return tx.user.update({
        where: { id: user.id },
        data: {
          ...(credit > 0
            ? {
                bananaBalance: { increment: credit },
                freeBananaBalance: { increment: credit },
              }
            : {}),
          lastBananaRefillAt: nextAnchor,
        },
      });
    });
  }

  /**
   * Credit IAP bananas if this store transaction has not been ledgered yet.
   * Call inside an existing Prisma transaction (with PurchaseRecord writes).
   */
  async creditIapIfNeeded(
    tx: Prisma.TransactionClient,
    userId: string,
    amount: number,
    storeTransactionId: string,
    aliasIds: string[] = [],
  ): Promise<{ user: User; credited: boolean }> {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Invalid purchase amount');
    }
    const rounded = Math.floor(amount);
    const existing = await tx.economyTransaction.findFirst({
      where: {
        userId,
        source: 'iap_purchase',
        referenceId: { in: [...new Set([storeTransactionId, ...aliasIds])] },
        currency: Currency.BANANA,
      },
    });
    if (existing) {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      return { user, credited: false };
    }

    await this.recordTransaction(tx, {
      userId,
      currency: Currency.BANANA,
      amount: rounded,
      source: 'iap_purchase',
      referenceId: storeTransactionId,
    });
    const user = await tx.user.update({
      where: { id: userId },
      data: { bananaBalance: { increment: rounded } },
    });
    return { user, credited: true };
  }

  /** IAP credits bypass the free-earn soft cap. */
  async creditPurchasedBananas(
    userId: string,
    amount: number,
    referenceId: string,
  ): Promise<User> {
    return this.prisma.$transaction(async (tx) => {
      const { user } = await this.creditIapIfNeeded(
        tx,
        userId,
        amount,
        referenceId,
      );
      return user;
    });
  }

  /** Admin goodwill / ops credit — saved bananas, not the free daily pool. */
  async creditAdminBananas(
    userId: string,
    amount: number,
    referenceId: string,
  ): Promise<User> {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Invalid credit amount');
    }
    const rounded = Math.floor(amount);
    return this.prisma.$transaction(async (tx) => {
      await this.recordTransaction(tx, {
        userId,
        currency: Currency.BANANA,
        amount: rounded,
        source: 'admin_credit',
        referenceId,
      });
      return tx.user.update({
        where: { id: userId },
        data: { bananaBalance: { increment: rounded } },
      });
    });
  }

  /** Comment bonus on a rating — uncapped (not [cappedBananaCredit]). */
  async creditRatingCommentBonus(
    userId: string,
    amount: number,
    referenceId: string,
  ): Promise<User> {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException('Invalid rating bonus amount');
    }
    const rounded = Math.floor(amount);
    return this.prisma.$transaction(async (tx) => {
      await this.recordTransaction(tx, {
        userId,
        currency: Currency.BANANA,
        amount: rounded,
        source: 'rating_comment_bonus',
        referenceId,
      });

      return tx.user.update({
        where: { id: userId },
        data: { bananaBalance: { increment: rounded } },
      });
    });
  }

  async creditDebugBananas(userId: string, amount?: number): Promise<User> {
    const requested = amount ?? this.debugBananaRefill();
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      const credit = cappedBananaCredit(
        user.freeBananaBalance,
        requested,
        this.bananaCapFor(user),
      );

      if (credit <= 0) {
        return user;
      }

      await this.recordTransaction(tx, {
        userId,
        currency: Currency.BANANA,
        amount: credit,
        source: 'debug_refill',
      });

      return tx.user.update({
        where: { id: userId },
        data: {
          bananaBalance: { increment: credit },
          freeBananaBalance: { increment: credit },
        },
      });
    });
  }

  async spendBananas(
    userId: string,
    amount: number,
    referenceId: string,
    source:
      | 'mission_start'
      | 'lesson_start'
      | 'free_talk_start'
      | 'say_it_start'
      | 'explain_it_start'
      | 'emoji_speak_start'
      | 'new_words_start'
      | 'describe_it_start'
      | 'in_on_at_start'
      | 'interactive_scenario_start'
      | 'skip_quiz_start'
      | 'listen_up_start'
      | 'listen_drill_start'
      | 'time_hop_start'
      | 'story_bites_start'
      | 'info_task_start'
      | 'word_cards_start'
      | 'clip_unlock' = 'mission_start',
  ): Promise<User> {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (effectiveSubscriptionTier(user) === 'PRO_MAX') {
        await this.recordTransaction(tx, {
          userId,
          currency: Currency.BANANA,
          amount: 0,
          source,
          referenceId,
          freeAmount: 0,
        });
        return user;
      }
      if (user.bananaBalance < amount) {
        throw new BadRequestException('Insufficient banana balance');
      }

      const fromFree = Math.min(Math.max(0, user.freeBananaBalance), amount);

      await this.recordTransaction(tx, {
        userId,
        currency: Currency.BANANA,
        amount: -amount,
        source,
        referenceId,
        freeAmount: fromFree,
      });

      const wasFull = user.freeBananaBalance >= this.bananaCapFor(user);
      return tx.user.update({
        where: { id: userId },
        data: {
          bananaBalance: { decrement: amount },
          ...(fromFree > 0
            ? { freeBananaBalance: { decrement: fromFree } }
            : {}),
          ...(fromFree > 0 && wasFull ? { lastBananaRefillAt: new Date() } : {}),
        },
      });
    });
  }

  async hasStoryTalkUnlock(
    userId: string,
    storyId: string,
    db: Pick<Prisma.TransactionClient, 'economyTransaction'> = this.prisma,
  ): Promise<boolean> {
    const gameId = `story_bites:${storyId}`;
    return (await db.economyTransaction.findFirst({
      where: {
        userId,
        OR: [
          { currency: Currency.BANANA, source: 'story_talk_unlock', referenceId: gameId },
          {
            currency: Currency.XP,
            source: 'mini_game_reward',
            referenceId: {
              in: foundationV7RewardAliases(gameId).map((id) => `mini_game:${id}`),
            },
          },
        ],
      },
      select: { id: true },
    })) !== null;
  }

  async storyTalkBananaCost(user: User, storyId: string): Promise<0 | 1> {
    if (effectiveSubscriptionTier(user) === 'PRO_MAX') return 0;
    return (await this.hasStoryTalkUnlock(user.id, storyId)) ? 0 : 1;
  }

  async unlockStoryTalk(
    userId: string,
    storyId: string,
    maxBananaCost: number,
  ): Promise<{ bananaCost: 0 | 1 }> {
    return this.prisma.$transaction(async (tx) => {
      // Serialize unlock retries and concurrent taps before reading the ledger.
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`;
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (await this.hasStoryTalkUnlock(userId, storyId, tx)) {
        return { bananaCost: 0 };
      }

      const price = effectiveSubscriptionTier(user) === 'PRO_MAX' ? 0 : 1;
      if (price > maxBananaCost) {
        throw new ConflictException('Story Talk price changed');
      }
      if (price > 0 && user.bananaBalance < price) {
        throw new BadRequestException('Insufficient banana balance');
      }
      const fromFree = Math.min(Math.max(0, user.freeBananaBalance), price);
      await this.recordTransaction(tx, {
        userId, currency: Currency.BANANA, amount: -price,
        source: 'story_talk_unlock', referenceId: `story_bites:${storyId}`, freeAmount: fromFree,
      });
      if (price > 0) {
        const wasFull = user.freeBananaBalance >= this.bananaCapFor(user);
        await tx.user.update({ where: { id: userId }, data: {
          bananaBalance: { decrement: price },
          ...(fromFree > 0 ? { freeBananaBalance: { decrement: fromFree } } : {}),
          ...(fromFree > 0 && wasFull ? { lastBananaRefillAt: new Date() } : {}),
        } });
      }
      return { bananaCost: price };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  }

  /**
   * Refund a prior banana spend if the session never became playable.
   * Idempotent on (userId, source, referenceId).
   */
  async refundBananas(
    userId: string,
    amount: number,
    referenceId: string,
    source:
      | 'lesson_start_refund'
      | 'mission_start_refund'
      | 'free_talk_start_refund'
      | 'say_it_start_refund'
      | 'explain_it_start_refund'
      | 'emoji_speak_start_refund'
      | 'new_words_start_refund'
      | 'describe_it_start_refund'
      | 'skip_quiz_start_refund'
      | 'listen_up_start_refund'
      | 'listen_drill_start_refund'
      | 'time_hop_start_refund'
      | 'story_bites_start_refund'
      | 'info_task_start_refund'
      | 'word_cards_start_refund',
  ): Promise<User> {
    if (!Number.isFinite(amount) || amount <= 0) {
      return this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    }
    return this.prisma.$transaction(async (tx) => {
      const alreadyRefunded = await tx.economyTransaction.findFirst({
        where: {
          userId,
          source,
          referenceId,
          currency: Currency.BANANA,
        },
      });
      if (alreadyRefunded) {
        return tx.user.findUniqueOrThrow({ where: { id: userId } });
      }

      const unlimited = await tx.economyTransaction.findFirst({
        where: {
          userId,
          source: 'subscription_unlimited',
          referenceId,
          currency: Currency.BANANA,
        },
      });
      const spend = await tx.economyTransaction.findFirst({
        where: {
          userId,
          source: spendSourceForRefund(source),
          referenceId,
          currency: Currency.BANANA,
        },
        orderBy: { createdAt: 'desc' },
      });
      if (unlimited || spend?.amount === 0) {
        return tx.user.findUniqueOrThrow({ where: { id: userId } });
      }

      const freeLeg =
        spend?.freeAmount == null
          ? await tx.economyTransaction.findFirst({
              where: {
                userId,
                source: 'banana_free_leg',
                referenceId,
                currency: Currency.BANANA,
              },
            })
          : null;
      const fromFree = refundedFreeBananas({
        refundAmount: amount,
        freeAmount: spend?.freeAmount,
        legacyFreeLeg: freeLeg?.amount ?? null,
      });

      await this.recordTransaction(tx, {
        userId,
        currency: Currency.BANANA,
        amount,
        source,
        referenceId,
      });

      return tx.user.update({
        where: { id: userId },
        data: {
          bananaBalance: { increment: amount },
          ...(fromFree > 0
            ? { freeBananaBalance: { increment: fromFree } }
            : {}),
        },
      });
    });
  }

  /**
   * Play counter for admin (free and paid opens). One PlayDay row per user,
   * UTC day, and source. Does not change balances. referenceId is unused.
   */
  async logPlayActivity(
    userId: string,
    source: string,
    _referenceId: string,
  ): Promise<void> {
    const now = new Date();
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const where = { userId_day_source: { userId, day, source } };
    try {
      await this.prisma.playDay.upsert({
        where,
        create: { userId, day, source, count: 1 },
        update: { count: { increment: 1 } },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        await this.prisma.playDay.update({
          where,
          data: { count: { increment: 1 } },
        });
        return;
      }
      throw error;
    }
  }

  async spendSeeds(
    userId: string,
    amount: number,
    referenceId: string,
  ): Promise<User> {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      if (user.bananaSeedBalance < amount) {
        throw new BadRequestException('Insufficient banana seed balance');
      }

      await this.recordTransaction(tx, {
        userId,
        currency: Currency.BANANA_SEED,
        amount: -amount,
        source: 'avatar_unlock',
        referenceId,
      });

      return tx.user.update({
        where: { id: userId },
        data: { bananaSeedBalance: { decrement: amount } },
      });
    });
  }

  async applyLessonRewards(params: {
    userId: string;
    sessionId: string;
    lessonId: string;
  }): Promise<SessionRewardResult | null> {
    const { userId, sessionId, lessonId } = params;

    const result = await this.prisma.$transaction(async (tx) => {
      const priorCompletion = await tx.userSession.findFirst({
        where: {
          userId,
          lessonId,
          rewardsApplied: true,
          id: { not: sessionId },
        },
      });

      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      const local = getUserLocalTime(user.timezone);
      const todayKey = local.dateKey;
      const isReview = Boolean(priorCompletion);

      let xpEarned = 0;
      let seedsEarned = 0;
      let rewardSource: 'lesson_reward' | 'lesson_review' = 'lesson_reward';

      if (isReview) {
        const reviewRef = `lesson_review:${todayKey}`;
        const alreadyReviewedToday = await tx.economyTransaction.findFirst({
          where: {
            userId,
            source: 'lesson_review',
            referenceId: reviewRef,
            currency: Currency.XP,
          },
        });
        if (!alreadyReviewedToday) {
          xpEarned = LESSON_REVIEW_REWARD_XP;
          seedsEarned = LESSON_REVIEW_REWARD_SEEDS;
          rewardSource = 'lesson_review';
        }
      } else {
        xpEarned = LESSON_REWARD_XP;
        seedsEarned = LESSON_REWARD_SEEDS;
      }

      if (xpEarned > 0) {
        await this.recordTransaction(tx, {
          userId,
          currency: Currency.XP,
          amount: xpEarned,
          source: rewardSource,
          referenceId: isReview ? `lesson_review:${todayKey}` : sessionId,
        });
      }

      const streak = await this.applyStreakAndMilestone(tx, user, todayKey);
      const totalSeeds = seedsEarned + streak.milestoneSeeds;
      const updated = await tx.user.update({
        where: { id: userId },
        data: {
          ...streak.userUpdate,
          ...(xpEarned > 0 ? { xpBalance: { increment: xpEarned } } : {}),
          ...(totalSeeds > 0
            ? { bananaSeedBalance: { increment: totalSeeds } }
            : {}),
        },
      });

      await tx.userSession.update({
        where: { id: sessionId },
        data: {
          rewardsApplied: true,
          completedAt: new Date(),
          xpEarned,
          seedsEarned: totalSeeds,
          scoreLabel: 'Lesson Complete',
        },
      });

      return {
        xpEarned,
        seedsEarned: totalSeeds,
        ratingLabel: 'Lesson Complete',
        streakDays: streak.streakDays,
        previousStreakDays: streak.previousStreakDays,
        streakIncreased: streak.streakDays !== streak.previousStreakDays,
        streakBonus: streak.streakBonus,
        balances: this.toBalances(updated),
        isDailyMission: false,
      };
    });
    this.notifyLearnerProgress(userId);
    return result;
  }

  async applyMissionRewards(params: {
    userId: string;
    sessionId: string;
    overallScore: number;
    isDailyMission: boolean;
  }): Promise<SessionRewardResult> {
    const { userId, sessionId, overallScore, isDailyMission } = params;
    const reward = getMissionReward(overallScore);

    const result = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      const local = getUserLocalTime(user.timezone);
      const todayKey = local.dateKey;

      await this.recordTransaction(tx, {
        userId,
        currency: Currency.XP,
        amount: reward.xp,
        source: 'mission_reward',
        referenceId: sessionId,
      });

      const streak = await this.applyStreakAndMilestone(tx, user, todayKey);
      const seedsEarned = reward.seeds + streak.milestoneSeeds;

      const updated = await tx.user.update({
        where: { id: userId },
        data: {
          ...streak.userUpdate,
          xpBalance: { increment: reward.xp },
          bananaSeedBalance: { increment: seedsEarned },
          ...(isDailyMission
            ? { dailyMissionUsedDate: parseDateKey(todayKey) }
            : {}),
        },
      });

      await tx.userSession.update({
        where: { id: sessionId },
        data: {
          rewardsApplied: true,
          completedAt: new Date(),
          overallScore,
          scoreLabel: reward.ratingLabel,
          xpEarned: reward.xp,
          seedsEarned,
        },
      });

      return {
        xpEarned: reward.xp,
        seedsEarned,
        ratingLabel: reward.ratingLabel,
        streakDays: streak.streakDays,
        previousStreakDays: streak.previousStreakDays,
        streakIncreased: streak.streakDays !== streak.previousStreakDays,
        streakBonus: streak.streakBonus,
        balances: this.toBalances(updated),
        isDailyMission,
      };
    });
    this.notifyLearnerProgress(userId);
    return result;
  }

  private computeStreakUpdate(
    user: User,
    todayKey: string,
  ): { streakDays: number; consumeShield?: boolean } {
    if (!user.lastSessionDate) {
      return { streakDays: 1 };
    }

    if (isSameDateKey(user.lastSessionDate, todayKey)) {
      return { streakDays: user.streakDays };
    }

    const yesterdayKey = previousDateKey(todayKey);
    if (isSameDateKey(user.lastSessionDate, yesterdayKey)) {
      return { streakDays: user.streakDays + 1 };
    }

    // Missed a day: spend one Gem Shop shield to keep the streak.
    const shields =
      (user as User & { streakShieldCount?: number }).streakShieldCount ?? 0;
    if (shields > 0) {
      return { streakDays: user.streakDays, consumeShield: true };
    }

    return { streakDays: 1 };
  }

  /**
   * Shared streak + one unclaimed milestone grant per qualifying completion.
   */
  private async applyStreakAndMilestone(
    tx: Prisma.TransactionClient,
    user: User,
    todayKey: string,
  ): Promise<{
    previousStreakDays: number;
    streakDays: number;
    streakBonus?: StreakBonus;
    milestoneSeeds: number;
    userUpdate: Prisma.UserUpdateInput;
  }> {
    const previousStreakDays = user.streakDays;
    const { streakDays, consumeShield } = this.computeStreakUpdate(
      user,
      todayKey,
    );
    let milestones = [...user.streakMilestonesClaimed];
    let streakBonus: StreakBonus | undefined;
    let milestoneSeeds = 0;

    const milestone = STREAK_MILESTONES.find(
      (item) => streakDays >= item.days && !milestones.includes(item.days),
    );
    if (milestone) {
      milestones = [...milestones, milestone.days];
      milestoneSeeds = milestone.seeds;
      streakBonus = {
        days: milestone.days,
        seedsEarned: milestone.seeds,
      };
      await this.recordTransaction(tx, {
        userId: user.id,
        currency: Currency.BANANA_SEED,
        amount: milestone.seeds,
        source: 'streak_milestone',
        referenceId: String(milestone.days),
      });
    }

    return {
      previousStreakDays,
      streakDays,
      streakBonus,
      milestoneSeeds,
      userUpdate: {
        streakDays,
        longestStreakDays: Math.max(user.longestStreakDays, streakDays),
        lastSessionDate: parseDateKey(todayKey),
        ...(milestone ? { streakMilestonesClaimed: milestones } : {}),
        ...(consumeShield ? { streakShieldCount: { decrement: 1 } } : {}),
      },
    };
  }

  /**
   * Daily Speak: once-per-local-day XP/seeds + streak update.
   * Idempotent via economyTransaction referenceId `daily_speak:YYYY-MM-DD`.
   */
  async applyDailySpeakRewards(params: {
    userId: string;
  }): Promise<{
    xpEarned: number;
    seedsEarned: number;
    ratingLabel: string;
    streakDays: number;
    previousStreakDays: number;
    streakIncreased: boolean;
    streakBonus?: StreakBonus;
    dailySpeakCount: number;
    balances: UserBalances;
    isDailyMission: boolean;
    alreadyClaimed: boolean;
  }> {
    const { userId } = params;

    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      const local = getUserLocalTime(user.timezone);
      const todayKey = local.dateKey;
      const referenceId = `daily_speak:${todayKey}`;

      const now = new Date();
      const utcDay = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
      );
      await tx.userSpokenDay.upsert({
        where: { userId_day: { userId, day: utcDay } },
        create: { userId, day: utcDay, dailySpeakCompletions: 1 },
        update: { dailySpeakCompletions: { increment: 1 } },
      });

      const prior = await tx.economyTransaction.findFirst({
        where: {
          userId,
          source: 'daily_speak_reward',
          referenceId,
          currency: Currency.XP,
        },
      });

      const streak = await this.applyStreakAndMilestone(tx, user, todayKey);
      const dailySpeakCount =
        (user as User & { dailySpeakCount?: number }).dailySpeakCount ?? 0;

      if (prior) {
        const updated = await tx.user.update({
          where: { id: userId },
          data: {
            ...streak.userUpdate,
            ...(streak.milestoneSeeds > 0
              ? { bananaSeedBalance: { increment: streak.milestoneSeeds } }
              : {}),
          },
        });

        return {
          xpEarned: 0,
          seedsEarned: streak.milestoneSeeds,
          ratingLabel: 'Speak Today',
          streakDays: streak.streakDays,
          previousStreakDays: streak.previousStreakDays,
          streakIncreased: streak.streakDays !== streak.previousStreakDays,
          streakBonus: streak.streakBonus,
          dailySpeakCount,
          balances: this.toBalances(updated),
          isDailyMission: false,
          alreadyClaimed: true,
        };
      }

      const xpEarned = DAILY_SPEAK_REWARD_XP;
      const seedsEarned = DAILY_SPEAK_REWARD_SEEDS + streak.milestoneSeeds;

      await this.recordTransaction(tx, {
        userId,
        currency: Currency.XP,
        amount: xpEarned,
        source: 'daily_speak_reward',
        referenceId,
      });

      const updated = await tx.user.update({
        where: { id: userId },
        data: {
          ...streak.userUpdate,
          xpBalance: { increment: xpEarned },
          bananaSeedBalance: { increment: seedsEarned },
          dailySpeakCount: { increment: 1 },
        } as Prisma.UserUpdateInput,
      });

      return {
        xpEarned,
        seedsEarned,
        ratingLabel: 'Speak Today',
        streakDays: streak.streakDays,
        previousStreakDays: streak.previousStreakDays,
        streakIncreased: streak.streakDays !== streak.previousStreakDays,
        streakBonus: streak.streakBonus,
        dailySpeakCount:
          (updated as typeof updated & { dailySpeakCount?: number })
            .dailySpeakCount ??
          dailySpeakCount + 1,
        balances: this.toBalances(updated),
        isDailyMission: false,
        alreadyClaimed: false,
      };
    });
  }

  /**
   * True when this user already claimed path mini-game rewards for [gameId]
   * today in [timezone]. Used to waive banana charge on same-day replay.
   */
  async hasClaimedMiniGameReward(
    userId: string,
    gameId: string,
    timezone?: string | null,
    now = new Date(),
  ): Promise<boolean> {
    const canonical = canonicalFoundationV7RewardId(gameId) ?? gameId;
    const priorReferences = foundationV7RewardAliases(canonical).map(
      (id) => `mini_game:${id}`,
    );
    const prior = await this.prisma.economyTransaction.findFirst({
      where: {
        userId,
        source: 'mini_game_reward',
        referenceId: { in: priorReferences },
        currency: Currency.XP,
      },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (!prior) return false;
    return completedOnLocalDay(
      prior.createdAt,
      resolveUserTimezone(timezone),
      now,
    );
  }

  async applyMiniGameRewards(params: {
    userId: string;
    gameId: string;
  }): Promise<{
    xpEarned: number;
    seedsEarned: number;
    balances: UserBalances;
    alreadyClaimed: boolean;
    streakDays: number;
    previousStreakDays: number;
    streakIncreased: boolean;
    streakBonus?: StreakBonus;
  }> {
    const { userId } = params;
    // Node, topic and prefixed IDs refer to the same reward, whichever route
    // completes the activity. Keep frozen Chapter 1's canonical source ID.
    const gameId = canonicalFoundationV7RewardId(params.gameId) ?? params.gameId;
    const referenceId = `mini_game:${gameId}`;
    const priorReferences = foundationV7RewardAliases(gameId).map(id => `mini_game:${id}`);

    const result = await this.prisma.$transaction(async (tx) => {
      const prior = await tx.economyTransaction.findFirst({
        where: {
          userId,
          source: 'mini_game_reward',
          referenceId: { in: priorReferences },
          currency: Currency.XP,
        },
      });

      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      const local = getUserLocalTime(user.timezone);
      const todayKey = local.dateKey;
      const streak = await this.applyStreakAndMilestone(tx, user, todayKey);

      if (prior) {
        const streakOnly = await tx.user.update({
          where: { id: userId },
          data: {
            ...streak.userUpdate,
            ...(streak.milestoneSeeds > 0
              ? { bananaSeedBalance: { increment: streak.milestoneSeeds } }
              : {}),
          },
        });
        return {
          xpEarned: 0,
          seedsEarned: streak.milestoneSeeds,
          balances: this.toBalances(streakOnly),
          alreadyClaimed: true,
          streakDays: streakOnly.streakDays,
          previousStreakDays: streak.previousStreakDays,
          streakIncreased: streak.streakDays !== streak.previousStreakDays,
          streakBonus: streak.streakBonus,
        };
      }

      const xpEarned = LESSON_REWARD_XP;
      const seedsEarned = LESSON_REWARD_SEEDS + streak.milestoneSeeds;

      await this.recordTransaction(tx, {
        userId,
        currency: Currency.XP,
        amount: xpEarned,
        source: 'mini_game_reward',
        referenceId,
      });

      const updated = await tx.user.update({
        where: { id: userId },
        data: {
          ...streak.userUpdate,
          xpBalance: { increment: xpEarned },
          bananaSeedBalance: { increment: seedsEarned },
        },
      });

      return {
        xpEarned,
        seedsEarned,
        balances: this.toBalances(updated),
        alreadyClaimed: false,
        streakDays: updated.streakDays,
        previousStreakDays: streak.previousStreakDays,
        streakIncreased: streak.streakDays !== streak.previousStreakDays,
        streakBonus: streak.streakBonus,
      };
    });
    if (!result.alreadyClaimed) this.notifyLearnerProgress(userId);
    return result;
  }

  /**
   * Persist one play's correct/total for admin Content. Optional scores are
   * ignored (old clients); invalid values throw so the app can fix payloads.
   */
  async recordMiniGameScore(params: {
    userId: string;
    gameId: string;
    correctCount?: number | null;
    totalCount?: number | null;
    passed?: boolean | null;
    kind?: string;
    hintsUsed?: number | null;
    assisted?: boolean | null;
  }): Promise<void> {
    const correctCount = params.correctCount;
    const totalCount = params.totalCount;
    if (correctCount == null && totalCount == null) return;
    if (
      typeof correctCount !== 'number' ||
      typeof totalCount !== 'number' ||
      !Number.isInteger(correctCount) ||
      !Number.isInteger(totalCount) ||
      correctCount < 0 ||
      totalCount <= 0 ||
      correctCount > totalCount
    ) {
      throw new BadRequestException(
        'correctCount/totalCount must be integers with 0 ≤ correctCount ≤ totalCount and totalCount > 0',
      );
    }

    const gameId =
      canonicalFoundationV7RewardId(params.gameId) ?? params.gameId;
    const kind = params.kind ?? inferMiniGameScoreKind(gameId);

    await this.prisma.miniGameScoreAttempt.create({
      data: {
        userId: params.userId,
        gameId,
        kind,
        correctCount,
        totalCount,
        passed:
          params.passed == null
            ? null
            : Boolean(params.passed),
        hintsUsed: params.hintsUsed ?? null,
        assisted: params.assisted ?? null,
      },
    });
  }

  /** Record a qualifying play day for streak (mini-games, etc.). */
  async recordStreakActivity(userId: string): Promise<{
    streakDays: number;
    previousStreakDays: number;
    streakIncreased: boolean;
    streakBonus?: StreakBonus;
  }> {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
      const local = getUserLocalTime(user.timezone);
      const todayKey = local.dateKey;
      const streak = await this.applyStreakAndMilestone(tx, user, todayKey);

      await tx.user.update({
        where: { id: userId },
        data: {
          ...streak.userUpdate,
          ...(streak.milestoneSeeds > 0
            ? { bananaSeedBalance: { increment: streak.milestoneSeeds } }
            : {}),
        },
      });

      return {
        streakDays: streak.streakDays,
        previousStreakDays: streak.previousStreakDays,
        streakIncreased: streak.streakDays !== streak.previousStreakDays,
        streakBonus: streak.streakBonus,
      };
    });
  }

  toBalances(user: User): UserBalances {
    return {
      bananas: user.bananaBalance,
      xp: user.xpBalance,
      seeds: user.bananaSeedBalance,
    };
  }

  private async recordTransaction(
    tx: Prisma.TransactionClient,
    params: {
      userId: string;
      currency: Currency;
      amount: number;
      source: string;
      referenceId?: string;
      freeAmount?: number;
    },
  ) {
    await tx.economyTransaction.create({
      data: {
        userId: params.userId,
        currency: params.currency,
        amount: params.amount,
        source: params.source,
        referenceId: params.referenceId,
        ...(params.freeAmount != null ? { freeAmount: params.freeAmount } : {}),
      },
    });
  }
}
