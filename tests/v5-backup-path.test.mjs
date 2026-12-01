import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {safePath, validateFiles, studyBackupPacks} from '../dist/js/schema.js';
import {filesForPack} from '../dist/js/study-state.js';
import {validateLearning} from '../dist/js/storage.js';
import {writeZip, readZip, inspectZip} from '../dist/js/zip.js';
import {readZip as readStudioZip, writeZip as writeStudioZip} from '../studio/lib/zip.js';
import {studyBackupPacks as studioBackupPacks, validateFiles as validateStudioFiles} from '../studio/lib/schema.js';

const png = await readFile(new URL('./fixtures/test.png', import.meta.url));
const imagePath = length => 'images/' + 'a'.repeat(length - 11) + '.png';
const folder = 'packs/000/';
const packFor = path => ({format:'radiology-study-pack',version:1,id:'qa-long-path',title:'QA long path',revision:'1',
  curriculum:{id:'curr',title:'QA',chapters:[{id:'ch',label:'QA'}]},diagnoses:[],
  cases:[{id:'c',title:'C',chapterId:'ch',diagnosisIds:[],sections:[],images:[{id:'i',path,width:8,height:8}]}]});
const backup = {format:'radiology-learning-backup',version:1,createdAt:1700000000000,
  packs:[{id:'qa-long-path',revision:'1'}],packFolders:[{folder,id:'qa-long-path',packId:'qa-long-path',revision:'1'}],
  progress:{},selfAssessments:{},bookmarks:['qa-long-path|c'],visited:[]};

async function prepared(length) {
  const path = imagePath(length);
  assert.equal(path.length,length);
  const pack = packFor(path);
  return validateFiles(new Map([['pack.json',new TextEncoder().encode(JSON.stringify(pack))],[path,png]]));
}
async function checkArchive(blob, length, studio = false) {
  const read = studio ? readStudioZip : readZip;
  const entries = studio ? studioBackupPacks : studyBackupPacks;
  const validate = studio ? validateStudioFiles : validateFiles;
  const files = new Map((await read(await blob.arrayBuffer())).map(row=>[row.name,row.data]));
  const manifest = JSON.parse(new TextDecoder().decode(files.get('backup.json')));
  assert.deepEqual(validateLearning(manifest).bookmarks,backup.bookmarks);
  const [entry] = entries(manifest,files);
  const recovered = await validate(entry.files);
  assert.equal(recovered.pack.cases[0].images[0].path,imagePath(length));
  assert.deepEqual(Buffer.from(await recovered.blobs[0].blob.arrayBuffer()),png);
}
for (const length of [210,211,220]) {
  test(`QA-11 full backup roundtrip for valid ${length}-character asset path`, async () => {
    const result = await prepared(length);
    const record = {id:result.pack.id,pack:result.pack,originalPack:result.pack,bank:result.bank};
    const portable = await writeZip(await filesForPack(record,{files:result.blobs}));
    assert.equal((await validateFiles(await readZip(await portable.arrayBuffer()))).blobs[0].path,imagePath(length));
    const files = [{name:'backup.json',data:JSON.stringify(backup)},...await filesForPack(record,{prefix:folder,preserveLegacy:true,files:result.blobs})];
    const blob = await writeZip(files);
    await checkArchive(blob,length);
    await checkArchive(blob,length,true);
    // Shared Studio writer must use identical path semantics.
    await checkArchive(await writeStudioZip(files),length);
  });
}
test('QA-11 independent standard ZIP with 220-character asset path is readable by both apps',async()=>{
  const bytes=await readFile(new URL('./fixtures/v5-long-path-backup.zip',import.meta.url));
  const blob=new Blob([bytes]);
  assert.equal(inspectZip(await blob.arrayBuffer()).entries.length,3);
  await checkArchive(blob,220);
  await checkArchive(blob,220,true);
});
test('QA-11 over-limit portable and embedded paths remain rejected', async()=>{
  assert.equal(safePath(imagePath(220)),true);
  assert.equal(safePath(imagePath(221)),false);
  await assert.rejects(()=>prepared(221));
  for(const name of [imagePath(221),folder+imagePath(221),'packs/00/'+imagePath(220),'packs/000/../'+imagePath(210),folder+'images//a.png',folder+'images/../a.png']) {
    await assert.rejects(()=>writeZip([{name,data:png}]),/Cale/);
    await assert.rejects(()=>writeStudioZip([{name,data:png}]),/Cale/);
  }
  for(const name of ['v5-overlong-path-backup.zip','v5-traversal-path-backup.zip']){
    const bytes=await readFile(new URL('./fixtures/'+name,import.meta.url));
    await assert.rejects(()=>readZip(bytes),/Cale/);
    await assert.rejects(()=>readStudioZip(bytes),/Cale/);
  }
});
