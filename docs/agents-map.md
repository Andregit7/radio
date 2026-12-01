# Code map

One line per file: what it is, what it exports, what it depends on.
The map covers the hand-written application surface in `app/`.

## Entry points

| File | Role |
|---|---|
| `package.json` | npm scripts (`dev`, `studio`, `prepare:studio`, `test`, `lint`, `typecheck`, `check`, `check:release`, `verify`, `regress:workers`, `regress:browser`, `regress:preview`, `preview`, `release`, `deploy`, `publish:pack`) and devDependencies (`eslint`, `typescript`, `@types/node`); `type: module`, node >= 20, zero runtime dependencies |
| `tools/serve.mjs` | static dev server; root `dist/` or `studio/` with `--studio`; port = first numeric arg, else 4173 (study) / 4174 (studio); binds `127.0.0.1`; GET/HEAD only, `Cache-Control: no-cache`, path-traversal guard → 403 |
| `tools/preview.mjs` | verified, read-only staged release preview at `/radio/` and `/radio/studio/`, loopback only |
| `start-study.cmd`, `start-studio.cmd` | wrap `node tools/serve.mjs` (+ `--studio`) |
| `dist/index.html` | Study shell: CSP, `#app`, `#notice`, `#pack-input`, `#backup-input`, `#modal`; loads `./js/app.js` |
| `studio/index.html` | Studio shell: `base.css` + `studio.css`, `#open-pack`, `#add-image`, `#notice`, `#modal`; loads `./studio.js` |
| `dist/checks.html` | dev-only browser test harness; loads `./checks/browser.js`; excluded from release |
| `dist/manifest.webmanifest`, `studio/manifest.webmanifest` | PWA manifests; `start_url`/`scope` must be `"./"` (enforced by `check.mjs`) |

## `dist/js` — Study runtime

This directory is **source**, not build output. It is served directly.

