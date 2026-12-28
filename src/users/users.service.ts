import type { ClientInfo } from '../common/client-info';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { User, Prisma } from '@prisma/client';
import { EconomyService } from '../economy/economy.service';
import { getUserLocalTime, isSameDateKey } from '../common/timezone.util';
import {
  placementRetestStatus,
} from '../placement/placement.access';
import { NameSpeechService } from '../tts/name-speech.service';
import { FirebaseAdminService } from '../firebase/firebase-admin.service';
import { FcmService } from '../notifications/fcm.service';
import { signupBananaBonusPayload } from '../notifications/notification-templates';
import {
  earlyBirdPayload,
  subscriptionPayload,
} from '../subscriptions/subscriptions.service';
import {
  canCreateLiveTalkRoom,
  hostLevelOf,
} from '../live-talk/live-talk.rules';
import { PrismaService } from '../prisma/prisma.service';
import {
  avatarMembership,
  avatarSeedCost,
  avatarMinPerfectStars,
  canUseMemberAvatar,
  FREE_AVATAR_IDS,
  isGrantOnlyAvatar,
  isKnownAvatarId,
} from './avatar-catalog';
import {
  AcquisitionSourceSurveyDto,
  CompleteOnboardingDto,
  DemographicsSurveyDto,
  EnglishLevelSurveyDto,
  UpsertUserDto,
} from './dto/users.dto';
import { parsePerfectStarKeys, perfectStarKey } from './perfect-stars';
import {
  normalizePlacementResultPayload,
  placementBandFromResult,
} from '../placement/placement-band';
import {
  PlacementRank,
  placementRankFor,
  placementRankScore,
  placementRankScoreFromResult,
  showsPlacementRank,
} from './placement-rank';

const PLACEMENT_RANK_CACHE_MS = 10 * 60 * 1000;

export type SelfReportedEnglishLevel =
  | 'beginner'
  | 'elementary'
  | 'intermediate'
  | 'advanced';

export type AcquisitionSource =
  | 'tiktok'
  | 'facebook'
  | 'instagram'
  | 'threads'
  | 'friend_line'
  | 'google'
  | 'app_store'
  | 'other'
  | 'skipped';

export type AcquisitionDetail =
  | 'ad'
  | 'creator'
  | 'friend_share'
  | 'organic'
  | 'other';

const SELF_REPORTED_ENGLISH_LEVELS = new Set<SelfReportedEnglishLevel>([
  'beginner',
  'elementary',
  'intermediate',
  'advanced',
]);

const ACQUISITION_SOURCES = new Set<AcquisitionSource>([
  'tiktok',
  'facebook',
  'instagram',
  'threads',
  'friend_line',
  'google',
  'app_store',
  'other',
  'skipped',
]);

const ACQUISITION_DETAILS = new Set<AcquisitionDetail>([
  'ad',
  'creator',
  'friend_share',
  'organic',
  'other',
]);

const SOCIAL_ACQUISITION_SOURCES = new Set<AcquisitionSource>([
  'tiktok',
  'facebook',
  'instagram',
  'threads',
]);

type SurveyGender = 'female' | 'male' | 'prefer_not_say';
type SurveyAgeRange = 'under_18' | '18_24' | '25_34' | '35_44' | '45_plus';

const SURVEY_GENDERS = new Set<SurveyGender>([
  'female',
  'male',
  'prefer_not_say',
]);

const SURVEY_AGE_RANGES = new Set<SurveyAgeRange>([
  'under_18',
  '18_24',
  '25_34',
  '35_44',
  '45_plus',
]);

