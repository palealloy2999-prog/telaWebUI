import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { createLlm, translateScene } from '../launcher/llm.mjs';
import { embedMetadata, readMetadata } from '../shared/mp4-metadata.mjs';
import { mp4, metadataJob } from './fixtures/mp4.mjs';

test('PLaMo preserves H3 syntax, quoted literals and language-specific dialogue', async () => {
  const input =
    'summary:\r\n<Picture 1> 風景 || <Video 2> "日本語" <Audio 1>\n<d>[japanese]また明日。</d><d>[english] 猫 </d><d>[ja]Hello</d><d>[unknown]犬</d>';
  const calls = [];
  const out = await translateScene(input, async (text, target) => {
    calls.push([text, target]);
    return '[' + target + ']';
  });
  assert.deepEqual(calls, [
    ['風景', 'en'],
    ['猫', 'en'],
    ['Hello', 'ja'],
  ]);
  assert.equal(out, input.replace('風景', '[en]').replace('猫', '[en]').replace('Hello', '[ja]'));
  await assert.rejects(
    translateScene('<|plamo:tag|>', () => {}),
    /制御/,
  );
});

test('MP4 never includes private draft by default and restores both tabs on opt-in', async () => {
  const job = {
    ...metadataJob,
    draft: { original: 'private', output: metadataJob.prompt, useLlm: true, source: 'old input' },
  };
  const read = async (j) => readMetadata(await embedMetadata(mp4(), j));
  assert(!JSON.stringify(await read(job)).includes('private'));
  const saved = await read({ ...job, embedDraft: true });
  assert.equal(saved.draft.original, 'private');
  assert.equal(saved.draft.output, job.prompt);
  assert.equal(saved.draft.useLlm, true);
  assert(!JSON.stringify(saved).includes('old input'));
});

test('local llama lifecycle, device selection, language prompts, interruption and idle release', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-llm-'));
  const models = path.join(root, 'Models', 'llm');
  await fs.mkdir(path.join(root, 'user'));
  await fs.mkdir(models, { recursive: true });
  await fs.writeFile(path.join(models, 'model.gguf'), '');
  const starts = [],
    calls = [],
    devices = [];
  let hang = false;
  function launch(exe, args) {
    starts.push(args);
    const arg = (name) => args[args.indexOf(name) + 1];
    const proc = new EventEmitter();
    proc.stderr = new EventEmitter();
    const server = http.createServer(async (req, res) => {
      if (req.url === '/health') return res.end('{}');
      assert.equal(req.headers.authorization, 'Bearer ' + arg('--api-key'));
      let raw = '';
      for await (const chunk of req) raw += chunk;
      calls.push(JSON.parse(raw));
      if (hang) return;
      res.end(
        JSON.stringify(
          req.url === '/completion'
            ? { content: 'Translated' }
            : { choices: [{ message: { content: 'Expanded' } }] },
        ),
      );
    });
    server.listen(Number(arg('--port')), '127.0.0.1');
    proc.kill = () => {
      server.closeAllConnections();
      server.close(() => proc.emit('close'));
    };
    return proc;
  }
  const llm = await createLlm(root, { beforeRun: async (c) => devices.push(c.device), launch });
  t.after(async () => {
    await llm.stop();
    await fs.rm(root, { recursive: true, force: true });
  });
  await assert.rejects(llm.run('test'), /選択/);
  const [model] = await llm.list(['Models/llm']);
  const config = { ...llm.config(), model };
  await assert.rejects(llm.save({ ...config, model: path.join(root, 'other.gguf') }), /GGUF/);
  await assert.rejects(llm.save({ ...config, timeout: -1 }), /Timeout/);
  await llm.save(config);
  assert.equal(starts.length, 0);
  assert.equal((await llm.run('猫')).output, 'Translated');
  assert(calls[0].prompt.includes('<|plamo:msg|>猫'));
  await llm.run('犬');
  assert.equal(starts.length, 1);
  assert(starts[0].includes('none'));
  await llm.save({ ...config, device: 'CUDA', mode: 'chat', systemPrompt: 'system', timeout: 1 });
  assert.equal((await llm.run('input')).output, 'Expanded');
  assert.equal(starts.length, 2);
  assert(starts[1].includes('CUDA0'));
  assert.deepEqual(devices, ['CPU', 'CPU', 'CUDA']);
  assert.deepEqual(calls.at(-1).messages, [
    { role: 'system', content: 'system' },
    { role: 'user', content: 'input' },
  ]);
  await wait(1100);
  assert(!llm.status().running);
  await llm.save({ ...config, timeout: 0 });
  await llm.run('森');
  assert(!llm.status().running);
  hang = true;
  const pending = llm.run('風');
  await assert.rejects(llm.run('別'), /処理中/);
  for (let n = 0; n < 100 && calls.length < 5; n++) await wait(20);
  assert.equal(calls.length, 5);
  const cancelled = assert.rejects(pending, /中止/);
  await llm.stop();
  await cancelled;
  assert(!llm.status().running);
  assert(!llm.status().busy);
});
