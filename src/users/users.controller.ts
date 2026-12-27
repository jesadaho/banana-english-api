import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Param,
  Post,
  Put,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { User } from '@prisma/client';
import { clientInfoFrom } from '../common/client-info';
import { ActivityService } from './activity.service';
import { AnonymousUserGuard } from './anonymous-user.guard';
import {
  AcquisitionSourceSurveyDto,
  CompleteOnboardingDto,
  DemographicsSurveyDto,
  EnglishLevelSurveyDto,
  GemShopPurchaseDto,
  RefillBananasByNameDto,
  SetAppIconDto,
  UnlockAvatarDto,
  UpsertUserDto,
} from './dto/users.dto';
import { GemShopService } from './gem-shop.service';
import { UserNotificationsService } from './user-notifications.service';
import { UserAuthService } from './user-auth.service';
import { UsersService } from './users.service';
import { FirebaseIdToken } from './firebase-id-token.decorator';

type AuthedRequest = { user: User };

@Controller('users')
@UseGuards(AnonymousUserGuard)
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly userAuth: UserAuthService,
    private readonly activity: ActivityService,
    private readonly notifications: UserNotificationsService,
    private readonly gemShop: GemShopService,
  ) {}

  @Put('me')
  async upsertMe(@Req() req: AuthedRequest, @Body() body: UpsertUserDto) {
    return this.users.upsertProfile(req.user, body);
  }

  @Get('me')
  async getMe(@Req() req: AuthedRequest & { headers: Parameters<typeof clientInfoFrom>[0] }) {
    return this.users.syncProfile(req.user, clientInfoFrom(req.headers));
  }

  /** Credit 1 banana after the app finishes a rewarded ad. Arm B, 3 per local day. */
  @Post('me/rewarded-ad')
  async claimRewardedAd(@Req() req: AuthedRequest) {
    return this.users.claimRewardedAd(req.user);
  }

  @Delete('me')
  async deleteMe(@Req() req: AuthedRequest) {
    return this.users.deleteAccount(req.user);
  }

  @Get('me/auth')
  async getAuthStatus(@Req() req: AuthedRequest) {
    return this.userAuth.getAuthStatus(req.user);
  }

  @Post('me/link-auth')
  async linkAuth(
    @Req() req: AuthedRequest,
    @FirebaseIdToken() idToken: string | null,
  ) {
    if (!idToken) {
      throw new UnauthorizedException('Missing Bearer ID token');
    }
    return this.userAuth.linkAuthFromToken(req.user, idToken);
  }

  @Post('me/link-provider')
  async linkProvider(
    @Req() req: AuthedRequest,
    @FirebaseIdToken() idToken: string | null,
  ) {
    if (!idToken) {
      throw new UnauthorizedException('Missing Bearer ID token');
    }
    return this.userAuth.linkAuthFromToken(req.user, idToken);
  }

  @Get('me/activity')
  async getActivity(
    @Req() req: AuthedRequest,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
    @Query('date') date?: string,
    @Query('simulationId') simulationId?: string,
  ) {
    return this.activity.listActivity(req.user.id, {
      limit: limit ? Number(limit) : undefined,
      cursor,
      date,
      simulationId,
    });
  }

  @Get('me/activity/days')
  async getActivityDays(
    @Req() req: AuthedRequest,
    @Query('year') year?: string,
    @Query('month') month?: string,
  ) {
    const now = new Date();
    const y = year ? Number(year) : now.getUTCFullYear();
    const m = month ? Number(month) : now.getUTCMonth() + 1;
    return this.activity.listActivityDays(req.user.id, y, m);
  }

  @Get('me/notifications')
  async getNotifications(
    @Req() req: AuthedRequest,
    @Query('limit') limit?: string,
    @Query('cursor') cursor?: string,
  ) {
    return this.notifications.listForUser(req.user.id, {
      limit: limit ? Number(limit) : undefined,
      cursor,
    });
  }

  @Patch('me/notifications/read-all')
  async markAllNotificationsRead(@Req() req: AuthedRequest) {
    return this.notifications.markAllRead(req.user.id);
  }

  @Patch('me/notifications/:id/read')
  async markNotificationRead(
    @Req() req: AuthedRequest,
    @Param('id') id: string,
  ) {
    return this.notifications.markRead(req.user.id, id);
  }

  @Post('me/complete-onboarding')
  async completeOnboarding(
    @Req() req: AuthedRequest & { headers: Parameters<typeof clientInfoFrom>[0] },
    @Body() body: CompleteOnboardingDto,
  ) {
    return this.users.completeOnboarding(req.user, body, clientInfoFrom(req.headers));
  }

  @Post('me/english-level-survey')
  async saveEnglishLevelSurvey(
    @Req() req: AuthedRequest,
    @Body() body: EnglishLevelSurveyDto,
  ) {
    return this.users.saveEnglishLevelSurvey(req.user, body);
  }

  @Post('me/acquisition-source-survey')
  async saveAcquisitionSourceSurvey(
    @Req() req: AuthedRequest,
    @Body() body: AcquisitionSourceSurveyDto,
  ) {
    return this.users.saveAcquisitionSourceSurvey(req.user, body);
  }

  @Post('me/about-you-survey')
  async saveAboutYouSurvey(
    @Req() req: AuthedRequest,
    @Body() body: DemographicsSurveyDto,
  ) {
    return this.users.saveDemographicsSurvey(req.user, body);
  }

  @Post('me/spoken')
  async recordSpoken(@Req() req: AuthedRequest) {
    try {
      await this.users.incrementSpokenCount(req.user.id);
    } catch {
      // Counter must not fail the client speak flow.
    }
    return { ok: true };
  }

  @Get('me/perfect-stars')
  async perfectStars(@Req() req: AuthedRequest) {
    return this.users.listPerfectStars(req.user.id);
  }

  /** Idempotent: the app sends `game:poolId` keys the server does not have yet. */
  @Post('me/perfect-stars')
  async addPerfectStars(
    @Req() req: AuthedRequest,
    @Body() body: { keys?: unknown },
  ) {
    return this.users.addPerfectStars(req.user.id, body?.keys);
  }

  /** Percentile among everyone with a stored Placement Test result. */
  @Get('me/placement-rank')
  async placementRank(@Req() req: AuthedRequest) {
    return this.users.getPlacementRank(req.user);
  }

  @Post('me/avatars/unlock')
  async unlockAvatar(
    @Req() req: AuthedRequest,
    @Body() body: UnlockAvatarDto,
  ) {
    return this.users.unlockAvatar(
      req.user,
      body.avatarId,
      body.perfectMinigameStars ?? 0,
    );
  }

  @Post('me/avatars/select')
  async selectAvatar(
    @Req() req: AuthedRequest,
    @Body() body: UnlockAvatarDto,
  ) {
    return this.users.selectAvatar(req.user, body.avatarId);
  }

  @Post('me/gem-shop/purchase')
  async gemShopPurchase(
    @Req() req: AuthedRequest,
    @Body() body: GemShopPurchaseDto,
  ) {
    return this.gemShop.purchase(req.user, body.sku);
  }

  @Post('me/app-icon')
  async setAppIcon(@Req() req: AuthedRequest, @Body() body: SetAppIconDto) {
    return this.gemShop.setActiveAppIcon(req.user, body.iconId);
  }

  @Post('me/debug/refill-bananas')
  async refillBananasDebug(@Req() req: AuthedRequest) {
    return this.users.refillBananasDebug(req.user);
  }

  @Post('debug/refill-bananas-by-name')
  async refillBananasByNameDebug(@Body() body: RefillBananasByNameDto) {
    return this.users.refillBananasDebugByDisplayName(body.displayName);
  }

  @Post('me/debug/reset-streak')
  async resetStreakDebug(@Req() req: AuthedRequest) {
    return this.users.resetStreakDebug(req.user);
  }

  @Post('me/debug/reset-progress')
  async resetProgressDebug(@Req() req: AuthedRequest) {
    return this.users.resetProgressDebug(req.user);
  }

  @Post('me/debug/reset-daily-speak')
  async resetDailySpeakDebug(@Req() req: AuthedRequest) {
    return this.users.resetDailySpeakDebug(req.user);
  }

  @Post('me/debug/reset-placement-retest')
  async resetPlacementRetestDebug(@Req() req: AuthedRequest) {
    return this.users.resetPlacementRetestDebug(req.user);
  }
}
