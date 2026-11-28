# Verification

## Verified automatically

- Review scheduling, exam selection, Romanian search and legacy diagnosis keywords.
- Case eligibility, canonical diagnosis labels, interpretation reference notes, self-assessment and session transitions.
- Validation of current and legacy packs, mark styles, comparison layers, linked differentials, chapter banks, structured findings, images, hashes, coordinates and learning backups.
- Stored and deflate ZIPs produced independently with Python, binary export and import, and rejection of corrupted or invalid archives.
- The complete course pack when available. Pack counts are recorded in `starter-pack/build-report.json`.
- Static checks for syntax, local imports, CSP, cache files, manifests and shared-module identity.

The exact commands and the result of the last run are in `verification-results.json` in the project distribution.

## Verified in the browser

The project harness `dist/checks.html` passed in headless Chrome against the build IDs recorded in `docs/browser-checks.json`. That file also records the separate Studio authoring and appearance smoke checks.

This is desktop-browser evidence, not a substitute for the manual matrix below. Installation on Windows, Android, iOS and macOS, airplane mode and consumption on modest phones remain to be verified.

## Manual checklist before distribution to colleagues

| Check | Expected result |
|---|---|
| Fresh Study launch | Empty library, no account or permission prompts; RadioEasy brand |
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
