import {
  SECTION_LABELS, progressKey, scheduleReview, dateLabel, questionSignature, matchingProgress,
} from './core.js';
import { requireThat } from './schema.js';
import { setMeta, writeSession } from './storage.js';
import { el, button, link, badge, icon, toast, modal } from './dom.js';
import { imageViewer } from './viewer.js';
import { caseComparisonLayers, caseInterpretation } from './case-interpretation.js';
import {
  EXERCISE_LABELS, SECTION_PROMPTS, DEFAULT_INTERPRETATION_TARGET, validInterpretationTarget,
  availableExercises, assessmentMean, recordSelfAssessment,
  sessionAnswer, advanceSession, finishSessionEarly, receivedAnswers, selfAssessmentItems,
  canonicalDiagnosisLabels, validNoteScore,
} from './exercises.js';
import {
  SESSION_VERSION, METHOD_COPY, STUDY_METHODS, DUE_LABEL, DUE_INFO, VERIFIED_INFO,
  activePack, act, setViewerMode, packRecovery, noPack, chapterLabel, friendlyError,
} from './study-state.js';
import { heading, stat, bar, pct, infoTip, imageThumb } from './study-ui.js';

const scoreFormatter = new Intl.NumberFormat('ro', { maximumFractionDigits: 1 });
const scoreLabel = score => scoreFormatter.format(score) + '/10';

export function diagnosisNotes(source) {
  return selfAssessmentItems(source).filter(item => item.sectionId === 'diagnosis').map(item => item.text);
}

export function referenceDiagnoses(record, source) {
  const notes = diagnosisNotes(source);
  return notes.length ? notes : canonicalDiagnosisLabels(record, source);
}

function diagnosisReference(record, source) {
  return el('div', { class: 'feedback' }, el('h3', {}, 'Diagnostic de referință'),
    ...[...new Set(referenceDiagnoses(record, source))].map(text => el('p', {}, text)));
}

export function learnerAnswerBlock(q, answer) {
  if (q.kind === 'catalogue') return el('p', {}, answer.text || '—');
  return el('div', {}, ...q.sections.filter(section => answer.textAnswers?.[section.id]).map(section =>
    el('div', { class: 'learner-section' }, el('strong', {}, section.label), el('p', {}, answer.textAnswers[section.id]))));
}

export function exerciseLabel(q) {
  return EXERCISE_LABELS[q.kind];
}

// Only the collections this action really changed are sent, and the session
// write carries the revision this tab read, so another tab's newer answer cannot
// be overwritten. A `patch` function computes the record from the committed one
// inside the same transaction, so a grade derived from a stale progress copy
// cannot replace a newer result for the same key.
export async function commitSession(state, nextSession, changed = null, record = state.packs.find(row=>row.id===nextSession?.packId)) {
  let updated;
  const patch = changed && (committed => {
    updated = { ...committed, [changed.key]: changed.record(committed[changed.key]) };
    return updated;
  });
  const revision = await writeSession(nextSession, {
    expectedRevision: state.sessionRevision,
    expectedPackToken: nextSession && record?.id===nextSession.packId ? record.token : undefined,
    progress: changed?.collection === 'progress' ? patch : null,
    selfAssessments: changed?.collection === 'selfAssessments' ? patch : null,
  });
  state.sessionRevision = revision;
  state.session = nextSession == null ? null : { ...nextSession, stamp: revision };
  if (changed) state[changed.collection] = updated;
}

export function attemptRecord(record, q, answer, selfAssessed, target = DEFAULT_INTERPRETATION_TARGET) {
  const key = progressKey(record.id, q.id, q.kind);
  const signature = questionSignature(q);
  const compute = previous => {
    const compatible = matchingProgress(previous, q);
    const updated = selfAssessed
      ? recordSelfAssessment(compatible, answer.scores, Date.now(), target)
      : scheduleReview(compatible, answer.correct);
    return { ...updated, signature, sectionId: q.sectionId, chapterId: q.chapterId, caseId: q.caseId };
  };
  return { collection: selfAssessed ? 'selfAssessments' : 'progress', key, record: compute };
}

export async function saveVerification(state, record, index, verification, advance) {
  const session = state.session;
  const answer = session.answers[index];
  if (!answer || answer.skipped || typeof answer.correct === 'boolean' || answer.scores) return;
  const q = session.questions[index];
  const rating = q.kind === 'interpretation';
  const updated = { ...answer, ...verification };
  const next = advance ? advanceSession(session, updated) : sessionAnswer(session, updated, index);
  const changed = attemptRecord(record, q, updated, rating, state.interpretationTarget);
  await commitSession(state, next, changed, record);
}