| File | Purpose | Exports | Deps |
|---|---|---|---|
| `core.js` | pure learning logic, no DOM | `APP_VERSION`, `DAY`, `SECTION_LABELS`, `normalise`, `matches`, `searchCatalogue`, `shuffled`, `progressKey`, `contentDigest`, `referenceSignature`, `questionSignature`, `matchingProgress`, `gradeAnswer`, `scheduleReview`, `chooseQuestions`, `availableQuestions`, `bytesLabel`, `dateLabel` | none |
| `schema.js` | pack/archive contract + validators | `LIMITS`, `requireThat`, `safePath`, `parseJSON`, `validateAnnotation`, `validatePack`, `validateQuestions`, `imageDimensions`, `validateFiles` | none |
| `storage.js` | IndexedDB `radioeasy-study-v1`, discards the retired pre-rename database. Every write reads the affected value inside its own transaction and applies a per-key change, so a second tab is never overwritten wholesale | `DB_NAME`, `openDatabase`, `getMeta`, `setMeta`, `setMetas`, `listPacks`, `clearLearning`, `assetBlob`, `packAssets`, `installPacks`, `removePack`, `learningVersion`, `validateLearning`, `learningSnapshot`, `restoreLearningFile`, `restoreStudyBackup`, `writeSession`, `toggleBookmark`, `recordVisit`, `coherentBackup`, `emptyLearning`, `referencedPackIds`, `mergeCollections`, `remapLearning`, `planRestore`, `copyLearningForPacks` | `schema.js`, `exercises.js`, `default-pack.js` |
| `zip.js` | ZIP read/write over `DecompressionStream` | `crc32`, `inspectZip`, `readZip`, `writeZip` | `schema.js` |
| `archive.js` | runs ZIP work in a Worker | `archiveJob(action, payload, onProgress, signal)` — 120 s timeout, AbortSignal | `archive-worker.js` |
| `archive-worker.js` | worker entry | none (`self.onmessage`) | `zip.js` |
| `dom.js` | DOM kit | `el`, `button`, `link`, `badge`, `icon`, `toast`, `modal` | none |
| `annotation-view.js` | shared SVG marks, conversion between shapes, observation order, and stroke/fill styling | `annotationRenderer`, `updateAnnotationGeometry`, `convertAnnotationShape`, `annotationsInObservationOrder`, `annotationNumbers`, palette and line options | `schema.js` |
| `appearance.js` | resolves the local theme preference, installs seasonal decorations, and renders appearance controls | `initAppearance`, `themeControl` | `dom.js` |
| `credits.js` | shared credits content, modal, and theme-aware credits button (present animation on the Christmas theme) | `CREDITS`, `openCredits`, `creditsButton` | `dom.js` |
| `case-interpretation.js` | builds the linked observation panel and resolves comparison assets for Study and Studio preview | `caseInterpretation`, `caseComparisonLayers` | `core.js`, `dom.js` |
| `viewer.js` | image viewer: fit/fill stage, zoom, drag panning, marks, and comparisons | `imageViewer(record, caseData, opts) → {node, selectItem, destroy}`. **`opts.loadAsset(path)` is required** and supplied by the host: Study passes `assetBlob`, Studio passes its draft `files` map, the browser harness passes fixtures. The viewer has no storage dependency | `dom.js`, `annotation-view.js` |
| `exercises.js` | diagnosis and interpretation exercises, note scores, and session transitions | see module | `core.js` |
| `pack-compat.js` | converts legacy structured findings and choices into plain case notes | `packWithoutAnswerBanks` | see module |
| `default-pack.js` | validates the hosted pack announcement, compares revisions and verifies the ZIP download | `defaultPackBaseUrl`, `comparePackRevisions`, `validateDefaultPackManifest`, `defaultPackAction`, `fetchDefaultPackManifest`, `downloadDefaultPack`, `validateDefaultPackContents` | `schema.js` |
| `sw-client.js` | shared Service Worker registration, controller build-ID messaging, coalesced updates & activation guards | `controllerBuild`, `activeBuildId`, `latestRelease`, `waitForInstalledWorker`, `createSwUpdater` | none |
| `onboarding.js` | shared guided tours, local completion state, spotlight dialog | see module | `dom.js` |
| `settings-common.js` | shared installation guide, replay, companion link and build details | `tourSettings`, `counterpartHref`, `installationGuide`, `buildDetails` | `dom.js`, `sw-client.js` |
| `pack-job.js` | single-owner modal and file-picker coordinator preventing concurrent pack/restore/export races | `createPackJobController` | none |
| `study-state.js` | Study reactive state defaults, pack compatibility helpers, session sync, and `packJob` controller | `createStudyState` and Study state/session helpers | `core.js`, `schema.js`, `storage.js`, `pack-compat.js`, `dom.js`, `pack-job.js` |
| `study-ui.js` | Study shared header, navigation, stats, popovers (`infoTip`), and image thumbnails | shared Study view primitives | `storage.js`, `dom.js`, `credits.js`, `appearance.js`, `study-state.js` |
| `study-library.js` | Study home/pack library, atlas listing, and case reader screens | library & reader views | `core.js`, `storage.js`, `dom.js`, `viewer.js`, `case-interpretation.js`, `exercises.js`, `default-pack.js`, `study-state.js`, `study-ui.js`, `study-practice.js` |
| `study-practice.js` | Study practice/exam session flow, grading, self-assessment, and progress views | practice, exam & progress views | `core.js`, `schema.js`, `storage.js`, `dom.js`, `viewer.js`, `case-interpretation.js`, `exercises.js`, `study-state.js`, `study-ui.js` |
| `study-settings.js` | Study settings screen, backup/restore/export handlers, course download & update checks | settings & data management actions | `core.js`, `schema.js`, `storage.js`, `archive.js`, `dom.js`, `default-pack.js`, `sw-client.js`, `study-state.js`, `study-ui.js` |
| `app.js` | Study slim composition root & hash router wiring state, views, and `sw-client` | none | Study runtime modules & `sw-client.js` |
| `checks/browser.js` | browser integration checks | none | `storage`, `schema`, `archive`, `viewer`, `core`, `exercises` |

## `studio`

| File | Purpose |
|---|---|
| `studio.js` | Pack Studio slim composition root wiring drafts, views, save queue, Undo history, and `sw-client` |
| `save-queue.js` | per-draft coalescing persistence queue (`createSaveQueue`) and single-step grouped Undo (`createUndoHistory`) |
| `studio-state.js` | Studio shared state helpers, confirmation preferences, naming rules, and export sanitisation |
| `studio-editors.js` | Studio chapter, case, note-section, diagnosis, and curriculum editors |
| `studio-actions.js` | Studio draft creation, pack/backup import, asset addition, deletion, and ZIP export actions |
| `draft-storage.js` | Studio IndexedDB `drafts` + deduplicated `assets` store with inline v1->v2 migration |
| `annotation-workbench.js` | drawing and mark editing, binding, single/multi selection across the canvas/list/observations (select-all and drag marquee), colour swatches, pen/select/hand modes, fill and style editing, pane layout and viewport controls |
| `studio-settings.js` | settings, build/course status, updates, installation, replay and appearance |
| `landing.js` | launch actions, saved-draft chooser, workspace navigation, and the credits entry |
| `studio.css`, `landing.css`, `annotation-workbench.css` | Studio workspace, launch screen, and workbench styles |
| `studio/lib/*` | **GENERATED** shared modules listed in `tools/shared-files.mjs` (never edit directly) |
| `studio/icons/*` | **GENERATED** copies of `dist/icons/*` — never edit |
| `studio/base.css` | **GENERATED** copy of `dist/styles.css` — never edit |

