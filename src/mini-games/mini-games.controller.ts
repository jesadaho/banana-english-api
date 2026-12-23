import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { User } from '@prisma/client';
import { EconomyService } from '../economy/economy.service';
import { AnonymousUserGuard } from '../users/anonymous-user.guard';
import { EmojiSpeakEndlessLeaderboardService } from './emoji-speak-endless-leaderboard.service';
import { WordCardsLeaderboardService } from './word-cards-leaderboard.service';
import { EndlessScoreDto } from './dto/endless-score.dto';
import { DescribeItEvaluateService, type DescribeItEvalTier } from './describe-it-evaluate.service';
import { EvaluateDescribeItDto } from './dto/evaluate-describe-it.dto';
import { EvaluateExplainItDto } from './dto/evaluate-explain-it.dto';
import { EvaluateSpeakChallengeDto } from './dto/evaluate-speak-challenge.dto';
import { EvaluateStoryBuilderDto } from './dto/evaluate-story-builder.dto';
import {
  SpeakChallengeEvaluateService,
  type SpeakChallengeEvalTier,
} from './speak-challenge-evaluate.service';
import {
  ExplainItEvaluateService,
  type ExplainItEvalResult,
} from './explain-it-evaluate.service';
import {
  StoryBuilderEvaluateService,
  type StoryBuilderEvalTier,
} from './story-builder-evaluate.service';
import { isFoundationPathRewardGameId } from '../learn-path/foundation-v2-path.data';
import { isFoundationV6RewardGameId } from '../learn-path/foundation-v6-path.data';
import { isStoryTalkId } from '../learn-path/story-talk.path';
import { RecentLearnersService } from '../recent-learners/recent-learners.service';
import { isPhonicsNodeId, PhonicsService } from '../phonics/phonics.service';
import { EmojiSpeakService } from '../emoji-speak/emoji-speak.service';
import {
  canonicalFoundationV7RewardId,
  isFoundationV7EmojiPool,
  listenDrillPoolById,
  wordCardsPoolById,
} from '../learn-path/foundation-v7-path.data';
import { withListenDrillAudio } from '../learn-path/listen-drill.audio';
import {
  isNewWordsPoolId,
  isValidNewWordsPack,
  newWordsPoolById,
} from '../new-words/new-words.data';
import { dealListenUpItems, listenUpPoolById, isValidListenUpPack } from '../listen-up/listen-up.data';
import { isValidStoryBitesPack, storyBitesPoolById } from '../story-bites/story-bites.data';
import { describeItImageUrl } from '../describe-it/describe-it.data';
import { readMiniGameScoreBody, type MiniGameScoreBody } from '../economy/mini-game-score';
import {
  dealInfoTaskItems,
  infoTaskPoolById,
  isValidInfoTaskPack,
} from '../info-task/info-task.data';

type AuthedRequest = { user: User };

/** Allowed mini-game ids that can claim lesson-sized rewards once. */
const ALLOWED_MINI_GAME_IDS = new Set([
  'game_explain_it',
  'game_time_hop',
  'emoji_speak_first_contact',
  'speak_challenge_ee_everyday_life_1',
  'speak_challenge_ee_about_me_social',
  'speak_challenge_ee_about_me_weather',
  'speak_challenge_ee_everyday_life_hotel',
  'speak_challenge_ee_everyday_life_pharmacy',
  'speak_challenge_ee_everyday_life_survival',
  'speak_challenge_ee_stories_last_weekend',
  'speak_challenge_ee_stories_vacation',
  'speak_challenge_ee_stories_school',
  'speak_challenge_ee_stories_birthday',
  'speak_challenge_ee_stories_last_night',
  'word_choice_ee_about_me_describe',
  'word_choice_ee_around_town_compare',
  'word_choice_ee_stories_yesterday',
  'word_choice_ee_stories_first_time',
  'story_builder_ee_stories_birthday',
  'story_builder_ee_stories_funny',
  'story_builder_ee_stories_favorite',
  'whats_happen_ee_stories_bad_day',
]);

function isAllowedMiniGameId(gameId: string): boolean {
  if (canonicalFoundationV7RewardId(gameId)) return true;
  if (ALLOWED_MINI_GAME_IDS.has(gameId)) return true;
  if (isPhonicsNodeId(gameId)) return true;
  if (isFoundationV6RewardGameId(gameId)) return true;
  // Foundation path: only IDs that exist on the foundation-v2 catalog.
  return isFoundationPathRewardGameId(gameId);
}

