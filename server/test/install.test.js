// ohabout 설치 스크립트(/install.sh)와 /api/health 시험.
// 설치 스크립트는 임시 HOME 에서 실제로 돌립니다. macOS 전용 명령(uname·curl·ditto·shasum·pkill·xattr·open)은 가짜를 PATH 앞에 둡니다.
// bash 가 없는 곳(예: alpine 컨테이너)에서는 설치 스크립트 시험을 건너뜁니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configFromEnv, createRoomServer } from '../src/server.js';

const HAS_BASH = spawnSync('bash', ['-c', 'exit 0']).status === 0;
const opts = { skip: HAS_BASH ? false : 'bash 가 없어 설치 스크립트 실행 시험을 건너뜀' };
const OLD_APP = 'Collab Room.app';
const NEW_APP = 'ohabout.app';

// 방 서버를 띄워 설치 스크립트를 받습니다. file: version.json 에 적힌 앱 파일 이름
async function server(file = 'ohabout-0.4.0-arm64.zip', options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-dl-'));
  writeFileSync(join(dir, file), 'zip');
  writeFileSync(join(dir, 'version.json'), JSON.stringify({ version: '0.4.0', file, arch: 'arm64', sha256: 'x' }, null, 2));
  const srv = createRoomServer({ rateLimit: false, downloadDir: dir, ...options });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.server.address().port}`;
  return { srv, base, dir };
}

// 임시 HOME 을 차리고 설치 스크립트를 돌립니다. bundle: 내려받은 zip 안에 든 앱 이름
function mac({ bundle = NEW_APP, minMacos = '' } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ohabout-home-'));
  const bin = join(home, 'bin');
  const apps = join(home, 'Apps');
  const support = join(home, 'Library', 'Application Support');
  const payload = join(home, 'payload');
  for (const d of [bin, apps, support, join(payload, bundle, 'Contents', 'MacOS')]) mkdirSync(d, { recursive: true });
  writeFileSync(join(payload, bundle, 'Contents', 'MacOS', 'app'), `새로 받은 ${bundle}`);
  if (minMacos) writeFileSync(join(payload, bundle, 'Contents', 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>LSMinimumSystemVersion</key><string>${minMacos}</string></dict></plist>`);
  const tool = (name, body) => { writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  tool('uname', 'if [ "$1" = "-s" ]; then echo Darwin; else echo "${FAKE_MACHINE:-arm64}"; fi');
  // 가짜 sysctl: Rosetta 로 도는지(sysctl.proc_translated)만 답합니다.
  tool('sysctl', 'echo "${FAKE_TRANSLATED:-0}"');
  tool('sw_vers', 'if [ "$1" = "-productVersion" ]; then echo "${FAKE_MACOS:-14.0}"; fi');
  tool('defaults', 'if [ "$3" = "LSMinimumSystemVersion" ]; then echo "${FAKE_PLIST_MIN:-}"; elif [ "$3" = "CFBundleIdentifier" ]; then if [ -f "$2.foreign" ]; then echo "example.other"; else echo "com.ohabout"; fi; fi');
  // 가짜 mv: FAKE_MV_FAIL 번째 호출을 실패시킵니다(앱을 바꾸는 도중의 실패를 흉내). 그 밖에는 실제 mv 입니다.
  tool('mv', 'n=$(( $(cat "$FAKE_LOG.mv" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$FAKE_LOG.mv"\nif [ "${FAKE_MV_FAIL:-}" = "$n" ]; then echo "mv: 실패(시험)" >&2; exit 1; fi\nexec /bin/mv "$@"');
  // 가짜 curl: version.json 요청에는 파일을 -o 자리에 쓰고 응답 코드를 냅니다(FAKE_HTTP_CODE, FAKE_CURL_FAIL 로 실패를 흉내). 그 밖에는 zip 을 씁니다.
  tool('curl', 'out=""; prev=""; for a in "$@"; do [ "$prev" = "-o" ] && out="$a"; prev="$a"; done\ncase "$*" in\n  *version.json*) [ -n "${FAKE_CURL_FAIL:-}" ] && exit 7; code="${FAKE_HTTP_CODE:-200}"; if [ "$code" = 200 ]; then cat "$FAKE_VERSION_JSON" > "$out"; else echo "{}" > "$out"; fi; printf "%s" "$code" ;;\n  *) [ -n "${FAKE_ZIP_FAIL:-}" ] && exit "$FAKE_ZIP_FAIL"; echo zip > "$out" ;;\nesac');
  tool('shasum', 'cat >/dev/null; exit 0');
  tool('ditto', '[ -n "${FAKE_DITTO_FAIL:-}" ] && exit "$FAKE_DITTO_FAIL"; mkdir -p "$4" && cp -R "$FAKE_PAYLOAD"/. "$4"/');
  tool('pkill', 'echo "pkill $*" >> "$FAKE_LOG"; exit "${FAKE_PKILL:-1}"');
  tool('xattr', 'exit 0');
  tool('open', 'echo "open $*" >> "$FAKE_LOG"');
  tool('sleep', 'exit 0');
  const log = join(home, 'log');
  writeFileSync(log, '');
  return {
    home, apps, support,
    run(script, versionJson, env = {}) {
      // 이 Mac 의 실제 앱·설정을 건드리지 않게: 스크립트가 보는 곳은 임시 HOME 과 그 안의 INSTALL_DIR 뿐이어야 합니다.
      // (스크립트는 INSTALL_DIR 을 주면 /Applications 를 보지 않습니다. 그 약속이 깨지면 돌리지 않습니다.)
      assert.ok(home.startsWith(tmpdir()) && apps.startsWith(home));
      const code = script.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n').replaceAll('${INSTALL_DIR:-/Applications}', '').replaceAll('$HOME/Applications', '');
      assert.ok(!code.includes('/Applications'), '설치 스크립트가 INSTALL_DIR 과 상관없이 /Applications 를 직접 건드리면 안 됨');
      writeFileSync(`${log}.mv`, '0');
      const r = spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, INSTALL_DIR: apps, FAKE_VERSION_JSON: versionJson, FAKE_PAYLOAD: payload, FAKE_LOG: log, ...env } });
      return { code: r.status, out: `${r.stdout}${r.stderr}`, log: readFileSync(log, 'utf8') };
    },
    oldApp() { mkdirSync(join(apps, OLD_APP, 'Contents', 'MacOS'), { recursive: true }); writeFileSync(join(apps, OLD_APP, 'Contents', 'MacOS', 'app'), '옛 앱'); },
    oldData() {
      mkdirSync(join(support, '협업방', 'drafts'), { recursive: true });
      writeFileSync(join(support, '협업방', 'config.json'), '{"serverUrl":"http://old.example:8768","token":"쓰던 로그인"}');
      writeFileSync(join(support, '협업방', 'drafts', 'room-1'), '쓰던 글');
    },
    ls: (dir) => (existsSync(dir) ? readdirSync(dir).sort() : null),
  };
}

