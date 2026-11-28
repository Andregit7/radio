import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {collectFiles,buildIdFor} from './build-identity.mjs';
const root=path.resolve(fileURLToPath(new URL('../',import.meta.url))),version=JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version;
for(const [kind,directory] of [['study','dist'],['studio','studio']]){
  const base=path.join(root,directory);
  await writeFile(path.join(base,'.nojekyll'),'');
  const names=await collectFiles(base);
  const buildId=await buildIdFor(base);
  const worker=await readFile(path.join(base,'sw.js'),'utf8');
  await writeFile(path.join(base,'sw.js'),worker.replace(/const VERSION='[^']+'/,`const VERSION='${version}-${buildId}'`));
  const records=[];for(const name of names.filter(name=>name!=='release.json')){const bytes=await readFile(path.join(base,name));records.push({path:name,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});}
  const manifest={app:`radioeasy-${kind}`,version,buildId,files:records,totalBytes:records.reduce((n,row)=>n+row.bytes,0)};
  await writeFile(path.join(base,'release.json'),JSON.stringify(manifest,null,2)+'\n');
  const destination=path.join(root,'releases',`${kind}-site`);await mkdir(destination,{recursive:true});
  for(const name of [...names.filter(name=>name!=='release.json'),'release.json']){const target=path.join(destination,name);await mkdir(path.dirname(target),{recursive:true});await copyFile(path.join(base,name),target);}
  console.log(`${kind}: ${records.length} files, ${manifest.totalBytes} bytes; build ${buildId}. Course data excluded.`);
}
