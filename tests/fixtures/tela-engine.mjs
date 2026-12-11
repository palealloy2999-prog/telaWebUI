// A committed Node fixture: never creates or executes a temporary "serve" file.
import http from 'node:http';
const port = Number(process.argv[process.argv.indexOf('--listen') + 1].split(':')[1]);
let ready = false;
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/readyz' && !ready) res.statusCode = 503;
  res.end(JSON.stringify({ ready, jobs_queued: 1, jobs_in_progress: 0 }));
});
server.listen(port, '127.0.0.1', () => {
  setTimeout(() => {
    ready = true;
  }, 100);
});
process.on('SIGTERM', () => server.close(() => process.exit(0)));
