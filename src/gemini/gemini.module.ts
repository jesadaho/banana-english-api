import { Global, Module } from '@nestjs/common';
import { GroqChatService } from '../groq/groq-chat.service';
import { TogetherChatService } from './together-chat.service';
import { ThaiLlmChatService } from './thaillm-chat.service';
import { LlmUsageModule } from '../llm-usage/llm-usage.module';
import { GeminiChatService } from './gemini-chat.service';
import { GeminiTtsService } from './gemini-tts.service';

@Global()
@Module({
  imports: [LlmUsageModule],
  providers: [
    GeminiTtsService,
    GroqChatService,
    TogetherChatService,
    ThaiLlmChatService,
    GeminiChatService,
  ],
  exports: [GeminiTtsService, GroqChatService, GeminiChatService],
})
export class GeminiModule {}
