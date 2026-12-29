// 큰 글씨(html.large-text, 22px 부터)의 설정 줄·쪽 제목(S2M-13)과 글자를 따라 커지는 얼굴 줄(S2M-12). 보통 크기의 모양은 바뀌지 않아요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const css = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const rule = (text, sel) => { const at = text.indexOf(`${sel} {`); assert.ok(at >= 0, sel); return text.slice(at, text.indexOf('}', at)); };

test('설정 값은 제목 아래 줄로: 낱말이 한 글자씩 꺾이지 않아요', () => {
  const m = css('mobile.css');
  assert.match(rule(m, '.large-text .nav-row:has(> .nav-value)'), /display: grid; grid-template-columns: auto minmax\(0, 1fr\) auto auto;/);
  assert.match(rule(m, '.large-text .nav-row > .nav-value'), /grid-area: 2 \/ 2;[^}]*max-width: 100%;[^}]*text-align: left;/);
  assert.match(rule(m, '.large-text .nav-row:has(> .nav-value) > .nav-text'), /max-width: none/);
  assert.match(rule(m, '.large-text .nav-more > .nav-sep'), /display: none/, '색 이름은 가운뎃점 없이 아래 줄에');
});

test('쪽 제목은 양옆 단추 너비만 비우고 두 줄까지', () => {
  const m = css('mobile.css');
  // 옆 칸을 25%로 비우는 규칙(.bar:has(> .bar-side.end:empty))보다 세야 해요
  assert.match(m, /\.large-text \.bar:is\(:has\(> \.bar-side\), :has\(> \.bar-side\.end:empty\)\) \{ --tap: 44px; grid-template-columns: minmax\(var\(--tap\), max-content\) minmax\(0, 1fr\)/);
  assert.match(rule(m, '.large-text .bar-title h1'), /-webkit-line-clamp: 2; white-space: normal/);
});

test('채널 줄: 날짜 옆에 이름이 일곱 글자 반도 안 들어가면 날짜가 다음 줄로(이름이 한 글자만 남던 것, S5P-43)', () => {
  const m = css('mobile.css');
  assert.match(rule(m, '.large-text .room-line:has(> .room-when)'), /flex-wrap: wrap/);
  assert.match(rule(m, '.large-text .room-line:has(> .room-when) > .room-name'), /flex: 1 1 7\.5em; max-width: max-content/, '날짜 옆에 일곱 글자 반이 들어가면 한 줄(재검토 P4)');
  assert.match(rule(m, '.large-text .room-line:has(> .room-when):has(> .room-flag) > .room-name'), /flex-basis: min\(7\.5em, calc\(100% - 34px\)\)/, '별·알림 끔 표시는 이름 옆에(아랫줄에 혼자 떨어지지 않게)');
  assert.match(rule(m, '.large-text .room-line > :nth-last-child(2):has(+ .room-when)'), /margin-inline-end: auto/, '한 줄에 들어가면 날짜는 예전처럼 오른쪽 끝');
  assert.match(rule(m, '.large-text .room-line > .room-when'), /margin-left: 0/, '아랫줄에서는 왼쪽부터');
  // 작업·서비스 봇 줄도: 이름이 여섯 글자도 안 들어가면
  const task = css('ui/tasks.css');
  assert.match(rule(task, '.large-text .task-row-line:has(> .task-when)'), /flex-wrap: wrap/);
  assert.match(rule(task, '.large-text .task-row-line > strong'), /flex-basis: 6em/);
});

test('머리글 글자는 화면 폭에 견줘 한도가 있고, 채널 이름은 한 줄에서 줄임표로 끝나요(S5P-43)', () => {
  const m = css('mobile.css');
  assert.match(m, /\.large-text \.bar-title h1 \{ font-size: min\(var\(--fs-lg\), 8\.8vw\); \}/);
  assert.match(rule(m, '.large-text .bar-title p'), /font-size: min\(var\(--fs-xs\), 7vw\)/);
  assert.match(rule(m, '.large-text .bar-title .room-details-trigger-sub'), /font-size: min\(var\(--fs-xs\), 7vw\)/);
  assert.match(rule(m, '.large-text .bar-side .bar-back-n'), /--h-count: min\(1\.125rem, 8vw\); font-size: min\(var\(--fs-caption\), 5\.5vw\)/, '뒤로 단추 옆 수도');
  assert.match(rule(m, '.large-text .room-screen > .bar .bar-title h1'), /display: block/, '여러 줄 상자 안에 단추가 있으면 아이폰이 줄임표 없이 잘라요');
});

test('표시(.chip)의 바탕은 큰 글씨를 다 감싸고, 찾기 칸의 안내 글은 줄임표로 끝나요(S5P-44)', () => {
  const m = css('mobile.css');
  assert.match(rule(m, ':is(.m-savedin, .large-text) .chip, .large-text .kind-chip'), /height: auto; min-height: var\(--h-tag\)/);
  assert.match(rule(m, ':is(.search, .ms-field) input:placeholder-shown'), /text-overflow: ellipsis/);
  assert.match(rule(css('ui/settingsm.css'), '.large-text .sheet-actions:not(.one, .stack)'), /flex-wrap: wrap/, '시트의 두 단추는 글 폭만큼 나누고 모자라면 두 줄');
});

test('굴려서 접힌 탭 제목도 큰 제목과 같은 한도라, 굴릴 때 제목이 커지지 않아요(S5P-48)', () => {
  const m = css('mobile.css');
  const cap = /font-size: min\(var\(--fs-hero\), ([\d.]+vw)\)/.exec(rule(m, '.large-text .tab-screen .scroll .big-title'))?.[1];
  assert.ok(cap);
  assert.ok(rule(m, '.large-text .tab-screen > .tab-top .toolbar-title').includes(`font-size: min(var(--fs-lg), ${cap})`));
});

test('한 줄 칸의 안내 글은 큰 글씨에서 줄임표로 끝나요: 여러 줄 칸(textarea)은 ::placeholder 에도 적어야 iOS 가 지켜요(S5P-50)', () => {
  const m = css('mobile.css');
  assert.match(rule(m, '.large-text input:placeholder-shown'), /text-overflow: ellipsis/);
  const [, shown, boxes, body] = /\.large-text :is\(([^)]*)\):placeholder-shown,\s*\.large-text :is\(([^)]*)\)::placeholder \{([^}]*)\}/.exec(m) || [];
  assert.equal(shown, boxes);
  assert.deepEqual(boxes?.split(', '), ['.composer-input', '.memo-new .memo-input', '.work-say > textarea', '.pm-own textarea']);
  assert.match(body, /white-space: nowrap; overflow: hidden; text-overflow: ellipsis/);
  // 한 줄로 시작하는 칸(rows={1})은 모두 이 넷 가운데 하나예요
  const dir = new URL('../src/ui/', import.meta.url); let seen = 0;
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.jsx'))) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    for (const at of src.matchAll(/<(?:textarea|AutoTextarea)\s/g)) {
      const tag = src.slice(at.index, at.index + 400).split('/>')[0];
      if (!tag.includes('rows={1}')) continue;
      seen += 1;
      const own = f === 'Approvals.jsx' && src.slice(0, at.index).match(/^function (\w+)/gm)?.at(-1) === 'function OwnAnswer'; // 질문 카드의 직접 입력: .pm-own 안에 그려요(AskQuestion.jsx Field)
      assert.ok(own || /composer-input|memo-input/.test(tag) || /className="work-say">\s*$/.test(src.slice(0, at.index)), `${f}: ${tag.slice(0, 80)}`);
    }
  }
  assert.ok(seen >= 6, String(seen));
  // 보조 에이전트에게 말하기: 줄 높이 22px 에 갇히지 않고, 한 줄이면 글자와 단추가 세로 가운데(같은 높이 --one 을 나눠 써요)
  const say = css('ui/workSheet.css');
  assert.match(rule(say, '.large-text .work-say > textarea'), /min-height: var\(--one\); padding-block: calc\(\(var\(--one\) - var\(--line\)\) \/ 2\); line-height: var\(--line\)/);
  assert.match(rule(say, '.large-text .work-say > .composer-send'), /height: var\(--send\); margin-bottom: calc\(\(var\(--one\) - var\(--send\)\) \/ 2\)/);
});

