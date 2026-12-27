import { withAbortSignal } from './llm-hedge';
import { randomInt } from 'node:crypto';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AiDebug } from '../common/api.types';
import type { GroqGenerateJsonOptions } from '../groq/groq-chat.service';

const THAILLM_CHAT_URL = 'https://api.thaillm.or.th/v1/chat/completions';
const DEFAULT_MODEL = 'Typhoon-S-ThaiLLM-8B-Instruct';

type ThaiLlmGenerateJsonOptions = GroqGenerateJsonOptions & {
  timeoutMs?: number;
  signal?: AbortSignal;
  singleAttempt?: boolean;
  onAttempt?: () => void;
};

@Injectable()
export class ThaiLlmChatService {
  private readonly apiKeys: string[];
  private readonly model: string;

  constructor(config: ConfigService) {
    this.apiKeys = [...new Set(
      ['THAILLM_API_KEY', 'THAILLM_API_KEY_BK']
        .map((name) => config.get<string>(name)?.trim() ?? '')
        .filter(Boolean),
    )];
    this.model =
      config.get<string>('THAILLM_CHAT_MODEL')?.trim() || DEFAULT_MODEL;
  }

  activeModel(): string {
    return this.model;
  }

  assertConfigured(): void {
    if (!this.apiKeys.length) {
      throw new ServiceUnavailableException(
        'THAILLM_API_KEY is not configured',
      );
    }
  }

  async generateJson<T>(
    options: ThaiLlmGenerateJsonOptions,
  ): Promise<{ value: T; aiDebug: AiDebug }> {
    this.assertConfigured();
    const schema = options.schema
      ? ` Match this schema: ${JSON.stringify(options.schema)}`
      : '';
    const messages = [
      {
        role: 'system',
        content: `${options.systemInstruction ?? ''}\n\nReturn one valid JSON object.${schema}`.trim(),
      },
      ...options.contents.map((turn) => ({
        role: turn.role === 'model' ? 'assistant' : 'user',
        content: turn.parts.map((part) => part.text).join('\n'),
      })),
    ];
    const started = performance.now();
    const timeoutMs = Math.min(options.timeoutMs ?? 5_000, 8_000);
    options.onAttempt?.();
    const response = await fetch(THAILLM_CHAT_URL, {
      method: 'POST',
      headers: {
        apikey: this.apiKeys[randomInt(this.apiKeys.length)],
        'Content-Type': 'application/json',
        'User-Agent': 'BananaEnglish/1.0',
      },
      body: JSON.stringify({
        model: this.model,
        messages,
        max_tokens: options.maxOutputTokens ?? 1024,
        temperature: options.temperature ?? 0.4,
        repetition_penalty: 1.05,
        response_format: { type: 'json_object' },
        stream: false,
      }),
      signal: withAbortSignal(timeoutMs, options.signal),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new ServiceUnavailableException(
        `ThaiLLM chat failed (HTTP ${response.status})`,
      );
    }

    const completion = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const answer = completion.choices?.[0]?.message?.content?.trim();
    if (!answer) {
      throw new ServiceUnavailableException(
        'ThaiLLM chat did not return a response',
      );
    }

    let value: T;
    try {
      value = JSON.parse(answer) as T;
      if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error('Expected a JSON object');
      }
    } catch {
      const recovered = options.recoverFromPlainText?.(answer);
      if (recovered == null) {
        throw new ServiceUnavailableException(
          'ThaiLLM chat did not return a JSON object',
        );
      }
      value = recovered as T;
    }

    return {
      value,
      aiDebug: {
        source: 'thaillm',
        model: this.model,
        geminiMs: Math.round(performance.now() - started),
        geminiAttempts: 1,
      },
    };
  }
}
