import { copyFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { run } from '@tauri-apps/cli';
import { writeWindowsIcons } from './windows-icons.mjs';

const source = 'public/favicon.svg';
// Tauri also emits mobile assets. Only ship the desktop assets this project uses.
const staging = 'src-tauri/target/generated-icons';
mkdirSync(staging, { recursive: true });
await run(['icon', source, '--output', staging]);
for (const filename of readdirSync(staging)) {
  if (/\.(png|icns)$/.test(filename)) {
    copyFileSync(join(staging, filename), join('src-tauri/icons', filename));
  }
}
writeWindowsIcons(readFileSync(source, 'utf8'));
