import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const built = readFileSync('src-tauri/target/release/paperlight-qa050.exe');
const installed = readFileSync(process.argv[2]);
const flag = 'BUNDLE_TYPE_VAR_';
const marker = built.indexOf(flag + 'UNK');
if (marker >= 0 && installed.indexOf(flag + 'NSS') === marker) {
  built.write('NSS', marker + flag.length);
}
assert.ok(built.equals(installed), 'Installed binary differs from the QA build');
console.log('PASS  NSIS installation and binary verification');