const EMOJI_SPEAK_BANANA_COST = 1;
const NEW_WORDS_BANANA_COST = 1;
const LISTEN_UP_BANANA_COST = 1;
const LISTEN_DRILL_BANANA_COST = 1;
const TIME_HOP_BANANA_COST = 1;
const STORY_BITES_BANANA_COST = 1;
const INFO_TASK_BANANA_COST = 1;
const WORD_CARDS_BANANA_COST = 1;

/** Foundation path Emoji Speak packs charge bananas; Games tab packs are free. */
function isFoundationPathEmojiSpeak(poolOrGameId: string): boolean {
  if (isFoundationV7EmojiPool(poolOrGameId)) return true;
  if (poolOrGameId.startsWith('fnd_v2_') || poolOrGameId.startsWith('fnd_v6_')) return true;
  if (isFoundationPathRewardGameId(poolOrGameId)) return true;
  if (isFoundationPathRewardGameId(`emoji_speak:${poolOrGameId}`)) return true;
  return false;
}

/** Chapter review packs charge bananas; Games hub packs stay free. */
function isFoundationPathWordCards(poolOrGameId: string): boolean {
  const id = poolOrGameId.trim();
  if (!id) return false;
  if (wordCardsPoolById(id)) return true;
  const bare = id.startsWith('word_cards:') ? id.slice('word_cards:'.length) : id;
  return Boolean(wordCardsPoolById(bare));
}

@Controller('mini-games')
@UseGuards(AnonymousUserGuard)
export class MiniGamesController {
  constructor(
    private readonly economy: EconomyService,
    private readonly speakChallengeEval: SpeakChallengeEvaluateService,
    private readonly describeItEval: DescribeItEvaluateService,
    private readonly explainItEval: ExplainItEvaluateService,
    private readonly storyBuilderEval: StoryBuilderEvaluateService,
    private readonly endlessLeaderboard: EmojiSpeakEndlessLeaderboardService,
    private readonly recentLearners: RecentLearnersService,
    private readonly phonics: PhonicsService,
    private readonly emojiSpeak: EmojiSpeakService,
    private readonly wordCardsLeaderboard: WordCardsLeaderboardService,
  ) {}

  @Get(':gameId/recent-learners')
  async getRecentLearners(
    @Req() req: AuthedRequest,
    @Param('gameId') gameId: string,
  ) {
    return this.recentLearners.getRecent('minigame', gameId, req.user.id);
  }

  @Post('record-streak')
  async recordStreak(@Req() req: AuthedRequest) {
    return this.economy.recordStreakActivity(req.user.id);
  }

  @Get('emoji-speak/progress-catalog')
  emojiSpeakProgressCatalog() {
    return this.emojiSpeak.progressCatalog();
  }

  @Get('emoji-speak/:poolId/deal')
  dealEmojiSpeakPack(@Param('poolId') poolId: string) {
    const id = poolId?.trim();
    if (!id) throw new BadRequestException('poolId is required');
    return this.emojiSpeak.dealForPool(id);
  }

  /** Word Cards review: every New Words + Emoji Speak word of the chapter. */
  @Get('word-cards/:poolId/deal')
  dealWordCardsPack(@Param('poolId') poolId: string) {
    const id = poolId?.trim();
    const pool = id ? wordCardsPoolById(id) : undefined;
    if (!pool) throw new BadRequestException(`Unknown Word Cards pack: ${id}`);
    return { poolId: id, chapterId: pool.chapterId, items: pool.items };
  }

  /** Listen Up (easy) chapter drill: free, sentences from the chapter + its conversation. */
  @Get('listen-drill/:poolId/deal')
  dealListenDrillPack(@Param('poolId') poolId: string) {
    const id = poolId?.trim();
    const pool = id ? listenDrillPoolById(id) : undefined;
    if (!pool) throw new BadRequestException(`Unknown Listen Up drill: ${id}`);
    return {
      poolId: id,
      chapterId: pool.chapterId,
      items: withListenDrillAudio(pool.chapterId, pool.items),
    };
  }