function noteRatingPanel(source, answer, onChange = null, { target = DEFAULT_INTERPRETATION_TARGET, onTargetChange = null } = {}) {
  const notes = selfAssessmentItems(source);
  const ratings = new Map((answer.scores || []).map(row => [row.id, row.score]));
  let activeTarget = validInterpretationTarget(target) ? target : DEFAULT_INTERPRETATION_TARGET;
  const groups = new Map();
  for (const note of notes) {
    if (!groups.has(note.sectionId)) groups.set(note.sectionId, []);
    groups.get(note.sectionId).push(note);
  }
  const status = onChange ? el('p', { class: 'field-help self-check-status', role: 'status', 'aria-live': 'polite' }) : null;
  const targetBox = onChange
    ? el('div', { class: 'self-check-target' },
      el('label', { class: 'self-check-target-row' },
        el('span', {}, 'Nota-țintă (prag pentru „Corect”)'),
        el('select', {
          class: 'select',
          onchange: event => {
            const next = Number(/** @type {HTMLSelectElement} */ (event.target).value);
            if (!validInterpretationTarget(next)) return;
            activeTarget = next;
            syncStatus();
            onTargetChange?.(next);
          },
        }, ...Array.from({ length: 6 }, (_, i) => i + 5).map(grade =>
          el('option', { value: String(grade), selected: grade === activeTarget }, `${grade}/10`)))),
      el('p', { class: 'field-help' },
        'Dacă media notelor tale este sub nota-țintă aleasă, cazul intră la „De revăzut” (revine în 10 minute, iar seria de reușite se resetează). Dacă atingi sau depășești ținta, intervalul de recapitulare crește.'))
    : null;
  const root = el('div', { class: 'self-check' }, el('h3', {}, 'Autoevaluare'),
    el('p', { class: 'field-help' }, answer.scores
      ? 'Notele tale pentru fiecare punct din explicație.'
      : 'Compară interpretarea ta cu explicația. Alege o notă pentru fiecare punct, de la 0 (omis sau greșit) la 10 (complet și corect).'),
    targetBox,
    status);
  const rowsById = new Map();
  function syncStatus() {
    if (!status) return;
    const remaining = notes.filter(note => !validNoteScore(ratings.get(note.id))).length;
    const scored = notes.length - remaining;
    if (remaining === 0 && notes.length > 0) {
      const current = notes.map(row => ({ id: row.id, score: ratings.get(row.id) }));
      const mean = assessmentMean(current);
      const sum = current.reduce((total, row) => total + row.score, 0);
      const passed = sum >= activeTarget * notes.length;
      status.textContent = `Toate cele ${notes.length} puncte sunt notate · Media ${scoreLabel(mean)} (${passed
        ? 'atinge ținta — intervalul crește'
        : `sub ${activeTarget}/10 — va fi marcat „De revăzut”`}).`;
    } else {
      status.textContent = `${scored} / ${notes.length} puncte notate · mai ${remaining === 1 ? 'este 1 punct' : `sunt ${remaining} puncte`}`;
    }
    for (const [id, row] of rowsById) {
      row.classList.toggle('needs-score', scored > 0 && !validNoteScore(ratings.get(id)));
    }
  }
  for (const [sectionId, rows] of groups) {
    const group = el('section', { class: 'self-check-group' }, el('h4', {}, SECTION_LABELS[sectionId]));
    for (const note of rows) {
      const options = Array.from({ length: 11 }, (_, score) =>
        el('option', { value: String(score), selected: ratings.get(note.id) === score }, String(score)));
      const input = /** @type {HTMLSelectElement} */ (el('select', { class: 'select', disabled: !onChange },
        el('option', { value: '', disabled: true, selected: !ratings.has(note.id) }, '0–10'), ...options));
      const rowEl = el('label', { class: 'self-check-row note-score-row' }, el('span', {}, note.text), input);
      rowsById.set(note.id, rowEl);
      input.addEventListener('change', () => {
        ratings.set(note.id, Number(input.value));
        syncStatus();
        onChange?.(notes.map(row => ({ id: row.id, score: ratings.get(row.id) })));
      });
      group.append(rowEl);
    }
    root.append(group);
  }
  syncStatus();
  return root;
}

