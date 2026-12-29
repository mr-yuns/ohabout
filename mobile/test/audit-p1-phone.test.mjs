// 앱 전수 검사(2026-12-18, 채널 제외) 폰 P1 결함 고침을 지켜요: 서버 끊김 띠 잘림(PH-003), 작업 화면 칩 잘림(PH-004),
// 로그인 전·처음 설정의 Android 뒤로 가기(PH-005), 시트 ×·뒤로 가기로 쓰던 글이 묻지 않고 사라짐(PH-019).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
/** 선택자가 정확히 같은 규칙 하나의 본문 */
const rule = (css, selector) => {
  const at = css.indexOf(`\n${selector} {`);
  assert.notEqual(at, -1, selector);
  return css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at));
};

test('PH-003 앱 맨 위 안내 띠(로그인 화면 포함): 줄 수를 자르지 않아 문장이 끝까지 보이고 셋째 줄이 비치지 않음', () => {
  const body = rule(read('mobile.css'), ':is(.app, .m-auth) > .app-notice .app-notice-text');
  assert.doesNotMatch(body, /line-clamp/, '두 줄 자르기 없음');
  assert.doesNotMatch(body, /-webkit-box/);
  assert.match(body, /white-space: normal;/);
  assert.match(body, /overflow: visible;/, '공용 appNotice.css 의 넘침 숨김(한 줄 Mac 용)을 폰에서 풀어요');
  assert.match(body, /text-overflow: clip;/);
  // 띠 높이는 글만큼 늘어나요(높이를 고정하지 않음)
  assert.doesNotMatch(rule(read('ui/authm.css'), '.m-auth > .app-notice'), /(^|[ ;])(height|max-height):/);
  const pill = rule(read('mobile.css'), ':is(.app, .m-auth) > .app-notice');
  assert.doesNotMatch(pill, /(^|[ ;\n])(height|max-height):/);
  // 화면을 밀지 않고 떠 있어요. 덮인 줄은 그대로 눌리고 [다시 시도]만 알약이 받아요
  assert.match(pill, /position: fixed;[\s\S]*min-height: 32px;[\s\S]*pointer-events: none;/);
  assert.match(read('mobile.css'), /\.app-notice \.app-notice-refresh \{[^}]*pointer-events: auto; \}/);
  assert.doesNotMatch(read('mobile.css'), /\.app:has\(> \.app-notice\) > \.nav/);
});

