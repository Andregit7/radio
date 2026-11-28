# Pack contract · versions 1 and 2

The executable validator is `dist/js/schema.js`. Version 1 remains readable. Version 2 supports comparison layers, linked differentials and mark styles. It also describes the legacy chapter-bank and structured observation fields used by older packs.

## Archive

```text
pack.json
questions.json (legacy, optional)
images/caz-001.jpeg
images/caz-002.png
```

Standard ZIP is accepted, stored or deflate, without encryption, ZIP64, multiple volumes, symbolic links, duplicate names or unused files. Paths are relative ASCII, use `/`, and contain no `..`, `\`, URL schemes or absolute directories. Accepted images are PNG and JPEG; imported SVG, HTML and JavaScript are not executed or displayed as material.

## Hosted course pack

Study and Studio discover the official course through `default-pack.json` at the root of the RadioEasy GitHub Pages site. The feed contains `{id, title, revision, path, cases, bytes, sha256}`. The path points to an immutable `.study.zip` directly inside `packs/`. The ZIP digest and its declared pack identity must match the announcement.

Keep the pack ID stable and increase the numeric revision with each published edit. `npm run publish:pack -- <study-zip>` generates the feed and archive path. These assets are independent of the service-worker shell release. The archive uses the portable Study format. The apps assign official status only through the verified download flow. A ZIP imported from disk is personal even when its bytes match the current official ZIP.

## pack.json

| Field | Content |
|---|---|
| `format`, `version` | `radiology-study-pack`, `1` or `2` |
| `id`, `revision`, `title` | Stable identifier, version and name |
| `description`, `language`, `source` | Description, language and provenance |
| `curriculum` | ID, name, edition, chapters and exam domains |
| `diagnoses` | The canonical catalogue of the curriculum |
| `cases` | Cases with images, explanations and annotations |

A chapter has `{id, label}`. A domain has `{id, label, chapterIds}`. Domains may share the same chapters; images are not duplicated. There are no hardcoded assumptions about colloquium I/II or the final exam.

A diagnosis has `{id, label, chapterIds, keywords}`. Study reveals the full label as the reference for a submitted answer. Optional legacy keywords remain portable. Import reads legacy `aliases` as keywords when the `keywords` field is absent. A concept with a different meaning gets a different ID. A spelling change keeps the existing ID.

A case has:

- `id`, `title`, `chapterId`, `diagnosisIds`;
- `source: {document, page}` and `referenceText`, for the transcription kept;
- `images: [{id, path, width, height, sha256?, role?}]`; in v2 `role` is `primary` (default) or `comparison`, and each case keeps at least one primary;
- `sections: [{id, label, items: [{id, text, targetCaseId?}], status}]`;
- `comparisons` (v2), `annotations` and `completeness`.

The sections are `examination`, `projection`, `findings`, `diagnosis`, `differentials`, `investigations`. An empty section appears as unspecified in the atlas. In full interpretation, each reference note receives its own score from the learner. `completeness` can be `full`, `partial` or `diagnosis-only` and indicates the presence of data.

`diagnosisIds` gives the canonical diagnoses for the diagnosis exercise. Several IDs provide a combined reference. When the case has diagnosis notes, they can also supply a reference. Cases without one remain available in the atlas.

## Annotations

An annotation explicitly references an image and a text element:

```json
{
  "id": "regiune-1",
  "imageId": "primary",
  "itemId": "p001-findings-1",
  "shape": "ellipse",
  "cx": 0.75,
  "cy": 0.455,
  "rx": 0.14,
  "ry": 0.115,
  "label": "1"
}
```

All coordinates are normalised to the 0–1 range. Other accepted shapes are `rect` with `x,y,width,height`, `polygon` with `points:[[x,y],…]`, `arrow` with `x1,y1,x2,y2`, and in v2 `polyline` with at least two distinct points for an open freehand stroke. Point arrays are covered by the pack's JSON and archive size limits. The renderer constructs shapes through DOM/SVG APIs.

Version 2 marks may carry `style: {color?, pattern?, width?, line?}`. `color` is `#RRGGBB`. `pattern` is `none`, `diagonal`, `dots`, `vertical` or `horizontal`, with fills available for `ellipse`, `rect` and `polygon`. `width` is a stroke thickness from 1 to 12 CSS pixels. `line` is `solid`, `dotted`, `dashed`, `dash-dot` or `double`. Legacy marks keep the default color and stroke. Studio stores the selected style per mark. Both apps number marks across the case images in the order of their linked text items.

The reader has a `Repere` toggle and named comparison layers. It lists comparison-only images in the comparison controls.

## Legacy chapter banks (v2)

Study and Studio still open these packs. The apps convert authored choices, observation details and section notes to plain case notes. Existing note IDs and annotation links are preserved. New Studio exports omit the bank and structured fields.

