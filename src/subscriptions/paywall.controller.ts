import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { User } from '@prisma/client';
import { clientInfoFrom } from '../common/client-info';
import { PrismaService } from '../prisma/prisma.service';
import { AnonymousUserGuard } from '../users/anonymous-user.guard';
import {
  ENV_PAYWALL_AB,
  ENV_PAYWALL_AB_START,
  PAYWALL_ARMS,
  PAYWALL_DEFAULT,
  PAYWALL_EXPERIMENT,
  isPaywallArm,
  normalizePaywallPlatform,
  paywallArmFor,
  parsePaywallAbSettings,
  type PaywallPlatform,
} from './paywall-ab';

type AuthedRequest = {
  headers: Record<string, string | string[] | undefined>;
  user: User & {
    paywallAbV2Arm?: string | null;
    paywallAbV2At?: Date | null;
    appPlatform?: string | null;
  };
};

/** Which plan the membership paywall preselects (A/B test, see paywall-ab.ts). */
@Controller('membership')
@UseGuards(AnonymousUserGuard)
export class PaywallController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  @Get('paywall')
  async paywall(@Req() req: AuthedRequest) {
    const settings = parsePaywallAbSettings(
      this.config.get<string>(ENV_PAYWALL_AB),
      this.config.get<string>(ENV_PAYWALL_AB_START),
    );
    const headerPlatform = normalizePaywallPlatform(clientInfoFrom(req.headers).platform);
    const platform = await this.platformFor(req.user, headerPlatform);
    const arm = paywallArmFor({ id: req.user.id, paywallArm: req.user.paywallAbV2Arm, paywallArmAt: req.user.paywallAbV2At }, settings, new Date(), platform);
    if (!arm) return { experiment: null, arm: null, ...PAYWALL_DEFAULT };
    const exposedAt = req.user.paywallAbV2At;
    const exposedHere =
      isPaywallArm(req.user.paywallAbV2Arm) &&
      exposedAt != null &&
      exposedAt.getTime() >= settings.start.getTime();
    const savePlatform =
      (headerPlatform === 'ios' || headerPlatform === 'android') &&
      req.user.appPlatform !== headerPlatform;
    if (!exposedHere || req.user.paywallAbV2Arm !== arm || savePlatform) {
      await this.prisma.user.update({
        where: { id: req.user.id },
        data: {
          paywallAbV2Arm: arm,
          // A changed arm is a new exposure. The same arm keeps its first time.
          paywallAbV2At:
            exposedHere && exposedAt != null && req.user.paywallAbV2Arm === arm
              ? exposedAt
              : new Date(),
          ...(savePlatform ? { appPlatform: headerPlatform } : {}),
        },
      });
    }
    const { plan, period, productId } = PAYWALL_ARMS[arm];
    return { experiment: PAYWALL_EXPERIMENT, arm, plan, period, productId };
  }

  /** Header first, then the platform saved on an earlier open, then one FCM platform. */
  private async platformFor(
    user: AuthedRequest['user'],
    headerPlatform: PaywallPlatform,
  ): Promise<PaywallPlatform> {
    if (headerPlatform === 'ios' || headerPlatform === 'android') return headerPlatform;
    const stored = normalizePaywallPlatform(user.appPlatform);
    if (stored === 'ios' || stored === 'android') return stored;
    const tokens = await this.prisma.userFcmToken.findMany({
      where: { userId: user.id },
      select: { platform: true },
    });
    const platforms = new Set(
      tokens
        .map((token) => normalizePaywallPlatform(token.platform))
        .filter((platform) => platform === 'ios' || platform === 'android'),
    );
    if (platforms.size === 1) return [...platforms][0]!;
    return 'other';
  }
}
