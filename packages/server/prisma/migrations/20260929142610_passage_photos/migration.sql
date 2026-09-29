-- Step 102: passage photos (ADR-0017).
--
-- The photo is not marked in the access_events row: F-KD-3323PMC sends it only
-- in the event stream, apart from the log search that writes the row, and the
-- row is immutable (ban №4). The file is found by (device_id, serial_no, device
-- time) instead, so the column reserved by step 98 is dropped — on the parent,
-- partitions follow (ADR-0008, «Что делать разработчику»). Its CHECK goes with it.
ALTER TABLE "access_events" DROP COLUMN "picture_sha256";

-- none — not kept, denied — refusals only (default), all — every passage.
ALTER TABLE "devices" ADD COLUMN "passage_photos_mode" TEXT NOT NULL DEFAULT 'denied';
ALTER TABLE "devices" ADD CONSTRAINT "devices_passage_photos_mode" CHECK ("passage_photos_mode" IN ('none', 'denied', 'all'));
