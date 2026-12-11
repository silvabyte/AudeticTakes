-- Agent keys let an AI agent act as the artist over MCP or the JSON API.
-- Only the SHA-256 hash of a key's secret is stored. Revoking a key deletes
-- its row, so a revoked secret can never match again.
CREATE TABLE `agent_keys` (
  `id` text PRIMARY KEY,
  `name` text NOT NULL,
  `prefix` text NOT NULL,
  `token_hash` text NOT NULL UNIQUE,
  `created_at` integer NOT NULL,
  `last_used_at` integer
);
CREATE INDEX `agent_keys_created_idx` ON `agent_keys` (`created_at`);

-- Deployment-wide secrets generated on first use, such as the key that signs
-- expiring audio links.
CREATE TABLE `settings` (
  `key` text PRIMARY KEY,
  `value` text NOT NULL
);
