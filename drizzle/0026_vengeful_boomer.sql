CREATE TABLE `comic_dash_episode_bindings` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`writer_section_uid` text NOT NULL,
	`episode_number` integer NOT NULL,
	`import_batch_id` text NOT NULL,
	`writer_baseline_hash` text NOT NULL,
	`writer_mirror_hash` text NOT NULL,
	`handoff_status` text DEFAULT 'handoff_reserved' NOT NULL,
	`source_episode_id` text,
	`comic_dash_content_hash` text,
	`source_revision` text,
	`locally_diverged_at` integer,
	`last_synced_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`import_batch_id`) REFERENCES `handoff_exports`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_comic_dash_episode_binding_doc_uid` ON `comic_dash_episode_bindings` (`document_id`,`writer_section_uid`);--> statement-breakpoint
CREATE INDEX `idx_comic_dash_episode_binding_doc_number` ON `comic_dash_episode_bindings` (`document_id`,`episode_number`);--> statement-breakpoint
CREATE INDEX `idx_comic_dash_episode_binding_source` ON `comic_dash_episode_bindings` (`source_episode_id`);--> statement-breakpoint
CREATE TABLE `comic_dash_export_episode_releases` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`export_id` text NOT NULL,
	`writer_section_uid` text NOT NULL,
	`episode_number` integer NOT NULL,
	`upstream_status` text NOT NULL,
	`upstream_checked_at` integer NOT NULL,
	`confirmed_by` text NOT NULL,
	`released_at` integer NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`export_id`) REFERENCES `handoff_exports`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`confirmed_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_comic_dash_export_release_export_uid` ON `comic_dash_export_episode_releases` (`export_id`,`writer_section_uid`);--> statement-breakpoint
CREATE INDEX `idx_comic_dash_export_release_doc` ON `comic_dash_export_episode_releases` (`document_id`,`released_at`);--> statement-breakpoint
CREATE TABLE `comic_dash_sync_redemptions` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`comic_dash_sync_id` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`encrypted_sync_code` text,
	`redeemed_at` integer,
	`revision_credential_expires_at` integer,
	`status` text DEFAULT 'redeeming' NOT NULL,
	`session_id` text,
	`failure_code` text,
	`failure_message` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`) REFERENCES `comic_dash_sync_sessions`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_comic_dash_redemption_doc_source` ON `comic_dash_sync_redemptions` (`document_id`,`comic_dash_sync_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_comic_dash_redemption_idempotency` ON `comic_dash_sync_redemptions` (`idempotency_key`);
