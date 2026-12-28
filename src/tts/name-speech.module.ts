import { Module } from '@nestjs/common';
import { CloudTtsAuthService } from './cloud-tts-auth.service';
import { NameSpeechService } from './name-speech.service';

/** Apart from TtsModule, which needs UsersModule, which needs this. */
@Module({
  providers: [CloudTtsAuthService, NameSpeechService],
  exports: [CloudTtsAuthService, NameSpeechService],
})
export class NameSpeechModule {}
