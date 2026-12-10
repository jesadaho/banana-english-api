-- Live TTS files generated after a bank miss. One row per voice, prompt, and line.
CREATE TABLE "TtsClip" (
    "textKey" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "voice" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "objectPath" TEXT NOT NULL,
    "audioUrl" TEXT,
    "status" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TtsClip_pkey" PRIMARY KEY ("textKey")
);

CREATE INDEX "TtsClip_status_updatedAt_idx" ON "TtsClip"("status", "updatedAt");