test('/api/health: app·product 는 ohabout', async () => {
  const a = await server();
  const h = await (await fetch(`${a.base}/api/health`)).json();
  assert.equal(h.ok, true);
  assert.equal(h.app, 'ohabout');
  assert.equal(h.product, 'ohabout');
  await a.srv.close();
  assert.equal('legacyAppName' in configFromEnv({ ROOM_DB: '/tmp/x.db' }).options, false);
});

test('설치 안내 페이지: version.json 값은 HTML로 해석되지 않음', async () => {
  const a = await server();
  const release = { version: '1.0 <preview> & QA', file: 'ohabout-0.4.0-arm64.zip', arch: '"arm64" <b>QA</b>', sha256: 'x' };
  writeFileSync(join(a.dir, 'version.json'), JSON.stringify(release));
  const html = await (await fetch(`${a.base}/install`)).text();
  assert.ok(!html.includes('<preview>') && !html.includes('<b>QA</b>'));
  assert.match(html, /1\.0 &lt;preview&gt; &amp; QA/);
  assert.match(html, /&quot;arm64&quot; &lt;b&gt;QA&lt;\/b&gt;/);
  await a.srv.close();
});

test('/api/health 의 appVersion: 통신 판 번호를 모르는 옛 앱에는 알리지 않고, 경로 글자가 든 파일 이름은 올라온 앱이 없는 것으로 봄', async () => {
  const a = await server();
  assert.equal((await (await fetch(`${a.base}/api/health`)).json()).appVersion, null); // 옛 앱
  assert.equal((await (await fetch(`${a.base}/api/health`, { headers: { 'X-Room-Proto': '2' } })).json()).appVersion, '0.4.0'); // 새 앱
  assert.equal((await fetch(`${a.base}/download/CollabRoom-0.3.0-arm64.zip`)).status, 404);
  writeFileSync(join(a.dir, 'version.json'), JSON.stringify({ version: '9', file: '../secret.zip', arch: 'arm64', sha256: 'x' }));
  assert.equal((await (await fetch(`${a.base}/api/health`, { headers: { 'X-Room-Proto': '2' } })).json()).appVersion, null);
  await a.srv.close();
});

