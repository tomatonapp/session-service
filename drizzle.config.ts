/** What `drizzle-kit generate` reads in the session service: the tables a session is kept in, and where it writes a migration for what changed in them. */
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
	dialect: 'sqlite',
	schema: ['./src/sync/sync_tables.ts', './src/async/async_tables.ts'],
	out: './migrations',
});