## `tools`

| File | npm script | Purpose |
|---|---|---|
| `serve.mjs` | `dev`, `studio` | dev server |
| `build-identity.mjs` | none | reads `APP_VERSION` and computes content-hashed `buildId` for `release` and `check:release` |
| `shared-files.mjs` | none | the single source-to-destination mapping used by both `prepare-studio.mjs` and `check.mjs` |
| `prepare-studio.mjs` | `prepare:studio` | copies the shared modules, icons and `styles.css` into `studio/` from `shared-files.mjs` |
| `check.mjs` | `check` | **source gate**: syntax, named exports, local dependencies, source assets, manifest scope, SW `FILES` exist, byte-for-byte shared mirror. Passes on a fresh tracked checkout; tolerates only the generated `./release.json` shell entry |
| `check-release.mjs` | `check:release` | **build gate**: manifest identity, build id, SW stamp, expected file set, per-file digests and staged bytes under `releases/`. Fails until `npm run release` has run |
| `preview.mjs` | `preview` | verifies and snapshots both staged releases; private Pages-shaped server |
| `release.mjs` | `release` | synchronizes shared modules, stamps `sw.js` `VERSION`, writes `dist/release.json` + `studio/release.json`, builds `releases/` |
| `deploy.mjs` | `deploy` | publishes; supports `--dry-run` |
| `publish-default-pack.mjs` | `publish:pack` | validates and publishes a selected Study ZIP separately from the app release; supports `--preview` |
| `verify.mjs` | `verify` | writes `verification-results.json` |
| `chrome-browser.mjs` | none | headless Chrome CDP helper used by `regress*.mjs` |
| `regress.mjs` | `regress:browser` | **browser regression driver** over CDP against real Study and Studio: restore allocation, unconvertible packs, the Studio save queue, the controlled reload, and the two-tab session contract. Needs both dev servers; `--study=`, `--studio=`, `--r5-only` |
| `regress-operations.mjs`, `regress-studio-storage.mjs` | none | Study operation-lock and Studio IDB migration/undo/export suites invoked by `regress.mjs` |
| `regress-workers.mjs` | `regress:workers` | two-build Service Worker migration and offline reload check over CDP |
| `regress-preview.mjs` | `regress:preview` | native preview navigation, controller/build identity and local companion links |
| `regress-onboarding.mjs` | none | native first-run, replay, settings, viewport and editor acceptance |
| `regress-onboarding-lifecycle.mjs` | none | document-boot predicate used by the onboarding driver |
| `regress-adversarial.mjs`, `regress-ui-adversarial.mjs`, `regress-v5.mjs`, `regress-checks-page.mjs` | none | maintained independent native regression suites; see verification.md |
| `preview-assets.mjs` | **none** | writes `dist/starter.json` and `dist/packs/*.zip` |
| `build_starter_pack.py` | none | builds the starter pack; needs PyMuPDF (`fitz`) |
| `package_project.py` | none | packaging helper |
| `starter-annotations.json` | none | annotation data for `build_starter_pack.py` |
| `starter-structured.json` | none | legacy structured data used by `build_starter_pack.py` |

## `tests`

`node --test tests/*.test.mjs`.

