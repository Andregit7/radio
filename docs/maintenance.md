# Maintenance: docs and git

Read this before editing a doc, writing a count into prose, or staging files.
The failure this file exists to prevent: a doc says "36 tests, 183 checks, v0.2.0",
a release happens, nobody updates it, and every later session trusts a wrong number.

## Language policy

Romanian is the **product** language and the **medical** language. English is the
**engineering** language. Do not mix them inside one file beyond the allowed exceptions.

| Content | Language |
|---|---|
| Code — identifiers, comments, JSON keys, commit messages | **English** |
| Technical docs — architecture, pack format, verification, maintenance, this file | **English** |
| Developer-facing READMEs (`app/README.md`, `tests/fixtures/README.md`) | **English** |
| UI strings — every literal the student sees | **Romanian**, unchanged |
| Medical material — `Semester 1/`, `SUBJECT.md`, workbook transcripts | **Romanian**, unchanged |
| `README.md` at the repo root | **Romanian** — it tracks study material, and it links to the English docs |

Allowed exceptions when writing English technical docs:

- Quoting a UI label the student sees. Keep the Romanian and gloss it once:
  `Bibliotecă` (Library), `Potrivire` (Matching), `Toată materia` (All material).
- Domain nouns that are already the data contract: section ids
  (`examination`, `projection`, `findings`, `diagnosis`, `differentials`, `investigations`),
  shapes (`ellipse`/`rect`/`polygon`/`arrow`), statuses (`draft`, `source-derived`), and
  format strings (`radiology-study-pack`).
- A filename, path, command or URL — never translate it.

Never translate: identifiers, JSON keys, format-version strings, CLI flags, ports,
`lang="ro"`, or the Romanian default values baked into `schema.js`
(`'Toată materia'`, `language: 'ro'`). Those are behaviour, not prose.

## The one rule

**Never write a number into prose if a command can print it.**

| Do not write | Instead |
|---|---|
| "36 Node tests, 183 static checks" | "run `npm test` and `npm run check`" |
| "v0.2.0" three times in a doc title | one `APP_VERSION` in `dist/js/core.js`; docs say "current version" |
| a list of every file in a directory | link to the directory, or to `agents-map.md` |
| "80 cases, 60 diagnoses, 21 questions" in checks | `starter-pack/build-report.json` holds the counts |
| `releases/*` contents | `npm run release` writes them |

A doc may state a **fact that cannot change without someone deliberately changing it**
(a contract, a format version, an endpoint). It may not state a **measurement**.

## Where each fact actually lives

| Fact | Source of truth |
|---|---|
| app version | `dist/js/core.js` → `APP_VERSION` (read by `tools/build-identity.mjs`, so release, verify and packaging all agree) |
| pack/bank/backup format versions | `dist/js/schema.js` (`version: 1` and `version: 2` checks) |
| limits (entries, pixels, path length) | `dist/js/schema.js` → `LIMITS` |
| review intervals, day length | `dist/js/core.js` → `scheduleReview`, `DAY` |
| case/diagnosis/question/image counts | `starter-pack/build-report.json` |
| test and check results | `verification-results.json` (`npm run verify`) |
| dev and release preview ports | `tools/serve.mjs`, `tools/preview.mjs` |
| which modules are mirrored | `tools/shared-files.mjs` |
| shared-module drift | `npm run check` |

If you must quote a measurement in a doc, add the command that regenerates it on the
same line, so the next reader can re-derive instead of trusting.

## Known stale content (fix on sight, do not propagate)

Verified stale at the last audit. Do not copy them into new docs.

- `docs/architecture.md` — said "Studio v0.1" while the package was at 0.2.0 (fixed;
  the doc now says "Studio"). Use `APP_VERSION` in `dist/js/core.js` for versions.
- `tools/package_project.py` — its generated `START-HERE.md` used to hardcode a version
  and a test/check count. It now reads `APP_VERSION` and points at the commands, so keep
  it free of measurements when editing.

