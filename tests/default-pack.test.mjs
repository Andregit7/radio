import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { LIMITS } from '../dist/js/schema.js';
import { comparePackRevisions, defaultPackAction, defaultPackBaseUrl, downloadDefaultPack, fetchDefaultPackManifest,
  validateDefaultPackContents, validateDefaultPackManifest } from '../dist/js/default-pack.js';

const base = 'https://andregit7.github.io/radio/';
const archive = new Uint8Array([1, 2, 3]);
const manifest = {
  id: 'course', title: 'Radiografii explicate', path: 'packs/course-1.10.0.study.zip',
  revision: '1.10.0', cases: 1, bytes: archive.byteLength,
  sha256: createHash('sha256').update(archive).digest('hex'),
};

test('hosted pack revisions compare numerically and personal packs never block installation', () => {
  assert.equal(comparePackRevisions('1.10.0', '1.9.0'), 1);
  assert.equal(comparePackRevisions('1.10.0', '1.10'), 0);
  assert.equal(comparePackRevisions('1.10.0', '2.0'), -1);
  assert.equal(comparePackRevisions('1.10.0', 'local draft'), null);
  assert.equal(comparePackRevisions('1.10.0', '01.10'), null);
  assert.equal(defaultPackAction(manifest, null), 'install');
  assert.equal(defaultPackAction(manifest, {pack:{revision:'1.9.0'},hostedSha256:manifest.sha256}), 'update');
  for (const revision of ['1.9.0', '1.10', '2.0', 'local draft']) {
    assert.equal(defaultPackAction(manifest, {pack:{id:manifest.id,revision}}), 'install');
  }
  for (const revision of ['1.10', '2.0', 'local draft']) {
    assert.equal(defaultPackAction(manifest, {pack:{revision},hostedSha256:manifest.sha256}), null);
  }
});

test('both apps use the GitHub course feed unless a loopback preview is explicit', () => {
  for (const page of [`${base}studio/`, 'https://example.com/radio/?course-preview=1',
    'http://localhost.example/?course-preview=1', 'http://127.0.0.1:4173/']) {
    assert.equal(defaultPackBaseUrl(page).href, base);
  }
  for (const port of [4173, 4174]) {
    const origin = `http://127.0.0.1:${port}`;
    assert.equal(defaultPackBaseUrl(new URL(`${origin}/?course-preview=1`)).href, `${origin}/`);
  }
});

test('hosted metadata accepts only a bounded same-site pack and requires identity and integrity fields', () => {
  assert.deepEqual(validateDefaultPackManifest({...manifest, unknown:'discard this'}), manifest);
  for (const broken of [{path:'//evil.example/file.study.zip'},{path:'packs/../file.study.zip'},
    {path:'packs/file.zip'},{path:'packs/%2e%2e.study.zip'},{sha256:'abc'},{bytes:LIMITS.archive+1},
    {cases:0},{id:'constructor'},{title:' '},{revision:'1.0-rc1'},{revision:'9999999999'}]) {
    assert.throws(()=>validateDefaultPackManifest({...manifest,...broken}));
  }
  const pack={id:manifest.id,title:manifest.title,revision:manifest.revision,cases:[{}]};
  assert.doesNotThrow(()=>validateDefaultPackContents(pack,manifest));
  assert.throws(()=>validateDefaultPackContents({...pack,revision:'1.9.0'},manifest));
  assert.throws(()=>validateDefaultPackContents({...pack,cases:[]},manifest));
});

test('checks use fresh subpath-aware metadata and downloads reject wrong bytes before import', async t => {
  let response;
  const fetcher=t.mock.method(globalThis,'fetch',async()=>response);
  response=Response.json(manifest);
  assert.deepEqual(await fetchDefaultPackManifest(base),manifest);
  const [manifestURL,manifestOptions]=fetcher.mock.calls[0].arguments;
  assert.equal(/** @type {URL} */ (manifestURL).href,`${base}default-pack.json`);
  assert.equal(manifestOptions.cache,'no-store');
  assert.equal(manifestOptions.credentials,'omit');
  assert.equal(manifestOptions.redirect,'error');

  await assert.rejects(() => fetchDefaultPackManifest('https://example.com/radio/'));
  await assert.rejects(() => fetchDefaultPackManifest(`${base}studio/`));
  await assert.rejects(() => downloadDefaultPack('https://example.com/radio/', manifest));
  await assert.rejects(() => downloadDefaultPack(base, {...manifest,path:'https://example.com/replacement.study.zip'}));
  assert.equal(fetcher.mock.callCount(), 1);

  response=new Response(null,{status:404});
  assert.equal(await fetchDefaultPackManifest(base),null);
  response=new Response('x'.repeat(4097));
  await assert.rejects(()=>fetchDefaultPackManifest(base));

  response=new Response(archive);
  const blob=await downloadDefaultPack(base,manifest);
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()),archive);
  const [archiveURL,archiveOptions]=fetcher.mock.calls.at(-1).arguments;
  assert.equal(/** @type {URL} */ (archiveURL).href,`${base}${manifest.path}`);
  assert.equal(archiveOptions.credentials,'omit');
  assert.equal(archiveOptions.redirect,'error');
  for(const wrong of [[1,2],[1,2,3,4],[1,2,4]]){
    response=new Response(new Uint8Array(wrong));
    await assert.rejects(()=>downloadDefaultPack(base,manifest));
  }
});
