import { InputError } from '../shared/input-error.mjs';
import { validateJob } from './jobs.mjs';
import { referenceBody } from './reference-body.mjs';
import { body, json } from './http.mjs';
import { commandFor } from './core.mjs';
export function jobRoutes({
  root,
  userDir,
  queue,
  tela,
  llm,
  runtime,
  upscale,
  catalog,
  completion,
  outputDirectory,
}) {
  return async function handle(req, res, url) {
    const route = url.pathname,
      method = req.method;
    if (route === '/launcher/jobs' && method === 'GET' && url.searchParams.has('since'))
      return json(res, 200, {
        ...queue.changes(url.searchParams.get('since')),
        generation: tela.running ? tela.generation : null,
      });
    if (route === '/launcher/jobs' && method === 'GET')
      return json(
        res,
        200,
        queue.list().map((job) => ({
          ...job,
          temporaryAvailable: tela.running && job.serverGeneration === tela.generation,
        })),
      );
    if (route === '/launcher/jobs' && method === 'POST') {
      const b = await body(req);
      const { record, preset, params, options } = validateJob(b);
      const { length } = await referenceBody(userDir, b.payload, preset.type);
      const upscaleSpec = await upscale.resolve(params.upscale);
      if (upscaleSpec && options.some((v) => /^(-+)?upscaler=/i.test(v)))
        throw new InputError('Duplicate upscaler settings');
      const checkedConfig = runtime.current;
      await commandFor(checkedConfig, root, preset, upscaleSpec, catalog);
      runtime.assertLibrary(checkedConfig);
      if (llm.status().busy) throw new InputError('LLM処理中です');
      return json(
        res,
        200,
        queue.add(record, preset, b.payload, {
          nativeBytes: length,
          upscaleSpec,
          autoSave: b.autoSave === true,
          embedMetadata: b.embedMetadata === true,
          saveDirectory: outputDirectory(record),
        }),
      );
    }
    if (/^\/launcher\/jobs\/[^/]+\/saved$/.test(route) && method === 'POST') {
      const id = route.split('/')[3];
      const value = await body(req);
      const accepted = completion.acknowledge(id, value.savedPath, value.error);
      if (!accepted && typeof value.savedPath === 'string' && value.savedPath)
        queue.saved(id, value.savedPath);
      return json(res, 200, { ok: true });
    }
    if (/^\/launcher\/jobs\/[^/]+$/.test(route) && method === 'DELETE') {
      queue.cancel(decodeURIComponent(route.split('/')[3]));
      return json(res, 200, { ok: true });
    }
    return false;
  };
}
