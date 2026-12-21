import fs from 'node:fs/promises';
import path from 'node:path';
import { historyKind } from '../shared/history.mjs';

const prompts = /^[a-f0-9]{64}\.blob(?:\.tmp\.(\d+)\.\d+)?$/i;
const weights = /_nvfp4_v1_\d+_-?\d+_(?:vis|txt)_(?:pre|nopre)\.bin(?:\.tmp\.(\d+))?$/;
const work = /^tela_serve_(\d+)_\d+$/;
const spill = /^run_(\d+)_\d+_\d+$/;

function gone(pid) {
  const id = Number(pid);
  if (!Number.isSafeInteger(id) || id <= 0 || id > 0x7fffffff) return false;
  try {
    process.kill(id, 0);
    return false;
  } catch (error) {
    return error.code === 'ESRCH';
  }
}

async function statIfPresent(file) {
  try {
    return await fs.lstat(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

// Never follow junctions or descend into arbitrary folders under tmp.
async function entries(dir) {
  const stat = await statIfPresent(dir);
  if (!stat?.isDirectory() || stat.isSymbolicLink()) return [];
  return fs.readdir(dir, { withFileTypes: true });
}

function videoName(job) {
  return job?.managed === true &&
    job.status === 'completed' &&
    historyKind(job) === 'video' &&
    typeof job.telaJobId === 'string' &&
    /^vid_[0-9]{8,20}_[0-9a-f]{8}$/i.test(job.telaJobId)
    ? job.telaJobId + '.mp4'
    : null;
}

// Resolve only a server-owned record. Never accept a file name or directory from the request.
export async function temporaryVideo(user, job) {
  const name = videoName(job);
  if (!name || !(await statIfPresent(user))?.isDirectory()) return null;
  const tmp = path.join(user, 'tmp');
  let match = null;
  for (const run of await entries(tmp)) {
    if (!run.isDirectory() || !work.test(run.name)) continue;
    const dir = path.join(tmp, run.name);
    if (!(await statIfPresent(dir))?.isDirectory()) continue;
    const file = path.join(dir, name);
    const stat = await statIfPresent(file);
    if (!stat?.isFile() || !stat.size || stat.nlink !== 1) continue;
    if (match) return null;
    match = file;
  }
  return match;
}

export async function manageCache(user, action = 'inspect', videos = []) {
  const keep = new Set(
    videos
      .filter((job) => !job.savedPath)
      .map(videoName)
      .filter(Boolean),
  );
  const sizes = { tmp: 0, prompts: 0, weights: 0 };
  if (!['inspect', 'startup', 'shutdown', 'all', ...Object.keys(sizes)].includes(action))
    throw new Error('Invalid cache action');
  const root = await fs.lstat(user);
  if (!root.isDirectory() || root.isSymbolicLink()) return sizes;
  const clearing = (key) =>
    action === key ||
    action === 'all' ||
    (action === 'startup' && key === 'tmp') ||
    (action === 'shutdown' && key !== 'weights');
  async function visit(dir, entry, key, inactive) {
    if (!entry.isFile()) return;
    const file = path.join(dir, entry.name);
    const stat = await statIfPresent(file);
    if (!stat?.isFile()) return;
    if (inactive && clearing(key)) {
      try {
        await fs.unlink(file);
        return;
      } catch (error) {
        if (error.code === 'ENOENT') return;
        if (!['EBUSY', 'EPERM', 'EACCES'].includes(error.code)) throw error;
      }
    }
    sizes[key] += stat.size;
  }

  async function cleanRuns(parent, pattern) {
    for (const item of await entries(parent)) {
      const match = pattern.exec(item.name);
      if (!match || !item.isDirectory()) continue;
      const dir = path.join(parent, item.name);
      const inactive = gone(match[1]);
      for (const file of await entries(dir)) {
        if (pattern === spill && !/^shard_\d+\.spill$/.test(file.name)) continue;
        const retained =
          pattern === work &&
          keep.has(file.name) &&
          (action === 'startup' || action === 'shutdown');
        await visit(dir, file, 'tmp', inactive && !retained);
      }
      if (inactive && clearing('tmp')) {
        try {
          await fs.rmdir(dir);
        } catch (error) {
          if (!['ENOENT', 'ENOTEMPTY', 'EBUSY', 'EPERM', 'EACCES'].includes(error.code))
            throw error;
        }
      }
    }
  }
  await cleanRuns(path.join(user, 'tmp'), work);
  const cache = path.join(user, 'cache');
  for (const item of await entries(cache)) {
    if (!item.isDirectory()) continue;
    if (item.name === 'spill') {
      await cleanRuns(path.join(cache, item.name), spill);
      continue;
    }
    const key =
      item.name === 'prompts' ? 'prompts' : item.name === 'text-nvfp4-comfy' ? 'weights' : null;
    if (!key) continue;
    const dir = path.join(cache, item.name);
    for (const file of await entries(dir)) {
      const match = (key === 'prompts' ? prompts : weights).exec(file.name);
      if (!match) continue;
      const pid = match[1];
      if (action === 'startup' && !pid) continue;
      await visit(dir, file, pid ? 'tmp' : key, !pid || gone(pid));
    }
  }
  return sizes;
}
