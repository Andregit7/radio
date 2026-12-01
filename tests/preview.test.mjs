import test from 'node:test';
import http from 'node:http';
import assert from 'node:assert/strict';
import {cp,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {previewOptions} from '../tools/preview.mjs';
import {counterpartHref} from '../dist/js/settings-common.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const publicStudy='https://andregit7.github.io/radio/#library',publicStudio='https://andregit7.github.io/radio/studio/';

test('preview options reject invalid ports and unknown commands',()=>{
  assert.deepEqual(previewOptions([]),{port:4183,open:true});
  assert.deepEqual(previewOptions(['--port=4321','--no-open']),{port:4321,open:false});
  for(const args of [['--port=0'],['--port=65536'],['--port=abc'],['--port=1','--port=2'],['--deploy']])assert.throws(()=>previewOptions(args));
});
test('companion links remain local only in the Pages-shaped preview',()=>{
  assert.equal(counterpartHref(publicStudio,'http://127.0.0.1:4183/radio/#settings'),'http://127.0.0.1:4183/radio/studio/');
  assert.equal(counterpartHref(publicStudy,'http://127.0.0.1:4183/radio/studio/'),'http://127.0.0.1:4183/radio/#library');
  assert.equal(counterpartHref(publicStudio,'http://127.0.0.1:4173/'),publicStudio);
  assert.equal(counterpartHref(publicStudy,'https://andregit7.github.io/radio/studio/'),publicStudy);
  assert.equal(counterpartHref(publicStudio,'https://other.example/radio/'),publicStudio);
  assert.equal(counterpartHref('https://example.org/radio/','http://127.0.0.1:4183/radio/'),'https://example.org/radio/');
});

test('release syncs shared edits; preview serves exact verified bytes and rejects stale or corrupt builds',async t=>{
  const copy=await mkdtemp(path.join(tmpdir(),'radioeasy-preview-test-'));
  t.after(()=>rm(copy,{recursive:true,force:true}));
  for(const name of ['dist','studio','tools','package.json'])await cp(path.join(root,name),path.join(copy,name),{recursive:true,
    filter:file=>!['release.json','packs','starter.json','default-pack.json'].includes(path.basename(file))});
  const {loadPreview,previewServer}=await import(pathToFileURL(path.join(copy,'tools/preview.mjs')).href);
  await assert.rejects(loadPreview,/Missing build/);
  const source=path.join(copy,'dist/js/onboarding.js'),mirror=path.join(copy,'studio/lib/onboarding.js');
  const edited=Buffer.concat([await readFile(source),Buffer.from('\n// Preview acceptance: owner edit.\n')]);
  await writeFile(source,edited);
  const release=()=>{const r=spawnSync(process.execPath,[path.join(copy,'tools/release.mjs')],{cwd:copy,encoding:'utf8'});assert.equal(r.status,0,r.stdout+r.stderr);};
  release();
  assert.deepEqual(await readFile(mirror),edited);
  assert.deepEqual(await readFile(path.join(copy,'releases/studio-site/lib/onboarding.js')),edited);
  const {routes,builds}=await loadPreview();
  const server=previewServer(routes);
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>resolve(undefined));});
  t.after(()=>new Promise(resolve=>{server.close(()=>resolve(undefined));server.closeAllConnections();}));
  const address=server.address();assert.ok(address&&typeof address!=='string');assert.equal(address.address,'127.0.0.1');
  const base=`http://127.0.0.1:${address.port}`;
  for(const [kind,prefix] of [['study','/radio/'],['studio','/radio/studio/']]){
    const stage=path.join(copy,'releases',kind+'-site');
    const response=await fetch(base+prefix+'release.json?ts=123');assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
    const manifest=await response.json();assert.equal(manifest.buildId,builds[kind]);
    assert.deepEqual(Buffer.from(await (await fetch(base+prefix)).arrayBuffer()),await readFile(path.join(stage,'index.html')));
    for(const row of manifest.files){const res=await fetch(base+prefix+row.path);assert.equal(res.status,200,row.path);assert.deepEqual(Buffer.from(await res.arrayBuffer()),await readFile(path.join(stage,row.path)),row.path);}
    const head=await fetch(base+prefix+'sw.js',{method:'HEAD'});assert.equal(head.status,200);assert.equal((await head.arrayBuffer()).byteLength,0);assert.match(head.headers.get('content-type'),/javascript/);
  }
  for(const route of ['/','/radio','/radio/studio'])assert.equal((await fetch(base+route,{redirect:'manual'})).status,302);
  for(const route of ['/package.json','/radio/tools/release.mjs','/radio/packs/private.study.zip','/radio/default-pack.json','/radio/%2e%2e%2fpackage.json','/radio/studio/lib/','/radio/checks.html'])assert.equal((await fetch(base+route)).status,404,route);
  assert.equal((await fetch(base+'/radio/%ZZ')).status,400);
  assert.equal((await fetch(base+'/radio/',{method:'POST'})).status,405);
  const wrongHost=await new Promise((resolve,reject)=>{const req=http.get(base+'/radio/',{headers:{host:'example.test'}},res=>{res.resume();resolve(res.statusCode);});req.on('error',reject);});
  assert.equal(wrongHost,403);
  const stagedFile=path.join(copy,'releases/study-site/js/onboarding.js');
  await writeFile(stagedFile,'corrupt');await assert.rejects(loadPreview,/Damaged staged file/);
  assert.deepEqual(Buffer.from(await (await fetch(base+'/radio/js/onboarding.js')).arrayBuffer()),edited,'running preview must remain immutable');
  release();await writeFile(source,Buffer.concat([edited,Buffer.from('// new edit')]));await assert.rejects(loadPreview,/Shared file mismatch/);
  release();const other=path.join(copy,'dist/index.html');await writeFile(other,Buffer.concat([await readFile(other),Buffer.from('<!-- new edit -->')]));await assert.rejects(loadPreview,/Stale build/);
});
