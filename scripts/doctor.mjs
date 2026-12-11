import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { commandFor, prepareModelView, validateConfig } from '../launcher/core.mjs';
import { initializeUserData } from '../launcher/user-data.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { configFile, presetsDir } = await initializeUserData(root);
const config = validateConfig(JSON.parse(await fs.readFile(configFile, 'utf8')), root);
const preset = JSON.parse(
  await fs.readFile(path.join(presetsDir, `${config.defaultPreset}.json`), 'utf8'),
);
await prepareModelView(config, root);
const command = await commandFor(config, root, preset);
const result = spawnSync(command.executable, ['doctor', '--json'], {
  cwd: root,
  encoding: 'utf8',
  windowsHide: true,
  env: {
    ...process.env,
    ...command.env,
    PATH: `${path.join(root, 'runtime', 'tools')}${path.delimiter}${process.env.PATH || ''}`,
  },
});
if (result.error) throw result.error;
if (result.stderr) process.stderr.write(result.stderr);
process.stdout.write(result.stdout);
await fs.writeFile(path.join(root, 'user', 'doctor.json'), result.stdout);
process.exitCode = result.status ?? 1;
