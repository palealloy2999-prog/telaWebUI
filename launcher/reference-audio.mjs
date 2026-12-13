import { execFile } from 'node:child_process';
import path from 'node:path';

// Only allow media from stdin. A playlist must never open local paths or URLs.
export function probeAudio(root, input) {
  return new Promise((resolve) => {
    const child = execFile(
      path.join(root, 'runtime', 'tools', 'ffprobe.exe'),
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'pipe',
        '-show_entries',
        'stream=codec_type',
        '-of',
        'json',
        '-i',
        'pipe:0',
      ],
      { windowsHide: true, timeout: 15000, maxBuffer: 65536 },
      (error, stdout) => {
        input.unpipe(child.stdin);
        input.resume();
        if (error) return resolve(null);
        try {
          const { streams } = JSON.parse(stdout);
          if (!streams.some((s) => s.codec_type === 'video')) return resolve(null);
          resolve(streams.some((s) => s.codec_type === 'audio'));
        } catch {
          resolve(null);
        }
      },
    );
    child.stdin.on('error', () => {}); // ffprobe may close its input early.
    input.once('error', () => child.kill());
    input.pipe(child.stdin);
  });
}
