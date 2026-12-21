import { InputError } from '../shared/input-error.mjs';
import { probeAudio } from './reference-audio.mjs';
import { readCatalogs } from './locales.mjs';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import fs from 'node:fs/promises';
import path from 'node:path';
import { atomicJson } from './core.mjs';
import { readUserJson, storeReference, referenceFile, saveGeneration } from './user-data.mjs';
import { resolveOutput } from './jobs.mjs';
import { temporaryVideo } from './cache.mjs';
import { streamSavedArtifact } from './saved-videos.mjs';
import { body, json } from './http.mjs';

// Called only after the launcher's common session and origin checks.
// A matched route owns the response, even when it streams asynchronously.
export function userRoutes({
  root,
  userDir,
  log,
  history,
  savedVideos: savedArtifacts,
  queue,
  save,
  outputDirectory,
}) {
  return async function handleUserRoute(req, res, url, generation) {
    const route = url.pathname,
      method = req.method;
    if (route === '/launcher/user-state' && method === 'GET') {
      const [generation, preferences, imageGeneration] = await Promise.all(
        ['generation.json', 'preferences.json', 'image-generation.json'].map((name) =>
          readUserJson(userDir, name, { log }),
        ),
      );
      return json(res, 200, {
        generation,
        ...(imageGeneration ? { imageGeneration } : {}),
        history: history.list(),
        historyLimits: history.limits(),
        preferences,
        ...(url.searchParams.get('locales') === '1' ? { locales: await readCatalogs(root) } : {}),
      });
    }
    const temporary = /^\/launcher\/temporary-videos\/([a-zA-Z0-9_-]{1,128})$/.exec(route);
    if (temporary && ['GET', 'HEAD'].includes(method)) {
      const job = history.list()?.find((record) => record.localId === temporary[1]);
      const file = await temporaryVideo(userDir, job);
      if (!file) return json(res, 404, { error: '一時動画が見つかりません' });
      await streamSavedArtifact(req, res, file);
      return;
    }
    if (route.startsWith('/launcher/saved-videos/') && ['GET', 'HEAD'].includes(method)) {
      const file = await savedArtifacts.resolve(
        decodeURIComponent(route.slice('/launcher/saved-videos/'.length)),
        { saveDirectory: outputDirectory(), base: root },
      );
      if (!file) return json(res, 404, { error: '保存済み動画が見つかりません' });
      await streamSavedArtifact(req, res, file);
      return;
    }
    if (route === '/launcher/probe-audio' && method === 'POST') {
      const bytes = Number(req.headers['content-length']);
      if (!(bytes > 0 && bytes <= 256 * 1024 * 1024))
        throw new InputError('音声判定は256MiB以内の動画に対応しています');
      return json(res, 200, { hasAudio: await probeAudio(root, req) });
    }
    if (route === '/launcher/references' && method === 'POST')
      return json(res, 200, await storeReference(userDir, req));
    if (route.startsWith('/launcher/references/') && method === 'GET') {
      const file = await referenceFile(userDir, route.slice('/launcher/references/'.length));
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': 'attachment',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'",
        'Content-Length': (await fs.stat(file)).size,
      });
      await pipeline(createReadStream(file), res);
      return;
    }
    if (route === '/launcher/generation' && method === 'PUT')
      return json(res, 200, await saveGeneration(userDir, await body(req), log));
    if (route === '/launcher/history-limits' && method === 'PUT') {
      const limits = await body(req);
      if (!limits) throw new InputError('履歴設定が不正です');
      await history.write(undefined, limits);
      return json(res, 200, history.limits());
    }
    if (route === '/launcher/history' && method === 'PUT') {
      const value = await body(req, 16 * 1024 * 1024);
      await history.write(value);
      return json(res, 200, { ok: true });
    }
    if (route === '/launcher/preferences' && method === 'PUT') {
      const value = await body(req);
      if (
        typeof value?.autoSave !== 'boolean' &&
        !(value?.language && value.autoSave === undefined)
      )
        throw new InputError('設定の形式が不正です');
      if (
        value.language !== undefined &&
        value.language !== 'ja' &&
        !(await readCatalogs(root)).some(({ locale }) => locale === value.language)
      )
        throw new InputError('Invalid display language');
      if (value.embedMetadata !== undefined && typeof value.embedMetadata !== 'boolean')
        throw new InputError('META設定の形式が不正です');
      if (value.videoPreview !== undefined && typeof value.videoPreview !== 'boolean')
        throw new InputError('Invalid video preview preference');
      const previous = await readUserJson(userDir, 'preferences.json', { log });
      await atomicJson(path.join(userDir, 'preferences.json'), {
        autoSave: value.autoSave ?? previous?.autoSave ?? true,
        embedMetadata: value.embedMetadata ?? previous?.embedMetadata ?? true,
        ...(value.videoPreview !== undefined || previous?.videoPreview !== undefined
          ? { videoPreview: value.videoPreview ?? previous.videoPreview }
          : {}),
        language: value.language ?? previous?.language ?? 'ja',
      });
      return json(res, 200, { ok: true });
    }
    if (route === '/launcher/save-output' && method === 'POST') {
      const { job: requested, embedMetadata } = await body(req);
      const job = resolveOutput(queue, requested, generation);
      const saved = await save(job, outputDirectory(job), embedMetadata === true);
      queue.saved(job.localId, saved.savedPath);
      return json(res, 200, saved);
    }

    return false;
  };
}
