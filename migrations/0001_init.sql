CREATE TABLE `profile` (
  `id` integer PRIMARY KEY CHECK (`id` = 1),
  `name` text NOT NULL,
  `tagline` text NOT NULL DEFAULT '',
  `updated_at` integer NOT NULL
);

CREATE TABLE `albums` (
  `id` text PRIMARY KEY,
  `title` text NOT NULL,
  `created_at` integer NOT NULL
);

CREATE TABLE `songs` (
  `id` text PRIMARY KEY,
  `title` text NOT NULL,
  `status` text NOT NULL DEFAULT 'Private' CHECK (`status` IN ('Private', 'Shadow', 'Released')),
  `album_id` text REFERENCES `albums` (`id`) ON DELETE SET NULL,
  `track_number` integer,
  `primary_take_id` text,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL
);
CREATE INDEX `songs_album_idx` ON `songs` (`album_id`, `track_number`);
CREATE INDEX `songs_updated_idx` ON `songs` (`updated_at`);

CREATE TABLE `takes` (
  `id` text PRIMARY KEY,
  `song_id` text NOT NULL REFERENCES `songs` (`id`) ON DELETE CASCADE,
  `number` integer NOT NULL,
  `label` text,
  `source` text NOT NULL CHECK (`source` IN ('Recording', 'Upload')),
  `mime_type` text NOT NULL,
  `size_bytes` integer NOT NULL,
  `duration_ms` integer,
  `audio_key` text NOT NULL,
  `created_at` integer NOT NULL,
  UNIQUE (`song_id`, `number`)
);

CREATE TABLE `lyric_versions` (
  `id` text PRIMARY KEY,
  `song_id` text NOT NULL REFERENCES `songs` (`id`) ON DELETE CASCADE,
  `body` text NOT NULL,
  `created_at` integer NOT NULL
);
CREATE INDEX `lyric_versions_song_idx` ON `lyric_versions` (`song_id`, `created_at`);

CREATE TABLE `fans` (
  `id` text PRIMARY KEY,
  `username` text NOT NULL UNIQUE COLLATE NOCASE,
  `full_name` text NOT NULL,
  `email` text NOT NULL UNIQUE COLLATE NOCASE,
  `phone` text,
  `mailing_address` text,
  `password_hash` text NOT NULL,
  `created_at` integer NOT NULL
);

CREATE TABLE `sessions` (
  `token_hash` text PRIMARY KEY,
  `role` text NOT NULL CHECK (`role` IN ('Artist', 'Fan')),
  `subject` text NOT NULL,
  `expires_at` integer NOT NULL,
  `created_at` integer NOT NULL
);
CREATE INDEX `sessions_expires_idx` ON `sessions` (`expires_at`);
