import { recordKind } from '../shared/workspace.mjs';
import { saveOutput } from './save-output.mjs';
const contentPath = (job, id) =>
  '/v1/' +
  (recordKind(job) === 'image' ? 'images' : 'videos') +
  '/' +
  encodeURIComponent(id) +
  '/content';
// Both manual and automatic saves use the same media type, download and registration.
export function createJobCompletion({ root, nativeFetch, savedArtifacts, timeoutMs = 60000 }) {
  const pending = new Map();
  let closed = false;
  async function save(job, directory, embedMetadata) {
    const saved = await saveOutput(
      directory,
      job,
      (id) => nativeFetch(contentPath(job, id), { signal: AbortSignal.timeout(60000) }),
      embedMetadata,
      root,
    );
    await savedArtifacts.register(job.localId || job.telaJobId, saved.savedPath);
    return saved;
  }
  function acknowledge(id, savedPath, error) {
    const done = pending.get(id);
    if (!done) return false;
    done(savedPath, error);
    return true;
  }
  async function finish(job, options, publish) {
    if (!options.autoSave) return;
    if (options.saveDirectory) {
      const saved = await save(job, options.saveDirectory, options.embedMetadata);
      job.savedPath = saved.savedPath;
      return;
    }
    if (closed) throw Error('WebUIを終了しました');
    job.browserSavePending = true;
    try {
      await new Promise((resolve, reject) => {
        const done = (savedPath, error) => {
          clearTimeout(timer);
          pending.delete(job.localId);
          if (savedPath) job.savedPath = savedPath;
          if (error) job.saveError = error;
          resolve();
        };
        const timer = setTimeout(
          () => done(undefined, 'ブラウザでの自動保存を確認できませんでした'),
          timeoutMs,
        );
        pending.set(job.localId, done);
        try {
          publish();
        } catch (error) {
          clearTimeout(timer);
          pending.delete(job.localId);
          reject(error);
        }
      });
    } finally {
      job.browserSavePending = false;
    }
  }
  function close() {
    closed = true;
    for (const done of pending.values()) done(undefined, 'WebUIを終了しました');
  }
  return { save, finish, acknowledge, close };
}
