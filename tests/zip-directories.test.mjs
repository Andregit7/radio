import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inspectZip, readZip } from '../dist/js/zip.js';

const fixture = name => readFile(new URL(`./fixtures/qa-${name}.zip`, import.meta.url));

for (const name of ['stored-dir', 'no-dir', 'deflated-dir']) {
  test(`standard ZIP imports with variant ${name}`, async () => {
    const bytes = await fixture(name);
    assert.deepEqual(inspectZip(bytes).entries.map(entry => entry.name), ['pack.json', 'images/test.png']);
    const progress = [];
    const files = await readZip(bytes, value => progress.push(value));
    assert.deepEqual(files.map(file => file.name), ['pack.json', 'images/test.png']);
    assert.equal(new TextDecoder().decode(files[0].data), '{}');
    assert.deepEqual(Buffer.from(files[1].data), await readFile(new URL('./fixtures/test.png', import.meta.url)));
    assert.deepEqual(progress, [0.5, 1]);
  });
}

for (const { name, error } of [
  { name: 'dir-nonempty', error: /Director ZIP cu/ },
  { name: 'dir-wrong-size', error: /limitele declarate/ },
  { name: 'dir-crc', error: /corupt.*images\//u },
]) {
  test(`ZIP rejects directory variant ${name}`, async () => {
    await assert.rejects(() => fixture(name).then(bytes => readZip(bytes)), error);
  });
}

test('ZIP validates the DEFLATE stream of an empty directory', async () => {
  const bytes = await fixture('dir-malformed');
  assert.equal(inspectZip(bytes).entries.length, 2);
  await assert.rejects(() => readZip(bytes), TypeError);
});
