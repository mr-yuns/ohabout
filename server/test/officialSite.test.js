// 공식 사이트(소개·문서·정책 페이지)는 공식 주소로 온 요청에만 냅니다(ROOM_OFFICIAL_SITE: auto·1·0).
// 직접 운영하는 서버는 / 를 이 서버용 설치 안내(/install)로 보내고, 설치 스크립트·초대·앱 내려받기는 그대로 냅니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configFromEnv, createRoomServer } from '../src/server.js';
import { OHABOUT_SITE_ORIGIN } from '../src/ohabout-site/site-origin.mjs';
import { PUBLIC_SITE_ORIGIN } from '../../app/core/brand.mjs';

async function serve(t, options = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'ohabout-official-'));
  const room = createRoomServer({ dbPath: join(dir, 'rooms.db'), downloadDir: dir, backupDir: '', ...options });
  await new Promise((resolve) => room.server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { await room.close(); room.db.close(); await rm(dir, { recursive: true, force: true }); });
  return { port: room.server.address().port, dir };
}

// Host 를 정해 보내려고 fetch 대신 http.request 를 씁니다.
function get(port, path, host = `127.0.0.1:${port}`, extra = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, headers: { host, ...extra } }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

const SITE_PATHS = ['/features', '/docs', '/changelog', '/ko', '/ko/install', '/privacy', '/terms', '/support', '/ko/privacy', '/ohabout-assets/site.css'];

test('서버의 공식 주소는 앱의 PUBLIC_SITE_ORIGIN 과 같다', () => {
  assert.equal(OHABOUT_SITE_ORIGIN, PUBLIC_SITE_ORIGIN);
  assert.equal(new URL(OHABOUT_SITE_ORIGIN).host, 'www.ohabout.com');
});

test('ROOM_OFFICIAL_SITE: 비우거나 auto 면 auto, 1 이면 on, 0 이면 off, 그 밖의 값은 설정 오류', () => {
  assert.equal(configFromEnv({}).options.officialSite, 'auto');
  assert.equal(configFromEnv({ ROOM_OFFICIAL_SITE: '' }).options.officialSite, 'auto');
  assert.equal(configFromEnv({ ROOM_OFFICIAL_SITE: 'auto' }).options.officialSite, 'auto');
  assert.equal(configFromEnv({ ROOM_OFFICIAL_SITE: '1' }).options.officialSite, 'on');
  assert.equal(configFromEnv({ ROOM_OFFICIAL_SITE: '0' }).options.officialSite, 'off');
  for (const value of ['yes', 'true', 'on', 'constructor']) {
    assert.throws(() => configFromEnv({ ROOM_OFFICIAL_SITE: value }), /ROOM_OFFICIAL_SITE/, value);
  }
  assert.throws(() => createRoomServer({ officialSite: true }), /ROOM_OFFICIAL_SITE/);
});

test('auto: 공식 주소(www 와 www 없는 주소, 포트 무시)로 온 요청에만 공식 사이트를 냄', async (t) => {
  const { port } = await serve(t);
  for (const host of ['www.ohabout.com', 'WWW.OHABOUT.COM', 'ohabout.com', 'www.ohabout.com:443']) {
    const home = await get(port, '/', host);
    assert.equal(home.status, 200, host);
    assert.ok(home.body.includes(`rel="canonical" href="${OHABOUT_SITE_ORIGIN}/"`), host);
    for (const path of SITE_PATHS) assert.equal((await get(port, path, host)).status, 200, `${host}${path}`);
  }
  // 공식 주소의 /install 은 공식 설치 페이지(이 서버용 안내가 아님)
  const install = await get(port, '/install', 'www.ohabout.com');
  assert.ok(install.body.includes(`rel="canonical" href="${OHABOUT_SITE_ORIGIN}/install"`));
});

test('auto: 다른 주소로 온 요청은 / 를 설치 안내로 보내고 공식 사이트 주소는 404', async (t) => {
  const { port, dir } = await serve(t);
  await writeFile(join(dir, 'ohabout-1.0.0-arm64.zip'), 'zip');
  await writeFile(join(dir, 'version.json'), JSON.stringify({ version: '1.0.0', file: 'ohabout-1.0.0-arm64.zip', arch: 'arm64', sha256: 'a'.repeat(64) }));
  for (const host of [`127.0.0.1:${port}`, 'chat.example.com', 'www.ohabout.com.example.net']) {
    const home = await get(port, '/', host);
    assert.equal(home.status, 302, host);
    assert.equal(home.headers.location, '/install');
    for (const path of SITE_PATHS) assert.equal((await get(port, path, host)).status, 404, `${host}${path}`);
    const install = await get(port, '/install', host);
    assert.equal(install.status, 200);
    assert.ok(!install.body.includes(OHABOUT_SITE_ORIGIN), '공식 주소를 넣지 않음');
    assert.ok(install.body.includes(`curl -fsSL &quot;http://${host}/install.sh?lang=en&quot; | bash`), '이 서버 주소로 설치(영어 안내는 ?lang=en)');
    assert.match(install.headers['content-security-policy'], /default-src 'none'/);
    const script = await get(port, '/install.sh', host);
    assert.equal(script.status, 200);
    assert.ok(script.body.includes(`SERVER="http://${host}"`));
    assert.equal((await get(port, '/invite', host)).status, 200);
  }
});

