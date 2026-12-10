ALTER TABLE `predefined_bulk_run_items` ADD `revision_status` text;--> statement-breakpoint
ALTER TABLE `predefined_bulk_runs` ADD `workflow_version` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `predefined_bulk_runs` ADD `feedback_text` text;--> statement-breakpoint
ALTER TABLE `predefined_bulk_runs` ADD `confirmed_episode_targets` text;--> statement-breakpoint
ALTER TABLE `predefined_bulk_runs` ADD `approved_by` text REFERENCES users(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `predefined_bulk_runs` ADD `approved_at` integer;--> statement-breakpoint
ALTER TABLE `predefined_bulk_runs` ADD `approval_metadata` text;