  /** Time Hop (Games hub): 1 banana per round. */
  @Post('time-hop/start')
  async startTimeHop(@Req() req: AuthedRequest) {
    const spendRef = randomUUID();
    await this.economy.spendBananas(
      req.user.id,
      TIME_HOP_BANANA_COST,
      spendRef,
      'time_hop_start',
    );
    try {
      await this.recentLearners.markActivity(
        req.user.id,
        'minigame',
        'game_time_hop',
      );
    } catch (error) {
      await this.economy.refundBananas(
        req.user.id,
        TIME_HOP_BANANA_COST,
        spendRef,
        'time_hop_start_refund',
      );
      throw error;
    }
    return { ok: true, bananaCost: TIME_HOP_BANANA_COST };
  }

  /** Listen Up (easy): 1 banana every start, including path replay. */
  @Post('listen-drill/:poolId/start')
  async startListenDrill(@Req() req: AuthedRequest, @Param('poolId') poolId: string) {
    const id = poolId?.trim();
    if (!id || !listenDrillPoolById(id)) {
      throw new BadRequestException(`Unknown Listen Up drill: ${id}`);
    }
    const result = await this.chargeFirstPlay(
      req.user.id,
      id,
      LISTEN_DRILL_BANANA_COST,
      'listen_drill_start',
    );
    // Session-volume ping for every open (free replay included).
    await this.economy.logPlayActivity(req.user.id, 'listen_drill_play', id);
    return result;
  }

  /** Path review costs 1 banana every start, including replay. Hub packs stay free. */
  @Post('word-cards/:poolId/start')
  async startWordCardsPack(
    @Req() req: AuthedRequest,
    @Param('poolId') poolId: string,
  ) {
    const id = poolId?.trim();
    if (!id) throw new BadRequestException('poolId is required');
    const bananaCost = isFoundationPathWordCards(id) ? WORD_CARDS_BANANA_COST : 0;
    const spendRef = bananaCost > 0 ? randomUUID() : null;
    if (bananaCost > 0 && spendRef) {
      await this.economy.spendBananas(
        req.user.id,
        bananaCost,
        spendRef,
        'word_cards_start',
      );
    }
    try {
      await this.recentLearners.markActivity(req.user.id, 'minigame', id);
    } catch (error) {
      if (bananaCost > 0 && spendRef) {
        await this.economy.refundBananas(
          req.user.id,
          bananaCost,
          spendRef,
          'word_cards_start_refund',
        );
      }
      throw error;
    }
    return { ok: true, bananaCost };
  }

  /** Session-volume ping for every Word Cards pack open (free or paid). */
  @Post('word-cards/:poolId/play')
  async recordWordCardsPlay(
    @Req() req: AuthedRequest,
    @Param('poolId') poolId: string,
  ) {
    const id = poolId?.trim();
    if (!id) throw new BadRequestException('poolId is required');
    await this.economy.logPlayActivity(req.user.id, 'word_cards_play', id);
    await this.recentLearners.markActivity(req.user.id, 'minigame', id);
    return { ok: true };
  }

  @Get('info-task/:poolId/deal')
  dealInfoTaskPack(@Param('poolId') poolId: string) {
    const id = poolId?.trim();
    if (!id) throw new BadRequestException('poolId is required');
    const pool = infoTaskPoolById(id);
    if (!isValidInfoTaskPack(pool)) {
      throw new BadRequestException(`Unknown info-task pool: ${id}`);
    }
    return {
      poolId: id,
      title: pool!.title,
      introTh: pool!.introTh ?? null,
      items: dealInfoTaskItems(id),
    };
  }

  /** Server-side New Words pack so new path content ships without an app build. */
  @Get('new-words/:poolId/deal')
  dealNewWordsPack(@Param('poolId') poolId: string) {
    const id = poolId?.trim();
    const pool = id ? newWordsPoolById(id) : undefined;
    if (!pool || !isValidNewWordsPack(pool)) {
      throw new BadRequestException(`Unknown New Words pack: ${id}`);
    }
    return { poolId: id, title: pool.title, items: pool.items, layout: pool.layout, note: pool.note, example: pool.example, levelStyle: pool.levelStyle };
  }

  @Get('listen-up/:poolId/deal')
  dealListenUpPack(@Param('poolId') poolId: string) {
    const id = poolId?.trim();
    const pool = id ? listenUpPoolById(id) : undefined;
    if (!pool || !isValidListenUpPack(pool)) {
      throw new BadRequestException(`Unknown Listen Up pack: ${id}`);
    }
    return {
      poolId: id,
      titleEn: pool.titleEn,
      titleTh: pool.titleTh,
      items: dealListenUpItems(id),
    };
  }

