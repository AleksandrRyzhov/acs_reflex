-- Step 102, operator's decision: the terminal's picture settings change only
-- when the operator picks a mode in our UI. NULL — not managed: the server
-- leaves the terminal as it is and keeps no photos (ADR-0017, п. 2).
ALTER TABLE "devices" ALTER COLUMN "passage_photos_mode" DROP NOT NULL,
ALTER COLUMN "passage_photos_mode" DROP DEFAULT;

-- 'denied' of the previous migration was a default, not anyone's choice.
UPDATE "devices" SET "passage_photos_mode" = NULL;
