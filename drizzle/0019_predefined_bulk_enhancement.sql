ALTER TABLE `predefined_bulk_runs` ADD `run_kind` text DEFAULT 'generate' NOT NULL;--> statement-breakpoint
ALTER TABLE `predefined_bulk_runs` ADD `source_run_id` text;