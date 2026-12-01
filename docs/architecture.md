# Architecture

## Independent applications

Study and Pack Studio are two static applications, each with its own manifest, Service Worker and IndexedDB database. Each app downloads the course independently from RadioEasy's GitHub Pages site. Users transfer materials between the apps using a pack ZIP or a full Study backup ZIP. The validation and ZIP modules are shared at source level and copied explicitly for distribution.

Study does not offer pack creation or editing. Annotations shipped in the pack are displayed via SVG generated from validated geometry. Studio draws ellipses, rectangles, arrows, open freehand strokes and closed freehand polygons on any case image, with automatic or manual colors and closed-shape fill patterns. Study renders the same validated shapes; completed v1 packs keep their legacy gold marks. A case can add primary images, comparison-only images and named comparison layers; references are validated inside the same pack.

Use `imageViewer` for interactive radiographs, including comparison panels and previews. Each instance owns an image stage and a matching SVG annotation box. `Fit` shows the whole radiograph. `Fill` covers the stage and crops the overflowing side. The wheel zooms at the pointer, and dragging with the grab cursor pans an overflowing image. Mark targets use the selection cursor. `Repere` is present even when there are no available marks, in which case it is disabled. Study exercises limit available marks to those the learner is allowed to see. The viewer accepts a display mode, reports mode changes to its caller, and exposes `destroy` for resizing and image resource cleanup.

The Studio annotation workbench shares the radiograph controls and keeps its manual selection, pan, and drawing tools. Both viewers recalculate number positions when mark geometry or image size changes. Selected marks and their numbers are drawn above the other marks.

Studio opens to a launch menu. Creating, importing, or choosing a saved draft opens the case workspace. Editing the course creates a separate local draft and preserves the portable pack ID for publishing a new revision. The editor has a collapsible ribbon and separate panes for the radiograph, its marks, and the observations. The image fits the viewport and can be zoomed and panned. Explicit selection can reveal linked items inside their panes. Drawing leaves scroll offsets in place. An unbound stroke stays in editor state until the author ties it to an observation or discards it. Studio preview shares Study's reader modules with a local draft asset loader.

## Contracts

`pack.json` carries curriculum, canonical diagnoses, cases with section notes, images, annotations and comparison links. Each diagnosis has an ID, a full label and chapters. Cases reference diagnosis IDs to show the canonical label after the learner submits an answer. Older packs may carry optional diagnosis keywords.

Legacy archives can also contain chapter banks, structured observations and `questions.json`. The validators still recognise those formats. `packWithoutAnswerBanks` in `dist/js/pack-compat.js` turns legacy structured details into editable section notes and retains the item IDs referenced by annotations. Studio exports the resulting notes with the case material and omits the deprecated bank data and `questions.json`.

## Exercises

`Diagnostic` (Diagnosis) takes a typed answer. Once the reference is visible, the learner chooses `Corect` (Correct) or `De revăzut` (Needs review). `Interpretare completă` (Full interpretation) offers optional writing fields for the sections present in the case. On reveal, each reference note gets its own integer score from 0 to 10. The application saves the learner's judgement for both modes.

## Learning

Spaced review prioritises overdue mistakes, then other overdue cases, then new material, then cases scheduled in the future. `scheduleReview` in `dist/js/core.js` defines the intervals. Review reveals the reference after each case.

Mock exams distribute cases across the selected chapters without using the review schedule. References become visible once the session is submitted. Full interpretation results show the individual note scores and their mean. A score of 0 is a completed assessment.

Exercise signatures keep schedules tied to the material the learner assessed. The local store and backups can still carry older exercise records for compatibility. The current progress view reports the diagnosis and interpretation activities available in Study.

## Persistence and restore

Images are Blobs in IndexedDB, with internal references, without URLs from the pack. A replacement writes the pack, the bank and the images in a single transaction. Errors cancel the replacement, keeping the previous version. Old images are removed in the same transaction, without touching the data of other packs.

Study keys learning data by installed pack identity. The official release and a personal import with the same portable pack ID have separate progress, bookmarks and reading history. The official identity stays stable across course revisions, and compatible learning records carry forward.

Three identifiers stay distinct, and `schema.js` holds the helpers that keep them apart:

