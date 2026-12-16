import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { recordKind } from '../shared/workspace.mjs';
import { inside } from './core.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { openAsBlob } from 'node:fs';
import { artifactStem } from '../shared/artifacts.mjs';
import { embedPng } from '../shared/png-metadata.mjs';
import { metadataPlan } from '../shared/mp4-metadata.mjs';

async function writeAll(file, bytes, position) {
  for (let offset = 0; offset < bytes.length;) {
    const { bytesWritten } = await file.write(
      bytes,
      offset,
      bytes.length - offset,
      position + offset,
    );
    if (!bytesWritten) throw new Error('METAの書き込みが途中で停止しました');
    offset += bytesWritten;
  }
}

export async function outputPath(base, directory, create = false) {
  if (!directory) throw new Error('動画出力フォルダを指定してください');
  if (path.isAbsolute(directory)) {
    if (create) await fs.mkdir(directory, { recursive: true });
    return fs.realpath(directory);
  }
  if (!base || !inside(base, path.resolve(base, directory)))
    throw new Error('WebUI外の動画出力フォルダは絶対パスで指定してください');
  const boundary = await fs.realpath(base);
  let current = boundary;
  for (const part of path
    .relative(base, path.resolve(base, directory))
    .split(path.sep)
    .filter(Boolean)) {
    const next = path.join(current, part);
    const exists = await fs.lstat(next).catch((error) => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (!exists && create) {
      if (!inside(boundary, await fs.realpath(current))) throw new Error('出力先がWebUI外です');
      await fs.mkdir(next).catch((error) => {
        if (error.code !== 'EEXIST') throw error;
      });
    }
    current = await fs.realpath(next);
    if (!inside(boundary, current)) throw new Error('出力先がWebUI外です');
  }
  return current;
}

// Publish a complete file without replacing another writer's output.
async function publishOutput(root, temp, stem, image) {
  for (let i = 0; i < 1000; i++) {
    const base = `${stem}${i ? '_' + i : ''}`;
    const destination = path.join(root, base + (image ? '.png' : '.mp4'));
    try {
      await fs.link(temp, destination);
      return destination;
    } catch (error) {
      if (error.code === 'EEXIST') continue;
      if (
        process.platform !== 'win32' ||
        !['ENOTSUP', 'ENOSYS', 'EINVAL', 'EPERM', 'UNKNOWN'].includes(error.code)
      )
        throw error;
      // Volumes without hard links (e.g. exFAT). File.Move fails if the target exists.
      const shell = path.join(
        process.env.SystemRoot,
        'System32',
        'WindowsPowerShell',
        'v1.0',
        'powershell.exe',
      );
      try {
        await promisify(execFile)(
          shell,
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            '$ErrorActionPreference="Stop"; [IO.File]::Move($env:TELA_PART, $env:TELA_DEST)',
          ],
          { windowsHide: true, env: { ...process.env, TELA_PART: temp, TELA_DEST: destination } },
        );
        return destination;
      } catch (moveError) {
        if (!(await fs.lstat(destination).catch(() => null))) throw moveError;
      }
    }
  }
  throw new Error('保存ファイル名の空きを確保できませんでした');
}

export async function saveOutput(directory, job, download, embed = false, base) {
  if (typeof directory !== 'string' || !directory || (!base && !path.isAbsolute(directory)))
    throw new Error('設定画面で保存先のフルパスを指定してください');
  if (!job?.telaJobId || job.status !== 'completed')
    throw new Error('完了したジョブだけ保存できます');
  const image = recordKind(job) === 'image';
  const stem = artifactStem(job);
  const response = await download(job.telaJobId);
  let temp;
  try {
    if (!response.ok || !response.body)
      throw new Error('成果物を取得できません（再起動・期限切れの可能性）');
    if (
      response.headers.get('content-type')?.split(';')[0].trim() !==
      (image ? 'image/png' : 'video/mp4')
    )
      throw new Error(image ? 'Invalid PNG' : '成果物がMP4ではありません');
    const root = await outputPath(base, directory, true);
    if (root !== (await outputPath(base, directory))) throw new Error('出力先が変更されました');
    const png = image && embed ? await embedPng(await response.blob(), job) : null;
    const staging = path.join(root, '.' + randomUUID() + '.part');
    const output = await fs.open(staging, 'wx');
    temp = staging;
    await pipeline(
      Readable.fromWeb(png ? png.stream() : response.body),
      output.createWriteStream({ flush: true }),
    );
    if (embed && !image) {
      const { box, patch, offset } = await metadataPlan(await openAsBlob(temp), job);
      const file = await fs.open(temp, 'r+');
      try {
        if (patch) await writeAll(file, patch.bytes, patch.offset);
        await writeAll(file, box, offset);
        await file.truncate(offset + box.length);
        await file.sync();
      } finally {
        await file.close();
      }
    }
    if (root !== (await outputPath(base, directory))) throw new Error('出力先が変更されました');
    return { savedPath: await publishOutput(root, temp, stem, image) };
  } catch (error) {
    await response.body?.cancel().catch(() => {});
    throw error;
  } finally {
    if (temp)
      await fs.unlink(temp).catch((error) => {
        if (error.code !== 'ENOENT') console.warn('一時出力の削除失敗', error.code);
      });
  }
}
