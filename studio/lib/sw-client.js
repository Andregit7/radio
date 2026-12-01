/**
 * @typedef {{ state: 'uncontrolled' | 'unknown' } | { state: 'known', buildId: string }} BuildIdentity
 * @typedef {{ buildId: string, version?: string, app?: string }} ReleaseManifest
 */

/**
 * Ask a controlling Service Worker for the build ID stamped into its cache.
 * @param {ServiceWorker | null | undefined} controller
 * @param {number} [timeout=1500]
 * @returns {Promise<BuildIdentity>}
 */
export function controllerBuild(controller, timeout = 1500) {
  return new Promise(resolve => {
    if (!controller) { resolve({ state: 'uncontrolled' }); return; }
    const channel = new MessageChannel();
    const timer = setTimeout(() => {
      channel.port1.close();
      try { channel.port2.close(); } catch {}
      resolve({ state: 'unknown' });
    }, timeout);
    channel.port1.onmessage = event => {
      clearTimeout(timer);
      channel.port1.close();
      const buildId = event.data?.buildId;
      resolve(typeof buildId === 'string' ? { state: 'known', buildId } : { state: 'unknown' });
    };
    try {
      controller.postMessage({ type: 'BUILD_ID' }, [channel.port2]);
    } catch {
      clearTimeout(timer);
      channel.port1.close();
      try { channel.port2.close(); } catch {}
      resolve({ state: 'unknown' });
    }
  });
}

/**
 * Resolve the controlling build ID, falling back to the in-scope `release.json`
 * served by an older worker that predates the `BUILD_ID` message handler.
 * @param {{ serviceWorker?: ServiceWorkerContainer | null, fetchFn?: typeof fetch, baseURI?: string, timeout?: number }} [options]
 * @returns {Promise<BuildIdentity>}
 */
export async function activeBuildId({
  serviceWorker = globalThis.navigator?.serviceWorker ?? null,
  fetchFn = globalThis.fetch,
  baseURI = globalThis.document?.baseURI ?? '',
  timeout = 1500,
} = {}) {
  const controller = serviceWorker?.controller;
  if (!controller) return { state: 'uncontrolled' };
  const answer = await controllerBuild(controller, timeout);
  if (answer.state !== 'unknown') return answer;
  try {
    const response = await fetchFn(new URL('./release.json', baseURI), { cache: 'no-store' });
    if (!response.ok || serviceWorker.controller !== controller) return { state: 'unknown' };
    const data = await response.json();
    return typeof data?.buildId === 'string' ? { state: 'known', buildId: data.buildId } : { state: 'unknown' };
  } catch {
    return { state: 'unknown' };
  }
}

/**
 * Fetch the freshest published `release.json` bypassing HTTP cache.
 * @param {{ fetchFn?: typeof fetch, baseURI?: string, timeoutMs?: number }} [options]
 * @returns {Promise<ReleaseManifest | null>}
 */
