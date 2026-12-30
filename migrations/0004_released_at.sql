-- When a song last became Released, for the public feed and for apps such as
-- Audetic Tapes that show fans what is new. Songs released before this
-- migration take their last change as the closest guess.
ALTER TABLE `songs` ADD COLUMN `released_at` integer;
UPDATE `songs` SET `released_at` = `updated_at` WHERE `status` = 'Released';
