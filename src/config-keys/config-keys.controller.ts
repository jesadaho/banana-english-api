import {
  Controller,
  Get,
  Req,
  ServiceUnavailableException,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import {
  pickGroqApiKeyForClient,
  resolveGroqApiKeys,
  type GroqClientKey,
} from './groq-api-keys';
import {
  DEEPINFRA_STT_MODEL,
  shouldIssueDeepinfra,
  shouldWithholdGroq,
} from './deepinfra-stt';
import { OPENROUTER_STT_MODEL, shouldIssueOpenRouter } from './openrouter-stt';
import {
  TOGETHER_STT_MODEL,
  shouldIssueOpenRouterFallback,
  shouldIssueTogether,
} from './together-stt';
import { clientInfoFrom } from '../common/client-info';
import { RateLimit, RateLimitGuard } from '../common/rate-limit';
import { AnonymousUserGuard } from '../users/anonymous-user.guard';
import { LegacyApiInterceptor } from '../common/legacy-api.interceptor';

/** Routes shared by the legacy and v2 controllers below. */
abstract class ConfigKeysRoutes {
  constructor(private readonly config: ConfigService) {}

  @Get('keys')
  getKeys() {
    if (shouldWithholdGroq(this.config.get<string>('STT_PROVIDER'))) {
      return { groqApiKey: null, groqKeyId: null, sttFallback: 'gcp' };
    }
    const picked = this.pickClientKey();
    if (!picked) {
      throw new ServiceUnavailableException(
        'GROQ_API_KEY / GROQ_API_KEYS is not configured on the server',
      );
    }
    return { groqApiKey: picked.key, groqKeyId: picked.keyId };
  }

  @Get('app')
  getAppConfig(@Req() req: Request) {
    const sttProvider = this.config.get<string>('STT_PROVIDER');
    const appVersion = clientInfoFrom(req.headers).version;
    const togetherApiKey = this.config.get<string>('TOGETHER_API_KEY')?.trim() ?? '';
    const issueTogether = shouldIssueTogether({
      provider: sttProvider,
      apiKey: togetherApiKey,
      appVersion,
      minVersion: this.config.get<string>('TOGETHER_MIN_APP_VERSION'),
    });
    const openrouterApiKey =
      this.config.get<string>('OPENROUTER_API_KEY')?.trim() ?? '';
    const issueOpenRouterPrimary =
      !issueTogether &&
      shouldIssueOpenRouter({
        provider: sttProvider,
        apiKey: openrouterApiKey,
        appVersion,
        minVersion: this.config.get<string>('OPENROUTER_MIN_APP_VERSION'),
      });
    const issueOpenRouter =
      issueOpenRouterPrimary ||
      shouldIssueOpenRouterFallback({
        togetherIssued: issueTogether,
        openrouterApiKey,
      });
    const deepinfraApiKey = this.config.get<string>('DEEPINFRA_API_KEY')?.trim() ?? '';
    const issueDeepinfra =
      !issueTogether &&
      !issueOpenRouterPrimary &&
      shouldIssueDeepinfra({
        provider: sttProvider,
        apiKey: deepinfraApiKey,
        appVersion,
        minVersion: this.config.get<string>('DEEPINFRA_MIN_APP_VERSION'),
      });
    const picked = shouldWithholdGroq(sttProvider) ? undefined : this.pickClientKey();
    const groqApiKey = picked?.key ?? null;
    const ttsEnv = this.config.get<string>('DEFAULT_TTS_MODE', 'cloudGrpc');
    const defaultTtsMode = [
      'client',
      'server',
      'cloud',
      'cloudGrpc',
      'device',
      'deviceAuto',
    ].includes(ttsEnv)
      ? ttsEnv
      : 'cloudGrpc';

    const geminiApiKey = this.config.get<string>('GEMINI_API_KEY');
    const rawPrimary = this.config.get<string>(
      'GEMINI_TTS_MODEL',
      'gemini-3.1-flash-tts-preview',
    );
    // Older Gemini Direct clients treat this as a single model id — never send a list.
    const geminiTtsModel =
      rawPrimary.split(/[,;]/).map((m) => m.trim()).find(Boolean) ??
      'gemini-3.1-flash-tts-preview';
    const geminiTtsFallbackModels = this.config.get<string>(
      'GEMINI_TTS_FALLBACK_MODELS',
      // lite id is often 404 on Developer API; pro-preview is the reliable unary TTS.
      'gemini-2.5-pro-preview-tts,gemini-2.5-flash-preview-tts',
    );
    const geminiTtsVoice = this.config.get<string>('GEMINI_TTS_VOICE', 'Sadachbia');

    const cloudTtsApiKey = this.config.get<string>('GOOGLE_CLOUD_TTS_API_KEY');
    const cloudTtsModel = this.config.get<string>(
      'GOOGLE_CLOUD_TTS_MODEL',
      'gemini-2.5-flash-tts',
    );
    const cloudTtsVoice = this.config.get<string>(
      'GOOGLE_CLOUD_TTS_VOICE',
      geminiTtsVoice,
    );
    const cloudTtsProjectId = this.config.get<string>('GOOGLE_CLOUD_PROJECT');
    const cloudTtsTokenEnabled = this.isCloudTtsTokenConfigured();

    return {
      groqApiKey,
      groqKeyId: picked?.keyId ?? null,
      sttFallback: groqApiKey ? null : 'gcp',
      sttProvider: issueTogether
        ? 'together'
        : issueOpenRouterPrimary
          ? 'openrouter'
          : issueDeepinfra
            ? 'deepinfra'
            : null,
      togetherApiKey: issueTogether ? togetherApiKey : null,
      togetherModel: issueTogether
        ? (this.config.get<string>('TOGETHER_STT_MODEL')?.trim() ||
          TOGETHER_STT_MODEL)
        : null,
      openrouterApiKey: issueOpenRouter ? openrouterApiKey : null,
      openrouterModel: issueOpenRouter
        ? (this.config.get<string>('OPENROUTER_STT_MODEL')?.trim() ||
          OPENROUTER_STT_MODEL)
        : null,
      deepinfraApiKey: issueDeepinfra ? deepinfraApiKey : null,
      deepinfraModel: issueDeepinfra
        ? (this.config.get<string>('DEEPINFRA_STT_MODEL')?.trim() ||
          DEEPINFRA_STT_MODEL)
        : null,
      defaultTtsMode,
      geminiApiKey: geminiApiKey ?? null,
      geminiTtsModel,
      geminiTtsFallbackModels,
      geminiTtsVoice,
      // Prefer token minting; keep API key only as optional legacy fallback.
      cloudTtsApiKey: cloudTtsTokenEnabled ? null : (cloudTtsApiKey ?? null),
      cloudTtsModel,
      cloudTtsVoice,
      cloudTtsProjectId: cloudTtsProjectId ?? null,
      cloudTtsTokenEnabled,
    };
  }

  /** One key per client config fetch — spreads Whisper RPM across the pool. */
  private pickClientKey(): GroqClientKey | undefined {
    return pickGroqApiKeyForClient(
      resolveGroqApiKeys((key) => this.config.get<string>(key)),
    );
  }

  private isCloudTtsTokenConfigured(): boolean {
    const json = this.config
      .get<string>('GOOGLE_CLOUD_TTS_CREDENTIALS_JSON')
      ?.trim();
    if (json) return true;
    const email = this.config
      .get<string>('GOOGLE_CLOUD_TTS_CLIENT_EMAIL')
      ?.trim();
    const key = this.config.get<string>('GOOGLE_CLOUD_TTS_PRIVATE_KEY')?.trim();
    return Boolean(email && key);
  }
}

/** @deprecated Open legacy route for old app builds. Remove after LEGACY_API_SUNSET. */
@Controller('api/config')
@UseGuards(RateLimitGuard)
@UseInterceptors(LegacyApiInterceptor)
@RateLimit({ name: 'config-legacy', windowMs: 60_000, perUser: 20, perIp: 120 })
export class ConfigKeysController extends ConfigKeysRoutes {
  constructor(config: ConfigService) {
    super(config);
  }
}

/** v2: a known app user is required, and fetches are rate limited. */
@Controller('api/v2/config')
@UseGuards(RateLimitGuard, AnonymousUserGuard)
@RateLimit({ name: 'config', windowMs: 60_000, perUser: 20, perIp: 120 })
export class ConfigKeysV2Controller extends ConfigKeysRoutes {
  constructor(config: ConfigService) {
    super(config);
  }
}
