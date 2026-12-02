-- Karaoke word times for on-video captions. Null for clips that only have a line range.
ALTER TABLE "ClipSentence" ADD COLUMN "words" JSONB;