`curriculum.chapterBanks` holds reusable, chapter-specific answer variants:

```json
{
  "chapterId": "respiratory",
  "sections": {
    "projection": {"options": [{"id": "pa", "label": "Postero-anterioară (PA)"}]},
    "findings": {
      "types": [{
        "id": "opacity",
        "label": "Opacitate",
        "fields": [
          {"id": "structure", "label": "Structura", "kind": "single",
           "options": [{"id": "homogeneous", "label": "Omogenă"}]},
          {"id": "size", "label": "Mărimea", "kind": "measurementMm"}
        ]
      }]
    }
  }
}
```

The choice sections are `examination`, `projection`, `differentials` and `investigations`. Each bank option has a stable ID. `findings` defines observation types with `single`, `multiple` or `measurementMm` fields.

A choice field can have direct `options`, nested `groups`, or both. Each named subgroup has its own ID and `single` or `multiple` mode for its direct options and can contain further groups. Groups represent independent answers. For example, a topography field can group anatomic compartment, distribution, and symmetry, each with a separate choice mode. A numeric field has neither options nor groups. Field and group IDs are unique within an observation type. Option IDs are scoped to their immediate field, subgroup, or choice section.

## Legacy structured case findings (v2)

```json
"structured": {
  "status": "source-derived",
  "choices": {"projection": ["pa"], "examination": [], "differentials": [], "investigations": []},
  "observations": [{
    "itemId": "p001-findings-1",
    "typeId": "hypertransparency",
    "values": {"wall": ["thick-irregular"], "margins": ["ill-defined"]},
    "note": "Notă de studiu, fără rol de notare."
  }],
  "sectionNotes": {"findings": "Text păstrat pentru învățare."}
}
```

An observation links an existing `findings` item to a chapter type. `values` is keyed directly by field or subgroup ID, regardless of nesting depth. An omitted field or subgroup supplies no value. `measurementMm` values are positive numbers rounded to 0.1 mm. The note carries supplemental text. `status` is `draft` or `source-derived`. Import reads the legacy `reviewed` value as `source-derived`.

## Comparisons and linked differentials (v2)

A case may name up to eight comparison layers:

```json
"comparisons": [{"id": "cmp-1", "label": "Structură normală", "caseId": "p002", "imageId": "primary"}]
```

Both target pairs must exist in the pack. Studio can upload a local image with `role: "comparison"` and reference it. Study shows these on demand beside the base film; they are never installed as ordinary primary views.

A differential item may add `targetCaseId`:

```json
{"id": "diff-1", "text": "Atelectazie", "targetCaseId": "p021"}
```

The target is another case in the same pack, never the current case. Study opens it in a closeable preview without changing the route, visit state or reading position. Unlinked differential text remains prose.

## Legacy questions.json

Import still accepts an optional `questions.json` for older archives. These questions do not appear in study sessions. Studio omits `questions.json` from new exports.

| Field | Content |
|---|---|
| `format`, `version` | `radiology-question-bank`, `1` or `2` (v2 needs a v2 pack) |
| `packId`, `revision` | Must match the pack exactly |
| `items` | The list of session-independent MCQs and written questions |

An MCQ has `id, caseId, sectionId, kind:'mcq', prompt, options:[{id,label,feedback}], correctOptionIds, feedback`. A written question has `id, caseId, sectionId, kind:'written', prompt, rubric`. Import ignores the retired `reviewStatus` field.

## Compatibility and backup

IDs use ASCII letters/digits and `.`, `_`, `:`, `-`, with a maximum of 120 characters. Do not reuse an ID for another case, another diagnosis or another observation. A published correction changes `revision` and keeps the IDs with the same meaning.

The progress backup is separate and uses `format:'radiology-learning-backup'`. Versions 1 and 2 remain importable, including older backups with legacy automatic or self-assessed results. An interpretation record in `selfAssessments` can include `scores: [{id, score}]`, where each `score` is an integer from 0 to 10.

The full ZIP backup includes `backup.json` plus one directory of material per pack under `packs/`. The `packFolders` entries carry `{folder, id, packId, revision}`. `id` identifies the installation and its learning data, while `packId` matches the portable `pack.json` ID. Older backups use `id` for both and omit `packId`. Study restores embedded course material as personal material and leaves the installed GitHub course intact. Studio can extract a selected pack from the ZIP for editing. Only the pack material goes into the Studio draft.

Restore rules follow from that catalog. A `packId` entry restores under its portable ID, and an existing personal pack with the same ID keeps its own material and learning. An official entry is restored into a `~restored:` slot, never over a verified installation, and a further `~restored:` entry from the same backup takes the next free numbered slot. Learning keys follow whichever ID the material received, so re-exporting and restoring the result stays stable.