test('사진 시트의 [보내기] 바탕은 글자를 감싸고, 글자와 함께 커지던 그림·얼굴 칸은 멈춰요(S5P-50)', () => {
  assert.match(rule(css('ui/photoSheet.css'), '.large-text .ps-use'), /height: auto; min-height: 36px;/);
  const set = css('ui/settingsm.css'); const w = /width: (min\([^)]*\)); height: \1;/.exec(rule(set, '.large-text .device-row .kind-icon'))?.[1];
  assert.ok(w, '기기 그림 칸');
  assert.ok(rule(set, '.large-text .device-row + .device-row::before').includes(`left: calc(16px + ${w} + 12px)`), '사이 선은 이름이 시작하는 자리부터');
  assert.match(rule(css('ui/activity.css'), '.large-text .turn-row .avatar'), /font-size: min\(var\(--fs-base\), [\d.]+vw\)/, '질문 목록의 얼굴 글자');
});

test('알림·스레드 줄: 글과 시각이 나란히 못 서면 시각이 아랫줄로 가고, 그림은 글 옆에 남아요', () => {
  const a = css('ui/activity.css');
  assert.match(rule(a, '.large-text :is(.activity-feed, .my-threads) .note-row:has(> .note-when)'), /flex-wrap: wrap/);
  assert.match(rule(a, '.large-text :is(.activity-feed, .my-threads) .note-row > .note-text:has(+ .note-when)'), /flex-basis: min\(8em, 100%\)/);
  assert.match(rule(a, '.large-text .activity-feed .note-row:has(> .kind-icon ~ .note-when)'), /padding-left: calc\(var\(--gut\) \+ 48px\)/);
  assert.match(rule(a, '.large-text .activity-feed .note-row:has(> .note-when) > .kind-icon'), /position: absolute; left: var\(--gut\)/);
});

