// Build the updater index once after every platform has uploaded to the same draft.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const release = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const tag = 'v' + version;
assert.equal(release.tag_name, tag);
assert.equal(release.draft, true);
const assets = new Map(release.assets.map((asset) => [asset.name, asset]));
function required(name) {
  const asset = assets.get(name);
  assert.ok(asset?.state === 'uploaded' && asset.size > 0, 'Missing or incomplete asset: ' + name);
  return asset;
}

const platforms = {};
function addUpdate(name, platform, type) {
  required(name);
  const sig = required(name + '.sig');
  const repo = process.env.GITHUB_REPOSITORY;
  const signature = execFileSync('gh', [
    'api', 'repos/' + repo + '/releases/assets/' + sig.id, '-H', 'Accept: application/octet-stream',
  ], { encoding: 'utf8' }).trim();
  const envelope = Buffer.from(signature, 'base64').toString('utf8');
  assert.match(envelope, /^untrusted comment: .+\r?\n[\w+/=]+\r?\ntrusted comment: .+\r?\n[\w+/=]+\s*$/);
  const url = process.env.GITHUB_SERVER_URL + '/' + repo + '/releases/download/' + tag + '/' + name;
  platforms[platform] = platforms[platform + '-' + type] = { signature, url };
}

required('Paperlight_' + version + '_windows_x64.zip');
addUpdate('Paperlight_' + version + '_x64-setup.exe', 'windows-x86_64', 'nsis');
for (const [arch, label] of [['x86_64', 'x64'], ['aarch64', 'aarch64']]) {
  required('Paperlight_' + version + '_' + label + '.dmg');
  addUpdate('Paperlight_' + label + '.app.tar.gz', 'darwin-' + arch, 'app');
}
console.log(JSON.stringify({ version, notes: release.body, pub_date: new Date().toISOString(), platforms }, null, 2));
