/**
 * Runs the dependency-free end-to-end suite of the generation pipeline (generation-worker/src/tests/run.ts):
 * it bundles with esbuild and executes with all LLM / news / image HTTP mocked, then asserts a clean exit.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// main replaced the legacy run.ts harness with vitest-native tests (generation-worker/src/__tests__/*), so this wrapper
// only runs while the legacy entry point still exists.
const legacyEntry = path.join(root, 'generation-worker/src/tests/run.ts');

describe.skipIf(!fs.existsSync(legacyEntry))('generation-worker legacy pipeline suite', () => {
  it('passes with no failed checks', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gen-tests-'));
    const out = path.join(dir, 'gen-tests.mjs');
    try {
      await build({
        entryPoints: [legacyEntry],
        bundle: true,
        platform: 'node',
        format: 'esm',
        loader: { '.md': 'text' },
        outfile: out,
        logLevel: 'error',
      });
      const stdout = execFileSync(process.execPath, [out], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      expect(stdout).toMatch(/\d+ passed, 0 failed/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