test('ohabout 배포본은 업데이트 프로토콜을 아는 앱에만 안내하고 ZIP은 공개한다', async (t) => {
  const file = 'ohabout-0.4.0-arm64.zip';
  const s = await server(file);
  t.after(() => s.srv.close());
  const url = s.base + '/api/health';
  assert.equal((await (await fetch(url)).json()).appVersion, null);
  assert.equal((await (await fetch(url, { headers: { 'X-Room-Proto': '2' } })).json()).appVersion, '0.4.0');
  assert.equal((await (await fetch(s.base + '/download/version.json')).json()).file, file);
  assert.equal(await (await fetch(s.base + '/download/' + file)).text(), 'zip');
});

test('ohabout 설치는 예전 이름의 앱·설정 폴더를 건드리지 않고 ohabout 폴더에 서버 주소를 적는다', opts, async (t) => {
  const publicUrl = 'https://www.ohabout.com';
  const s = await server('ohabout-0.4.0-arm64.zip', { publicUrl });
  t.after(() => s.srv.close());
  const script = await (await fetch(s.base + '/install.sh')).text();
  assert.ok(script.includes('SERVER="' + publicUrl + '"'));
  const m = mac();
  mkdirSync(join(m.support, 'previous', 'task-worktrees'), { recursive: true });
  writeFileSync(join(m.support, 'previous', 'task-worktrees', 'work'), 'previous');
  mkdirSync(join(m.apps, 'previous.app', 'Contents'), { recursive: true });
  mkdirSync(join(m.home, '.Trash'));
  const result = m.run(script, join(s.dir, 'version.json'));
  assert.equal(result.code, 0, result.out);
  assert.deepEqual(m.ls(m.apps), [NEW_APP, 'previous.app']);
  assert.deepEqual(m.ls(join(m.home, '.Trash')), []);
  assert.equal(readFileSync(join(m.support, 'previous', 'task-worktrees', 'work'), 'utf8'), 'previous');
  assert.ok(!existsSync(join(m.support, 'previous', 'install-server')));
  assert.equal(readFileSync(join(m.support, 'ohabout', 'install-server'), 'utf8').trim(), publicUrl);
  assert.equal(JSON.parse(readFileSync(join(m.support, 'ohabout', 'config.json'), 'utf8')).serverUrl, publicUrl);
});

test('설치 스크립트: ohabout 배포본이 아닌 앱 파일이나 번들 식별자가 다른 앱은 설치하지 않음', opts, async (t) => {
  const s = await server('CollabRoom-0.3.0-arm64.zip');
  t.after(() => s.srv.close());
  const script = await (await fetch(`${s.base}/install.sh`)).text();
  const m = mac({ bundle: OLD_APP });
  const r = m.run(script, join(s.dir, 'version.json'));
  assert.notEqual(r.code, 0);
  assert.match(r.out, /OhAbout 앱이 아니라서 설치하지 않았어요/);
  assert.deepEqual(m.ls(m.apps), []);
  const current = await server();
  t.after(() => current.srv.close());
  const currentScript = await (await fetch(`${current.base}/install.sh`)).text();
  const foreign = mac();
  writeFileSync(join(foreign.home, 'payload', NEW_APP, 'Contents', 'Info.plist.foreign'), 'fixture');
  const refused = foreign.run(currentScript, join(current.dir, 'version.json'));
  assert.notEqual(refused.code, 0);
  assert.match(refused.out, /앱 식별자가 올바르지 않아/);
  assert.deepEqual(foreign.ls(foreign.apps), []);
});

