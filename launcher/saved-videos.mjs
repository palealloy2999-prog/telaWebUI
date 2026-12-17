import { outputPath } from './save-output.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicJson, inside } from './core.mjs';
import { readUserJson } from './user-data.mjs';

const validId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id);
export async function createSavedArtifacts(userDir, log) {
  const records = Object.assign(
    Object.create(null),
    (await readUserJson(userDir, 'saved-videos.json', { log })) || {},
  );
  let writes = Promise.resolve();
  return {
    async retain(ids) {
      writes = writes
        .catch(() => {})
        .then(async () => {
          let changed = false;
          for (const id of Object.keys(records)) {
            if (ids.has(id)) continue;
            delete records[id];
            changed = true;
          }
          if (changed) await atomicJson(path.join(userDir, 'saved-videos.json'), records);
        });
      await writes;
    },
    async register(id, file) {
      if (!validId(id)) throw new Error('保存済み動画IDが不正です');
      writes = writes
        .catch(() => {})
        .then(async () => {
          records[id] = file;
          await atomicJson(path.join(userDir, 'saved-videos.json'), records);
        });
      await writes;
    },
    async resolve(id, config) {
      if (!validId(id)) return null;
      try {
        let file = Object.hasOwn(records, id) ? records[id] : null;
        let root;
        if (typeof file === 'string' && path.isAbsolute(file)) root = path.dirname(file);
        else {
          const history = await readUserJson(userDir, 'history.json', { log });
          const job = Array.isArray(history)
            ? history.find((job) => job.localId === id || job.telaJobId === id)
            : null;
          if (!job?.savedPath || !path.isAbsolute(job.savedPath) || !config.saveDirectory)
            return null;
          file = job.savedPath;
          root = await outputPath(config.base, config.saveDirectory);
        }
        if (
          path.extname(file).toLowerCase() !== '.mp4' &&
          !(Object.hasOwn(records, id) && path.extname(file).toLowerCase() === '.png')
        )
          return null;
        const real = await fs.realpath(file);
        if (!inside(root, real) || !(await fs.stat(real)).isFile()) return null;
        return real;
      } catch (error) {
        if (
          error.message.includes('WebUI外') ||
          ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code)
        )
          return null;
        throw error;
      }
    },
  };
}

export async function streamSavedArtifact(req, res, file) {
  const handle = await fs.open(file, 'r');
  let transferred = false;
  try {
    const { size } = await handle.stat();
    let start = 0,
      end = size - 1;
    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match || (!match[1] && !match[2])) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` });
        res.end();
        return;
      }
      if (match[1]) {
        start = Number(match[1]);
        if (match[2]) end = Math.min(end, Number(match[2]));
      } else start = Math.max(0, size - Number(match[2]));
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start > end ||
        start >= size ||
        (!match[1] && Number(match[2]) === 0)
      ) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` });
        res.end();
        return;
      }
    }
    res.writeHead(range ? 206 : 200, {
      'Content-Type': path.extname(file).toLowerCase() === '.png' ? 'image/png' : 'video/mp4',
      'X-Content-Type-Options': 'nosniff',
      'Accept-Ranges': 'bytes',
      'Content-Length': Math.max(0, end - start + 1),
      'Cache-Control': 'private, no-cache',
      'Cross-Origin-Resource-Policy': 'same-origin',
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
    });
    if (req.method === 'HEAD' || !size) {
      res.end();
      return;
    }
    const stream = handle.createReadStream({ start, end });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    transferred = true;
    stream.pipe(res);
  } finally {
    if (!transferred) await handle.close();
  }
}

// Preserve the module exports used by existing tools.
export { createSavedArtifacts as createSavedVideos, streamSavedArtifact as streamSavedVideo };