  @Get('story-bites/:poolId/deal')
  dealStoryBitesPack(@Param('poolId') poolId: string) {
    const id = poolId?.trim();
    const pool = id ? storyBitesPoolById(id) : undefined;
    if (!pool || !isValidStoryBitesPack(pool)) {
      throw new BadRequestException(`Unknown Story Bites pack: ${id}`);
    }
    return {
      ...pool,
      poolId: id,
      imageUrl: pool.imagePath ? describeItImageUrl(pool.imagePath) : null,
    };
  }

  /** Every start costs 1 banana, including path replay. */
  @Post('listen-up/:poolId/start')
  startListenUp(@Req() req: AuthedRequest, @Param('poolId') poolId: string) {
    const id = poolId?.trim();
    const pool = id ? listenUpPoolById(id) : undefined;
    if (!pool || !isValidListenUpPack(pool)) {
      throw new BadRequestException(`Unknown Listen Up pack: ${id}`);
    }
    return this.chargeFirstPlay(req.user.id, id, LISTEN_UP_BANANA_COST, 'listen_up_start');
  }

  @Get('story-talk/:storyId/access')
  storyTalkAccess(
    @Req() req: AuthedRequest,
    @Param('storyId') storyId: string,
  ) {
    if (!isStoryTalkId(storyId)) throw new NotFoundException('Unknown Story Talk');
    return { bananaCost: this.economy.storyTalkBananaCost(req.user) };
  }

  /** Every start costs 1 banana, including path replay. */
  @Post('story-talk/:storyId/start')
  async startStoryTalk(
    @Req() req: AuthedRequest,
    @Param('storyId') storyId: string,
    @Body() body?: { maxBananaCost?: unknown },
  ) {
    if (!isStoryTalkId(storyId)) throw new NotFoundException('Unknown Story Talk');
    const maxCost = body?.maxBananaCost;
    if (maxCost !== 0 && maxCost !== 1) {
      throw new BadRequestException('maxBananaCost must match the quoted cost');
    }
    const result = await this.economy.startStoryTalk(req.user.id, storyId, maxCost);
    // Paid already: a failed activity ping must not make the learner pay again.
    await this.recentLearners
      .markActivity(req.user.id, 'minigame', `story_bites:${storyId}`)
      .catch(() => undefined);
    return result;
  }

  @Post('story-bites/:poolId/start')
  startStoryBites(@Req() req: AuthedRequest, @Param('poolId') poolId: string) {
    const id = poolId?.trim();
    const pool = id ? storyBitesPoolById(id) : undefined;
    if (!pool || !isValidStoryBitesPack(pool)) {
      throw new BadRequestException(`Unknown Story Bites pack: ${id}`);
    }
    return this.chargeFirstPlay(req.user.id, id, STORY_BITES_BANANA_COST, 'story_bites_start');
  }

  @Post('info-task/:poolId/start')
  startInfoTask(@Req() req: AuthedRequest, @Param('poolId') poolId: string) {
    const id = poolId?.trim();
    const pool = id ? infoTaskPoolById(id) : undefined;
    if (!pool || !isValidInfoTaskPack(pool)) {
      throw new BadRequestException(`Unknown info-task pool: ${id}`);
    }
    return this.chargeFirstPlay(req.user.id, id, INFO_TASK_BANANA_COST, 'info_task_start');
  }

  /** Spend bananas to start a Foundation-path Emoji Speak pack (Games tab free). */
  @Post('emoji-speak/:poolId/start')
  async startEmojiSpeakPack(
    @Req() req: AuthedRequest,
    @Param('poolId') poolId: string,
  ) {
    const id = poolId?.trim();
    if (!id) throw new BadRequestException('poolId is required');
    const charge = isFoundationPathEmojiSpeak(id);
    const spendRef = charge ? randomUUID() : null;
    if (charge && spendRef) {
      await this.economy.spendBananas(
        req.user.id,
        EMOJI_SPEAK_BANANA_COST,
        spendRef,
        'emoji_speak_start',
      );
    }
    try {
      await this.recentLearners.markActivity(req.user.id, 'minigame', id);
    } catch (error) {
      if (charge && spendRef) {
        await this.economy.refundBananas(
          req.user.id,
          EMOJI_SPEAK_BANANA_COST,
          spendRef,
          'emoji_speak_start_refund',
        );
      }
      throw error;
    }
    return {
      ok: true,
      bananaCost: charge ? EMOJI_SPEAK_BANANA_COST : 0,
    };
  }