test('설치 스크립트: 처음 설치하면 ohabout.app 을 넣고 새 설정 폴더에 방 서버 주소를 적음', opts, async () => {
  const s = await server();
  const script = await (await fetch(`${s.base}/install.sh`)).text();
  assert.ok(script.includes('APP_NAME="$LABEL.app"'));
  assert.ok(script.includes('CONF="$SUPPORT/ohabout"'));
  const m = mac();
  const r = m.run(script, join(s.dir, 'version.json'));
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(m.ls(m.apps), [NEW_APP]);
  assert.deepEqual(JSON.parse(readFileSync(join(m.support, 'ohabout', 'config.json'), 'utf8')), { serverUrl: s.base });
  assert.equal(m.ls(join(m.support, '협업방')), null);
  assert.match(r.out, /OhAbout 0\.4\.0을 다운로드하고 있어요/);
  assert.match(r.out, /설치했어요: .*ohabout\.app \(버전 0\.4\.0\)/);
  assert.match(r.out, /OhAbout 앱을 열었어요/);
  assert.match(r.log, /open .*ohabout\.app/);
  await s.srv.close();
});

test('설치 스크립트: 옛 앱(Collab Room)을 쓰던 Mac 에서는 옛 앱은 보존하고 설정·기록을 새 이름으로 옮김(다시 실행해도 안전)', opts, async () => {
  const s = await server();
  const script = await (await fetch(`${s.base}/install.sh`)).text();
  const m = mac();
  m.oldApp();
  m.oldData();
  const r = m.run(script, join(s.dir, 'version.json'));
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(m.ls(m.apps), [OLD_APP, NEW_APP]);
  assert.ok(!r.log.includes('Collab Room\\.app/Contents/MacOS/'));
  // 설정·기록은 통째로 새 폴더로: 쓰던 로그인·서버 주소·쓰던 글이 그대로(서버 주소를 덮어쓰지 않음)
  assert.equal(m.ls(join(m.support, '협업방')), null);
  assert.deepEqual(JSON.parse(readFileSync(join(m.support, 'ohabout', 'config.json'), 'utf8')), { serverUrl: 'http://old.example:8768', token: '쓰던 로그인' });
  // 설치에 쓴 서버 주소는 따로 적어 둡니다(앱이 시작할 때 읽고, 설정의 주소와 다르면 그 주소로 바꿈)
  assert.equal(readFileSync(join(m.support, 'ohabout', 'install-server'), 'utf8'), `${s.base}\n`);
  assert.equal(readFileSync(join(m.support, 'ohabout', 'drafts', 'room-1'), 'utf8'), '쓰던 글');
  assert.match(r.out, /쓰던 설정과 기록을 새 폴더로 옮겼어요/);
  // 다시 실행해도 같은 상태
  const again = m.run(script, join(s.dir, 'version.json'));
  assert.equal(again.code, 0, again.out);
  assert.deepEqual(m.ls(m.apps), [OLD_APP, NEW_APP]);
  assert.equal(readFileSync(join(m.support, 'ohabout', 'drafts', 'room-1'), 'utf8'), '쓰던 글');
  assert.ok(!again.out.includes('옮겼어요') && !again.out.includes('정리했어요'));
  await s.srv.close();
});

