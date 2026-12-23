CREATE TABLE `alert` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`kind` text NOT NULL,
	`definition` text NOT NULL,
	`configured_at` integer NOT NULL,
	`last_evaluated_at` integer,
	`last_error` text,
	`open_incidents` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`last_ping_at` integer,
	`last_fail_at` integer,
	`quiet_since` integer
);
--> statement-breakpoint
CREATE TABLE `alert_rule_states` (
	`rule_id` text NOT NULL,
	`group_key` text NOT NULL,
	`group_label` text,
	`consecutive_breaches` integer DEFAULT 0 NOT NULL,
	`consecutive_healthy` integer DEFAULT 0 NOT NULL,
	`last_status` text,
	`last_value` real,
	`last_evaluated_at` integer,
	`last_seen_at` integer,
	`quiet_since` integer,
	PRIMARY KEY(`rule_id`, `group_key`)
);