export function openLastAssessment(source, assessment) {
  const body = el('div', { class: 'explanation-body' },
    el('p', {}, scoreLabel(assessmentMean(assessment.scores)) + ' · ' + dateLabel(assessment.lastAt)),
    noteRatingPanel(source, assessment));
  const dialog = modal('Ultima autoevaluare', body,
    [button('Închide', () => dialog.close(), 'button secondary')]);
}

function verificationControls(state, record, q, source, answer, onVerify, actionLabel) {
  const root = el('div');
  if (q.kind === 'catalogue') {
    root.append(diagnosisReference(record, source));
    if (onVerify) {
      root.append(el('p', { class: 'field-help' }, 'Compară diagnosticul tău cu referința.'),
        el('div', { class: 'question-actions' },
          button('De revăzut', act(() => onVerify({ correct: false })), 'button secondary'),
          button('Corect', act(() => onVerify({ correct: true })))));
    }
    return root;
  }
  let scores;
  const save = onVerify ? /** @type {HTMLButtonElement} */ (button(actionLabel, act(() => onVerify({ scores })), 'button', { disabled: true })) : null;
  const updateTarget = next => {
    state.interpretationTarget = next;
    setMeta('interpretationTarget', next).catch(error => toast(friendlyError(error), true));
  };
  root.append(noteRatingPanel(source, answer, onVerify ? rows => {
    scores = rows;
    save.disabled = !scores.length || !scores.every(row => validNoteScore(row.score));
  } : null, { target: state.interpretationTarget, onTargetChange: onVerify ? updateTarget : null }));
  if (save) root.append(el('div', { class: 'question-actions' }, save));
  return root;
}

function confirmReplaceSession(session) {
  return new Promise(resolve => {
    let confirmed = false;
    const count = receivedAnswers(session).length;
    const kind = session.mode === 'exam' ? 'simulare' : 'recapitulare';
    const dialog = modal('Începi o sesiune nouă?',
      el('p', { class: 'modal-body' }, count
        ? `Ai o ${kind} neîncheiată cu ${count} răspunsuri salvate. Dacă începi una nouă, sesiunea curentă va fi înlocuită.`
        : `Ai o ${kind} începută. Dacă începi una nouă, sesiunea curentă va fi înlocuită.`),
      [
        button('Păstrează sesiunea curentă', () => dialog.close(), 'button secondary'),
        button('Începe sesiunea nouă', () => { confirmed = true; dialog.close(); }, 'button danger'),
      ]);
    dialog.addEventListener('close', () => resolve(confirmed), { once: true });
  });
}

async function beginSession(ctx, record, questions, mode) {
  const { state, render } = ctx;
  requireThat(questions.length, 'Pachetul nu conține exerciții pentru această selecție.');
  if (state.session && !state.session.finished) {
    if (!await confirmReplaceSession(state.session)) return false;
  }
  const next = {
    version: SESSION_VERSION, packId: record.id, revision: record.pack.revision, mode,
    startedAt: Date.now(), index: 0, finished: false, answers: [], questions,
  };
  await commitSession(state, next, null, record);
  const route = mode === 'exam' ? 'exam' : 'practice';
  if (location.hash !== '#' + route) location.hash = route;
  else await render();
  return true;
}

export async function openCasePractice(ctx, record, item) {
  const pools = availableExercises(record.pack, { chapterIds: [item.chapterId] });
  const options = STUDY_METHODS.map(id => pools[id].find(q => q.caseId === item.id)).filter(Boolean);
  if (!options.length) {
    toast('Acest caz nu are încă note de verificat.', true);
    return;
  }
  const start = async question => {
    const dialog = /** @type {HTMLDialogElement} */ (document.getElementById('modal'));
    if (dialog.open) dialog.close();
    await beginSession(ctx, record, [question], 'review');
  };
  if (options.length === 1) {
    await start(options[0]);
    return;
  }
  modal('Cum vrei să exersezi cazul?', el('div', { class: 'method-picker' }, ...options.map(question =>
    button([el('strong', {}, exerciseLabel(question)), el('span', {}, METHOD_COPY[question.kind])],
      act(() => start(question)), 'method-pick'))),
  [button('Renunță', () => /** @type {HTMLDialogElement} */ (document.getElementById('modal')).close(), 'button secondary')]);
}

