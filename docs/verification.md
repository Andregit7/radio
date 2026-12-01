# Verification

## Two gates, two audiences

`npm run check` validates **sources**. It must pass on a fresh tracked checkout with no
generated distribution present: syntax, named exports, local dependencies, source assets,
manifest scope, service-worker shell inputs, and the byte-for-byte Studio mirror. The one
generated shell entry it tolerates is `./release.json`, which cannot exist before the first
release.

`npm run check:release` validates the **generated build**. It must fail until
`npm run release` has run, and it checks manifest identity, build id, service-worker stamp,
expected file set, per-file digests, and the bytes actually staged under `releases/`.

Run in this order: `npm run prepare:studio` → `npm test` → `npm run check` → `npm run release` → `npm run check:release` → native regression suites → `npm run preview` (private acceptance) → `npm run deploy -- --dry-run`. Deploy publicly only after acceptance.

## Verified automatically

- Review scheduling, exam selection, Romanian search and legacy diagnosis keywords.
- Case eligibility, canonical diagnosis labels, interpretation reference notes, self-assessment and session transitions.
- Validation of current and legacy packs, mark styles, comparison layers, linked differentials, chapter banks, structured findings, images, hashes, coordinates and learning backups.
- Stored and deflate ZIPs produced independently with Python, binary export and import, and rejection of corrupted or invalid archives.
- The complete course pack when available. Pack counts are recorded in `starter-pack/build-report.json`.
- Static checks for syntax, local imports, CSP, cache files, manifests and shared-module identity.
- Restore identity allocation: a separate slot per embedded installation, learning remapped by exact prefix, skipped sources leaving no key behind, and slot exhaustion reported before any write.

`npm run verify` writes Node/source-check results to `verification-results.json` (excluded from staged releases). It does not execute the native browser suites. Preserve their raw outputs and exit codes separately. A skipped course-asset test is not a pass; rerun with the original course ZIP in `starter-pack/radiografii-explicate.study.zip`.

## Native browser gates

These are executable Chrome/CDP drivers using isolated browser profiles. Run after generating a release; use the documented `CHROME_PATH` environment variable when Chrome is not at the default Windows path. Start both dev servers for the source checks. For staged checks, use isolated HTTP servers rooted at the actual staged directories (not the editable source); the guarded update verifier can arrange these automatically. Most existing drivers expect distinct origins at root paths; the new preview-specific driver checks the shared-origin Pages layout separately.

| Driver | Coverage |
|---|---|
| `node tools/regress-adversarial.mjs` | adverse Study and Studio data/workflows |
| `npm run regress:browser` | maintained native storage, restore, save queues, sessions and update guard |
| `node tools/regress-checks-page.mjs` | development-only checks page, temporary IndexedDB |
| `node tools/regress-ui-adversarial.mjs` | actual UI operation and race checks |
| `node tools/regress-v5.mjs` | backup asset paths and generation-aware persistence, bookmark boundaries |
| `node tools/regress-onboarding.mjs` | fresh/replayed/skipped tours, settings build IDs, mobile viewport and editor tour |
| `npm run regress:workers` | two-build worker migration and offline reload in an isolated Pages-shaped fixture |
| `npm run regress:preview` | actual private preview: correct per-app worker/controller, active and latest build IDs, companion links, returning to Study |

Read each runner's options before passing custom URLs/output paths. The preview driver starts and stops its own verified snapshot server on a temporary port, with no external deployment and no real user profile. The HTTP tests in `tests/preview.test.mjs` run via `npm test`; they prove exact staged bytes, port and path controls, immutable serving and failure/refusal behavior independently of Chrome.

`docs/browser-checks.json` is historical measured evidence for the build IDs inside it. `verification-results.json` may report that evidence as stale. Do not update either manually or claim that an old run covers the current source. Native desktop tests and emulated mobile viewports do not establish physical-device UX, installation or memory/performance behavior.

## Manual checklist before distribution to colleagues

