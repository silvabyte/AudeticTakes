-- Friends: other Audetic sites the artist links to from their public page
-- and their Open Doors manifest, a webring with no central registry. `name` is
-- what the friend's own manifest said when it was last read (verified_at);
-- `lists_back` is whether that manifest listed this site in return.
CREATE TABLE `friends` (
  `origin` text PRIMARY KEY,
  `name` text NOT NULL,
  `position` integer NOT NULL,
  `added_at` integer NOT NULL,
  `verified_at` integer,
  `lists_back` integer NOT NULL DEFAULT 0
);
CREATE INDEX `friends_position_idx` ON `friends` (`position`);
