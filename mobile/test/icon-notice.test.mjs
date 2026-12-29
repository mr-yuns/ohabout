import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import config from '../vite.config.js';

test('release notices include the full MIT notice for the bundled Orca agent icons', () => {
  const license = readFileSync(new URL('../../app/licenses/orca-agent-icons-MIT.txt', import.meta.url), 'utf8').trim();
  assert.match(license, /Copyright \(c\) 2026 Lovecast Inc\./);
  const plugin = config({ mode: 'production' }).plugins.find((p) => p?.name === 'ohabout-dependency-notices');
  const assets = [];
  plugin.generateBundle.call({ emitFile: (asset) => assets.push(asset) }, {}, {});
  const notices = assets.find((asset) => asset.fileName === 'THIRD_PARTY_NOTICES.txt');
  assert.ok(notices.source.includes(license), 'Missing the complete Orca MIT notice');
});
