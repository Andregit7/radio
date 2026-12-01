// Generated-distribution gate. Runs after `npm run release` and before deploy.
// Everything checked here is produced by `release.mjs`, so a fresh tracked
// checkout is expected to fail until the build is made.
import {readFile,readdir,stat} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {collectFiles,buildIdFor,appVersionFor} from './build-identity.mjs';

const root=path.resolve(fileURLToPath(new URL('../',import.meta.url)));
const version=await appVersionFor(root);


async function files(directory){
  const rows=[];
  for(const entry of await readdir(directory,{withFileTypes:true})){
    const p=path.join(directory,entry.name);
    if(entry.isSymbolicLink())throw new Error(`Unexpected symlink: ${p}`);
    if(entry.isDirectory())rows.push(...await files(p));else rows.push(p);
  }
  return rows;
}

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

async function readManifest(base,kind){
  const file=path.join(base,'release.json');
  const text=await readFile(file,'utf8').catch(()=>{throw new Error(`Missing build: ${path.relative(root,file)}. Run npm run release.`);});
  let manifest;
  try{manifest=JSON.parse(text);}catch{throw new Error(`Unreadable build manifest: ${path.relative(root,file)}`);}
  if(manifest.app!==`radioeasy-${kind}`)throw new Error(`Wrong application identity in ${kind}/release.json: ${manifest.app}`);
  if(manifest.version!==version)throw new Error(`Stale version in ${kind}/release.json: ${manifest.version} (sources are ${version}). Run npm run release.`);
  if(!Array.isArray(manifest.files))throw new Error(`Missing file list in ${kind}/release.json`);
  return manifest;
}

export async function checkRelease(kind){
  let checks=0;
  const directory=kind==='study'?'dist':'studio',site=kind+'-site';
  const base=path.join(root,directory),manifest=await readManifest(base,kind);
  const buildId=await buildIdFor(base);
  if(manifest.buildId!==buildId)throw new Error(`Stale build in ${kind}/release.json (${manifest.buildId}); sources produce ${buildId}. Run npm run release.`);
  const worker=await readFile(path.join(base,'sw.js'),'utf8');
  const stamp=worker.match(/const VERSION='([^']+)'/);
  if(!stamp || stamp[1]!==`${version}-${buildId}`)throw new Error(`${kind}/sw.js is not stamped for build ${buildId}. Run npm run release.`);
  checks+=3;

  // The manifest must describe exactly the shipped source tree. An extra file
  // that was never hashed is a stale artifact, not a harmless leftover.
  const expected=(await collectFiles(base)).filter(name=>name!=='release.json');
  const declared=manifest.files.map(row=>row.path);
  const missing=expected.filter(name=>!declared.includes(name));
  const extra=declared.filter(name=>!expected.includes(name));
  if(missing.length)throw new Error(`${kind}/release.json omits ${missing.join(', ')}. Run npm run release.`);
  if(extra.length)throw new Error(`${kind}/release.json lists absent files: ${extra.join(', ')}. Run npm run release.`);
  const seen=new Set();
  for(const row of manifest.files){
    if(seen.has(row.path))throw new Error(`Duplicate manifest entry in ${kind}: ${row.path}`);
    seen.add(row.path);
    const bytes=await readFile(path.join(base,row.path));
    if(bytes.length!==row.bytes)throw new Error(`Stale byte length for ${kind}/${row.path}`);
    if(digest(bytes)!==row.sha256)throw new Error(`Stale source checksum: ${kind}/${row.path}`);
    checks+=2;
  }

  const staged=path.join(root,'releases',site);
  await stat(staged).catch(()=>{throw new Error(`Missing staged build: releases/${site}. Run npm run release.`);});
  const allowed=new Set(['release.json',...declared]);
  const stagedFiles=(await files(staged)).map(file=>path.relative(staged,file).split(path.sep).join('/'));
  for(const name of stagedFiles){
    if(!allowed.has(name))throw new Error(`Unexpected staged asset in ${site}: ${name}`);
    if(name==='release.json')continue;
    const row=manifest.files.find(item=>item.path===name);
    const bytes=await readFile(path.join(staged,name));
    if(bytes.length!==row.bytes)throw new Error(`Damaged staged file in ${site}: ${name} (${bytes.length} of ${row.bytes} bytes)`);
    if(digest(bytes)!==row.sha256)throw new Error(`Damaged staged file in ${site}: ${name}`);
    checks+=2;
  }
  const missingStaged=declared.filter(name=>!stagedFiles.includes(name));
  if(missingStaged.length)throw new Error(`Staged ${site} is missing ${missingStaged.join(', ')}. Run npm run release.`);
  if(!(await readFile(path.join(staged,'release.json'))).equals(await readFile(path.join(base,'release.json'))))
    throw new Error(`Staged manifest differs from the source manifest: ${site}`);
  return checks+3;
}

if(import.meta.url===pathToFileURL(process.argv[1]).href){
  const checks=await checkRelease('study')+await checkRelease('studio');
console.log(`${checks} release manifest, checksum and staged-byte checks passed.`);
}