function confirmFinishSession(ctx) {
  const { state, render } = ctx;
  const session = state.session;
  if (!session || session.finished) return;
  const answered = receivedAnswers(session).length;
  const dialog = modal('Închei sesiunea?', el('p', { class: 'modal-body' }, answered
    ? 'Ai răspuns la ' + answered + ' cazuri. Poți verifica răspunsurile rămase din pagina de rezultate.'
    : 'Nu ai răspuns la niciun caz. Sesiunea va fi închisă.'), [
    button('Continuă sesiunea', () => dialog.close(), 'button secondary'),
    button(answered ? 'Încheie și vezi rezultatele' : 'Închide sesiunea', act(async event => {
      const action = /** @type {HTMLButtonElement} */ (event.currentTarget);
      action.disabled = true;
      try {
        const next = answered ? finishSessionEarly(state.session) : null;
        if (next && state.activeId !== session.packId) {
          await setMeta('activeId', session.packId);
          state.activeId = session.packId;
        }
        await commitSession(state, next);
        dialog.close();
        const target = session.mode === 'exam' ? 'exam' : 'practice';
        if (location.hash === '#' + target) await render();
        else location.hash = target;
      } finally { action.disabled = false; }
    }), 'button danger'),
  ]);
}

function renderQuestion(ctx, main, record, session) {
  const { state, render, registerCleanup, assetLoader } = ctx;
  const q = session.questions[session.index];
  const source = q && record.pack.cases.find(item => item.id === q.caseId);
  if (!source) { main.append(noPack()); return; }

  const stored = session.answers[session.index];
  const review = session.mode === 'review';
  const final = session.index + 1 === session.questions.length;
  const diagnosis = q.kind === 'catalogue';
  let busy = false;
  async function proceed(action) {
    if (busy) return;
    busy = true;
    try {
      await action();
      await render();
      /** @type {HTMLElement | null} */ (document.querySelector('#main [data-page-heading]'))?.focus({ preventScroll: true });
    } finally { busy = false; }
  }

  main.append(el('div', { class: 'quiz-top' },
    button([icon('back', 14), 'Pauză'], () => { if (!busy) location.hash = 'library'; }, 'button ghost'),
    bar(pct(session.index, session.questions.length)),
    el('span', { class: 'quiz-counter' }, (session.index + 1) + ' / ' + session.questions.length + ' · ' + (review ? 'Recapitulare' : 'Simulare')),
    button('Încheie', () => { if (!busy) confirmFinishSession(ctx); }, 'button ghost')));

  const revealed = review && Boolean(stored);
  const subject = revealed ? source : { ...source, title: 'Caz de verificat' };
  const viewer = imageViewer(record, subject, {
    allowAnnotations: revealed,
    comparisons: revealed ? caseComparisonLayers(record.pack, source) : [],
    mode: state.viewerMode,
    onModeChange: mode => setViewerMode(state, mode),
    loadAsset: assetLoader(record),
  });
  registerCleanup(() => viewer.destroy());
  const panel = el('section', { class: 'question-panel', 'aria-label': 'Exercițiu' },
    badge(exerciseLabel(q), 'green'), el('h2', { tabindex: '-1', 'data-page-heading': '' }, q.prompt));

  if (stored) {
    if (diagnosis || Object.keys(stored.textAnswers || {}).length) {
      panel.append(el('div', { class: 'learner-answer' },
        el('span', {}, 'Răspunsul tău'), learnerAnswerBlock(q, stored)));
    }
    panel.append(verificationControls(state, record, q, source, stored,
      verification => proceed(() => saveVerification(state, record, session.index, verification, true)),
      final ? 'Salvează și vezi rezultatul' : 'Salvează și continuă'));
  } else {
    /** @type {Map<string, HTMLTextAreaElement>} */
    const fields = new Map();
    const submitLabel = review
      ? diagnosis ? 'Vezi diagnosticul' : 'Vezi notițele'
      : final ? 'Finalizează simularea' : 'Confirmă și continuă';
    const submit = /** @type {HTMLButtonElement} */ (button(submitLabel, act(() => proceed(async () => {
      const payload = { at: Date.now() };
      if (diagnosis) {
        payload.text = fields.get('diagnosis').value.trim();
        if (!payload.text) return;
      } else {
        payload.textAnswers = Object.fromEntries([...fields].map(([id, inputField]) => [id, inputField.value.trim()])
          .filter(([, text]) => text));
      }
      await commitSession(state, review ? sessionAnswer(session, payload) : advanceSession(session, payload));
    })), 'button', { disabled: diagnosis }));

    function addField(id, label, help = null) {
      const input = /** @type {HTMLTextAreaElement} */ (el('textarea', { class: 'interpretation-input', rows: diagnosis ? '2' : '3', maxlength: '4000' }));
      fields.set(id, input);
      if (diagnosis) {
        input.addEventListener('input', () => { submit.disabled = !input.value.trim(); });
        input.addEventListener('keydown', event => {
          if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && !submit.disabled) {
            event.preventDefault();
            submit.click();
          }
        });
      }
      panel.append(el('label', { class: 'interpretation-field' }, el('span', { class: 'field-label' }, label),
        help ? el('span', { class: 'field-help' }, help) : null, input));
    }

    if (diagnosis) addField('diagnosis', 'Diagnosticul tău');
    else {
      panel.append(el('p', { class: 'field-help' }, 'Poți scrie răspunsurile sau le poți formula în gând înainte să vezi notițele.'));
      for (const section of q.sections) addField(section.id, section.label, SECTION_PROMPTS[section.id]);
    }
    panel.append(el('div', { class: 'question-actions' },
      button('Sari peste', act(() => proceed(() => commitSession(state, advanceSession(session, { skipped: true, at: Date.now() })))), 'button ghost'),
      submit));
  }
  main.append(el('div', { class: 'quiz-grid' }, viewer.node, panel));
}