  /** Spend bananas to start a New Words pack. */
  @Post('new-words/:poolId/start')
  async startNewWordsPack(
    @Req() req: AuthedRequest,
    @Param('poolId') poolId: string,
  ) {
    const id = poolId?.trim();
    if (!id) throw new BadRequestException('poolId is required');
    if (!isNewWordsPoolId(id)) {
      throw new BadRequestException(`Unknown New Words pack: ${id}`);
    }
    const bananaCost = NEW_WORDS_BANANA_COST;
    const spendRef = bananaCost > 0 ? randomUUID() : null;
    if (bananaCost > 0 && spendRef) {
      await this.economy.spendBananas(
        req.user.id,
        bananaCost,
        spendRef,
        'new_words_start',
      );
    }
    try {
      await this.recentLearners.markActivity(req.user.id, 'minigame', id);
    } catch (error) {
      if (bananaCost > 0 && spendRef) {
        await this.economy.refundBananas(
          req.user.id,
          bananaCost,
          spendRef,
          'new_words_start_refund',
        );
      }
      throw error;
    }
    return {
      ok: true,
      bananaCost,
    };
  }

  /** Session-volume ping for every Emoji Speak pack open (free or paid). */
  @Post('emoji-speak/:poolId/play')
  async recordEmojiSpeakPlay(
    @Req() req: AuthedRequest,
    @Param('poolId') poolId: string,
  ) {
    const id = poolId?.trim();
    if (!id) throw new BadRequestException('poolId is required');
    await this.economy.logPlayActivity(req.user.id, 'emoji_speak_play', id);
    await this.recentLearners.markActivity(req.user.id, 'minigame', id);
    return { ok: true };
  }

  @Post('emoji-speak-endless/score')
  async submitEndlessScore(
    @Req() req: AuthedRequest,
    @Body() body: EndlessScoreDto,
  ) {
    const syncOnly = body.syncOnly === true;
    const scoreResult = await this.endlessLeaderboard.submitScore(
      req.user,
      body.score,
      body.avatarId,
      { syncOnly },
    );
    if (syncOnly) return scoreResult;
    await this.economy.logPlayActivity(
      req.user.id,
      'emoji_speak_play',
      'endless',
    );
    const streak = await this.economy.recordStreakActivity(req.user.id);
    return { ...scoreResult, ...streak };
  }

  /** Word Cards Endless: keep this week's best; returns the new rank. */
  @Post('word-cards-endless/score')
  async submitWordCardsEndlessScore(
    @Req() req: AuthedRequest,
    @Body() body: EndlessScoreDto,
  ) {
    const syncOnly = body.syncOnly === true;
    const scoreResult = await this.wordCardsLeaderboard.submitScore(
      req.user,
      body.score,
      body.avatarId,
      { syncOnly },
    );
    if (syncOnly) return scoreResult;
    await this.economy.logPlayActivity(
      req.user.id,
      'word_cards_play',
      'endless',
    );
    const streak = await this.economy.recordStreakActivity(req.user.id);
    return { ...scoreResult, ...streak };
  }

  @Get('word-cards-endless/weekly-leaderboard')
  async wordCardsWeeklyLeaderboard(@Req() req: AuthedRequest) {
    return this.wordCardsLeaderboard.weeklyBoard(req.user);
  }

  @Get('emoji-speak-endless/weekly-leaderboard')
  async endlessWeeklyLeaderboard(@Req() req: AuthedRequest) {
    return this.endlessLeaderboard.weeklyBoard(req.user);
  }

  @Post('speak-challenge/evaluate')
  async evaluateSpeakChallenge(@Body() body: EvaluateSpeakChallengeDto): Promise<{
    tier: SpeakChallengeEvalTier;
  }> {
    const transcript = body.transcript?.trim() ?? '';
    const targetEn = body.targetEn?.trim() ?? '';
    if (!transcript || !targetEn) {
      throw new BadRequestException('transcript and targetEn are required');
    }

    const tier = await this.speakChallengeEval.evaluate({
      transcript,
      targetEn,
      promptTh: body.promptTh?.trim(),
      promptEn: body.promptEn?.trim(),
    });
    return { tier };
  }

