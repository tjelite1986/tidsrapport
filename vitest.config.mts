import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Only adds the tsconfig '@/*' path alias, so route modules can be imported in tests.
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./', import.meta.url)) } },
});
