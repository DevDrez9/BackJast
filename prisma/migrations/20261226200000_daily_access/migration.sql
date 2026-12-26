CREATE TABLE "UserAccessDaily" (
    "day" DATE NOT NULL,
    "userId" TEXT NOT NULL,
    CONSTRAINT "UserAccessDaily_pkey" PRIMARY KEY ("day", "userId"),
    CONSTRAINT "UserAccessDaily_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "UserAccessDaily_userId_idx" ON "UserAccessDaily"("userId");

CREATE TABLE "GuestAccessDaily" (
    "day" DATE NOT NULL,
    "visitorHash" VARCHAR(32) NOT NULL,
    CONSTRAINT "GuestAccessDaily_pkey" PRIMARY KEY ("day", "visitorHash")
);