test('작업 줄: 플랫폼 이름과 상태가 한 줄에 다 못 들어가면 상태가 아랫줄로, 이름은 온전히. 폴더는 남는 자리만', () => {
  assert.match(css('ui/HomeAi.jsx'), /<small><span className="task-lead">\{r\.pinned[^\n]*?<span className="task-ai">\{platformLabel\}<\/span><\/span>\{place \?/, '고정·잠금 그림은 이름과 한 덩어리');
  const task = css('ui/tasks.css');
  assert.match(rule(task, '.task-lead'), /display: contents/, '보통 글자에서는 상자가 없어 예전과 같아요');
  assert.match(rule(task, '.large-text .task-row-line.sub'), /flex-wrap: wrap/);
  assert.match(rule(task, '.large-text .task-row-line.sub > small'), /flex: 1 1 auto; width: min-content/);
  assert.match(rule(task, '.large-text .task-line .task-where'), /flex: 1 1 5\.5em; width: 0; min-width: 0/, '폴더가 이름 줄의 폭을 늘리지 않게');
  assert.match(rule(task, '.large-text .task-ai'), /min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap/);
});

test('큰 글씨의 얼굴은 화면 폭에 견줘 멈추고, 사이 선도 같은 자리부터(얼굴이 이름을 밀어내지 않게)', () => {
  const m = css('mobile.css');
  const size = (k) => { const base = new RegExp(`\\n\\.avatar\\.${k} \\{ width: ([\\d.]+rem);`).exec(m)[1]; const cap = /width: (min\(([\d.]+rem), [\d.]+vw\)); height: \1; font-size: min\(/.exec(rule(m, `:where(.large-text) .avatar.${k}`)); assert.ok(cap, k); assert.equal(cap[2], base, k); return cap[1]; };
  for (const k of ['xs', 'sm', 'xl', 'xxl']) size(k);
  assert.match(rule(m, '.large-text .presence'), /width: (min\(\.8rem, [\d.]+vw\)); height: \1/, '접속 점도 같은 비로(얼굴을 덮었어요)');
  const md = size('md'); const lg = size('lg');
  assert.ok(rule(m, '.large-text .rows.sheet-people > li + li::before').includes(md));
  assert.ok(rule(m, '.large-text .rows.pick-rows > .pick-li + .pick-li:not(:has(> .pick-body.wide))::before').includes(lg));
  const org = css('ui/orgAdmin.css');
  assert.ok(rule(org, '.large-text .ua-row + .ua-row::before').includes(lg));
  assert.ok(rule(org, '.large-text .ua-pick > .ua-main + .ua-main::before').includes(lg));
  assert.match(rule(css('ui/roomDetails.css'), '.ri-face .avatar.md'), /width: 2\.25rem; height: 2\.25rem/, '채널 정보의 얼굴 줄만 글자를 따라 커져요(S2M-12)');
});

test('이름이 먼저: 옆의 시각·단추가 이름을 밀어내면 아랫줄로 가요(목록·글 머리·내 말풍선)', () => {
  const m = css('mobile.css'); const room = css('ui/room.css');
  assert.match(rule(m, '.large-text :is(.sheet-person-name, .person-name)'), /-webkit-line-clamp: 2; white-space: normal/);
  assert.match(rule(css('ui/roomDetails.css'), '.large-text .room-details-members li.has-role'), /flex-wrap: wrap/, '구성원의 내 줄: [역할 바꾸기]');
  assert.match(rule(css('ui/reportsBlocks.css'), '.large-text .block-row'), /flex-wrap: wrap/, '차단한 사용자: 차단 해제');
  assert.match(rule(css('ui/activity.css'), '.large-text .turn-line'), /flex-wrap: wrap/, '나에게 온 질문: 시각');
  assert.match(rule(css('ui/activity.css'), '.large-text .turn-line b'), /flex: 1 1 auto/);
  assert.match(rule(css('ui/home.css'), '.large-text .home-screen .home-group h2'), /flex-wrap: wrap/, '묶음 제목');
  assert.match(rule(room, '.large-text .room-screen .msg-head'), /flex-wrap: wrap/, '글 머리: 플랫폼·시각');
  assert.match(rule(room, '.large-text .room-screen .mine-line'), /flex-wrap: wrap-reverse; align-items: flex-start/, '내 말풍선: 시각은 아래');
  assert.match(rule(room, '.large-text .room-screen .mine-line > .mine-bubble'), /flex: 1 1 8rem; max-width: max-content/);
  assert.match(rule(css('ui/aiChip.css'), '.large-text .ai-chip:not(.fit) .ai-chip-effort'), /flex: 0 99999 auto; min-width: 0/, '모델 칩: 추론 강도가 먼저');
  assert.match(css('ui/aiChip.css'), /@container composer-tools \(max-width: 12rem\) \{ \.large-text \.ai-chip:not\(\.fit\) \.ai-chip-effort \{ display: none; \} \}/, '"· …"만 남지 않게');
  assert.match(rule(css('ui/stageFlow.css'), '.large-text :is(.sf-owner, .sf-faces, .sf-tasks > li)'), /flex-wrap: wrap/, '진행 단계: 담당자·얼굴·시작');
});

test('큰 글씨에서 글 머리의 점은 꺾인 줄 끝에 남지 않고, 긴 부름은 말풍선 밖으로 나가지 않아요', () => {
  const room = css('ui/room.css');
  assert.match(rule(room, '.large-text .room-screen .msg-head > .msg-role::after'), /content: none/);
  assert.match(rule(room, '.large-text .room-screen .msg-body .mention'), /white-space: normal; overflow-wrap: anywhere; text-align: start/);
  assert.match(rule(css('ui/activity.css'), '.large-text .turn-room'), /display: inline-block/, '"#"만 줄 끝에 남지 않게');
});

test('얼굴 칸은 얼굴보다 작아지지 않고, 줄이 좁으면 얼굴을 줄여 [사람 초대]를 남겨요. 보통 글자(17px)는 44 그대로(S2M-12)', () => {
  const r = css('ui/roomDetails.css');
  assert.match(css('mobile.css'), /\.avatar\.md \{ width: 2\.25rem;/);
  assert.match(rule(r, '.ri-faces'), /container-type: inline-size;/);
  const [, w, , rem, px] = /width: (max\((\d+)px, calc\(([\d.]+)rem \+ ([\d.]+)px\)\)); height: \1;/.exec(rule(r, '.ri-face'));
  assert.ok(w);
  const cell = (fs) => Math.max(44, rem * fs + Number(px));
  const cuts = [...r.matchAll(/@container \(max-width: calc\(([\d.]+)rem \+ ([\d.]+)px\)\) \{ \.ri-face:not\(\.add\):nth-child\(n \+ (\d)\) \{ display: none; \} \}/g)].map((x) => x.slice(1).map(Number));
  const media = [...r.matchAll(/@media \(max-width: (\d+)px\) \{ \.ri-face:not\(\.add\):nth-child\(n \+ (\d)\)/g)].map((x) => x.slice(1).map(Number));
  assert.deepEqual([cuts.length, media.length], [5, 2]);
  assert.equal(cell(17), 44);
  for (let fs = 15; fs <= 34; fs += 0.5) for (let vw = 320; vw <= 430; vw += 1) {
    const row = vw - 56; // 화면 여백 16 + 카드 안쪽 12, 양쪽
    const by = (list, hit) => Math.min(6, ...list.filter(hit).map((x) => x.at(-1) - 1));
    const plain = by(media, ([max]) => vw <= max);
    const shown = Math.min(plain, by(cuts, ([a, b]) => row <= a * fs + b));
    assert.ok(cell(fs) > 2.25 * fs, `${fs}px 얼굴이 칸보다 큼`);
    assert.ok((shown + 1) * cell(fs) <= row + 0.5, `${vw} 폭 ${fs}px 에 얼굴 ${shown}`);
    if (fs === 17) assert.equal(shown, plain, `${vw} 폭 보통 글자의 얼굴 수는 그대로`);
  }
});

test('목록·가입 신청의 글자가 잘리지 않아요', () => {
  assert.match(css('ui/home.css'), /:is\(\.large-text, \.large-text \.home-screen \.home-group\) \.room-row \.avatar\.lg \{ font-size: min\(/);
  assert.match(rule(css('ui/orgAdmin.css'), '.large-text .ua-name > *'), /white-space: normal/);
});

test('강조색 이름은 두 줄이 되어도 동그라미 아래 가운데예요', () => {
  assert.match(rule(css('mobile.css'), '.accent-swatch'), /text-align: center/); // [직접 선택]만 label 이라 단추처럼 저절로 가운데가 아니에요
  assert.match(rule(css('ui/setupm.css'), '.m-swatch :is(button, label)'), /text-align: center/);
});

test('강조색은 보통 글자에서 한 줄에 다섯이고, 글자가 커져 이름이 들어가지 않으면 칸 수가 줄어요', async () => {
  const { longestWord } = await import('../src/ui/textSize.js');
  const names = async (lang) => { const a = (await import(`../../app/core/i18n/${lang}/settings.mjs`)).default.accent; return ['blue', 'indigo', 'violet', 'pink', 'red', 'orange', 'green', 'teal', 'mono', 'custom'].map((k) => a[k]); };
  const en = longestWord(await names('en')), ko = longestWord(await names('ko'));
  assert.deepEqual([en, ko], [4, 2]);
  const sub = Number(/--fs-sub: ([\d.]+)rem/.exec(css('mobile.css'))[1]);
  // 폭에서 화면 여백 20 + 카드 안쪽 12(양쪽)를 뺀 줄에 들어가는 칸 수
  const cols = (vw, fs, word) => Math.floor((vw - 64) / Math.max((vw - 64) * 0.18, word * sub * fs));
  for (const vw of [375, 390, 402, 430]) for (const word of [en, ko]) assert.equal(cols(vw, 17, word), 5, `${vw}`);
  for (const vw of [320, 375, 390, 430]) for (let fs = 17; fs <= 34; fs += 1) assert.ok((vw - 64) / cols(vw, fs, en) >= en * sub * fs, `${vw} ${fs}`);
  assert.equal(cols(390, 30, ko), 5, '두 글자 이름은 큰 글자에서도 다섯');
  for (const [file, sel] of [['ui/setupm.css', '.m-swatch'], ['mobile.css', '.accent-picker']]) assert.match(rule(css(file), sel), /grid-template-columns: repeat\(auto-fill, minmax\(max\(18%, calc\(var\(--word\) \* var\(--fs-sm\)\)\), 1fr\)\);/, sel);
  assert.doesNotMatch(rule(css('ui/setupm.css'), '.m-swatch :is(button, label)'), /max-width/, '칸이 넓어지면 이름도 그만큼');
  for (const f of ['ui/Setup.jsx', 'ui/Me.jsx']) assert.match(css(f), /'--word': longestWord\(/, f);
});

test('가입·처음 설정의 큰 제목은 가장 좁은 폭의 가장 큰 글자에서도 낱말이 꺾이지 않아요. 보통 크기는 그대로', async () => {
  const { longestWord } = await import('../src/ui/textSize.js');
  const hero = Number(/--fs-hero: ([\d.]+)rem/.exec(css('mobile.css'))[1]);
  const cap = Number(/font-size: min\(var\(--fs-hero\), ([\d.]+)vw\)/.exec(rule(css('ui/authm.css'), '.m-auth h1'))?.[1] ?? Infinity);
  const size = (vw, fs) => Math.min(hero * fs, cap * vw / 100);
  for (const lang of ['ko', 'en']) {
    const steps = (await import(`../../app/core/i18n/${lang}/onboarding.mjs`)).default.steps;
    const word = longestWord(['profile', 'look', 'notify'].map((k) => steps[k].label));
    for (const vw of [320, 375, 390, 430]) for (const fs of [17, 22, 30]) assert.ok(word * size(vw, fs) <= vw - 36, `${lang} ${vw}/${fs}`);
  }
  for (const vw of [320, 375, 430]) assert.equal(size(vw, 17), hero * 17);
});
