import './fixtures/offline-network.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { readdirSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { captionPath, saveCaption } from '../src/shared/xhs-caption-file.mjs';

async function example(t) {
  const tmp = await mkdtemp(path.join(await realpath(os.tmpdir()), 'umh-caption-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  return {
    root: path.join(tmp, '合成输出'),
    category: '风景',
    folder: '收藏 😀',
    item: { platform: 'xiaohongshu', contentId: 'demo_42-9', title: '无需进入文件名' },
    title: '  樱花🌸  ',
    body: '\n第一行\n\n  第二行\r\n结束😀\n',
  };
}

test('caption is one exact UTF-8 text next to the note assets and is reusable', async t => {
  const args = await example(t);
  const target = path.join(args.root, '风景', 'xiaohongshu', '收藏 😀', '小红书-demo_42-9.txt');
  assert.equal(captionPath(args), target);
  assert.equal(await saveCaption(args), 'saved');
  assert.deepEqual(await readFile(target), Buffer.from('樱花🌸\n\n第一行\n\n  第二行\r\n结束😀'));
  assert.equal(await saveCaption({...args, item: {...args.item, title: '已改名'}}), 'existing');
  assert.deepEqual(await readdir(path.dirname(target)), [path.basename(target)]);
});

test('absent task folder uses a stable platform folder, title or body alone is sufficient', async t => {
  const a = {...await example(t), folder: '', category: '', title: ' ', body: '正文'};
  const b = {...a, title: '标题', body: '', item: {...a.item, contentId: 'demo_43'}};
  assert.equal(captionPath(a), path.join(a.root, 'xiaohongshu', '小红书文案', '小红书-demo_42-9.txt'));
  assert.equal(await saveCaption(a), 'saved');
  assert.equal(await saveCaption(b), 'saved');
  assert.equal(await readFile(captionPath(a), 'utf8'), '正文');
  assert.equal(await readFile(captionPath(b), 'utf8'), '标题');
});

test('whitespace never creates a directory or file', async t => {
  const args = await example(t);
  assert.equal(await saveCaption({...args, title: '\r\n', body: '\t　 '}), 'empty');
  await assert.rejects(readdir(args.root), {code: 'ENOENT'});
});

test('existing different bytes, even at the same length, are untouched', async t => {
  const args = {...await example(t), title: '原始', body: ''};
  const file = captionPath(args);
  await mkdir(path.dirname(file), {recursive:true});
  await writeFile(file, '私有');
  assert.equal(await saveCaption(args), 'conflict');
  assert.equal(await readFile(file, 'utf8'), '私有');
  await writeFile(file, '');
  assert.equal(await saveCaption(args), 'conflict');
  assert.equal((await readFile(file)).length, 0);
});

test('concurrent identical writers publish exactly once and leave no partial files', async t => {
  const args = await example(t);
  const result = await Promise.all(Array.from({length: 12}, () => saveCaption(args)));
  assert.equal(result.filter(s => s === 'saved').length, 1);
  assert.equal(result.filter(s => s === 'existing').length, 11);
  assert.deepEqual(await readdir(path.dirname(captionPath(args))), [path.basename(captionPath(args))]);
});

test('racing different payloads keep the winner intact', async t => {
  const args = await example(t);
  const bodies = ['春'.repeat(50000), '秋'.repeat(50000)];
  const outcome = await Promise.all(bodies.map(body => saveCaption({...args, title: '', body})));
  assert.deepEqual([...outcome].sort(), ['conflict', 'saved']);
  assert.ok((await readFile(captionPath(args))).equals(Buffer.from(bodies[outcome.indexOf('saved')])));
});

test('pre-cancelled work does not touch disk', async t => {
  const args = await example(t);
  await assert.rejects(saveCaption({...args, signal: AbortSignal.abort()}), {name: 'AbortError'});
  await assert.rejects(readdir(args.root), {code: 'ENOENT'});
});

test('cancelling while staging removes only this call’s temporary file', async t => {
  const args = await example(t);
  const file = captionPath(args), dir = path.dirname(file);
  await mkdir(dir, {recursive:true});
  await writeFile(path.join(dir, 'unrelated.part'), '不动');
  const ctrl = new AbortController();
  const signal = ctrl.signal;
  const check = signal.throwIfAborted.bind(signal);
  // Trigger at a cancellation checkpoint after exclusive creation, without timer races.
  signal.throwIfAborted = () => {
    if (readdirSync(dir).some(name => name !== 'unrelated.part' && name !== path.basename(file))) ctrl.abort();
    check();
  };
  await assert.rejects(saveCaption({...args, signal}), {name: 'AbortError'});
  assert.deepEqual(await readdir(dir), ['unrelated.part']);
  assert.equal(await readFile(path.join(dir, 'unrelated.part'), 'utf8'), '不动');
});

test('folder traversal, reserved names and wrong identities are rejected before writes', async t => {
  const args = await example(t);
  for (const change of [{category: '..'}, {folder: 'CON'}, {folder: '../外部'}, {folder: 'a\\b'},
    {item: {...args.item, contentId: '../bad'}}, {item: {...args.item, platform: 'x'}}]) {
    await assert.rejects(saveCaption({...args, ...change}), /invalid_/);
  }
  await assert.rejects(readdir(args.root), {code: 'ENOENT'});
});

test('directory junction cannot route captions outside the selected root', async t => {
  const args = await example(t);
  const outside = path.join(path.dirname(args.root), 'outside');
  await mkdir(outside);
  await mkdir(args.root);
  await symlink(outside, path.join(args.root, args.category), 'junction');
  await assert.rejects(saveCaption(args), /unsafe_link/);
  assert.deepEqual(await readdir(outside), []);
});

test('two long identities with the same prefix never alias', async t => {
  const args = await example(t);
  for (const suffix of ['1', '2']) {
    const item = {...args.item, contentId: 'a'.repeat(199) + suffix};
    assert.equal(await saveCaption({...args, item}), 'saved');
  }
  assert.equal((await readdir(path.dirname(captionPath(args)))).length, 2);
});

test('cancellation leaves a foreign replacement of the staging path untouched', async t => {
  const args = await example(t);
  const dir = path.dirname(captionPath(args));
  await mkdir(dir, {recursive:true});
  const ctrl = new AbortController();
  const signal = ctrl.signal;
  const check = signal.throwIfAborted.bind(signal);
  let replaced;
  signal.throwIfAborted = () => {
    const [entry] = readdirSync(dir);
    if (entry && !replaced) {
      replaced = path.join(dir, entry);
      renameSync(replaced, path.join(dir, 'moved'));
      writeFileSync(replaced, '外部文件', {flag:'wx'});
      ctrl.abort();
    }
    check();
  };
  await assert.rejects(saveCaption({...args, signal}), {name: 'AbortError'});
  assert.equal(await readFile(replaced, 'utf8'), '外部文件');
});
