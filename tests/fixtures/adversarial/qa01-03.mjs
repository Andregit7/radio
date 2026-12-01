// @ts-nocheck
// Historical assertions; actual source only, controlled substitutes.
// Reconstructed from the first-pass executed source-level probes.
import { cut, clean, noImports, report } from './source.mjs';

export async function test01(source,variant){
 const storage=source('js/storage.js');
 const a=new Function(clean(source('js/schema.js'))+'\n'+clean(source('js/core.js'))+'\n'+clean(noImports(source('js/exercises.js')))+'\n'+clean(cut(storage,'const LEARNING_FIELDS=','// --- Learning collections'))+'\n'+clean(cut(source('js/study-practice.js'),'export function progressData'))+`
function activePack(state){return state.record}
const el=(...args)=>({args});const stat=(...args)=>({args});const heading=el;const infoTip=el;const badge=el;const link=el;
const pct=(a,b)=>Math.round(a/b*100);const scoreLabel=n=>String(n);const DUE_LABEL='due',DUE_INFO='info';
const chapterLabel=(pack,id)=>pack.curriculum.chapters.find(c=>c.id===id).label;
const exerciseLabel=q=>q.kind;
return {validatePack,validateLearning,availableExercises,questionSignature,progressKey,progressData,renderProgress,dateLabel,scheduleReview};`)();
 const rawPack={format:'radiology-study-pack',version:1,id:'qa-pack',title:'QA pack',revision:'1',curriculum:{id:'curr',title:'QA',chapters:[{id:'ch',label:'QA chapter'}]},diagnoses:[{id:'dx',label:'QA diagnosis',chapterIds:['ch']}],cases:[{id:'case1',title:'QA case',chapterId:'ch',diagnosisIds:['dx'],images:[{id:'im',path:'images/test.png',width:1,height:1}],sections:[{id:'diagnosis',label:'Diagnostic',items:[{id:'note',text:'QA note'}]}]}]};
 const {pack}=a.validatePack(rawPack),q=a.availableExercises(pack).catalogue[0],key=a.progressKey(pack.id,q.id,q.kind);
 const create=(lastAt,dueAt)=>({format:'radiology-learning-backup',version:1,createdAt:1700000000000,packs:[{id:pack.id,revision:'1'}],progress:{[key]:{attempts:1,correct:0,streak:0,lapses:1,intervalDays:0,dueAt,lastAt,lastCorrect:false,signature:a.questionSignature(q),chapterId:'ch',caseId:'case1',sectionId:'diagnosis'}},selfAssessments:{},bookmarks:[],visited:[]});
 const rows=[];
 for(const [name,lastAt,dueAt,expect] of [['normal',1700000000000,1700000600000,true],['lastAt beyond Date limit',8640000000000001,1700000600000,false],['dueAt beyond Date limit',1700000000000,8640000000000001,false],['both at Date limit',8640000000000000,8640000000000000,true],['epoch',0,0,true],['negative lastAt',-1,100,false],['negative dueAt',1,-1,false],['fractional milliseconds',1700000000000.5,1700000600000.5,true],['very large lastAt',1e100,100,false]]){
  let accepted=false,matched=null,rendered=null,error=null;
  try{const learning=a.validateLearning(JSON.parse(JSON.stringify(create(lastAt,dueAt))));accepted=true;const state={...learning,record:{id:pack.id,pack}};matched=a.progressData(state,state.record).diagnoses.length;a.renderProgress({state},{append(){}});rendered=true}catch(e){error=e.name+': '+e.message;if(accepted)rendered=false;}
  rows.push(report('QA-01',variant,name,expect?(accepted&&matched===1&&rendered===true):(!accepted&&error?.startsWith('Error: Dată de recapitulare')),{accepted,matched,rendered,error}));
 }
 return rows;
}

