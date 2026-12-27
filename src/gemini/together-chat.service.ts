import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { withAbortSignal } from './llm-hedge';
import { ConfigService } from '@nestjs/config';
import type { AiDebug } from '../common/api.types';
import type { GroqGenerateJsonOptions } from '../groq/groq-chat.service';

const TOGETHER_CHAT_URL = 'https://api.together.ai/v1/chat/completions';

type TogetherGenerateJsonOptions = GroqGenerateJsonOptions & {
  timeoutMs?: number;
  signal?: AbortSignal;
  singleAttempt?: boolean;
  onAttempt?: () => void;
};

@Injectable()
export class TogetherChatService {
  private readonly apiKey: string;
  private readonly model: string;

  constructor(config: ConfigService) {
    this.apiKey = config.get<string>('TOGETHER_API_KEY')?.trim() ?? '';
    this.model = config.get<string>('TOGETHER_CHAT_MODEL')?.trim() || 'Qwen/Qwen3.5-9B';
  }

  activeModel(): string {
    return this.model;
  }

  assertConfigured(): void {
    if (!this.apiKey) {
      throw new ServiceUnavailableException('TOGETHER_API_KEY is not configured');
    }
  }

  async generateJson<T>(
    options: TogetherGenerateJsonOptions,
  ): Promise<{ value: T; aiDebug: AiDebug }> {
    this.assertConfigured();
    const schema = options.schema ? ` Match this schema: ${JSON.stringify(options.schema)}` : '';
    const messages = [
      {
        role: 'system',
        content: `${options.systemInstruction ?? ''}

Return one valid JSON object.${schema}`.trim(),
      },
      ...options.contents.map((turn) => ({
        role: turn.role === 'model' ? 'assistant' : 'user',
        content: turn.parts.map((part) => part.text).join('\n'),
      })),
    ];
    const started = performance.now();
    const deadline = withAbortSignal(options.timeoutMs ?? 20_000, options.signal);
    const maxAttempts = options.singleAttempt ? 1 : 2;
    const maxTokens = options.maxOutputTokens ?? 1024;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      options.onAttempt?.();
      const response = await fetch(TOGETHER_CHAT_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.model,
          messages,
          reasoning: { enabled: false },
          response_format: { type: 'json_object' },
          max_tokens: attempt === 1 ? maxTokens : Math.max(maxTokens * 2, 1024),
          temperature: options.temperature ?? 0.4,
        }),
        signal: deadline,
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new ServiceUnavailableException(`Together chat failed (HTTP ${response.status})`);
      }

      const completion = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const answer = completion.choices?.[0]?.message?.content?.trim();
      if (!answer) continue;

      let value: T;
      try {
        value = JSON.parse(answer) as T;
        if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      } catch {
        const recovered = options.recoverFromPlainText?.(answer);
        if (recovered == null) continue;
        value = recovered as T;
      }

      return {
        value,
        aiDebug: {
          source: 'together',
          model: this.model,
          geminiMs: Math.round(performance.now() - started),
          geminiAttempts: attempt,
        },
      };
    }

    throw new ServiceUnavailableException('Together chat did not return a JSON object');
  }
}
