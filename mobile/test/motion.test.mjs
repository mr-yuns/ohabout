// 폰 움직임(src/ui/motion.css): Mac(app/src/motion.css)과 같은 이름·길이·곡선을 쓰고, 움직임 줄이기를 켜면 멈춥니다.
// 2026-11: 사용자가 "앱이 전체적으로 부드럽게 움직이길" 원해 폰에도 Mac 과 같은 움직임 체계를 들였음.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ko } from './support/dict.mjs';

const read = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const phone = read('../src/ui/motion.css');
const mac = read('../../app/src/motion.css');
const shared = read('../../app/src/theme/tokens.css'); // --ease-out 은 Mac·폰 공용 토큰 파일 하나에만 둡니다
const tokens = (src) => Object.fromEntries([...src.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/(--(?:ease|dur|spring)-?[a-z-]*):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));

test('움직임 토큰은 Mac 과 같은 이름·값, --ease-out 은 공용 토큰 파일 하나에만', () => {
  const p = tokens(phone);
  const m = tokens(mac);
  // 2026-12: 작은 부품의 스프링 토큰(--spring·--spring-pop·--dur-spring·--dur-pop)도 같은 값(폰 화면 적용은 아직)
  for (const name of ['--ease-soft', '--ease-in', '--dur-press', '--dur-fast', '--dur', '--dur-slow', '--dur-leave', '--spring', '--spring-pop', '--dur-spring', '--dur-pop']) {
    assert.ok(m[name], name);
    assert.equal(p[name], m[name], name);
  }
  // 곡선은 Mac·폰이 같이 읽는 theme/tokens.css 에만 정의합니다(움직임 파일이 따로 정의해 덮어쓰지 않음).
  assert.ok(tokens(shared)['--ease-out'], '공용 토큰에 --ease-out');
  assert.equal(p['--ease-out'], undefined, '폰 움직임 파일에 --ease-out 정의 없음');
  assert.equal(m['--ease-out'], undefined, 'Mac 움직임 파일에 --ease-out 정의 없음');
});

