-- AlterTable
ALTER TABLE "Plan" ADD COLUMN     "minStudents" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "perStudent" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "SchoolSubscription" ADD COLUMN     "students" INTEGER;

-- AlterTable
ALTER TABLE "GatewayOrder" ADD COLUMN     "gstPaise" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "students" INTEGER;

-- The starting price list. Edit it in the app under Schools and plans.
INSERT INTO "Plan" ("id", "name", "description", "pricePaise", "interval", "perStudent", "minStudents", "messagesIncluded", "updatedAt")
VALUES
  ('plan_standard', 'Standard', 'Every module, for every member of staff, parent and driver.', 18000, 'YEARLY', true, 100, 0, CURRENT_TIMESTAMP),
  ('plan_plus', 'Plus', 'Everything in Standard, and fee reminders that reach parents on WhatsApp and SMS.', 30000, 'YEARLY', true, 100, 5, CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING;
