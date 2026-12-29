// AI 로그인 안내·[로그인]과 찾기에서 고른 예전 글로 옮기기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { aiCheckLabel, aiPickLabel } from '../src/lib/format.js';
import { aiLoginCommand, resumeScript } from '../electron/resume.mjs';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('로그인이 필요하거나 알 수 없으면 주황 + [로그인] 표시(login), 쓸 수 있으면 표시 없음', () => {
  const need = aiCheckLabel({ available: true, login: 'needed' }, 'Claude');
  // 말씨 기준(docs/glossary.md): 짧은 상태 표시는 명사형('로그인이 필요해요' → '로그인 필요')
  assert.deepEqual([need.tone, need.ok, need.login, need.text], ['warn', false, true, '로그인 필요']);
  assert.match(need.help, /^‘로그인’을 누르면 터미널에서 로그인해요\.$/);
  const unknown = aiCheckLabel({ available: true, login: 'unknown' }, 'Codex');
  // 말씨 기준(docs/glossary.md): 칩은 '확인 중'·'로그인 확인 불가'·'사용 가능'
  assert.deepEqual([unknown.tone, unknown.ok, unknown.login, unknown.text], ['warn', true, true, '로그인 확인 불가']);
  assert.deepEqual([aiCheckLabel(null).text, aiCheckLabel({ available: true }).text], ['확인 중', '사용 가능']);
  assert.equal(aiCheckLabel({ available: true, login: 'local' }, 'Claude').login, undefined);
});