  @Post('describe-it/evaluate')
  async evaluateDescribeIt(@Body() body: EvaluateDescribeItDto): Promise<{
    tier: DescribeItEvalTier;
  }> {
    const transcript = body.transcript?.trim() ?? '';
    const targetEn = body.targetEn?.trim() ?? '';
    if (!transcript || !targetEn) {
      throw new BadRequestException('transcript and targetEn are required');
    }
    const tier = await this.describeItEval.evaluate({
      transcript,
      targetEn,
      promptTh: body.promptTh?.trim(),
      acceptedEn: body.acceptedEn?.trim(),
    });
    return { tier };
  }

  @Post('explain-it/evaluate')
  async evaluateExplainIt(@Body() body: EvaluateExplainItDto): Promise<ExplainItEvalResult> {
    const transcript = body.transcript?.trim() ?? '';
    const targetEn = body.targetEn?.trim() ?? '';
    const emoji = body.emoji?.trim() ?? '';
    const exampleDescriptionEn = body.exampleDescriptionEn?.trim() ?? '';
    if (!transcript || !targetEn || !emoji || !exampleDescriptionEn) {
      throw new BadRequestException(
        'transcript, targetEn, emoji, and exampleDescriptionEn are required',
      );
    }

    return this.explainItEval.evaluate({
      transcript,
      targetEn,
      emoji,
      exampleDescriptionEn,
    });
  }

  @Post('story-builder/evaluate')
  async evaluateStoryBuilder(@Body() body: EvaluateStoryBuilderDto): Promise<{
    tier: StoryBuilderEvalTier;
  }> {
    const transcript = body.transcript?.trim() ?? '';
    const emojiSet = body.emojiSet?.trim() ?? '';
    const targetEn = body.targetEn?.trim() ?? '';
    if (!transcript || !emojiSet || !targetEn) {
      throw new BadRequestException(
        'transcript, emojiSet, and targetEn are required',
      );
    }

    const tier = await this.storyBuilderEval.evaluate({
      transcript,
      emojiSet,
      targetEn,
    });
    return { tier };
  }

  @Post(':gameId/complete')
  async complete(
    @Req() req: AuthedRequest,
    @Param('gameId') gameId: string,
    @Body() body?: MiniGameScoreBody,
  ) {
    if (!isAllowedMiniGameId(gameId)) {
      throw new BadRequestException(`Unknown mini-game: ${gameId}`);
    }
    if (isPhonicsNodeId(gameId)) {
      await this.phonics.assertPassed(req.user.id, gameId);
    }

    const canonicalId = canonicalFoundationV7RewardId(gameId);
    const storyId = canonicalId?.startsWith('story_bites:')
      ? canonicalId.slice('story_bites:'.length)
      : undefined;
    if (storyId && isStoryTalkId(storyId) &&
        !await this.economy.hasStartedStoryTalk(req.user.id, storyId)) {
      throw new ForbiddenException('Start Story Talk before completing it');
    }

    const score = readMiniGameScoreBody(body);
    await this.economy.recordMiniGameScore({
      userId: req.user.id,
      gameId,
      ...score,
    });

    return this.economy.applyMiniGameRewards({
      userId: req.user.id,
      gameId,
    });
  }

  private async chargeFirstPlay(
    userId: string,
    gameId: string,
    cost: number,
    source: 'listen_up_start' | 'listen_drill_start' | 'story_bites_start' | 'info_task_start',
  ) {
    const bananaCost = cost;
    const spendRef = bananaCost > 0 ? randomUUID() : null;
    if (bananaCost > 0 && spendRef) {
      await this.economy.spendBananas(userId, bananaCost, spendRef, source);
    }
    try {
      await this.recentLearners.markActivity(userId, 'minigame', gameId);
    } catch (error) {
      if (bananaCost > 0 && spendRef) {
        const refund = {
          listen_up_start: 'listen_up_start_refund',
          listen_drill_start: 'listen_drill_start_refund',
          story_bites_start: 'story_bites_start_refund',
          info_task_start: 'info_task_start_refund',
        } as const;
        await this.economy.refundBananas(userId, bananaCost, spendRef, refund[source]);
      }
      throw error;
    }
    return { ok: true, bananaCost };
  }
}
