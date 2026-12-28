-- Evolution: an artist may share earlier takes of a released song, so fans can
-- hear how it grew. Sharing is per take and off by default: shared_at stays
-- NULL for every take that exists today, so nothing becomes public by
-- surprise. liner_note is public text shown with a shared take; the private
-- `label` never leaves the studio.
ALTER TABLE `takes` ADD COLUMN `shared_at` integer;
ALTER TABLE `takes` ADD COLUMN `liner_note` text;
