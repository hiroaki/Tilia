[日本語](DEVELOPMENT.ja.md)

# Developing Tilia

This guide is for contributors changing Tilia itself, its bundled plugins, samples, or documentation. For application integration, start with the [README](../README.md) and [Tilia plugin guide](PLUGINS.md). For plugin contracts and implementation examples, use the [Developing Tilia plugins](PLUGIN-OPERATIONS.md) guide.

Tilia uses browser ES modules directly. There is no build step for running the samples. Node.js supplies the development server and test tools.

## Set up the repository

Run the commands below from the repository root with **Node.js 24.22.1 and npm 11.19.1**. The `volta` settings in [package.json](../package.json) pin both versions. The `engines.node` range is `>=24.22.1 <25`. The [CI workflow](../.github/workflows/test.yml) selects Node.js 24.22.1 without separately pinning npm.

Install the locked dependencies and the browser needed by the smoke tests:

```bash
npm ci
npx playwright install chromium
```

On Linux machines that need browser system libraries, use the CI installation command instead:

```bash
npx playwright install --with-deps chromium
```

`npm ci` installs from `package-lock.json` without updating it, both locally and in CI. Use `npm install` when deliberately changing dependency declarations, and review both `package.json` and `package-lock.json`.

Node dependencies supply test tools and Leaflet `2.0.0-beta.6` for Node tests. All sample and fixture browser import maps and stylesheets use the checked-in `src/map/vendor/leaflet/2.0.0-beta.6/` distribution; JPEG processing lazily loads `src/photo/vendor/exifr/7.1.3/lite.esm.js`. Browser deployment needs no build or npm installation. Map tiles and remote services retain their existing network requirements. See [vendored dependencies](DEPENDENCIES.md) for provenance, integrity and updates.

## Find the right component

| Location | Responsibility |
| --- | --- |
| `src/index.js`, `src/app.js` | Public exports and application construction |
| `src/application-composition.js` | Startup, application capabilities, and shutdown coordination |
| `src/ownership/`, `src/extensions/`, `src/plugins/runtime/` | Owned resource lifetimes, extension contracts, and plugin installation |
| `src/entries/`, `src/domains/`, `src/selection/` | Entry identity, immutable domain views, commands, and semantic selection |
| `src/rendering/`, `src/map/`, `src/interactions/`, `src/ui/` | Rendering generations, Map infrastructure, interaction, and UI hosts |
| `src/gpx/`, `src/photo/`, `src/plugins/` | Format-specific behavior and bundled domain/input/renderer/UI plugins |
| `src/builtins.js` | Official `tilia-*` lazy catalog, IDs, and hard dependencies |
| `plugins/` | Optional tools and base-map providers |
| `samples/` | Working viewer, embed, and editor examples |
| `tests/`, `tests/smoke/`, `tests/fixtures/`, `tests/samples/` | Unit/contract tests, browser flows, and test data/pages |
| `docs/` | Public developer and integration documentation |

Read [Architecture](ARCHITECTURE.md) before changing ownership, selection, or rendering behavior. Generic mechanisms belong in infrastructure; format-specific policy belongs in domain plugins and their consumers. Domain snapshots are authoritative; Leaflet layers are replaceable presentations.

When adding or changing a bundled plugin, check its definition and catalog metadata together. Hard dependencies must agree, and optional implementations must remain lazy. Update the [plugin guide](PLUGINS.md) when user-facing options or feature combinations change.

## Local server

Start the bundled static server:

```bash
npm run serve -- 8010
```

Open one of the following sample files through the running web server (for the command above, the base URL is `http://127.0.0.1:8010`):

- [Sample index](../samples/index.html)
- [Viewer](../samples/viewer/index.html)
- [Embed gallery](../samples/embed/index.html)
- [Editor](../samples/editor/localhost.html)

The server uses the current working directory as its root, binds to `127.0.0.1` by default, and serves files without a build or automatic page reload. Refresh the browser after editing. Stop it with Ctrl+C. The argument selects the port; without it, the default is `8010`. `HOST` and `PORT` environment variables are also supported, with the command-line port taking precedence over `PORT`.

Use HTTP rather than `file://` for modules and file loading. The bundled server is a static file server; it is not a routing backend. If a tool needs a remote service, configure that service through its documented plugin options.

## Unit tests

Run the Vitest suite:

```bash
npm test
```

The [Vitest configuration](../vitest.config.js) separates root-level unit/contract tests (`unit` project) from static sample validation in `tests/samples/` (`samples` project). Both run with `npm test`; browser `.spec.js` files are not collected. Unit and contract tests cover parsing/serialization, domain commands and queries, selection, plugin planning/setup/removal, resource ownership, rendering, and input/UI helpers. Many use controlled providers or browser substitutes; they do not replace real browser verification.

While working, select the relevant files or a test name:

