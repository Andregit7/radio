import {execFileSync} from 'node:child_process';
import {cp,rm,readFile,mkdtemp,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {checkRelease} from './check-release.mjs';

const root=path.resolve(fileURLToPath(new URL('../',import.meta.url)));
const repo=path.resolve(process.env.RADIOEASY_PAGES_REPO || path.join(root,'..','..','..','radio-pages'));
const dryRun=process.argv.includes('--dry-run');
const studioOnly=process.argv.includes('--studio-only');
const STUDY_PUBLISHED=['.nojekyll','checks','checks.html','icons','index.html','js','manifest.webmanifest','release.json','styles.css','sw.js'];
const SOURCE_ONLY=['dist','docs','tests','tools','node_modules','starter-pack','releases','test-results'];
// Developer-only harnesses: removed from a full deploy, never copied back in.
const DEVELOPER_ONLY=['checks','checks.html'];
const git=(cwd,args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']});
const run=(cwd,args)=>execFileSync('git',args,{cwd,stdio:'inherit'});
const npm=process.platform==='win32'?'npm.cmd':'npm';
// Windows cannot exec a .cmd directly (EINVAL), and Node refuses to pass an
// argument array through a shell (DEP0190). The command strings here are fixed,
// so nothing user-supplied ever reaches the shell.
const npmRun=args=>execFileSync([npm,...args].join(' '),{cwd:root,stdio:'inherit',shell:true});

// A published release must come from a tree that passes the same gates the
// project documents. checkRelease only proves the staged bytes match the tree;
// it cannot see a stale Studio mirror or a failing test.
function sourceGates(){
  npmRun(['run','check']);
  npmRun(['test']);
  if(git(root,['status','--porcelain']).trim())
    console.warn('Atenție: arborele app are modificări necomise; se publică exact starea de pe disc.');
}

// Validates the bytes that will actually be published, not the manifest's claim
// about them: a stale extra file or a damaged image must stop the deploy.
async function validateCopy(site,source){
  const bytes=await readFile(path.join(source,'release.json'));
  if(!bytes.equals(await readFile(path.join(site,'release.json'))))throw new Error('Copied manifest differs.');
  const manifest=JSON.parse(bytes.toString('utf8'));
  for(const row of manifest.files){
    const bytes=await readFile(path.join(site,row.path)).catch(()=>{throw new Error(`Staged file is missing: ${row.path}`);});
    const actual=createHash('sha256').update(bytes).digest('hex');
    if(bytes.length!==row.bytes || actual!==row.sha256)throw new Error(`Staged file does not match its manifest: ${row.path}`);
  }
  return manifest;
}

export async function stageInto(target,onlyStudio=studioOnly){
  if(!onlyStudio)await checkRelease('study');
  await checkRelease('studio');
  let study=null;
  if(!onlyStudio){
    for(const name of [...STUDY_PUBLISHED,...SOURCE_ONLY])await rm(path.join(target,name),{recursive:true,force:true});
    await cp(path.join(root,'releases','study-site'),target,{recursive:true,force:true});
    // The browser harness stays local; a full deploy removes any earlier copy.
    for(const name of DEVELOPER_ONLY)await rm(path.join(target,name),{recursive:true,force:true});
    study=await validateCopy(target,path.join(root,'releases','study-site'));
  }
  const studioTarget=path.join(target,'studio');
  await rm(studioTarget,{recursive:true,force:true});
  await cp(path.join(root,'releases','studio-site'),studioTarget,{recursive:true,force:true});
  const studio=await validateCopy(studioTarget,path.join(root,'releases','studio-site'));
  return {study,studio};
}

async function main(){
  // A dry run only stages and validates bytes; publishing additionally requires
  // the source gates. This keeps dry runs usable from a package without node_modules.
  if(!dryRun)sourceGates();
  if(dryRun){
    const scratch=await mkdtemp(path.join(os.tmpdir(),'radioeasy-deploy-'));
    try{
      const {study,studio}=await stageInto(scratch);
      if(study)console.log(`Study:  ${study.app} ${study.version} ${study.buildId}`);
      console.log(`Studio: ${studio.app} ${studio.version} ${studio.buildId}`);
      console.log(`Fișiere: ${(await readdir(scratch,{recursive:true})).length}`);
      console.log('Dry run: buildul este complet; depozitul nu a fost modificat.');
    }finally{await rm(scratch,{recursive:true,force:true});}
    return;
  }

  await readFile(path.join(repo,'.git','HEAD')).catch(()=>{
    throw new Error(`Nu găsesc depozitul Pages la ${repo}. Clonează-l o dată:\n  git clone https://github.com/Andregit7/radio.git "${repo}"`);
  });
  if(git(repo,['status','--porcelain']).trim())throw new Error(`Depozitul ${repo} are modificări necommise. Rezolvă-le înainte de deploy.`);
  if(git(repo,['branch','--show-current']).trim()!=='gh-pages')run(repo,['checkout','gh-pages']);
  run(repo,['pull','--ff-only','origin','gh-pages']);

  const {study,studio}=await stageInto(repo);
  if(study)console.log(`Study:  ${study.app} ${study.version} ${study.buildId}`);
  console.log(`Studio: ${studio.app} ${studio.version} ${studio.buildId}`);
  console.log(`Repo:   ${repo}`);

  if(!git(repo,['status','--porcelain',...(studioOnly?['--','studio']:[])]).trim()){console.log('Nicio modificare de publicat.');return;}
  run(repo,['add','-A',...(studioOnly?['--','studio']:[])]);
  run(repo,['commit','-m',studioOnly?`Deploy RadioEasy Studio v${studio.version}`:`Deploy RadioEasy v${study.version}`]);
  run(repo,['push','origin','gh-pages']);
  console.log('\nPublicat. GitHub Pages se actualizează în câteva secunde:');
  console.log(studioOnly?'https://andregit7.github.io/radio/studio/':'https://andregit7.github.io/radio/#library');
  console.log('Deschide într-o fereastră privată pentru a evita cache-ul vechi.');
}

if(import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{console.error(`\nDeploy oprit: ${error.message}`);process.exitCode=1;});
