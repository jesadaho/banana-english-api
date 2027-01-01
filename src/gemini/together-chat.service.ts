import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { withAbortSignal } from './llm-hedge';
import { ConfigService } from '@nestjs/config';
import type { AiDebug } from '../common/api.types';
import type { GroqGenerateJsonOptions } from '../groq/groq-chat.service';

const TOGETHER_CHAT_URL = 'https://api.together.ai/v1/chat/completions';
const DEFAULT_MODEL = 'nvidia/NVIDIA-Nemotron-3.5-Super-VL';
/** Without this, Thai spellings of English sounds came back with Japanese letters (アイ for ไอ). */
const SCRIPT_RULE =
  'Write every value in Thai or English letters only, never Japanese, Chinese, Korean or Cyrillic. ' +
  'Thai spelling of the English word "I" is "ไอ".';
const FOREIGN_SCRIPT =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}]/u;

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
    this.model = config.get<string>('TOGETHER_CHAT_MODEL')?.trim() || DEFAULT_MODEL;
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

${SCRIPT_RULE} Return one valid JSON object.${schema}`.trim(),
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
    // Hold the answer to the schema. Without this about 5% of replies miss a field.
    let enforceSchema = Boolean(options.schema);

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const send = () => {
        options.onAttempt?.();
        return fetch(TOGETHER_CHAT_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: this.model,
            messages,
            reasoning: { enabled: false },
            response_format: enforceSchema
              ? { type: 'json_schema', json_schema: { name: 'reply', schema: options.schema } }
              : { type: 'json_object' },
            max_tokens: attempt === 1 ? maxTokens : Math.max(maxTokens * 2, 1024),
            temperature: options.temperature ?? 0.4,
          }),
          signal: deadline,
        });
      };
      let response = await send();
      // A schema the provider cannot enforce must not cost the learner a reply.
      if (enforceSchema && (response.status === 400 || response.status === 422)) {
        await response.body?.cancel();
        enforceSchema = false;
        response = await send();
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new ServiceUnavailableException(`Together chat failed (HTTP ${response.status})`);
      }

      const completion = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const answer = completion.choices?.[0]?.message?.content?.trim();
      // A reply a Thai learner cannot read is a failed reply: the next provider answers.
      if (!answer || FOREIGN_SCRIPT.test(answer)) continue;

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
