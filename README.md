# RadioEasy · Study and Pack Studio

[Open Study](https://andregit7.github.io/radio/) · [Open Pack Studio](https://andregit7.github.io/radio/studio/) · [Source code](https://github.com/Andregit7/radio)

Two static web apps with no accounts, no backend and no fees. The source is the code the browser runs.

**Study** lets students import packs, read annotated cases, practise diagnoses and self-assess full interpretations. It includes spaced review, exam simulation, comparison layers, differential previews and backups.

**Pack Studio** lets contributors create and import packs, edit cases, diagnoses, curriculum and section notes, draw annotations linked to notes, add comparisons and link differential cases. It validates the pack before export. Study never downloads the editing modules.

The product UI is Romanian. Labels quoted in these docs keep their Romanian spelling, with an English gloss on first use.

## Start here: Study versus Studio

Study is a reader and practice app, not an editor. Studio is the editor. On an empty installation, each app offers a guided tour; skip or replay it from `Date & setări` (Data & settings). Studio also introduces its editor when the first editable pack is opened after the main tour. The spotlight advances the tour without executing the highlighted command.

To change an interpretation:

1. Open a ZIP, create a pack, or make an editable copy of the official course in Studio.
2. Edit the cases and wait for local autosave to finish. Changes remain in the current browser's Studio draft; nothing is uploaded or synchronized into Study.
3. Choose `Validează și exportă` (Validate and export), resolve validation errors and download the ZIP.
4. Open Study, go to `Bibliotecă` (Library), and import the ZIP. Select that installation to read the edited material. The official course stays separate.

Both apps expose the active build, latest build available from their host, course revision, update/repair controls, installation guidance and appearance in `Date & setări`. Study additionally offers learning backups, restoration and progress reset. Browser storage may be removed; keep external exports.

## Exercises

The same options are available in `Recapitulare` (Review) and `Simulare` (Mock exam).

- **Diagnosis** (`Diagnostic`). Type a diagnosis, compare it with the reference after reveal, and mark it as correct or in need of review.
- **Full interpretation** (`Interpretare completă`). Optionally write an interpretation for each section with reference notes. After reveal, rate your answer from 0 to 10 for each individual note.

Review reveals the reference after each case. Mock exams reveal references after the session is submitted.

## Running locally

Node.js 20+ is the application tooling minimum declared in `package.json`; use Node.js 22+ for the full verification toolchain and native CDP drivers (and satisfy the pinned development dependencies). Students using the hosted app do not need Node.js. Install development dependencies with `npm ci` before running lint/typecheck.

From this directory:

```text
node tools/serve.mjs
```

Open `http://127.0.0.1:4173/` for Study. On Windows you can run `start-study.cmd`.

In another terminal:

```text
node tools/serve.mjs --studio
```

Open `http://127.0.0.1:4174/` for Studio. On Windows you can run `start-studio.cmd`.

The distinct ports separate the origins and storage of the two apps. The servers listen only on the local interface. Do not open the HTML files directly over `file://`: modules, IndexedDB and Service Worker need a proper web origin.

## Private release preview (before publishing)

Development servers read the editable source directories; preview reads a verified, immutable snapshot of the exact staged release. It reproduces the Pages path layout on a single loopback origin:

```powershell
npm run prepare:studio
npm test
npm run check
npm run release
npm run check:release
npm run preview
```

Stop if any command fails. Preview checks both releases against the source and refuses stale, missing or damaged releases. It prints both build IDs and opens the default browser at:

- Study: `http://127.0.0.1:4183/radio/`
- Studio: `http://127.0.0.1:4183/radio/studio/`

Use `npm run preview -- --no-open` to open the URLs yourself in a dedicated QA profile. Use `--port=4185` if the default port is busy (a different port also means a different storage origin). Stop with Ctrl+C. After editing and rebuilding, restart preview: a running preview deliberately keeps the previous verified snapshot. The local server cannot deploy, write or proxy requests. It does not expose source tools, dependencies, course files or private data. The apps can still read the public official course feed; use a manual ZIP import to test a local course revision. The separate `npm run publish:pack -- "path/to/export.study.zip" --preview` workflow stages local course assets for the dev servers, not this release preview.

The preview origin is different from both production and the two dev servers. Study and Studio share the preview origin, as on Pages; their databases and scoped worker caches are separate, but the path is not a security or storage boundary. Companion-app links in settings stay inside this preview. A service worker may still control an old local build after restarting; compare `Build activ` with the printed ID and use `Verifică actualizări` or `Reîncarcă forțat` in `Date & setări` if needed. Do not clear the public origin's data while testing.

Run `npm run regress:preview` after generating the release for an isolated native Chrome check of the nested scopes, settings links and build IDs. It launches its own private test server/profile, independent of the interactive preview. Use `CHROME_PATH` if required. See [verification](docs/verification.md) for the full matrix.

## First pack

Choose `Descarcă pachetul de curs` (Download the course pack) in Study's `Biblioteca` (Library) or in the Studio launch menu. Both apps download the official course pack from RadioEasy's GitHub Pages site and check for course releases when you choose `Verifică actualizări` (Check for updates).

Study can keep the official course and a personal import of the same ZIP installed at the same time. Choose the pack in the Library to study with its own progress and bookmarks. Studio creates a separate editable draft when you choose to edit the official course. A course update leaves personal imports and Studio drafts intact.

The private distribution includes `course-pack/radiografii-explicate.study.zip`. Import it as a personal pack from the Study Library, or open it in Studio with `Deschide ZIP` (Open ZIP). Studio can also open material from a full Study backup ZIP. If it contains several packs, choose the one you want to edit.

The pack counts are in `starter-pack/build-report.json`. Regenerate them with `python tools/build_starter_pack.py`. The images are the exact JPEG streams from the PDF, with no additional recompression.

The orientation annotation on the first case demonstrates the link between a note and an image. When the apps open a legacy pack, the authored structured details and notes become regular section notes. New Studio exports contain the section notes, diagnoses, images and annotations and omit the retired answer banks and questions.

Some cases have only a diagnosis. Case p054 has no explicit positive diagnosis and remains available in the atlas.

The course-material extraction utilities are kept separate from the public code.

## Checks

```text
npm run prepare:studio
npm test
npm run check
npm run release
npm run check:release
npm run verify
```

The Node tests cover Romanian filtering, review scheduling, data validation, ZIP import/export, self-assessments, session transitions and compatibility with legacy study packs. The test archives include directory traversal, duplicate names, active files, overlaps, oversized entries and bad CRC. If the original pack is absent, the separate test over the built pack is skipped.

For browser integration tests, start Study and open `http://127.0.0.1:4173/checks.html`. These tests use a temporary IndexedDB database, separate from study data. They cover transactions, restore without duplication, the ZIP worker, per-note self-assessment and annotation geometry. Generated static releases exclude these auxiliary files. The last local run and the additional Study/Studio smoke flow are recorded in `docs/browser-checks.json`.

**Verification status:** regenerate `verification-results.json` with `npm run verify`; it runs Node tests and source checks, not the native browser suites. Historical `docs/browser-checks.json` is evidence only for its recorded build IDs. Repeat the maintained native suites and manual checklist on the candidate. Never infer physical-device validation from desktop viewport emulation.

The manual checklist is in `docs/verification.md`.

## Release and GitHub Pages

`npm run release` first synchronizes the authoritative shared Study modules, then prepares `releases/study-site/` and `releases/studio-site/` separately. Neither contains the course pack or user data. The files are buildless; no npm install or external services are needed to publish.

After automated checks and private acceptance, stop the preview and run `npm run deploy -- --dry-run` to verify the publication payload without changing Pages. Only then run `npm run deploy` to publish both sites. Use `npm run deploy -- --studio-only` to publish the staged Studio build on its own. The command writes only to `studio/` on the Pages branch.

To publish on GitHub Pages, put the contents of the release directory at the root of a public repository or in the `docs/` directory, then configure Pages for that branch/directory. All paths are relative, including `start_url`, `scope`, the modules and the app images, so it also works under `/<repository>/`.

For real isolation between the two apps, use different origins. Two Pages repositories under the same owner usually share the `owner.github.io` origin; two paths are not a security boundary for IndexedDB. You can use different owners/organizations, with no paid domains.

The source branch excludes course ZIPs and generated course-preview assets. Publish the selected course pack separately to the Pages branch. The MIT licence covers the program.

### Publish a new course-pack revision

In Studio, increase `Versiunea pachetului` (Pack revision) and export the ZIP. Keep the original pack ID and use ascending numeric revisions such as `1.0.2`.

Run this from `app/`. It uses the same Pages checkout as `npm run deploy` and accepts its `RADIOEASY_PAGES_REPO` override.

```text
npm run publish:pack -- "path/to/export.study.zip"
```

The command validates the archive and publishes it with `default-pack.json` to `gh-pages`. The app release and course pack can be updated independently. Add `--preview` to stage a local course release, then append `?course-preview=1` to the URL of either local dev server. The publisher takes one portable Study ZIP.

## Structure

| Directory | Role |
|---|---|
| `dist/` | Study, ready to serve statically |
| `studio/` | Pack Studio, separate app |
| `studio/lib/` | Explicit copies of the shared modules, prepared by `tools/prepare-studio.mjs` |
| `tools/` | Local servers, checks and release preparation |
| `tests/` | Node tests and independent ZIP/PNG fixtures |
| `docs/` | Pack contract, architecture, security and verification |
| `starter-pack/` | Generated private material; excluded from Git |
| `releases/` | Publishable releases, generated locally |

## Data and limits

Study uses IndexedDB for packs and images, and Cache Storage for the app files. Studio uses a separate database for projects. Exports are ordinary downloads; imports read only the files chosen. Persistent access to directories, camera, microphone, notifications or geolocation is not requested by default.

The JSON backup includes learning progress, self-assessments and bookmarks. The full ZIP backup also includes the packs and images. Study restores course material embedded in a backup as a personal pack. Download the official course from GitHub Pages to install its current revision. Studio imports the selected pack's material from a full ZIP backup and leaves the learning data in the backup. Unfinished sessions are saved locally. The displayed export date records when the download began.

Standard ZIP packs accept the stored and deflate methods; deflate decompression uses `DecompressionStream('deflate-raw')`. On browsers without that format, stored packs still work if the other APIs are available. The app's exports use stored, because the images are already compressed.

The initial limits are 32 MiB for an archive, 64 MiB total uncompressed, 12 MiB per entry, 3 MiB for a JSON, 1,200 entries and 12 megapixels per image. These are protection limits, not the results of a benchmark on modest devices. Split large collections into smaller packs.

Keep downloaded backups: browser storage can be cleared. Extra persistence is an explicit option in Study, not a usage requirement.
