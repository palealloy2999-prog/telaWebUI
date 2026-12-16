import { InputError } from '../shared/input-error.mjs';
import { readJson } from './json-store.mjs';
import { scanBudget, walkModels } from './scan.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as wait } from 'node:timers/promises';
import { inside, atomicJson, defaultModelRoot } from './core.mjs';

const defaults = {
  roots: [path.join(defaultModelRoot, 'llm')],
  model: '',
  mode: 'plamo',
  device: 'CPU',
  timeout: 300,
  contextSize: 32768,
  promptSource: 'auto',
  imageSystemPrompt:
    'Write a concise English prompt for a single still image. Preserve picture tags and quoted text. Return only the prompt.',
  systemPrompt:
    'Translate the scene prompt into English. Return only the resulting prompt. Preserve all section headings, line breaks, <Picture N>, <Audio N>, <Video N> and || separators. For <d>[language]dialogue</d>, preserve the markup and write only the dialogue in the indicated language. Leave unknown tags unchanged.',
};
function validate(c) {
  const contextSize = c?.contextSize ?? defaults.contextSize;
  if (![16384, 32768, 65536, 131072].includes(contextSize))
    throw new InputError('Context Size の設定を確認してください');
  const promptSource =
    c?.promptSource === undefined
      ? c?.mode === 'plamo' && c.systemPrompt === defaults.systemPrompt
        ? 'auto'
        : 'custom'
      : c.promptSource;
  if (
    !['auto', 'custom'].includes(promptSource) ||
    !Array.isArray(c?.roots) ||
    !c.roots.length ||
    c.roots.length > 16 ||
    c.roots.some((r) => typeof r !== 'string' || !r.trim() || /^[\\/]{2}/.test(r.trim())) ||
    typeof c.model !== 'string' ||
    typeof c.systemPrompt !== 'string' ||
    (c.imageSystemPrompt !== undefined && typeof c.imageSystemPrompt !== 'string') ||
    !['plamo', 'chat'].includes(c.mode) ||
    !['CPU', 'CUDA'].includes(c.device) ||
    !Number.isInteger(c.timeout) ||
    c.timeout < 0 ||
    c.timeout > 86400
  )
    throw new InputError('LLM設定を確認してください（Timeout は0～86400秒）');
  return {
    ...Object.fromEntries(Object.keys(defaults).map((k) => [k, c[k]])),
    promptSource,
    contextSize,
  };
}

function contextLength(config) {
  return config.mode === 'chat' ? config.contextSize : 8192;
}

function expandPrompt(template, context = {}) {
  return template.replace(
    /\{\{(mode|duration|frames|width|height|aspect_ratio|audio|references)\}\}/g,
    (token, key) => {
      const value = context[key];
      return typeof value === 'string' || Number.isFinite(value) ? String(value) : token;
    },
  );
}

export async function autoPrompt(root, context) {
  const mode = context?.mode;
  if (!['T2VA', 'I2VA', 'FL2VA', 'Ref2VA', 'Image'].includes(mode))
    throw new InputError('生成設定のModeを確認してください');
  const relative = `LLM/system_prompt/${mode}.txt`;
  const file = path.join(root, relative);
  let template;
  try {
    const real = await fs.realpath(file);
    if (!inside(path.dirname(file), real)) throw new Error();
    template = (await fs.readFile(real, 'utf8')).trim();
  } catch {
    throw new InputError(
      relative + ' を読み込めません。READMEの手順5でAutoを準備するか、Customを選択してください',
    );
  }
  if (!template) throw new InputError(relative + ' が空です');
  return expandPrompt(template, context);
}
async function models(root, roots) {
  const files = new Set();
  const budget = scanBudget();
  for (const r of new Set(roots)) {
    let base;
    try {
      base = await fs.realpath(path.resolve(root, r));
    } catch (error) {
      if (['EACCES', 'EPERM'].includes(error.code)) continue;
      throw error;
    }
    await walkModels(
      base,
      async (file, name) => {
        if (!/\.gguf$/i.test(name) || /^mmproj/i.test(name)) return;
        const real = await fs.realpath(file);
        if (inside(base, real)) files.add(real);
      },
      { budget, skipDenied: true },
    );
  }
  return [...files].sort();
}

const languages = new Set(
  'ja en zh-hans zh-hant ko ar az be bg bn ca ceb de es et eu fa fr gu he hi hr hu hy id it jv ka kk km lt lv ml mr ms my ne nl pa pl ru si sk sl sr sw ta te th tl ur uz vi'.split(
    ' ',
  ),
);
const headings =
  /^(\s*(?:integrated_multimodal_description|subject_definitions|summary|retention_analysis|detailed_description|overall_soundscape|non_diegetic_music):)/i;
