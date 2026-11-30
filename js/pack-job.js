/**
 * @typedef {{
 *   signal: AbortSignal,
 *   cancel: () => void,
 *   update: (value: number, message?: string) => void,
 *   lock: () => void,
 *   finish: () => void,
 * }} PackJobHandle
 */

/**
 * Single-owner coordinator for Study pack, restore, export, and update jobs.
 * One active job owns the modal and file picker lifecycle from start through
 * validation, confirmation, commit, and cleanup.
 * @param {{ createDialog: (title: string, message: string) => PackJobHandle, onBlocked?: (label: string) => void }} options
 */
export function createPackJobController({ createDialog, onBlocked = () => {} }) {
  /** @type {PackJobHandle | null} */
  let active = null;
  /** @type {WeakMap<HTMLInputElement, PackJobHandle>} */
  const pickerOwners = new WeakMap();

  /**
   * @param {string} label
   * @param {string} message
   * @returns {PackJobHandle | null}
   */
  function begin(label, message) {
    if (active) { onBlocked(label); return null; }
    const job = createDialog(label, message);
    active = job;
    job.signal.addEventListener('abort', () => end(job), { once: true });
    return job;
  }

  /** @param {PackJobHandle | null | undefined} job */
  function end(job) {
    if (!job || active !== job) return;
    active = null;
    job.finish();
  }

  /**
   * Open a hidden file input under a single pack-job owner.
   * @param {HTMLInputElement} input
   */
  function pick(input) {
    const job = begin('Alege fișierul', 'Selectează fișierul de pe dispozitiv.');
    if (!job) return null;
    pickerOwners.set(input, job);
    try {
      input.click();
      return job;
    } catch (error) {
      pickerOwners.delete(input);
      end(job);
      throw error;
    }
  }

  /**
   * Wire `cancel` and `change` listeners for a file input owned by `pick()`.
   * @param {HTMLInputElement} input
   * @param {(file: File, owner: PackJobHandle | undefined) => Promise<void>} consume
   * @param {(fn: (event: Event) => Promise<void>) => (event: Event) => Promise<unknown>} wrap
   */
  function attachInput(input, consume, wrap) {
    input.addEventListener('cancel', () => {
      const owner = pickerOwners.get(input);
      pickerOwners.delete(input);
      if (owner) end(owner);
    });
    input.addEventListener('change', wrap(async () => {
      const owner = pickerOwners.get(input);
      const file = input.files?.[0];
      pickerOwners.delete(input);
      input.value = '';
      if (owner && owner !== active) return;
      if (file) await consume(file, owner);
      else if (owner) end(owner);
    }));
  }

  return {
    get current() { return active; },
    isCurrent(job) { return Boolean(job && active === job); },
    begin,
    end,
    pick,
    attachInput,
  };
}
