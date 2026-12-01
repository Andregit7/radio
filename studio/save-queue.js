/**
 * Per-draft write queue with generational coalescing and identity-scoped
 * snapshots. Writes never read the live `draft` binding when a timer or
 * continuation fires.
 * @param {{
 *   getProject: (id: string) => any,
 *   writeDraft: (record: any, files: Map<string, Blob>, savedFiles: Map<string, Blob>, options?: { force?: boolean }) => Promise<string>,
 *   draftSummary: (record: any) => any,
 *   onSavedSummary?: (entry: any, id: string, upToDate: boolean) => void,
 *   onStatus?: (message: string, id?: string) => void,
 *   onError?: (error: Error, id: string) => void,
 *   delayMs?: number,
 * }} options
 */
export function createSaveQueue({
  getProject,
  writeDraft,
  draftSummary,
  onSavedSummary = () => {},
  onStatus = () => {},
  onError = () => {},
  delayMs = 450,
}) {
  /** @type {Map<string, { dirty: number, committed: number, inFlight: Promise<void> | null, timer: ReturnType<typeof setTimeout> | null, deleted: boolean }>} */
  const saveState = new Map();

  function stateFor(id) {
    if (!saveState.has(id)) {
      saveState.set(id, { dirty: 0, committed: 0, inFlight: null, timer: null, deleted: false });
    }
    return saveState.get(id);
  }

  function clearTimer(id) {
    if (!id || !saveState.has(id)) return;
    clearTimeout(saveState.get(id).timer);
  }

  function snapshotDirty(id) {
    if (!id || !saveState.has(id)) return 0;
    return saveState.get(id).dirty;
  }

  function revertTouch(id, previousDirty) {
    if (!id || !saveState.has(id)) return;
    const state = saveState.get(id);
    clearTimeout(state.timer);
    state.dirty = Math.max(state.committed, previousDirty);
    onStatus(state.committed >= state.dirty ? 'Salvat local' : 'Nesalvat', id);
    if (!state.deleted && state.committed < state.dirty) scheduleSave(id, state);
  }

  function touch(id) {
    if (!id) return;
    const state = stateFor(id);
    state.dirty++;
    onStatus('Se salvează…', id);
    scheduleSave(id, state);
  }

  function scheduleSave(id, state) {
    clearTimeout(state.timer);
    state.timer = setTimeout(() => {
      saveNow(id).catch(error => {
        onStatus('Nesalvat', id);
        onError(error, id);
      });
    }, delayMs);
  }

  // By default drain all edits. An immediate mutation instead waits only for
  // its own generation; a failure in a later autosave must not undo it.
  async function saveNow(id, { force = false, throughGeneration = Infinity } = {}) {
    if (!id) return;
    const state = stateFor(id);
    if (state.committed >= throughGeneration) return;
    const project = getProject(id);
    clearTimeout(state.timer);
    if (!project) {
      if (!state.deleted && state.committed < state.dirty) throw new Error('Proiectul nu mai este disponibil. Redeschide schița.');
      return;
    }
    if (state.deleted) return;
    if (state.inFlight) {
      await state.inFlight;
      if (state.committed >= state.dirty) return;
      if (state.committed >= throughGeneration) { scheduleSave(id, state); return; }
      return saveNow(id, { force, throughGeneration });
    }
    if (state.committed >= state.dirty) return;
    const generation = state.dirty;
    const card = (state.inFlight = (async () => {
      const files = new Map(project.files);
      const record = { ...project, updatedAt: Date.now() };
      const entry = draftSummary(record);
      project.storageToken = await writeDraft(record, files, project.savedFiles ?? new Map(), { force });
      project.savedFiles = files;
      project.legacy = false;
      if (state.deleted) return;
      state.committed = Math.max(state.committed, generation);
      onSavedSummary({...entry, storageToken: project.storageToken}, id, state.committed >= state.dirty);
    })());
    let failed = null;
    try { await card; }
    catch (error) { failed = error; }
    finally { state.inFlight = null; }
    if (failed) throw failed;
    if (!state.deleted && state.committed < state.dirty) {
      if (state.committed >= throughGeneration) scheduleSave(id, state);
      else await saveNow(id, { force, throughGeneration });
    }
  }

  async function flushSaves(id) {
    if (!id) return;
    const state = stateFor(id);
    if (state.deleted) return;
    while (state.inFlight || state.committed < state.dirty) await saveNow(id);
  }

  function markClean(id, persisted) {
    const state = stateFor(id);
    state.deleted = false;
    if (persisted) {
      if (!state.inFlight) {
        state.dirty = 0;
        state.committed = 0;
      } else {
        state.dirty = state.committed;
      }
    }
  }

  function hasUnsaved(id) {
    if (!id || !saveState.has(id)) return false;
    const state = saveState.get(id);
    return !state.deleted && (state.committed < state.dirty || Boolean(state.inFlight));
  }

  function markDeleted(id) {
    const state = stateFor(id);
    clearTimeout(state.timer);
    state.deleted = true;
    state.committed = state.dirty;
  }

  return { stateFor, clearTimer, touch, saveNow, flushSaves, markClean, hasUnsaved, markDeleted, snapshotDirty, revertTouch };
}

/**
 * Single-step Undo state machine with per-field edit grouping so whole typing
 * bursts undo in one click rather than character by character.
 * @param {(available: boolean) => void} [onAvailability]
 */
export function createUndoHistory(onAvailability = () => {}) {
  let undoSnapshot = null;
  let editGroup = null;

  function resetEditGroup() {
    editGroup = null;
  }

  function clear() {
    undoSnapshot = null;
    editGroup = null;
    onAvailability(false);
  }

  function remember(draft) {
    resetEditGroup();
    if (!draft) return;
    undoSnapshot = { pack: structuredClone(draft.pack), files: new Map(draft.files) };
    onAvailability(true);
  }

  function snapshotFor(key, draft) {
    if (!draft || editGroup === key) return;
    editGroup = key;
    undoSnapshot = { pack: structuredClone(draft.pack), files: new Map(draft.files) };
    onAvailability(true);
  }

  function restore(draft) {
    if (!undoSnapshot || !draft) return false;
    const previous = undoSnapshot;
    undoSnapshot = null;
    editGroup = null;
    Object.assign(draft, previous);
    onAvailability(false);
    return true;
  }

  function capture() {
    return { undoSnapshot, editGroup };
  }

  function restoreCapture(captured) {
    undoSnapshot = captured.undoSnapshot;
    editGroup = captured.editGroup;
    onAvailability(Boolean(undoSnapshot));
  }

  return {
    get available() { return Boolean(undoSnapshot); },
    resetEditGroup,
    clear,
    remember,
    snapshotFor,
    restore,
    capture,
    restoreCapture,
  };
}