function exerciseStatus(q, answer) {
  if (answer.skipped) return { label: 'Sărit', kind: 'neutral' };
  if (q.kind === 'interpretation') {
    const mean = assessmentMean(answer.scores);
    return { label: mean === null ? 'De autoevaluat' : scoreLabel(mean), kind: 'neutral' };
  }
  if (answer.correct === true) return { label: 'Corect', kind: 'green' };
  if (answer.correct === false) return { label: 'De revăzut', kind: 'orange' };
  return { label: 'De verificat', kind: 'neutral' };
}

function openExplanation(ctx, record, session, index) {
  const { state, render, assetLoader, openCasePreview } = ctx;
  const q = session.questions[index];
  const answer = session.answers[index];
  const source = record.pack.cases.find(item => item.id === q.caseId);
  if (!source) return;

  const viewer = imageViewer(record, source, {
    comparisons: caseComparisonLayers(record.pack, source),
    mode: state.viewerMode,
    onModeChange: mode => setViewerMode(state, mode),
    loadAsset: assetLoader(record),
  });
  const notes = caseInterpretation(source, itemId => viewer.selectItem(itemId),
    { pack: record.pack, onOpenCase: target => openCasePreview(ctx, record, target) });
  const reviewed = typeof answer.correct === 'boolean' || Boolean(answer.scores);
  let saving = false;
  const verify = answer.skipped || reviewed ? null : async verification => {
    if (saving) return;
    saving = true;
    try {
      await saveVerification(state, record, index, verification, false);
      dialog.close();
      await render();
    } finally { saving = false; }
  };

  const body = el('div', { class: 'explanation-body' },
    el('div', { class: 'explanation-figure' }, viewer.node),
    answer.text || Object.values(answer.textAnswers || {}).some(Boolean)
      ? el('div', { class: 'learner-answer' }, el('span', {}, 'Răspunsul tău'), learnerAnswerBlock(q, answer))
      : null,
    answer.skipped && q.kind === 'interpretation' ? null
      : verificationControls(state, record, q, source, answer, verify, 'Salvează autoevaluarea'),
    el('details', { class: 'complete-explanation' }, el('summary', {}, 'Vezi explicația completă'), notes.node));
  const dialog = modal(source.title + ' · ' + exerciseLabel(q), body,
    [button('Înapoi la rezultate', () => dialog.close(), 'button secondary')],
    { className: 'explanation-modal', onDispose: () => viewer.destroy() });
}

