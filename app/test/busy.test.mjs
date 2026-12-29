// 누르면 비동기 작업을 하는 단추의 처리 중 표시(lib/busy.js, ui.jsx 의 IconButton·BusyButton)와, 앱의 비동기 단추가 그것을 쓰는지
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { BUSY_MIN_MS, busyLeft, busyState, isThenable } from '../src/lib/busy.js';
import { quiet } from '../src/lib/quiet.js';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../src/${p}`, import.meta.url), 'utf8');

// 가짜 시계: wait(ms) 는 시계를 그만큼 옮기고 바로 끝남
function clock() {
  let t = 1000;
  const waits = [];
  return { now: () => t, wait: async (ms) => { waits.push(ms); t += ms; }, step: (ms) => { t += ms; }, waits };
}

test('최소 표시 시간: 켠 뒤 400ms 안에 끝나면 남은 만큼 더 보이고, 넘으면 바로 끔', () => {
  assert.equal(BUSY_MIN_MS, 400);
  assert.equal(busyLeft(1000, 1100), 300);
  assert.equal(busyLeft(1000, 1400), 0);
  assert.equal(busyLeft(1000, 2000), 0);
  assert.equal(busyLeft(0, 2000), 0, '켠 적이 없으면 0');
  assert.equal(busyLeft(1000, 1100, 250), 150);
  assert.ok(isThenable(Promise.resolve()) && isThenable({ then() {} }) && !isThenable(null) && !isThenable(3) && !isThenable({}));
});

test('처리 중 상태: Promise 를 돌려주면 처리 중, 끝날 때까지 다시 눌러도 처리 함수를 부르지 않고, 빨리 끝나도 최소 시간은 보임', async () => {
  const c = clock();
  const seen = [];
  const s = busyState({ now: c.now, wait: c.wait, onChange: (v) => seen.push(v) });
  let calls = 0;
  let finish;
  const fn = () => { calls += 1; return new Promise((r) => { finish = r; }); };
  const first = s.click(fn);
  assert.equal(s.busy, true);
  assert.deepEqual(seen, [true]);
  // 처리 중에 또 누름: 부르지 않음(중복 실행 방지)
  assert.deepEqual(s.click(fn), { skipped: true });
  assert.deepEqual(s.click(fn), { skipped: true });
  assert.equal(calls, 1);
  c.step(120);
  finish();
  await first.done;
  assert.deepEqual(c.waits, [280], '120ms 만에 끝나 280ms 더 보임');
  assert.equal(s.busy, false);
  assert.deepEqual(seen, [true, false]);
  // 오래 걸리면 끝나자마자 끔
  const slow = s.click(() => new Promise((r) => { c.step(900); r(); }));
  await slow.done;
  assert.deepEqual(c.waits, [280]);
  assert.equal(calls, 1);
});

test('처리 중 상태: 실패해도 끄고(알림은 처리 함수가), 동기 처리 함수는 처리 중 표시 없이 끝남, 처리 함수가 던져도 막히지 않음', async () => {
  const c = clock();
  const seen = [];
  const s = busyState({ now: c.now, wait: c.wait, onChange: (v) => seen.push(v) });
  const bad = s.click(() => Promise.reject(new Error('실패')));
  assert.equal(s.busy, true);
  await bad.done;
  assert.equal(s.busy, false);
  let n = 0;
  await s.click(() => { n += 1; }).done;
  assert.equal(n, 1);
  assert.deepEqual(seen, [true, false], '동기 처리 함수는 켜지 않음');
  await s.click(() => { throw new Error('바로 실패'); }).done;
  assert.equal(s.busy, false);
  await s.click(undefined).done;
  // 단추가 quiet(...) 로 감싼 처리 함수도 Promise 를 돌려줘 처리 중이 보임(실패는 삼킴)
  const q = quiet(Promise.reject(new Error('x')));
  assert.ok(isThenable(q));
  await q;
  assert.equal(quiet(undefined), undefined);
});

test('파일 되돌리기 충돌은 별도 저장 동작을 제공하고 원본 경로를 화면에서 받지 않는다', () => {
  const source = read('components/AiChat.jsx');
  assert.match(source, /err\.code === 'undo_conflict'/);
  assert.match(source, /이전 파일 따로 저장/);
  assert.match(source, /api\.undoCopy\(e\.id\)/);
  assert.doesNotMatch(source, /undoCopy\([^)]*path/);
});

test('공통 부품: IconButton·BusyButton 은 busy·aria-busy·aria-disabled·최소 표시 시간을 쓰고, 처리 중에는 처리 함수를 부르지 않음', () => {
  const ui = read('ui.jsx');
  const icon = ui.slice(ui.indexOf('export const IconButton = memo(function IconButton('), ui.indexOf('export function BusyButton('));
  // 2026-11 불러오기 표시 통일: 아이콘을 돌리는 spin 속성을 없앴어요. 처리 중이면 늘 아이콘 자리에 하나뿐인 스피너(.spin.md)가 돌아요.
  assert.match(icon, /busy = false, busyLabel, onClick/);
  assert.doesNotMatch(icon, /spin = false/);
  assert.match(icon, /useBusyClick\(busy, onClick\)/);
  assert.match(icon, /aria-busy=\{shown \|\| undefined\}/);
  assert.match(icon, /aria-disabled=\{shown \|\| rest\['aria-disabled'\] \|\| undefined\}/);
  assert.match(icon, /const tip = shown \? busyLabel \?\? '처리하는 중' : title \|\| label;/, '처리 중에는 말풍선이 짧은 처리 중 글');
  // 아이콘 자리에 스피너. 새로고침 단추(spinIcon)만은 새로고침 아이콘 자체가 돌아요(2026-12-14 소유자 결정, loading.css .icon-spin)
  assert.match(icon, /\{shown \? \(spinIcon \? <i className="spin icon-spin" aria-hidden="true">\{children\}<\/i> : <i className="spin md" aria-hidden="true" \/>\) : children\}/);
  const btn = ui.slice(ui.indexOf('export function BusyButton('));
  // 글 단추는 앞 아이콘 자리에 작은 스피너(.spin.sm)
  assert.match(btn, /\{shown && <i className="spin sm" aria-hidden="true" \/>\}/);
  assert.match(btn, /aria-busy=\{shown \|\| undefined\}/);
  const hook = ui.slice(ui.indexOf('export function useBusyClick('), ui.indexOf('export const IconButton = memo(function IconButton('));
  assert.match(hook, /if \(shown\) \{ e\?\.preventDefault\?\.\(\); return; \}/, '보이는 동안(최소 시간 포함)에는 눌러도 부르지 않음');
  assert.match(hook, /busyLeft\(since\.current, Date\.now\(\)\)/, '밖에서 넘긴 busy 도 최소 시간 동안 보임');
  // 확인 창의 승인도 처리 중 표시
  assert.match(ui, /<BusyButton className=\{danger \? 'btn danger-solid' : 'btn primary'\} busy=\{busy \|\| wait\} disabled=\{cant\} why=(?:\{'|")하나 이상 선택해 주세요\.(?:'\}|") aria-disabled=\{told\.fresh \|\| undefined\} onClick=\{act\} \{\.\.\.\(keyed \? SUBMIT_KEY : \{\}\)\}>\{approveLabel \?\? '승인'\}<\/BusyButton>/);
  // CSS(2026-11 불러오기 표시 통일): 옛 도는 모양(.icon-btn.busy.spin svg·.part-spin·.btn-spin)을 지우고 loading.css 의 .spin 하나만 써요.
  // 움직임 줄이기에서도 스피너는 돌고('일하는 중'이라는 정보), 처리 중 단추만 흐려져요. 아이콘·링크 단추도 막히면 흐림.
  const css = read('styles.css');
  assert.doesNotMatch(css, /\.icon-btn\.busy\.spin svg|\.part-spin \{|\.btn-spin \{|@keyframes spin/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\n  \.icon-btn\.busy, \.btn\.busy, \.link-btn\.busy \{ opacity: \.55; \}/);
  assert.match(css, /\.icon-btn:disabled \{ opacity: \.45;/);
  assert.match(css, /\.link-btn:disabled \{ opacity: \.45;/);
});

// 점검 표: 누르면 비동기 작업을 하는 단추와, 처리 중 표시를 어떻게 하는지(파일, 찾을 글)
const AUDIT = [
  // 목록 새로 고침 단추는 없애고 위로 당겨서 새로 고침(usePullRefresh)으로 바꿨습니다: 진행 표시는 PullRefresh 가 목록 맨 위에 보입니다.
  ['components/Home.jsx', /const pull = usePullRefresh\(onRefresh, \{ scrollRef: box, disabled: !onRefresh \|\| !!job \}\);/],
  // 당겨서 새로 고침은 제 표시(PullRefresh)가 있어 목록 머리의 다시 읽기 막대 없이(quiet) 읽습니다(움직임 점검).
  ['components/Home.jsx', /: Promise\.all\(\[readCheck\(true\), load\(true, false, true, true\), refreshAgentLimits\(\)\]\)\)\}/],
  ['components/Home.jsx', /<RetryButton onClick=\{\(\) => readCheck\(true\)\.then\(\(\) => load\(true\)\)\}>다시 확인<\/RetryButton>/], // '↻ + 글자' 한 단추(RetryButton 도 처리 중 ↻ 가 돎)
  ['components/Home.jsx', /<BusyButton className="btn sm primary" onClick=\{allowHome\}>이어 가기<\/BusyButton>/],
  ['components/SessionInfo.jsx', /const pull = usePullRefresh\(\(\{ silent \}\) => \(silent \? readGit\(\) : Promise\.all\(\[readGit\(\), mcp\.reload\(\)\]\)\)\);/],
  ['components/SessionInfo.jsx', /<IconButton label="이 작업 멈추기" busyLabel="멈추는 중" onClick=\{\(\) => stop\(task\)\}>/],
  // 사용량 줄의 ↻ 단추는 없앴어요(U-041): 작업 대화는 아래 끝에서 당기기(PullRefresh 가 진행을 보여요).
  ['components/AiChat.jsx', /usePullRefresh\(async \(\) => \{ await onRefresh\?\.\(\); setMeterReload\(\(n\) => n \+ 1\); \}/],
  ['components/AiChat.jsx', /<BusyButton className="btn sm" aria-describedby=\{id\} onClick=\{\(\) => api\.stop\(\)/],
  ['components/AiChat.jsx', /<RetryButton onClick=\{\(\) => api\.retry\(/],
  ['components/AiChat.jsx', /<BusyButton type="button" className="link-btn" onClick=\{\(\) => Promise\.resolve\(api\.memoryOpen/],
  ['components/McpList.jsx', /<BusyButton className="link-btn" busy=\{working\} busyText="다시 연결하는 중"/],
  ['components/AppNotice.jsx', /aria-busy=\{busy \|\| undefined\} onClick=\{\(\) => \{ void press\(\); \}\}>\n\s*<span className="retry-label">/],
  // 거절은 안전한 선택이라 보통 단추(최종 디자인 검토 B4: 두 앱 같은 [거절] [한 번 허용])
  ['dialogs/ApprovalDialog.jsx', /<BusyButton className="btn" onClick=\{\(\) => onAnswer\('deny'\)\}>\{req\.kind === 'mentionReply' \? '공유 안 함' : req\.kind === 'svcSettings' \? '안전 모드로 두기' : '거절'\}<\/BusyButton>/],
  ['dialogs/ApprovalDialog.jsx', /<BusyButton className="btn primary" disabled=\{req\.truncated[^}]*\}/],
  // 도구 승인 카드: [거절]·[이번만 승인]이 같은 답을 기다리므로 보내는 동안 둘 다 막아요(카드 하나의 busy)
  ['components/ApprovalAsk.jsx', /<button type="button" className="btn" disabled=\{busy\} onClick=\{\(\) => answer\('deny'\)\}>/],
  ['components/ApprovalAsk.jsx', /<button type="button" className="btn primary" disabled=\{busy \|\| /],
  ['dialogs/ChoiceDialog.jsx', /<BusyButton className="btn primary" disabled=\{!answerOf\(q\) \|\| busy\}/],
  // 공지 내리기는 펼친 공지 칸 ⋯ 메뉴의 항목이에요(U-031). 메뉴는 바로 닫히고, 내려간 공지가 사라지는 것이 결과예요.
  ['components/Room.jsx', /<BusyButton className="btn sm primary" onClick=\{\(\) => quiet\(onSummarize\(\)\)\}>요약<\/BusyButton>/],
  // 질문 카드의 예전 [내 AI로 조사]는 [내 AI에게 맡기기](대화 상자를 여는 단추)로 바뀌었고, 판정 초안의 버리기·그만두기가 처리 중 표시를 씁니다.
  ['components/Message.jsx', /<BusyButton className="link-btn" onClick=\{\(\) => window\.room\.aiTaskClose\(m\.roomId, draft\.id, 'discarded'\)/],
  ['components/Message.jsx', /<BusyButton className="btn sm" onClick=\{\(\) => quiet\(ctx\.onTicket\(m, 'ai'\)\)\}>/],
  ['components/FlowBar.jsx', /<BusyButton type="button" className="btn sm flow-bar-cta"/],
  ['dialogs/RoomDialogs.jsx', /<BusyButton className="btn primary" busy=\{busy\} disabled=\{!picked\.length\} why=(?:\{'|")사람을 선택해 주세요\.(?:'\}|") onClick=\{invite\} \{\.\.\.SUBMIT_KEY\}>/],
  ['dialogs/SpaceDialogs.jsx', /<BusyButton className="btn primary" busy=\{addBusy\} disabled=\{!adds\.length\} why=(?:\{'|")사람을 선택해 주세요\.(?:'\}|") onClick=\{addPicked\} \{\.\.\.SUBMIT_KEY\}>/],
  ['dialogs/SpaceDialogs.jsx', /<BusyButton className="btn sm" onClick=\{\(\) => reopen\(r\)\}>다시 열기<\/BusyButton>/],
  ['components/FilePreview.jsx', /<IconButton label=\{source\.saveText \|\| ['\"]다운로드['\"]\} onClick=\{run\(source\.save\)\}>/],
  ['components/InfoPanel.jsx', /<IconButton className="member-dm" label="\{name\} 님에게 메시지 보내기" busyLabel="다이렉트 메시지를 여는 중"/],
  ['dialogs/BookmarksDialog.jsx', /<IconButton label="북마크 해제" busyLabel="해제하는 중" onClick=\{\(\) => remove\(item\)\}>/],
  ['components/Auth.jsx', /<RetryButton className="btn primary lg au-go" busyText=\{unread \? '' : '연결하는 중'\} onClick=\{\(\) => onRetry\(\)\}>지금 다시 시도<\/RetryButton>/],
  ['dialogs/Settings.jsx', /<BusyButton className="btn primary" disabled=\{noName\} why=(?:\{'|\")이름을 입력해 주세요\.(?:'\}|\") onClick=\{saveProfile\}>저장<\/BusyButton>/],
  // 지운 자료는 되살릴 수 없어 위험 단추(btn danger)로 둡니다(docs/design/screens/settings.md).
  // 확인을 받은 뒤에만 처리 중(busy={wiping}): 확인 창이 떠 있는 동안 스피너가 돌지 않게(r6)
  ['dialogs/Settings.jsx', /<BusyButton className="btn sm danger-text" busy=\{wiping\} onClick=\{\(\) => \{ void wipe\(\); \}\}>/],
  ['dialogs/Settings.jsx', /<BusyButton className="btn sm" onClick=\{\(\) => window\.room\.keyAskOpen/],
  // 글자만 바꾸던 저장·보내기 단추(busy ? '…하는 중' : '…')도 BusyButton busyText 로
  ['components/Presets.jsx', /<BusyButton className="btn primary sm" busy=\{busy\} busyText="저장하는 중"/],
  ['components/Message.jsx', /<BusyButton className="btn primary sm" aria-describedby=\{id\} busy=\{busy\} busyText="저장하는 중" disabled=\{!text\.trim\(\)\} onClick=\{save\}>저장<\/BusyButton>/],
  ['components/RoomLink.jsx', /<BusyButton className="btn primary sm" aria-describedby=\{id\} busy=\{busy\} busyText="저장하는 중"/],
  ['components/ShareBox.jsx', /<BusyButton className="btn primary sm" busy=\{busy\} busyText=\{asking \|\| replying \|\| personal \? '보내는 중' : '[^']+'\}/],
  ['components/FlowPanel.jsx', /<BusyButton className="btn primary sm" busy=\{bulkBusy\} busyText="[^"]+"/],
  ['components/Auth.jsx', /<BusyButton type="submit" className="btn primary lg au-go" busy=\{busy\} busyText=\{busyText\}/],
  ['components/WorkspacePanel.jsx', /<BusyButton className="btn primary" busy=\{busy\} busyText="추가하는 중"/],
  ['dialogs/RoomDialogs.jsx', /<BusyButton className="btn primary" busy=\{busy\} busyText="만드는 중"/],
  ['dialogs/SpaceDialogs.jsx', /<BusyButton className="btn primary" busy=\{busy\} busyText="만드는 중"/],
  ['dialogs/FeedbackDialog.jsx', /<BusyButton className="btn primary" busy=\{!!sending\} busyText="보내는 중"/],
];

test('글자만 바꾸는 처리 중 단추가 다시 생기지 않게: 날 <button> 안에 {x ? \'…중\' : …} 글이 없음', () => {
  const files = ['App.jsx',
    ...readdirSync(new URL('../src/components/', import.meta.url)).filter((f) => f.endsWith('.jsx')).map((f) => `components/${f}`),
    ...readdirSync(new URL('../src/dialogs/', import.meta.url)).filter((f) => f.endsWith('.jsx')).map((f) => `dialogs/${f}`)];
  const bad = [];
  for (const f of files) {
    read(f).split('\n').forEach((line, i) => {
      if (/<button\b(?:=>|[^>])*className="(?:btn|link-btn)[^"]*"(?:=>|[^>])*>\{?\(?[\w.?!=' ]+ \? '[^']*중'/.test(line)) bad.push(`${f}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, []);
});

