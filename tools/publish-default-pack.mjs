import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { comparePackRevisions, validateDefaultPackManifest } from '../dist/js/default-pack.js';
import { LIMITS, validateFiles } from '../dist/js/schema.js';
import { readZip } from '../dist/js/zip.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const pages = path.resolve(process.env.RADIOEASY_PAGES_REPO || path.join(root, '..', '..', '..', 'radio-pages'));
const manifestName = 'default-pack.json';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const git = (args, /** @type {import('node:child_process').StdioOptions} */ stdio = ['ignore', 'pipe', 'pipe']) => execFileSync('git', args, { cwd: pages, encoding: 'utf8', stdio });

async function prepare(file) {
  const input = await stat(file);
  if (!input.isFile() || input.size > LIMITS.archive) throw new Error('Choose a Study ZIP within the archive size limit.');
  const bytes = await readFile(file);
  const { pack } = await validateFiles(await readZip(bytes));
  const sha256 = digest(bytes);
  const name = pack.id.replace(/[^a-zA-Z0-9.-]/g, '-');
  const manifest = validateDefaultPackManifest({
    id: pack.id, title: pack.title, revision: pack.revision,
    path: `packs/${name}-${pack.revision}-${sha256.slice(0, 16)}.study.zip`,
    cases: pack.cases.length, bytes: bytes.length, sha256,
  });
  return { bytes, manifest };
}

async function readIfPresent(file, /** @type {BufferEncoding | null} */ encoding = null) {
  try { return encoding ? await readFile(file, encoding) : await readFile(file); }
  catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function writeAtomically(file, content) {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, content, { flag: 'wx' });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function stage(target, { bytes, manifest }) {
  const index = path.join(target, manifestName);
  const previous = /** @type {string | null} */ (await readIfPresent(index, 'utf8'));
  if (previous !== null) {
    const current = validateDefaultPackManifest(JSON.parse(previous));
    if (current.id !== manifest.id) throw new Error('Keep the existing pack ID so installed copies can update.');
    if (current.sha256 !== manifest.sha256 && comparePackRevisions(manifest.revision, current.revision) !== 1) {
      throw new Error(`Increase the pack revision in Studio before exporting. Published revision: ${current.revision}.`);
    }
  }

  const zip = path.join(target, manifest.path);
  await mkdir(path.dirname(zip), { recursive: true });
  const existing = /** @type {Buffer | null} */ (await readIfPresent(zip));
  if (existing && digest(existing) !== manifest.sha256) throw new Error(`Unexpected ZIP contents at ${manifest.path}.`);
  if (!existing) await writeAtomically(zip, bytes);
  await writeAtomically(index, JSON.stringify(manifest, null, 2) + '\n');
}

async function main() {
  const { values, positionals } = parseArgs({ options: { preview: { type: 'boolean' } }, allowPositionals: true });
  if (positionals.length !== 1) throw new Error('Usage: npm run publish:pack -- path/to/export.study.zip [--preview]');
  const prepared = await prepare(positionals[0]);
  const { manifest } = prepared;
  if (values.preview) {
    await stage(path.join(root, 'dist'), prepared);
    console.log(`Ready for local Study preview: ${manifest.title} ${manifest.revision}`);
    return;
  }

  if (!(await stat(path.join(pages, '.git')).catch(() => null))) {
    throw new Error(`Pages checkout not found at ${pages}. Set RADIOEASY_PAGES_REPO to its path.`);
  }
  if (git(['status', '--porcelain']).trim()) throw new Error(`Commit or save changes in ${pages} before publishing.`);
  if (git(['branch', '--show-current']).trim() !== 'gh-pages') git(['checkout', 'gh-pages'], 'inherit');
  git(['pull', '--ff-only', 'origin', 'gh-pages'], 'inherit');
  await stage(pages, prepared);
  if (git(['status', '--porcelain', '--', manifestName, manifest.path]).trim()) {
    git(['add', '--', manifestName, manifest.path], 'inherit');
    git(['commit', '-m', `Publish default Study pack ${manifest.revision}`], 'inherit');
  }
  git(['push', 'origin', 'gh-pages'], 'inherit');
  console.log(`Published ${manifest.title} ${manifest.revision} with ${manifest.cases} cases.`);
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