```bash
npm test -- tests/plugin-runtime.test.js tests/plugin-context.test.js
npm test -- tests/application-destroy.test.js -t "destroy"
```

`npm test` runs once. For an explicit watch session:

```bash
npx vitest tests/plugin-runtime.test.js
```

The [runtime tests](../tests/plugin-runtime.test.js), [Scope tests](../tests/ownership-scope.test.js), and [domain foundation tests](../tests/domain-foundation.test.js) demonstrate focused contract fixtures. Internal constructors used there are test machinery, not alternative public application APIs.

## Smoke tests

Run the browser suite:

```bash
npm run test:smoke
```

The [Playwright configuration](../playwright.config.js) separates browser tests into the `regression` project in `tests/smoke/` and the `samples` project in `tests/samples/`; the default command runs both projects and starts the bundled server on `http://127.0.0.1:4173`. It runs in Chromium by default, headless, with tests eligible to run in parallel. No separate manual server is needed. Locally, it can reuse an existing server on that address; in CI it starts its own server. If results appear to use old files, check which checkout the existing server serves.

Coverage includes:

- Viewer/embed startup, file/URL/drop input, Photo GPS/inference, base-map selection, settings, and elevation.
- Semantic selection, rendering replacement, interaction, and owned UI resources.
- Editor dragging, rectangle selection, independent draft drawing, Save Copy, export, and temporary GPX document suppression.
- Public application destruction and same-container recreation with SVG/Canvas, pending route/input work, preview URLs, styles, and listener cleanup.

Some test titles and identifiers inside fixtures retain historical phase labels. These tests verify current contracts. The labels carry no public API version information. Several older fixtures inject an internal composition or Map to isolate infrastructure. Supported host construction remains `createDefaultTiliaApp`; the [application lifecycle tests](../tests/smoke/application-lifecycle.spec.js) exercise that public boundary. Leaflet's shared document listeners and unrelated page-owned resources must be distinguished from app-owned listeners when testing cleanup.

Select a flow or list the discovered tests:

```bash
npm run test:smoke -- tests/smoke/viewer-file-import.spec.js
npm run test:smoke -- tests/smoke/application-lifecycle.spec.js
npm run test:smoke -- --list
```

For a visible browser or less concurrency:

```bash
npm run test:smoke -- tests/smoke/viewer-file-import.spec.js --headed
npm run test:smoke -- tests/smoke/application-lifecycle.spec.js --workers=1
```

### Test pages and dependency rules

- `tests/*.test.js`: ordinary unit and contract tests; `tests/smoke/*.spec.js`: browser integration/regression tests. Neither may read, import, fetch, or navigate to `samples/`, including indirectly through fixtures or helpers.
- `tests/fixtures/`: test-only HTML, bootstrap modules, and assets. Harness directories are named by responsibility, such as `gpx-photo-layers/` and `rendering-recovery/`. Viewer and editor harnesses own their test composition and load real modules from `src/` and `plugins/`; do not copy production implementations into tests.
- `tests/samples/`: tests of public samples, including Viewer, Embed and Editor startup, Embed fixed-offset matching across timezones, live transit exploration, and sample architecture audits. Keep helpers that depend on public samples here alongside their tests. Sample tests complement regression coverage.

Name test files by feature and responsibility. For example, search for `live-transit` under `tests/` to find both contract tests and sample scenarios. Use `npm run test:smoke -- --list` to find a browser test by title, then pass its file path to the same command in place of `--list`.

Fixtures should be minimal, deterministic, and purpose-built. Include only the data, DOM elements and initialization needed to exercise the relevant production behavior. Avoid copying entire sample pages or introducing large binary assets unless their characteristics are essential to the test. Prefer smaller synthetic inputs where sufficient, preserve meaningful edge cases and regression coverage, and document non-obvious fixture requirements. HTML harnesses must load actual production modules and plugins rather than reimplement their behavior; larger or real-world GPX fixtures need a testing purpose that depends on their complexity.

Tests should verify Tilia's responsibilities and integration contracts rather than duplicate tests of external library internals. Prefer controlled or mocked dependency results when testing Tilia-specific transformation, validation and presentation. Use real dependencies and minimal binary inputs when their interaction with Tilia or browser APIs is itself the contract under test. JPEG/EXIF parsing belongs to exifr; Tilia tests focus on handling the returned metadata, with real-image cases reserved for the integration boundary and FileReader lifecycle.

Sample validation must target the actual sample page, not a copied version, and focus on startup, initialization and representative user-facing functionality. Changes to public samples may affect sample validation, but ordinary regression tests must remain independent of those changes.

The static server serves the repository root, so `/tests/fixtures/`, `/src/`, `/plugins/`, and actual samples remain accessible over HTTP without aliases or production-code copies. Playwright checks `/tests/fixtures/application-lifecycle.html` for server readiness. The public sample sync workflow copies only `samples/`, `src/`, and `plugins/`; never add `tests/` to that deployment.

