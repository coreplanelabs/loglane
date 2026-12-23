CREATE TABLE `workspace_visits` (
	`workspace_id` text PRIMARY KEY NOT NULL,
	`last_visited_at` integer NOT NULL,
	`visits` integer DEFAULT 0 NOT NULL
);
