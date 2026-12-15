import { defineConfig } from 'vitest/config';
import { readFileSync } from 'node:fs';

/** Wrangler bundles `*.md` imports as text modules; mirror that for vitest. */
const mdAsText = {
  name: 'md-as-text',
  enforce: 'pre' as const,
  load(id: string) {
    const file = id.split('?')[0];
    if (file.endsWith('.md')) return `export default ${JSON.stringify(readFileSync(file, 'utf8'))};`;
    return null;
  },
};

export default defineConfig({
  plugins: [mdAsText],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    reporters: process.env.CI ? ['dot'] : ['default'],
  },
});