Ordinary Photo regression tests mock only external exifr results through `tests/helpers/photo-exif.js`; Tilia transformation, validation, inference and presentation remain real. `tests/fixtures/photo-exif.jpg` is a synthetic 2×1 image used for the real exifr handoff and FileReader cancellation/destruction contracts. The offset GPX has four points; the Editor harness directly starts production plugins. See the [fixture purposes and consumers](../tests/fixtures/README.md). Public sample photos, GPX and Editor files remain independent and unchanged.

`npm run test:regression` selects ordinary browser tests. `npm run test:samples` runs static and browser sample validation. `npm test -- --project=unit` selects ordinary unit tests. Existing `test:smoke:phase4*` commands remain available. CI runs `npm test` and `npm run test:smoke`, covering both categories in each runner.

### Inspect failures

Check the first failed assertion, page errors, and failed module/network requests before changing timeouts. Missing browser executables usually mean the Playwright browser installation step was skipped or needs repeating after a tool update.

Artifacts are written to `test-results/`. The configured trace mode is `on-first-retry`, but the repository does not configure retries, so a default run does not guarantee a trace. Capture one deliberately when investigating a failure:

```bash
npm run test:smoke -- tests/smoke/application-lifecycle.spec.js --trace=retain-on-failure --reporter=html
npx playwright show-report
```

The HTML report is written to `playwright-report/`; both report and result directories are ignored by Git. The default local reporter is a console list. CI uses both HTML and list reporters and attempts to upload the HTML report even when tests fail.

| Symptom | Check |
| --- | --- |
| Server cannot start | Port availability and the working directory; confirm any reused server serves this checkout |
| Blank sample or module error | Browser console, import-map paths, local vendor assets, and Leaflet CSS |
| Remote file import fails | HTTP status, server CORS policy, and an installed matching input handler |
| JPEG import fails | Deployment of the pinned local exifr bundle (including MIME type/CSP) and the Photo/input plugins |
| Works in a fixture but fails in a sample | Public factory setup, actual plugin combination, real DOM/Leaflet behavior, and resource disposal |

## Practical scope

Start with the checks relevant to the change, then run the unit and browser suites before submitting code that affects runtime behavior. For documentation-only changes, verify documented commands, API examples, relative links/anchors, and referenced files; run affected behavior checks if examples or API claims change.

Use tests that establish observable behavior and resource ownership:

- Assert committed data, revision checks, semantic selection, and complete user flows rather than incidental UI markup.
- For asynchronous changes, cover cancellation or disposal before completion and ensure late results cannot publish into a closed owner.
- For lifecycle changes, check partial setup failure, consumer/provider dependency ordering, and cleanup failure as well as normal disposal.
- For editor changes, distinguish the independent draft from its source entry; source removal must not accidentally become draft rollback.
- Add browser coverage when the change depends on native pointer events, Leaflet behavior, DOM focus, FileReader, or object URL lifetimes.

Use deterministic fixtures or intercepted requests when testing remote outcomes. Do not confuse a missing renderer with missing semantic data. Keep pure internal helpers covered where they serve real behavior: for example, the offline Photo inference helper consumes canonical GPX documents, but it is not a root-barrel API or a mutable-entry compatibility bridge. The standalone `createBaseMap` utility also has independent tests; it does not enable external Map injection into an app.

## Prepare a contribution

Keep changes focused and target the `develop` branch, following the [README contribution guidance](../README.md#contributing). Discuss larger feature or behavior changes first.

Before submitting:

1. Check public API exports and plugin metadata if contracts changed.
2. Update the appropriate public document: README for entry-level usage, the plugin guide for feature configuration, API for signatures/returns, the plugin developer guide for extension contracts, and architecture for component responsibilities.
3. Verify relative links and sample paths. Public documents should not depend on temporary implementation notes.
4. Run the appropriate checks and describe what was verified, including any environment limits or tests not run.
5. Review the diff for unrelated changes, generated files, and dependency changes.

There are no repository scripts named `build`, `lint`, or `typecheck`; do not list those as checks that were run. The current [CI workflow](../.github/workflows/test.yml) uses Ubuntu and Node.js 24.22.1, runs `npm test`, installs Chromium with its system dependencies, and runs the smoke suite. It is triggered for pull requests, pushes to `main`, and manual dispatch. Passing focused local checks does not replace that complete CI run.

Third-party plugins use fixed `plugins/<id>/loader.js` discovery and must not be added to the official catalog. `src/plugins/runtime/discovery.js` owns URL construction, import and definition validation; the runtime collects dependency metadata before setup. Audits traverse the public entry and independent external loader graphs. See [Developing plugins](PLUGIN-OPERATIONS.md) for layout and integration.
