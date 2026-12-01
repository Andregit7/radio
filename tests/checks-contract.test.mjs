// Exercise the exact assertion helper and stale-token call sites in the source checks page.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=readFileSync(new URL('../dist/checks/browser.js',import.meta.url),'utf8');
const helper=source.match(/const assertThrows=async\(operation,message\)=>\{[\s\S]*?\n\};/)?.[0];
assert.ok(helper,'checks-page helper must exist');
const context={assert:(condition,message)=>{if(!condition)throw Error(message);}};
const check=runInNewContext(helper+'\nassertThrows',context);
test('checks-page rejection helper rejects non-callable input instead of accepting it',async()=>{
 await assert.rejects(check(Promise.resolve(), 'expected rejection'),/funcție/);
});
test('checks-page rejection helper rejects a fulfilled operation and accepts a rejected one',async()=>{
 await assert.rejects(check(async()=>{},'expected rejection'),/expected rejection/);
 await check(async()=>{throw Error('real rejection');},'expected rejection');
});
const calls=[...source.matchAll(/await (assertThrows\([^\n]*?token:'stale'[^\n]*?\));/g)].map(m=>m[1]);
assert.equal(calls.length,2,'both stale-token checks must be exercised');
for(const [i,call] of calls.entries())test(`checks-page stale-token assertion ${i+1} detects a writer that wrongly succeeds`,async()=>{
 const args={assertThrows:check,latest:{id:'fixture'},removePack:async()=>{}};
 await assert.rejects(runInNewContext(call,args),/Eliminarea a acceptat/);
 let attempts=0;
 args.removePack=async()=>{attempts++;throw Error('stale');};
 await runInNewContext(call,args);
 assert.equal(attempts,1);
});