test('설치 스크립트: 휴지통이 있어도 확인되지 않은 구 앱은 보존하고 이미 생성된 프로필을 유지한다', opts, async () => {
  const s = await server();
  const script = await (await fetch(`${s.base}/install.sh`)).text();
  const m = mac();
  m.oldApp();
  m.oldData();
  mkdirSync(join(m.home, '.Trash'));
  mkdirSync(join(m.support, 'ohabout')); // 새 앱을 이미 한 번 켠 Mac
  writeFileSync(join(m.support, 'ohabout', 'config.json'), '{"serverUrl":"http://new.example"}');
  const r = m.run(script, join(s.dir, 'version.json'), { NO_OPEN: '1' });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(m.ls(m.apps), [OLD_APP, NEW_APP]);
  assert.deepEqual(m.ls(join(m.home, '.Trash')), []);
  assert.equal(readFileSync(join(m.apps, OLD_APP, 'Contents', 'MacOS', 'app'), 'utf8'), '옛 앱');
  // 둘 다 있으면 옮기지 않음(앱과 같은 규칙: 옛 폴더가 있고 새 폴더가 없을 때만 옮김)
  assert.deepEqual(m.ls(join(m.support, '협업방')), ['config.json', 'drafts']);
  assert.equal(readFileSync(join(m.support, 'ohabout', 'config.json'), 'utf8'), '{"serverUrl":"http://new.example"}');
  assert.ok(!r.log.includes('open '), 'NO_OPEN 이면 열지 않음');
  await s.srv.close();
});

test('이름이 같은 다른 Mac 앱은 교체하거나 지우지 않는다', opts, async (t) => {
  const s = await server(); t.after(() => s.srv.close());
  const script = await (await fetch(s.base + '/install.sh')).text();
  const m = mac();
  for (const name of [NEW_APP, OLD_APP]) {
    mkdirSync(join(m.apps, name, 'Contents'), { recursive: true });
    writeFileSync(join(m.apps, name, 'Contents', 'Info.plist.foreign'), 'fixture');
  }
  const failed = m.run(script, join(s.dir, 'version.json'));
  assert.notEqual(failed.code, 0);
  assert.match(failed.out, /다른 앱이 있어/);
  assert.ok(existsSync(join(m.apps, NEW_APP, 'Contents', 'Info.plist.foreign')));
  const oldOnly = mac();
  oldOnly.oldApp();
  writeFileSync(join(oldOnly.apps, OLD_APP, 'Contents', 'Info.plist.foreign'), 'fixture');
  const installed = oldOnly.run(script, join(s.dir, 'version.json'));
  assert.equal(installed.code, 0, installed.out);
  assert.ok(existsSync(join(oldOnly.apps, OLD_APP, 'Contents', 'Info.plist.foreign')));
  assert.ok(!installed.log.includes('Collab Room\\.app/Contents/MacOS/'));
});

