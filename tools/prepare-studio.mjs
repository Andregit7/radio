import {mkdir,copyFile} from 'node:fs/promises';
import {sharedFiles} from './shared-files.mjs';
const root=new URL('../',import.meta.url);
await mkdir(new URL('studio/lib/',root),{recursive:true});
await mkdir(new URL('studio/icons/',root),{recursive:true});
for(const {from,to} of sharedFiles())await copyFile(new URL(from,root),new URL(to,root));
console.log('Studio: shared, readable modules copied. No Study runtime dependency.');
