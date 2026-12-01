import {readFile,writeFile,readdir,mkdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {appVersionFor,buildIdFor} from './build-identity.mjs';
const root=path.resolve(fileURLToPath(new URL('../',import.meta.url))),tests=(await readdir(path.join(root,'tests'))).filter(f=>f.endsWith('.test.mjs')).map(f=>path.join(root,'tests',f));
const run=spawnSync(process.execPath,['--test','--test-reporter=tap',...tests],{cwd:root,encoding:'utf8'});
const check=spawnSync(process.execPath,[path.join(root,'tools/check.mjs')],{cwd:root,encoding:'utf8'});
const lint=spawnSync(process.execPath,[path.join(root,'node_modules/eslint/bin/eslint.js'),'.'],{cwd:root,encoding:'utf8'});
const typecheck=spawnSync(process.execPath,[path.join(root,'node_modules/typescript/bin/tsc'),'--noEmit'],{cwd:root,encoding:'utf8'});
// spawnSync uses status:null when the binary could not run at all. Treat that as
// failure instead of letting `null || 0` report a clean static gate.
const exitOf=child=>child.error || child.status===null || child.status===undefined ? 1 : child.status;
const staticExit=Math.max(exitOf(check),exitOf(lint),exitOf(typecheck));
await mkdir(path.join(root,'test-results'),{recursive:true});await writeFile(path.join(root,'test-results/node-tests.tap'),run.stdout+run.stderr);
const metric=name=>Number(run.stdout.match(new RegExp(`# ${name} (\\d+)`))?.[1] || 0);
let browserIntegration={executed:false,reason:'Run checks.html in a browser and record the observed results in docs/browser-checks.json.'};
try {
  const evidence=JSON.parse(await readFile(path.join(root,'docs/browser-checks.json'),'utf8'));
  const study=JSON.parse(await readFile(path.join(root,'dist/release.json'),'utf8'));
  const studio=JSON.parse(await readFile(path.join(root,'studio/release.json'),'utf8'));
  const [studySource,studioSource]=await Promise.all([buildIdFor(path.join(root,'dist')),buildIdFor(path.join(root,'studio'))]);
  browserIntegration=evidence.testedBuilds?.study===study.buildId && evidence.testedBuilds?.studio===studio.buildId && study.buildId===studySource && studio.buildId===studioSource
    ?evidence:{executed:false,reason:'App files changed after the recorded browser checks; repeat them for these builds.'};
} catch {}
let coursePack={cases:null,diagnoses:null,sourceDerivedMCQs:null,annotations:null};
try{
  const build=JSON.parse(await readFile(path.join(root,'starter-pack/build-report.json'),'utf8'));
  let mcqs=build.questions;
  try{
    const bank=JSON.parse(await readFile(path.join(root,'starter-pack/questions.json'),'utf8'));
    if(Array.isArray(bank.items))mcqs=bank.items.filter(row=>row?.kind==='mcq').length;
  }catch{}
  coursePack={cases:build.cases,diagnoses:build.diagnoses,sourceDerivedMCQs:mcqs,
    annotations:build.annotationCount};
}catch{}
const testCount=metric('tests');
const report={version:await appVersionFor(root),generatedAt:new Date().toISOString(),
  nodeTests:{exitCode:exitOf(run),tests:testCount,passed:metric('pass'),failed:metric('fail'),skipped:metric('skipped')},
  staticChecks:{exitCode:staticExit,result:check.stdout.trim(),lintErrors:exitOf(lint)===0?0:1,typecheckErrors:exitOf(typecheck)===0?0:1},
  browserIntegration,
  deviceInstallation:{executed:false,platforms:['Windows','Android','iOS','macOS']},
  coursePack};
await writeFile(path.join(root,'verification-results.json'),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));if(exitOf(run)!==0 || staticExit!==0 || testCount===0){console.error(run.stderr,check.stderr,lint.stdout,lint.stderr,typecheck.stdout,typecheck.stderr);process.exitCode=1;}
