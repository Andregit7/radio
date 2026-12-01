import test from 'node:test';
import assert from 'node:assert/strict';

// A minimal IndexedDB stand-in. The session contract is about reading both
// halves and composing the write inside one transaction, so the fake models that
// ordering explicitly: reads report first, then queued writes apply, and an abort
// discards them exactly as IndexedDB does.
class FakeStore {
  constructor(tx, map, keyPath = null) { this.tx = tx; this.data = map ?? new Map(); this.keyPath = keyPath; }
  // The result is evaluated when the transaction runs, not when `get` is called:
  // a queued transaction must observe what the previous one committed.
  get(key) { const request = { key, store: this }; this.tx.reads.push(request); return request; }
  getAll() { const request = { all: true, store: this }; this.tx.reads.push(request); return request; }
  getAllKeys(){const request={keys:true,store:this};this.tx.reads.push(request);return request;}
  put(value, key) {
    // A keyPath store derives its key from the value, exactly like IndexedDB.
    this.tx.writes.push({ type: 'put', store: this, key: key ?? (this.keyPath ? value[this.keyPath] : undefined), value });
  }
  delete(key) { this.tx.writes.push({ type: 'delete', store: this, key }); }
  createIndex() {}
}

function fakeDatabase(meta, packs) {
  const db = { name: 'radioeasy-study-v1' };
  // IndexedDB runs overlapping `readwrite` transactions one at a time in creation
  // order: the second transaction's reads see everything the first committed.
  // Without this the fake would let two tabs read the same empty state, which is
  // the one thing real IndexedDB prevents.
  let lock = Promise.resolve();
  db.transaction = names => {
    const list = Array.isArray(names) ? names : [names];
    const tx = { reads: [], writes: [], aborted: false, mode: 'readwrite', list };
    const stores = { meta: new FakeStore(tx, meta), packs: new FakeStore(tx, packs, 'id') };
    tx.objectStore = name => stores[name] ?? (stores[name] = new FakeStore(tx));
    tx.abort = () => { tx.aborted = true; tx.error = new Error('aborted'); };
    const previous = lock;
    lock = previous.then(() => new Promise(resolve => setTimeout(() => {
      if (tx.aborted) { tx.onabort?.(); resolve(); return; }
      for (const request of tx.reads) {
        request.result = request.keys ? [...request.store.data.keys()] : request.all ? [...request.store.data.values()] : request.store.data.get(request.key);
        request.onsuccess?.();
      }
      if (tx.aborted) { tx.onabort?.(); resolve(); return; }
      for (const op of tx.writes) {
        if (op.type === 'put') op.store.data.set(op.key, op.value);
        else op.store.data.delete(op.key);
      }
      tx.oncomplete?.();
      resolve();
    }, 0)));
    return tx;
  };
  return db;
}

function installFakeIndexedDB(meta) {
  const packs = new Map([
    ...['a','b','p','q','legacy'].map(id => /** @type {[string, any]} */ ([id,{id,token:`fixture-token-${id}`,pack:{id,revision:'1'}}])),
  ]);
  const db = fakeDatabase(meta, packs);
  // `removePack` deletes a token's assets with a key range. The fake has no asset
  // store, but it still needs the constructor to exist.
  const globals = /** @type {any} */ (globalThis);
  globals.IDBKeyRange = globals.IDBKeyRange || { bound: (lower, upper) => ({ lower, upper }) };
  globals.indexedDB = {
    open() {
      const request = { result: db };
      setTimeout(() => request.onsuccess?.(), 0);
      return request;
    },
    deleteDatabase() {
      const request = {};
      setTimeout(() => request.onsuccess?.(), 0);
      return request;
    },
  };
  return db;
}

// `collect` assigns success handlers after it issues the reads, so the reads must
// only report after the handler is attached: one macrotask is enough.
async function freshStorage() {
  const meta = new Map();
  installFakeIndexedDB(meta);
  const module = await import(`../dist/js/storage.js?t=${Math.random()}`);
  return { module, meta };
}

test('the durable revision exists independently of the session payload', async () => {
  const { module, meta } = await freshStorage();
  assert.deepEqual(await module.readSession(), { session: null, revision: 0 });

  const first = await module.writeSession({ packId: 'p', revision: '1', finished: false }, { expectedPackToken: 'fixture-token-p', expectedRevision: 0 });
  assert.equal(first, 1, `stored revision: ${meta.get('sessionRevision')}`);
  assert.deepEqual(await module.readSession(), { session: { packId: 'p', revision: '1', finished: false, stamp: 1 }, revision: 1 });

  const cleared = await module.writeSession(null, { expectedRevision: 1 });
  assert.equal(cleared, 2);
  assert.deepEqual(await module.readSession(), { session: null, revision: 2 });

  await assert.rejects(module.writeSession({ packId: 'p', revision: '1', finished: false }, { expectedPackToken: 'fixture-token-p', expectedRevision: 1 }),
    /Sesiunea a fost modificată/);
  assert.deepEqual(await module.readSession(), { session: null, revision: 2 },
    'a stale write must leave the cleared session absent and the revision unchanged');

  assert.equal(await module.writeSession({ packId: 'q', revision: '1', finished: false }, { expectedPackToken: 'fixture-token-q', expectedRevision: cleared }), 3);
});

