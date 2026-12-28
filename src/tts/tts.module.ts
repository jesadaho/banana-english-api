import { Module } from '@nestjs/common';
import { RateLimitGuard } from '../common/rate-limit';
import { GeminiModule } from '../gemini/gemini.module';
import { UsersModule } from '../users/users.module';
import { NameSpeechModule } from './name-speech.module';
import { TtsController, TtsV2Controller } from './tts.controller';
import { TtsClipCacheService } from './tts-clip-cache.service';
import { TtsLiveLinesService } from './tts-live-lines.service';

@Module({
  imports: [GeminiModule, UsersModule, NameSpeechModule],
  controllers: [TtsController, TtsV2Controller],
  providers: [
    TtsLiveLinesService,
    TtsClipCacheService,
    RateLimitGuard,
  ],
  exports: [NameSpeechModule, TtsLiveLinesService, TtsClipCacheService],
})
export class TtsModule {}
