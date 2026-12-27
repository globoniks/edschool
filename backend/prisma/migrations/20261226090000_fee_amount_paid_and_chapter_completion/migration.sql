-- Track money actually received. Until now nothing did: `amount` is the gross
-- charge, but the dues screens read it as "paid so far", so every pending fee
-- showed as zero due.
ALTER TABLE "FeePayment" ADD COLUMN "amountPaid" DOUBLE PRECISION NOT NULL DEFAULT 0;

UPDATE "FeePayment" SET "amountPaid" = GREATEST("finalAmount", 0) WHERE "status" = 'PAID';

-- Rows marked PARTIAL by hand used `amount` for the part paid, when it is below the total.
UPDATE "FeePayment" SET "amountPaid" = "amount"
WHERE "status" = 'PARTIAL' AND "amount" < "finalAmount";

ALTER TABLE "CurriculumChapter" ADD COLUMN "completedAt" TIMESTAMP(3);