test('로그인 명령: Claude 는 auth login, Codex 는 login. 터미널 파일 설명 줄은 용도대로', () => {
  assert.equal(aiLoginCommand({ ai: 'claude', bin: '/opt/homebrew/bin/claude' }), "'/opt/homebrew/bin/claude' auth login");
  assert.equal(aiLoginCommand({ ai: 'codex' }), 'codex login');
  assert.throws(() => aiLoginCommand({ ai: 'llm' }));
  assert.match(resumeScript('x', '로그인을 마치면 이 창을 닫고 ohabout으로 돌아오세요.'), /^#!\/bin\/zsh\n# Oh! About이 만든 파일이에요\. 로그인을 마치면/);
  assert.match(read('electron/main.mjs'), /handle\('ai:login', async \(rawAi\) => \{[\s\S]{0,400}openTerminal\(aiLoginCommand\(\{ ai, bin \}\), `login-\$\{ai\}`/);
});

test('주황 상태는 연결된 것처럼 보이지 않음: 설정 카드·내 AI 칸의 도구 줄을 감추고, 지금 고른 AI 의 문제와 [로그인]을 보임', () => {
  // 설정 카드의 도구 수(연결한 모델의 플러그인·MCP)는 초록일 때만 보입니다.
  assert.match(read('src/dialogs/Settings.jsx'), /const showTools = native && ready && status\.tone === 'ok' && !status\.pending && !!tools && !\(tools\.failed && !toolCount\);/);
  // 입력칸 칩 칸의 플랫폼 줄(채널 봇·작업 공간 같은 부품): 지금 것의 문제를 함께 보이고, 로그인만 하면 되는 것은 [로그인]
  const rows = read('src/components/PlatformRows.jsx');
  assert.match(rows, /note: now \? \(s\.tone === 'ok' \? '지금' : '지금 · \{text\}'\) : aiPickNote\(s\),/);
  // 그 플랫폼 줄의 오른쪽에(MA5b-34: 목록 아래에 모으면 플랫폼이 많을 때 칸 밖으로 밀려 보이지 않았음). 어차피 바꿀 수 없을 때는 까닭만
  assert.match(rows, /login: !!s\.login && !blocked && !busyReason,/);
  assert.match(read('src/components/AiOptionsPanel.jsx'), /it\.login \? <div className="ai-opt-plat">\{row\}<AiLoginButton ai=\{it\.id\} name=\{it\.label\} onChecked=\{platforms\.recheck\} onError=\{platforms\.onLoginError\} \/><\/div> : row/);
  for (const f of ['BotChip', 'WorkspacePlatform', 'ServiceBotChips']) assert.match(read(`src/components/${f}.jsx`), /onLoginError: \(m\) =>/, f);
  const panel = read('src/components/WorkspacePanel.jsx');
  // 작업 공간 패널은 작업 공간 플랫폼의 상태로 봐요(4단계, room:local 의 ws* 칸을 넣은 wsLocal)
  assert.match(panel, /\{!wsLocal\?\.aiDown && !\(!ready && local\?\.folderState === 'ok'\) && !isAcpPlatform\(wsAi\) && <Tools roomId=\{room\.id\} ai=\{wsAi\}/);
  assert.match(panel, /if \(aiDown\) \{[\s\S]{0,600}s\.login \? <AiLoginButton ai=\{ai\} onChecked=\{recheck\} onError=\{\(m\) => onToast\?\.\(m, null, 'error'\)\} \/>/);
  // 실행할 수 있는지가 바뀌면 그 AI 를 쓰는 채널의 상태를 다시 알림(앱을 켠 직후 늦게 끝난 확인도 반영)
  assert.match(read('electron/orchestrator.mjs'), /for \(const \[roomId, roomAiName\] of this\.roomAi\) if \(before\?\.\[roomAiName\] !== this\.aiOk\[roomAiName\]\) this\.emit\('local', roomId\);/);
  assert.match(read('src/components/AiLogin.jsx'), /window\.addEventListener\('focus', back, \{ once: true \}\)/);
});

test('찾기에서 고른 예전 글: 맨 아래 지키기를 풀고 옮기며, 뒤로 물러난 범위를 새 글로 치지 않고, 못 찾으면 알림', () => {
  const room = read('src/components/Room.jsx');
  assert.match(room, /setStick\(false\);\n[\s\S]{0,300}const far = Math\.abs\(at\.top - box\.top\) > box\.height \* 2;/);
  assert.match(room, /if \(typeof lastId === 'number' && typeof prev\.last === 'number' && lastId < prev\.last\) return;/);
  assert.match(room, /const seeking = !!focus\?\.messageId && !!focus\.loaded && !focus\.settled && !byId\.has\(focus\.messageId\);/);
  assert.match(read('src/App.jsx'), /notify\('삭제됐거나 볼 수 없는 메시지예요\.', null, 'note'\);/);
});

test('찾아 온 메시지 강조: 채널·스레드 모두 약 3초(색은 움직임 줄이기에서도 보임), 스크롤이 멈춘 뒤 시작하고 다시 고르면 처음부터', () => {
  const css = read('src/styles.css');
  assert.match(css, /\.msg\.flash, \.decision\.flash, \.event-line\.flash \{ background: var\(--found-bg\); box-shadow: inset 3px 0 0 var\(--accent\); \}/);
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\n  \.msg\.flash, \.decision\.flash, \.event-line\.flash \{ animation: found var\(--found-ms\)/);
  assert.match(css, /--found-ms: 3\.2s;/);
  const room = read('src/components/Room.jsx');
  assert.match(room, /if \(smooth\) \{ thread\.current\.addEventListener\('scrollend', start, \{ once: true \}\); timers\.later\(start, 700\); \} else start\(\);/);
  assert.match(room, /setFlashId\(null\);\n      requestAnimationFrame\(\(\) => setFlashId\(row\)\);\n      timers\.later\(\(\) => setFlashId\(\(cur\) => \(cur === row \? null : cur\)\), FOUND_MS \+ 50\);/);
  assert.match(read('src/components/ThreadPanel.jsx'), /flashTimer\.current = timers\.later\(\(\) => setFlashId\(null\), FOUND_MS \+ 50\);/);
  assert.match(read('src/lib/motion.js'), /export const FOUND_MS = 3200;/);
});

test('최신 메시지로: 늦게 그려진 그림으로 아래가 늘어도 마지막 글까지, 찾기 표시는 지우고, 사람이 위로 올렸을 때만 맨 아래 지키기를 풂', () => {
  const room = read('src/components/Room.jsx');
  assert.match(room, /const near = el\.scrollHeight - el\.scrollTop - el\.clientHeight < 80;\n    const movedUp = el\.scrollTop < lastTop\.current - 2;\n    lastTop\.current = el\.scrollTop;\n[\s\S]{0,200}if \(seekHold\.current\) return;\n    setStick\(near \|\| \(stick\.current && !movedUp\)\);/);
  assert.match(room, /setStick\(true\); \/\/ 굴러가는 사이 그림이 늦게 그려져/);
  assert.match(room, /!focus\.settled && !byId\.has\(focus\.messageId\)/);
  const app = read('src/App.jsx');
  assert.match(app, /const goLatest = \(\) => \{ setFocus\(null\); return loadRoom\(roomId, \{ keepMarker: true, latest: true \}\)/);
  assert.match(app, /if \(s\.messages\.some\(\(m\) => m\.id === want\)\) \{ setFocus\(\(f\) => \(f\?\.messageId === want \? \{ \.\.\.f, settled: true \} : f\)\); return; \}/);
  // 목록 읽기 도우미는 적용 함수를 (목록, 최신인지) 두 인자로 부르므로 상태 함수를 그대로 넘기지 않음(React 경고)
  assert.ok(!/turnListRead\([^)]*\), setTurn,/.test(app));
});

test('1,000건 넘는 채널에서 불러오지 않은 글로 한 번에: 옮기는 동안 맨 아래 지키기·이어 불러오기를 멈추고, 그리기 전에 바로 옮기고, 늦게 그려지는 그림에 밀리지 않게 붙잡음', () => {
  const room = read('src/components/Room.jsx');
  // 고르는 순간부터(앞뒤를 받아 오기 전부터) 멈춤. 받아 온 글이 줄어 맨 아래로 밀린 스크롤이 뒤쪽 글을 불러와 앞쪽(고른 글)을 잘라 내지 않게
  assert.match(room, /seekHold\.current = focus\?\.messageId \?\? null;\n    seekLoaded\.current = !!focus\?\.messageId && byId\.has\(focus\.messageId\);\n    pin\.current = null;\n    if \(focus\?\.messageId\) setStick\(false\);/);
  assert.match(room, /if \(seekHold\.current\) return;/);
  assert.match(room, /!prepend\.current && !seekHold\.current && el\.scrollTop < 120/);
  assert.match(room, /if \(stick\.current && !prepend\.current && !seekHold\.current\) el\.scrollTop = el\.scrollHeight;/);
  // 그리기 전에(useLayoutEffect) 옮기고, 방금 불러온 글이면 굴러가지 않고 바로
  assert.match(room, /useLayoutEffect\(\(\) => \{\n    if \(!focus\?\.messageId \|\| !byId\.has\(focus\.messageId\) \|\| jumpedFor\.current === focus\.nonce\) return;\n    const want = focus\.messageId, nonce = focus\.nonce, instant = !seekLoaded\.current;/);
  assert.match(room, /const smooth = !instant && !fillRef\.current && !far && !inView/);
  // 도착한 뒤 강조가 보이는 동안 그 글을 가운데에 붙잡고, 직접 스크롤하면 바로 풂
  assert.match(room, /const PIN_MS = FOUND_MS;/);
  assert.match(room, /if \(p && performance\.now\(\) < p\.until\) \{ el\.querySelector\(`\[data-mid="\$\{p\.id\}"\]`\)\?\.scrollIntoView\(\{ block: 'center', behavior: 'instant' \}\); rememberSoon\(\); return; \}/);
  assert.match(room, /const events = \['wheel', 'touchstart', 'pointerdown', 'keydown'\];/);
});

test('플랫폼을 고르는 칸: 로그인을 확인하지 못했을 뿐이면 사용 가능으로, 정말 필요할 때만 [로그인]', () => {
  const at = (info) => { const s = aiPickLabel(info, 'Codex'); return [s.ok, !!s.login, s.text]; };
  assert.deepEqual(at({ connected: true, available: true, login: 'unknown' }), [true, false, '사용 가능']);
  assert.deepEqual(at({ connected: true, available: true, login: 'needed' }), [false, true, '로그인 필요']);
  assert.deepEqual(at({ connected: true, available: false, login: 'unknown' }), [false, false, '설치 필요']);
  assert.deepEqual(at(null), [true, false, '확인 중']);
});