Not stale, despite looking it: `app/README.md`'s `course-pack/…` path is the path
*inside* the packaged ZIP produced by `tools/package_project.py`, not a repo path.
Do not "fix" it to `dist/packs/`.

## Verification workflow

`npm run verify` is the only writer of `verification-results.json`. Never hand-edit it.

Before claiming work is verified, run the real gates:

```
cd app
npm run prepare:studio # synchronize before the read-only source gate
npm test           # node --test tests/*.test.mjs
npm run check      # source gate: works on a fresh tracked checkout
npm run release    # synchronizes Studio, stamps sw.js VERSION, writes release.json, stages releases/
npm run check:release  # build gate: fails until `release` has run
npm run verify     # writes verification-results.json
npm run regress:preview # isolated native preview browser gate
npm run preview    # private manual acceptance; stop with Ctrl+C
```

`npm run check` must pass before `npm run release`; `npm run check:release` must pass
after it. Release stamps `sw.js` `VERSION` and rewrites both `release.json` files, so
run it **after** the code is final.

`npm run check` deliberately does not read `release.json`; the only generated shell
entry it tolerates is that file, because a clean checkout has never produced it.
Everything else missing from the shell list, the shared mirror, or a named export is
fatal. `npm run check:release` owns checksums, build identity and staged bytes.

`npm run release` now invokes `prepare-studio.mjs` before computing either build ID. This is intentionally a synchronization step, not a bypass of `npm run check`: the source gate is still read-only and refuses drift. Edit the authoritative Study copies, never the generated Studio mirrors.

`npm run deploy` publishes the staged `releases/study-site` and `releases/studio-site` snapshots, not loose source files. It also hashes current sources and refuses stale or damaged stages. The public website changes only when the owner runs the real deployment command; preview and dry runs do not publish.

Order: synchronize → tests and source gates → release → release integrity → isolated browser gates → private manual preview → deploy dry run → explicit publication. Do not edit the source or rebuild between acceptance and deployment without re-verifying the new build IDs.

`npm run preview` is a local, immutable snapshot of the staged sites at `/radio/` and `/radio/studio/`. Restart it after every release; use a separate QA browser profile. See the [README](../README.md#private-release-preview-before-publishing) for commands, scope and cache behavior.

## Git discipline

The repo is `app/.git`. `.gitignore` already covers `starter-pack/`, `releases/`,
`test-results/`, `dist/packs/`, `dist/starter.json`, `dist/default-pack.json`, and private course-authoring utilities. The new `tools/preview.mjs` is tracked source.

### Never stage these

Generated, and rewritten by a command:

- `dist/release.json`, `studio/release.json` — written by `release.mjs`
- `verification-results.json` — written by `verify.mjs`
- `dist/sw.js`, `studio/sw.js` — **mutated in place** by `release.mjs` (VERSION stamp)
- `releases/`, `test-results/`, `dist/packs/`, `starter-pack/`

`dist/sw.js` and `studio/sw.js` are sources that a tool edits in place. If `release`
has been run, `git diff` shows a VERSION change: that change belongs to the release,
not to your feature. Do not commit it with unrelated work.

### Staging checklist

1. `git status --short` — read it before `git add`.
2. Stage by explicit path, or `git add -u` for modified tracked files. Avoid `git add -A`
   while generated artifacts are untracked-but-modifiable.
3. Confirm nothing from the "never stage" list is in `git diff --cached --name-only`.
4. If a generated file keeps showing up, add it to `.gitignore` — do not commit it and
   do not `git update-index --skip-worktree` (that hides the real change from everyone).

### Index state

Do not infer the current Git index from historical documentation. Inspect `git status --short` and `git ls-files` in the actual checkout. The intended policy is that `dist/release.json`, `studio/release.json`, `verification-results.json`, private course material and staged releases remain generated and ignored. `dist/sw.js` and `studio/sw.js` are authored sources; exclude only unrelated VERSION stamp churn from feature changes, not actual worker logic or shell-list changes.