export async function translateScene(source, translate) {
  if (source.includes('<|plamo:')) throw new InputError('PLaMoの制御トークンは入力できません');
  async function part(text, target) {
    const core = text.trim();
    if (
      /^How the reference pictures align with the target video — Picture 1 .*mark of the target video\.$/.test(
        core,
      )
    )
      return text;
    if (!core || !/\p{L}/u.test(core) || !languages.has(target)) return text;
    const jp = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u.test(core);
    if (
      (target === 'ja' && jp && !/[a-z]/i.test(core)) ||
      (target === 'en' && !/[^\p{ASCII}]/u.test(core))
    )
      return text;
    const result = await translate(core, target);
    return text.replace(core, () => result);
  }
  let output = '';
  const tokens =
    /(<d>\[[^\]\r\n]*\][\s\S]*?<\/d>|"(?:\\.|[^"\\])*"|<(?:Picture|Audio|Video|Subject) \d+>|\[Shot \d+\]|\|\||\r?\n)/gi;
  const pieces = source.split(tokens);
  for (const [i, chunk] of pieces.entries()) {
    if (i % 2 === 0) {
      const head = chunk.match(headings)?.[0] || '';
      output += head + (await part(chunk.slice(head.length), 'en'));
    } else {
      const match = chunk.match(/^(<d>\[([^\]]*)\])([\s\S]*?)(<\/d>)$/i);
      if (!match) {
        output += chunk;
        continue;
      }
      const lang = match[2].trim().toLowerCase();
      const target = lang === 'japanese' ? 'ja' : lang === 'english' ? 'en' : lang;
      output += match[1] + (await part(match[3], target)) + match[4];
    }
  }
  return output;
}
async function infer(c, input, send) {
  if (c.mode === 'chat') {
    const messages = [{ role: 'user', content: input }];
    if (c.systemPrompt.trim()) messages.unshift({ role: 'system', content: c.systemPrompt });
    const response = await send('/v1/chat/completions', {
      model: 'local',
      messages,
      max_tokens: Math.min(8192, c.contextSize / 4),
      chat_template_kwargs: { enable_thinking: false },
    });
    const choice = response.choices?.[0];
    if (choice?.finish_reason === 'length') throw new Error('LLM出力が長すぎます');
    const content = choice?.message?.content?.trim();
    if (!content) throw new Error('LLMの応答が空です');
    return content;
  }
  return translateScene(input, async (text, lang) => {
    const prompt =
      '<|plamo:tag|>dataset<|plamo:msg|>translation<|plamo:tag|>input<|plamo:msg|>' +
      text +
      '<|plamo:tag|>output<|plamo:key|>lang<|plamo:val|>' +
      lang +
      '<|plamo:msg|>';
    const response = await send('/completion', {
      prompt,
      temperature: 0,
      n_predict: 2048,
      stop: ['<|plamo:tag|>', '<|plamo:bos|>'],
    });
    if (response.truncated || response.stopped_limit || response.stop_type === 'limit')
      throw new Error('翻訳が長すぎます');
    const result = response.content?.trim();
    if (!result) throw new Error('翻訳結果が空です');
    return result;
  });
}
async function localPort() {
  const socket = net.createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

export async function createLlm(
  root,
  { beforeRun, log = console.warn, launch = spawn, modelRoot = () => defaultModelRoot },
) {
  const file = path.join(root, 'user', 'llm.config.json');
  let config = defaults;
  try {
    config = (await readJson(file, { log, validate })) ?? defaults;
  } catch (error) {
    log('LLM設定を読み込めないため未設定で続行します: ' + (error.code ?? 'read error'));
  }
  let engine, controller, timer, stopping;
  function unload() {
    clearTimeout(timer);
    if (stopping) return stopping;
    const current = engine;
    if (!current) return Promise.resolve();
    stopping = (async () => {
      current.proc.kill();
      await Promise.race([
        current.closed,
        wait(10000, null, { ref: false }).then(() => {
          throw new Error('llamaの停止を確認できません');
        }),
      ]);
    })().finally(() => {
      stopping = undefined;
    });
    return stopping;
  }
  async function stop() {
    controller?.abort();
    await unload();
  }
  async function start(c, signal) {
    const port = await localPort();
    const exe = path.join(root, 'runtime', 'llama', c.device.toLowerCase(), 'llama-server.exe');
    if (launch === spawn)
      await fs.access(exe).catch(() => {
        throw new InputError(
          'llama-server.exe がありません。runtime/llama の配置を確認してください',
        );
      });
    signal.throwIfAborted();
    const key = randomUUID();
    const args = [
      '-m',
      c.model,
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--alias',
      'local',
      '--no-ui',
      '--offline',
      '--no-mmproj',
      '--jinja',
      '-np',
      '1',
      '-c',
      String(contextLength(c)),
      '--fit',
      'off',
      '--device',
      c.device === 'CPU' ? 'none' : 'CUDA0',
      '-ngl',
      c.device === 'CPU' ? '0' : '999',
    ];
    const proc = launch(exe, args, {
      windowsHide: true,
      cwd: path.dirname(exe),
      env: { ...process.env, LLAMA_API_KEY: key },
      shell: false,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let failure = '';
    const item = { proc, url: 'http://127.0.0.1:' + port, key, config: c };
    engine = item;
    proc.stderr.on('data', (chunk) => {
      if (!item.ready) failure = (failure + chunk).replaceAll(key, '[redacted]').slice(-1000);
    });
    proc.on('error', (err) => {
      failure = err.message;
    });
    item.closed = new Promise((resolve) =>
      proc.once('close', () => {
        if (engine === item) engine = undefined;
        resolve();
      }),
    );
    const deadline = Date.now() + 180000;
    while (Date.now() < deadline) {
      signal.throwIfAborted();
      if (engine !== item) throw new Error('llama起動失敗: ' + failure.slice(-420));
      const res = await fetch(item.url + '/health', {
        signal: AbortSignal.any([signal, AbortSignal.timeout(1500)]),
      }).catch(() => null);
      if (res?.ok) {
        item.ready = true;
        return item;
      }
      await wait(200, undefined, { signal });
    }
    throw new Error('llamaの起動がタイムアウトしました');
  }
  async function run(input, context) {
    if (controller || stopping) throw new InputError('LLMは処理中です');
    if (typeof input !== 'string' || !input.trim()) throw new InputError('ユーザー入力が空です');
    const c = { ...config };
    if (!c.model) throw new InputError('設定画面でLLMモデルを選択してください');
    clearTimeout(timer);
    controller = new AbortController();
    const { signal } = controller;
    try {
      if (c.mode === 'chat')
        c.systemPrompt =
          c.promptSource === 'auto'
            ? await autoPrompt(root, context)
            : expandPrompt(
                context?.mode === 'Image'
                  ? (c.imageSystemPrompt ?? defaults.imageSystemPrompt)
                  : c.systemPrompt,
                context,
              );
      if (
        engine &&
        (engine.config.model !== c.model ||
          engine.config.device !== c.device ||
          contextLength(engine.config) !== contextLength(c))
      )
        await unload();
      if (!engine) {
        const selected = await fs.realpath(c.model);
        const bases = await Promise.all(c.roots.map((r) => fs.realpath(path.resolve(root, r))));
        if (
          !/\.gguf$/i.test(selected) ||
          !bases.some((base) => inside(base, selected)) ||
          !(await fs.stat(selected)).isFile()
        )
          throw new InputError('指定したモデルフォルダ内のGGUFを選択してください');
      }
      signal.throwIfAborted();
      await beforeRun(c);
      signal.throwIfAborted();
      const item = engine || (await start(c, signal));
      const output = await infer(c, input, async (route, data) => {
        signal.throwIfAborted();
        if (item !== engine) throw new Error('llamaが停止しました');
        const response = await fetch(item.url + route, {
          method: 'POST',
          redirect: 'error',
          signal,
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + item.key },
          body: JSON.stringify(data),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error?.message || 'LLMの推論に失敗しました');
        return result;
      });
      signal.throwIfAborted();
      if (!c.timeout) await unload();
      else timer = setTimeout(() => void unload().catch(() => {}), c.timeout * 1000).unref();
      return { output };
    } catch (e) {
      await unload();
      if (signal.aborted) throw new InputError('LLM実行を中止しました');
      throw e;
    } finally {
      controller = undefined;
    }
  }
  return {
    preview: (context) => autoPrompt(root, context),
    run,
    stop,
    status: () => ({
      busy: !!controller || !!stopping,
      running: !!engine,
      configured: !!config.model,
    }),
    config: () =>
      config === defaults ? { ...defaults, roots: [path.join(modelRoot(), 'llm')] } : config,
    async list(roots) {
      try {
        return await models(root, validate({ ...defaults, roots }).roots);
      } catch (error) {
        if (
          error.code === 'ENOENT' &&
          config === defaults &&
          roots.length === 1 &&
          roots[0] === path.join(modelRoot(), 'llm')
        )
          return [];
        throw error;
      }
    },
    async save(value) {
      const next = validate(value);
      if (next.model && !(await models(root, next.roots)).includes(next.model))
        throw new InputError('指定フォルダのGGUFを選択してください');
      await atomicJson(file, next);
      config = next;
      return config;
    },
  };
}
