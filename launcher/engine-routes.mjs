import { InputError } from '../shared/input-error.mjs';
import { generationDefaults } from './generation-defaults.mjs';
import { body, json } from './http.mjs';
export function engineRoutes({ root, tela, engineLock, llm, logs, upscale, readGpuMemory }) {
  let directRequests = 0;
  async function handle(req, res, url) {
    const route = url.pathname,
      method = req.method;
    if (route === '/launcher/llm' && method === 'GET') return json(res, 200, llm.config());
    if (route === '/launcher/llm' && method === 'PUT')
      return json(res, 200, await llm.save(await body(req)));
    if (route === '/launcher/llm/models' && method === 'POST')
      return json(res, 200, await llm.list((await body(req)).roots));
    if (route === '/launcher/llm/preview' && method === 'POST')
      return json(res, 200, { prompt: await llm.preview(await body(req)) });
    if (route === '/launcher/llm/run' && method === 'POST') {
      const { input, context } = await body(req);
      return json(res, 200, await llm.run(input, context));
    }
    if (route === '/launcher/llm/stop' && method === 'POST') {
      await llm.stop();
      return json(res, 200, llm.status());
    }
    if (route.startsWith('/tela/')) {
      if (!tela.running && !engineLock.busy)
        return json(res, 503, { error: '管理下のtelaが起動していません' });
      if (method === 'POST' && llm.status().busy) throw new InputError('LLM処理中です');
      if (engineLock.busy && method === 'POST' && route === '/tela/v1/videos')
        return json(res, 409, {
          error: {
            message: 'tela起動操作中です。準備完了後に送信してください',
          },
        });
      if (method === 'POST' && route !== '/tela/free') {
        directRequests++;
        res.once('close', () => {
          directRequests--;
        });
        await llm.stop();
      }
      return tela.proxy(req, res, url);
    }
    if (route === '/launcher/status' && method === 'GET') {
      const snapshot = await tela.inspect();
      snapshot.memory.gpu = await readGpuMemory();
      return json(res, 200, snapshot);
    }
    if (route === '/launcher/logs' && method === 'GET')
      return json(res, 200, {
        lines: logs.slice(
          -Math.min(2000, Math.max(1, Number(url.searchParams.get('tail')) || 200)),
        ),
      });
    if (route === '/launcher/defaults' && method === 'GET')
      return json(
        res,
        200,
        await generationDefaults(
          tela.activeConfig,
          root,
          tela.external ? null : tela.preset,
          url.searchParams.get('model') || '',
        ),
      );
    if (route === '/launcher/restart' && method === 'POST') {
      const b = await body(req);
      return json(
        res,
        200,
        await tela.restartWithUpscale(b.preset, b.force === true, () => upscale.resolve(b.upscale)),
      );
    }
    if (route === '/launcher/stop' && method === 'POST') {
      const b = await body(req);
      await tela.stop(b.force === true);
      return json(res, 200, tela.status());
    }
    return false;
  }
  return { handle, hasRequests: () => directRequests > 0 };
}
