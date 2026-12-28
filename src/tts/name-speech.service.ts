import { nameVoiceForThisApp } from '../common/request-app';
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
/** Later lines come mid-lesson, so they give up sooner. */
const TURN_WAIT_MS = 4_000;
const PLAIN_WAIT_MS = 3_000;
const RETRY_FAILED_MS = 60 * 60 * 1000;
/** What lessons call a learner who never gave a name. Not worth saying aloud. */
const NO_NAME = new Set([learnerNameFallback('thai'), learnerNameFallback('english')]);

type SpokenName = {
  say: string;
  status: string;
  version: string;
  updatedAt: Date;
};

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };
/** A name being made. Each line can be played before the others are done. */
type NameJob = { lines: Deferred<string | null>[]; done: Promise<void> };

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
  private readonly running = new Map<string, NameJob>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly chat: GeminiChatService,
    private readonly firebase: FirebaseAdminService,
    private readonly cloudTts: CloudTtsAuthService,
  ) {}

  /** Starts on a name as soon as it is typed, so the first lesson does not wait. */
  prepareAhead(displayName: string | null | undefined): void {
    const name = spokenNameKey(displayName);
    if (!nameVoiceForThisApp() || !name || !this.cloudTts.isConfigured()) return;
    void this.find(name).catch((error) => this.warn(error));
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
    if (!nameVoiceForThisApp()) return null;
    const line = nameLineFor(spoken, firstName);
    const name = spokenNameKey(firstName);
    const bucket = this.firebase.getStorageBucket();
    if (!line || !name || !bucket || !this.cloudTts.isConfigured()) return null;
    const index = NAME_LINES.indexOf(line);
    try {
      const path =
        (NO_NAME.has(name) ? null : await within(this.linePathFor(name, index), index === 0 ? WAIT_MS : TURN_WAIT_MS)) ??
        (await within(this.linePathFor('', index), PLAIN_WAIT_MS));
      return path && ttsClipPublicUrl(bucket, path);
    } catch (error) {
      this.warn(error);
      return null;
    }
  }

  /** Where a finished line is, as soon as that line is. Null when the name cannot be said. */
  private async linePathFor(name: string, index: number): Promise<string | null> {
    const found = await this.find(name);
    if ('job' in found) {
      return found.job.lines[index].promise;
    }
    return found.row.status === 'ready'
      ? linePath(found.row.version, found.row.say, index)
      : null;
  }

  /** What is kept for a name, or the work that is making it. */
  private async find(name: string): Promise<{ row: SpokenName } | { job: NameJob }> {
    const { version } = loadNameLineParts();
    const row = await this.prisma.spokenName.findUnique({ where: { name } });
    if (row) {
      const current = row.version === version;
      const retry =
        row.status === 'failed' && Date.now() - row.updatedAt.getTime() > RETRY_FAILED_MS;
      if (current && !retry) return { row };
    }
    let job = this.running.get(name);
    if (!job) {
      const lines = NAME_LINES.map(() => deferred<string | null>());
      job = { lines, done: this.make(name, row, lines) };
      this.running.set(name, job);
      void job.done
        .catch((error) => this.warn(error))
        .finally(() => {
          for (const line of lines) line.resolve(null);
          this.running.delete(name);
        });
    }
    return { job };
  }

  private async make(name: string, kept: SpokenName | null, lines: NameJob['lines']) {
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
      else await this.joinLines(version, say, lines);
    } catch (cause) {
      status = 'failed';
      error = String(cause instanceof Error ? cause.message : cause).slice(0, 180);
      // The name itself stays out of the logs.
      this.logger.warn(`Spoken name failed: ${error}`);
    }
    const data = { say, status, version, error };
    await this.prisma.spokenName.upsert({
      where: { name },
      create: { name, ...data },
      update: data,
    });
  }

  /** The opening comes first: a lesson may be waiting for it on its loading page. */
  private async joinLines(
    version: string,
    say: string,
    lines: NameJob['lines'],
  ): Promise<void> {
    const { parts } = loadNameLineParts();
    const started = Date.now();
    const clip = say ? await this.recordName(say) : null;
    const recorded = Date.now();
    const uploads: Promise<boolean>[] = [];
    for (const [index, line] of NAME_LINES.entries()) {
      const steps = clip ? line.steps : stepsWithoutName(line.steps);
      const audio = joinClips(
        steps.map((step) => {
          if (typeof step === 'number') return step;
          const part = step === NAME_STEP ? clip : parts.get(step);
          if (!part) throw new Error(`missing recording: ${step}`);
          return part;
        }),
      );
      const path = linePath(version, say, index);
      const mp3 = await pcmToMp3(floatsToPcm(audio), NAME_AUDIO_RATE);
      uploads.push(
        this.firebase.uploadPublicFile(path, mp3, 'audio/mpeg').then((uploaded) => {
          lines[index].resolve(uploaded ? path : null);
          if (index === 0) {
            this.logger.log(
              `Spoken name: voice ${recorded - started} ms, opening ${Date.now() - recorded} ms`,
            );
          }
          return Boolean(uploaded);
        }),
      );
    }
    if ((await Promise.all(uploads)).includes(false)) throw new Error('upload failed');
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

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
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
