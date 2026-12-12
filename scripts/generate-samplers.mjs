import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function parseSamplerNames(source) {
  const table = /sampler_names\[\]\s*=\s*\{([\s\S]*?)\n\};/.exec(source)?.[1];
  const names = table
    ? [...table.matchAll(/\{\s*"([a-z0-9_]+)"\s*,\s*Sampler::\w+\s*\}/g)].map((match) => match[1])
    : [];
  if (!names.includes('lcm') || new Set(names).size !== names.length)
    throw new Error('sampler.hのsampler_namesを読み取れません');
  return names;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const output = path.join(root, 'webui/src/generated/samplers.json');
  let source;
  try {
    source = await fs.readFile(path.join(root, 'tela/native/src/models/common/sampler.h'), 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const names = JSON.parse(await fs.readFile(output, 'utf8'));
    if (
      !Array.isArray(names) ||
      !names.includes('lcm') ||
      names.some((name) => typeof name !== 'string')
    )
      throw new Error('生成済みSampler一覧が不正です');
    console.log('Using committed sampler names from tela v0.5.19.');
    process.exit(0);
  }
  const value = JSON.stringify(parseSamplerNames(source), null, 2) + '\n';
  await fs.mkdir(path.dirname(output), { recursive: true });
  const previous = await fs.readFile(output, 'utf8').catch(() => '');
  if (previous !== value) await fs.writeFile(output, value);
}
