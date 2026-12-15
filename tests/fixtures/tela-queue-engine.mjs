// Managed fake engine for queue tests. No models or GPU are loaded.
import http from 'node:http';
import { mp4 } from './mp4.mjs';
const port = Number(process.argv[process.argv.indexOf('--listen') + 1].split(':')[1]);
const jobs = new Map();
const server = http.createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (!process.env.TELA_API_KEY || req.headers['x-api-key'] !== process.env.TELA_API_KEY) {
    res.writeHead(401);
    res.end('{}');
    return;
  }
  const route = req.url;
  if (route === '/health' || route === '/readyz') {
    res.end(
      JSON.stringify({
        ready: true,
        version: 'queue-test',
        jobs_queued: 0,
        jobs_in_progress: [...jobs.values()].filter((j) => j.status === 'in_progress').length,
      }),
    );
  } else if (route === '/v1/images/generations' || route === '/v1/images/edits') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const p = JSON.parse(Buffer.concat(chunks));
    if (
      p.steps !== undefined ||
      p.frames !== undefined ||
      p.audio !== undefined ||
      p.response_format !== 'url' ||
      p.output_format !== 'png' ||
      route.endsWith('edits') !== !!p.image?.length
    ) {
      res.statusCode = 400;
      return res.end('{"error":"Incorrect image request"}');
    }
    res.end(
      JSON.stringify({
        data: [{ url: 'http://localhost/v1/images/img_' + p.prompt + '/content' }],
      }),
    );
  } else if (route.startsWith('/v1/images/') && route.endsWith('/content')) {
    res.setHeader('Content-Type', 'image/png');
    res.end(
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
        'base64',
      ),
    );
  } else if (route === '/v1/videos' && req.method === 'POST') {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const payload = JSON.parse(Buffer.concat(chunks).toString());
    if (
      payload.seed !== 42 ||
      (payload.prompt === 'two' &&
        (payload.steps !== undefined || !payload.options.includes('knots=1,0.65,0')))
    ) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: 'Unexpected schedule or seed' }));
    }
    const job = { id: payload.prompt, status: 'in_progress', progress: 10, elapsed_s: 0 };
    jobs.set(job.id, job);
    setTimeout(
      () => {
        if (jobs.has(job.id))
          Object.assign(job, { status: 'completed', progress: 100, elapsed_s: 0.05 });
      },
      payload.prompt === 'slow' ? 10000 : 50,
    );
    res.end(JSON.stringify(job));
  } else if (route.endsWith('/content')) {
    res.setHeader('Content-Type', 'video/mp4');
    res.end(Buffer.from(await mp4().arrayBuffer()));
  } else {
    const id = decodeURIComponent(route.split('/').at(-1));
    const job = jobs.get(id);
    if (!job) {
      res.statusCode = 404;
      res.end(JSON.stringify({ error: { message: 'video not found' } }));
    } else if (req.method === 'DELETE') {
      jobs.delete(id);
      res.end('{}');
    } else res.end(JSON.stringify(job));
  }
});
server.listen(port, '127.0.0.1');
process.on('SIGTERM', () => server.close(() => process.exit(0)));
