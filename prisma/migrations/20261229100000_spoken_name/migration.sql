-- How Teacher B says a learner's name, and which recordings have it joined in.
CREATE TABLE "SpokenName" (
    "name" TEXT NOT NULL,
    "say" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SpokenName_pkey" PRIMARY KEY ("name")
);
