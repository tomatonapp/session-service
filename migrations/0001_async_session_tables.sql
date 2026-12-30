CREATE TABLE `async_agent_actor` (
	`actor_index` integer PRIMARY KEY NOT NULL,
	`agent` text NOT NULL,
	`context` text NOT NULL,
	`random` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `async_second` (
	`viewer` integer NOT NULL,
	`second` integer NOT NULL,
	`lines` text NOT NULL,
	PRIMARY KEY(`viewer`, `second`)
);
--> statement-breakpoint
CREATE TABLE `async_session_standing` (
	`id` integer PRIMARY KEY NOT NULL,
	`elapsed_milliseconds` integer NOT NULL,
	`is_over` integer NOT NULL,
	`has_failed` integer NOT NULL,
	`context` text NOT NULL,
	`random` text NOT NULL,
	`order_random` text NOT NULL,
	`last_views` text NOT NULL,
	`result` text,
	`failure` text
);
--> statement-breakpoint
CREATE TABLE `async_session_start` (
	`id` integer PRIMARY KEY NOT NULL,
	`main` text NOT NULL,
	`actor_count` integer NOT NULL,
	`seeds` text NOT NULL,
	`session_milliseconds` integer NOT NULL
);
