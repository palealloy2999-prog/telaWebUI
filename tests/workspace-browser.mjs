import { createHash } from 'node:crypto';
import { mp4, metadataJob } from './fixtures/mp4.mjs';
import { embedMetadata } from '../shared/mp4-metadata.mjs';
import { createLauncher } from '../launcher/server.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'tela-image-ui-'));
async function port() {
  const s = http.createServer();
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  const p = s.address().port;
  await new Promise((resolve) => s.close(resolve));
  return p;
}
const config = {
  telaPath: process.execPath,
  webPort: await port(),
  telaPort: await port(),
  comfyModels: path.join(root, 'models'),
  defaultPreset: 'ref2va-int8',
  readyTimeoutMs: 10000,
  folderSources: {},
  imageSaveDirectory: 'images',
};
for (const f of ['dist', 'defaults', 'webui/src/locales'])
  await fs.cp(f, path.join(root, f), { recursive: true });
await fs.writeFile(path.join(root, 'launcher.config.json'), JSON.stringify(config));
const pf = path.join(root, 'defaults/presets/minimax-h3-image-int8.json');
const p = JSON.parse(await fs.readFile(pf));
p.quant.dit = 'int8';
p.textEncoder = '';
await fs.writeFile(pf, JSON.stringify(p));
await fs.mkdir(path.join(root, 'models', 'diffusion_models'), { recursive: true });
await fs.writeFile(path.join(root, 'models', 'diffusion_models', p.checkpoint), 'stub');
await fs.mkdir(path.join(root, 'models', 'loras'), { recursive: true });
await fs.writeFile(path.join(root, 'models', 'loras', 'sample.safetensors'), 'stub');
await fs.mkdir(path.join(root, 'models', 'vae'), { recursive: true });
await fs.writeFile(path.join(root, 'models', 'vae', 'decoder.safetensors'), 'stub');
const video = { ...p, name: 'ref2va-int8', label: 'test', type: 'video' };
await fs.writeFile(path.join(root, 'defaults/presets/ref2va-int8.json'), JSON.stringify(video));
await fs.mkdir(path.join(root, 'user'), { recursive: true });
await fs.writeFile(
  path.join(root, 'user', 'generation.json'),
  JSON.stringify({
    version: 1,
    prompt: 't2vacase',
    params: {
      mode: 'T2VA',
      size: '1408x1408',
      frames: 124,
      durationS: 5,
      spark: true,
      promptNeg: 'videoneg',
      advanced: { shift: '6/3' },
      audio: 'generate',
      seed: 41,
      seedMode: 'increment',
      cfg: 5,
      steps: 8,
      sampler: 'lcm',
      aspectRatio: '1:1',
      megapixels: 2,
    },
    preset: video,
    refs: [],
  }),
);
await fs.writeFile(
  path.join(root, 'user', 'preferences.json'),
  JSON.stringify({ autoSave: false, language: 'ja' }),
);
const picture = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const storageKey = createHash('sha256').update(picture).digest('hex');
await fs.mkdir(path.join(root, 'user', 'references'));
await fs.writeFile(path.join(root, 'user', 'references', storageKey + '.bin'), picture);
await fs.writeFile(
  path.join(root, 'user', 'image-generation.json'),
  JSON.stringify({
    version: 1,
    prompt: 'imagecase',
    params: {
      mode: 'Image',
      size: '2016x2016',
      frames: 1,
      advanced: { shift: '3' },
      audio: 'none',
      spark: false,
      promptNeg: 'imageneg',
      seed: 77,
      seedMode: 'fix',
      cfg: 1,
      sampler: 'euler',
      aspectRatio: '1:1',
      megapixels: 4,
    },
    preset: p,
    refs: [
      {
        id: 'preview',
        name: 'retained.png',
        kind: 'picture',
        type: 'image/png',
        enabled: false,
        lastModified: 1,
        storageKey,
      },
    ],
  }),
);
// A migrated workspace with no remaining presets and more than five legacy jobs.
await fs.rename(
  path.join(root, 'launcher.config.json'),
  path.join(root, 'user', 'launcher.config.json'),
);
await fs.writeFile(path.join(root, 'user', '.schema'), JSON.stringify({ version: 1 }));
await fs.writeFile(
  path.join(root, 'user', 'history-limits.json'),
  JSON.stringify({ video: 10, image: 5 }),
);
await fs.writeFile(
  path.join(root, 'user', 'history.json'),
  JSON.stringify(
    Array.from({ length: 10 }, (_, index) => ({
      ...metadataJob,
      localId: 'legacy-' + index,
      createdAt: 100 - index,
      status: 'completed',
      managed: false,
      refs: [],
      preset: video,
    })),
  ),
);
const dist = path.join(root, 'dist');
await fs.appendFile(path.join(dist, 'index.html'), '<script src="/smoke.js"></script>');
// Injected into the isolated build only, using normal UI controls and same-origin requests.
const missingRef = await embedMetadata(mp4(), {
  ...metadataJob,
  prompt: 'restored case',
  params: { ...metadataJob.params, mode: 'Ref2VA', seed: 999 },
});
await fs.writeFile(path.join(dist, 'sample.mp4'), new Uint8Array(await missingRef.arrayBuffer()));
async function exerciseWorkspace() {
  const find = (s) =>
    [
      ...document.querySelectorAll(s === 'Run' ? '.generate-actions button' : 'header nav button'),
    ].find((b) => b.offsetWidth && !b.disabled && b.textContent.trim() === s);
  const wait = async (f, name) => {
    for (let i = 0; i < 160; i++) {
      if (f()) return f();
      await new Promise((r) => setTimeout(r, 100));
    }
    throw Error(name + ' ' + document.body.innerText.slice(750, 1530));
  };
  try {
    const tab = async (name) => {
      (await wait(() => find(name), name)).click();
      await new Promise((r) => setTimeout(r, 130));
    };
    await wait(() => find('Video'), 'load');
    if (!sessionStorage.test) {
      const advanced = (name) => document.querySelector('details [name="' + name + '"]');
      await wait(() => advanced('crf'), 'video advanced fields');
      if (
        advanced('crf').type !== 'number' ||
        advanced('crf').max !== '51' ||
        advanced('denoise').step !== 'any' ||
        advanced('spark-warmup').step !== 'any' ||
        advanced('shift').type !== 'text' ||
        advanced('window-rope').type !== 'select-one'
      )
        throw Error('advanced field types');
      const cache = advanced('ref-cache');
      const advancedPanel = cache.closest('details');
      advancedPanel.open = true;
      const help = cache.closest('label').querySelector('.field-help').parentElement;
      help.focus();
      await wait(
        () => document.querySelector('[role="tooltip"]')?.textContent.includes('dna:3'),
        'cache help',
      );
      help.blur();
      advancedPanel.open = false;
      const selectCache = (value) => {
        cache.value = value;
        cache.dispatchEvent(new Event('change', { bubbles: true }));
      };
      selectCache('dna');
      selectCache(':custom');
      const manual = await wait(() => cache.closest('label').nextElementSibling, 'manual cache');
      if (manual.value !== 'dna') throw Error('lost cache mode');
      selectCache('');
      if (cache.value || cache.closest('label').nextElementSibling) throw Error('unset cache');
      const real = window.fetch;
      const referenceReads = () =>
        performance
          .getEntriesByType('resource')
          .filter((e) => e.name.includes('/launcher/references/')).length;
      let logReads = 0;
      let polls = 0;
      let previewReads = 0;
      let mismatchRead = false;
      let releasePreview;
      const oldPreview = new Promise((resolve) => (releasePreview = resolve));
      let release,
        received = false;
      const hold = new Promise((resolve) => (release = resolve));
      window.fetch = async (...args) => {
        if (String(args[0]).includes('/launcher/logs')) logReads++;
        if (String(args[0]).includes('/launcher/jobs?since=')) polls++;
        const isPreview = String(args[0]).endsWith('/vid_00000001_abcdef01/preview');
        if (isPreview && ++previewReads === 1) {
          // Force a stale 404 to arrive after a tab round-trip and a successful GET.
          await oldPreview;
          return new Response(null, { status: 404 });
        }
        const response = await real(...args);
        if (isPreview && previewReads === 2) {
          // The native worker published another strip between status and PNG reads.
          const headers = new Headers(response.headers);
          headers.set('X-Tela-Preview-Seq', '42');
          const mismatch = new Response(response.body, { headers });
          const blob = mismatch.blob.bind(mismatch);
          mismatch.blob = async () => {
            const image = await blob();
            mismatchRead = true;
            return image;
          };
          return mismatch;
        }
        if (String(args[0]).endsWith('/launcher/jobs') && args[1]?.method === 'POST') {
          received = true;
          await hold;
        }
        return response;
      };
      const jobs = async () => await (await real('/launcher/jobs')).json();
      await wait(
        () => document.querySelector('.history h2 .counter')?.textContent === '10',
        'retained history',
      );
      await tab('Settings');
      const restoreDefaults = await wait(
        () =>
          [...document.querySelectorAll('.preset-settings button')].find(
            (b) => b.textContent === '付属プリセットを復元',
          ),
        'empty preset recovery',
      );
      restoreDefaults.click();
      await wait(() => !restoreDefaults.isConnected, 'bundled presets restored');
      const panel = document.querySelector('.preset-settings section');
      const button = (title) =>
        [...panel.querySelectorAll('button')].find(
          (b) => b.textContent.trim() === title && !b.disabled,
        );
      const combo = panel.querySelector('input[role=combobox]');
      const source = combo.value;
      const initialRows = panel.querySelectorAll('.lora-row').length;
      (await wait(() => button('複製'), 'duplicate preset')).click();
      await wait(
        () => combo.value === source + 'のコピー' && document.activeElement === combo,
        'duplicate name and focus',
      );
      const copyName = combo.value;
      const vaeField = (id) =>
        panel.querySelector('select[aria-labelledby="video-vae-' + id + '"]');
      const chooseVae = (id, value) => {
        const field = vaeField(id);
        field.value = value;
        field.dispatchEvent(new Event('change', { bubbles: true }));
      };
      if (vaeField('heading').options[0].textContent !== '個別指定') throw Error('VAE choices');
      chooseVae('heading', ':split');
      await wait(() => vaeField('decoder'), 'split VAE');
      chooseVae('heading', '');
      if (vaeField('encoder') || vaeField('decoder')) throw Error('common VAE');
      chooseVae('heading', ':split');
      await wait(
        () => vaeField('decoder')?.querySelector('option[value="decoder.safetensors"]'),
        'decoder model',
      );
      chooseVae('decoder', 'decoder.safetensors');
      button('＋ LoRAを追加').click();
      const row = await wait(() => panel.querySelectorAll('.lora-row')[initialRows], 'LoRA editor');
      const select = row.querySelector('select');
      await wait(
        () => [...select.options].some((o) => o.value === 'sample.safetensors'),
        'LoRA option',
      );
      select.value = 'sample.safetensors';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      const strength = row.querySelector('input');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(
        strength,
        '0.75',
      );
      strength.dispatchEvent(new Event('input', { bubbles: true }));
      const save = await wait(() => button('保存'), 'preset save');
      save.click();
      await wait(() => button('複製') && save.disabled, 'preset saved');
      const presets = await (await real('/launcher/presets')).json();
      const copy = presets.find((p) => p.label === copyName);
      if (
        copy.videoVae ||
        copy.videoVaeSplit?.encoder !== '' ||
        copy.videoVaeSplit.decoder !== 'decoder.safetensors'
      )
        throw Error('split VAE persistence');
      if (
        copy?.loras[initialRows]?.file !== 'sample.safetensors' ||
        copy.loras[initialRows].strength !== 0.75 ||
        presets.find((p) => p.label === source).loras.length !== initialRows
      )
        throw Error('LoRA copy changed source or failed to persist');
      const folder = await wait(
        () => document.querySelector('input[aria-labelledby="upModels"]'),
        'upscale folder',
      );
      const saveFolders = folder.closest('section').querySelector('button.primary');
      const initialFolder = folder.value;
      if (!saveFolders.disabled) throw Error('unchanged upscale save enabled');
      const editFolder = (value) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(
          folder,
          value,
        );
        folder.dispatchEvent(new Event('input', { bubbles: true }));
      };
      editFolder(initialFolder + '-edited');
      await wait(() => !saveFolders.disabled, 'upscale changed');
      editFolder(initialFolder);
      await wait(() => saveFolders.disabled, 'upscale reverted');
      const cleanup = await wait(
        () =>
          [...document.querySelectorAll('button')].find(
            (b) => b.textContent.trim() === '未使用の参照を削除' && !b.disabled,
          ),
        'reference cleanup',
      );
      const confirm = window.confirm;
      let question = '';
      window.confirm = (text) => {
        question = text;
        return false;
      };
      cleanup.click();
      window.confirm = confirm;
      if (!question.includes('10分')) throw Error('reference cleanup confirmation');
      await tab('Video');
      await tab('Run');
      await wait(() => received, 'job response');
      if (find('Image')) throw Error('tab lock lost during submit');
      await tab('Settings');
      release();
      if (referenceReads()) throw Error('inactive image workspace fetched media');
      await tab('Image');
      await wait(() => referenceReads() === 1, 'deferred image reference');
      const done = async (n) => {
        for (let i = 0; i < 180; i++) {
          const list = await jobs();
          if (list.some((j) => j.status === 'failed'))
            throw Error(JSON.stringify(list.map((j) => j.error)));
          if (list.filter((j) => j.status === 'completed').length === n) return list;
          await new Promise((r) => setTimeout(r, 100));
        }
        throw Error('jobs timeout');
      };
      if (document.querySelector('.video-preview')) throw Error('image workspace preview');
      await tab('Video');
      await wait(() => previewReads === 1, 'first preview');
      const stage = () => document.querySelector('.current-jobs .video-stage');
      const height = stage().offsetHeight;
      const placeholder = stage().querySelector('.preview-placeholder');
      if (!height || !placeholder?.offsetWidth || placeholder.textContent !== 'VIDEO PREVIEW')
        throw Error('missing video placeholder');
      await tab('Image');
      if (document.querySelector('.video-preview')) throw Error('preview leaked into image');
      await tab('Video');
      await wait(() => mismatchRead, 'mismatched preview received');
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (stage().querySelector('.video-preview')) throw Error('mismatched preview displayed');
      await tab('Image');
      await tab('Video');
      await wait(
        () => document.querySelector('.video-preview small')?.textContent.endsWith('linear)'),
        'linear preview',
      );
      releasePreview();
      await new Promise((resolve) => setTimeout(resolve, 100));
      const strip = document.querySelector('.video-preview img');
      if (!strip || strip.style.width !== '300%') throw Error('stale preview replaced the strip');
      if (
        stage().offsetHeight !== height ||
        stage().querySelector('.preview-placeholder').offsetWidth
      )
        throw Error('preview resized video area');
      const previewPlayer = stage().querySelector('.preview-strip');
      const animation = previewPlayer.getAnimations()[0];
      if (animation.effect.getTiming().duration !== 3000) throw Error('linear fps');
      animation.pause();
      const checkFrame = (motion, time, index, count) => {
        motion.pause();
        motion.currentTime = time;
        const dx = new DOMMatrix(getComputedStyle(strip).transform).m41;
        if (Math.abs(dx + (index - 1) * strip.parentElement.getBoundingClientRect().width) > 1)
          throw Error('preview frame offset');
        const label = previewPlayer.querySelector('.preview-position');
        const counter = getComputedStyle(label.querySelector('span'), '::before').counterReset;
        const frame = 1 + Math.round(((index - 1) * 123) / (count - 1));
        if (label.textContent.trim() !== '/ 124 f' || counter !== 'preview-frame ' + frame)
          throw Error('preview counter ' + counter);
        const bar = getComputedStyle(previewPlayer.querySelector('.preview-timeline'), '::before');
        if (Math.abs(new DOMMatrix(bar.transform).m11 - frame / 124) > 0.001)
          throw Error('preview timeline');
      };
      checkFrame(animation, 0, 1, 3);
      checkFrame(animation, 1100, 2, 3);
      checkFrame(animation, 2100, 3, 3);
      checkFrame(animation, 3000, 1, 3);
      await wait(() => strip.style.width === '600%', 'VAE preview');
      if (previewPlayer.querySelector('small:not(.preview-position)')) throw Error('VAE label');
      const vae = previewPlayer.getAnimations()[0];
      const count = 6;
      for (let i = 0; i < count; i++)
        checkFrame(vae, ((i + 0.5) * vae.effect.getTiming().duration) / count, i + 1, count);
      const stack = await wait(
        () => document.querySelector('.preview-sequence'),
        'official preview',
      );
      if (stage().querySelector('.preview-timeline, .preview-position'))
        throw Error('stale timeline');
      if (stack.textContent.trim() || stack.getAnimations({ subtree: true }).length)
        throw Error('unexpected step label or single PNG animation');
      await wait(() => stack.querySelectorAll('img').length === 2, 'two buffered PNGs');
      const images = [...stack.querySelectorAll('img')];
      const urls = images.map((img) => img.src);
      const loops = images.map((img) => img.getAnimations()[0]);
      for (const loop of loops) {
        if (!loop || loop.effect.getTiming().duration !== 500) throw Error('preview loop speed');
        loop.pause();
      }
      for (const time of [0, 249, 250, 499, 500]) {
        loops.forEach((loop) => {
          loop.currentTime = time;
        });
        images.forEach((img, index) => {
          const style = getComputedStyle(img);
          const rect = img.getBoundingClientRect();
          const box = stage().getBoundingClientRect();
          if (
            style.transform !== 'none' ||
            rect.left !== box.left ||
            rect.top !== box.top ||
            rect.width !== box.width ||
            rect.height !== box.height
          )
            throw Error('preview shifted');
          if (Number(style.opacity) !== Number(index === Math.floor(time / 250) % 2))
            throw Error('preview visibility');
        });
      }
      await done(1);
      if (previewReads !== 6) throw Error('preview revision count ' + previewReads);
      await wait(
        () =>
          !document.querySelector('.video-preview') &&
          document.querySelector('.current-jobs video'),
        'MP4 switch',
      );
      const player = stage().querySelector('video');
      await wait(() => player.readyState >= 1, 'temporary video metadata');
      if (!player.currentSrc.includes('/launcher/temporary-videos/'))
        throw Error('wrong playback source');
      const partial = await real(player.currentSrc, { headers: { Range: 'bytes=0-3' } });
      if (partial.status !== 206 || (await partial.arrayBuffer()).byteLength !== 4)
        throw Error('temporary range');
      sessionStorage.temporary = player.currentSrc;
      if (loops.some((loop) => loop.playState !== 'idle'))
        throw Error('preview animation still active');
      for (const url of urls) {
        if (await real(url).catch(() => null)) throw Error('preview URL retained after completion');
      }
      if (stage().offsetHeight !== height || !stage().querySelector('video'))
        throw Error('MP4 resized video area');
      await tab('Settings');
      const previewToggle = document.querySelector('.runtime-settings #video-preview');
      if (
        !previewToggle.offsetWidth ||
        document.querySelector('#preview-heading')?.textContent !== 'プレビュー'
      )
        throw Error('runtime preview setting');
      if (!previewToggle.checked) throw Error('preview default');
      previewToggle.click();
      await tab('Image');
      await wait(
        () => document.querySelector('.current-jobs .empty-state')?.textContent === 'IMAGE PREVIEW',
        'image placeholder',
      );
      await tab('Run');
      await tab('Video');
      const list = await done(2);
      for (const [mode, seed, mp, prompt] of [
        ['T2VA', 42, 2, 't2vacase'],
        ['Image', 77, 4, 'imagecase'],
      ]) {
        const j = list.find((j) => j.params.mode === mode);
        if (
          !j ||
          j.params.seed !== seed ||
          j.params.megapixels !== mp ||
          j.prompt !== prompt ||
          j.requestParameters.preview !== undefined ||
          j.requestParameters.seed !== seed ||
          j.requestParameters.cfg !== (mode === 'Image' ? 1 : 5) ||
          j.requestParameters.steps !== (mode === 'Image' ? undefined : 8) ||
          j.requestParameters.prompt_neg !== (mode === 'Image' ? 'imageneg' : 'videoneg')
        )
          throw Error('mixed ' + mode);
      }
      await wait(() => polls >= 4, 'job delta polling');
      if (referenceReads() !== 1) throw Error('reloaded image media');
      if (logReads) throw Error('logs fetched while closed');
      const toggle = document.querySelector('footer button:last-of-type');
      toggle.click();
      await wait(() => logReads === 1 && document.querySelector('pre.logs'), 'log open');
      toggle.click();
      await new Promise((r) => setTimeout(r, 4200));
      if (logReads !== 1) throw Error('log polling did not stop');
      sessionStorage.test = '1';
      location.reload();
      return;
    }
    const has = (s) => [...document.querySelectorAll('textarea')].some((e) => e.value === s);
    await wait(() => has('t2vacase'), 'reload video');
    await wait(
      () =>
        [...document.querySelectorAll('.history video')].some(
          (video) => video.currentSrc === sessionStorage.temporary && video.readyState >= 1,
        ),
      'restored temporary video',
    );
    if (document.querySelector('.runtime-settings #video-preview').checked)
      throw Error('preview preference');
    await tab('Settings');
    document.querySelector('.runtime-settings #video-preview').click();
    await tab('Video');
    const replay = [...document.querySelectorAll('.job-card button')].find(
      (button) => button.offsetWidth && button.textContent.trim() === '同じ条件で再実行',
    );
    if (!replay) throw Error('missing replay');
    replay.click();
    await wait(() => document.querySelector('.preview-sequence img'), 'single PNG replay');
    if (document.querySelector('.preview-strip')) throw Error('strip leaked into next job');
    await wait(
      () => document.querySelectorAll('.preview-sequence img').length === 2,
      'second run previews',
    );
    const buffered = [...document.querySelectorAll('.preview-sequence img')].map((img) => img.src);
    const cancel = [...document.querySelectorAll('.current-jobs button')].find(
      (button) => button.textContent.trim() === 'ジョブを中止',
    );
    if (!cancel) throw Error('missing abort');
    cancel.click();
    await wait(() => !document.querySelector('.video-preview'), 'preview after abort');
    for (const url of buffered) {
      if (await fetch(url).catch(() => null)) throw Error('preview URL retained after abort');
    }
    await tab('Image');
    await wait(() => has('imagecase'), 'reload image');
    await tab('Video');
    await wait(() => has('t2vacase'), 'switch back');
    const seed = () => document.querySelector('.parameters input[max="4294967295"]').value;
    const originalPreset = document.querySelector('.preset-box select').value;
    if (seed() !== '42') throw Error('incorrect restored video seed');
    await tab('Image');
    const imageSeed = document.querySelector('.parameters input[max="4294967295"]');
    const changeSeed = (value) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(
        imageSeed,
        value,
      );
      imageSeed.dispatchEvent(new Event('input', { bubbles: true }));
    };
    changeSeed('78');
    await tab('Video');
    if (seed() !== '42') throw Error('edited image seed leaked into video');
    await tab('Image');
    if (seed() !== '78') throw Error('image seed edit lost across tabs');
    await tab('Video');
    const file = new File([await (await fetch('/sample.mp4')).blob()], 'sample.mp4', {
      type: 'video/mp4',
    });
    const drop = () => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(file);
      document
        .querySelector('.parameters')
        .dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer }));
    };
    let prompted = false;
    window.confirm = () => {
      prompted = true;
      return false;
    };
    drop();
    await wait(() => prompted, 'missing reference confirmation');
    if (
      !has('t2vacase') ||
      seed() !== '42' ||
      document.querySelector('.preset-box select').value !== originalPreset
    )
      throw Error('partial restore');
    window.confirm = () => true;
    drop();
    await wait(() => has('restored case') && seed() === '999', 'explicit restore');
    await tab('Image');
    if (!has('imagecase') || seed() !== '78') throw Error('image changed during MP4 restore');
    drop();
    await new Promise((resolve) => setTimeout(resolve, 200));
    if (!has('imagecase') || seed() !== '78') throw Error('opposite META accepted');
    await tab('Settings');
    await wait(() => document.getElementById('history-image'), 'history settings');
    if (!document.getElementById('image-output') || !document.querySelector('.preset-settings'))
      throw Error('settings missing');
    await fetch('/result?PASS');
  } catch (e) {
    await fetch('/result?' + encodeURIComponent(e.message));
  }
}
await fs.writeFile(path.join(dist, 'smoke.js'), '(' + exerciseWorkspace.toString() + ')()');
// The metadata fixture has no playable tracks. Give Chrome a real MP4 for the player transition.
const clip = path.join(root, 'result.mp4');
execFileSync(
  path.resolve('runtime/tools/ffmpeg.exe'),
  ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:d=0.5', '-c:v', 'libx264', clip],
  { windowsHide: true },
);
// Exercise both response formats. In fork mode the launcher supplies the strip request.
const telaFork = process.argv.includes('--tela-fork');
const forkExe = path.join(root, 'runtime/tela-fork/bin/tela.exe');
if (telaFork) {
  await fs.mkdir(path.dirname(forkExe), { recursive: true });
  await fs.writeFile(forkExe, 'stub');
}
const nativeFetch = globalThis.fetch;
let optedIn = false;
globalThis.fetch = (url, init) => {
  if (url === 'http://127.0.0.1:' + config.telaPort + '/v1/videos' && init?.method === 'POST') {
    const body = JSON.parse(init.body);
    if (body.preview_frames !== (telaFork && body.preview ? 6 : undefined))
      throw Error('unexpected preview_frames');
    if (body.preview) {
      // The second response simulates single-PNG fallback.
      if (optedIn) delete body.preview_frames;
      else body.preview_frames = 6;
      optedIn = true;
      init = { ...init, body: JSON.stringify(body) };
    }
  }
  return nativeFetch(url, init);
};
const launcher = await createLauncher(root, {
  telaFork,
  readGpuMemory: async () => null,
  spawnEngine(exe, args, options) {
    if (exe !== (telaFork ? forkExe : process.execPath)) throw Error('wrong tela path');
    return spawn(
      process.execPath,
      [path.resolve('tests/fixtures/tela-queue-engine.mjs'), ...args.slice(1)],
      {
        ...options,
        env: { ...options.env, TEST_CLIP: clip },
        windowsHide: true,
      },
    );
  },
});
let finish;
const verdict = new Promise((r) => (finish = r));
launcher.server.on('request', (req) => {
  if (req.url.startsWith('/result?')) finish(decodeURIComponent(req.url.slice(8)));
});
launcher.server.listen(config.webPort, '127.0.0.1');
await once(launcher.server, 'listening');
const chrome = spawn(
  process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  [
    '--headless',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-gpu',
    '--user-data-dir=' + path.join(root, 'profile'),
    '--window-size=1440,900',
    'http://127.0.0.1:' + config.webPort,
  ],
  { windowsHide: true, stdio: 'ignore' },
);
try {
  const result = await Promise.race([
    once(chrome, 'error').then(([error]) => String(error)),
    verdict,
    new Promise((resolve) => setTimeout(() => resolve('timeout'), 68000).unref()),
  ]);
  console.log(result);
  process.exitCode = result === 'PASS' ? 0 : 1;
} finally {
  globalThis.fetch = nativeFetch;
  chrome.kill();
  await launcher.close();
  await fs
    .rm(root, { recursive: true, force: true, maxRetries: 4 })
    .catch(() => console.log('test files retained', root));
}
