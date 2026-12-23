CREATE TABLE `public_links` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`workspace_id` text NOT NULL,
	`resource_id` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `public_links_workspace_idx` ON `public_links` (`workspace_id`);--> statement-breakpoint
CREATE INDEX `public_links_resource_idx` ON `public_links` (`resource_id`);