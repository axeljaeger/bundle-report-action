# bundle-report-action

**See what a pull request does to your bundle, before you merge it.** For Vite and the Angular CLI, powered by [Sonda](https://sonda.dev/).

Every pull request gets a comment like this one. It is updated with every push:

> ### Bundle size
>
> | | Initial load | On demand | Total |
> | :-- | :-- | :-- | :-- |
> | Size | 1118.3 kB 🟢 −443.9 kB (−28.4 %) | 446.0 kB 🔴 +446.0 kB | 1564.3 kB 🔴 +2.1 kB (+0.1 %) |
> | Gzip | 270.4 kB 🟢 −95.3 kB (−26.1 %) | 104.0 kB 🔴 +104.0 kB | 374.3 kB 🔴 +8.7 kB (+2.4 %) |
>
> 🟦🟦🟦🟦🟦🟦🟦🟦🟦🟦🟦🟦🟦🟦🟦🟦🟦🟦🟦⬜<br>
> 🟦 `@babylonjs/core` 98 % · ⬜ Rest 2 %
>
> <details open><summary>6 packages, 2 changed</summary>
>
> | Package | Initial load | On demand |
> | :-- | :-- | :-- |
> | `@babylonjs/core` | 1092.5 kB 🟢 −443.2 kB (−28.9 %) | 442.1 kB 🔴 +442.1 kB |
> | Other | 4.4 kB 🟢 −718 B (−13.9 %) | 5.2 kB 🔴 +5.2 kB |
> | `@lit/reactive-element` | 8.1 kB ±0 | – |
> | `lit-html` | 6.9 kB ±0 | – |
> | App | 5.3 kB ±0 | – |
> | `lit-element` | 0.7 kB ±0 | – |
>
> </details>
>
> [Open bundle report](docs/treemap.png)

These are the real numbers of [a pull request](https://github.com/axeljaeger/babylonjs-lit-github-starter/pull/108) that moved parts of Babylon.js out of the main chunk. The total size hardly changes, so a tool that only shows totals would call it a slight regression. The split shows what really happened: the app loads 28 % less code before it starts.

The link in the comment opens the full Sonda report, right in the browser and without unpacking a zip file:

![Treemap of the Sonda report, with one large chunk for the initial load and many small ones](docs/treemap.png)

## Why this one?

- 🚦 **It separates what slows down the start from what does not.** Sizes and changes are split into *Initial load* and *On demand*, for the whole app and for every single package.
- 🧩 **One comment for Vite and Angular.** Svelte, Lit, plain TypeScript or the esbuild-based Angular CLI: every repository gets the same report.
- 🔍 **From the summary to the module in one click.** The comment answers "how much?", the interactive Sonda report answers "why?".
- 📏 **It measures what your users download.** Reports need source maps, published builds usually have none. So the sizes come from a separate build without them.
- ⚖️ **It always compares with the right commit.** The target branch is built in the same run, with no stored baseline that can be missing or outdated.
- 🔒 **Code from the pull request never gets write access.** Building and commenting are two jobs, and only the second one may write. It never runs your code and does not need `pull_request_target`.
- 🏠 **Nothing leaves GitHub.** No account, no token, no external service.
- 🪶 **Small enough to read.** One workflow and two scripts without dependencies.

### Compared to other tools

There are good alternatives. This is what their documentation says, as of December 2026. We have not tested them side by side.

| | Reads | Shows the result as | Comparison with the target branch |
| :-- | :-- | :-- | :-- |
| **bundle-report-action** | Sonda report (Vite), Angular CLI stats | Comment, interactive HTML report | Builds both in the same run |
| [esbuild-bundle-analyzer](https://github.com/exoego/esbuild-bundle-analyzer) | esbuild metafiles | Comment | Uses the stats of an earlier run on the target branch |
| [vite-compare-bundle-size](https://github.com/wojtekmaj/vite-compare-bundle-size) | JSON of vite-bundle-analyzer | Comment | You build both in your own workflow |
| [bundle-stats-action](https://github.com/vio/bundle-stats-action) | webpack stats | Commit status, HTML and JSON report | Not described |
| [Codecov](https://docs.codecov.com/docs/javascript-bundle-analysis) | Plugins for Vite, Rollup and webpack | Comment, Codecov website | Done by the external service, needs an upload token |

**Take another one if** you use webpack, bundle with esbuild directly, want to track sizes over months, or want the check to fail above a limit. This action does none of that. It also takes longer than tools with a stored baseline, because it builds your app four times: both branches, each with and without source maps.

## Usage

### 1. Add Sonda to your project

Your project needs a script `build:analyze` that builds with source maps and writes the report.

<details open><summary><b>Vite</b></summary>

```bash
npm install --save-dev sonda
```

```json
"build:analyze": "vite build --mode analyze"
```

```js
// vite.config.js
import Sonda from 'sonda/vite';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  plugins: [
    mode === 'analyze' &&
      Sonda({ outputDir: 'dist', filename: 'bundle-report', format: ['html', 'json'], open: false, gzip: true }),
  ],
  build: { sourcemap: mode === 'analyze' },
}));
```

</details>

<details><summary><b>Angular CLI</b></summary>

```bash
npm install --save-dev sonda
```

```json
"build:analyze": "ng build --source-map --stats-json && sonda-angular --no-open --gzip --outputDir=dist --filename=bundle-report"
```

Sonda needs `outputPath` to be set in `angular.json`, for example to `dist/my-app`. Angular 22.2 and later need Sonda 0.15.0 or later.

</details>

### 2. Add the workflow

```yaml
# .github/workflows/bundle-report.yml
name: Bundle report

on: pull_request

jobs:
  bundle-report:
    uses: axeljaeger/bundle-report-action/.github/workflows/bundle-report.yml@v1
    permissions:
      contents: read
      pull-requests: write
```

That is all for Vite. For Angular, add where the build ends up:

```yaml
    with:
      dist: dist/my-app/browser
      stats: dist/my-app/browser-stats.json
```

For pnpm, add this. The version of pnpm comes from `packageManager` in your `package.json`:

```yaml
    with:
      package-manager: pnpm
```

### Inputs

| Name | Default | Description |
| :-- | :-- | :-- |
| `dist` | `dist` | Directory with the built `index.html` |
| `stats` | `dist/bundle-report.json` | JSON report of Sonda or stats file of the Angular CLI |
| `report` | `dist/bundle-report.html` | HTML report of Sonda |
| `package-manager` | `npm` | `npm` or `pnpm` |
| `node-version` | `24` | Version of Node.js |
| `install-command` | `npm ci` or `pnpm install --frozen-lockfile` | Installs the dependencies |
| `build-command` | `npm run build` or `pnpm run build` | Builds the app like the published build |
| `analyze-command` | `npm run build:analyze` or `pnpm run build:analyze` | Builds with source maps and writes `stats` and `report` |

## Good to know

- **Artifacts tab:** The report is also shown in the *Artifacts* tab of the pull request. This is a public preview of GitHub, so everyone who wants to see the tab has to enable *Pull Request Artifacts* in the feature preview of their account.
- **Forks:** Pull requests from forks get no comment, because GitHub only gives them a read-only token. Sizes and report are in the summary of the workflow run instead.
- **Target branch does not build:** You still get the sizes, only without a comparison.
- **Initial load** means everything that `index.html` references, plus all static imports of those files. Everything else counts as *On demand*.
- **Sizes of packages** are measured after tree-shaking and minification, before compression. They cover JavaScript only.
- **Reusable workflow:** Strictly speaking, this is not an action but a [reusable workflow](https://docs.github.com/en/actions/how-tos/reuse-automations/reuse-workflows). Only a workflow can run the two jobs with different permissions.

## Development

```bash
node --test
```

The workflow uses the scripts from its own commit. To try out a change, point `uses:` in another repository to your branch.

## Credits

The interactive report is made by [Sonda](https://sonda.dev/). This project is not affiliated with it. Licensed under [MIT](LICENSE).
