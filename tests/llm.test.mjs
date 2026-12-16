import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { autoPrompt, createLlm, translateScene } from '../launcher/llm.mjs';
import { scanBudget, directoryEntries } from '../launcher/scan.mjs';
import { scanSafetensors } from '../launcher/core.mjs';
import {
  generationModes,
  promptContext,
  sceneTemplate,
  switchTemplate,
} from '../webui/src/request.mjs';
import { embedMetadata, readMetadata } from '../shared/mp4-metadata.mjs';
import { mp4, metadataJob } from './fixtures/mp4.mjs';
import { buildPrompts, installPrompts } from '../scripts/setup-h3-prompts.mjs';

test('mode and duration changes replace only unedited scene templates', () => {
  const ref = { mode: 'Ref2VA', frames: 124 };
  const fl = { mode: 'FL2VA', frames: 124 };
  const longer = { ...fl, frames: 141 };
  assert.equal(switchTemplate('', ref, fl), sceneTemplate(fl));
  assert.equal(switchTemplate(sceneTemplate(ref), ref, fl), sceneTemplate(fl));
  assert.equal(switchTemplate(sceneTemplate(fl), fl, longer), sceneTemplate(longer));
  const edited = sceneTemplate(fl).replace('[Shot 1]', '[Shot 1] 朝の街');
  assert.equal(switchTemplate(edited, fl, ref), edited);
  assert.equal(switchTemplate(edited, fl, longer), edited);
});

test('Auto setup rejects changed sources and preserves local edits without fetching again', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'auto-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, 'LLM/system_prompt');
  await assert.rejects(
    installPrompts(root, async () => 'changed'),
    /一致しません/,
  );
  assert.deepEqual(await fs.readdir(dir), []);
  await assert.rejects(autoPrompt(root, { mode: 'T2VA' }), /Custom/);
  for (const mode of generationModes) await fs.writeFile(path.join(dir, mode + '.txt'), 'edited');
  assert.deepEqual(await installPrompts(root, () => assert.fail('unexpected fetch')), []);
  assert.equal(await autoPrompt(root, { mode: 'T2VA' }), 'edited');
});

test('H3 templates, reference labels and Auto assembly match each generation mode', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'auto-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, 'LLM/system_prompt'), { recursive: true });
  const base = Array.from({ length: 210 }, (_, i) => 'line-' + (i + 1) + '!').join('\n');
  const prompts = buildPrompts('\n'.repeat(30) + 'rules', base, 'full reference');
  const refs = ['picture', 'video', 'picture', 'audio'].map((kind) => ({
    kind,
    enabled: true,
    name: 'secret',
    hasAudio: false,
  }));
  refs.unshift({ kind: 'picture', enabled: false, name: 'private' });
  for (const mode of generationModes) {
    const params = { mode, size: '1024x576', frames: 124, audio: 'generate', aspectRatio: '16:9' };
    const context = promptContext(params, refs);
    assert.equal(
      context.references,
      {
        T2VA: '<Audio 1>',
        I2VA: '<Picture 1> (First), <Audio 1>',
        FL2VA: '<Picture 1> (First), <Picture 2> (Last), <Audio 1>',
        Ref2VA: '<Picture 1>, <Video 1>, <Picture 2>, <Audio 1>',
      }[mode],
    );
    await fs.writeFile(path.join(root, 'LLM/system_prompt', mode + '.txt'), prompts[mode]);
    const system = await autoPrompt(root, context);
    assert(!system.includes('{{'));
    assert(system.includes('5.17 seconds'));
    assert(system.includes(context.references));
    assert(system.includes('rules'));
    assert(system.includes(base.split('\n').slice(71, 166).join('\n')));
    assert.equal(system.includes('full reference'), mode === 'Ref2VA');
    for (const [name, line] of Object.entries({ T2VA: 170, I2VA: 182, FL2VA: 196 }))
      assert.equal(system.includes('line-' + line + '!'), name === mode);
    const template = sceneTemplate(params);
    const fields = template.match(/^[a-z_]+:/gm);
    assert.equal(fields.length, mode === 'Ref2VA' ? 6 : 3);
    if (mode === 'T2VA') assert(template.startsWith('integrated_multimodal_description:'));
    if (mode === 'I2VA') assert(system.includes('line-19!'));
    if (mode === 'FL2VA') assert(template.includes('5.17-second mark'));
    const input = template.replace('[Shot 1] \n', '[Shot 1] 猫\n');
    assert.equal(
      await translateScene(input, async (text) => {
        assert.equal(text, '猫');
        return 'cat';
      }),
      input.replace('猫', 'cat'),
    );
  }
  await assert.rejects(autoPrompt('.', { mode: '../user' }), /Mode/);
});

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

