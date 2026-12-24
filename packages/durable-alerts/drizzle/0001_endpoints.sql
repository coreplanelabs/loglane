CREATE TABLE `endpoint_hours` (
	`hour` integer PRIMARY KEY NOT NULL,
	`checks` integer NOT NULL,
	`passed` integer NOT NULL,
	`responses` integer NOT NULL,
	`response_time_sum` integer NOT NULL,
	`response_time_max` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `endpoint_results` (
	`at` integer PRIMARY KEY NOT NULL,
	`ok` integer NOT NULL,
	`status` integer NOT NULL,
	`response_time_ms` integer NOT NULL,
	`error` text,
	`conditions` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `alert` ADD `alerting_since` integer;--> statement-breakpoint
ALTER TABLE `alert` ADD `last_alerted_at` integer;