- `pack.id` inside `pack.json` is the portable archive identity. Copying the course keeps it, and the publisher requires the same ID across official revisions.
- The Study installation `record.id` identifies installed material and its learning data. A manual import uses `pack.id`; the verified course installation uses `coursePackId(packId)` (`~course:`); material recovered from a full backup uses a numbered `restoredPackId(packId, slot)` (`~restored:`) slot.
- The Studio `draft.id` identifies editable storage. A course-derived draft gets its own local ID and keeps the portable `pack.id` for its ZIP export.

A manual import therefore stays personal even when its bytes match the published archive, and matching bytes never establish installation provenance. The version-1 upgrade promotes a record to `~course:` only when it carries a `hostedSha256` and the page that opens it is the official feed; other records keep their personal identity and lose the marker. `installPacks` takes an expected previous token, so a stale tab cannot replace a newer course, and `removePack` refuses a token that no longer matches.

The JSON backup keeps `progress` and `selfAssessments`, including any legacy exercise records. Interpretation records can include `scores` for individual notes. Restore keeps the record with the most recent attempt date and merges bookmarks without duplication. The full backup validates all data before the common transaction.

`meta` also holds device state that a learning backup never includes: `activeId`, `lastExportAt` and the viewer's `viewerMode` (`fit` or `fill`). A mode switch is reported through the viewer option, written by the application once, and passed to every viewer call site. `Resetează progresul` (Reset progress) in `Date & setări` (Data & settings) asks for confirmation, then deletes only `progress`, `selfAssessments`, `visited` and `session`, in one transaction. Installed packs and their images, bookmarks, `activeId`, `viewerMode` and `lastExportAt` survive the reset; the in-memory state and the settings view are reloaded afterwards, and the deleted learning data can be recovered only from a backup.

Multi-tab safety is enforced at the storage boundary: learning collections apply per-key updates inside read-write transactions, pack installs/removals guard against stale tokens, and session writes require a matching durable revision so an older tab cannot resurrect a cleared session or overwrite newer progress.

## Offline and updates

The Service Worker stores the explicit list of application files atomically. Imported material is in IndexedDB, separate from the cache. The distribution uses a cache identifier computed from content, so an incomplete version does not replace the active cache. Both workers honor an explicit `ACTIVATE_UPDATE` message and call `skipWaiting()`; the package version alone is never the update signal.

The update check compares the published `release.json` build id with the id reported by the controlling worker, falling back to the in-scope `release.json`. Registration always uses the stable scoped `./sw.js`; no build hash is placed in the URL. A new worker waits and is activated explicitly. When the published shell differs but no waiting worker exists, Settings offers a forced reload that clears the scoped shell caches and unregisters the worker; IndexedDB is untouched. Settings exposes the active and published build IDs plus the manual repair action.

Both apps also compare the GitHub course revision with their installed official revision. The course and app shell have independent releases. Updating the course replaces only the official material stored by that app.

Study asks explicitly to activate an update and does not activate it from its own unfinished session. It does not delete IndexedDB on activation. It clears only its own caches, with the prefix of its own origin/paths. Studio saves the local draft before activation and uses the same recovery path.

The initial start and the import of a pack received online require the files to be already downloaded. Afterwards, studying, tests, editing and export rely on local data. The browser and the user can delete storage; external backups are required.

### Guided onboarding

Study and Studio use the mirrored `onboarding.js` and `settings-common.js` modules. Tour completion/skip is stored under separate `radioeasy-tour-v1:<app>:<phase>` localStorage keys; no pack, draft, learning or backup schemas change. The first-run main tour opens on an empty library or Studio landing page; existing populated installations are not interrupted. The settings replay action is explicit. Studio offers a separate editor tour after completing the main tour. The native modal is intentionally non-destructive: spotlight clicks advance the guide rather than triggering the underlying command. Missing targets (including saved drafts before the first draft exists or a collapsed sidebar) show explanatory fallback text.


### Private release preview

`tools/preview.mjs` checks the source-to-stage manifests and shared mirrors before listening on loopback. It reads only verified staged bytes into memory, exposes an allowlisted read-only HTTP surface, and preserves that snapshot until stopped. The paths `/radio/` and `/radio/studio/` reproduce production scope nesting; a separate origin isolates preview data from production and development, but not Study from Studio on the preview origin. The companion links resolve locally on that explicit loopback layout. The official course feed remains independent; unpublished course ZIPs must be imported manually or tested on the dev servers. Release generation synchronizes shared modules before computing the content identities. The preview has no deployment or publication code.