| File | Covers |
|---|---|
| `annotations.test.mjs` | annotation validation, shape conversion, observation ordering, badge contrast, comparison layers, label placement |
| `core.test.mjs` | normalise/diacritics, catalogue scoping, grading by ID sets, review intervals, question choice, signature invalidation |
| `default-pack.test.mjs` | hosted course manifest validation, numeric revision comparison, loopback preview routing, download integrity checks |
| `pack-compat.test.mjs` | legacy answer-bank flattening into plain notes, overflow rejection, annotation/diagnosis preservation |
| `studio-state.test.mjs` | Studio export completeness, orphaned comparison pruning, deleted-case placeholder recognition, and Study case search text indexing |
| `schema.test.mjs` | prototype-key and oversize JSON, pack stripping, path/duplicate/pixel rejection, annotations, question bank, PNG/JPEG dimensions, sha256, learning restore |
| `zip.test.mjs` | crc32, stored/deflate import, roundtrip, truncation, zip-slip/duplicate/active/overlap/oversize, inflate overflow, CRC corruption, built course pack when available |
| `exercises.test.mjs` | interpretation sections, canonical diagnoses, self-assessment target grades, note-text invalidation, session transitions |
| `restore.test.mjs` | restore allocation by identity (personal, official, restored, history-only), collection merge order and ties, slot exhaustion, the merged result as a valid backup |
| `sw-client.test.mjs` | `dist/js/sw-client.js` controller build checks, coalescing, pre-activation edit blocks, flush refusal/retry, `controllerchange` deduplication, update states |
| `pack-job.test.mjs` | `dist/js/pack-job.js` single-owner locks, abort cleanup, and stale file-input `change` rejection |
| `save-queue.test.mjs` | `studio/save-queue.js` per-draft generation isolation, file snapshot capture, rollback, fault retry, deleted-draft guard, and grouped `createUndoHistory` |
| `sw.test.mjs` | Service Worker explicit activation handling and content-hash cache naming |
| `release-stage.test.mjs` | staging swap rollback, Pages tree preservation, and damaged/extra staged file rejection |
| `preview.test.mjs` | real HTTP staged-file parity, private routes, stale/corrupt refusal, immutable snapshot, automatic sync |
| `onboarding-ui.test.mjs` | simulated DOM settings/tour acceptance |
| `v5-backup-path.test.mjs`, `v5-mutation-generation.test.mjs`, `adversarial.test.mjs`, `audit-regressions.test.mjs`, `archive-limit.test.mjs`, `zip-directories.test.mjs`, `checks-contract.test.mjs`, `checks-poll.test.mjs` | focused earlier regression and boundary contracts |
| `session.test.mjs` | the durable session revision against a fake IndexedDB: delete-then-stale-write, legacy stamp seeding, in-transaction grade composition, one winner for two first sessions |

## Shared contracts

Two modules are the spine. Change them deliberately — many files depend on them.

- **`dist/js/schema.js`** — the pack/archive contract (prose version: `pack-format.md`).
  `validatePack(raw) → {pack, assets: Map<path, {id, path, width, height, sha256?}>}`,
  `validateQuestions(raw, pack)`, `validateFiles(Map|Array, onProgress) → {pack, bank, blobs, total}`.
  Used by `zip`, `storage`, `app`, `studio`, `checks`, and two tests.
- **`dist/js/core.js`** — the learning contract. `progressKey(packId, qId, kind) → "a|b|kind"`,
  `questionSignature(q)` (must stay byte-stable for existing progress), `scheduleReview`,
  `chooseQuestions`, `gradeAnswer`, `availableQuestions`. Used by `exercises`, `app`,
  `studio`, and tests.

Data shapes: `pack.json` (`radiology-study-pack` v1/v2), `questions.json`
(`radiology-question-bank` v1/v2), backups (`radiology-learning-backup` v1/v2).
Progress records live in IndexedDB `meta`, split between `progress` and
`selfAssessments`. Interpretation records can include individual note scores.
The backup validators still accept records from retired exercise modes.

## The mirror trap

`tools/shared-files.mjs` is the single source-to-destination mapping. `prepare:studio`
copies it byte-for-byte into `studio/lib/`, `studio/icons/` and `studio/base.css`;
`check.mjs` compares the same list without regenerating anything, and fails on drift.

- Authoritative copy: **`dist/js/`**, `dist/icons/`, **`dist/styles.css`**.
- Editing `studio/lib/*` appears to work, then is silently overwritten.
- Editing a mirrored source breaks `npm run check` until you run `prepare:studio`. `release` synchronizes automatically; the standalone source gate remains read-only.
- Adding a shared module means one edit in `shared-files.mjs`, plus its entry in both
  service-worker `FILES` lists, which `check.mjs` enforces.

Every host injects the viewer's asset loader: Study passes `assetBlob`, Studio passes its
draft `files` map, the browser harness passes fixtures. The mirrored viewer has no import
of `storage.js`.

## Hard contracts enforced by the gates

Source gate (`check.mjs`):

- Every relative import exists and every named import is actually exported.
- Both service workers list every shared module and icon; `release.json` is the only
  generated shell entry it tolerates.
- Manifests keep `start_url` / `scope` at `"./"`.
- `studio/lib/*`, `studio/icons/*` and `studio/base.css` match their sources byte for byte.

Build gate (`check-release.mjs`):

- Each `release.json` matches its source tree: app identity, build id, SW stamp, exact
  file set, byte length and sha256.
- `releases/*-site` contains no extra files and no damaged bytes.
