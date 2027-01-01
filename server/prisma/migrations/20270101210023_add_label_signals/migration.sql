-- AlterTable
ALTER TABLE "Repository" ADD COLUMN     "hasGoodFirstIssueLabel" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "hasHelpWantedLabel" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "labelSignalsObservedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Repository_hasGoodFirstIssueLabel_idx" ON "Repository"("hasGoodFirstIssueLabel");
