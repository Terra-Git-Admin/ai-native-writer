CREATE TABLE `studio_workspaces` (
	`id` text PRIMARY KEY NOT NULL,
	`scope` text NOT NULL,
	`owner_id` text NOT NULL,
	`document_id` text,
	`title` text DEFAULT 'New conversation' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`draft_text` text DEFAULT '' NOT NULL,
	`instructions` text DEFAULT '' NOT NULL,
	`instructions_locked` integer DEFAULT false NOT NULL,
	`active_run_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`last_message_at` integer,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_studio_workspaces_owner_updated` ON `studio_workspaces` (`owner_id`,`updated_at`);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_studio_workspaces_document_owner` ON `studio_workspaces` (`scope`,`document_id`,`owner_id`);
--> statement-breakpoint
CREATE TABLE `studio_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`metadata` text,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`edited_at` integer,
	FOREIGN KEY (`workspace_id`) REFERENCES `studio_workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `idx_studio_messages_workspace_created` ON `studio_messages` (`workspace_id`,`created_at`);
--> statement-breakpoint
CREATE TABLE `studio_context_refs` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`document_id` text NOT NULL,
	`tab_id` text NOT NULL,
	`added_by` text NOT NULL,
	`added_at` integer NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `studio_workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tab_id`) REFERENCES `tabs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`added_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_studio_context_workspace_tab` ON `studio_context_refs` (`workspace_id`,`tab_id`);
--> statement-breakpoint
CREATE INDEX `idx_studio_context_workspace` ON `studio_context_refs` (`workspace_id`);
--> statement-breakpoint
CREATE TABLE `studio_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`user_message_id` text NOT NULL,
	`assistant_message_id` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`idempotency_key` text NOT NULL,
	`model_id` text NOT NULL,
	`thinking` integer DEFAULT false NOT NULL,
	`request_json` text NOT NULL,
	`partial_output` text DEFAULT '' NOT NULL,
	`result_text` text,
	`response_metadata` text,
	`failure_reason` text,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`completed_at` integer,
	FOREIGN KEY (`workspace_id`) REFERENCES `studio_workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_message_id`) REFERENCES `studio_messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`assistant_message_id`) REFERENCES `studio_messages`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_studio_runs_workspace_idempotency` ON `studio_runs` (`workspace_id`,`idempotency_key`);
--> statement-breakpoint
CREATE INDEX `idx_studio_runs_workspace_status` ON `studio_runs` (`workspace_id`,`status`);
