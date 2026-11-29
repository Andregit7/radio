import {readdir,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';

const RELEASE_EXCLUDED=['packs','checks'];
const RELEASE_EXCLUDED_NAMES=['starter.json','default-pack.json','checks.html'];

export async function collectFiles(base,relative=''){
  const rows=[];
  for(const entry of await readdir(path.join(base,relative),{withFileTypes:true})){
    const name=relative?relative+'/'+entry.name:entry.name;
    if(RELEASE_EXCLUDED.includes(entry.name) || RELEASE_EXCLUDED_NAMES.includes(name))continue;
    if(entry.isDirectory())rows.push(...await collectFiles(base,name));else rows.push(name);
  }
  return rows.sort();
}

// The app version is authored in exactly one place: `dist/js/core.js`.
// Every tool reads it from there, so a bump propagates to the release
// manifest, the service-worker stamp, the deploy commit and the report.
export async function appVersionFor(root){
  const source=await readFile(path.join(root,'dist','js','core.js'),'utf8');
  const match=source.match(/export const APP_VERSION = '([^']+)'/);
  if(!match)throw new Error('APP_VERSION is missing from dist/js/core.js');
  return match[1];
}

// Identity of the sources, not of the build stamp: `release` rewrites the
// service-worker VERSION, so that line is normalized out before hashing.
// `release` and `deploy` both call this, so a staged build can be compared
// against the sources it claims to represent.
export async function buildIdFor(base){
  const names=await collectFiles(base),hash=createHash('sha256');
  const worker=await readFile(path.join(base,'sw.js'),'utf8');
  hash.update('sw.js').update(worker.replace(/const VERSION='[^']+'/,'const VERSION=BUILD_ID'));
  for(const name of names.filter(row=>!['sw.js','release.json'].includes(row)))hash.update(name).update(await readFile(path.join(base,name)));
  return hash.digest('hex').slice(0,12);
}