test('a legacy stamp seeds the durable revision', async () => {
  const { module, meta } = await freshStorage();
  meta.set('session', { packId: 'legacy', stamp: 5, finished: false });
  assert.deepEqual(await module.readSession(), { session: { packId: 'legacy', stamp: 5, finished: false }, revision: 5 });

  await assert.rejects(module.writeSession({ packId: 'legacy', revision: '1', finished: true }, { expectedPackToken: 'fixture-token-legacy', expectedRevision: 0 }),
    /Sesiunea a fost modificată/);
  assert.equal(await module.writeSession({ packId: 'legacy', revision: '1', finished: true }, { expectedPackToken: 'fixture-token-legacy', expectedRevision: 5 }), 6);
  assert.equal(meta.get('sessionRevision'), 6);
});

test('clearing a legacy session advances past its stamp', async () => {
  // A database written before the revision existed has a payload stamp but no
  // revision key. A clear must land above the stamp, or a tab holding it wins.
  const { module, meta } = await freshStorage();
  meta.set('session', { packId: 'legacy', stamp: 7, finished: false });
  assert.equal(await module.clearLearning(), 8);
  assert.equal(meta.has('session'), false);
  await assert.rejects(module.writeSession({ packId: 'legacy', revision: '1', finished: false }, { expectedPackToken: 'fixture-token-legacy', expectedRevision: 7 }),
    /Sesiunea a fost modificată/);
  assert.equal(await module.writeSession({ packId: 'legacy', revision: '1', finished: false }, { expectedPackToken: 'fixture-token-legacy', expectedRevision: 8 }), 9);
});

test('removing a legacy session advances past its stamp', async () => {
  const { module, meta } = await freshStorage();
  const { validateFiles } = await import('../dist/js/schema.js');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC', 'base64');
  const pack = { format: 'radiology-study-pack', version: 1, id: 'legacy', revision: '1', title: 'Legacy',
    curriculum: { id: 'c', title: 'C', chapters: [{ id: 'ch', label: 'Ch' }] },
    diagnoses: [{ id: 'd', label: 'D', chapterIds: ['ch'], keywords: [] }],
    cases: [{ id: 'k', title: 'K', chapterId: 'ch', diagnosisIds: ['d'],
      images: [{ id: 'primary', path: 'images/test.png', width: 8, height: 8 }],
      sections: [{ id: 'findings', label: 'F', items: [{ id: 'n', text: 't' }] }], annotations: [] }] };
  await module.installPacks([await validateFiles(new Map([
    ['pack.json', new TextEncoder().encode(JSON.stringify(pack))], ['images/test.png', png]]))]);
  meta.set('session', { packId: 'legacy', stamp: 7, finished: true });
  const record = (await module.listPacks()).find(row => row.id === 'legacy');
  assert.ok(record, 'the pack was installed');
  await module.removePack(record, record.token);
  assert.equal(meta.get('sessionRevision'), 8, 'removePack must advance past the legacy stamp');
  assert.equal(meta.has('session'), false);
  await assert.rejects(module.writeSession({ packId: 'legacy', revision: '1', finished: false }, { expectedPackToken: record.token, expectedRevision: 7 }),
    /Sesiunea a fost modificată/);
  // A deleted pack cannot be used even with a current session revision.
  await assert.rejects(module.writeSession({ packId: 'legacy', revision: '1', finished: false }, { expectedPackToken: record.token, expectedRevision: 8 }), /Materialul s-a schimbat/);
  await module.installPacks([await validateFiles(new Map([
    ['pack.json', new TextEncoder().encode(JSON.stringify(pack))], ['images/test.png', png]]))]);
  const reinstalled = (await module.listPacks()).find(row => row.id === 'legacy');
  assert.equal(await module.writeSession({ packId: 'legacy', revision: '1', finished: false }, { expectedPackToken: reinstalled.token, expectedRevision: 8 }), 9);
});

test('a grade patch composes against the committed record, not the caller copy', async () => {
  const { module, meta } = await freshStorage();
  const key = 'p|q1|catalogue';
  meta.set('progress', { [key]: { attempts: 1, signature: 'current' } });

  await module.writeSession({ packId: 'p', revision: '1', finished: false }, { expectedPackToken: 'fixture-token-p',
    expectedRevision: 0,
    progress: committed => ({ ...committed, [key]: { attempts: committed[key].attempts + 1, signature: 'current' } }),
  });
  assert.equal(meta.get('progress')[key].attempts, 2, 'the committed record is the base');

  await module.writeSession({ packId: 'p', revision: '1', finished: false }, { expectedPackToken: 'fixture-token-p',
    expectedRevision: meta.get('sessionRevision'),
    progress: committed => ({ ...committed, [key]: { attempts: committed[key].attempts + 1 } }),
  });
  assert.equal(meta.get('progress')[key].attempts, 3);
  assert.equal(meta.get('progress')['p|q2|mcq'], undefined);
});

test('one compare-and-write admits exactly one of two simultaneous first sessions', async () => {
  const { module } = await freshStorage();
  const results = await Promise.allSettled([
    module.writeSession({ packId: 'a', revision: '1', finished: false }, { expectedPackToken: 'fixture-token-a', expectedRevision: 0 }),
    module.writeSession({ packId: 'b', revision: '1', finished: false }, { expectedPackToken: 'fixture-token-b', expectedRevision: 0 }),
  ]);
  assert.equal(results.filter(row => row.status === 'fulfilled').length, 1,
    'both tabs cannot win from the same empty state');
  const stored = await module.readSession();
  assert.equal(stored.revision, 1);
  assert.ok(['a', 'b'].includes(stored.session.packId));
});
