import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { openAsBlob } from 'node:fs';
import { artifactStem } from '../shared/artifacts.mjs';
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

async function reserveVideo(root, stem) {
  for (let i = 0; i < 1000; i++) {
    const base = `${stem}${i ? '_' + i : ''}`;
    const videoPath = path.join(root, base + '.mp4');
    try {
      const video = await fs.open(videoPath, 'wx');
      return { video, videoPath };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  throw new Error('保存ファイル名の空きを確保できませんでした');
}

export async function saveOutput(directory, job, download, embed = false) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory))
    throw new Error('設定画面で保存先のフルパスを指定してください');
  if (!job?.telaJobId || job.status !== 'completed')
    throw new Error('完了したジョブだけ保存できます');
  const stem = artifactStem(job);
  const response = await download(job.telaJobId);
  let files;
  try {
    if (!response.ok || !response.body)
      throw new Error('成果物を取得できません（再起動・期限切れの可能性）');
    if (response.headers.get('content-type')?.split(';')[0].trim() !== 'video/mp4')
      throw new Error('成果物がMP4ではありません');
    await fs.mkdir(directory, { recursive: true });
    const root = await fs.realpath(directory);
    files = await reserveVideo(root, stem);
    await pipeline(Readable.fromWeb(response.body), files.video.createWriteStream());
    if (embed) {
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
