CREATE TABLE `voice_intake_apply_receipts` (
	`id` text PRIMARY KEY NOT NULL,
	`document_id` text NOT NULL,
	`approval_id` text NOT NULL,
	`take_id` text NOT NULL,
	`context` text DEFAULT 'story_context' NOT NULL,
	`analyzer_version` text NOT NULL,
	`transcript_hash` text NOT NULL,
	`proposal_hash` text NOT NULL,
	`result_json` text NOT NULL,
	`applied_by` text NOT NULL,
	`applied_at` integer NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`applied_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uq_voice_intake_receipt_doc_approval` ON `voice_intake_apply_receipts` (`document_id`,`approval_id`);--> statement-breakpoint
CREATE INDEX `idx_voice_intake_receipt_doc_take_applied` ON `voice_intake_apply_receipts` (`document_id`,`take_id`,`applied_at`);