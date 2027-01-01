import { AdminLlmUsageController } from './admin-llm-usage.controller';
import { LlmUsageModule } from '../llm-usage/llm-usage.module';
import { Module } from '@nestjs/common';
import { AdminMarketingController } from './admin-marketing.controller';
import { AdminAudioFlowController } from './admin-audio-flow.controller';
import { EconomyModule } from '../economy/economy.module';
import { PurchasesModule } from '../purchases/purchases.module';
import { BugReportsModule } from '../bug-reports/bug-reports.module';
import { ArticlesModule } from '../articles/articles.module';
import { ReferralsModule } from '../referrals/referrals.module';
import { SubscriptionsModule } from '../subscriptions/subscriptions.module';
import { TtsModule } from '../tts/tts.module';
import { TurnLatencyModule } from '../turn-latency/turn-latency.module';
import { AdminTurnLatencyController } from './admin-turn-latency.controller';
import { LiveTalkModule } from '../live-talk/live-talk.module';
import { EventsModule } from '../events/events.module';
import { eventsApiEnabled } from '../events/event.rules';
import { AdminAuthGuard } from './admin-auth.guard';
import { AdminLiveTalkController } from './admin-live-talk.controller';
import {
  AdminTtsClipsController,
  AdminTtsLiveLinesController,
} from './admin-tts-live-lines.controller';
import { AdminEarlyBirdController } from './admin-early-bird.controller';
import { AdminArticlesController } from './admin-articles.controller';
import { AdminBugReportsController } from './admin-bug-reports.controller';
import { AdminLedgerController } from './admin-ledger.controller';
import { AdminLedgerService } from './admin-ledger.service';
import { AdminCfoController } from './admin-cfo.controller';
import { AdminCfoService } from './admin-cfo.service';
import { AdminMetricsController } from './admin-metrics.controller';
import { AdminSessionMixExtraController } from './admin-session-mix-extra.controller';
import { AdminGaErrorsController, GaErrorsService } from './admin-ga-errors.controller';
import { AdminSttWordsController } from './admin-stt-words.controller';
import { AdminAbTestsController } from './admin-ab-tests.controller';
import { AdminCohortsController } from './admin-cohorts.controller';
import { AdminLlmCostController, BillingExportService } from './admin-llm-cost.controller';
import { AdminMonthlyCostController } from './admin-monthly-costs.controller';
import { FacebookAdSpendService } from './facebook-ad-spend.service';
import { AdMobAdRevenueService } from './admob-ad-revenue.service';
import { TogetherBillingService } from './admin-together-billing.service';
import { AdminMetricsService } from './admin-metrics.service';
import { AdminReferralsController } from './admin-referrals.controller';
import { AdminSubscriptionsController } from './admin-subscriptions.controller';
import { AdminUsersController } from './admin-users.controller';
import { AdminEventsController } from './admin-events.controller';

@Module({
  imports: [
    LlmUsageModule,
    EconomyModule,
    PurchasesModule,
    BugReportsModule,
    ArticlesModule,
    ReferralsModule,
    SubscriptionsModule,
    TtsModule,
    TurnLatencyModule,
    LiveTalkModule,
    EventsModule,
  ],
  controllers: [
    AdminMarketingController,
    AdminLlmUsageController,
    AdminAbTestsController,
    AdminCohortsController,
    AdminLlmCostController,
    AdminMonthlyCostController,
    AdminMetricsController,
    AdminCfoController,
    AdminSessionMixExtraController,
    AdminGaErrorsController,
    AdminSttWordsController,
    AdminLedgerController,
    AdminBugReportsController,
    AdminArticlesController,
    AdminReferralsController,
    AdminSubscriptionsController,
    AdminTtsLiveLinesController,
    AdminTurnLatencyController,
    AdminAudioFlowController,
    AdminTtsClipsController,
    AdminEarlyBirdController,
    AdminUsersController,
    AdminLiveTalkController,
    ...(eventsApiEnabled() ? [AdminEventsController] : []),
  ],
  providers: [
    AdminMetricsService,
    AdminCfoService,
    AdminLedgerService,
    AdminAuthGuard,
    GaErrorsService,
    BillingExportService,
    FacebookAdSpendService,
    AdMobAdRevenueService,
    TogetherBillingService,
  ],
})
export class AdminModule {}