test('MP4 META includes both tabs only for jobs generated from LLM output', async () => {
  const job = {
    ...metadataJob,
    draft: { original: 'private', output: metadataJob.prompt, useLlm: true, source: 'old input' },
  };
  const read = async (j) => readMetadata(await embedMetadata(mp4(), j));
  const saved = await read(job);
  assert.equal(saved.embedDraft, true);
  assert.equal(saved.draft.original, 'private');
  assert.equal(saved.draft.output, job.prompt);
  assert.equal(saved.draft.useLlm, true);
  assert(!JSON.stringify(saved).includes('old input'));
  const video = await embedMetadata(mp4(), {
    ...job,
    prompt: job.draft.original,
    embedDraft: true,
    draft: { ...job.draft, output: 'unrelated output', useLlm: false },
  });
  assert(!(await video.text()).includes('unrelated output'));
  const original = await readMetadata(video);
  assert.equal(original.prompt, job.draft.original);
  assert.equal(original.draft, undefined);
  assert.equal(original.embedDraft, undefined);
  assert.equal((await read(metadataJob)).draft, undefined);
});

test('local llama lifecycle, device selection, language prompts, interruption and idle release', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-llm-'));
  const models = path.join(root, 'user', 'tela-data', 'models', 'llm');
  await fs.mkdir(path.join(root, 'user'));
  await fs.mkdir(models, { recursive: true });
  await fs.writeFile(path.join(models, '日本語 model & 1.gguf'), '');
  const starts = [],
    calls = [],
    devices = [];
  let hang = false;
  function launch(exe, args, options) {
    assert.equal(options.shell, false);
    assert.ok(options.env.LLAMA_API_KEY && !args.includes(options.env.LLAMA_API_KEY));
    assert.equal(args[args.indexOf('-m') + 1], path.join(models, '日本語 model & 1.gguf'));
    starts.push(args);
    const arg = (name) => args[args.indexOf(name) + 1];
    const proc = new EventEmitter();
    proc.stderr = new EventEmitter();
    const server = http.createServer(async (req, res) => {
      if (req.url === '/health') return res.end('{}');
      assert.equal(req.headers.authorization, 'Bearer ' + options.env.LLAMA_API_KEY);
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
  assert.deepEqual(llm.config().roots, [path.join('user', 'tela-data', 'models', 'llm')]);
  const [model] = await llm.list(llm.config().roots);
  const config = { ...llm.config(), model };
  await assert.rejects(llm.save({ ...config, model: path.join(root, 'other.gguf') }), /GGUF/);
  await assert.rejects(llm.save({ ...config, timeout: -1 }), /Timeout/);
  await assert.rejects(llm.save({ ...config, contextSize: -1 }), /Context Size/);
  await llm.save(config);
  assert.equal(starts.length, 0);
  assert.equal((await llm.run('猫')).output, 'Translated');
  assert(calls[0].prompt.includes('<|plamo:msg|>猫'));
  await llm.run('犬');
  assert.equal(starts.length, 1);
  assert(starts[0].includes('none'));
  const contextArg = (args) => args[args.indexOf('-c') + 1];
  assert.equal(contextArg(starts[0]), '8192');
  const chat = { ...config, device: 'CUDA', mode: 'chat', systemPrompt: 'system', timeout: 1 };
  delete chat.promptSource;
  delete chat.contextSize;
  assert.equal((await llm.save(chat)).promptSource, 'custom');
  assert.equal((await llm.run('input')).output, 'Expanded');
  assert.equal(starts.length, 2);
  assert(starts[1].includes('CUDA0'));
  assert.equal(contextArg(starts[1]), '32768');
  assert.equal(calls.at(-1).max_tokens, 8192);
  assert.deepEqual(devices, ['CPU', 'CPU', 'CUDA']);
  assert.deepEqual(calls.at(-1).messages, [
    { role: 'system', content: 'system' },
    { role: 'user', content: 'input' },
  ]);
  const folder = path.join(root, 'LLM/system_prompt');
  await fs.mkdir(folder, { recursive: true });
  await llm.save({ ...chat, promptSource: 'auto' });
  for (const mode of ['T2VA', 'I2VA', 'I2VA']) {
    const text = 'version ' + calls.length;
    await fs.writeFile(path.join(folder, mode + '.txt'), text + ' {{mode}}');
    assert.equal(await llm.preview({ mode }), text + ' ' + mode);
    await llm.run('input', { mode });
    assert.equal(calls.at(-1).messages[0].content, text + ' ' + mode);
  }
  assert.equal(starts.length, 2);
  assert.equal(llm.config().systemPrompt, 'system');
  await llm.save({
    ...chat,
    contextSize: 16384,
    promptSource: 'custom',
    systemPrompt: 'fixed {{frames}}',
  });
  await llm.run('input', { mode: 'Ref2VA', frames: 124 });
  assert.equal(starts.length, 3);
  assert.equal(contextArg(starts[2]), '16384');
  assert.equal(calls.at(-1).max_tokens, 4096);
  assert.equal(calls.at(-1).messages[0].content, 'fixed 124');
  await wait(1100);
  assert(!llm.status().running);
  await llm.save({ ...chat, promptSource: 'auto' });
  await assert.rejects(llm.run('input', { mode: 'Ref2VA' }), /Ref2VA.txt/);
  await llm.save({ ...config, timeout: 0 });
  await llm.run('森');
  assert(!llm.status().running);
  hang = true;
  const expected = calls.length + 1;
  const pending = llm.run('風');
  await assert.rejects(llm.run('別'), /処理中/);
  for (let n = 0; n < 100 && calls.length < expected; n++) await wait(20);
  assert.equal(calls.length, expected);
  const cancelled = assert.rejects(pending, /中止/);
  await llm.stop();
  await cancelled;
  assert(!llm.status().running);
  assert(!llm.status().busy);
});
test('bounded scans share depth, skip denied GGUF subtrees and reject recursive drive roots', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-scan-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const llm = await createLlm(root, {});
  await assert.rejects(llm.list([path.parse(root).root]), /ドライブ/);
  const nested = path.join(root, ...Array(12).fill('d'));
  await fs.mkdir(path.join(nested, 'too-deep'), { recursive: true });
  await fs.mkdir(path.join(root, 'denied'));
  for (const dir of [nested, path.join(nested, 'too-deep')]) {
    await fs.writeFile(path.join(dir, 'model.gguf'), '');
    await fs.writeFile(path.join(dir, 'model.safetensors'), '');
  }
  assert.equal((await scanSafetensors(root)).length, 1);
  const opendir = fs.opendir;
  t.mock.method(fs, 'opendir', async (dir) => {
    if (path.basename(dir) === 'denied') throw Object.assign(Error('test'), { code: 'EACCES' });
    return opendir(dir);
  });
  assert.deepEqual(await llm.list([root]), [await fs.realpath(path.join(nested, 'model.gguf'))]);
  assert.equal(scanBudget().remaining, 20000);
  await assert.rejects(async () => {
    for await (const entry of directoryEntries(root, { remaining: 1 })) assert.ok(entry.name);
  }, /2万/);
});
