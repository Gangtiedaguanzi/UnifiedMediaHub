import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, lstat, open, unlink } from 'node:fs/promises';
import { contentKey, validCategory, validTaskFolder, rejectLinks, safeDirectory } from './paths.mjs';

export function captionPath({ root, category, folder, item }) {
  if (typeof root !== 'string' || !path.isAbsolute(root)) throw new Error('invalid_root');
  if (item?.platform !== 'xiaohongshu') throw new Error('invalid_identity');
  const id = contentKey(item).slice('xiaohongshu:'.length);
  const dir = path.resolve(root, validCategory(category), 'xiaohongshu',
    validTaskFolder(folder) || '小红书文案');
  // A long identity must not collide with another note sharing its first 64 characters.
  const key = id.length <= 64 ? id : '~' + createHash('sha256').update(id).digest('hex');
  const file = path.join(dir, '小红书-' + key + '.txt');
  if (file.length > 240) throw new Error('path_too_long');
  return file;
}

async function compare(file, expected, signal) {
  await rejectLinks(file);
  signal?.throwIfAborted();
  let handle;
  try {
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size !== expected.length) return 'conflict';
    handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const current = await handle.stat();
    if (!current.isFile() || current.size !== expected.length) return 'conflict';
    const data = await handle.readFile({ signal });
    signal?.throwIfAborted();
    return data.equals(expected) ? 'existing' : 'conflict';
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  } finally {
    await handle?.close();
  }
}

async function stillOwned(temp, created) {
  if (!created) return false;
  await rejectLinks(temp);
  const current = await lstat(temp, {bigint: true, throwIfNoEntry: false});
  return current?.isFile() && current.dev === created.dev && current.ino === created.ino;
}

export async function saveCaption({ root, category, folder, item, title, body, signal }) {
  signal?.throwIfAborted();
  const text = [title, body].map(part => part?.trim() ?? '').filter(Boolean).join('\n\n');
  if (!text) return 'empty';

  const file = captionPath({ root, category, folder, item });
  const data = Buffer.from(text, 'utf8');
  const dir = await safeDirectory(path.dirname(file));
  const prior = await compare(file, data, signal);
  if (prior) return prior;

  const temp = path.join(dir, '.caption-' + randomUUID() + '.part');
  signal?.throwIfAborted();
  const handle = await open(temp, 'wx', 0o600);
  let created;
  try {
    try {
      created = await handle.stat({bigint: true});
      await handle.writeFile(data, { signal });
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rejectLinks(file);
    if (!await stillOwned(temp, created)) throw new Error('caption_temp_changed');
    signal?.throwIfAborted();
    // Same-volume hard link publishes complete bytes, never overwriting another writer.
    try {
      await link(temp, file);
      return 'saved';
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      return (await compare(file, data, signal)) ?? 'conflict';
    }
  } finally {
    try {
      if (await stillOwned(temp, created)) await unlink(temp);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
}