export interface UserProfileResponse {
  anonymousId: string;
  displayName: string;
  onboardingCompleted: boolean;
  bananaBalance: number;
  /** Daily free pool remaining (capped). Spends before accumulated bananas. */
  freeBananaBalance: number;
  /** Rewarded-ad test arm. Null when the learner is not in the test. */
  adsBananaArm: 'A' | 'B' | null;
  /** Rewarded-ad banana credits left today. 0 unless the arm is B. */
  rewardedAdsRemaining: number;
  xpBalance: number;
  bananaSeedBalance: number;
  streakDays: number;
  /** Lifetime Daily Speak completions (once per local day). */
  dailySpeakCount: number;
  dailyUsedToday: boolean;
  timezone: string;
  unlockedAvatarIds: string[];
  /** Selected avatar; null when the user never picked one on the server. */
  avatarId: string | null;
  /** Gem Shop streak shields owned. */
  streakShieldCount: number;
  /** Gem Shop streak revivals owned (inventory; redeem UI later). */
  streakRevivalCount: number;
  /** Unlocked alternate app icon ids (classic is always free). */
  unlockedAppIconIds: string[];
  /** Active app icon id; null means classic. */
  activeAppIconId: string | null;
  lessonTeachingLanguage: 'thai' | 'english';
  contentLocale: 'th' | 'en';
  email?: string | null;
  isGuest?: boolean;
  linkedProviders?: ('google' | 'apple')[];
  /**
   * Self-reported English level from onboarding survey:
   * beginner | elementary | intermediate | advanced
   */
  selfReportedEnglishLevel?: string | null;
  /**
   * How the learner found Banana English:
   * tiktok | facebook | instagram | threads | friend_line | google | app_store | other | skipped
   */
  acquisitionSource?: string | null;
  /** Social follow-up: ad | creator | friend_share | organic | other */
  acquisitionDetail?: string | null;
  /** Onboarding demographics: female | male | prefer_not_say */
  surveyGender?: string | null;
  /** Onboarding age band: under_18 | 18_24 | 25_34 | 35_44 | 45_plus */
  surveyAgeRange?: string | null;
  /** Daily speaking reminder: morning | noon | evening. */
  reminderSlot?: 'morning' | 'noon' | 'evening' | null;
  placementResult?: unknown;
  placementEntryPathId?: string | null;
  placementEntryNodeId?: string | null;
  lastPlacementTestAt?: string | null;
  placementRetestAvailable?: boolean;
  placementRetestBananaCost?: number;
  placementRetestNextDateKey?: string | null;
  placementRetestDaysRemaining?: number;
  placementRetestCooldownDays?: number;
  authSessionId?: string | null;
  /** Banana Ticket sheet copy — kept in sync with economy env/defaults. */
  bananaTicket: {
    dailyDrop: number;
    maxBalance: number;
    missionCost: number;
    refillHours: number;
  };
  /** Next timed free banana; null while the free pool is full. */
  nextBananaRefillAt: string | null;
  /** Active plan. `expiresAt` is null on the free tier. */
  subscription: {
    tier: 'FREE' | 'PRO' | 'PRO_MAX';
    expiresAt: string | null;
  };
  /** Pro Max Early Bird reservation (final presale). */
  earlyBird: {
    reserved: boolean;
    reservedAt: string | null;
  };
  /** Legacy: mirrors liveTalkCanCreate for older app builds. */
  communityAdmin: boolean;
  /** Host+ / Official (or staging open-create) may open Live Talk rooms. */
  liveTalkCanCreate: boolean;
  /** none | trainee | host | official */
  liveTalkHostLevel: string;
  /** Free user already used the one Official Live Talk speak trial. */
  liveTalkOfficialSpeakTrialUsed: boolean;
  /** Avatars granted by events, rendered from URL in the app. */
  eventAvatars: Array<{
    id: string;
    imageUrl: string;
    nameTh: string;
    nameEn: string;
  }>;
}

