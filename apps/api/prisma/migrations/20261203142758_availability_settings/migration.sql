-- CreateTable
CREATE TABLE "AvailabilitySettings" (
    "userId" TEXT NOT NULL,
    "prefs" JSONB NOT NULL,
    "setupDone" BOOLEAN NOT NULL DEFAULT false,
    "homeNudgeDismissed" BOOLEAN NOT NULL DEFAULT false,
    "introDismissed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AvailabilitySettings_pkey" PRIMARY KEY ("userId")
);

-- AddForeignKey
ALTER TABLE "AvailabilitySettings" ADD CONSTRAINT "AvailabilitySettings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
