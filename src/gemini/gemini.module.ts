import { Global, Module } from '@nestjs/common';
import { GroqChatService } from '../groq/groq-chat.service';
import { ThaiLlmChatService } from './thaillm-chat.service';
import { TogetherChatService } from './together-chat.service';
import { GeminiChatService } from './gemini-chat.service';
import { GeminiTtsService } from './gemini-tts.service';

@Global()
@Module({
  providers: [GeminiTtsService, GroqChatService, ThaiLlmChatService, TogetherChatService, GeminiChatService],
  exports: [GeminiTtsService, GroqChatService, ThaiLlmChatService, TogetherChatService, GeminiChatService],
})
export class GeminiModule {}