export interface DebugRefillBananasByNameResponse {
  displayName: string;
  bananaBalance: number;
  credited: number;
}

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly economy: EconomyService,
    private readonly config: ConfigService,
    private readonly firebaseAdmin: FirebaseAdminService,
    @Optional() private readonly fcm?: FcmService,
    @Optional() private readonly nameSpeech?: NameSpeechService,
  ) {}

  async upsertProfile(user: User, dto: UpsertUserDto): Promise<UserProfileResponse> {
    let updated = user;

    if (
      dto.displayName ||
      dto.timezone ||
      dto.fcmToken ||
      dto.lessonTeachingLanguage ||
      dto.contentLocale ||
      dto.reminderSlot ||
      dto.placementEntryNodeId ||
      dto.placementEntryPathId
    ) {
      updated = await this.prisma.user.update({
        where: { id: user.id },
        data: {
          displayName: dto.displayName ?? undefined,
          timezone: dto.timezone ?? undefined,
          lessonTeachingLanguage: dto.lessonTeachingLanguage ?? undefined,
          contentLocale: dto.contentLocale ?? undefined,
          reminderSlot: dto.reminderSlot ?? undefined,
          placementEntryPathId: dto.placementEntryPathId ?? undefined,
          placementEntryNodeId: dto.placementEntryNodeId ?? undefined,
        } as Prisma.UserUpdateInput,
      });

      if (dto.displayName?.trim()) {
        this.nameSpeech?.prepareAhead(dto.displayName);
        await this.prisma.emojiSpeakEndlessWeeklyScore.updateMany({
          where: { userId: user.id },
          data: { displayName: dto.displayName.trim() },
        });
        await this.prisma.explainItTopicScore.updateMany({
          where: { userId: user.id },
          data: { displayName: dto.displayName.trim() },
        });
      }

      if (dto.fcmToken) {
        await this.prisma.userFcmToken.upsert({
          where: { token: dto.fcmToken },
          create: {
            userId: user.id,
            token: dto.fcmToken,
            platform: dto.platform,
          },
          update: {
            userId: user.id,
            platform: dto.platform,
          },
        });
      }
    }

    return this.getProfile(updated);
  }

  async syncProfile(user: User, client?: ClientInfo): Promise<UserProfileResponse> {
    const local = getUserLocalTime(user.timezone);
    let updated = await this.prisma.user.update({
      where: { id: user.id },
      data: {
        lastAppOpenDate: new Date(
          Date.UTC(
            Number(local.dateKey.slice(0, 4)),
            Number(local.dateKey.slice(5, 7)) - 1,
            Number(local.dateKey.slice(8, 10)),
          ),
        ),
      },
    });
    await this.recordActiveDay(user.id);

    updated = await this.economy.persistAdsBananaArm(updated, client);
    updated = await this.economy.maybeRefillFreeBananas(updated);
    updated = await this.economy.ensureOnboardingBonus(updated.id);
    // Signup-day bonus + push fire at 09:00 Asia/Bangkok (daily job).
    // Catch-up: if they open the app after 09:00 and cron missed them, credit + push once.
    const bangkokHour = getUserLocalTime('Asia/Bangkok').hour;
    if (bangkokHour >= 9) {
      const dayBonus = await this.economy.maybeCreditSignupDayBonus({
        ...updated,
        timezone: 'Asia/Bangkok',
      });
      updated = dayBonus.user;
      if (dayBonus.credited > 0 && this.fcm) {
        const tokens = await this.prisma.userFcmToken.findMany({
          where: { userId: updated.id },
          select: { token: true },
        });
        if (tokens.length > 0) {
          const invalid = await this.fcm.sendAndPersist({
            userId: updated.id,
            tokens: tokens.map((t) => t.token),
            payload: signupBananaBonusPayload(dayBonus.credited),
          });
          if (invalid.length > 0) {
            await this.prisma.userFcmToken.deleteMany({
              where: { token: { in: invalid } },
            });
          }
        }
      }
    }
    return this.withEventAvatars(updated);
  }

  async claimRewardedAd(user: User): Promise<UserProfileResponse> {
    const updated = await this.economy.claimRewardedAd(user.id);
    return this.withEventAvatars(updated);
  }

  async completeOnboarding(
    user: User,
    dto: CompleteOnboardingDto,
    client?: ClientInfo,
  ): Promise<UserProfileResponse> {
    if (dto.displayName) {
      const trimmed = dto.displayName.trim();
      this.nameSpeech?.prepareAhead(trimmed);
      await this.prisma.user.update({
        where: { id: user.id },
        data: { displayName: trimmed },
      });
      if (trimmed) {
        await this.prisma.emojiSpeakEndlessWeeklyScore.updateMany({
          where: { userId: user.id },
          data: { displayName: trimmed },
        });
        await this.prisma.explainItTopicScore.updateMany({
          where: { userId: user.id },
          data: { displayName: trimmed },
        });
      }
    }

    const updated = await this.economy.creditOnboardingBonus(user.id, client);
    return this.getProfile(updated);
  }

  async saveEnglishLevelSurvey(
    user: User,
    dto: EnglishLevelSurveyDto,
  ): Promise<UserProfileResponse> {
    if (!SELF_REPORTED_ENGLISH_LEVELS.has(dto.level)) {
      throw new BadRequestException('Invalid English level');
    }

    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { selfReportedEnglishLevel: dto.level },
    });
    return this.getProfile(updated);
  }

  async saveAcquisitionSourceSurvey(
    user: User,
    dto: AcquisitionSourceSurveyDto,
  ): Promise<UserProfileResponse> {
    if (!ACQUISITION_SOURCES.has(dto.source)) {
      throw new BadRequestException('Invalid acquisition source');
    }
    let detail: AcquisitionDetail | null = null;
    if (dto.detail != null) {
      if (!ACQUISITION_DETAILS.has(dto.detail)) {
        throw new BadRequestException('Invalid acquisition detail');
      }
      if (!SOCIAL_ACQUISITION_SOURCES.has(dto.source)) {
        throw new BadRequestException(
          'acquisition detail only allowed for social sources',
        );
      }
      detail = dto.detail;
    }

    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: {
        acquisitionSource: dto.source,
        acquisitionDetail: detail,
      },
    });
    return this.getProfile(updated);
  }

  async saveDemographicsSurvey(
    user: User,
    dto: DemographicsSurveyDto,
  ): Promise<UserProfileResponse> {
    if (!SURVEY_GENDERS.has(dto.gender as SurveyGender)) {
      throw new BadRequestException('Invalid survey gender');
    }
    if (!SURVEY_AGE_RANGES.has(dto.ageRange as SurveyAgeRange)) {
      throw new BadRequestException('Invalid survey age range');
    }

    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: {
        surveyGender: dto.gender,
        surveyAgeRange: dto.ageRange,
      },
    });
    return this.getProfile(updated);
  }

  /**
   * Permanently delete this learner: DB row (cascade) + Firebase Auth user.
   * Not a soft-disable / sign-out.
   */
  async deleteAccount(user: User): Promise<{ ok: true }> {
    const firebaseUid = user.firebaseUid?.trim() || null;
    await this.prisma.user.delete({ where: { id: user.id } });
    if (firebaseUid) {
      try {
        await this.firebaseAdmin.deleteAuthUser(firebaseUid);
      } catch (error) {
        // DB row is already gone — log and continue so the client can reset.
        this.logger.warn(
          `Account ${user.id} DB deleted but Firebase Auth cleanup failed: ${String(error).slice(0, 200)}`,
        );
      }
    }
    return { ok: true };
  }

  async refillBananasDebug(user: User): Promise<UserProfileResponse> {
    if (!this.isDebugEndpointsEnabled()) {
      throw new ForbiddenException('Debug endpoints are disabled');
    }

    const updated = await this.economy.creditDebugBananas(user.id);
    return this.getProfile(updated);
  }

  async refillBananasDebugByDisplayName(
    displayName: string,
  ): Promise<DebugRefillBananasByNameResponse> {
    if (!this.isDebugEndpointsEnabled()) {
      throw new ForbiddenException('Debug endpoints are disabled');
    }

    const trimmed = displayName.trim();
    if (!trimmed) {
      throw new BadRequestException('displayName is required');
    }

    const matches = await this.prisma.user.findMany({
      where: { displayName: trimmed },
    });

    if (matches.length === 0) {
      throw new NotFoundException(`No user found with displayName "${trimmed}"`);
    }
    if (matches.length > 1) {
      throw new ConflictException(
        `displayName "${trimmed}" matches ${matches.length} users — use a unique name`,
      );
    }

    const target = matches[0];
    const before = target.bananaBalance;
    const updated = await this.economy.creditDebugBananas(target.id);

    return {
      displayName: updated.displayName ?? trimmed,
      bananaBalance: updated.bananaBalance,
      credited: updated.bananaBalance - before,
    };
  }

  async resetStreakDebug(user: User): Promise<UserProfileResponse> {
    if (!this.isDebugEndpointsEnabled()) {
      throw new ForbiddenException('Debug endpoints are disabled');
    }

    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: {
        streakDays: 0,
        lastSessionDate: null,
        dailyMissionUsedDate: null,
        streakMilestonesClaimed: [],
      },
    });

    return this.getProfile(updated);
  }

  async resetProgressDebug(user: User): Promise<UserProfileResponse> {
    if (!this.isDebugEndpointsEnabled()) {
      throw new ForbiddenException('Debug endpoints are disabled');
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.userAchievement.deleteMany({ where: { userId: user.id } });
      await tx.userOutfit.deleteMany({ where: { userId: user.id } });
      await tx.userSession.deleteMany({ where: { userId: user.id } });
      return tx.user.update({
        where: { id: user.id },
        data: {
          streakDays: 0,
          lastSessionDate: null,
          dailyMissionUsedDate: null,
          streakMilestonesClaimed: [],
          longestStreakDays: 0,
          perfectVocabDrillCompleted: false,
          dailySpeakCount: 0,
        } as Prisma.UserUpdateInput,
      });
    });

    return this.getProfile(updated);
  }

  /** Clears today's Daily Speak claim so the banner / reward can be tested again. */
  async resetDailySpeakDebug(user: User): Promise<UserProfileResponse> {
    if (!this.isDebugEndpointsEnabled()) {
      throw new ForbiddenException('Debug endpoints are disabled');
    }

    const local = getUserLocalTime(user.timezone);
    const referenceId = `daily_speak:${local.dateKey}`;

    const deleted = await this.prisma.economyTransaction.deleteMany({
      where: {
        userId: user.id,
        source: 'daily_speak_reward',
        referenceId,
      },
    });

    let updated = user;
    const currentCount =
      (user as User & { dailySpeakCount?: number }).dailySpeakCount ?? 0;
    if (deleted.count > 0 && currentCount > 0) {
      updated = await this.prisma.user.update({
        where: { id: user.id },
        data: { dailySpeakCount: { decrement: 1 } } as Prisma.UserUpdateInput,
      });
    }

    return this.getProfile(updated);
  }

  /** Clears the 30-day Level Test cooldown so a paid retest can start again. */
  async resetPlacementRetestDebug(user: User): Promise<UserProfileResponse> {
    if (!this.isDebugEndpointsEnabled()) {
      throw new ForbiddenException('Debug endpoints are disabled');
    }

    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { lastPlacementTestAt: null } as Prisma.UserUpdateInput,
    });

    return this.getProfile(updated);
  }

  async listPerfectStars(userId: string): Promise<{ count: number; keys: string[] }> {
    const rows = await this.prisma.userPerfectStar.findMany({
      where: { userId },
      select: { game: true, poolId: true },
      orderBy: { createdAt: 'asc' },
    });
    return { count: rows.length, keys: rows.map(perfectStarKey) };
  }

  async addPerfectStars(
    userId: string,
    rawKeys: unknown,
  ): Promise<{ count: number; keys: string[] }> {
    const stars = parsePerfectStarKeys(rawKeys);
    if (stars.length > 0) {
      await this.prisma.userPerfectStar.createMany({
        data: stars.map((s) => ({ userId, game: s.game, poolId: s.poolId })),
        skipDuplicates: true,
      });
    }
    return this.listPerfectStars(userId);
  }

  async getPlacementRank(user: User): Promise<{ rank: PlacementRank | null }> {
    const placementResult = (user as User & { placementResult?: unknown })
      .placementResult;
    if (!showsPlacementRank(placementBandFromResult(placementResult))) {
      return { rank: null };
    }
    const myScore = placementRankScoreFromResult(placementResult);
    if (myScore === null) return { rank: null };
    const scores = await this.placementRankScores();
    return { rank: placementRankFor(scores, myScore) };
  }

  private placementScoresCache: { at: number; scores: number[] } | null = null;

  private async placementRankScores(): Promise<number[]> {
    const cached = this.placementScoresCache;
    if (cached && Date.now() - cached.at < PLACEMENT_RANK_CACHE_MS) {
      return cached.scores;
    }
    const rows = await this.prisma.$queryRaw<
      Array<{ band: string | null; points: number | null }>
    >`
      SELECT
        CASE
          WHEN "placementResult"->>'publicResult' = 'Seed+'
            AND COALESCE(
              substring("placementResult"->>'questionVersion' from '^placement-q-v([0-9]+)')::int,
              0
            ) < 3
          THEN 'Seed++'
          ELSE "placementResult"->>'publicResult'
        END AS band,
        COALESCE((
          SELECT SUM((q->>'score')::int)
          FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof("placementResult"->'questionResults') = 'array'
              THEN "placementResult"->'questionResults'
              ELSE '[]'::jsonb END
          ) AS q
          WHERE q->>'score' IN ('0', '1', '2')
        ), 0)::int AS points
      FROM "User"
      WHERE "placementResult" IS NOT NULL
        AND jsonb_typeof("placementResult") = 'object'
    `;
    const scores = rows
      .map((r) => placementRankScore(r.band?.trim() || null, Number(r.points ?? 0)))
      .sort((a, b) => a - b);
    this.placementScoresCache = { at: Date.now(), scores };
    return scores;
  }

  async unlockAvatar(
    user: User,
    avatarId: string,
    perfectMinigameStars = 0,
  ): Promise<UserProfileResponse> {
    const id = avatarId.trim();
    if (!isKnownAvatarId(id)) {
      throw new BadRequestException('Unknown avatar');
    }
    if (isGrantOnlyAvatar(id)) {
      throw new BadRequestException('Avatar is grant-only');
    }

    if (avatarMembership(id)) return this.selectAvatar(user, id);

    const cost = avatarSeedCost(id);
    const minPerfectStars = avatarMinPerfectStars(id);
    const alreadyUnlocked =
      (FREE_AVATAR_IDS as readonly string[]).includes(id) ||
      user.unlockedAvatarIds.includes(id);

    if (alreadyUnlocked) {
      if (cost <= 0 && !user.unlockedAvatarIds.includes(id)) {
        const updated = await this.prisma.user.update({
          where: { id: user.id },
          data: {
            unlockedAvatarIds: {
              set: [...new Set([...user.unlockedAvatarIds, id])],
            },
            avatarId: id,
          },
        });
        return this.getProfile(updated);
      }
      const updated = await this.prisma.user.update({
        where: { id: user.id },
        data: { avatarId: id },
      });
      return this.getProfile(updated);
    }

    if (cost <= 0) {
      const updated = await this.prisma.user.update({
        where: { id: user.id },
        data: {
          unlockedAvatarIds: {
            set: [...new Set([...user.unlockedAvatarIds, id])],
          },
          avatarId: id,
        },
      });
      return this.getProfile(updated);
    }

    if (minPerfectStars > 0) {
      const stored = await this.prisma.userPerfectStar.count({
        where: { userId: user.id },
      });
      // Apps before Perfect Star sync only report a local count.
      const stars = stored > 0 ? stored : perfectMinigameStars;
      if (stars < minPerfectStars) {
        throw new BadRequestException('Not enough Perfect Stars');
      }
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const current = await tx.user.findUniqueOrThrow({
        where: { id: user.id },
      });
      if (current.unlockedAvatarIds.includes(id)) {
        return current;
      }
      if (current.bananaSeedBalance < cost) {
        throw new BadRequestException('Insufficient banana seed balance');
      }

      await tx.economyTransaction.create({
        data: {
          userId: user.id,
          currency: 'BANANA_SEED',
          amount: -cost,
          source: 'avatar_unlock',
          referenceId: `avatar:${id}`,
        },
      });

      return tx.user.update({
        where: { id: user.id },
        data: {
          bananaSeedBalance: { decrement: cost },
          unlockedAvatarIds: {
            set: [...new Set([...current.unlockedAvatarIds, id])],
          },
          avatarId: id,
        },
      });
    });

    return this.getProfile(updated);
  }

  async selectAvatar(user: User, avatarId: string): Promise<UserProfileResponse> {
    const id = avatarId.trim();
    const eventUnlocked = user.unlockedAvatarIds.includes(id);
    if (!isKnownAvatarId(id)) {
      if (!eventUnlocked) {
        throw new BadRequestException('Unknown avatar');
      }
      const updated = await this.prisma.user.update({
        where: { id: user.id },
        data: { avatarId: id },
      });
      return this.getProfile(updated);
    }
    const membership = avatarMembership(id);
    if (!canUseMemberAvatar(id, subscriptionPayload(user).tier)) {
      throw new BadRequestException('Subscription required for avatar');
    }
    const unlocked = !!membership ||
      (FREE_AVATAR_IDS as readonly string[]).includes(id) ||
      user.unlockedAvatarIds.includes(id);
    if (!unlocked) {
      throw new BadRequestException('Avatar is locked');
    }
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { avatarId: id },
    });
    return this.getProfile(updated);
  }

  private isDebugEndpointsEnabled(): boolean {
    return (
      this.config.get<string>('NODE_ENV') !== 'production' ||
      this.config.get<string>('ENABLE_DEBUG_ENDPOINTS') === 'true'
    );
  }

  private async recordActiveDay(userId: string): Promise<void> {
    const now = new Date();
    const day = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    try {
      await this.prisma.userActiveDay.createMany({
        data: [{ userId, day }],
        skipDuplicates: true,
      });
    } catch {
      // DAU tracking must not fail app open.
    }
  }

  async incrementSpokenCount(userId: string, by = 1): Promise<void> {
    if (by <= 0) return;
    const now = new Date();
    const day = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { spokenCount: { increment: by } },
      }),
      this.prisma.userSpokenDay.upsert({
        where: { userId_day: { userId, day } },
        create: { userId, day, count: by },
        update: { count: { increment: by } },
      }),
    ]);
  }

  async updateDisplayName(userId: string, displayName: string) {
    const trimmed = displayName.trim();
    if (!trimmed) return;
    if (trimmed.length > 16) {
      throw new BadRequestException('displayName must be at most 16 characters');
    }
    // Intro path already sanitizes; still reject empty after trim.
    this.nameSpeech?.prepareAhead(trimmed);
    await this.prisma.user.update({
      where: { id: userId },
      data: { displayName: trimmed },
    });
    await this.prisma.emojiSpeakEndlessWeeklyScore.updateMany({
      where: { userId },
      data: { displayName: trimmed },
    });
    await this.prisma.explainItTopicScore.updateMany({
      where: { userId },
      data: { displayName: trimmed },
    });
    await this.prisma.eventLeaderboard.updateMany({
      where: { userId },
      data: { displayName: trimmed },
    });
  }

  async getFreeTalkMemories(userId: string): Promise<string[]> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { freeTalkMemories: true },
    });
    return (user?.freeTalkMemories ?? []).slice(0, 5);
  }

  async setFreeTalkMemories(userId: string, memories: string[]): Promise<void> {
    const cleaned = memories
      .map((m) => m.trim())
      .filter(Boolean)
      .slice(0, 5);
    await this.prisma.user.update({
      where: { id: userId },
      data: { freeTalkMemories: cleaned },
    });
  }

  getProfile(user: User): UserProfileResponse {
    const local = getUserLocalTime(user.timezone);
    const unlockedAvatarIds = [
      ...new Set([...FREE_AVATAR_IDS, ...user.unlockedAvatarIds]),
    ];
    const rawLang = (user as User & { lessonTeachingLanguage?: string })
      .lessonTeachingLanguage;
    const lessonTeachingLanguage =
      rawLang === 'english' ? 'english' : 'thai';
    const rawLevel = (user as User & { selfReportedEnglishLevel?: string | null })
      .selfReportedEnglishLevel;
    const selfReportedEnglishLevel =
      rawLevel && SELF_REPORTED_ENGLISH_LEVELS.has(rawLevel as SelfReportedEnglishLevel)
        ? rawLevel
        : null;
    const rawAcquisition = (
      user as User & { acquisitionSource?: string | null }
    ).acquisitionSource;
    const acquisitionSource =
      rawAcquisition && ACQUISITION_SOURCES.has(rawAcquisition as AcquisitionSource)
        ? rawAcquisition
        : null;
    const rawDetail = (
      user as User & { acquisitionDetail?: string | null }
    ).acquisitionDetail;
    const acquisitionDetail =
      rawDetail && ACQUISITION_DETAILS.has(rawDetail as AcquisitionDetail)
        ? rawDetail
        : null;
    const rawGender = (user as User & { surveyGender?: string | null })
      .surveyGender;
    const surveyGender =
      rawGender && SURVEY_GENDERS.has(rawGender as SurveyGender)
        ? rawGender
        : null;
    const rawAge = (user as User & { surveyAgeRange?: string | null })
      .surveyAgeRange;
    const surveyAgeRange =
      rawAge && SURVEY_AGE_RANGES.has(rawAge as SurveyAgeRange) ? rawAge : null;
    const placementUser = user as User & { lastPlacementTestAt?: Date | null };
    const retest = placementRetestStatus(placementUser);
    const hostLevel = hostLevelOf(
      user as User & { hostLevel?: string | null },
    );
    const liveTalkCanCreate = canCreateLiveTalkRoom({ hostLevel });
    return {
      anonymousId: user.anonymousId,
      displayName: user.displayName ?? 'เพื่อน',
      onboardingCompleted: user.onboardingCompleted,
      bananaBalance: user.bananaBalance,
      freeBananaBalance: user.freeBananaBalance,
      adsBananaArm: this.economy.adsBananaArm(user),
      rewardedAdsRemaining: this.economy.rewardedAdsLeft(user),
      xpBalance: user.xpBalance,
      bananaSeedBalance: user.bananaSeedBalance,
      streakDays: user.streakDays,
      dailySpeakCount:
        (user as User & { dailySpeakCount?: number }).dailySpeakCount ?? 0,
      dailyUsedToday: isSameDateKey(user.dailyMissionUsedDate, local.dateKey),
      timezone: user.timezone,
      unlockedAvatarIds,
      avatarId: user.avatarId?.trim() || null,
      streakShieldCount:
        (user as User & { streakShieldCount?: number }).streakShieldCount ?? 0,
      streakRevivalCount:
        (user as User & { streakRevivalCount?: number }).streakRevivalCount ?? 0,
      unlockedAppIconIds: [
        ...new Set(
          ((user as User & { unlockedAppIconIds?: string[] })
            .unlockedAppIconIds ?? [])
            .map((id) => id.trim())
            .filter(Boolean),
        ),
      ],
      activeAppIconId:
        (user as User & { activeAppIconId?: string | null }).activeAppIconId
          ?.trim() || null,
      lessonTeachingLanguage,
      contentLocale:
        (user as User & { contentLocale?: string }).contentLocale === 'en'
          ? 'en'
          : 'th',
      selfReportedEnglishLevel,
      acquisitionSource,
      acquisitionDetail,
      surveyGender,
      surveyAgeRange,
      reminderSlot:
        user.reminderSlot === 'morning' ||
        user.reminderSlot === 'noon' ||
        user.reminderSlot === 'evening'
          ? user.reminderSlot
          : null,
      placementResult:
        normalizePlacementResultPayload(
          (user as User & { placementResult?: unknown }).placementResult ?? null,
        ),
      placementEntryPathId:
        (user as User & { placementEntryPathId?: string | null })
          .placementEntryPathId ?? null,
      placementEntryNodeId:
        (user as User & { placementEntryNodeId?: string | null })
          .placementEntryNodeId ?? null,
      lastPlacementTestAt: placementUser.lastPlacementTestAt?.toISOString() ?? null,
      authSessionId:
        (user as User & { authSessionId?: string | null }).authSessionId ?? null,
      placementRetestAvailable: retest.available,
      placementRetestBananaCost: retest.bananaCost,
      placementRetestNextDateKey: retest.nextAvailableDateKey,
      placementRetestDaysRemaining: retest.daysRemaining,
      placementRetestCooldownDays: retest.cooldownDays,
      email: user.email,
      bananaTicket: this.economy.ticketRules(user),
      nextBananaRefillAt: this.economy.nextBananaRefillAt(user)?.toISOString() ?? null,
      subscription: subscriptionPayload(user),
      earlyBird: earlyBirdPayload(user),
      communityAdmin: liveTalkCanCreate,
      liveTalkCanCreate,
      liveTalkHostLevel: hostLevel,
      liveTalkOfficialSpeakTrialUsed:
        (user as User & { liveTalkOfficialSpeakTrialUsed?: boolean })
          .liveTalkOfficialSpeakTrialUsed === true,
      eventAvatars: [],
    };
  }

  private async withEventAvatars(user: User): Promise<UserProfileResponse> {
    const profile = this.getProfile(user);
    try {
      const grants = await this.prisma.eventRewardGrant.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: 'desc' },
      });
      const seen = new Set<string>();
      const eventAvatars: UserProfileResponse['eventAvatars'] = [];
      for (const grant of grants) {
        if (seen.has(grant.avatarId) || !grant.avatarImageUrl) continue;
        seen.add(grant.avatarId);
        eventAvatars.push({
          id: grant.avatarId,
          imageUrl: grant.avatarImageUrl,
          nameTh: grant.nameTh,
          nameEn: grant.nameEn,
        });
      }
      return { ...profile, eventAvatars };
    } catch {
      return profile;
    }
  }
}
