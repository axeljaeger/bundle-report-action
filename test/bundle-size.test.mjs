import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const SCRIPT = join(import.meta.dirname, '../scripts/bundle-size.mjs');
const root = mkdtempSync(join(tmpdir(), 'bundle-size-'));

// A build with an entry, a chunk that it imports statically and a chunk that it imports on demand
function createBuild(name, { html = '/base/assets/main.js', lazySize = 2000 } = {}) {
  const directory = join(root, name);
  const files = {
    'index.html': `<script type="module" src="${html}"></script>`,
    'assets/main.js': 'import{a}from"./shared.js";import("./lazy.js")'.padEnd(3000),
    'assets/shared.js': 'export const a=1'.padEnd(1000),
    'assets/lazy.js': 'export const b=1'.padEnd(lazySize),
  };
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, path)), { recursive: true });
    writeFileSync(join(directory, path), content);
  }
  return directory;
}

function writeStats(name, stats) {
  const file = join(root, name);
  writeFileSync(file, JSON.stringify(stats));
  return file;
}

const sondaStats = (lazySize) => ({
  resources: [
    { kind: 'asset', name: 'dist/assets/main.js', uncompressed: 3000 },
    { kind: 'chunk', name: 'src/main.ts', uncompressed: 3000, parent: 'dist/assets/main.js' },
    { kind: 'chunk', name: 'node_modules/@scope/lib/a.js', uncompressed: 1000, parent: 'dist/assets/shared.js' },
    { kind: 'chunk', name: 'node_modules/@scope/lib/b.js', uncompressed: lazySize, parent: 'dist/assets/lazy.js' },
  ],
});

const run = (...args) => execFileSync('node', [SCRIPT, ...args], { encoding: 'utf8' });

test('splits files and packages into initial load and on demand', () => {
  const build = createBuild('plain');
  const output = run(build, build, writeStats('plain.json', sondaStats(2000)));
  assert.match(output, /\| Size \| 4\.0 kB \| 2\.0 kB \| 6\.0 kB \|/);
  assert.match(output, /\| `@scope\/lib` \| 1\.0 kB \| 2\.0 kB \|/);
  assert.match(output, /\| App \| 3\.0 kB \| – \|/);
  assert.match(output, /there is no comparison/);
});

test('shows where a package changed, biggest change first', () => {
  const head = createBuild('head', { lazySize: 2500 });
  const base = createBuild('base');
  const headStats = writeStats('head.json', sondaStats(2500));
  const baseStats = writeStats('base.json', sondaStats(2000));
  const output = run(head, head, headStats, base, base, baseStats);
  assert.match(output, /2 packages, 1 changed/);
  assert.match(output, /\| `@scope\/lib` \| 1\.0 kB ±0 \| 2\.5 kB 🔴 \+500 B \(\+25\.0 %\) \|\n\| App \|/);
});

test('scales the stats of the Angular CLI to the final file size', () => {
  const build = createBuild('angular', { html: 'assets/main.js' });
  const output = run(
    build,
    build,
    writeStats('angular.json', {
      outputs: {
        'assets/main.js': { bytes: 3000, inputs: { 'src/main.ts': { bytesInOutput: 6000 } } },
        'assets/lazy.js': {
          bytes: 2000,
          inputs: { 'node_modules/.pnpm/lib@1.0.0/node_modules/lib/index.js': { bytesInOutput: 4000 } },
        },
      },
    }),
  );
  assert.match(output, /\| App \| 3\.0 kB \| – \|/);
  assert.match(output, /\| `lib` \| – \| 2\.0 kB \|/);
});

test('works without package sizes of the target branch', () => {
  const build = createBuild('partial');
  const output = run(build, build, writeStats('partial.json', sondaStats(2000)), build, 'missing', 'missing.json');
  assert.match(output, /\| Size \| 4\.0 kB ±0 \|/);
  assert.match(output, /2 packages<\/summary>/);
});
