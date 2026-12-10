-- Why a generated live-TTS clip failed, shown on the admin log.
ALTER TABLE "TtsClip" ADD COLUMN "error" TEXT;
