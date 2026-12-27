-- Admission numbers, staff ids, parents' phones and tag slugs were unique across the
-- whole platform, so a second school could not use 001. They are now unique per school.
-- Every old value was unique already, so no existing row can break the new rules.

-- DropIndex
DROP INDEX "Tag_slug_key";

-- DropIndex
DROP INDEX "Student_admissionNumber_key";

-- DropIndex
DROP INDEX "Parent_phone_key";

-- DropIndex
DROP INDEX "Teacher_employeeId_key";

-- DropIndex
DROP INDEX "Driver_employeeId_key";

-- AlterTable
ALTER TABLE "Parent" ADD COLUMN     "schoolId" TEXT;

-- A parent belongs to the school of their login, or else of their children.
-- Someone with neither keeps an empty school until they are linked to a child.
UPDATE "Parent" p SET "schoolId" = COALESCE(
  (SELECT u."schoolId" FROM "User" u WHERE u.id = p."userId"),
  (SELECT s."schoolId" FROM "ParentStudent" ps JOIN "Student" s ON s.id = ps."studentId"
    WHERE ps."parentId" = p.id ORDER BY ps.id LIMIT 1)
);

-- CreateIndex
CREATE UNIQUE INDEX "Tag_schoolId_slug_key" ON "Tag"("schoolId", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "Student_schoolId_admissionNumber_key" ON "Student"("schoolId", "admissionNumber");

-- CreateIndex
CREATE UNIQUE INDEX "Parent_schoolId_phone_key" ON "Parent"("schoolId", "phone");

-- CreateIndex
CREATE UNIQUE INDEX "Teacher_schoolId_employeeId_key" ON "Teacher"("schoolId", "employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "Driver_schoolId_employeeId_key" ON "Driver"("schoolId", "employeeId");

-- AddForeignKey
ALTER TABLE "Parent" ADD CONSTRAINT "Parent_schoolId_fkey" FOREIGN KEY ("schoolId") REFERENCES "School"("id") ON DELETE CASCADE ON UPDATE CASCADE;