test('PH-003 띠가 여러 줄로 늘어나면 실제 높이를 --note-h 로 알려 알림 줄(토스트)이 머리줄·알약 아래에 떠요', () => {
  const app = read('ui/MobileApp.jsx');
  // 띠가 있을 때만 재고(로그인 화면 .m-auth 띠는 해당 없음), 크기가 바뀌면 다시 재고, 사라지면 CSS 기본값(0·40)으로 돌아가요
  assert.match(app, /const noticeOn = !!user && \(connNote\.shown \|\| !!refreshFail\);/);
  const fx = app.slice(app.indexOf('const noticeOn ='), app.indexOf('}, [noticeOn, phase]);'));
  assert.match(fx, /document\.querySelector\('\.app > \.app-notice'\)/);
  assert.match(fx, /css\.setProperty\('--note-h', `\$\{Math\.max\(40, Math\.round\(el\.getBoundingClientRect\(\)\.height\) \+ 8\)\}px`\)/, '알약 아래 간격 8 까지');
  assert.match(fx, /new ResizeObserver\(fit\)/);
  assert.match(fx, /return \(\) => \{ ro\?\.disconnect\(\); css\.removeProperty\('--note-h'\); \};/);
  assert.match(fx, /if \(!el\) \{ css\.removeProperty\('--note-h'\); return undefined; \}/);
  // 효과는 조기 반환(phase boot·auth) 앞에 있어야 해요(훅 차례)
  assert.ok(app.indexOf('const noticeOn =') < app.indexOf("if (phase === 'boot') return"));
  // 알림 줄 자리는 --note-h 를 써요
  const css = read('mobile.css');
  assert.match(css, /:root \{ --toast-top: calc\(var\(--top\) \+ var\(--note-h\) \+ var\(--bar-row\) \+ var\(--sp-2\)\);/);
  assert.match(css, /:root:has\(\.app > \.app-notice\) \{ --note-h: 40px; \}/);
});

test('PH-004 작업 화면 입력칸: 두 칩이 한 줄에 다 안 들어가면 플랫폼 칩·보내기가 한 묶음으로 함께 다음 줄 오른쪽에 내려가 글이 다 보임', () => {
  const css = read('ui/tasks.css');
  assert.match(rule(css, '.ai-composer .composer-tools'), /flex-wrap: wrap;/);
  const meter = rule(css, '.ai-meter');
  assert.doesNotMatch(meter, /max-width: 46%/, '46% 로 나눠 줄어들던 상한 없음');
  assert.match(meter, /max-width: calc\(100% - var\(--tap\) - 2px\);/, '[그림] 옆 한 줄 안에서만 줄어요');
  // 칩과 보내기를 따로 줄바꿈하면 칩 폭이 (줄 폭 − 96 − 승인 칩, 줄 폭 − 50 − 승인 칩] 일 때 보내기만 홀로 다음 줄 왼쪽 끝으로 떨어졌어요(검토 지적).
  // 실측(375·390 × 승인 칩 있음/없음 × 칩 글 길이 × 보내기/멈추기)
  const end = rule(css, '.ai-composer-end');
  for (const decl of ['display: flex;', 'flex: 0 1 auto;', 'min-width: 0;', 'max-width: 100%;', 'margin-left: auto;']) assert.ok(end.includes(decl), decl);
  assert.match(rule(css, '.ai-composer-end .ai-chip'), /max-width: none;/, '칩 상한은 묶음 폭(보내기 자리를 뺀 줄)');
  assert.doesNotMatch(css, /\.ai-composer \.composer-tools \.ai-chip \{/, '칩만 따로 오른쪽으로 미는 규칙 없음');
  // 한 줄에 다 들어갈 때는 지금처럼 가운데 빈 칸이 남는 자리를 먹어 묶음이 오른쪽에 붙어요
  assert.match(read('ui/composer.css'), /\.composer-tools \.grow \{ flex: 1 1 auto; min-width: 0; \}/);
  // 차례: [그림] · 승인 방식 ……… [플랫폼 칩 · 보내기(멈추기)] — 보내기·멈추기 둘 다 묶음 안
  const src = read('ui/AiParts.jsx');
  assert.match(src, /\{foot\}\s*<span className="grow" \/>\s*(\{\/\*[^]*?\*\/\}\s*)?<span className="ai-composer-end">\s*\{chip\}\s*(\{\/\*[^]*?\*\/\}\s*)?\{busy \? \(\s*<button type="button" className=\{`composer-send stop\$\{typed \? ' side' : ''\}`\}[^]*?\) : null\}\s*\{busy && !typed \? null : \(\s*<button type="button" className=\{`composer-send\$\{canSend \? ' ready' : ''\}`\}[^]*?\)\}\s*<\/span>\s*<\/div>/);
  // 다른 입력칸(채널·질문·글 고치기)의 .composer-tools 는 건드리지 않아요: 묶음 클래스는 작업 입력칸에만
  for (const f of ['ui/Composer.jsx', 'ui/Ask.jsx', 'ui/MobileMessageEdit.jsx']) assert.doesNotMatch(read(f), /ai-composer-end/, f);
});

test('PH-005 Android 뒤로 가기: 로그인 전 단계·처음 설정(.m-auth)의 뒤로 단추를 눌러요', () => {
  const app = read('ui/MobileApp.jsx');
  assert.match(app, /const authBack = document\.querySelector\('\.m-auth \[data-back\]'\);\s*\n\s*if \(authBack\) \{ authBack\.click\(\); return; \}/);
  assert.doesNotMatch(app, /'\.auth \[data-back\]'/, 'Mac 클래스(.auth)는 폰 화면에 없어요');
  // 두 화면 모두 .m-auth 이고 뒤로 단추에 data-back
  assert.match(read('ui/Auth.jsx'), /<main ref=\{ref\} className="m-auth" data-kb-restore>[\s\S]*?className="icon-btn m-backb" data-back /);
  const setup = read('ui/Setup.jsx');
  assert.match(setup, /<main ref=\{stepsRef\} className="m-auth m-setup"/);
  assert.match(setup, /\{state\.i > 1 \? <button type="button" className="icon-btn m-backb" data-back disabled=\{savingConsent\}[^>]*onClick=\{\(\) => go\(state\.i - 1\)\}>/);
  // 첫 단계(뒤로 단추 없음)는 원래대로: 쌓인 화면이 있으면 뒤로, 없으면 앱을 내려요
  assert.match(app, /if \(stackRef\.current\.length > 1\) back\(\);\s*\n\s*else App\.minimizeApp\?\.\(\);/);
});

test('PH-019 시트 ×(=Android 뒤로 가기)도 tryClose: 쓰던 글이 있으면 먼저 묻고, 묻는 중이면 그 물음만 닫음', async () => {
  const parts = read('ui/parts.jsx');
  assert.match(parts, /className="sheet-cancel" data-close aria-label=\{look\.asking \? t\('mobile\.parts\.keepWriting'\) : t\('common\.close'\)\} onClick=\{asking \? keepWriting : tryClose\}/, '묻는 동안 화면 읽기 이름은 계속 쓰기');
  assert.doesNotMatch(parts, /className="sheet-cancel"[^>]*onClick=\{onClose\}/);
  // 글이 없으면 바로 닫히고(onClose), 바뀐 글이 있으면 묻는 줄
  assert.match(parts, /if \(dirty \?\? watch\.current\?\.changed\(\)\) \{ haptic\('press'\); setAsking\(true\); \} else onClose\(\);/);
  // Android 뒤로 가기는 열린 창의 [data-close](시트의 ×)를 눌러요 → 같은 길
  assert.match(read('ui/MobileApp.jsx'), /if \(modal\) \{ closeModal\(modal\); return; \}/);
  const { closeModal } = await import('../src/ui/backTargets.js');
  const seen = [];
  assert.equal(closeModal({ querySelector: (s) => { seen.push(s); return { click() {} }; } }), 'button');
  assert.deepEqual(seen, ['[data-close]']);
});
