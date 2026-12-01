import {operationChecks} from './regress-operations.mjs';
import {studioStorageChecks} from './regress-studio-storage.mjs';
// Browser regression driver for the five repair handover cases (R1-R5).
//
// It drives the real applications over the Chrome DevTools Protocol with an
// isolated profile, real IndexedDB and synthetic packs with known image bytes.
// Faults are injected at the storage boundary, and every persistence claim is
// checked by reopening the database, never by a success toast.
//
// Usage: node tools/regress.mjs [--study=http://127.0.0.1:4173/] [--studio=http://127.0.0.1:4174/]
import {Browser} from './chrome-browser.mjs';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const arg = name => args.find(row => row.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const STUDY = arg('study') || 'http://127.0.0.1:4173/';
const STUDIO = arg('studio') || 'http://127.0.0.1:4174/';
const HEADLESS = !args.includes('--headed');
const evidencePath = join(root, 'test-results', 'regress-results.json');

// 8x8 PNG, identical bytes in every fixture, so an asset comparison is exact.
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFUlEQVR42mP8z8BQz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const results = [];
function record(id, name, passed, detail) {
  results.push({ id, name, passed, detail });
  console.log(`${passed ? 'PASS' : 'FAIL'} ${id} · ${name}${passed ? '' : `\n     ${detail}`}`);
}

const packFor = (id, revision = '1.0.0', title = 'Pachet') => ({
  format: 'radiology-study-pack', version: 1, id, revision, title,
  curriculum: { id: `${id}-cur`, title: 'Radiologie', chapters: [{ id: 'respiratory', label: 'Respirator' }, { id: 'renal', label: 'Renal' }] },
  diagnoses: [{ id: 'd1', label: 'Cancer bronhopulmonar', chapterIds: ['respiratory'], keywords: [] }],
  cases: [{
    id: 'c1', title: 'Cazul 01', chapterId: 'respiratory', diagnosisIds: ['d1'],
    images: [{ id: 'primary', path: 'images/test.png', width: 8, height: 8 }],
    sections: [{ id: 'findings', label: 'Semiologie', items: [{ id: 'f1', text: 'Opacitate lobară' }] }],
    annotations: [], referenceText: '', source: { document: '', page: null }, completeness: 'partial',
  }],
});

// A second, independent page target on the same profile: two tabs on the same
// origin and database, which is what a session conflict actually involves.
async function openSecondTab(port, url) {
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?${encodeURIComponent(url)}`, { method: 'PUT' })).json();
  const tab = new Browser(port, null);
  tab.targetId = target.id;
  tab.ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { tab.ws.onopen = resolve; tab.ws.onerror = reject; });
  tab.pending = new Map(); tab.id = 0; tab.logs = [];
  tab.ws.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.id && tab.pending.has(message.id)) {
      const { resolve, reject } = tab.pending.get(message.id);
      tab.pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
    }
  };
  await tab.send('Page.enable');
  await tab.send('Runtime.enable');
  await sleep(1600);
  return tab;
}

// --- R5: a deleted session must reject an outstanding write -------------------
// Every case starts from the same seeded baseline and is measured independently,
// so one unsupported operation on an older contract cannot mask the others.
async function sessionChecks(browser) {
  await browser.goto(STUDY, 1600);
  // The baseline is written with `setMeta` so it works on both contracts: the
  // reviewed `writeSession` cannot delete an absent session at all.
  const seed = async () => browser.evaluate(`(async () => {
    const { openDatabase, installPacks, setMeta, readSession, listPacks } = await import('./js/storage.js');
    const { validateFiles } = await import('./js/schema.js');
    const png = Uint8Array.from(atob('${PNG_BASE64}'), c => c.charCodeAt(0));
    const encode = value => new TextEncoder().encode(JSON.stringify(value));
    await openDatabase();
    if (!(await listPacks()).some(row => row.id === 'conflict')) {
      await installPacks([await validateFiles(new Map([['pack.json', encode(${JSON.stringify(packFor('conflict', '1.0.0', 'Pachet conflict'))})], ['images/test.png', png]]))], null, null, { select: 'conflict' });
    }
    await setMeta('progress', {});
    await setMeta('bookmarks', []);
    await setMeta('visited', []);
    await setMeta('session', null);
    return await readSession();
  })()`);

  const check = async (name, run) => {
    try { await run(); }
    catch (error) { record('R5', name, false, `driver error: ${error.message}`); }
  };

  // Case 1: the reported failure. B clears S; A submits with the revision it read.
  const tabB = await openSecondTab(browser.port, STUDY);
  try {
    await check('a stale answer is rejected after another tab clears the session', async () => {
      const seeded = await seed();
      const started = await browser.evaluate(`(async () => {
        const { writeSession: guardedWriter, readSession, listPacks } = await import('./js/storage.js');
        const writeSession = async (session, options) => {
          if (!session) return guardedWriter(null, options);
          const material = (await listPacks()).find(row => row.id === session.packId);
          return guardedWriter({...session, revision: material?.pack.revision}, {...options, expectedPackToken: material?.token});
        };
        const before = await readSession();
        const revision = await writeSession({ version: 2, packId: 'conflict', revision: '1.0.0', mode: 'review',
          startedAt: Date.now(), index: 0, finished: false, answers: [], questions: [] }, { expectedRevision: before.revision });
        return { before: before.revision, revision };
      })()`);
      const observedB = await tabB.evaluate(`(async () => {
        const { readSession } = await import('./js/storage.js');
        return await readSession();
      })()`);
      const clearedB = await tabB.evaluate(`(async () => {
        const { writeSession: guardedWriter, listPacks } = await import('./js/storage.js');
        const writeSession = async (session, options) => {
          if (!session) return guardedWriter(null, options);
          const material = (await listPacks()).find(row => row.id === session.packId);
          return guardedWriter({...session, revision: material?.pack.revision}, {...options, expectedPackToken: material?.token});
        };
        return { revision: await writeSession(null, { expectedRevision: ${started.revision} }) };
      })()`);
      const staleWrite = await browser.evaluate(`(async () => {
        const { writeSession: guardedWriter, readSession, listPacks } = await import('./js/storage.js');
        const writeSession = async (session, options) => {
          if (!session) return guardedWriter(null, options);
          const material = (await listPacks()).find(row => row.id === session.packId);
          return guardedWriter({...session, revision: material?.pack.revision}, {...options, expectedPackToken: material?.token});
        };
        let rejected = false, message = '';
        try {
          await writeSession({ version: 2, packId: 'conflict', revision: '1.0.0', mode: 'review',
            startedAt: Date.now(), index: 0, finished: false, answers: [{ text: 'răspuns vechi' }], questions: [] },
            { expectedRevision: ${started.revision},
              progress: committed => ({ ...committed, 'conflict|q1|catalogue': { attempts: 1, correct: 1, streak: 1, lapses: 0, intervalDays: 1, dueAt: 0, lastAt: 1, lastCorrect: true, signature: 's' } }) });
        } catch (error) { rejected = true; message = error.message; }
        const after = await readSession();
        return { rejected, message, session: after.session, revision: after.revision };
      })()`);
      const progressA = await browser.evaluate(`(async () => {
        const { getMeta } = await import('./js/storage.js');
        return await getMeta('progress', {});
      })()`);
      record('R5', 'a stale answer is rejected after another tab clears the session',
        staleWrite.rejected && staleWrite.session === null && staleWrite.revision === clearedB.revision &&
        Object.keys(progressA).length === 0 && /Sesiunea a fost modificată/.test(staleWrite.message),
        JSON.stringify({ seeded, observedB, started, clearedB, staleWrite, progressKeys: Object.keys(progressA) }));
    });

    await check('a stale write cannot replace a newer session from another tab', async () => {
      const seeded = await seed();
      const started = await browser.evaluate(`(async () => {
        const { writeSession: guardedWriter, readSession, listPacks } = await import('./js/storage.js');
        const writeSession = async (session, options) => {
          if (!session) return guardedWriter(null, options);
          const material = (await listPacks()).find(row => row.id === session.packId);
          return guardedWriter({...session, revision: material?.pack.revision}, {...options, expectedPackToken: material?.token});
        };
        const before = await readSession();
        return { before: before.revision, revision: await writeSession({ packId: 'conflict', mode: 'review', finished: false }, { expectedRevision: before.revision }) };
      })()`);
      const newT = await tabB.evaluate(`(async () => {
        const { writeSession: guardedWriter, listPacks } = await import('./js/storage.js');
        const writeSession = async (session, options) => {
          if (!session) return guardedWriter(null, options);
          const material = (await listPacks()).find(row => row.id === session.packId);
          return guardedWriter({...session, revision: material?.pack.revision}, {...options, expectedPackToken: material?.token});
        };
        return { revision: await writeSession({ version: 2, packId: 'conflict', revision: '1.0.0', mode: 'exam',
          startedAt: Date.now(), index: 0, finished: false, answers: [], questions: [] }, { expectedRevision: ${started.revision} }) };
      })()`);
      const staleAgainstT = await browser.evaluate(`(async () => {
        const { writeSession: guardedWriter, readSession, listPacks } = await import('./js/storage.js');
        const writeSession = async (session, options) => {
          if (!session) return guardedWriter(null, options);
          const material = (await listPacks()).find(row => row.id === session.packId);
          return guardedWriter({...session, revision: material?.pack.revision}, {...options, expectedPackToken: material?.token});
        };
        let rejected = false;
        try { await writeSession({ packId: 'conflict', finished: true }, { expectedRevision: ${started.revision} }); }
        catch { rejected = true; }
        return { rejected, after: await readSession() };
      })()`);
      record('R5', 'a stale write cannot replace a newer session from another tab',
        staleAgainstT.rejected && staleAgainstT.after.revision === newT.revision &&
        staleAgainstT.after.session?.mode === 'exam',
        JSON.stringify({ seeded, started, newT, staleAgainstT }));
    });

    await check('a pack replacement invalidates an outstanding session write', async () => {
      const seeded = await seed();
      const replacement = await browser.evaluate(`(async () => {
        const { writeSession: guardedWriter, installPacks, readSession, listPacks } = await import('./js/storage.js');
        const writeSession = async (session, options) => {
          if (!session) return guardedWriter(null, options);
          const material = (await listPacks()).find(row => row.id === session.packId);
          return guardedWriter({...session, revision: material?.pack.revision}, {...options, expectedPackToken: material?.token});
        };
        const { validateFiles } = await import('./js/schema.js');
        const png = Uint8Array.from(atob('${PNG_BASE64}'), c => c.charCodeAt(0));
        const encode = value => new TextEncoder().encode(JSON.stringify(value));
        const before = await readSession();
        const started = await writeSession({ patchId: 'conflict', packId: 'conflict', mode: 'review', finished: false }, { expectedRevision: before.revision });
        const finished = await writeSession({ ...(await readSession()).session, finished: true, finishedAt: Date.now() },
          { expectedRevision: (await readSession()).revision });
        const existing = (await listPacks()).find(row => row.id === 'conflict');
        const next = ${JSON.stringify(packFor('conflict', '2.0.0', 'Pachet conflict'))};
        await installPacks([await validateFiles(new Map([['pack.json', encode(next)], ['images/test.png', png]]))],
          null, null, { expectedToken: existing.token, select: null });
        const after = await readSession();
        return { started, finished, after };
      })()`);
      const staleAfterReplace = await browser.evaluate(`(async () => {
        const { writeSession: guardedWriter, readSession, listPacks } = await import('./js/storage.js');
        const writeSession = async (session, options) => {
          if (!session) return guardedWriter(null, options);
          const material = (await listPacks()).find(row => row.id === session.packId);
          return guardedWriter({...session, revision: material?.pack.revision}, {...options, expectedPackToken: material?.token});
        };
        let rejected = false;
        try { await writeSession({ packId: 'conflict', finished: false }, { expectedRevision: ${replacement.started} }); }
        catch { rejected = true; }
        return { rejected, after: await readSession() };
      })()`);
      record('R5', 'a pack replacement invalidates an outstanding session write',
        staleAfterReplace.rejected && staleAfterReplace.after.session === null &&
        staleAfterReplace.after.revision > replacement.started,
        JSON.stringify({ seeded, replacement, staleAfterReplace }));
    });

    await check('two simultaneous first sessions cannot both win', async () => {
      await seed();
      const race = await browser.evaluate(`(async () => {
        const { writeSession: guardedWriter, readSession, listPacks } = await import('./js/storage.js');
        const writeSession = async (session, options) => {
          if (!session) return guardedWriter(null, options);
          const material = (await listPacks()).find(row => row.id === session.packId);
          return guardedWriter({...session, revision: material?.pack.revision}, {...options, expectedPackToken: material?.token});
        };
        const base = (await readSession()).revision;
        const settle = promise => promise.then(() => 'ok', () => 'rejected');
        const outcome = await Promise.all([
          settle(writeSession({ packId: 'conflict', mode: 'a', finished: false }, { expectedRevision: base })),
          settle(writeSession({ packId: 'conflict', mode: 'b', finished: false }, { expectedRevision: base })),
        ]);
        return { base, outcome, after: await readSession() };
      })()`);
      record('R5', 'two simultaneous first sessions cannot both win',
        race.outcome.filter(row => row === 'ok').length === 1 && race.after.revision === race.base + 1,
        JSON.stringify(race));
    });

    await check('a grade composes against the committed record, not a stale copy', async () => {
      await seed();
      const grade = await browser.evaluate(`(async () => {
        const { writeSession: guardedWriter, readSession, setMeta, getMeta, listPacks } = await import('./js/storage.js');
        const writeSession = async (session, options) => {
          if (!session) return guardedWriter(null, options);
          const material = (await listPacks()).find(row => row.id === session.packId);
          return guardedWriter({...session, revision: material?.pack.revision}, {...options, expectedPackToken: material?.token});
        };
        const key = 'conflict|q1|catalogue';
        await setMeta('progress', { [key]: { attempts: 1, correct: 1, streak: 1, lapses: 0, intervalDays: 1, dueAt: 0, lastAt: 10, lastCorrect: true, signature: 's' } });
        const base = (await readSession()).revision;
        await writeSession({ packId: 'conflict', finished: false }, { expectedRevision: base,
          progress: committed => ({ ...committed, [key]: { ...committed[key], attempts: 5, lastAt: 90 } }) });
        const first = (await getMeta('progress', {}))[key];
        const revision = (await readSession()).revision;
        // The stale copy this tab loaded says attempts: 1.
        const stale = { attempts: 1, signature: 's' };
        await writeSession({ packId: 'conflict', finished: false }, { expectedRevision: revision,
          progress: committed => ({ ...committed, [key]: { ...committed[key], attempts: committed[key].attempts + 1 } }) });
        const second = (await getMeta('progress', {}))[key];
        return { first, second, stale };
      })()`);
      record('R5', 'a grade composes against the committed record, not a stale copy',
        grade.second.attempts === 6 && grade.second.lastAt === 90 && grade.stale.attempts === 1,
        JSON.stringify(grade));
    });

    await check('a progress reset invalidates an outstanding session write', async () => {
      await seed();
      const reset = await browser.evaluate(`(async () => {
        const { clearLearning, readSession, writeSession: guardedWriter, listPacks } = await import('./js/storage.js');
        const writeSession = async (session, options) => {
          if (!session) return guardedWriter(null, options);
          const material = (await listPacks()).find(row => row.id === session.packId);
          return guardedWriter({...session, revision: material?.pack.revision}, {...options, expectedPackToken: material?.token});
        };
        const before = await readSession();
        const started = await writeSession({ packId: 'conflict', finished: false }, { expectedRevision: before.revision });
        const afterReset = await clearLearning();
        let rejected = false;
        try { await writeSession({ packId: 'conflict', finished: false }, { expectedRevision: started }); }
        catch { rejected = true; }
        return { started, afterReset, rejected, after: await readSession() };
      })()`);
      record('R5', 'a progress reset invalidates an outstanding session write',
        reset.rejected && reset.afterReset > reset.started && reset.after.session === null,
        JSON.stringify(reset));
    });

    await check('the direct writer rejects an old stamp after deletion', async () => {
      await seed();
      const direct = await browser.evaluate(`(async () => {
        const { writeSession: guardedWriter, readSession, setMeta, clearLearning, listPacks } = await import('./js/storage.js');
        const writeSession = async (session, options) => {
          if (!session) return guardedWriter(null, options);
          const material = (await listPacks()).find(row => row.id === session.packId);
          return guardedWriter({...session, revision: material?.pack.revision}, {...options, expectedPackToken: material?.token});
        };
        // Session S exists with a stamp. Both pages hold that stamp.
        const revision = await writeSession({ packId: 'conflict', mode: 'review', finished: false }, { expectedRevision: (await readSession()).revision });
        const held = revision;
        // The user deletes the session through the reset path.
        await clearLearning();
        // An old tab submits with the stamp issued before the deletion.
        let rejected = false, message = '';
        try {
          await writeSession({ packId: 'conflict', mode: 'review', finished: false, answers: [{ text: 'vechi' }] }, { expectedStamp: held });
        } catch (error) { rejected = true; message = error.message; }
        const after = await readSession();
        return { held, rejected, message, session: after.session, revision: after.revision };
      })()`);
      record('R5', 'the direct writer rejects an old stamp after deletion',
        direct.rejected && direct.session === null && /Sesiunea a fost modificată/.test(direct.message),
        JSON.stringify(direct));
    });

    await check('a migrated note-only session accepts its next answer on the first attempt', async () => {
      await seed();
      const before=await browser.evaluate(`(async()=>{
        const {installPacks,setMeta,readSession}=await import('./js/storage.js');
        const {validateFiles}=await import('./js/schema.js');
        const pack=${JSON.stringify(packFor('notes'))};
        pack.cases[0].diagnosisIds=[];
        pack.cases[0].sections.push({id:'diagnosis',label:'Diagnostic',items:[{id:'dx',text:'Referință din notițe'}]});
        const png=Uint8Array.from(atob('${PNG_BASE64}'),c=>c.charCodeAt(0));
        const prepared=await validateFiles(new Map([['pack.json',new TextEncoder().encode(JSON.stringify(pack))],['images/test.png',png]]));
        await installPacks([prepared],null,null,{select:'notes'});
        await setMeta('session',{version:2,packId:'notes',revision:pack.revision,mode:'review',startedAt:1,index:0,finished:false,answers:[],
          questions:[{id:'diagnosis:c1',caseId:'c1',kind:'catalogue',prompt:'Diagnostic?',sectionId:'diagnosis',chapterId:'respiratory',correctOptionIds:[]}]});
        return (await readSession()).revision;
      })()`);
      await browser.goto(STUDY+'?course-preview=1&r5=migrate#practice');
      const migrated=await browser.evaluate(`(async()=>{
        const {readSession}=await import('./js/storage.js');
        const prior=await readSession();
        const field=document.querySelector('.interpretation-input');
        field.value='Răspuns după migrare';field.dispatchEvent(new Event('input',{bubbles:true}));
        [...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Vezi diagnosticul').click();
        return prior;
      })()`);
      await sleep(500);
      await browser.send('Page.reload');await sleep(1000);
      const final=await browser.evaluate(`(async()=>(await import('./js/storage.js')).readSession())()`);
      record('R5','boot migrates a note-only question and the first UI answer survives reload',
        migrated.revision===before+1 && migrated.session.questions[0].referenceNotes?.[0]==='Referință din notițe' &&
        final.revision===before+2 && final.session.answers[0]?.text==='Răspuns după migrare',
        JSON.stringify({before,migrated,final}));
    });
  } finally {
    try { tabB.ws?.close(); await browser.send('Target.closeTarget', { targetId: tabB.targetId }); } catch {}
  }
}
async function main() {
  mkdirSync(join(root, 'test-results'), { recursive: true });
  const browser = new Browser(0, mkdtempSync(join(tmpdir(), 'radioeasy-regress-')),HEADLESS);
  try {
    await browser.start(); await browser.markOnboardingSeen();
    if (!args.includes('--r5-only')) {
      await studyChecks(browser);
      const second=await openSecondTab(browser.port,STUDY);
      try{
        const ops=await operationChecks(browser,second,{study:STUDY,pack:packFor('personal','2.0.0'),png:PNG_BASE64});
        record('Study operations','replacement, cancellation, two-tab conflict and export/restore exclusion',true,JSON.stringify(ops));
      }catch(error){record('Study operations','operation ownership',false,error.message);}
      finally{
        second.ws.close();
        await browser.send('Target.closeTarget',{targetId:second.targetId}).catch(()=>{});
        await browser.send('Page.bringToFront').catch(()=>{});
      }
      await studioChecks(browser);
      try{
        const storage=await studioStorageChecks(browser,{study:STUDY,studio:STUDIO,healthy:packFor('image-draft','1.0.0','Schiță imagini'),png:PNG_BASE64});
        record('Studio storage','legacy recovery, migration rollback, title writes, Undo and ZIP bytes',true,JSON.stringify(storage));
      }catch(error){record('Studio storage','migration and editor readback',false,error.message);}
    }
    try { await sessionChecks(browser); }
    catch (error) { record('R5', 'the driver completed this group', false, error.message); }
  } catch(error){record('driver','browser run completed',false,error.message);process.exitCode=1;} finally {
    const summary = { generatedAt: new Date().toISOString(), study: STUDY, studio: STUDIO, headless: HEADLESS,
      passed: results.filter(row => row.passed).length, failed: results.filter(row => !row.passed).length, results };
    writeFileSync(evidencePath, JSON.stringify(summary, null, 2) + '\n');
    console.log(`\n${summary.passed} passed, ${summary.failed} failed. Evidence: ${evidencePath}`);
    await browser.close();
    if (summary.failed) process.exitCode = 1;
  }
}

// --- R1: personal restore with no installed material ------------------------
async function fullBackupDownload(browser){
  await browser.goto(STUDY+'#settings');
  return browser.evaluate(`(async()=>{
    const action=[...document.querySelectorAll('button')].find(node=>node.textContent.includes('Salvează tot, cu imagini'));
    if(!action)throw new Error('Full backup action is missing');
    const createObjectURL=URL.createObjectURL,click=HTMLAnchorElement.prototype.click,blobs=new Map();
    let timer;
    try{
      const download=new Promise((resolve,reject)=>{
        timer=setTimeout(()=>reject(Error('No backup download')),15000);
        URL.createObjectURL=function(blob){const url=createObjectURL.call(URL,blob);blobs.set(url,blob);return url;};
        HTMLAnchorElement.prototype.click=function(){
          if(!this.download)return click.call(this);
          const blob=blobs.get(this.href);
          if(blob)resolve(blob);else reject(Error('Missing backup blob'));
        };
      });
      action.click();
      const blob=await download,bytes=new Uint8Array(await blob.arrayBuffer());
      let binary='';for(const byte of bytes)binary+=String.fromCharCode(byte);
      return btoa(binary);
    }finally{clearTimeout(timer);URL.createObjectURL=createObjectURL;HTMLAnchorElement.prototype.click=click;}
  })()`);
}

async function studyChecks(browser) {
  await browser.goto(STUDY, 1600);

  // Build a real full-backup ZIP through the production validators and the
  // production archive writer.
  const zip = await browser.evaluate(`(async () => {
    const { validateFiles } = await import('./js/schema.js');
    const { archiveJob } = await import('./js/archive.js');
    const png = Uint8Array.from(atob('${PNG_BASE64}'), c => c.charCodeAt(0));
    const encode = value => new TextEncoder().encode(JSON.stringify(value));
    const personal = ${JSON.stringify(packFor('personal', '1.0.0', 'Pachet personal'))};
    const backup = {
      format: 'radiology-learning-backup', version: 1, createdAt: Date.now(),
      packs: [{ id: 'personal', revision: '1.0.0' }],
      progress: { 'personal|q|catalogue': { attempts: 2, correct: 2, streak: 2, lapses: 0, intervalDays: 3, dueAt: 0, lastAt: 500, lastCorrect: true, signature: 'sig' } },
      selfAssessments: {},
      bookmarks: ['personal|new', 'removed|remember-me'],
      visited: ['personal|new'],
      packFolders: [{ folder: 'packs/000/', id: 'personal', packId: 'personal', revision: '1.0.0' }],
    };
    const files = [
      { name: 'backup.json', data: JSON.stringify(backup) },
      { name: 'packs/000/pack.json', data: JSON.stringify(personal) },
      { name: 'packs/000/images/test.png', data: new Blob([png]) },
    ];
    const { blob } = await archiveJob('write', { files });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  })()`);

  // Local DB: zero packs, one bookmark for the same personal identity.
  await browser.evaluate(`(async () => {
    const { openDatabase, setMeta } = await import('./js/storage.js');
    await openDatabase();
    await setMeta('bookmarks', ['personal|old']);
    const packs = await new Promise((resolve, reject) => {
      const request = indexedDB.open('radioeasy-study-v1');
      request.onsuccess = () => {
        const db = request.result;
        const store = db.transaction('packs').objectStore('packs');
        const all = store.getAll();
        all.onsuccess = () => { const rows = all.result; db.close(); resolve(rows.length); };
        all.onerror = () => reject(all.error);
      };
      request.onerror = () => reject(request.error);
    });
    return packs;
  })()`);

  // Restore through the real file input.
  await browser.evaluate(`(async () => {
    const binary = atob('${zip}');
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const file = new File([bytes], 'radioeasy-backup-complet.zip', { type: 'application/zip' });
    const input = document.getElementById('backup-input');
    const transfer = new DataTransfer();
    transfer.items.add(file);
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 3500));
    return document.getElementById('notice').textContent;
  })()`);

  // Reopen the database and read the committed state.
  const committed = await browser.evaluate(`(async () => {
    const read = (store, key) => new Promise((resolve, reject) => {
      const request = indexedDB.open('radioeasy-study-v1');
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction(store);
        const get = key === undefined ? tx.objectStore(store).getAll() : tx.objectStore(store).get(key);
        get.onsuccess = () => { const value = get.result; db.close(); resolve(value); };
        get.onerror = () => reject(get.error);
      };
      request.onerror = () => reject(request.error);
    });
    const packs = await read('packs');
    const bookmarks = await read('meta', 'bookmarks');
    const visited = await read('meta', 'visited');
    const progress = await read('meta', 'progress');
    const meta = await import('./js/storage.js');
    const record = packs[0];
    const asset = record ? await meta.assetBlob(record, 'images/test.png') : null;
    const bytes = asset ? new Uint8Array(await asset.arrayBuffer()) : null;
    const expected = Uint8Array.from(atob('${PNG_BASE64}'), c => c.charCodeAt(0));
    return {
      installed: packs.map(row => row.id).sort(),
      bookmarks: [...(bookmarks || [])].sort(),
      visited: [...(visited || [])].sort(),
      progressKeys: Object.keys(progress || {}).sort(),
      assetBytesMatch: Boolean(bytes && bytes.length === expected.length && bytes.every((value, index) => value === expected[index])),
    };
  })()`);

  record('R1', 'personal restore installs material and keeps every incoming key',
    JSON.stringify(committed.installed) === JSON.stringify(['personal']) &&
    JSON.stringify(committed.bookmarks) === JSON.stringify(['personal|new', 'personal|old', 'removed|remember-me']) &&
    committed.assetBytesMatch && committed.progressKeys.includes('personal|q|catalogue') &&
    committed.visited.includes('personal|new'),
    JSON.stringify(committed));

  // Re-export and restore into a fresh profile: the same material and keys.
  const reexport=await fullBackupDownload(browser);

  // A fresh profile is a fresh browser; the same page is easier to clear.
  await browser.evaluate(`(async () => {
    await new Promise(resolve => { const request = indexedDB.deleteDatabase('radioeasy-study-v1'); request.onsuccess = resolve; request.onerror = resolve; request.onblocked = resolve; });
  })()`);
  await browser.goto(STUDY, 1500);
  await browser.evaluate(`(async () => {
    const binary = atob('${reexport}');
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const input = document.getElementById('backup-input');
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], 'reexport.zip', { type: 'application/zip' }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 3500));
  })()`);
  const roundTrip = await browser.evaluate(`(async () => {
    const read = (store, key) => new Promise((resolve, reject) => {
      const request = indexedDB.open('radioeasy-study-v1');
      request.onsuccess = () => {
        const db = request.result;
        const get = key === undefined ? db.transaction(store).objectStore(store).getAll() : db.transaction(store).objectStore(store).get(key);
        get.onsuccess = () => { const value = get.result; db.close(); resolve(value); };
        get.onerror = () => reject(get.error);
      };
      request.onerror = () => reject(request.error);
    });
    const packs = await read('packs');
    return { installed: packs.map(row => row.id).sort(), bookmarks: [...(await read('meta', 'bookmarks') || [])].sort() };
  })()`);
  record('R1', 'a re-exported backup restores the same material and keys',
    JSON.stringify(roundTrip.installed) === JSON.stringify(['personal']) &&
    JSON.stringify(roundTrip.bookmarks) === JSON.stringify(['personal|new', 'personal|old', 'removed|remember-me']),
    JSON.stringify(roundTrip));

  // --- R2: an unconvertible legacy pack must not block Study ---------------
  // A healthy pack is installed first, then the saturated legacy pack is seeded
  // directly and the page is cold-launched.
  await browser.evaluate(`(async () => {
    const { installPacks, setMeta, listPacks } = await import('./js/storage.js');
    const { validateFiles } = await import('./js/schema.js');
    const png = Uint8Array.from(atob('${PNG_BASE64}'), c => c.charCodeAt(0));
    const encode = value => new TextEncoder().encode(JSON.stringify(value));
    const healthy = ${JSON.stringify(packFor('healthy', '1.0.0', 'Pachet sănătos'))};
    await installPacks([await validateFiles(new Map([['pack.json', encode(healthy)], ['images/test.png', png]])),], null, null, { select: 'healthy' });
    // A saturated v2 legacy pack that validates but cannot convert.
    const legacy = {
      format: 'radiology-study-pack', version: 2, id: 'legacy.saturated', revision: '1.0.0', title: 'Pachet vechi saturat',
      curriculum: { id: 'legacy-cur', title: 'Radiologie', chapters: [{ id: 'thorax', label: 'Torace' }],
        scopes: [{ id: 'all', label: 'Toată materia', chapterIds: ['thorax'] }],
        chapterBanks: [{ chapterId: 'thorax', sections: { findings: { types: [{ id: 'opacity', label: 'Opacitate', fields: [
          { id: 'size', label: 'Dimensiune', kind: 'measurementMm' }] }] } } }] },
      diagnoses: [{ id: 'd1', label: 'Diagnostic', chapterIds: ['thorax'], keywords: [] }],
      cases: [{ id: 'c1', title: 'Caz vechi', chapterId: 'thorax', diagnosisIds: ['d1'],
        images: [{ id: 'primary', path: 'images/test.png', width: 8, height: 8 }],
        sections: [{ id: 'findings', label: 'Semiologie', items: Array.from({ length: 100 }, (_, i) => ({ id: 'f' + i, text: 'x'.repeat(19990) })) }],
        annotations: [], referenceText: '', source: { document: '', page: null }, completeness: 'partial',
        structured: { status: 'source-derived', choices: {}, observations: [{ itemId: 'f0', typeId: 'opacity', values: { size: 12.5 } }] } }],
    };
    const prepared = await validateFiles(new Map([['pack.json', encode(legacy)], ['images/test.png', png]]));
    prepared.bank={format:'radiology-question-bank',version:1,packId:legacy.id,revision:legacy.revision,items:[{id:'q1',caseId:'c1',sectionId:'diagnosis',kind:'mcq',prompt:'Diagnostic?',options:[{id:'a',label:'A'},{id:'b',label:'B'}],correctOptionIds:['a']}]};
    await installPacks([prepared],null,null,{select:legacy.id});
    const packs = await listPacks();
    return packs.map(row => row.id).sort();
  })()`);

  await browser.goto(STUDY, 2200);
  const coldLaunch = await browser.evaluate(`(() => ({
    fatal: Boolean(document.querySelector('main.fatal')),
    fatalText: document.querySelector('main.fatal')?.textContent || null,
    heading: document.querySelector('h1')?.textContent || null,
    hasLibrary: Boolean(document.querySelector('.hero-pack, .empty-library')),
  }))()`);
  record('R2', 'a stored unconvertible pack does not block the Study launch',
    !coldLaunch.fatal && Boolean(coldLaunch.heading),
    JSON.stringify(coldLaunch));

  // The healthy pack must still open, with its bytes and token unchanged.
  const healthyOpen = await browser.evaluate(`(async () => {
    const { openDatabase, getMeta, setMeta, listPacks } = await import('./js/storage.js');
    await openDatabase();
    const select=document.querySelector('select.pack-select');select.value='healthy';select.dispatchEvent(new Event('change'));await new Promise(resolve=>setTimeout(resolve,250));
    const packs = await listPacks();
    const healthy = packs.find(row => row.id === 'healthy');
    return { activeId: await getMeta('activeId'), token: healthy?.token, revision: healthy?.pack.revision };
  })()`);
  await browser.goto(STUDY + '#case/c1', 1500);
  const healthyView = await browser.evaluate(`(() => ({
    fatal: Boolean(document.querySelector('main.fatal')),
    recovery: Boolean(document.querySelector('[role="alert"].empty-state')),
    title: document.querySelector('.reader-header h1')?.textContent || null,
  }))()`);
  record('R2', 'the healthy pack opens after the failing installation is stored',
    !healthyView.fatal && !healthyView.recovery && healthyView.title === 'Cazul 01',
    JSON.stringify({ healthyOpen, healthyView }));

  // The failing installation is listed with its recovery action.
  const recoveryListed = await browser.evaluate(`(async () => {
    const { setMeta } = await import('./js/storage.js');
    await setMeta('activeId', 'legacy.saturated');
    location.hash = 'settings';
    await new Promise(resolve => setTimeout(resolve, 900));
    return { text: document.querySelector('.settings-grid')?.textContent || '', recovery: Boolean([...document.querySelectorAll('button')].find(b => /Recuperează/.test(b.textContent))) };
  })()`);
  record('R2', 'the failing installation stays visible with a Romanian recovery action',
    recoveryListed.recovery && /Necesită recuperare/.test(recoveryListed.text),
    JSON.stringify({ recovery: recoveryListed.recovery, hasExplanation: /Necesită recuperare/.test(recoveryListed.text) }));

  // The full backup serializes the original pack, and the images are byte-exact.
  const exported=await fullBackupDownload(browser);
  const backupCheck = await browser.evaluate(`(async () => {
    const { archiveJob } = await import('./js/archive.js');
    const binary = atob('${exported}');
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const result = await archiveJob('read', { file: new File([bytes], 'backup.zip', { type: 'application/zip' }) });
    const map = new Map(result.files.map(file => [file.name, file.data]));
    const legacyFolder = [...map.keys()].find(name => name.endsWith('/pack.json') && JSON.parse(new TextDecoder().decode(map.get(name))).id === 'legacy.saturated');
    const legacyPack = JSON.parse(new TextDecoder().decode(map.get(legacyFolder)));
    const imagePath = legacyFolder.replace('pack.json', 'images/test.png');
    const image = map.get(imagePath);
    const expected = Uint8Array.from(atob('${PNG_BASE64}'), c => c.charCodeAt(0));
    const imageBytes = image ? new Uint8Array(image) : null;
    return {
      legacyRecoverable: Boolean(legacyPack),
      sections: legacyPack?.cases[0].sections[0].items.length,
      bankPresent: JSON.parse(new TextDecoder().decode(map.get(legacyFolder.replace('pack.json','questions.json')))).items[0].id==='q1',
      originalMatches: JSON.stringify(legacyPack)===JSON.stringify((await (await import('./js/storage.js')).listPacks()).find(row=>row.id===legacyPack.id).pack),
      imageMatch: Boolean(imageBytes && imageBytes.length === expected.length && imageBytes.every((v, i) => v === expected[i])),
    };
  })()`);
  record('R2', 'a full backup keeps the unconvertible original and its image bytes',
    backupCheck.legacyRecoverable && backupCheck.sections === 100 && backupCheck.originalMatches && backupCheck.bankPresent && backupCheck.imageMatch,
    JSON.stringify(backupCheck));

  // An import that would replace a healthy pack with an unconvertible one goes
  // through the real file input and must leave the old installation untouched.
  const replacementZip = await browser.evaluate(`(async () => {
    const { archiveJob } = await import('./js/archive.js');
    const png = Uint8Array.from(atob('${PNG_BASE64}'), c => c.charCodeAt(0));
    const legacy = {
      format: 'radiology-study-pack', version: 2, id: 'healthy', revision: '9.9.9', title: 'Pachet sănătos',
      curriculum: { id: 'h-cur', title: 'Radiologie', chapters: [{ id: 'thorax', label: 'Torace' }],
        scopes: [{ id: 'all', label: 'Toată materia', chapterIds: ['thorax'] }],
        chapterBanks: [{ chapterId: 'thorax', sections: { findings: { types: [{ id: 'opacity', label: 'Opacitate', fields: [
          { id: 'size', label: 'Dimensiune', kind: 'measurementMm' }] }] } } }] },
      diagnoses: [{ id: 'd1', label: 'Diagnostic', chapterIds: ['thorax'], keywords: [] }],
      cases: [{ id: 'c1', title: 'Caz saturat', chapterId: 'thorax', diagnosisIds: ['d1'],
        images: [{ id: 'primary', path: 'images/test.png', width: 8, height: 8 }],
        sections: [{ id: 'findings', label: 'Semiologie', items: Array.from({ length: 100 }, (_, i) => ({ id: 'f' + i, text: 'x'.repeat(19990) })) }],
        annotations: [], referenceText: '', source: { document: null, page: null }, completeness: 'partial',
        structured: { status: 'source-derived', choices: {}, observations: [{ itemId: 'f0', typeId: 'opacity', values: { size: 12.5 } }] } }],
    };
    const { blob } = await archiveJob('write', { files: [
      { name: 'pack.json', data: JSON.stringify(legacy) },
      { name: 'images/test.png', data: new Blob([png]) },
    ] });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  })()`);

  await browser.goto(STUDY + '#library', 1400);
  const beforeImport = await browser.evaluate(`(async () => {
    const { listPacks } = await import('./js/storage.js');
    const row = (await listPacks()).find(item => item.id === 'healthy');
    return { token: row.token, revision: row.pack.revision };
  })()`);
  const replacement = await browser.evaluate(`(async () => {
    const binary = atob('${replacementZip}');
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const input = document.getElementById('pack-input');
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], 'saturated.study.zip', { type: 'application/zip' }));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 3200));
    // A confirmation dialog must not appear for a candidate that cannot be installed.
    const dialogOpen = Boolean(document.getElementById('modal')?.open);
    if (dialogOpen) document.getElementById('modal').close();
    const notice = document.getElementById('notice')?.textContent || '';
    const { listPacks, assetBlob } = await import('./js/storage.js');
    const after = (await listPacks()).find(item => item.id === 'healthy');
    return { dialogOpen, notice, token: after?.token, revision: after?.pack.revision,
      bytesPresent: Boolean(after && await assetBlob(after, 'images/test.png')),
      fatal: Boolean(document.querySelector('main.fatal')) };
  })()`);
  record('R2', 'an unconvertible replacement is refused and the old installation survives',
    replacement.token === beforeImport.token && replacement.revision === beforeImport.revision &&
    replacement.bytesPresent && !replacement.fatal &&
    /Semiologie|nu poate fi|notițe|limita/i.test(replacement.notice),
    JSON.stringify({ before: beforeImport, after: replacement }));
}

// --- R3/R4: Studio save queue and controlled reload -------------------------
// Each group is independent, and a thrown driver error inside one is recorded
// as a failure of that group rather than aborting the remaining measurements.
async function studioChecks(browser) {
  /** @type {Array<[string, (b: Browser) => Promise<void>]>} */
  const checks = [['R4', studioChecksR4], ['R3', studioChecksR3]];
  for (const [label, run] of checks) {
    try { await run(browser); }
    catch (error) { record(label, 'the driver completed this group', false, error.message); }
  }
}

async function studioChecksR4(browser) {
  await browser.goto(STUDIO + '#library', 1800);
  await browser.evaluate(`(() => { indexedDB.deleteDatabase('radioeasy-studio-v1'); })()`);
  await browser.goto(STUDIO, 1800);

  // --- R4: edit A, Meniu, create B, Meniu immediately ---------------------
  const r4 = await browser.evaluate(`(async () => {
    const click = text => {
      const node = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === text);
      if (!node) throw new Error('missing button: ' + text);
      node.click();
    };
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const titleField = () => [...document.querySelectorAll('.studio-field input')].find(i => i.closest('.studio-field')?.textContent.startsWith('Numele pachetului'));
    const openCurriculum = () => [...document.querySelectorAll('.studio-section-button')].find(b => /Program/.test(b.textContent))?.click();
    const setTitle = value => {
      const input = titleField();
      if (!input) return false;
      input.value = value; input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    };
    const reachedEditor = () => Boolean(document.querySelector('.studio-section-button'));
    // Create A.
    click('Pachet nou'); await pause(900);
    const editorA = reachedEditor();
    openCurriculum(); await pause(400);
    const typedA = setTitle('Pachet A'); await pause(700);
    click('Meniu'); await pause(900);
    const onMenuA = Boolean(document.querySelector('.studio-launch-card'));
    click('Pachet nou'); await pause(900);
    const editorB = reachedEditor();
    // B was committed on creation. Leave without touching any field.
    click('Meniu'); await pause(1200);
    const onMenuB = Boolean(document.querySelector('.studio-launch-card'));
    const notice = document.getElementById('notice')?.textContent || '';
    return { editorA, typedA, editorB, onMenuA, onMenuB, notice,
      landing: Boolean(document.querySelector('.studio-launch-card')) };
  })()`);
  record('R4', 'the second Meniu opens the menu on the first click',
    r4.editorA && r4.typedA && r4.editorB && r4.onMenuA && r4.onMenuB && r4.landing &&
    !/nu a putut fi salvat/.test(r4.notice),
    JSON.stringify(r4));

  // Reopen both drafts and compare ids and titles after a reload.
  await browser.goto(STUDIO, 1800);
  const r4Reopen = await browser.evaluate(`(async () => {
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const saved = [...document.querySelectorAll('button')].find(b => /Pachete salvate/.test(b.textContent));
    saved?.click(); await pause(500);
    const rows = [...document.querySelectorAll('.studio-draft-choice')].map(b => b.textContent.trim());
    const all = await new Promise((resolve, reject) => {
      const request = indexedDB.open('radioeasy-studio-v1');
      request.onsuccess = () => { const db = request.result; const get = db.transaction('drafts').objectStore('drafts').getAll();
        get.onsuccess = () => { const value = get.result; db.close(); resolve(value.map(row => ({ id: row.id, title: row.pack.title }))); };
        get.onerror = () => reject(get.error); };
      request.onerror = () => reject(request.error);
    });
    return { rows, all };
  })()`);
  const titles = r4Reopen.all.map(row => row.title).sort();
  record('R4', 'both drafts persist their own titles through a reopen',
    JSON.stringify(titles) === JSON.stringify(['Pachet A', 'Pachet nou']) && r4Reopen.all.length === 2,
    JSON.stringify({ titles, count: r4Reopen.all.length, rows: r4Reopen.rows }));

  // --- R4: the final character belongs to the correct draft ---------------
  // Hold the first save open by suspending the transaction's commit, type again,
  // release, switch drafts, then reopen. A write that captured the live `draft`
  // binding would attach the second edit to the wrong draft.
  const interleave = await browser.evaluate(['(async () => {',
    'try {',
    'const pause = ms => new Promise(resolve => setTimeout(resolve, ms));',
    "const click = text => { const node = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === text); if (!node) throw new Error('missing: ' + text); node.click(); };",
    "const openCurriculum = () => [...document.querySelectorAll('.studio-section-button')].find(b => /Programă/.test(b.textContent))?.click();",
    "const titleField = () => [...document.querySelectorAll('.studio-field input')].find(i => i.closest('.studio-field')?.textContent.startsWith('Numele pachetului'));",
    "const type = value => { const input = titleField(); input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); };",
    'const readAll = () => new Promise((resolve, reject) => {',
    "  const request = indexedDB.open('radioeasy-studio-v1');",
    "  request.onsuccess = () => { const db = request.result; const get = db.transaction('drafts').objectStore('drafts').getAll();",
    '    get.onsuccess = () => { const value = get.result; db.close(); resolve(value.map(row => ({ id: row.id, title: row.pack.title }))); };',
    '    get.onerror = () => reject(get.error); };',
    '  request.onerror = () => reject(request.error);',
    '});',
    "const saved = [...document.querySelectorAll('button')].find(b => /Pachete salvate/.test(b.textContent));",
    'saved.click(); await pause(400);',
    "const choices = [...document.querySelectorAll('.studio-draft-choice')];",
    "choices[choices.findIndex(b => /Pachet A/.test(b.textContent))].click(); await pause(900);",
    'openCurriculum(); await pause(300);',
    '// Delay the first drafts commit by holding its complete event.',
    'const original = IDBDatabase.prototype.transaction;',
    'let held = false, release, acknowledged = false;',
    'IDBDatabase.prototype.transaction = function (...params) {',
    '  const list = Array.isArray(params[0]) ? params[0] : [params[0]];',
    '  const tx = original.apply(this, params);',
    "  if (!held && list.includes('drafts') && params[1] === 'readwrite') {",
    '    held = true;',
    '    const ready = new Promise(resolve => { release = resolve; });',
    "    tx.addEventListener('complete',event=>{",
    '      event.stopImmediatePropagation();',
    '      ready.then(()=>{acknowledged=true;tx.oncomplete?.(event);});',
    '    },{once:true});',
    '  }',
    '  return tx;',
    '};',
    "type('Pachet A2');",
    'await pause(900);',
    "if(!held || acknowledged)throw new Error('First save was not held');",
    "type('Pachet A3');",
    'await pause(700);',
    'IDBDatabase.prototype.transaction = original;',
    'release && release();',
    'await pause(2000);',
    "click('Meniu'); await pause(1000);",
    "const saved2 = [...document.querySelectorAll('button')].find(b => /Pachete salvate/.test(b.textContent));",
    'saved2.click(); await pause(400);',
    "const choices2 = [...document.querySelectorAll('.studio-draft-choice')];",
    "choices2[choices2.findIndex(b => /Pachet nou/.test(b.textContent))].click(); await pause(900);",
    'openCurriculum(); await pause(300);',
    "type('Pachet B2'); await pause(1000);",
    'return { all: await readAll() };',
    '} catch (error) { return { error: String(error && error.message || error) }; }',
    '})()',
  ].join('\n'));
  const finalTitles = interleave.error ? [] : interleave.all.map(row => row.title).sort();
  record('R4', 'an edit made during an in-flight write stays with its own draft',
    finalTitles.includes('Pachet A3') && finalTitles.includes('Pachet B2'),
    JSON.stringify(interleave.error ? interleave : finalTitles));

  // --- R4: zero draft writes for an untouched, already-saved draft --------
  const zeroWrites = await browser.evaluate(`(async () => {
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    // Count writes to the drafts store at the API boundary.
    const original = IDBObjectStore.prototype.put;
    let draftPuts = 0;
    IDBObjectStore.prototype.put = function (...params) { if (this.name === 'drafts') draftPuts++; return original.apply(this, params); };
    try {
      const menu = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Meniu');
      // Already on the editor for B: leave without editing.
      menu.click(); await pause(900);
      return { draftPuts, onMenu: Boolean(document.querySelector('.studio-launch-card')) };
    } finally { IDBObjectStore.prototype.put = original; }
  })()`);
  record('R4', 'leaving an untouched, already-saved draft writes nothing',
    zeroWrites.draftPuts === 0 && zeroWrites.onMenu,
    JSON.stringify(zeroWrites));

  // --- R4: delete a draft after editing, reopen, stays deleted -------------
  const deletion = await browser.evaluate(`(async () => {
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const click = text => { const node = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === text); if (!node) throw new Error('missing: ' + text); node.click(); };
    const saved = [...document.querySelectorAll('button')].find(b => /Pachete salvate/.test(b.textContent));
    saved.click(); await pause(400);
    const choices = [...document.querySelectorAll('.studio-draft-choice')];
    choices[0].click(); await pause(900);
    const openCurriculum = () => [...document.querySelectorAll('.studio-section-button')].find(b => /Programă/.test(b.textContent))?.click();
    openCurriculum(); await pause(300);
    const input = [...document.querySelectorAll('.studio-field input')].find(i => i.closest('.studio-field')?.textContent.startsWith('Numele pachetului'));
    input.value = 'Se șterge'; input.dispatchEvent(new Event('input', { bubbles: true }));
    const deletedId = await new Promise((resolve, reject) => {
      const request = indexedDB.open('radioeasy-studio-v1');
      request.onsuccess = () => { const db = request.result; const get = db.transaction('meta').objectStore('meta').get('activeId');
        get.onsuccess = () => { const id = get.result; db.close(); resolve(id); }; get.onerror = () => reject(get.error); };
      request.onerror = () => reject(request.error);
    });
    // Navigate back to menu while save is pending, then delete immediately.
    click('Meniu'); await pause(800);
    const savedAfter = [...document.querySelectorAll('button')].find(b => /Pachete salvate/.test(b.textContent));
    savedAfter.click(); await pause(400);
    const row = [...document.querySelectorAll('.studio-draft-row')].find(r => r.querySelector('strong')?.textContent === 'Se șterge');
    if (!row) throw new Error('missing target draft row');
    row.querySelector('.studio-draft-delete').click(); await pause(300);
    const confirm = [...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === 'Șterge pachetul');
    if (!confirm) throw new Error('missing confirm delete');
    confirm.click();
    for (let i = 0; i < 40; i++) {
      if ((document.getElementById('notice')?.textContent || '').includes('Pachetul a fost șters.')) break;
      await pause(100);
    }
    return { deletedId, notice: document.getElementById('notice')?.textContent || '' };
  })()`);

  await browser.goto(STUDIO, 1600);
  const staysDeleted = await browser.evaluate(`(async () => {
    const all = await new Promise((resolve, reject) => {
      const request = indexedDB.open('radioeasy-studio-v1');
      request.onsuccess = () => { const db = request.result; const get = db.transaction('drafts').objectStore('drafts').getAll();
        get.onsuccess = () => { const value = get.result; db.close(); resolve(value.map(row => row.id)); }; get.onerror = () => reject(get.error); };
      request.onerror = () => reject(request.error);
    });
    return { ids: all.sort(), fatal: Boolean(document.querySelector('h1')?.textContent.includes('nu poate deschide')) };
  })()`);
  record('R4', 'a draft deleted after editing stays deleted after reopening',
    !staysDeleted.fatal && !staysDeleted.ids.includes(deletion.deletedId) && staysDeleted.ids.length === 1,
    JSON.stringify({ deletedId: deletion.deletedId, ...staysDeleted }));
}

async function studioChecksR3(browser) {
  // The probe must run in a tab an installed worker actually controls: the
  // page's own `controllerchange` listener deliberately ignores the first
  // (uncontrolled) installation, so a first load would pass this test vacuously.
  await browser.goto(STUDIO, 2200);
  await browser.goto(STUDIO, 2200);
  const controlled = await browser.evaluate(`(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return { controller: Boolean(navigator.serviceWorker.controller), waiting: Boolean(registration?.waiting), active: Boolean(registration?.active) };
  })()`);
  record('R3', 'the probe tab is controlled by an installed worker',
    controlled.controller,
    JSON.stringify(controlled));

  // Count document loads with a document-start script: this is the page-load
  // count a user experiences, and it survives the navigation it measures.
  await browser.send('Page.addScriptToEvaluateOnNewDocument', {
    source: "sessionStorage.setItem('regressLoads', String(Number(sessionStorage.getItem('regressLoads') || 0) + 1));",
  });
  const loads = () => browser.evaluate(`Number(sessionStorage.getItem('regressLoads') || 0)`);

  // The fault is a synchronous throw from the drafts `put`, which aborts the
  // write transaction exactly as a storage rejection would.
  const fault = [
    '(async () => {',
    'const pause = ms => new Promise(resolve => setTimeout(resolve, ms));',
    "const openCurriculum = () => [...document.querySelectorAll('.studio-section-button')].find(b => /Program/.test(b.textContent))?.click();",
    "const titleField = () => [...document.querySelectorAll('.studio-field input')].find(i => i.closest('.studio-field')?.textContent.startsWith('Numele pachetului'));",
    "const saved = [...document.querySelectorAll('button')].find(b => /Pachete salvate/.test(b.textContent));",
    'if (saved) { saved.click(); await pause(400); }',
    "const choice = document.querySelector('.studio-draft-choice');",
    'if (choice) { choice.click(); await pause(900); }',
    "if (!document.querySelector('.studio-section-button')) return { error: 'no editor' };",
    'openCurriculum(); await pause(300);',
    'const input = titleField();',
    "if (!input) return { error: 'no title field' };",
    'const original = IDBObjectStore.prototype.put;',
    'IDBObjectStore.prototype.put = function (...params) {',
    "  if (this.name === 'drafts') throw new Error('fault injected');",
    '  return original.apply(this, params);',
    '};',
    "input.value = 'Ultima editare inainte de actualizare';",
    "input.dispatchEvent(new Event('input', { bubbles: true }));",
    'await pause(700);',
    "navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));",
    'await pause(1500);',
    'IDBObjectStore.prototype.put = original;',
    'const visible = titleField()?.value ?? null;',
    "const notice = document.getElementById('notice')?.textContent || '';",
    'const persisted = await new Promise((resolve, reject) => {',
    "  const request = indexedDB.open('radioeasy-studio-v1');",
    "  request.onsuccess = () => { const db = request.result; const get = db.transaction('meta').objectStore('meta').get('activeId');",
    "    get.onsuccess = () => { const id = get.result; const record = db.transaction('drafts').objectStore('drafts').get(id);",
    '      record.onsuccess = () => { const value = record.result; db.close(); resolve(value ? value.pack.title : null); };',
    '      record.onerror = () => reject(record.error); };',
    '    get.onerror = () => reject(get.error); };',
    '  request.onerror = () => reject(request.error);',
    '});',
    'return { visible, notice, persisted };',
    '})()',
  ].join('\n');
  const beforeFault = await loads();
  const r3 = await browser.evaluate(fault);
  const afterFault = await loads();
  record('R3', 'a rejected write leaves the editor mounted and the page loaded once',
    afterFault === beforeFault && r3.visible === 'Ultima editare inainte de actualizare' &&
    r3.persisted !== 'Ultima editare inainte de actualizare' && Boolean(r3.persisted) &&
    /nu a putut fi salvat|fault injected/i.test(r3.notice || ''),
    JSON.stringify({ beforeFault, afterFault, ...r3 }));

  // Clear the fault and retry: exactly one reload, and the new title lands.
  const clear = [
    '(async () => {',
    'const pause = ms => new Promise(resolve => setTimeout(resolve, ms));',
    "const titleField = () => [...document.querySelectorAll('.studio-field input')].find(i => i.closest('.studio-field')?.textContent.startsWith('Numele pachetului'));",
    'const input = titleField();',
    "if (input) { input.value = 'Ultima editare inainte de actualizare'; input.dispatchEvent(new Event('input', { bubbles: true })); await pause(900); }",
    "navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));",
    'await pause(2500);',
    'return { attempted: true };',
    '})()',
  ].join('\n');
  const beforeRetry = await loads();
  await browser.evaluate(clear).catch(error => ({ error: error.message }));
  await sleep(1200);
  const afterRetry = await loads();
  record('R3', 'clearing the fault reloads exactly once',
    afterRetry === beforeRetry + 1,
    JSON.stringify({ beforeRetry, afterRetry }));

  // The reload replaced the document, so re-attach before reading the database.
  await browser.goto(STUDIO, 1600);

  const persistedAfter = await browser.evaluate(`(async () => {
    const all = await new Promise((resolve, reject) => {
      const request = indexedDB.open('radioeasy-studio-v1');
      request.onsuccess = () => { const db = request.result; const get = db.transaction('drafts').objectStore('drafts').getAll();
        get.onsuccess = () => { const value = get.result; db.close(); resolve(value.map(row => ({ id: row.id, title: row.pack.title }))); };
        get.onerror = () => reject(get.error); };
      request.onerror = () => reject(request.error);
    });
    return all;
  })()`);
  record('R3', 'the retried flush persists the new title',
    persistedAfter.some(row => row.title === 'Ultima editare inainte de actualizare'),
    JSON.stringify(persistedAfter));
}

if(import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error => {
  console.error('Driver failed:', error.message, '\n', error.stack);
  process.exitCode = 1;
});