export async function test02(source,variant){
 const settings=source('js/study-settings.js');
 const active=source('js/study-state.js').split('\n').find(x=>x.startsWith('export const activePack'));
 if(!active)throw Error('Missing activePack');
 const test=new Function(clean(source('js/core.js'))+'\n'+clean(active)+'\n'+cut(settings,'function confirmRemove(','function confirmResetLearning(')+'\n'+clean(cut(source('js/study-library.js'),'export function renderCases(','export function openCasePreview('))+`
let dbPacks,dbActive,dialogButtons,fail;
const removePack=async record=>{if(fail)throw Error('simulated write failure');dbPacks=dbPacks.filter(p=>p.id!==record.id);if(dbActive===record.id)dbActive=dbPacks[0]?.id??null;};
const listStudyPacks=async()=>dbPacks;const getMeta=async()=>dbActive;const syncSession=async()=>{};
const act=fn=>fn;const toast=()=>{};const document={getElementById:()=>({close(){}})};
const node=(tag,attrs={},children=[])=>({tag,attrs,children,classList:{toggle(){}},addEventListener(){},append(...nodes){this.children.push(...nodes)},replaceChildren(...nodes){this.children=nodes}});
const el=(tag,attrs,...children)=>node(tag,attrs,children);const button=(label,fn,cls,attrs)=>({tag:'button',label,fn,cls,attrs,children:[]});const link=(children,href,cls)=>node('a',{href,cls},[children]);
const modal=(title,body,buttons)=>{dialogButtons=buttons};
const heading=el, icon=el,badge=el,imageThumb=()=>node('img'),noPack=()=>node('empty'),coverageLabel=()=>'',chapterLabel=(_,id)=>id,visitKey=(r,c)=>r.id+'|'+c.id;
function flatten(n){if(!n||typeof n!=='object')return [];if(Array.isArray(n))return n.flatMap(flatten);return [n,...(n.children||[]).flatMap(flatten)]}
const rec=(id,ch)=>({id,token:id,pack:{title:id,diagnoses:[],curriculum:{chapters:[{id:ch,label:ch}]},cases:[{id:id+'-case',chapterId:ch,title:id+' case',sections:[],diagnosisIds:[]}]}});
return async scenario=>{
const A=rec('A','A-chapter'),B=rec('B','B-chapter');dbPacks=scenario.last?[A]:[A,B];dbActive='A';fail=Boolean(scenario.fail);
const state={packs:dbPacks,activeId:'A',chapter:scenario.clean?'all':'A-chapter',query:scenario.clean?'':'A case',onlyBookmarks:!scenario.clean,page:0,bookmarks:['A|A-case'],visited:[]};
let error=null;
confirmRemove({state,packJobs:{current:null},render:async()=>{}},scenario.inactive?B:A);
try{await dialogButtons[1].fn({currentTarget:{disabled:false}})}catch(e){error=e.message}
const main=node('main');renderCases({state,registerCleanup:()=>{}},main);
const cards=flatten(main).filter(x=>x.tag==='a'&&x.attrs?.cls==='case-card').map(x=>x.attrs.href);
return {active:state.activeId,chapter:state.chapter,query:state.query,bookmarks:state.onlyBookmarks,cards,error};
};`)();
 const rows=[];
 for(const sc of [{name:'remove active with previous filters',expected:{active:'B',chapter:'all',query:'',bookmarks:false,cards:['#case/B-case'],error:null}},{name:'remove active with no filters',clean:true,expected:{active:'B',chapter:'all',query:'',bookmarks:false,cards:['#case/B-case'],error:null}},{name:'remove inactive',inactive:true,expected:{active:'A',chapter:'A-chapter',query:'A case',bookmarks:true,cards:['#case/A-case'],error:null}},{name:'remove last pack',last:true,expected:{active:null,chapter:'all',query:'',bookmarks:false,cards:[],error:null}},{name:'failed removal',fail:true,expected:{active:'A',chapter:'A-chapter',query:'A case',bookmarks:true,cards:['#case/A-case'],error:'simulated write failure'}}]){
  const actual=await test(sc);rows.push(report('QA-02',variant,sc.name,JSON.stringify(actual)===JSON.stringify(sc.expected),{actual,expected:sc.expected}));
 }
 return rows;
}

export async function test03(source,variant){
 const schema=source('js/schema.js');
 // Actual Node Blob, TextEncoder and TextDecoder (the prior isolate used substitutes).
 const run=new Function(clean(schema)+'\n'+clean(noImports(source('js/zip.js')))+`
const png=Uint8Array.from('89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c63f8ffff3f0005fe02fe0def46b80000000049454e44ae426082'.match(/../g),x=>parseInt(x,16));
function paddedPng(size){
 const data=new Uint8Array(size),offset=png.length-12,len=size-png.length-12;
 data.set(png.subarray(0,offset));const v=new DataView(data.buffer);v.setUint32(offset,len);
 data.set([116,69,88,116],offset+4);data.set([88,0],offset+8);data.fill(65,offset+10,offset+8+len);
 v.setUint32(offset+8+len,crc32(data.subarray(offset+4,offset+8+len)));data.set(png.subarray(offset),offset+12+len);return data;
}
return async sc=>{
 const images=Array.from({length:sc.count},(_,i)=>({id:'i'+i,path:'images/'+(sc.shared?'shared':i)+'.png',width:1,height:1}));
 const cases=[];for(let i=0;i<images.length;i+=8)cases.push({id:'c'+i,chapterId:'ch',title:'Case '+i,diagnosisIds:[],sections:[],images:images.slice(i,i+8)});
 const pack={format:'radiology-study-pack',version:1,id:'qa',title:'QA',revision:'1',curriculum:{id:'curr',title:'QA',chapters:[{id:'ch',label:'QA'}],scopes:[{id:'all',label:'All',chapterIds:['ch']}]},diagnoses:[],cases};
 const packBytes=new TextEncoder().encode(JSON.stringify(pack));const map=new Map([['pack.json',packBytes]]);
 let big=null,tail=null;if(sc.big){big=paddedPng(11*1024*1024);if(sc.big==='exact')tail=paddedPng(LIMITS.total-packBytes.length-5*big.length);}
 images.forEach((im,i)=>map.set(im.path,big?(tail&&i===5?tail:big):png));
 let accepted=false,zipSize=null,validationError=null,writeError=null;
 try{await validateFiles(map);accepted=true;}catch(e){validationError=e.name+': '+e.message;}
 if(accepted){try{zipSize=(await writeZip([...map].map(([name,data])=>({name,data})))).size}catch(e){writeError=e.name+': '+e.message}}
 const total=[...map.values()].reduce((n,b)=>n+b.length,0);
 return {files:map.size,total,accepted,zipSize,validationError,writeError,pass:sc.valid?(accepted&&zipSize!==null):(!accepted&&validationError?.startsWith('Error: '))};
};`)();
 const rows=[];for(const sc of [{name:'one image',count:1,valid:true},{name:'1199 images + pack.json',count:1199,valid:true},{name:'1200 images + pack.json',count:1200,valid:false},{name:'1200 references to one image',count:1200,shared:true,valid:true},{name:'64 MiB inclusive',count:6,big:'exact',valid:true},{name:'more than 64 MiB',count:6,big:'over',valid:false}]){
  const {pass,...details}=await run(sc);rows.push(report('QA-03',variant,sc.name,pass,details));
 }
 return rows;
}
