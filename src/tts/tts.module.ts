import { Module } from '@nestjs/common';
import { RateLimitGuard } from '../common/rate-limit';
import { GeminiModule } from '../gemini/gemini.module';
import { UsersModule } from '../users/users.module';
import { CloudTtsAuthService } from './cloud-tts-auth.service';
import { TtsController, TtsV2Controller } from './tts.controller';
import { TtsClipCacheService } from './tts-clip-cache.service';
import { TtsLiveLinesService } from './tts-live-lines.service';

@Module({
  imports: [GeminiModule, UsersModule],
  controllers: [TtsController, TtsV2Controller],
  providers: [
    CloudTtsAuthService,
    TtsLiveLinesService,
    TtsClipCacheService,
    RateLimitGuard,
  ],
  exports: [CloudTtsAuthService, TtsLiveLinesService, TtsClipCacheService],
})
export class TtsModule {}
