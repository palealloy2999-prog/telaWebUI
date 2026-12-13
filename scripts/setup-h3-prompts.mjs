import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const revision = '199b7d0e1fd95e7b3eafa8c15eca692534142427';
const source = `https://raw.githubusercontent.com/MiniMax-AI/MiniMax-H3/${revision}/skills/h3-prompt-writing/`;
const hashes = {
  FL2VA: '2cb9b7dd2778b06ac1494c1e93c30453a135bf92f36e0dd8fbf8da8a54aec459',
  I2VA: '6381620e1348997fb3c99bdff14f008d7efe96352ed274520113440bd7bb7546',
  Ref2VA: '920944e9cab28f4ba7c721024001d0a3e156e9cff2dc7e690019bc137fdd997e',
  T2VA: 'c4bce40fac7df769f9548badc9194c48339bd1be84b6c8c15ae93bf8865dd953',
};

const header = `Rewrite the user's scene as a MiniMax H3 {{mode}} prompt. Return only the finished prompt in plain text. Preserve the exact field names, section order, labels, and timing notation of this mode. Examples illustrate formatting only. Do not copy their content, duration or reference labels into an unrelated scene.
Target: {{duration}} seconds, {{frames}} frames, {{width}}x{{height}} ({{aspect_ratio}}). Audio mode: {{audio}}. Available references: {{references}}.
The actual frame-derived duration above governs the timeline, including requests outside the guide's typical range. Audio mode none requests silence. You receive text and labels only. Use the user's descriptions for reference content and do not claim to inspect files. Preserve explicit || segment separators.`;

// One-based ranges refer to the pinned upstream revision. Keep the shared
// rules intact and select only the relevant overview, instructions and case.
export function buildPrompts(skill, base, ref) {
  const lines = base.replaceAll('\r', '').split('\n');
  const part = (first, last = first) =>
    lines
      .slice(first - 1, last)
      .join('\n')
      .trim();
  const join = (...parts) => parts.filter(Boolean).join('\n\n');
  const common = join(header, skill.replaceAll('\r', '').split('\n').slice(30).join('\n').trim());
  const shared = part(72, 166);
  function basic(mode, overview, instruction, keys, example) {
    return join(
      common,
      lines[0].replace(/\(.*\)/, '(' + mode + ')'),
      part(3),
      part(overview),
      part(10, 12),
      instruction,
      part(36, 48),
      keys,
      shared,
      part(168),
      example,
    );
  }
  return {
    T2VA: basic('T2VA', 5, part(14), '', part(170, 180)),
    I2VA: basic(
      'I2VA',
      6,
      join(part(16, 20), part(34).split('. ').at(-1)),
      part(50, 56),
      part(182, 194),
    ),
    FL2VA: basic(
      'FL2VA',
      7,
      join(part(22, 26), part(34), 'Use {{duration}} for S.SS.'),
      part(50, 51) + '\n\n' + part(58, 64),
      part(196, 208),
    ),
    Ref2VA: join(
      common,
      'Shared writing conventions from MiniMax H3 base-en.txt follow. In Ref2VA apply the multimodal description conventions to detailed_description. The full-reference guide below takes precedence for field names, structure and reference handling.',
      shared,
      ref.replaceAll('\r', '').trim(),
    ),
  };
}

async function download(file) {
  const response = await fetch(source + file, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(file + ' HTTP ' + response.status);
  return response.text();
}

export async function installPrompts(root, read = download) {
  const dir = path.join(root, 'LLM/system_prompt');
  await fs.mkdir(dir, { recursive: true });
  const missing = [];
  for (const mode of Object.keys(hashes)) {
    const file = path.join(dir, mode + '.txt');
    try {
      if (!(await fs.readFile(file, 'utf8')).trim())
        throw new Error(file + ' が空です。退避して再実行してください');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      missing.push(mode);
    }
  }
  if (!missing.length) return [];
  const prompts = buildPrompts(
    ...(await Promise.all(
      ['SKILL.md', 'references/base-en.txt', 'references/ref-en.txt'].map(read),
    )),
  );
  for (const [mode, value] of Object.entries(prompts)) {
    if (createHash('sha256').update(value).digest('hex') !== hashes[mode])
      throw new Error(mode + ' の内容が検証済みのガイドと一致しません');
  }
  for (const mode of missing)
    await fs.writeFile(path.join(dir, mode + '.txt'), prompts[mode] + '\n', { flag: 'wx' });
  return missing;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!process.argv.includes('--accept-h3-license')) {
    console.error(
      'MiniMax H3 の利用条件を確認し、同意する場合のみ --accept-h3-license を指定してください。\nhttps://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE',
    );
    process.exitCode = 1;
  } else {
    const added = await installPrompts(path.resolve(import.meta.dirname, '..'));
    console.log(added.length ? '作成: ' + added.join(', ') : '既存の4ファイルを維持しました');
  }
}
