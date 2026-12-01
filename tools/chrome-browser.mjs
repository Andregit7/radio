import {spawn} from 'node:child_process';
import {readFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
const CHROME=process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export class Browser {
  constructor(port, profile, headless=true) { this.headless=headless; this.port = port; this.profile = profile; this.process = null; this.ws = null; this.id = 0; this.targetId = null; this.pending = new Map(); this.logs = []; }
  async start() {
    this.process = spawn(CHROME, [
      ...(this.headless ? ['--headless=new'] : []),
      `--remote-debugging-port=${this.port}`, `--user-data-dir=${this.profile}`,
      '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars',
      '--window-size=1500,1050', 'about:blank',
    ], { stdio: 'ignore',windowsHide:true });
    const url = await this.endpoint();
    this.ws = new WebSocket(url);
    await new Promise((resolve, reject) => { this.ws.onopen = resolve; this.ws.onerror = reject; });
    this.ws.onmessage = event => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) reject(new Error(message.error.message)); else resolve(message.result);
      } else if (message.method === 'Runtime.exceptionThrown') {
        this.logs.push(message.params.exceptionDetails.exception?.description || message.params.exceptionDetails.text);
      } else if (message.method === 'Runtime.consoleAPICalled' && ['error', 'assert'].includes(message.params.type)) {
        this.logs.push(message.params.args.map(a => a.value ?? a.description).join(' '));
      }
    };
    await this.send('Page.enable');
    await this.send('Runtime.enable');
  }
  // Legacy regression scenarios begin after onboarding; the dedicated tour
  // suite intentionally uses a fresh unmarked profile instead.
  async markOnboardingSeen() {
    await this.send('Page.addScriptToEvaluateOnNewDocument', { source: `try {
      for (const key of ['radioeasy-tour-v1:study:main', 'radioeasy-tour-v1:studio:main', 'radioeasy-tour-v1:studio:editor']) localStorage.setItem(key, 'skipped');
    } catch {}` });
  }
  async endpoint() {
    for (let i = 0; i < 120; i++) {
      if(this.process?.exitCode!=null)throw new Error('Chrome exited before exposing CDP (exit '+this.process.exitCode+')');
      try {
        if(!this.port)this.port=Number(readFileSync(join(this.profile,'DevToolsActivePort'),'utf8').split('\n')[0]);
        const list = await (await fetch(`http://127.0.0.1:${this.port}/json/list`)).json();
        const page = list.find(row => row.type === 'page');
        if (page?.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
      } catch {}
      await sleep(150);
    }
    throw new Error('Chrome did not expose a CDP endpoint');
  }
  send(method, params = {}) {
    const messageId = ++this.id;
    this.ws.send(JSON.stringify({ id: messageId, method, params }));
    return new Promise((resolve, reject) => {
      this.pending.set(messageId, { resolve, reject });
      setTimeout(() => { if (this.pending.delete(messageId)) reject(new Error(`CDP timeout: ${method}`)); }, 45000).unref();
    });
  }
  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  // One page target: `Page.navigate` reloads it in place, so a load counter in
  // the page itself survives a reload only through a persisted marker.
  async goto(url, wait = 1200) {
    this.logs.length = 0;
    await this.send('Page.navigate', { url });
    await sleep(wait);
  }
  // Load count is measured in the browser process, not the page: each document
  // load emits `Page.frameNavigated` for the main frame.
  async loadsFor(url, action) {
    let loads = 0;
    const listener = event => {
      const message = JSON.parse(event.data);
      if (message.method === 'Page.frameNavigated' && !message.params.frame.parentId) loads++;
    };
    this.ws.addEventListener('message', listener);
    let value;
    try { value = await action(); }
    finally { this.ws.removeEventListener('message', listener); }
    await sleep(600);
    return { value, loads };
  }
  async close() {
    try { this.ws?.close(); } catch {}
    this.process?.kill();
    await sleep(400);
    try { rmSync(this.profile, { recursive: true, force: true }); } catch {}
  }
}