test('설치 안내는 올라온 앱의 버전과 내려받기 링크를 보여 주고 값은 이스케이프함', async (t) => {
  const { port, dir } = await serve(t, { publicUrl: 'https://chat.example.com' });
  const korean = { 'accept-language': 'ko-KR,ko;q=0.9' };
  const empty = await get(port, '/install', undefined, korean);
  assert.match(empty.body, /올라온 앱이 아직 없어요/);
  assert.match(empty.body, /<html lang="ko">/);
  assert.doesNotMatch(empty.body, /curl/, '올라온 앱이 없으면 설치 명령을 보이지 않음');
  const english = await get(port, '/install');
  assert.match(english.body, /There is no app on this server yet/, '브라우저 언어가 없으면 영어');
  assert.match(english.body, /<html lang="en">/);
  assert.match(english.headers.vary, /Accept-Language/);
  await writeFile(join(dir, 'ohabout-1.2.3-arm64.zip'), 'zip');
  await writeFile(join(dir, 'version.json'), JSON.stringify({ version: '1.2.3<b>', file: 'ohabout-1.2.3-arm64.zip', arch: 'arm64', sha256: 'a'.repeat(64) }));
  const page = await get(port, '/install');
  assert.equal(page.status, 200);
  assert.ok(page.body.includes('curl -fsSL &quot;https://chat.example.com/install.sh?lang=en&quot; | bash'), 'PUBLIC_URL 이 있으면 그 주소');
  assert.ok(page.body.includes('1.2.3&lt;b&gt;'));
  assert.ok(!page.body.includes('1.2.3<b>'));
  assert.ok(page.body.includes('href="/download/ohabout-1.2.3-arm64.zip"'));
  assert.equal((await get(port, '/download/ohabout-1.2.3-arm64.zip')).status, 200);
});

test('ROOM_OFFICIAL_SITE=1 은 어느 주소로 와도, 0 은 공식 주소로 와도 공식 사이트를 내지 않음', async (t) => {
  const on = await serve(t, { officialSite: 'on' });
  assert.equal((await get(on.port, '/')).status, 200);
  for (const path of SITE_PATHS) assert.equal((await get(on.port, path)).status, 200, path);

  const off = await serve(t, { officialSite: 'off' });
  const home = await get(off.port, '/', 'www.ohabout.com');
  assert.equal(home.status, 302);
  assert.equal(home.headers.location, '/install');
  for (const path of SITE_PATHS) assert.equal((await get(off.port, path, 'www.ohabout.com')).status, 404, path);
  assert.equal((await get(off.port, '/install.sh', 'www.ohabout.com')).status, 200);
});

test('지원 메일 경고는 공식 사이트를 내는 공개 모드 서버에서만 뜬다', async (t) => {
  const problems = async (options) => {
    const mailer = { send: async () => {} };
    const { port } = await serve(t, { publicMode: true, trustProxy: 1, trustedProxies: ['127.0.0.1'], publicUrl: 'https://chat.example.com', signupCode: true, mailer, ...options });
    return JSON.parse((await get(port, '/api/health')).body).problems;
  };
  assert.ok((await problems({ officialSite: 'on' })).includes('support_email_missing'));
  assert.ok((await problems({ publicUrl: OHABOUT_SITE_ORIGIN })).includes('support_email_missing'), 'auto 이고 PUBLIC_URL 이 공식 주소');
  assert.ok(!(await problems({ publicUrl: 'https://chat.example.com' })).includes('support_email_missing'), '직접 운영하는 서버');
  assert.ok(!(await problems({ officialSite: 'off', publicUrl: OHABOUT_SITE_ORIGIN })).includes('support_email_missing'));
  assert.ok(!(await problems({ officialSite: 'on', supportEmail: 'help@example.com' })).includes('support_email_missing'));
});
