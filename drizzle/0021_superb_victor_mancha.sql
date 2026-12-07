ALTER TABLE `plot_lab_sessions` ADD `season_plan_draft_json` text;--> statement-breakpoint
ALTER TABLE `plot_lab_sessions` ADD `season_route_disposition` text;--> statement-breakpoint
ALTER TABLE `plot_lab_sessions` ADD `season_route_label` text;--> statement-breakpoint
ALTER TABLE `plot_lab_sessions` ADD `season_route_parent_session_id` text;--> statement-breakpoint
ALTER TABLE `plot_lab_sessions` ADD `season_route_fork_phase` text;--> statement-breakpoint
ALTER TABLE `plot_lab_sessions` ADD `season_route_fork_version_id` text;--> statement-breakpoint
ALTER TABLE `plot_lab_sessions` ADD `season_route_mastered_at` integer;--> statement-breakpoint
ALTER TABLE `plot_lab_sessions` ADD `season_route_mastered_by` text REFERENCES users(id);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_plot_lab_sessions_master_route_document` ON `plot_lab_sessions` (`document_id`) WHERE "plot_lab_sessions"."season_route_disposition" = 'master';