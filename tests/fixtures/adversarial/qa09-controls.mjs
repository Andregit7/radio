// @ts-nocheck
// Historical assertions; actual source only, controlled substitutes.
// Reconstructed from the second-pass executed source-level probes.
import { cut, clean, noImports, report } from './source.mjs';
export async function test09(source,variant){
 const raw=source('studio/annotation-workbench.js'),sraw=source('js/schema.js');
 const wb=raw,schema=sraw;
 const base=cut(wb,'function draftGeometry(','function scrollWithin(')+'\n'+cut(wb,'  function normalPoint(','  function clearGesture(')+'\n'+cut(wb,"  stage.addEventListener('pointerup', event => {",'  const onStageCancel');
 const a=new Function(clean(schema)+'\n'+`
const clamp=(v,l,h)=>Math.max(l,Math.min(h,v));
let gesture,frame=0,liveMark=null,redrawId=null,suppressMarkClick=false,finish,proposed,notice,maxCount;
const stage={addEventListener:(name,fn)=>{if(name==='pointerup')finish=fn}};
const requestAnimationFrame=()=>1;
const setTimeout=()=>1;
const releaseTouchPointer=()=>{};
const clearGesture=()=>{maxCount=gesture.points.length;gesture=null};
const toast=x=>notice=x;
const proposeMark=(row,style)=>proposed={...row,style,id:'mark',imageId:'im',itemId:'note'};
`+base+`
return (shape,count)=>{
 proposed=null;notice=null;maxCount=null;frame=0;
 const box={left:0,top:0,width:1000,height:1000};
 const coordinates=[[100,100],[900,100],[900,900],[100,900]];
 const ev=i=>({pointerId:1,clientX:coordinates[i%4][0],clientY:coordinates[i%4][1]});
 const start=normalPoint(ev(0),box),points=[start];
 const row={shape,id:'drawing-preview',style:{color:'#ff0000',pattern:'none'},...draftGeometry(shape,start,start,points)};
 gesture={kind:'draw',id:1,box,start,points,row};
 for(let i=1;i<count-1;i++)updateGesture(ev(i));
 const final=(shape==='rect'||shape==='ellipse')?ev(2):ev(count-1);
 finish(final);
 let accepted=null,error=null;if(proposed){try{validateAnnotation(proposed,new Set(['im']),new Set(['note']),2);accepted=true}catch(e){accepted=false;error=e.message}}
 return {proposed:Boolean(proposed),count:maxCount,accepted,error,notice};
};`)();
 const fixtures=[['polygon limit + 1','polygon',10001,false],['polyline limit + 1','polyline',10001,false],['polygon exact limit','polygon',10000,true],['polyline exact limit','polyline',10000,true],['simple polygon','polygon',4,true],['simple polyline','polyline',2,true],['rectangle','rect',2,true],['ellipse','ellipse',2,true],['arrow','arrow',2,true],['degenerate polyline','polyline',1,false],['degenerate polygon','polygon',2,false]];
 return fixtures.map(([name,shape,count,expected])=>{const r=a(shape,count);return report('QA-09',variant,name,expected?(r.proposed&&r.accepted):(!r.proposed&&(!name.includes('limit')||r.notice?.includes('prea multe'))),r)});
}
export async function testControls(source){
 const a=new Function(clean(source('js/core.js'))+'\n'+clean(noImports(source('js/exercises.js')))+'\n'+clean(source('js/schema.js'))+'\n'+clean(cut(source('js/study-ui.js'),'export function caseIdFromRoute(','export function renderUnknownCase('))+'\n'+clean(cut(source('js/annotation-view.js'),'export function annotationsInObservationOrder(','export function autoColour('))+'\nreturn {validatePack,caseSearchText,matches,searchCatalogue,availableExercises,chooseQuestions,caseIdFromRoute,annotationNumbers};')();
 const checks=[],check=(name,pass,details={})=>checks.push(report('controls','base',name,pass,details));
 const chapters=Array.from({length:50},(_,i)=>({id:'ch'+i,label:'Capitol '+i}));
 const diagnoses=Array.from({length:2500},(_,i)=>({id:'dx'+i,label:'Diagnostic '+i,chapterIds:['ch'+i%50],keywords:['radiografie']}));
 const cases=Array.from({length:500},(_,i)=>({id:'case:'+i,chapterId:'ch'+i%50,title:'Caz '+i,diagnosisIds:['dx'+i],images:[{id:'im',path:'images/shared.png',width:1,height:1}],referenceText:'Notă radiologică',sections:[{id:'findings',label:'Semiologie',items:Array.from({length:100},(_,j)=>({id:'finding'+j,text:j===99&&i===499?'Semn unic țintă':'Observație '+j+' pentru radiografie'}))},{id:'diagnosis',label:'Diagnostic',items:[{id:'note',text:'Diagnostic '+i}]}]}));
 const raw={format:'radiology-study-pack',version:1,id:'qa',title:'QA pack',revision:'1',curriculum:{id:'curr',title:'QA',chapters},diagnoses,cases};
 const t0=Date.now(),{pack}=a.validatePack(raw);check('schema maximum 500 cases and 2500 diagnoses',pack.cases.length===500&&pack.diagnoses.length===2500,{validationMs:Date.now()-t0});
 const t1=Date.now(),ix=new Map(pack.diagnoses.map(d=>[d.id,d]));const result=pack.cases.filter(item=>a.matches(a.caseSearchText(pack,item,ix),'semn unic tinta'));check('search final case at large-pack boundary',result.length===1&&result[0].id==='case:499',{matches:result.map(x=>x.id),elapsedMs:Date.now()-t1});
 const t2=Date.now(),groups=a.searchCatalogue(pack.diagnoses,pack.curriculum.chapters,'radiografie');check('all diagnoses returned across 50 groups',groups.length===50&&groups.reduce((n,g)=>n+g.items.length,0)===2500,{elapsedMs:Date.now()-t2});
 const pools=a.availableExercises(pack);check('exercise generation at 500-case limit',pools.catalogue.length===500&&pools.interpretation.length===500);
 const exam=a.chooseQuestions(pools.catalogue,{},'qa',50,'exam',0,()=>.5);check('exam covers 50 chapters before repeating',exam.length===50&&new Set(exam.map(q=>q.chapterId)).size===50);
 for(const [route,expected] of [['case/case:499',{id:'case:499'}],['case/case%3A499',{id:'case:499'}],['case/%',{error:true}],['case/%E0%A4%A',{error:true}],['case/',{id:''}],['case/%2525',{id:'%25'}]])check('route '+route,JSON.stringify(a.caseIdFromRoute(route))===JSON.stringify(expected),{actual:a.caseIdFromRoute(route)});
 const caseFixture={sections:[{id:'diagnosis',items:[{id:'b'}]},{id:'findings',items:[{id:'a'},{id:'c'}]}],annotations:[{id:'mark-b',itemId:'b'},{id:'mark-c',itemId:'c'},{id:'mark-a',itemId:'a'}]};const labels=[...a.annotationNumbers(caseFixture).entries()];check('annotation numbering follows clinical section and note order',JSON.stringify(labels)===JSON.stringify([['mark-a','1'],['mark-c','2'],['mark-b','3']]),{labels});
 return checks;
}
