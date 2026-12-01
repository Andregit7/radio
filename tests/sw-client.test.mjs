import test from 'node:test';
import assert from 'node:assert/strict';
import {
  controllerBuild,
  activeBuildId,
  latestRelease,
  waitForInstalledWorker,
  createSwUpdater,
} from '../dist/js/sw-client.js';

function fakeWorker(buildId, { fail = false } = {}) {
  return /** @type {ServiceWorker} */ (/** @type {unknown} */ ({
    postMessage(_msg, [port]) {
      if (fail) throw new Error('closed');
      if (buildId === undefined) { port.close(); return; }
      queueMicrotask(() => {
        port.postMessage(buildId === null ? {} : { buildId });
        port.close();
      });
    },
  }));
}

function fakeSwContainer(controller = null) {
  const target = new EventTarget();
  const regTarget = new EventTarget();
  /** @type {{ controller: any, addEventListener: Function, removeEventListener: Function, dispatchEvent: Function, register: Function, ready: Promise<any> }} */
  const container = {
    controller,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
    register: async () => registration,
    ready: Promise.resolve(null),
  };
  const installing = Object.assign(new EventTarget(), { state: 'installing' });
  const registration = {
    waiting: null,
    installing: null,
    active: { scriptURL: 'https://example.test/sw.js' },
    update: async () => {},
    addEventListener: regTarget.addEventListener.bind(regTarget),
    dispatchEvent: regTarget.dispatchEvent.bind(regTarget),
    _installing: installing,
  };
  return {
    serviceWorker: /** @type {ServiceWorkerContainer} */ (/** @type {unknown} */ (container)),
    container,
    registration,
  };
}

test('controllerBuild distinguishes uncontrolled, known, invalid, throwing, and timed-out workers', async () => {
  assert.deepEqual(await controllerBuild(null), { state: 'uncontrolled' });
  assert.deepEqual(await controllerBuild(fakeWorker('abc123def456')), { state: 'known', buildId: 'abc123def456' });
  assert.deepEqual(await controllerBuild(fakeWorker(null)), { state: 'unknown' });
  assert.deepEqual(await controllerBuild(fakeWorker('x', { fail: true })), { state: 'unknown' });
  assert.deepEqual(await controllerBuild(fakeWorker(undefined), 15), { state: 'unknown' });
});

test('activeBuildId falls back to uncached release.json only while controller stays the same', async () => {
  const { serviceWorker, container } = fakeSwContainer(null);
  assert.deepEqual(await activeBuildId({ serviceWorker }), { state: 'uncontrolled' });

  const legacy = fakeWorker(null);
  container.controller = legacy;
  const known = await activeBuildId({
    serviceWorker,
    baseURI: 'https://example.test/app/',
    fetchFn: async () => /** @type {Response} */ (Response.json({ buildId: 'deadbeef1234' })),
  });
  assert.deepEqual(known, { state: 'known', buildId: 'deadbeef1234' });

  const swapped = await activeBuildId({
    serviceWorker,
    baseURI: 'https://example.test/app/',
    fetchFn: async () => {
      container.controller = fakeWorker('newer0000001');
      return /** @type {Response} */ (Response.json({ buildId: 'deadbeef1234' }));
    },
  });
  assert.deepEqual(swapped, { state: 'unknown' });
});

test('latestRelease validates status, buildId presence, and network errors', async () => {
  const ok = await latestRelease({
    baseURI: 'https://example.test/app/',
    fetchFn: async () => /** @type {Response} */ (Response.json({ buildId: 'b1', app: 'study' })),
  });
  assert.equal(ok?.buildId, 'b1');

  assert.equal(await latestRelease({
    baseURI: 'https://example.test/app/',
    fetchFn: async () => new Response(null, { status: 404 }),
  }), null);
  assert.equal(await latestRelease({
    baseURI: 'https://example.test/app/',
    fetchFn: async () => /** @type {Response} */ (Response.json({ app: 'study' })),
  }), null);
  assert.equal(await latestRelease({
    baseURI: 'https://example.test/app/',
    fetchFn: async () => { throw new Error('offline'); },
  }), null);
});

test('waitForInstalledWorker tracks waiting, redundant failure, and timeout', async () => {
  assert.equal(await waitForInstalledWorker(null), 'failed');

  const ready = /** @type {ServiceWorkerRegistration} */ (/** @type {unknown} */ ({ waiting: {} }));
  assert.equal(await waitForInstalledWorker(ready), 'waiting');

  const worker = Object.assign(new EventTarget(), { state: 'installing' });
  const failing = /** @type {ServiceWorkerRegistration} */ (/** @type {unknown} */ ({ waiting: null, installing: worker }));
  const pendingFail = waitForInstalledWorker(failing, 500);
  worker.state = 'redundant';
  worker.dispatchEvent(new Event('statechange'));
  assert.equal(await pendingFail, 'failed');

  const stalled = /** @type {ServiceWorkerRegistration} */ (/** @type {unknown} */ ({ waiting: null, installing: null }));
  assert.equal(await waitForInstalledWorker(stalled, 15), 'timeout');
});

