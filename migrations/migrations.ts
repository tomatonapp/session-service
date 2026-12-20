/** The migrations of this folder, as Drizzle's migrator is handed them. Written by `src/node/write_migrations_module.ts` of `@tomatonapp/session-service` after drizzle-kit: do not edit. */
export const MIGRATIONS = {
	"journal": {
		"entries": [
			{
				"idx": 0,
				"when": 1797721728044,
				"tag": "0000_session_tables",
				"breakpoints": true
			}
		]
	},
	"migrations": {
		"m0000": "CREATE TABLE `agent_actor` (\n\t`actor_index` integer PRIMARY KEY NOT NULL,\n\t`agent` text NOT NULL,\n\t`context` text NOT NULL,\n\t`random` text NOT NULL,\n\t`scene` integer,\n\t`action` text\n);\n--> statement-breakpoint\nCREATE TABLE `record_line` (\n\t`line_number` integer PRIMARY KEY NOT NULL,\n\t`type` text NOT NULL,\n\t`line` text NOT NULL\n);\n--> statement-breakpoint\nCREATE TABLE `session_standing` (\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`scene` integer NOT NULL,\n\t`is_over` integer NOT NULL,\n\t`has_failed` integer NOT NULL,\n\t`active_actors` text NOT NULL,\n\t`runner_state` text NOT NULL,\n\t`order_random` text NOT NULL,\n\t`recorder` text NOT NULL\n);\n--> statement-breakpoint\nCREATE TABLE `session_start` (\n\t`id` integer PRIMARY KEY NOT NULL,\n\t`tomaton` text NOT NULL,\n\t`actor_count` integer NOT NULL,\n\t`seeds` text NOT NULL\n);\n--> statement-breakpoint\nCREATE TABLE `submitted_action` (\n\t`actor_index` integer PRIMARY KEY NOT NULL,\n\t`action` text NOT NULL\n);\n"
	}
};
