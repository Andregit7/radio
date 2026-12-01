// Read-only preview of the verified release, using the public Pages path layout.
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {checkRelease} from './check-release.mjs';
import {sharedFiles} from './shared-files.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const host='127.0.0.1';
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.webmanifest':'application/manifest+json','.svg':'image/svg+xml','.png':'image/png','.jpeg':'image/jpeg','.jpg':'image/jpeg','.ico':'image/x-icon'};
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

export function previewOptions(args){
  let port=4183,open=true,hasPort=false;
  for(const arg of args){
    if(arg==='--no-open')open=false;
    else if(/^--port=\d+$/.test(arg)&&!hasPort){port=Number(arg.slice(7));hasPort=true;}
    else throw new Error(`Unknown preview option: ${arg}. Use --no-open or --port=4183.`);
  }
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Preview port must be between 1 and 65535.');
  return {port,open};
}

// Snapshot the verified bytes in memory. Running another release while the
// server is open cannot mix files from different builds in this preview.
export async function loadPreview(){
  for(const {from,to} of sharedFiles()){
    if(!(await readFile(path.join(root,from))).equals(await readFile(path.join(root,to))))
      throw new Error(`Shared file mismatch: ${to}. Run npm run release.`);
  }
  const routes=new Map(),builds={};
  for(const [kind,prefix] of [['study','/radio/'],['studio','/radio/studio/']]){
    await checkRelease(kind);
    const base=path.join(root,'releases',`${kind}-site`);
    const manifestBytes=await readFile(path.join(base,'release.json'));
    const sourceManifest=await readFile(path.join(root,kind==='study'?'dist':'studio','release.json'));
    if(!manifestBytes.equals(sourceManifest))throw new Error(`Release changed during preview startup: ${kind}`);
    const manifest=JSON.parse(manifestBytes.toString('utf8'));
    builds[kind]=manifest.buildId;
    for(const row of manifest.files){
      const bytes=await readFile(path.join(base,row.path));
      if(bytes.length!==row.bytes||digest(bytes)!==row.sha256)throw new Error(`Release changed during preview startup: ${kind}/${row.path}`);
      if(routes.has(prefix+row.path))throw new Error(`Conflicting preview route: ${prefix+row.path}`);
      routes.set(prefix+row.path,bytes);
    }
    routes.set(prefix+'release.json',manifestBytes);
    routes.set(prefix,routes.get(prefix+'index.html'));
  }
  return {routes,builds};
}

/** @param {Map<string,Buffer>} routes */
export function previewServer(routes){
  return http.createServer((req,res)=>{
    const address=res.socket?.localPort;
    if(req.headers.host!==`${host}:${address}`){res.writeHead(403);res.end('Loopback preview only');return;}
    if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405,{'Allow':'GET, HEAD'});res.end();return;}
    const raw=(req.url||'').split('?')[0];
    let pathname;
    try{pathname=decodeURIComponent(raw);}catch{res.writeHead(400);res.end();return;}
    // No disk access, directory listing or proxying in request handlers.
    if(pathname==='/'||pathname==='/radio'||pathname==='/radio/studio'){
      res.writeHead(302,{Location:pathname==='/radio/studio'?'/radio/studio/':'/radio/','Cache-Control':'no-store'});res.end();return;
    }
    const bytes=routes.get(pathname);
    if(!bytes){res.writeHead(404,{'Cache-Control':'no-store'});res.end('Not found');return;}
    res.writeHead(200,{'Content-Type':mime[path.extname(pathname).toLowerCase()]||(pathname.endsWith('/')?'text/html; charset=utf-8':'application/octet-stream'),'Content-Length':bytes.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
    res.end(req.method==='HEAD'?undefined:bytes);
  });
}

function openBrowser(url){
  // URLs are constructed exclusively from the validated numeric port and fixed paths.
  /** @type {[string,string[]]} */
  const [command,args]=process.platform==='win32'?['cmd.exe',['/d','/c','start','',url]]:process.platform==='darwin'?['open',[url]]:['xdg-open',[url]];
  const child=spawn(command,args,{stdio:'ignore',windowsHide:true});
  child.on('error',()=>console.error(`Open manually: ${url}`));
  child.on('exit',code=>{if(code!==0)console.error(`Open manually: ${url}`);});
  child.unref();
}

async function main(){
  const {port,open}=previewOptions(process.argv.slice(2));
  const {routes,builds}=await loadPreview();
  const server=previewServer(routes);
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,host,()=>resolve(undefined));});
  const study=`http://${host}:${port}/radio/`,studio=study+'studio/';
  console.log(`Private release preview (read-only snapshot; no deployment)\nStudy  ${builds.study}  ${study}\nStudio ${builds.studio}  ${studio}\nUse a separate QA browser profile. Stop with Ctrl+C; restart after each release.`);
  if(open){openBrowser(study);openBrowser(studio);}
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(()=>process.exit(0)));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(error=>{console.error(`Preview refused: ${error.message}`);process.exitCode=1;});
