import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Min,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';

export class StartSessionDto {
  @ValidateIf((o: StartSessionDto) => !o.sessionType)
  @IsString()
  @IsNotEmpty()
  topicId?: string;

  @IsOptional()
  @IsIn(['simulation', 'training', 'interactive_scenario'])
  sessionType?: 'simulation' | 'training' | 'interactive_scenario';

  @ValidateIf((o: StartSessionDto) => o.sessionType === 'simulation')
  @IsString()
  @IsNotEmpty()
  simulationId?: string;

  @ValidateIf((o: StartSessionDto) => o.sessionType === 'training')
  @IsString()
  @IsNotEmpty()
  lessonId?: string;

  @ValidateIf((o: StartSessionDto) => o.sessionType === 'interactive_scenario')
  @IsString()
  @IsNotEmpty()
  scenarioId?: string;

  /** Placement: onboarding vs Growth/Settings retake vs debug. */
  @IsOptional()
  @IsIn(['onboarding', 'profile_settings', 'growth', 'debug'])
  entrySource?: 'onboarding' | 'profile_settings' | 'growth' | 'debug';

  /** Placement: Teacher Bee has said who he is already → straight to the question. */
  @IsOptional()
  @IsBoolean()
  introduced?: boolean;

  /** Placement: display name from onboarding (do not re-ask). */
  @IsOptional()
  @IsString()
  learnerName?: string;

  @IsOptional()
  @IsBoolean()
  isDailyMission?: boolean;

  /** Free Talk only: 5 / 10 / 15 / 20 minutes (default 5). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn([5, 10, 15, 20])
  durationMinutes?: number;

  /** Free Talk only: Easy / Balanced / English Only (default balanced). */
  @IsOptional()
  @IsIn(['easy', 'balanced', 'englishOnly'])
  languageLevel?: 'easy' | 'balanced' | 'englishOnly';

  /** Training only: Thai-heavy or English-heavy tutor speech (default thai). */
  @IsOptional()
  @IsIn(['thai', 'english'])
  teachingLanguage?: 'thai' | 'english';
}

export class TurnDto {
  @IsOptional()
  @IsString()
  transcript?: string;

  @IsOptional()
  @IsString()
  userSpeechText?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  currentTurn?: number;

  @IsOptional()
  @IsBoolean()
  thaiMixEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  generateAudio?: boolean;

  /** Free Talk: client countdown remaining seconds (wrap-up bias). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  remainingSeconds?: number;

  /**
   * Lessons: `tap` = the answer was built from word chips (Tap Mode), not
   * spoken. Graded exactly — no AI "close" judgement.
   */
  @IsOptional()
  @IsIn(['speech', 'tap'])
  inputMode?: 'speech' | 'tap';
}

class SttWordMetricDto {
  @IsString()
  word!: string;

  @IsOptional()
  @Type(() => Number)
  start?: number;

  @IsOptional()
  @Type(() => Number)
  end?: number;

  @IsOptional()
  @Type(() => Number)
  segmentAvgLogprob?: number;
}

class TurnSpeakingMetricsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  responseLatencyMs?: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  micDurationMs!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  wordCount!: number;

  @IsBoolean()
  usedHint!: boolean;

  @IsBoolean()
  attempted!: boolean;

  @IsOptional()
  @IsString()
  transcript?: string;

  @IsOptional()
  @Type(() => SttWordMetricDto)
  sttWords?: SttWordMetricDto[];

  @IsOptional()
  @IsString({ each: true })
  mispronouncedWords?: string[];
}

class SpeakingMetricsDto {
  @Type(() => TurnSpeakingMetricsDto)
  turns!: TurnSpeakingMetricsDto[];
}

export class EndSessionDto {
  @IsOptional()
  @Type(() => SpeakingMetricsDto)
  speakingMetrics?: SpeakingMetricsDto;

  /** Lesson only: learner chose "I already know this" → record as finished. */
  @IsOptional()
  @IsBoolean()
  markComplete?: boolean;

  /** Level test only: left halfway → a first level from the answers so far. */
  @IsOptional()
  @IsBoolean()
  finishEarly?: boolean;
}

export class ExtractIntroNameDto {
  @IsString()
  @IsNotEmpty()
  transcript!: string;
}
