-- Step 102, operator's decision: no "refusals only" — passage photos are on or
-- off. NULL — not managed: the terminal is left as it is and no photo is kept
-- until the operator decides (ADR-0017, п. 2). The mode column held nothing
-- chosen by anyone yet (NULL on every row since the previous migration);
-- its CHECK goes with it.
ALTER TABLE "devices" DROP COLUMN "passage_photos_mode",
ADD COLUMN "passage_photos" BOOLEAN;