export async function latestRelease({
  fetchFn = globalThis.fetch,
  baseURI = globalThis.document?.baseURI ?? '',
  timeoutMs = 8000,
} = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(new URL(`./release.json?ts=${Date.now()}`, baseURI), {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const data = await response.json();
    return typeof data?.buildId === 'string' ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Wait for an installing Service Worker on `registration` to reach `waiting`.
 * @param {ServiceWorkerRegistration | null | undefined} registration
 * @param {number} [timeout=15000]
 * @returns {Promise<'waiting' | 'failed' | 'timeout'>}
 */
export function waitForInstalledWorker(registration, timeout = 15000) {
  return new Promise(resolve => {
    if (!registration) { resolve('failed'); return; }
    const deadline = Date.now() + timeout;
    let watched = null;
    let finished = false;
    /** @type {ReturnType<typeof setInterval>} */
    let timer;
    /** @param {'waiting' | 'failed' | 'timeout'} result */
    const finish = result => {
      if (finished) return;
      finished = true;
      clearInterval(timer);
      resolve(result);
    };
    const check = () => {
      if (registration.waiting) { finish('waiting'); return; }
      const installing = registration.installing;
      if (installing && installing !== watched) {
        watched = installing;
        installing.addEventListener('statechange', () => {
          if (installing.state === 'redundant') finish('failed');
          else if (registration.waiting) finish('waiting');
        });
      }
      if (watched?.state === 'redundant') { finish('failed'); return; }
      if (Date.now() > deadline) finish('timeout');
    };
    timer = setInterval(check, 200);
    check();
  });
}

/**
 * Coalesced Service Worker lifecycle coordinator shared by Study and Studio.
 * Keeps registration, update checks, pre-activation flush guards, and reloads
 * behind one state owner with zero module-level globals.
 * @param {{
 *   canTransition?: () => boolean,
 *   beforeActivate?: () => Promise<void>,
 *   onBlocked?: () => void,
 *   onFlushError?: (error: Error) => void,
 *   onActivationTimeout?: () => void,
 *   onUpdateFound?: () => void,
 *   onReload?: () => void,
 *   serviceWorker?: ServiceWorkerContainer | null,
 *   cachesStorage?: CacheStorage | null,
 *   cachePrefixes?: string[],
 *   fetchFn?: typeof fetch,
 *   baseURI?: string,
 *   secureContext?: boolean,
 * }} [options]
 */
export function createSwUpdater({
  canTransition = () => true,
  beforeActivate = async () => {},
  onBlocked = () => {},
  onFlushError = () => {},
  onActivationTimeout = () => {},
  onUpdateFound = () => {},
  onReload = () => location.reload(),
  serviceWorker = globalThis.navigator?.serviceWorker ?? null,
  cachesStorage = globalThis.caches ?? null,
  cachePrefixes = ['radioeasy-shell:', 'radioeasy-studio:', 'radia-shell:', 'radia-studio:'],
  fetchFn = globalThis.fetch,
  baseURI = globalThis.document?.baseURI ?? '',
  secureContext = Boolean(globalThis.isSecureContext),
} = {}) {
  /** @type {ServiceWorkerRegistration | null} */
  let registration = null;
  /** @type {Promise<boolean> | null} */
  let activationRequest = null;
  /** @type {Promise<'reloaded' | 'guarded' | 'refused'> | null} */
  let transition = null;
  let swReloading = false;

  function reloadForUpdate() {
    if (swReloading) return;
    swReloading = true;
    onReload();
  }

  async function resetAppShell() {
    if (cachesStorage) {
      try {
        const scope = registration?.scope || '';
        const names = await cachesStorage.keys();
        await Promise.all(names
          .filter(name => cachePrefixes.some(prefix => name.startsWith(prefix)) && (!scope || !name.includes(':http') || name.includes(scope)))
          .map(name => cachesStorage.delete(name).catch(() => false)));
      } catch {}
    }
    if (registration && typeof registration.unregister === 'function') {
      await registration.unregister().catch(() => false);
      registration = null;
    }
  }

  /**
   * Single decision point for explicit activation, unsolicited `controllerchange`,
   * and force refresh. Concurrent calls coalesce; a refused flush leaves the
   * page intact so the user can retry without losing edits.
   * @param {'activate' | 'controllerchange' | 'force'} reason
   * @returns {Promise<'reloaded' | 'guarded' | 'refused'>}
   */
  async function updateTransition(reason) {
    if (swReloading) return 'reloaded';
    if (transition) return transition;
    if (!canTransition()) {
      onBlocked();
      return 'guarded';
    }
    transition = (async () => {
      try {
        await beforeActivate();
      } catch (error) {
        onFlushError(error);
        return 'refused';
      }
      if (!canTransition()) {
        onBlocked();
        return 'guarded';
      }
      if (reason === 'force') {
        await resetAppShell();
        if (!canTransition()) { onBlocked(); return 'guarded'; }
        try { await beforeActivate(); }
        catch (error) { onFlushError(error); return 'refused'; }
        if (!canTransition()) { onBlocked(); return 'guarded'; }
      }
      reloadForUpdate();
      return 'reloaded';
    })();
    try {
      return await transition;
    } finally {
      transition = null;
    }
  }

  async function forceRefresh() {
    return (await updateTransition('force')) === 'reloaded';
  }

  async function activateWaitingWorker() {
    if (!canTransition()) {
      onBlocked();
      return false;
    }
    let waiting = registration?.waiting;
    if (!waiting) {
      const status = await waitForInstalledWorker(registration, 4000);
      if (status === 'waiting') waiting = registration?.waiting;
    }
    if (!waiting) return false;
    try {
      await beforeActivate();
    } catch (error) {
      onFlushError(error);
      return false;
    }
    if (!canTransition()) {
      onBlocked();
      return false;
    }
    const activated = new Promise(resolve => {
      const changed = () => { clearTimeout(timer); resolve(true); };
      const timer = setTimeout(() => {
        serviceWorker?.removeEventListener('controllerchange', changed);
        resolve(false);
      }, 5000);
      serviceWorker?.addEventListener('controllerchange', changed, { once: true });
    });
    waiting.postMessage({ type: 'ACTIVATE_UPDATE' });
    if (await activated) return (await updateTransition('activate')) === 'reloaded';
    onActivationTimeout();
    return false;
  }

  function activateUpdate() {
    if (!activationRequest) {
      activationRequest = activateWaitingWorker().finally(() => { activationRequest = null; });
    }
    return activationRequest;
  }

  /** @returns {Promise<'unavailable' | 'uncontrolled' | 'waiting' | 'offline' | 'unknown' | 'reload' | 'current'>} */
  async function checkAppUpdate() {
    if (!registration || !serviceWorker) return 'unavailable';
    if (!serviceWorker.controller) return 'uncontrolled';
    const [latest, current] = await Promise.all([
      latestRelease({ fetchFn, baseURI }),
      activeBuildId({ serviceWorker, fetchFn, baseURI }),
    ]);
    const stable = new URL('./sw.js', baseURI).href;
    if (registration.active?.scriptURL !== stable) {
      registration = await serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' });
    }
    if (registration.waiting) return 'waiting';
    try {
      await registration.update();
    } catch {
      if (!latest) return 'offline';
      throw new Error('Actualizarea aplicației a eșuat.');
    }
    if (registration.waiting || (registration.installing && await waitForInstalledWorker(registration) === 'waiting')) {
      return 'waiting';
    }
    if (!latest?.buildId) return 'offline';
    if (current.state !== 'known') return 'unknown';
    return latest.buildId === current.buildId ? 'current' : 'reload';
  }

  function setupOffline() {
    if (!serviceWorker || !secureContext) return;
    let hadController = Boolean(serviceWorker.controller);
    serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) { hadController = true; return; }
      if (!activationRequest) updateTransition('controllerchange').catch(() => {});
    });
    serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).then(worker => {
      registration = worker;
      worker.addEventListener('updatefound', () => {
        const incoming = worker.installing;
        incoming?.addEventListener('statechange', () => {
          if (incoming.state === 'installed' && serviceWorker.controller) onUpdateFound();
        });
      });
      serviceWorker.ready.then(() => worker.update().catch(() => {})).catch(() => {});
    }).catch(() => {});
  }

  return {
    get registration() { return registration; },
    get hasWaiting() { return Boolean(registration?.waiting); },
    reloadForUpdate,
    updateTransition,
    forceRefresh,
    activateUpdate,
    checkAppUpdate,
    setupOffline,
  };
}
