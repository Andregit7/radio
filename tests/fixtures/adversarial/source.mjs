// @ts-nocheck
export function cut(s,start,end){const a=s.indexOf(start),b=end===undefined?s.length:s.indexOf(end,a+start.length);if(a<0||b<a)throw Error(`Missing extraction anchor: ${start} / ${end}`);return s.slice(a,b);}
export const clean=s=>s.replace(/\bexport\s+(?=(?:async\s+)?function\b|const\b|let\b|class\b)/g,'');
export const noImports=s=>s.replace(/^import\s[\s\S]*?from\s+['"][^'"]+['"];\s*/gm,'');
export function replaceOnce(s,old,next){const i=s.indexOf(old);if(i<0||s.indexOf(old,i+old.length)>=0)throw Error(`Patch anchor missing or ambiguous: ${old.slice(0,160)}`);return s.slice(0,i)+next+s.slice(i+old.length);}
export const report=(qa,variant,scenario,passed,details={})=>({qa,variant,scenario,passed:Boolean(passed),...details});
