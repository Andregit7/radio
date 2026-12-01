import {readFile,writeFile,mkdir,copyFile,rm,rename,stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import './prepare-studio.mjs';
import {collectFiles,buildIdFor,appVersionFor} from './build-identity.mjs';
const root=path.resolve(fileURLToPath(new URL('../',import.meta.url))),version=await appVersionFor(root);
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

// Each site is built into a fresh sibling directory under `releases/`, verified,
// then swapped into place. A failure leaves the previous good stage untouched.
// Only the two owned site directories are ever replaced.
for(const [kind,directory] of [['study','dist'],['studio','studio']]){
  const base=path.join(root,directory);
  await writeFile(path.join(base,'.nojekyll'),'');
  const names=await collectFiles(base);
  const buildId=await buildIdFor(base);
  const worker=await readFile(path.join(base,'sw.js'),'utf8');
  await writeFile(path.join(base,'sw.js'),worker.replace(/const VERSION='[^']+'/,`const VERSION='${version}-${buildId}'`));
  const records=[];for(const name of names.filter(name=>name!=='release.json')){const bytes=await readFile(path.join(base,name));records.push({path:name,bytes:bytes.length,sha256:digest(bytes)});}
  const manifest={app:`radioeasy-${kind}`,version,buildId,files:records,totalBytes:records.reduce((n,row)=>n+row.bytes,0)};
  await writeFile(path.join(base,'release.json'),JSON.stringify(manifest,null,2)+'\n');

  const staging=path.join(root,'releases',`.${kind}-site.incoming`);
  const destination=path.join(root,'releases',`${kind}-site`);
  const previous=path.join(root,'releases',`.${kind}-site.previous`);
  await rm(staging,{recursive:true,force:true});await mkdir(staging,{recursive:true});
  for(const name of [...names.filter(name=>name!=='release.json'),'release.json']){
    const target=path.join(staging,name);await mkdir(path.dirname(target),{recursive:true});await copyFile(path.join(base,name),target);
  }
  // Verify the copy itself, not only the source it came from.
  for(const row of records){
    const bytes=await readFile(path.join(staging,row.path));
    if(bytes.length!==row.bytes || digest(bytes)!==row.sha256)throw new Error(`Staged copy differs from source: ${kind}/${row.path}`);
  }
  // Recover an interrupted previous swap before starting another.
  const exists=async file=>stat(file).then(()=>true,error=>{if(error.code==='ENOENT')return false;throw error;});
  if(await exists(previous)){
    if(await exists(destination))await rm(previous,{recursive:true,force:true});
    else await rename(previous,destination);
  }
  if(await buildIdFor(staging)!==buildId || !(await readFile(path.join(staging,'release.json'))).equals(await readFile(path.join(base,'release.json'))))
    throw new Error(`Staged manifest or shell identity differs: ${kind}`);
  const hadPrevious=await exists(destination);
  if(hadPrevious)await rename(destination,previous);
  try{await rename(staging,destination);}
  catch(error){
    if(hadPrevious)await rename(previous,destination);
    throw error;
  }
  await rm(previous,{recursive:true,force:true});
  console.log(`${kind}: ${records.length} files, ${manifest.totalBytes} bytes; build ${buildId}. Course data excluded.`);
}
