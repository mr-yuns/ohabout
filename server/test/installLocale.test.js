// /install.sh 의 언어: 맨 주소는 예전 한국어 그대로, ?lang= 은 등록된 언어만(그 밖의 값은 무시). 사이트의 영어 설치 명령은 ?lang=en.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRoomServer } from '../src/server.js';
import { installLang, installScript } from '../src/installScript.mjs';
import { LOCALES } from '../src/i18n/packs.mjs';

const HANGUL = /[가-힯]/;
let srv, base;
before(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-instloc-'));
  writeFileSync(join(dir, 'ohabout-1.0.0-arm64.zip'), 'zip');
  writeFileSync(join(dir, 'version.json'), JSON.stringify({ version: '1.0.0', file: 'ohabout-1.0.0-arm64.zip', arch: 'arm64', sha256: 'a'.repeat(64) }));
  srv = createRoomServer({ rateLimit: false, downloadDir: dir, dbPath: join(dir, 'room.db') });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
});
after(async () => { await srv.close(); srv.db.close(); });
const get = async (path, headers) => (await fetch(base + path, { headers })).text();

test('맨 /install.sh 는 고정한 한국어 스크립트와 한 글자도 다르지 않다', () => {
  // 고정값: 설치 안내 글(주석·echo 문구)을 쉬운 말로 고친 뒤 출력(주소 http://127.0.0.1:1)의 sha256. 글만 바뀌고 동작은 같아요(bash -n 통과).
  const sum = crypto.createHash('sha256').update(installScript('http://127.0.0.1:1', null)).digest('hex');
  assert.equal(sum, 'fed00bf9be57f923036210cbf2e29d61971c4a71aee5f54325f68b7b376ad307');
});

test('/install.sh: 맨 주소·모르는 값·망가진 값은 한국어, ?lang=en 은 영어(HTTP)', async () => {
  const ko = await get('/install.sh');
  assert.ok(ko.includes('ohabout은 macOS에서만 사용할 수 있어요.'));
  assert.ok(ko.includes(`SERVER="${base}"`));
  // Accept-Language 는 보지 않아요: curl 은 보내지 않고, 브라우저로 받은 파일도 같은 글이어야 해요.
  assert.equal(await get('/install.sh', { 'Accept-Language': 'en' }), ko);
  for (const odd of ['xx', 'ko', 'en%22%3B%20rm%20-rf%20~%20%23', '%24(touch%20%2Ftmp%2Fpwned)', 'en%0Aexit', '', 'a'.repeat(500)]) {
    const got = await get(`/install.sh?lang=${odd}`);
    assert.equal(got, ko, odd);
  }
  const en = await get('/install.sh?lang=en');
  assert.ok(en.includes('echo "ohabout only works on macOS."'));
  assert.ok(en.includes('echo "Installed: $DEST/$APP_NAME (version $VERSION)"'));
  assert.ok(en.includes(`SERVER="${base}"`));
  // 한국어는 예전 설정 폴더 이름(저장된 데이터)뿐
  assert.deepEqual(en.split('\n').filter((l) => HANGUL.test(l)), ['OLD_CONF="$SUPPORT/협업방"']);
  // 영어 스크립트도 bash 문법에 맞음
  // CI 서버 시험은 bash 가 없는 node:22-alpine 에서 돌아서, bash 가 있을 때만 확인해요.
  const syntax = spawnSync('bash', ['-n'], { input: en });
  if (syntax.error?.code !== 'ENOENT') assert.equal(syntax.status, 0, String(syntax.stderr));
  assert.equal((await fetch(`${base}/install.sh?lang=en`, { method: 'HEAD' })).status, 200);
});

test('installLang: 등록된 언어 코드만 돌려주고 나머지는 null', () => {
  assert.equal(installLang('en'), 'en');
  assert.equal(installLang('en-US'), 'en');
  assert.equal(installLang('ko'), 'ko');
  for (const v of [null, undefined, '', 'xx', '$(id)', 'en;ls', 'en"', 'en\nx']) assert.equal(installLang(v), null, String(v));
});

test('설치 안내 페이지: 영어(맨 주소)는 ?lang=en 을 따옴표로 묶어 안내하고 한국어는 맨 주소 그대로', async () => {
  const en = await get('/install', { 'Accept-Language': 'en' });
  assert.ok(en.includes(`curl -fsSL &quot;${base}/install.sh?lang=en&quot; | bash`));
  const ko = await get('/install', { 'Accept-Language': 'ko' });
  assert.ok(ko.includes(`curl -fsSL &quot;${base}/install.sh?lang=ko&quot; | bash`));
});

test('머리 글은 주석: 등록된 모든 언어에서 set 앞의 줄이 전부 # 로 시작한다', () => {
  for (const lang of LOCALES) {
    const lines = installScript('http://127.0.0.1:1', lang).split('\n');
    const end = lines.findIndex((l) => l.startsWith('set -euo pipefail'));
    assert.ok(end > 1, lang);
    for (const l of lines.slice(0, end)) assert.ok(l.startsWith('#'), `${lang}: ${l}`);
  }
});

test('쉬운 영어 문구: 설치 스크립트·로그인 잠금·웹훅 서명', async () => {
  const en = await get('/install.sh?lang=en');
  assert.ok(en.includes('There is no app to install yet. Please try again later or contact support.'));
  assert.ok(!/server admin/i.test(en));
  const packs = await import('../src/i18n/en/auth.mjs');
  const errors = await import('../src/i18n/en/errors.mjs');
  const bots = await import('../src/i18n/en/bots.mjs');
  assert.equal(packs.default.login.stepWho, 'Approval by the {who}');
  assert.ok(!/\d+ minutes/.test(packs.default.login.lockedSub));
  assert.ok(!/10 minutes/.test(errors.default.locked));
  assert.ok(!/verification code \(X-Ohabout-Signature/.test(JSON.stringify(bots.default)));
});
