CREATE TABLE `comic_dash_sync_apply_receipts` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`document_id` text NOT NULL,
	`source_revision` text NOT NULL,
	`decision_set_hash` text NOT NULL,
	`before_version_ids_json` text NOT NULL,
	`after_tab_hashes_json` text NOT NULL,
	`result_json` text NOT NULL,
	`applied_by` text NOT NULL,
	`applied_at` integer NOT NULL,
	`undone_by` text,
	`undone_at` integer,
	FOREIGN KEY (`session_id`) REFERENCES `comic_dash_sync_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`applied_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`undone_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `comic_dash_sync_apply_receipts_session_id_unique` ON `comic_dash_sync_apply_receipts` (`session_id`);--> statement-breakpoint
CREATE INDEX `idx_comic_dash_sync_receipt_doc_applied` ON `comic_dash_sync_apply_receipts` (`document_id`,`applied_at`);--> statement-breakpoint
CREATE TABLE `comic_dash_sync_deltas` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`category` text NOT NULL,
	`review_unit` text NOT NULL,
	`source_entity_id` text NOT NULL,
	`writer_section_uid` text,
	`field_path` text DEFAULT '' NOT NULL,
	`position_index` integer NOT NULL,
	`delta_kind` text NOT NULL,
	`mapping_method` text NOT NULL,
	`mapping_confidence` text NOT NULL,
	`baseline_json` text,
	`current_writer_json` text,
	`comic_dash_json` text NOT NULL,
	`proposed_writer_json` text,
	`edited_writer_json` text,
	`baseline_hash` text,
	`current_writer_hash` text,
	`comic_dash_hash` text NOT NULL,
	`proposed_hash` text,
	`decision` text DEFAULT 'pending' NOT NULL,
	`delete_confirmed` integer DEFAULT false NOT NULL,
	`ingestion_method` text DEFAULT 'deterministic' NOT NULL,
	`decision_by` text,
	`decision_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `comic_dash_sync_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`decision_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_comic_dash_sync_delta_unit` ON `comic_dash_sync_deltas` (`session_id`,`category`,`source_entity_id`,`review_unit`,`field_path`);--> statement-breakpoint
CREATE INDEX `idx_comic_dash_sync_delta_review` ON `comic_dash_sync_deltas` (`session_id`,`category`,`position_index`);--> statement-breakpoint
CREATE TABLE `comic_dash_sync_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`comic_dash_sync_id` text NOT NULL,
	`source_script_id` text NOT NULL,
	`source_revision` text NOT NULL,
	`source_updated_at` integer NOT NULL,
	`package_schema` text NOT NULL,
	`package_version` integer NOT NULL,
	`package_hash` text NOT NULL,
	`package_json` text,
	`package_created_at` integer NOT NULL,
	`package_expires_at` integer NOT NULL,
	`review_expires_at` integer NOT NULL,
	`status` text DEFAULT 'ingesting' NOT NULL,
	`revision` integer DEFAULT 0 NOT NULL,
	`warning_json` text DEFAULT '[]' NOT NULL,
	`failure_code` text,
	`failure_message` text,
	`created_by` text NOT NULL,
	`applied_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`applied_at` integer,
	`undone_at` integer,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`applied_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "ck_comic_dash_sync_revision_nonnegative" CHECK("comic_dash_sync_sessions"."revision" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_comic_dash_sync_doc_source` ON `comic_dash_sync_sessions` (`document_id`,`comic_dash_sync_id`);--> statement-breakpoint
CREATE INDEX `idx_comic_dash_sync_doc_status_updated` ON `comic_dash_sync_sessions` (`document_id`,`status`,`updated_at`);--> statement-breakpoint
ALTER TABLE `document_versions` ADD `reason` text;--> statement-breakpoint
ALTER TABLE `document_versions` ADD `source_id` text;--> statement-breakpoint
ALTER TABLE `document_versions` ADD `pinned_until` integer;