function renderResults(ctx, main, record, session) {
  const { state, render, registerCleanup } = ctx;
  const rows = session.questions.map((q, index) => ({ q, answer: session.answers[index], index })).filter(row => row.answer);
  const verified = rows.filter(row => typeof row.answer.correct === 'boolean');
  const scores = rows.flatMap(row => row.answer.scores || []);
  const pending = rows.filter(row => !row.answer.skipped && !row.answer.scores && typeof row.answer.correct !== 'boolean').length;
  const summary = el('div', { class: 'results-summary' });
  if (verified.length) summary.append(el('div', { class: 'summary-card' },
    el('strong', {}, verified.filter(row => row.answer.correct).length + ' din ' + verified.length),
    el('span', {}, 'diagnostice corecte')));
  if (scores.length) summary.append(el('div', { class: 'summary-card' },
    el('strong', {}, scoreLabel(assessmentMean(scores))), el('span', {}, 'media notelor')));
  if (pending) summary.append(el('div', { class: 'summary-card' }, el('strong', {}, pending), el('span', { class: 'summary-label' }, 'cazuri de verificat', infoTip(VERIFIED_INFO))));
  if (!verified.length && !scores.length && !pending) summary.append(el('div', { class: 'summary-card' },
    el('strong', {}, '0'), el('span', {}, 'cazuri verificate')));

  main.append(heading(session.finishedEarly ? 'Sesiune încheiată devreme' : 'Rezultate', pending
    ? 'Deschide fiecare caz pentru a compara răspunsul tău cu explicația.'
    : 'Poți revedea explicațiile oricând în această sesiune.'), summary);
  const list = el('div', { class: 'result-list' });
  for (const { q, answer, index } of rows) {
    const source = record.pack.cases.find(item => item.id === q.caseId);
    if (!source) continue;
    const status = exerciseStatus(q, answer);
    const open = () => openExplanation(ctx, record, session, index);
    const thumb = button(imageThumb(record, source, 'result-image', registerCleanup), open, 'result-thumb',
      { 'aria-label': 'Vezi explicația pentru ' + source.title });
    const text = answer.skipped ? 'Sărit' : q.kind === 'catalogue'
      ? 'Răspunsul tău: ' + answer.text
      : answer.scores ? 'Autoevaluare: ' + status.label : status.label;
    const detail = typeof answer.correct === 'boolean'
      ? el('p', { class: 'result-answer ' + (answer.correct ? 'right' : 'wrong') }, status.label)
      : null;
    const reference = answer.correct === false
      ? el('p', { class: 'result-answer right' }, 'Diagnostic de referință: ' + referenceDiagnoses(record, source).join(', '))
      : null;
    const action = answer.skipped || answer.scores || typeof answer.correct === 'boolean' ? 'Vezi explicația'
      : q.kind === 'interpretation' ? 'Autoevaluează' : 'Verifică diagnosticul';
    list.append(el('article', { class: 'result-tile ' + status.kind }, thumb, el('div', { class: 'result-copy' },
      el('h3', { class: 'result-heading' }, source.title + ' · ' + exerciseLabel(q)),
      el('div', { class: 'result-answers' }, el('p', { class: 'result-answer muted' }, text), detail, reference),
      button(action, open, 'button secondary'))));
  }
  main.append(list);
  const unanswered = session.questions.length - rows.length;
  if (unanswered) main.append(el('p', { class: 'field-help' }, unanswered + ' cazuri nu au fost parcurse.'));
  main.append(el('div', { class: 'button-row' },
    button('O sesiune nouă', act(async () => { await commitSession(state, null); await render(); })),
    link('Continuă studiul', '#library', 'button secondary')));
}