// 2026-11 불러오기·처리 중 표시 통일(docs/design/principles.md 8절): 도는 표시는 공용 .spin(@app/loading.css) 하나라
// 움직임 줄이기 예외도 옛 .spinner 대신 .spin 이에요.
test('움직임 줄이기·VoiceOver: 흐르는 움직임을 멈추고 시트는 바로 뜸, 도는 표시(.spin)는 남김', () => {
  assert.match(phone, /:where\(html\[data-reduced-motion\]\) \*:not\(\.spin\)[^{]*\{[^}]*animation-iteration-count: 1 !important/);
  assert.match(phone, /html\[data-instant-sheet\][^{]*\.sheet[^{]*\{ animation: none !important/);
  assert.match(read('../src/main.jsx'), /import '\.\/ui\/motion\.css'/, '앱이 움직임 파일을 불러옴');
  assert.match(read('../src/main.jsx'), /import '@app\/loading\.css'/, '공용 불러오기 표시(.spin·.load-bar·.sk·.ai-shimmer)를 불러옴');
});

// 2026-11 불러오기 표시 통일: 예전에는 다시 받는 동안 막대 + 줄 위 빛 물결(row-sheen)을 함께 보이고, 빛이 한 번은 지나가도록
// 목록을 0.9초 붙잡았어요(REFRESH_MIN_MS). 일하는 중 줄은 알약 + 로고 둘레 호(busy-ring) + 줄 빛 물결이었어요.
// 이제 '한 영역에 표시 하나'·'읽는 내용 위에는 흐르지 않음'·'표시를 위해 데이터를 늦추지 않음' 규칙이라 아래처럼 바꿔 단언해요.
test('에이전트 탭: 다시 받을 때는 막대 하나(300ms 뒤), 목록은 바로, 당기는 동안 막대 없음, 일하는 중은 줄 끝 스피너 하나', () => {
  // 줄 위 빛 물결·로고 둘레 호·숨 쉬는 알약은 없어요.
  assert.doesNotMatch(phone, /row-sheen|\.task-screen\.refreshing|busy-ring|@property --busy-a/);
  assert.doesNotMatch(read('../src/ui/tasks.css'), /task-busy|task-breathe/);
  const home = read('../src/ui/HomeAi.jsx');
  // 막대는 공용 .load-bar 를 늘 그려 두고 .on 으로 켜요. 켜는 때는 loadIndicator(한 영역에 표시 하나) + useShownWhile(300ms 지연·500ms 최소)이 정해요.
  assert.match(home, /className=\{`load-bar\$\{bar \? ' on' : ''\}`\}/);
  // 최종 검토 B3: 이번에 받기 전의 기억한 빈 목록은 '보이는 목록'이 아니라 뼈대 자리라 막대를 켜지 않아요(뼈대와 막대가 겹치지 않게).
  assert.match(home, /useShownWhile\(loadIndicator\(\{ hasData: svc \? !!svcList\.bots : !!rows && !waitingFirst, pullBusy, refreshing: svc \? svcList\.loading : refreshing, offline \}\) === 'bar'\)/);
  // 표시를 보이려고 목록을 붙잡지 않아요.
  assert.doesNotMatch(home, /REFRESH_MIN_MS|\bhold\b/, '받은 목록은 오는 즉시 그림');
  // 당겨서 새로 고침·[다시 확인]·[다시 시도]에서는 막대(refreshing)를 켜지 않아요(누른 자리의 스피너만, 최종 검토 G1).
  // 당긴 바로 뒤(2초 안)에 저절로 다시 받을 때도 막대를 켜지 않아요(U-119: 막대는 자동 새로고침에만).
  assert.match(home, /setRefreshing\(!opts\?\.pull && !opts\?\.manual && started - pulledAt\.current > PULL_QUIET_MS\)/);
  // 빈 화면에는 [다시 확인] 단추도 당기라는 글도 없어요: 연결하고 오면 저절로 바뀌어요(useConnectWatch)
  assert.doesNotMatch(home, /settings\.agents\.recheck|pullToCheck/);
  assert.match(home, /useConnectWatch\(remote, active && noAgents, load\);/);
  // 일하는 중 줄은 시각 아래 강조색 스피너 하나, 화면 읽기 이름은 '진행 중' 그대로.
  assert.match(home, /: r\.busy \? <Spinner small accent \/>/);
  // 한도 기다림·백그라운드만 도는 줄은 그 꼬리 글(설계 agent-visibility), 기다림·지난 시간 꼬리가 있으면 그 글('승인 기다림'·'진행 중 3분', 단계 C G2)
  assert.match(home, /r\.busy && !tailText && !waitTail && t\('mobile\.aiHome\.busy'\)/);
  assert.equal(ko('mobile.aiHome.busy'), '진행 중');
  assert.match(home, /lastSeen\.get\(seenKey\(sid\)\)/, '다시 들어오면 보던 목록을 바로 보임');
  assert.match(home, /const seenKey = \(s\) => `\$\{room\.epoch \?\? 0\}:\$\{s\}`/, '로그인마다 따로 기억(다른 계정 목록이 보이지 않음)');
});

test('계속 움직이는 표시는 공용 loading.css 의 넷과 결정형뿐: 폰 CSS 에 무한 반복 움직임이 없음', () => {
  for (const file of ['../src/mobile.css', '../src/ui/motion.css', '../src/ui/tasks.css', '../src/ui/room.css', '../src/ui/conversations.css', '../src/ui/activity.css', '../src/ui/entry.css', '../src/ui/roomDetails.css']) {
    assert.doesNotMatch(read(file), /\binfinite\b/, file);
  }
  assert.doesNotMatch(read('../src/mobile.css'), /\.spinner\b|@keyframes (spin|shimmer|breathe|pulse|ai-pulse)\b/, '옛 스피너·뼈대 물결·숨 쉬는 로고·점은 지움');
});

// 2026-12 고르는 부품 통일: 스위치 손잡이는 Mac(.toggle i, app/src/interact.css)과 같은 스프링으로 transform 이 미끄러지고, 바탕색은 옅게 바뀌어요.
test('스위치: 손잡이는 transform 스프링(Mac 과 같음), 바탕은 옅게, 움직임 줄이기면 바로', () => {
  assert.match(phone, /\.switch::after \{ transition: transform var\(--dur-spring\) var\(--spring\), width var\(--dur-fast\) var\(--ease-soft\); \}/);
  assert.match(read('../../app/src/interact.css'), /\.toggle i \{ transition: transform var\(--dur-spring\) var\(--spring\)/, 'Mac 손잡이와 같은 곡선');
  assert.match(phone, /\.switch, input\.switch \{ transition: background-color var\(--dur\) var\(--ease-soft\); \}/);
  // 손잡이 자리는 justify-content 가 아니라 transform 으로 옮겨요
  const base = read('../src/mobile.css');
  assert.match(base, /\.switch:checked::after \{ transform: translateX\(20px\); \}/);
  assert.doesNotMatch(base, /\.switch[^{]*\{[^}]*justify-content/);
  assert.match(read('../../app/src/ui/slide.css'), /:where\(html\[data-reduced-motion\]\) \.switch::after \{ transition: none !important; \}/);
});
