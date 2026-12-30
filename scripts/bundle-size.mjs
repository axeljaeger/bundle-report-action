// Prints the bundle size of a build as Markdown, compared to another build if there is one.
// Usage: node bundle-size.mjs <build> <analyzed build> <stats file> [<build> <analyzed build> <stats file> to compare with]
// <build> is measured for the sizes. <analyzed build> is the same app built with source maps. It belongs to the
// stats file, which is the JSON report of Sonda or the stats file of the Angular CLI.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

const BAR_LENGTH = 20;
const EXTENSIONS = ['.js', '.css', '.wasm'];

// Finds a file by a path that may start with folders which are not part of the build directory,
// like the base path in index.html or "dist/" in the stats file
function findFile(directory, path) {
  const segments = path.split(/[?#]/)[0].split('/').filter(Boolean);
  for (let start = 0; start < segments.length; start++) {
    const file = resolve(directory, ...segments.slice(start));
    if (existsSync(file)) return file;
  }
  return undefined;
}

// Follows index.html and static imports. Everything else is only loaded when it is needed.
function findInitialFiles(directory) {
  const html = readFileSync(join(directory, 'index.html'), 'utf8');
  const queue = [...html.matchAll(/(?:src|href)="([^":]+\.(?:js|css)(?:\?[^"]*)?)"/g)]
    .map(([, path]) => findFile(directory, path))
    .filter(Boolean);
  const initial = new Set();
  for (const file of queue) {
    if (initial.has(file) || !existsSync(file)) continue;
    initial.add(file);
    if (extname(file) !== '.js') continue;
    for (const [, path] of readFileSync(file, 'utf8').matchAll(/\b(?:from|import)\s*["'](\.[^"']+)["']/g)) {
      queue.push(resolve(dirname(file), path));
    }
  }
  return initial;
}

function measure(directory) {
  const initialFiles = findInitialFiles(directory);
  const sizes = { initial: { raw: 0, gzip: 0 }, lazy: { raw: 0, gzip: 0 }, total: { raw: 0, gzip: 0 } };
  for (const entry of readdirSync(directory, { recursive: true })) {
    if (!EXTENSIONS.includes(extname(entry))) continue;
    const file = resolve(directory, entry);
    const content = readFileSync(file);
    const raw = content.length;
    const gzip = gzipSync(content).length;
    for (const group of [initialFiles.has(file) ? 'initial' : 'lazy', 'total']) {
      sizes[group].raw += raw;
      sizes[group].gzip += gzip;
    }
  }
  return sizes;
}

function getPackageName(path) {
  const [, name] = path.match(/.*node_modules\/((?:@[^/]+\/)?[^/]+)/) ?? [];
  if (name) return `\`${name}\``;
  return path.startsWith('src/') ? 'App' : 'Other';
}

// Returns the bytes that each package contributes to the initial load and on demand,
// after tree-shaking and minification
function measurePackages(directory, statsFile) {
  const stats = JSON.parse(readFileSync(statsFile, 'utf8'));
  const modules = stats.outputs
    ? Object.entries(stats.outputs)
        .filter(([name]) => name.endsWith('.js'))
        .flatMap(([chunk, output]) => {
          // Angular optimizes the files again after measuring the modules, so scale them to the final size
          const inputs = Object.entries(output.inputs);
          const sum = inputs.reduce((total, [, input]) => total + input.bytesInOutput, 0);
          return inputs.map(([path, input]) => ({
            chunk,
            path,
            size: (input.bytesInOutput / (sum || 1)) * output.bytes,
          }));
        })
    : stats.resources
        .filter((resource) => resource.kind === 'chunk')
        .map((resource) => ({ chunk: resource.parent, path: resource.name, size: resource.uncompressed }));
  const initialFiles = findInitialFiles(directory);
  const packages = new Map();
  for (const { chunk, path, size } of modules) {
    const name = getPackageName(path);
    if (!packages.has(name)) packages.set(name, { initial: 0, lazy: 0 });
    packages.get(name)[initialFiles.has(findFile(directory, chunk)) ? 'initial' : 'lazy'] += size;
  }
  for (const sizes of packages.values()) {
    sizes.initial = Math.round(sizes.initial);
    sizes.lazy = Math.round(sizes.lazy);
  }
  return packages;
}

const formatSize = (bytes) => `${(bytes / 1000).toFixed(1)} kB`;

function formatDelta(now, before) {
  const delta = now - before;
  if (delta === 0) return '±0';
  const sign = delta > 0 ? '+' : '−';
  const color = delta > 0 ? '🔴' : '🟢';
  const size = Math.abs(delta) < 1000 ? `${Math.abs(delta)} B` : formatSize(Math.abs(delta));
  const relative = before > 0 ? (Math.abs(delta) / before) * 100 : 0;
  const percent = relative >= 0.05 ? ` (${sign}${relative.toFixed(1)} %)` : '';
  return `${color} ${sign}${size}${percent}`;
}

const [directory, analyzedDirectory, statsFile, baseDirectory, baseAnalyzedDirectory, baseStatsFile] =
  process.argv.slice(2);
const sizes = measure(directory);
const base = baseDirectory && existsSync(join(baseDirectory, 'index.html')) ? measure(baseDirectory) : null;
const packages = measurePackages(analyzedDirectory, statsFile);
const basePackages =
  baseStatsFile && existsSync(baseStatsFile) ? measurePackages(baseAnalyzedDirectory, baseStatsFile) : null;

const EMPTY = { initial: 0, lazy: 0 };
const getTotal = ({ initial, lazy }) => initial + lazy;
const rows = [...new Set([...packages.keys(), ...(basePackages?.keys() ?? [])])]
  .map((name) => {
    const now = packages.get(name) ?? EMPTY;
    const before = basePackages ? (basePackages.get(name) ?? EMPTY) : undefined;
    const change = before ? Math.abs(now.initial - before.initial) + Math.abs(now.lazy - before.lazy) : 0;
    return { name, now, before, change, total: getTotal(now) };
  })
  .sort((a, b) => b.total - a.total);

// Draws all packages as one bar of colored squares. Packages too small for a square are combined.
function formatBar() {
  const total = rows.reduce((sum, row) => sum + row.total, 0);
  const colors = ['🟦', '🟪', '🟧', '🟨', '🟫'];
  const parts = rows
    .slice(0, colors.length)
    .map((row, index) => ({ name: row.name, color: colors[index], share: row.total / (total || 1) }))
    .filter(({ share }) => Math.round(share * BAR_LENGTH) > 0);
  const rest = 1 - parts.reduce((sum, { share }) => sum + share, 0);
  if (rest > 0.005) parts.push({ name: 'Rest', color: '⬜', share: rest });
  if (parts.length === 0) return [];
  const squares = parts.map(({ share }) => Math.max(1, Math.round(share * BAR_LENGTH)));
  squares[0] += BAR_LENGTH - squares.reduce((sum, count) => sum + count, 0);
  return [
    `${parts.map(({ color }, index) => color.repeat(squares[index])).join('')}<br>`,
    parts.map(({ name, color, share }) => `${color} ${name} ${Math.round(share * 100)} %`).join(' · '),
  ];
}

const formatCell = (now, before) =>
  before === undefined ? formatSize(now) : `${formatSize(now)} ${formatDelta(now, before)}`;

const lines = ['| | Initial load | On demand | Total |', '| :-- | :-- | :-- | :-- |'];
for (const [unit, label] of [
  ['raw', 'Size'],
  ['gzip', 'Gzip'],
]) {
  const cells = ['initial', 'lazy', 'total'].map((group) => formatCell(sizes[group][unit], base?.[group][unit]));
  lines.push(`| ${[label, ...cells].join(' | ')} |`);
}
if (!base) lines.push('', 'The target branch could not be built, so there is no comparison.');

const formatPackageCell = (row, group) =>
  row.now[group] || row.before?.[group] ? formatCell(row.now[group], row.before?.[group]) : '–';

const changedCount = rows.filter((row) => row.change > 0).length;
const changed = basePackages ? `, ${changedCount} changed` : '';
lines.push(
  '',
  ...formatBar(),
  '',
  `<details><summary>${rows.length} packages${changed}</summary>`,
  '',
  '| Package | Initial load | On demand |',
  '| :-- | :-- | :-- |',
  // The biggest changes come first, followed by the unchanged packages by size
  ...rows
    .toSorted((a, b) => b.change - a.change)
    .map((row) => `| ${row.name} | ${formatPackageCell(row, 'initial')} | ${formatPackageCell(row, 'lazy')} |`),
  '',
  '</details>',
);
console.log(lines.join('\n'));
