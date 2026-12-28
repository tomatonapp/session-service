/**
 * The package's tests, run in Node. Where `@tomatonapp/tomaton-v1` is linked
 * and Node reads it from its sources, by the condition `tomatonapp-sources`
 * of its `exports`, Vitest is told the condition too, and does not read what
 * its build wrote; where it is installed, it has no sources, and is read from
 * its build.
 */
import { defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

/** Whether Node reads the packages from their sources here. */
const READS_SOURCES = import.meta.resolve('@tomatonapp/tomaton-v1').endsWith('.ts');

export default defineConfig({
	ssr: { resolve: { conditions: READS_SOURCES ? ['tomatonapp-sources', ...defaultServerConditions] : [...defaultServerConditions] } },
});