export function renderPractice(ctx, main, mode) {
  const { state, render, onExportFull } = ctx;
  const record = activePack(state);
  if (!record) { main.append(noPack()); return; }
  if (record.conversionError) { main.append(packRecovery(record, onExportFull)); return; }
  const session = state.session;
  if (session && session.packId === record.id && session.revision === record.pack.revision && session.mode === mode) {
    if (session.finished) renderResults(ctx, main, record, session);
    else renderQuestion(ctx, main, record, session);
    return;
  }

  const exam = mode === 'exam';
  const startLabel = exam ? 'Începe simularea' : 'Începe recapitularea';
  main.append(heading(exam ? 'Simulare' : 'Recapitulare', exam
    ? 'Exersează cazuri din capitolele alese. Verifici răspunsurile la final.'
    : 'Reia cazurile care merită revizuite. Verifici răspunsul după fiecare caz.'));
  if (session && !session.finished) {
    const target = session.mode === 'exam' ? 'exam' : 'practice';
    main.append(el('div', { class: 'resume-banner' },
      el('span', {}, 'Ai o sesiune începută. Răspunsurile sunt păstrate.'),
      button('Continuă sesiunea', act(async () => {
        await setMeta('activeId', session.packId);
        state.activeId = session.packId;
        if (location.hash === '#' + target) await render();
        else location.hash = target;
      }), 'button secondary'),
      button('Încheie', () => confirmFinishSession(ctx), 'button ghost')));
  }

  const { pack } = record;
  const scopes = pack.curriculum.scopes || [];
  const scopeSelect = scopes.length > 1
    ? /** @type {HTMLSelectElement} */ (el('select', { class: 'select', 'aria-label': 'Ce parte din materie' },
      ...scopes.map(scope => el('option', { value: scope.id }, scope.label))))
    : null;
  const chapterSelect = /** @type {HTMLSelectElement} */ (el('select', { class: 'select', 'aria-label': 'Capitole' }));
  const count = /** @type {HTMLInputElement} */ (el('input', { class: 'number-input', type: 'number', min: '1', max: '100', value: '5', inputmode: 'numeric' }));
  const available = el('p', { class: 'field-help' });
  const methodBox = el('fieldset', { class: 'method-grid' });
  let method = 'catalogue';
  let pool = [];
  const start = /** @type {HTMLButtonElement} */ (button([startLabel, icon('arrow', 16)], act(async () => {
    const requested = Number(count.value);
    requireThat(Number.isInteger(requested) && requested >= 1 && requested <= Math.min(100, pool.length),
      'Alege un număr valid de cazuri.');
    const history = method === 'catalogue' ? state.progress : state.selfAssessments;
    start.disabled = true;
    try {
      const { chooseQuestions } = await import('./core.js');
      const started = await beginSession(ctx, record, chooseQuestions(pool, history, record.id, requested, mode), mode);
      if (!started) start.disabled = false;
    } catch (error) {
      start.disabled = false;
      throw error;
    }
  }), 'button large'));

  function scopeChapters() {
    return scopeSelect ? scopes.find(scope => scope.id === scopeSelect.value).chapterIds
      : scopes[0]?.chapterIds ?? pack.curriculum.chapters.map(chapter => chapter.id);
  }
  function drawChapters() {
    const allowed = scopeChapters();
    chapterSelect.replaceChildren(el('option', { value: 'all' }, 'Toate capitolele'),
      ...pack.curriculum.chapters.filter(chapter => allowed.includes(chapter.id))
        .map(chapter => el('option', { value: chapter.id }, chapter.label)));
    drawMethods();
  }
  function drawMethods() {
    const chapterIds = chapterSelect.value === 'all' ? scopeChapters() : [chapterSelect.value];
    const pools = availableExercises(pack, { chapterIds });
    if (!pools[method].length) method = STUDY_METHODS.find(id => pools[id].length) || 'catalogue';
    pool = pools[method];
    const max = Math.min(100, pool.length);
    count.max = String(max || 1);
    if (Number(count.value) > max) count.value = String(max || 1);
    available.textContent = max ? max + ' cazuri disponibile pentru selecția ta.' : 'Nu există exerciții pentru selecția curentă.';
    start.disabled = !max;
    methodBox.replaceChildren(el('legend', { class: 'field-label' }, 'Ce vrei să exersezi?'),
      ...STUDY_METHODS.map(id => {
        const enabled = pools[id].length > 0;
        return el('label', { class: 'method-card' + (method === id ? ' active' : '') + (enabled ? '' : ' disabled') },
          el('input', {
            type: 'radio', name: 'method', value: id, checked: method === id, disabled: !enabled,
            onchange: () => { method = id; drawMethods(); /** @type {HTMLElement | null} */ (methodBox.querySelector('input:checked'))?.focus(); },
          }),
          el('span', { class: 'method-copy' }, el('strong', {}, EXERCISE_LABELS[id]),
            el('span', {}, METHOD_COPY[id]), el('span', { class: 'method-count' }, pools[id].length + ' cazuri disponibile')));
      }));
  }

  scopeSelect?.addEventListener('change', drawChapters);
  chapterSelect.addEventListener('change', drawMethods);
  const form = el('form', { class: 'setup-form', onsubmit: event => { event.preventDefault(); start.click(); } },
    el('div', { class: 'form-group' }, methodBox),
    scopeSelect ? el('div', { class: 'form-group' }, el('label', { class: 'field-label' }, 'Ce parte din materie', scopeSelect)) : null,
    el('div', { class: 'form-group' }, el('label', { class: 'field-label' }, 'Capitole', chapterSelect)),
    el('div', { class: 'form-group' }, el('label', {}, el('span', { class: 'field-label' }, 'Număr de cazuri'), count), available), start);
  main.append(form);
  drawChapters();
}

