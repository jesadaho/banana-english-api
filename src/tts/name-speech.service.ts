import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { FirebaseAdminService } from '../firebase/firebase-admin.service';
import { GeminiChatService } from '../gemini/gemini-chat.service';
import { learnerNameFallback } from '../lessons/lesson-prompt';
import { PrismaService } from '../prisma/prisma.service';
import { CloudTtsAuthService } from './cloud-tts-auth.service';
import {
  floatsToPcm,
  joinClips,
  NAME_AUDIO_RATE,
  pcmToFloats,
  pickTake,
  trimAndLevel,
  wavPcm,
} from './name-audio';
import {
  loadNameLineParts,
  NAME_LINES,
  NAME_STEP,
  nameLineFor,
  stepsWithoutName,
} from './name-lines';
import { nameSpeechRequest } from './name-speech';
import { pcmToMp3 } from './speech-mp3';
import { TTS_BANK_MODEL } from './tts-bank';
import { ttsClipPublicUrl } from './tts-clip';

const TAKES = 3;
const MAX_NAME_LENGTH = 24;
/**
 * Longest a lesson stays on its loading screen for a name that was not
 * prepared ahead. Making one takes about three seconds.
 */
const WAIT_MS = 15_000;
const RETRY_FAILED_MS = 60 * 60 * 1000;
/** What lessons call a learner who never gave a name. Not worth saying aloud. */
const NO_NAME = new Set([learnerNameFallback('thai'), learnerNameFallback('english')]);

type SpokenName = {
  say: string;
  status: string;
  version: string;
  updatedAt: Date;
};

/** First word of what the learner typed: the part Teacher B says. */
export function spokenNameKey(displayName: string | null | undefined): string {
  return (displayName ?? '').normalize('NFC').trim().split(/\s+/)[0]!.toLowerCase();
}

/**
 * Teacher B says a learner's name inside recorded sentences. Only the name is
 * made for the learner; it is joined to the shared parts and kept as finished
 * files, so apps play it like any other recorded line.
 */
@Injectable()
export class NameSpeechService {
  private readonly logger = new Logger(NameSpeechService.name);
  private readonly running = new Map<string, Promise<SpokenName>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly chat: GeminiChatService,
    private readonly firebase: FirebaseAdminService,
    private readonly cloudTts: CloudTtsAuthService,
  ) {}

  /** Starts on a name as soon as it is typed, so the first lesson does not wait. */
  prepareAhead(displayName: string | null | undefined): void {
    const name = spokenNameKey(displayName);
    if (!name || !this.cloudTts.isConfigured()) return;
    void this.prepared(name).catch((error) => this.warn(error));
  }

  /**
   * File for a lesson line that says the name. A name that cannot be said, or
   * is not ready in time, gives the same line without the name. Null for every
   * other line, and when no file could be made.
   */
  async urlFor(
    spoken: string | null | undefined,
    firstName: string | null | undefined,
  ): Promise<string | null> {
    const line = nameLineFor(spoken, firstName);
    const name = spokenNameKey(firstName);
    const bucket = this.firebase.getStorageBucket();
    if (!line || !name || !bucket || !this.cloudTts.isConfigured()) return null;
    const index = NAME_LINES.indexOf(line);
    try {
      const named = NO_NAME.has(name) ? null : await within(this.prepared(name), WAIT_MS);
      const ready =
        named?.status === 'ready' ? named : await within(this.prepared(''), WAIT_MS);
      if (ready?.status !== 'ready') return null;
      return ttsClipPublicUrl(bucket, linePath(ready.version, ready.say, index));
    } catch (error) {
      this.warn(error);
      return null;
    }
  }

  private async prepared(name: string): Promise<SpokenName> {
    const { version } = loadNameLineParts();
    const kept = await this.prisma.spokenName.findUnique({ where: { name } });
    if (kept) {
      const current = kept.status === 'not_a_name' || kept.version === version;
      const retry =
        kept.status === 'failed' && Date.now() - kept.updatedAt.getTime() > RETRY_FAILED_MS;
      if (current && !retry) return kept;
    }
    let job = this.running.get(name);
    if (!job) {
      job = this.make(name, kept).finally(() => this.running.delete(name));
      this.running.set(name, job);
    }
    return job;
  }

  private async make(name: string, kept: SpokenName | null): Promise<SpokenName> {
    const { version } = loadNameLineParts();
    let say = kept?.say ?? '';
    let status = 'ready';
    let error: string | null = null;
    try {
      if (name && !say) {
        say =
          (name.length <= MAX_NAME_LENGTH && (await this.chat.readSpokenName(name))) || '';
      }
      if (name && !say) status = 'not_a_name';
      else await this.joinLines(version, say);
    } catch (cause) {
      status = 'failed';
      error = String(cause instanceof Error ? cause.message : cause).slice(0, 180);
      // The name itself stays out of the logs.
      this.logger.warn(`Spoken name failed: ${error}`);
    }
    const data = { say, status, version, error };
    return this.prisma.spokenName.upsert({
      where: { name },
      create: { name, ...data },
      update: data,
    });
  }

  /** Every line with this name in it, uploaded together. */
  private async joinLines(version: string, say: string): Promise<void> {
    const { parts } = loadNameLineParts();
    const clip = say ? await this.recordName(say) : null;
    await Promise.all(
      NAME_LINES.map(async (line, index) => {
        const steps = clip ? line.steps : stepsWithoutName(line.steps);
        const audio = joinClips(
          steps.map((step) => {
            if (typeof step === 'number') return step;
            const part = step === NAME_STEP ? clip : parts.get(step);
            if (!part) throw new Error(`missing recording: ${step}`);
            return part;
          }),
        );
        const uploaded = await this.firebase.uploadPublicFile(
          linePath(version, say, index),
          await pcmToMp3(floatsToPcm(audio), NAME_AUDIO_RATE),
          'audio/mpeg',
        );
        if (!uploaded) throw new Error('upload failed');
      }),
    );
  }

  private async recordName(say: string): Promise<Float32Array> {
    const token = await this.cloudTts.mintAccessToken();
    const takes = await Promise.allSettled(
      Array.from({ length: TAKES }, async () => {
        const request = nameSpeechRequest(
          say,
          token.accessToken,
          token.projectId,
          TTS_BANK_MODEL,
        );
        for (let attempt = 1; ; attempt++) {
          const response = await fetch(request.url, {
            ...request.init,
            signal: AbortSignal.timeout(10_000),
          });
          if (response.ok) {
            const body = (await response.json()) as { audioContent?: string };
            const wav = Buffer.from(body.audioContent ?? '', 'base64');
            return trimAndLevel(pcmToFloats(wavPcm(wav)));
          }
          if (attempt === 3) throw new Error(`name voice answered ${response.status}`);
          await new Promise((done) => setTimeout(done, 400 * attempt));
        }
      }),
    );
    const good = takes.flatMap((take) => (take.status === 'fulfilled' ? [take.value] : []));
    if (!good.length) throw (takes[0] as PromiseRejectedResult).reason;
    return pickTake(good);
  }

  private warn(error: unknown): void {
    this.logger.warn(`Spoken name failed: ${String(error).slice(0, 180)}`);
  }
}

function linePath(version: string, say: string, index: number): string {
  const who = say ? createHash('sha256').update(say).digest('hex').slice(0, 24) : 'plain';
  return `tts/names/v2/${version}/${who}/${index}.mp3`;
}

/** Null when it takes too long. The work itself carries on. */
async function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<null>((done) => {
        timer = setTimeout(() => done(null), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    // A late failure is already logged where it happens.
    work.catch(() => undefined);
  }
}
