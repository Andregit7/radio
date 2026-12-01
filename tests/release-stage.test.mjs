import test from 'node:test';
import assert from 'node:assert/strict';
import {cp,rename,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
test('staging rolls back a failed swap and deploy checks protect an existing Pages tree',async t=>{
  const copy=await mkdtemp(path.join(tmpdir(),'radioeasy-stage-test-'));
  t.after(()=>rm(copy,{recursive:true,force:true}));
  for(const name of ['dist','studio','tools','tests','package.json']){
    await cp(path.join(root,name),path.join(copy,name),{recursive:true,
      filter:file=>!['release.json','packs','starter.json','default-pack.json'].includes(path.basename(file))});
  }
  function run(script,args=[],options={}){
    return spawnSync(process.execPath,[...options.flags||[],path.join(copy,'tools',script),...args],{cwd:copy,encoding:'utf8'});
  }
  function passes(script,args,options){
    const result=run(script,args,options);
    assert.equal(result.status,0,result.stderr+result.stdout);
  }
  passes('check.mjs');
  assert.notEqual(run('check-release.mjs').status,0);
  passes('release.mjs');
  passes('check-release.mjs');
  const stage=path.join(copy,'releases','study-site');
  const original=await readFile(path.join(stage,'release.json'));
  const fault=path.join(copy,'inject-rename.mjs');
  await writeFile(fault,`import fs from 'node:fs/promises';import {syncBuiltinESMExports} from 'node:module';
    const rename=fs.rename;fs.rename=(src,dst)=>String(src).endsWith('.study-site.incoming')
      ? Promise.reject(new Error('injected swap failure')):rename(src,dst);syncBuiltinESMExports();`);
  const failed=run('release.mjs',[],{flags:['--import',pathToFileURL(fault).href]});
  assert.match(failed.stderr,/injected swap failure/);
  assert.deepEqual(await readFile(path.join(stage,'release.json')),original);
  await rename(stage,path.join(copy,'releases','.study-site.previous'));
  passes('release.mjs');
  const target=path.join(copy,'pages');
  const {stageInto}=await import(pathToFileURL(path.join(copy,'tools','deploy.mjs')).href);
  await mkdir(path.join(target,'packs'),{recursive:true});
  const marker=Buffer.from([0,255,11,18]);
  await writeFile(path.join(target,'packs','course.study.zip'),marker);
  await writeFile(path.join(target,'default-pack.json'),'course manifest');
  for(const onlyStudio of [true,false,true]){
    await stageInto(target,onlyStudio);
    assert.deepEqual(await readFile(path.join(target,'packs','course.study.zip')),marker);
    assert.equal(await readFile(path.join(target,'default-pack.json'),'utf8'),'course manifest');
  }
  passes('deploy.mjs',['--dry-run']);
  passes('deploy.mjs',['--studio-only','--dry-run']);
  const existing=await readFile(path.join(target,'index.html'));
  for(const [file,contents] of [['unexpected.js','extra'],['index.html','corrupt'],['release.json',JSON.stringify({...JSON.parse(original.toString('utf8')),totalBytes:0})]]){
    const name=path.join(stage,file);
    const saved=await readFile(name).catch(()=>null);
    await writeFile(name,contents);
    assert.notEqual(run('check-release.mjs').status,0,file);
    await assert.rejects(stageInto(target),/stage/i);
    assert.deepEqual(await readFile(path.join(target,'index.html')),existing);
    if(saved)await writeFile(name,saved);else await rm(name);
  }
});