export function progressData(state, record) {
  const pools = availableExercises(record.pack);
  const data = (questions, history) => questions.flatMap(q => {
    const progress = matchingProgress(history[progressKey(record.id, q.id, q.kind)], q);
    return progress ? [{ q, progress }] : [];
  });
  return { diagnoses: data(pools.catalogue, state.progress), assessed: data(pools.interpretation, state.selfAssessments) };
}

export function progressTotals(diagnoses, assessed) {
  return {
    attempts: diagnoses.reduce((sum, row) => sum + row.progress.attempts, 0),
    correct: diagnoses.reduce((sum, row) => sum + row.progress.correct, 0),
    due: [...diagnoses, ...assessed].filter(row => row.progress.dueAt <= Date.now()).length,
  };
}

export function renderProgress(ctx, main) {
  const { state, onExportFull } = ctx;
  const record = activePack(state);
  if (!record) { main.append(noPack()); return; }
  if (record.conversionError) { main.append(packRecovery(record, onExportFull)); return; }
  const { pack } = record;
  const { diagnoses, assessed } = progressData(state, record);
  const { attempts, correct, due } = progressTotals(diagnoses, assessed);
  const seen = pack.cases.filter(item => state.visited.includes(`${record.id}|${item.id}`)).length;
  const mean = assessmentMean(assessed.flatMap(row => row.progress.scores || []));
  main.append(heading('Progres', 'Ce ai citit, ce ai exersat și ce merită revizuit.'));
  main.append(el('div', { class: 'stats-row' },
    stat('Cazuri citite', seen + ' / ' + pack.cases.length),
    stat('Cazuri autoevaluate', assessed.length),
    stat('Media ultimelor autoevaluări', mean === null ? '—' : scoreLabel(mean)),
    stat('Diagnostice corecte', attempts ? pct(correct, attempts) + '%' : '—'),
    stat(DUE_LABEL, due, DUE_INFO)));

  const chapterRows = pack.curriculum.chapters.map(chapter => {
    const all = pack.cases.filter(item => item.chapterId === chapter.id);
    const visited = all.filter(item => state.visited.includes(`${record.id}|${item.id}`)).length;
    const chapterDiagnoses = diagnoses.filter(row => row.q.chapterId === chapter.id);
    const chapterAssessed = assessed.filter(row => row.q.chapterId === chapter.id);
    const totals = progressTotals(chapterDiagnoses, chapterAssessed);
    return el('tr', {}, el('td', {}, chapter.label), el('td', {}, visited + ' / ' + all.length),
      el('td', {}, totals.attempts ? pct(totals.correct, totals.attempts) + '%' : '—'),
      el('td', {}, chapterAssessed.length), el('td', {}, totals.due));
  });
  main.append(el('section', { class: 'panel' }, el('div', { class: 'section-head' }, el('h2', {}, 'Pe capitole')),
    el('div', { class: 'table-wrap' }, el('table', { class: 'table' },
      el('thead', {}, el('tr', {}, ...['Capitol', 'Cazuri citite', 'Diagnostice corecte', 'Autoevaluări']
        .map(label => el('th', { scope: 'col' }, label)),
      el('th', { scope: 'col' }, DUE_LABEL, infoTip(DUE_INFO)))),
      el('tbody', {}, ...chapterRows)))));

  const review = [...diagnoses, ...assessed].filter(row => !row.progress.lastCorrect)
    .sort((a, b) => b.progress.lastAt - a.progress.lastAt).slice(0, 6);
  if (review.length) {
    main.append(el('section', { class: 'panel' }, el('div', { class: 'section-head' }, el('h2', {}, 'De revizuit')),
      el('div', { class: 'result-list' }, ...review.map(({ q, progress }) => {
        const source = pack.cases.find(item => item.id === q.caseId);
        const rowMean = assessmentMean(progress.scores);
        const status = rowMean === null ? 'De revăzut' : scoreLabel(rowMean);
        return el('div', { class: 'result-row' }, el('div', { class: 'result-copy' },
          el('div', { class: 'section-head' }, el('h3', {}, source.title + ' · ' + exerciseLabel(q)), badge(status, 'orange')),
          el('p', {}, chapterLabel(pack, q.chapterId) + ' · ' + dateLabel(progress.lastAt)),
          link('Revezi cazul →', '#case/' + q.caseId, 'text-link')));
      }))));
  }
}