| Check | Expected result |
|---|---|
| Fresh Study/Studio launch | Empty library/landing, no account or permission prompts; main tour is offered, skip explains replay; next/back/spotlight do not mutate data |
| Date & setări | Both apps show active/latest build IDs, replay, installation and appearance; Study alone shows learning backup/reset |
| Studio first editor | Editor tour explains autosave, validation, export and Study import; replay/skip remain usable |
| Private preview | Printed IDs match both settings pages; companion links stay local and the public site is unchanged |
| Course pack import | Cases and chapters match the starter pack report. Images and notes open |
| First case, linked observation | Selecting the text highlights the ellipse and vice versa |
| Wheel zoom and orientation change | Zoom follows the pointer, and each annotation stays on the same region |
| Viewer Fit/Fill | `Fit` shows the whole film with dark letterbox bars; `Fill` covers the stage and crops the overflowing side; the choice survives a reload and applies to every viewer |
| Viewer drag panning | An overflowing image follows the grab cursor. The pointer switches to selection over a mark. Studio case editing uses its manual tools |
| Diagnosis-only case | Missing sections are explicitly marked |
| p054 | Opens in the atlas when the pack supplies no positive diagnosis |
| Method selector | Review and mock exams offer Diagnosis and Full interpretation |
| Diagnosis, review | Type a diagnosis, reveal the reference and mark it correct or in need of review |
| Mock exam | Reference notes and the diagnosis appear after session submission |
| User layers | In the atlas, `Repere` hides available marks. It is disabled on a radiograph without marks. Comparison layers toggle without losing the base image |
| Number placement | Adding a mark across an existing number moves the number to available space. Selecting a mark draws its outline and number above overlapping marks |
| Differential quick access | Linked rows open a closeable case preview without changing the route, visit state or reading position |
| Full interpretation | Writing fields correspond to the sections that have notes. Each revealed note has its own 0 to 10 score |
| Self-assessment | A score of 0 saves as a completed rating and survives reload and backup restore |
| Displayed diagnosis | The full canonical name |
| Case search with and without diacritics | Matching case titles, source transcriptions and chapter labels appear |
| Search with no text | Chapters can be expanded/collapsed; the list stays the same for cases in the same curriculum |
| Rezultate (results) | Image, diagnosis and full explanation open over the results; closing returns to the list |
| Results | Diagnosis shows the reference and the verdict. Full interpretation shows the scores for each note and their mean |
| Early finish | Confirmed answers are kept; unanswered ones are not counted |
| Pauză (pause)/reload | The session continues without losing confirmed answers |
| Resetează progresul (reset progress), cancel | The modal closes and the counters, bookmarks and installed packs are unchanged |
| Resetează progresul, confirm | Answers, self-assessments, visited cases and the paused session are cleared; bookmarks and installed packs stay; a reload keeps that state |
| Export/import JSON twice | The counters are not doubled; self-assessments and bookmarks are kept |
| Full backup on a new origin | Packs, bookmarks, diagnosis progress and note scores are restored |
| Cancelled or failed import | The existing pack stays usable |
| Malicious ZIP | Clear message, without replacing existing data |
| Airplane mode, close and reopen | The application and the already imported pack stay available |
| Update during the test | Not activated in one's own unfinished session |
| Network | No material, answer or progress uploaded to a server |
| Studio, create/edit/export | The resulting pack can be imported into Study |
| Studio, editing a case | Diagnosis, section notes and their linked marks survive export and reimport |
| Studio, case editor | The ribbon and each pane can collapse. Dividers resize the panes. The marks list and observations keep their scroll offsets on drawing and binding |
| Studio, narrow window | Panes stack and can resize vertically. The radiograph fits its viewport and supports zoom and drag panning |
| Legacy pack | Opens in both apps. Structured details and notes are available as plain text, and existing marks still point to their notes. The next Studio export omits banks and `questions.json` |
| Studio, drawing | Open and closed freehand preserve long strokes. Drawing without a preselected observation requires binding or discarding the mark before the next stroke |
| Studio, mark editing | A mark, list entry, or observation selection highlights the corresponding elements. Shape, color, line width, line style, and closed-shape fill survive export and import |
| Studio, comparisons and preview | A local or referenced comparison survives export and import. The layer selector and keyboard shortcuts switch views. Studio preview shows the Study reader with linked notes and marks |
| Study and Studio, appearance | Each theme persists on reload. System follows the device preference. Christmas decorations remain clear of the work area and honor reduced motion |
| Studio, differentials | A linked case opens from Study; deleting the target is blocked until the link is removed |
| Sesiune theme on a phone | The stickman sits above bottom navigation and stays inside the visible screen, including when the browser requests the desktop site |
| Studio, close/reopen | The locally saved project is kept |

Minimum matrix: Windows with Chrome/Edge, Android with Chrome on a modest phone, iOS with Safari and the application installed, macOS with Safari and Chrome. Check installation from an external browser separately after first opening the link in Discord. For phone testing use HTTPS hosting; the local server is intentionally limited to loopback.

Do not mark the release as validated on all platforms before these checks are done.
