import http from 'node:http';
import { mp4 } from './mp4.mjs';
const mock = http.createServer(async (req, res) => {
  if (
    !process.env.TELA_API_KEY ||
    req.headers['x-api-key'] !== process.env.TELA_API_KEY ||
    req.headers.authorization ||
    req.headers['x-tela-session'] ||
    req.headers.cookie
  ) {
    res.writeHead(401);
    res.end('{}');
    return;
  }
  if (req.url === '/v1/videos/job/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write('event: progress\ndata: {"progress":1}\n\n');
    setTimeout(() => res.end('event: completed\ndata: {"progress":100}\n\n'), 180);
  } else if (req.url === '/v1/videos' && req.method === 'POST') {
    let n = 0;
    for await (const b of req) n += b.length;
    res.end(JSON.stringify({ bytes: n }));
  } else if (req.url === '/v1/videos/job/content') {
    res.writeHead(206, { 'Content-Range': 'bytes 0-2/8' });
    res.end(req.headers.range);
  } else if (req.url === '/v1/videos/meta_job/content') {
    res.writeHead(200, { 'Content-Type': 'video/mp4' });
    res.end(Buffer.from(await mp4().arrayBuffer()));
  } else if (req.url === '/v1/videos/save_job/content') {
    res.writeHead(200, { 'Content-Type': 'video/mp4' });
    res.end('mock mp4');
  } else {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ready":true,"jobs_queued":0,"jobs_in_progress":0}');
  }
});
mock.listen(Number(process.argv[2]), '127.0.0.1');
