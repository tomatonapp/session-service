CREATE TABLE `agent_actor` (
	`actor_index` integer PRIMARY KEY NOT NULL,
	`agent` text NOT NULL,
	`context` text NOT NULL,
	`random` text NOT NULL,
	`scene` integer,
	`action` text
);
--> statement-breakpoint
CREATE TABLE `record_line` (
	`line_number` integer PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`line` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `session_standing` (
	`id` integer PRIMARY KEY NOT NULL,
	`scene` integer NOT NULL,
	`is_over` integer NOT NULL,
	`has_failed` integer NOT NULL,
	`active_actors` text NOT NULL,
	`runner_state` text NOT NULL,
	`order_random` text NOT NULL,
	`recorder` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `session_start` (
	`id` integer PRIMARY KEY NOT NULL,
	`tomaton` text NOT NULL,
	`actor_count` integer NOT NULL,
	`seeds` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `submitted_action` (
	`actor_index` integer PRIMARY KEY NOT NULL,
	`action` text NOT NULL
);