test('설치 스크립트: 올라온 앱이 없을 때(404)와 방 서버에 닿지 못할 때를 구분해 알려 줌', opts, async () => {
  // 올라온 앱이 없는 서버는 version.json 에 404 를 줌(파일 이름에 경로 글자가 있을 때도 같음)
  const empty = createRoomServer({ rateLimit: false, downloadDir: mkdtempSync(join(tmpdir(), 'ohabout-empty-')) });
  await new Promise((r) => empty.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${empty.server.address().port}`;
  assert.equal((await fetch(`${base}/download/version.json`)).status, 404);
  const script = await (await fetch(`${base}/install.sh`)).text();
  await empty.close();
  const m = mac();
  m.oldApp();
  const none = m.run(script, '/nonexistent', { FAKE_HTTP_CODE: '404' });
  assert.notEqual(none.code, 0);
  assert.match(none.out, /설치할 앱이 아직 없어요\. 잠시 뒤에 다시 시도하거나 고객 지원에 알려 주세요/);
  assert.ok(!none.out.includes('네트워크'));
  const down = m.run(script, '/nonexistent', { FAKE_CURL_FAIL: '1' });
  assert.notEqual(down.code, 0);
  assert.match(down.out, /서버에 연결하지 못했어요\. 주소와 네트워크를 확인해 주세요/);
  const broken = m.run(script, '/nonexistent', { FAKE_HTTP_CODE: '500' });
  assert.notEqual(broken.code, 0);
  assert.match(broken.out, /앱 정보를 주지 못했어요\(응답 500\)/);
  assert.deepEqual(m.ls(m.apps), [OLD_APP]); // 아무것도 바꾸지 않음
});

test('설치 스크립트: 앱 파일 받기·압축 풀기에 실패하면 무엇을 할지 알리고, 끝 번호는 그대로이고, 쓰던 앱은 그대로', opts, async (t) => {
  const s = await server();
  t.after(() => s.srv.close());
  const script = await (await fetch(`${s.base}/install.sh`)).text();
  const en = await (await fetch(`${s.base}/install.sh?lang=en`)).text();
  for (const [env, code, ko, enText] of [
    [{ FAKE_ZIP_FAIL: '18' }, 18, /앱 파일을 다운로드하지 못했어요\. 인터넷 연결을 확인하고 다시 실행해 주세요\./, /Could not download the app file\. Check your internet connection and run the installer again\./],
    [{ FAKE_DITTO_FAIL: '2' }, 2, /다운로드한 파일의 압축을 풀지 못했어요\. Mac의 저장 공간을 확인하고 다시 실행해 주세요\./, /Could not unzip the downloaded file\. Check the free space on this Mac and run the installer again\./],
  ]) {
    const m = mac();
    mkdirSync(join(m.apps, NEW_APP, 'Contents'), { recursive: true });
    const r = m.run(script, join(s.dir, 'version.json'), env);
    assert.equal(r.code, code, r.out);
    assert.match(r.out, ko);
    assert.deepEqual(m.ls(m.apps), [NEW_APP]);
    assert.deepEqual(m.ls(join(m.apps, NEW_APP)), ['Contents']);
    assert.doesNotMatch(r.log, /pkill|open/, '받지 못했으면 켜져 있는 앱을 끄지 않음');
    assert.match(m.run(en, join(s.dir, 'version.json'), env).out, enText);
  }
});

test('설치 스크립트: 켜져 있던 앱을 종료했을 때만 한 번 알려 줌', opts, async (t) => {
  const s = await server();
  t.after(() => s.srv.close());
  const script = await (await fetch(`${s.base}/install.sh`)).text();
  const m = mac();
  mkdirSync(join(m.apps, NEW_APP, 'Contents'), { recursive: true });
  mkdirSync(join(m.home, 'Applications', NEW_APP), { recursive: true });
  const on = m.run(script, join(s.dir, 'version.json'), { FAKE_PKILL: '0' });
  assert.equal(on.code, 0, on.out);
  assert.equal(on.out.match(/실행 중이던 OhAbout을 종료했어요\./g)?.length, 1, on.out);
  const off = m.run(script, join(s.dir, 'version.json'));
  assert.equal(off.code, 0, off.out);
  assert.doesNotMatch(off.out, /종료했어요/);
});

test('#46 설치 스크립트: 확인 값(체크섬)이 비어 있으면 "온전하지 않아요"가 아니라 방 서버의 앱 정보 문제로 알리고, 아무것도 바꾸지 않음', opts, async () => {
  const s = await server();
  const script = await (await fetch(`${s.base}/install.sh`)).text();
  writeFileSync(join(s.dir, 'version.json'), JSON.stringify({ version: '0.4.0', file: 'ohabout-0.4.0-arm64.zip', arch: 'arm64', sha256: '' }, null, 2));
  const m = mac();
  const r = m.run(script, join(s.dir, 'version.json'));
  assert.notEqual(r.code, 0);
  assert.match(r.out, /앱 정보가 덜 갖춰져 있어서 설치하지 않았어요\. 계속 그러면 고객 지원에 알려 주세요/);
  assert.ok(!r.out.includes('온전하지 않아요') && !r.out.includes('내려받고 있어요'));
  assert.deepEqual(m.ls(m.apps), []);
  await s.srv.close();
});

test('#46 설치 스크립트: Rosetta 로 도는 터미널(x86_64 로 보임)에서도 Apple Silicon Mac 이면 설치하고, 실제 Intel Mac 은 거절함', opts, async () => {
  const s = await server();
  const script = await (await fetch(`${s.base}/install.sh`)).text();
  const rosetta = mac();
  const ok = rosetta.run(script, join(s.dir, 'version.json'), { FAKE_MACHINE: 'x86_64', FAKE_TRANSLATED: '1' });
  assert.equal(ok.code, 0, ok.out);
  assert.deepEqual(rosetta.ls(rosetta.apps), [NEW_APP]);
  const intel = mac();
  const no = intel.run(script, join(s.dir, 'version.json'), { FAKE_MACHINE: 'x86_64', FAKE_TRANSLATED: '0' });
  assert.notEqual(no.code, 0);
  // 말씨 기준(docs/glossary.md): '쓸 수 없어요' → '사용할 수 없어요'
  assert.match(no.out, /이 앱은 arm64 Mac 용이에요\. 이 Mac\(x86_64\)에서는 사용할 수 없어요/);
  assert.deepEqual(intel.ls(intel.apps), []);
  await s.srv.close();
});

test('#46 설치 스크립트: 앱을 바꾸는 도중 어느 단계에서 실패해도 쓰던 앱이 그대로 남고, 임시 폴더를 남기지 않음', opts, async () => {
  const s = await server();
  const script = await (await fetch(`${s.base}/install.sh`)).text();
  const appFile = (m) => readFileSync(join(m.apps, NEW_APP, 'Contents', 'MacOS', 'app'), 'utf8');
  // 1번째 mv(새 앱을 설치 폴더에 놓기), 2번째(쓰던 앱을 옆으로 치우기), 3번째(새 앱을 제자리에 두기)를 차례로 실패시킴
  for (const [step, said] of [['1', /새 앱을 .*에 놓지 못했어요\. 쓰던 앱은 그대로예요/], ['2', /쓰던 앱을 바꾸지 못했어요\. 쓰던 앱은 그대로예요/], ['3', /새 앱으로 바꾸지 못했어요\. 쓰던 앱은 그대로예요/]]) {
    const m = mac();
    mkdirSync(join(m.apps, NEW_APP, 'Contents', 'MacOS'), { recursive: true });
    writeFileSync(join(m.apps, NEW_APP, 'Contents', 'MacOS', 'app'), '쓰던 앱');
    const r = m.run(script, join(s.dir, 'version.json'), { FAKE_MV_FAIL: step });
    assert.notEqual(r.code, 0, `${step}번째 mv 실패`);
    assert.match(r.out, said);
    assert.deepEqual(m.ls(m.apps), [NEW_APP], `${step}번째 mv 실패 뒤 폴더`);
    assert.equal(appFile(m), '쓰던 앱');
    assert.ok(!r.out.includes('설치했어요'));
    // 다시 실행하면 새 앱으로 바뀜
    const again = m.run(script, join(s.dir, 'version.json'));
    assert.equal(again.code, 0, again.out);
    assert.deepEqual(m.ls(m.apps), [NEW_APP]);
    assert.equal(appFile(m), `새로 받은 ${NEW_APP}`);
  }
  await s.srv.close();
});

test('설치 스크립트: 번들이 선언한 최소 macOS보다 낮으면 기존 앱을 건드리지 않음', opts, async () => {
  const s = await server();
  const script = await (await fetch(`${s.base}/install.sh`)).text();
  const m = mac({ minMacos: '13.0' });
  mkdirSync(join(m.apps, NEW_APP, 'Contents', 'MacOS'), { recursive: true });
  writeFileSync(join(m.apps, NEW_APP, 'Contents', 'MacOS', 'app'), '쓰던 앱');
  const r = m.run(script, join(s.dir, 'version.json'), { FAKE_MACOS: '12.6', FAKE_PLIST_MIN: '13.0' });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /macOS 13\.0 이상이 필요해요/);
  assert.equal(readFileSync(join(m.apps, NEW_APP, 'Contents', 'MacOS', 'app'), 'utf8'), '쓰던 앱');
  await s.srv.close();
});

test('설치 스크립트: 최소 macOS와 같은 버전은 허용하고 상위 버전도 허용함', opts, async () => {
  const s = await server();
  const script = await (await fetch(`${s.base}/install.sh`)).text();
  for (const current of ['13.0', '13.1']) {
    const m = mac({ minMacos: '13.0' });
    const r = m.run(script, join(s.dir, 'version.json'), { FAKE_MACOS: current, FAKE_PLIST_MIN: '13.0' });
    assert.equal(r.code, 0, `${current}: ${r.out}`);
    assert.deepEqual(m.ls(m.apps), [NEW_APP]);
  }
  await s.srv.close();
});