test('점검 표: 누르면 비동기 작업을 하는 단추가 처리 중 표시(IconButton busy·spin, BusyButton)를 씀', () => {
  const miss = AUDIT.filter(([f, re]) => !re.test(read(f))).map(([f, re]) => `${f}: ${re.source.slice(0, 80)}`);
  assert.deepEqual(miss, []);
});

test('새 단추가 빠지지 않게: 날 <button> 이 window.room(링크 열기 빼고)을 부르거나 async 처리 함수를 쓰면 BusyButton 이나 IconButton 으로', () => {
  const files = ['App.jsx', 'ui.jsx', 'ConfirmHost.jsx',
    ...readdirSync(new URL('../src/components/', import.meta.url)).filter((f) => f.endsWith('.jsx')).map((f) => `components/${f}`),
    ...readdirSync(new URL('../src/dialogs/', import.meta.url)).filter((f) => f.endsWith('.jsx')).map((f) => `dialogs/${f}`)];
  const bad = [];
  for (const f of files) {
    read(f).split('\n').forEach((line, i) => {
      for (const m of line.matchAll(/<button\b[^>]*onClick=\{([^}]*)/g)) {
        const h = m[1];
        if ((/window\.room\.(?!openExternal)/.test(h) || /^async\b/.test(h))) bad.push(`${f}:${i + 1}`);
      }
    });
  }
  assert.deepEqual(bad, []);
});
