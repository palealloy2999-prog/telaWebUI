import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { artifactStem } from '../shared/artifacts.mjs';

async function reservePair(root, stem) {
  for (let i = 0; i < 1000; i++) {
    const base = `${stem}${i ? '_' + i : ''}`;
    const videoPath = path.join(root, base + '.mp4'),
      metadataPath = path.join(root, base + '.json');
    let video, metadata;
    try {
      video = await fs.open(videoPath, 'wx');
      metadata = await fs.open(metadataPath, 'wx');
      return { video, metadata, videoPath, metadataPath };
    } catch (error) {
      if (video) {
        await video.close().catch(() => {});
        await fs.unlink(videoPath).catch(() => {});
      }
      if (metadata) {
        await metadata.close().catch(() => {});
        await fs.unlink(metadataPath).catch(() => {});
      }
      if (error.code !== 'EEXIST') throw error;
    }
  }
  throw new Error('保存ファイル名の空きを確保できませんでした');
}

export async function saveOutput(directory, job, download) {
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
    files = await reservePair(root, stem);
    await pipeline(Readable.fromWeb(response.body), files.video.createWriteStream());
    await files.metadata.writeFile(
      JSON.stringify({ ...job, savedPath: path.basename(files.videoPath) }, null, 2) + '\n',
    );
    await files.metadata.close();
    return { savedPath: files.videoPath, metadataPath: files.metadataPath };
  } catch (error) {
    await response.body?.cancel().catch(() => {});
    if (files) {
      await Promise.allSettled([files.video.close(), files.metadata.close()]);
      await Promise.allSettled([fs.unlink(files.videoPath), fs.unlink(files.metadataPath)]);
    }
    throw error;
  }
}
