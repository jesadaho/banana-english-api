import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { FirebaseAdminModule } from './firebase/firebase-admin.module';
import { HealthModule } from './health/health.module';
import { TopicsModule } from './topics/topics.module';
import { SessionsModule } from './sessions/sessions.module';
import { ConfigKeysModule } from './config-keys/config-keys.module';
import { SttModule } from './stt/stt.module';
import { GeminiModule } from './gemini/gemini.module';
import { SessionStoreModule } from './session-store/session-store.module';
import { TtsModule } from './tts/tts.module';
import { SimulationsModule } from './simulations/simulations.module';
import { SeriesModule } from './series/series.module';
import { LessonsModule } from './lessons/lessons.module';
import { AchievementsModule } from './achievements/achievements.module';
import { StatsModule } from './stats/stats.module';
import { OutfitsModule } from './outfits/outfits.module';
import { PrismaModule } from './prisma/prisma.module';
import { RecentLearnersModule } from './recent-learners/recent-learners.module';
import { EconomyModule } from './economy/economy.module';
import { UsersModule } from './users/users.module';
import { NotificationsModule } from './notifications/notifications.module';
import { MiniGamesModule } from './mini-games/mini-games.module';
import { DailySpeakModule } from './daily-speak/daily-speak.module';
import { ReferralsModule } from './referrals/referrals.module';
import { ExplainItModule } from './explain-it/explain-it.module';
import { SayItModule } from './say-it/say-it.module';
import { InOnAtModule } from './in-on-at/in-on-at.module';
import { ClipsModule } from './clips/clips.module';
import { LiveTalkModule } from './live-talk/live-talk.module';
import { TapModeModule } from './tap-mode/tap-mode.module';
import { DescribeItModule } from './describe-it/describe-it.module';
import { DebugModule } from './debug/debug.module';
import { PurchasesModule } from './purchases/purchases.module';
import { LearnPathModule } from './learn-path/learn-path.module';
import { AdminModule } from './admin/admin.module';
import { ArticlesModule } from './articles/articles.module';
import { BugReportsModule } from './bug-reports/bug-reports.module';
import { PhonicsModule } from './phonics/phonics.module';
import { SubscriptionsModule } from './subscriptions/subscriptions.module';
import { WeeklyReportModule } from './weekly-report/weekly-report.module';
import { EventsModule } from './events/events.module';
import { YearRecapModule } from './year-recap/year-recap.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    PrismaModule,
    RecentLearnersModule,
    FirebaseAdminModule,
    EconomyModule,
    UsersModule,
    NotificationsModule,
    HealthModule,
    AdminModule,
    ArticlesModule,
    BugReportsModule,
    PhonicsModule,
    TopicsModule,
    SessionsModule,
    ConfigKeysModule,
    SttModule,
    GeminiModule,
    SessionStoreModule,
    TtsModule,
    SimulationsModule,
    SeriesModule,
    LessonsModule,
    LearnPathModule,
    AchievementsModule,
    StatsModule,
    OutfitsModule,
    MiniGamesModule,
    DailySpeakModule,
    ReferralsModule,
    SubscriptionsModule,
    WeeklyReportModule,
    EventsModule,
    YearRecapModule,
    SayItModule,
    InOnAtModule,
    ClipsModule,
    LiveTalkModule,
    TapModeModule,
    DescribeItModule,
    ExplainItModule,
    DebugModule,
    PurchasesModule,
  ],
})
export class AppModule {}