test('createSwUpdater coalesces transitions, blocks mid-flush edits, and retries after flush failure', async () => {
  let blocked = 0;
  let flushedErrors = 0;
  let reloads = 0;
  let allow = true;
  let failFlush = true;
  let releaseFlush = () => {};
  let automaticFlush = false;

  const updater = createSwUpdater({
    canTransition: () => allow,
    beforeActivate: () => automaticFlush ? Promise.resolve() : new Promise((resolve, reject) => {
      releaseFlush = () => (failFlush ? reject(new Error('disk full')) : resolve());
    }),
    onBlocked: () => { blocked++; },
    onFlushError: () => { flushedErrors++; },
    onReload: () => { reloads++; },
    serviceWorker: null,
  });

  const first = updater.updateTransition('force');
  const second = updater.updateTransition('controllerchange');
  releaseFlush();
  assert.deepEqual(await Promise.all([first, second]), ['refused', 'refused']);
  assert.equal(flushedErrors, 1);
  assert.equal(reloads, 0);

  // User starts a protected action while the retry flush is still in flight.
  failFlush = false;
  const blockedRun = updater.updateTransition('force');
  allow = false;
  releaseFlush();
  assert.equal(await blockedRun, 'guarded');
  assert.equal(blocked, 1);
  assert.equal(reloads, 0);

  // Once unblocked, transition commits and reloads once even if triggered again.
  allow = true;
  automaticFlush = true;
  const winning = updater.updateTransition('force');
  assert.equal(await winning, 'reloaded');
  assert.equal(await updater.updateTransition('force'), 'reloaded');
  assert.equal(reloads, 1);
});

test('createSwUpdater activateUpdate suppresses controllerchange double-reload and checks update states', async () => {
  const { serviceWorker, container, registration } = fakeSwContainer(null);
  let reloads = 0;
  let updateNotices = 0;
  let allow = true;
  let flushCalls = 0;

  const waitingWorker = {
    postMessage(msg) {
      if (msg?.type === 'ACTIVATE_UPDATE') {
        queueMicrotask(() => {
          container.controller = fakeWorker('newbuild0001');
          container.dispatchEvent(new Event('controllerchange'));
        });
      }
    },
  };
  /** @type {any} */ (registration).waiting = null;
  let releaseAvailable = false;
  let updateReject = false;

  const updater = createSwUpdater({
    canTransition: () => allow,
    beforeActivate: async () => { flushCalls++; },
    onUpdateFound: () => { updateNotices++; },
    onReload: () => { reloads++; },
    serviceWorker,
    baseURI: 'https://example.test/sw/',
    secureContext: true,
    fetchFn: async () => releaseAvailable
      ? /** @type {Response} */ (Response.json({ buildId: 'newerbuild99' }))
      : new Response(null, { status: 503 }),
  });

  assert.equal(await updater.checkAppUpdate(), 'unavailable');
  updater.setupOffline();
  await new Promise(resolve => setTimeout(resolve, 0));

  // Initial claim when page was uncontrolled must not trigger reload.
  assert.equal(await updater.checkAppUpdate(), 'uncontrolled');
  container.controller = fakeWorker('oldbuild0001');
  container.dispatchEvent(new Event('controllerchange'));
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(reloads, 0);

  // Update found fires notification when controller already exists.
  const incoming = Object.assign(new EventTarget(), { state: 'installing' });
  /** @type {any} */ (registration).installing = incoming;
  registration.dispatchEvent(new Event('updatefound'));
  incoming.state = 'installed';
  incoming.dispatchEvent(new Event('statechange'));
  assert.equal(updateNotices, 1);
  /** @type {any} */ (registration).installing = null;

  assert.equal(await updater.checkAppUpdate(), 'offline');
  releaseAvailable = true;
  assert.equal(await updater.checkAppUpdate(), 'reload');

  updateReject = true;
  registration.update = async () => { if (updateReject) throw new Error('500'); };
  await assert.rejects(() => updater.checkAppUpdate(), /Actualizarea/);
  updateReject = false;

  /** @type {any} */ (registration).waiting = waitingWorker;
  assert.equal(await updater.checkAppUpdate(), 'waiting');

  assert.equal(await updater.activateUpdate(), true);
  assert.equal(reloads, 1);
  assert.equal(flushCalls, 2);
});

test('createSwUpdater forceRefresh clears scoped shell caches and unregisters worker before reload', async () => {
  const deleted = [];
  let unregistered = 0;
  let reloads = 0;
  const registration = {
    scope: 'https://example.test/radio/',
    active: { scriptURL: 'https://example.test/radio/sw.js' },
    waiting: null,
    installing: null,
    update: async () => {},
    addEventListener() {},
    async unregister() { unregistered++; return true; },
  };
  const serviceWorker = /** @type {ServiceWorkerContainer} */ (/** @type {unknown} */ ({
    controller: fakeWorker('old000000001'),
    addEventListener() {},
    removeEventListener() {},
    register: async () => registration,
    ready: Promise.resolve(registration),
  }));
  const cachesStorage = /** @type {CacheStorage} */ (/** @type {unknown} */ ({
    async keys() {
      return [
        'radioeasy-shell:https://example.test/radio/:1.0.2-old',
        'radia-shell:1',
        'radioeasy-studio:https://example.test/radio/studio/:1.0.2-old',
      ];
    },
    async delete(name) { deleted.push(name); return true; },
  }));

  const updater = createSwUpdater({
    serviceWorker,
    cachesStorage,
    cachePrefixes: ['radioeasy-shell:', 'radia-shell:'],
    baseURI: 'https://example.test/radio/',
    secureContext: true,
    onReload: () => { reloads++; },
  });
  updater.setupOffline();
  await new Promise(resolve => setTimeout(resolve, 0));

  assert.equal(await updater.forceRefresh(), true);
  assert.deepEqual(deleted, [
    'radioeasy-shell:https://example.test/radio/:1.0.2-old',
    'radia-shell:1',
  ]);
  assert.equal(unregistered, 1);
  assert.equal(reloads, 1);
});
