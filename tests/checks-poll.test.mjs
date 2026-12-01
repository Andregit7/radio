import test from 'node:test';
import assert from 'node:assert/strict';
import {pollChecks} from '../tools/regress-checks-page.mjs';
const completed={status:'passed',disabled:false,text:'✓ test\n\n1 verificări trecute.'};
function fixture(states){let tick=0,index=0;return {read:async()=>states[Math.min(index++,states.length-1)],options:{expected:1,timeout:3,interval:1,now:()=>tick,pause:async ms=>{tick+=ms;}}};}
test('short polling waits for completed and enabled checks page',async()=>{const f=fixture([{status:'running',disabled:true,text:''},{...completed,disabled:true},completed]);assert.deepEqual(await pollChecks(f.read,f.options),completed);});
test('checks-page failure is never accepted even with a success line',async()=>{const f=fixture([{...completed,status:'failed',text:completed.text+'\n✗ actual failure'}]);await assert.rejects(pollChecks(f.read,f.options),/reported failure/);});
test('checks-page success with missing check is refused',async()=>{const f=fixture([{...completed,text:'1 verificări trecute.'}]);await assert.rejects(pollChecks(f.read,f.options),/Unexpected number/);});
test('checks-page stall reports last active check',async()=>{const f=fixture([{status:'running',disabled:true,current:'archive worker',text:''}]);await assert.rejects(pollChecks(f.read,f.options),/deadline exceeded.*archive worker/);});
test('CDP failure propagates rather than becoming a pass',async()=>{await assert.rejects(pollChecks(async()=>{throw Error('CDP timeout');},{expected:1}),/CDP timeout/);});
