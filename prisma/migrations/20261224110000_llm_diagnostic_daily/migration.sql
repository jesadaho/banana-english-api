CREATE TABLE "LlmDiagnosticDaily" (
  "day" DATE NOT NULL,
  "provider" TEXT NOT NULL,
  "model" TEXT NOT NULL,
  "mode" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL,
  "calls" INTEGER NOT NULL DEFAULT 0,
  "errors" INTEGER NOT NULL DEFAULT 0,
  "promptChars" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "latencyMs" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "LlmDiagnosticDaily_pkey" PRIMARY KEY ("day","provider","model","mode","attempts")
);
