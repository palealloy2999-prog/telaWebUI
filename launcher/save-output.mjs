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

async function reserveOutput(root, stem, image) {
  for (let i = 0; i < 1000; i++) {
    const base = `${stem}${i ? '_' + i : ''}`;
    const videoPath = path.join(root, base + (image ? '.png' : '.mp4'));
    try {
      const video = await fs.open(videoPath, 'wx');
      return { video, videoPath };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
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
  let files;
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
    files = await reserveOutput(root, stem, image);
    await pipeline(
      Readable.fromWeb(png ? png.stream() : response.body),
      files.video.createWriteStream(),
    );
    if (embed && !image) {
      const { box, patch, offset } = await metadataPlan(await openAsBlob(files.videoPath), job);
      const file = await fs.open(files.videoPath, 'r+');
      try {
        if (patch) await writeAll(file, patch.bytes, patch.offset);
        await writeAll(file, box, offset);
        await file.truncate(offset + box.length);
      } finally {
        await file.close();
      }
    }
    return { savedPath: files.videoPath };
  } catch (error) {
    await response.body?.cancel().catch(() => {});
    if (files) {
      await files.video.close().catch(() => {});
      await fs.unlink(files.videoPath).catch(() => {});
    }
    throw error;
  }
}
