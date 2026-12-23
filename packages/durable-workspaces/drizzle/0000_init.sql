CREATE TABLE `saved_queries` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`query` text NOT NULL,
	`created_by` text,
	`last_edited_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`deleted_at` integer,
	`deleted_by` text
);
--> statement-breakpoint
CREATE INDEX `saved_queries_updated_idx` ON `saved_queries` (`updated_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `saved_queries_name_unq` ON `saved_queries` (lower("name")) WHERE "saved_queries"."deleted_at" IS NULL;--> statement-breakpoint
CREATE TABLE `dashboards` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`widgets` text NOT NULL,
	`default_range` text,
	`created_by` text,
	`last_edited_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`deleted_at` integer,
	`deleted_by` text
);
--> statement-breakpoint
CREATE INDEX `dashboards_updated_idx` ON `dashboards` (`updated_at`);--> statement-breakpoint
CREATE TABLE `datasets` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`description` text,
	`disabled_at` integer,
	`scrub` integer DEFAULT true NOT NULL,
	`scrub_detectors` text NOT NULL,
	`scrub_keys` text,
	`rules` text NOT NULL,
	`generated` integer DEFAULT false NOT NULL,
	`created_by` text,
	`last_edited_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`deleted_at` integer,
	`deleted_by` text,
	CONSTRAINT "datasets_slug_check" CHECK("datasets"."slug" = lower("datasets"."slug"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `datasets_slug_unique` ON `datasets` (`slug`) WHERE "datasets"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX `datasets_generated_idx` ON `datasets` (`generated`);--> statement-breakpoint
CREATE TABLE `alert_destinations` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`disabled_at` integer,
	`config` text NOT NULL,
	`secret` text,
	`last_delivery_at` integer,
	`last_delivery_error` text,
	`created_by` text,
	`last_edited_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`deleted_at` integer,
	`deleted_by` text
);
--> statement-breakpoint
CREATE TABLE `alert_incident_events` (
	`id` text PRIMARY KEY NOT NULL,
	`incident_id` text NOT NULL,
	`kind` text NOT NULL,
	`at` integer NOT NULL,
	`actor` text,
	`destination_id` text,
	`ok` integer,
	`detail` text,
	FOREIGN KEY (`incident_id`) REFERENCES `alert_incidents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `alert_incident_events_incident_idx` ON `alert_incident_events` (`incident_id`,`at`);--> statement-breakpoint
CREATE TABLE `alert_incidents` (
	`id` text PRIMARY KEY NOT NULL,
	`source_kind` text NOT NULL,
	`source_id` text NOT NULL,
	`rule_id` text,
	`heartbeat_id` text,
	`title` text NOT NULL,
	`group_key` text DEFAULT '' NOT NULL,
	`group_label` text,
	`status` text DEFAULT 'open' NOT NULL,
	`severity` text NOT NULL,
	`opened_at` integer NOT NULL,
	`resolved_at` integer,
	`resolved_by` text,
	`last_notified_at` integer,
	`acknowledged_at` integer,
	`acknowledged_by` text,
	`last_value` real,
	`threshold` real
);
--> statement-breakpoint
CREATE UNIQUE INDEX `alert_incidents_open_unq` ON `alert_incidents` (`source_id`,`group_key`) WHERE "alert_incidents"."status" = 'open';--> statement-breakpoint
CREATE INDEX `alert_incidents_status_idx` ON `alert_incidents` (`status`,`opened_at`);--> statement-breakpoint
CREATE INDEX `alert_incidents_source_idx` ON `alert_incidents` (`source_id`,`opened_at`);--> statement-breakpoint
CREATE TABLE `alert_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`disabled_at` integer,
	`severity` text DEFAULT 'warning' NOT NULL,
	`query` text NOT NULL,
	`comparator` text NOT NULL,
	`threshold` real NOT NULL,
	`window_minutes` integer NOT NULL,
	`evaluation_interval_minutes` integer DEFAULT 1 NOT NULL,
	`consecutive_breaches` integer DEFAULT 2 NOT NULL,
	`consecutive_healthy` integer DEFAULT 2 NOT NULL,
	`no_data` text DEFAULT 'skip' NOT NULL,
	`renotify_minutes` integer DEFAULT 60 NOT NULL,
	`destination_ids` text NOT NULL,
	`created_by` text,
	`last_edited_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`deleted_at` integer,
	`deleted_by` text
);
--> statement-breakpoint
CREATE INDEX `alert_rules_updated_idx` ON `alert_rules` (`updated_at`);--> statement-breakpoint
CREATE TABLE `heartbeat_monitors` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`token` text NOT NULL,
	`disabled_at` integer,
	`interval_seconds` integer NOT NULL,
	`grace_seconds` integer DEFAULT 0 NOT NULL,
	`destination_ids` text NOT NULL,
	`created_by` text,
	`last_edited_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`deleted_at` integer,
	`deleted_by` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `heartbeat_monitors_token_unq` ON `heartbeat_monitors` (`token`);--> statement-breakpoint
CREATE TABLE `issues` (
	`id` text PRIMARY KEY NOT NULL,
	`fingerprint` text NOT NULL,
	`dataset` text NOT NULL,
	`service` text,
	`exception_type` text NOT NULL,
	`message` text NOT NULL,
	`culprit` text,
	`stacktrace` text,
	`last_trace_id` text,
	`last_span_id` text,
	`first_seen_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`resolved_at` integer,
	`regressed_at` integer,
	`regression_count` integer DEFAULT 0 NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_by` text,
	`last_edited_by` text,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `issues_fingerprint_unique` ON `issues` (`fingerprint`);--> statement-breakpoint
CREATE INDEX `issues_status_last_seen_idx` ON `issues` (`status`,`last_seen_at`);--> statement-breakpoint
CREATE INDEX `issues_status_count_idx` ON `issues` (`status`,`count`);--> statement-breakpoint
CREATE INDEX `issues_last_seen_idx` ON `issues` (`last_seen_at`);--> statement-breakpoint
CREATE INDEX `issues_service_idx` ON `issues` (`service`);--> statement-breakpoint
CREATE TABLE `dashboard_shares` (
	`id` text PRIMARY KEY NOT NULL,
	`dashboard_id` text NOT NULL,
	`widget_id` text,
	`token_ciphertext` text NOT NULL,
	`token_iv` text NOT NULL,
	`token_hash` text NOT NULL,
	`token_hint` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`last_edited_by` text,
	`revoked_at` integer,
	`expires_at` integer,
	`last_viewed_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `dashboard_shares_token_hash_unique` ON `dashboard_shares` (`token_hash`);--> statement-breakpoint
CREATE INDEX `dashboard_shares_dashboard_idx` ON `dashboard_shares` (`dashboard_id`,`revoked_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `dashboard_shares_live_unq` ON `dashboard_shares` (`dashboard_id`,coalesce("widget_id", '')) WHERE "dashboard_shares"."revoked_at" IS NULL;--> statement-breakpoint
CREATE TABLE `markers` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`type` text,
	`url` text,
	`service` text,
	`start_time` integer NOT NULL,
	`end_time` integer,
	`metadata` text,
	`environment` text,
	`release_version` text,
	`repository` text,
	`commit_sha` text,
	`ref` text,
	`author` text,
	`source` text,
	`status` text,
	`tags` text,
	`deleted_at` integer,
	`created_by` text NOT NULL,
	`last_edited_by` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`version` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `markers_start_idx` ON `markers` (`start_time`);--> statement-breakpoint
CREATE INDEX `markers_end_idx` ON `markers` (`end_time`);--> statement-breakpoint
CREATE INDEX `markers_service_start_idx` ON `markers` (`service`,`start_time`);--> statement-breakpoint
CREATE TABLE `mcp_clients` (
	`id` text PRIMARY KEY NOT NULL,
	`caller` text NOT NULL,
	`auth` text NOT NULL,
	`token_id` text,
	`email` text,
	`client_name` text NOT NULL,
	`client_version` text,
	`protocol_version` text,
	`user_agent` text,
	`first_seen_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`sessions` integer DEFAULT 0 NOT NULL,
	`tool_calls` integer DEFAULT 0 NOT NULL,
	`last_tool` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_clients_caller_client_unq` ON `mcp_clients` (`caller`,`client_name`);--> statement-breakpoint
CREATE INDEX `mcp_clients_last_seen_idx` ON `mcp_clients` (`last_seen_at`);--> statement-breakpoint
CREATE TABLE `query_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`kind` text DEFAULT 'results' NOT NULL,
	`visibility` text NOT NULL,
	`object_key` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`range_from` integer NOT NULL,
	`range_to` integer NOT NULL,
	`has_outliers` integer NOT NULL,
	`token_ciphertext` text NOT NULL,
	`token_iv` text NOT NULL,
	`token_hash` text NOT NULL,
	`token_hint` text NOT NULL,
	`created_at` integer NOT NULL,
	`created_by` text,
	`last_edited_by` text,
	`expires_at` integer,
	`revoked_at` integer,
	`last_viewed_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `query_snapshots_token_hash_unique` ON `query_snapshots` (`token_hash`);--> statement-breakpoint
CREATE INDEX `query_snapshots_created_idx` ON `query_snapshots` (`revoked_at`,`created_at`);