// 기본 진행 단계·담당 역할 이름(Task 4.5): Mac 화면이 보는 사람의 언어로 그리는지.
// en 은 단계·역할 칩에 한글이 없고, ko 는 원래 글 그대로. 직접 쓴 이름('Growth')은 두 언어에서 쓴 그대로.
// i18nMiscUi.test.mjs 와 같은 방식(esbuild 로 한 번에 묶어 renderToStaticMarkup).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-i18n-stages-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
const exp = (names, p) => `export { ${names} } from ${JSON.stringify(src(p))};`;
fs.writeFileSync(entry, [
  exp('I18nProvider', 'lib/i18n.jsx'),
  exp('default as StageEditor', 'components/StageEditor.jsx'),
  exp('FlowStages', 'components/FlowPanel.jsx'),
  exp('RoomHeader', 'components/Room.jsx'),
  exp('ChipChoice, RoleField', 'dialogs/RoomDialogs.jsx'),
  exp('mentionRole', 'components/MentionList.jsx'),
  exp('memberSub, profileLines, profilePerson', 'lib/members.js'),
  exp('advanceAsk, claimLines, progressLine, stageNominatedNotifyText, turnNotifyText, turnStageRow, rolesText', 'lib/flow.js'),
  exp('roomPreview', 'lib/homeBoard.js'),
  exp('ROLE_PRESETS', 'lib/format.js'),
  exp('FEATURE_STAGES, copyStages, roleLabel, stageLabelOf', 'lib/stages.js'),
  `export { setLocale, t } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
  `export { NOTIFY_TITLE } from ${JSON.stringify(new URL('../electron/notifyTitle.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl', '.md': 'text' }, define: { 'import.meta.env': '{}' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const { createRequire } = await import('node:module');
createRequire(import.meta.url)('react-dom').createPortal = (node) => node;
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

const draw = (locale, Comp, props = {}) => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(Comp, props))); } finally { m.setLocale('ko'); }
};
const as = (locale, fn) => { m.setLocale(locale); try { return fn(); } finally { m.setLocale('ko'); } };
// 사람 이름 등 넘겨준 데이터의 한글은 빼고 본다(이 시험의 데이터는 모두 영어라 그대로 봄).
const noHangul = (html, what) => assert.deepEqual(String(html).match(/.{0,30}[가-힣]+.{0,20}/g), null, what);
const unescape = (s) => String(s).replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/&quot;/g, '"');

const STAGES = [
  { id: 's1', label: '기획(기술검토 포함)', roles: ['기획', '백엔드'] },
  { id: 's2', label: '구현', roles: ['프론트', 'Growth'] },
  { id: 's3', label: 'Growth', roles: [] },
];
const MEMBERS = [
  { userId: 1, name: 'Ann', role: '백엔드', ai: 'none' },
  { userId: 2, name: 'Bo', role: 'Design', ai: 'none' },
  { userId: 3, name: 'Cy', role: 'Growth', ai: 'none' },
  { userId: 4, name: 'Dee', role: '프론트', ai: 'none' },
];
const room = { id: 7, title: 'Launch', kind: 'feature', flow: true, stage: 's2', stageSeq: 1, stages: STAGES, aiGuide: 'plan' };

test('단계 보기 줄(StageEditor): 기본 단계·역할은 en 이면 영어, ko 는 원래 글, 직접 쓴 이름은 그대로', () => {
  const props = { value: STAGES, onChange() {}, defaults: m.copyStages(m.FEATURE_STAGES), current: 's2' };
  const en = unescape(draw('en', m.StageEditor, props));
  noHangul(en, 'stage editor en');
  for (const s of ['Plan &amp; tech review', 'Build', 'Growth', 'Product, Backend', 'Frontend, Growth'].map(unescape)) assert.ok(en.includes(s), s);
  const ko = unescape(draw('ko', m.StageEditor, props));
  for (const s of ['기획(기술검토 포함)', '구현', 'Growth', '기획, 백엔드', '프론트, Growth']) assert.ok(ko.includes(s), s);
  // 기본값(내장 5단계)만 있는 보기 줄도 en 에 한글 없음
  noHangul(draw('en', m.StageEditor, { ...props, value: m.copyStages(m.FEATURE_STAGES) }), 'feature stages en');
});

test('진행 현황(FlowStages)·방 머리 단계 칩(RoomHeader): 단계 이름·담당 역할·구성원 역할', () => {
  const snap = { room, me: MEMBERS[0], members: MEMBERS, tasks: [], passes: [] };
  const props = { snap, user: { id: 1, name: 'Ann' }, online: new Set([1, 2, 3, 4]), flow: null, onFlowState() {}, onTasks() {}, onRoomPatch() {}, onJump() {}, onOpenThread() {}, onToast() {} };
  const en = unescape(draw('en', m.FlowStages, props));
  noHangul(en, 'flow stages en');
  // 끝난 단계와 다음 단계는 한 줄로 묶이고(2026-12-23 확정 시안 04), 묶인 단계 이름은 말풍선에. 역할은 담당자 줄을 펼치면
  for (const s of ['Stage 1 done', 'title="Plan & tech review"', 'Build', 'Next: Growth']) assert.ok(en.includes(s), s);
  const people = unescape(draw('en', m.FlowStages, { ...props, flow: { planFailed: 's2' } }));
  noHangul(people, 'flow stages people en');
  assert.ok(people.includes('Frontend') && people.includes('Growth'));
  const ko = unescape(draw('ko', m.FlowStages, props));
  for (const s of ['title="기획(기술검토 포함)"', '1단계 끝남', '구현', '다음: Growth']) assert.ok(ko.includes(s), s);
  assert.ok(unescape(draw('ko', m.FlowStages, { ...props, flow: { planFailed: 's2' } })).includes('프론트'));

  const head = { snap, user: { id: 1, name: 'Ann' }, info: { favorite: false, muted: false }, online: new Set([1]), onPanel() {}, onRoomAction() {}, onStage() {}, onFlowOpen() {}, onGuideOpen() {}, onToast() {} };
  const enHead = unescape(draw('en', m.RoomHeader, head));
  assert.match(enHead, /class="stage-label">Build</);
  assert.match(unescape(draw('ko', m.RoomHeader, head)), /class="stage-label">구현</);
});

test('새 채널 창·내 AI 메뉴의 역할 칩(ChipChoice + roleLabel)', () => {
  // ChipChoice 는 labelOf 로 보일 글만 바꾸고 값(저장하는 한국어 이름)은 그대로 둠(새 채널 창·내 AI 메뉴가 roleLabel 을 넘김)
  const chips = (locale, value) => draw(locale, m.ChipChoice, { value, onChange() {}, presets: m.ROLE_PRESETS, labelOf: (r) => m.roleLabel(r, m.t) });
  const en = chips('en', '디자인');
  for (const s of ['Product', 'Design', 'Markup', 'Frontend', 'Backend', 'QA', 'Other']) assert.ok(en.includes(`>${s}</button>`), s);
  assert.match(en, /class="choice on" aria-pressed="true"[^>]*>Design</, '저장된 한국어 값이 영어 칩으로 켜져 보임');
  noHangul(en, 'role chips en');
  const ko = chips('ko', '디자인');
  for (const s of ['기획', '디자인', '퍼블리싱', '프론트', '백엔드', 'QA', '기타']) assert.ok(ko.includes(`>${s}</button>`), s);

});

test('도우미 글: 구성원 줄·프로필·맡기 줄·진행 줄·넘기기 물음·내 차례·알림·멘션·단계 이동 안내', () => {
  const backend = { userId: 1, name: 'Ann', role: '백엔드', title: 'Engineer' };
  assert.equal(as('en', () => m.memberSub(backend)), 'Backend · Engineer');
  assert.equal(as('ko', () => m.memberSub(backend)), '백엔드 · Engineer');
  assert.equal(as('en', () => m.memberSub({ role: 'Growth' })), 'Growth');
  const person = (locale) => as(locale, () => m.profileLines(m.profilePerson({ userId: 1, members: [backend] }))).find((l) => l.key === 'role').value;
  assert.equal(person('en'), 'Backend');
  assert.equal(person('ko'), '백엔드');
  assert.equal(as('en', () => m.mentionRole(backend, new Set())), 'Backend');

  const pair = [{ userId: 5, name: 'Yun', role: '백엔드' }, { userId: 6, name: 'Jung', role: 'Backend' }];
  const claimRoom = { stage: 'b', stageSeq: 1, stages: [{ id: 'b', label: '구현', roles: ['백엔드'] }] };
  const tasks = [{ id: 1, stageId: 'b', ownerId: 5, status: 'todo', stageSeq: 1 }];
  assert.deepEqual(as('en', () => m.claimLines(claimRoom.stages[0], { room: claimRoom, members: pair, tasks })).map((l) => /^Backend/.test(l)), [true]);
  assert.match(as('ko', () => m.claimLines(claimRoom.stages[0], { room: claimRoom, members: pair, tasks }))[0], /^백엔드/);

  const line = (locale) => as(locale, () => m.progressLine({ room, tasks: [], members: MEMBERS, meId: 1, online: new Set([1]) }));
  assert.equal(line('en').label, 'Build');
  assert.match(line('en').aria, /^② Build/);
  assert.equal(line('ko').label, '구현');

  assert.equal(as('ko', () => m.advanceAsk({ open: 0, fromLabel: '기획', toLabel: 'BE 작업' })), '‘BE 작업’ 단계로 넘길까요?');
  const ask = as('en', () => m.advanceAsk({ open: 0, fromLabel: '기획', toLabel: 'BE 작업' }));
  noHangul(ask, 'advance ask en');
  assert.match(ask, /Backend work/);
  assert.match(as('en', () => m.advanceAsk({ open: 0, fromLabel: 'Growth', toLabel: 'Launch' })), /Launch/);

  const turn = { roomTitle: 'Launch', stageLabel: '구현' };
  noHangul(as('en', () => m.turnNotifyText(turn)), 'turn notify en');
  assert.match(as('en', () => m.turnNotifyText(turn)), /Build/);
  assert.match(as('ko', () => m.turnNotifyText(turn)), /구현/);
  const row = as('en', () => m.turnStageRow({ type: 'advance', stageLabel: '구현', nextLabel: '검증·확정' }, {}));
  noHangul(`${row.title} ${row.sub}`, 'turn row en');
  assert.match(`${row.title} ${row.sub}`, /Build[\s\S]*QA & sign-off/);
  assert.match(as('en', () => m.NOTIFY_TITLE.turn(turn)), /Build/);
  assert.match(as('ko', () => m.NOTIFY_TITLE.turn(turn)), /구현/);
  // 단계 담당자로 지목받은 알림(앱 안 알림 줄·macOS 알림 제목): 기본 단계 이름은 보는 사람의 언어로
  const nominated = { roomTitle: 'Launch', stageLabel: '구현', from: 'Ann' };
  assert.equal(as('en', () => m.stageNominatedNotifyText(nominated)), 'Ann asked you to take the "Build" stage in "Launch".');
  assert.equal(as('ko', () => m.stageNominatedNotifyText(nominated)), 'Ann 님이 ‘Launch’ 채널의 ‘구현’ 단계를 맡아 달라고 요청했어요.');
  assert.equal(as('en', () => m.NOTIFY_TITLE.stage_nominated(nominated)), 'Ann asked you to take the "Build" stage.');
  assert.equal(as('ko', () => m.NOTIFY_TITLE.stage_nominated({ ...nominated, stageLabel: 'Growth' })), 'Ann 님이 ‘Growth’ 단계를 맡아 달라고 요청했어요.');

  // 방에 남은 단계 이동 안내(본문은 서버가 저장한 한국어 글): 목록 미리보기는 보는 사람의 언어로, 기본 단계 이름도 번역
  const last = { kind: 'system', body: '진행 단계를 ‘구현’으로 넘겼어요.', meta: { event: 'stage', to: { id: 's2', label: '구현' } }, authorName: 'Ann' };
  const preview = as('en', () => m.roomPreview({ last }));
  noHangul(preview, 'stage note preview en');
  assert.match(preview, /Build/);
  assert.match(as('ko', () => m.roomPreview({ last })), /‘구현’/);
  assert.match(as('en', () => m.roomPreview({ last: { ...last, meta: { event: 'stage', to: { id: 's3', label: 'Growth' } } } })), /Growth/);
});

// 리뷰 r1 I-1: 입력칸은 보일 이름을 값으로 보여 주므로, 기본 이름 뒤에 적는 빈칸('기획 ')이 사라지면 안 됨(ko 는 원래처럼 쓴 글자 그대로).
// 글쇠를 하나씩 누르는 흉내: 칸에 보이는 값 + 누른 글자 → onChange 로 저장 → 다시 그린 칸의 값.
const typeInto = (shown, keys) => {
  let stored = '';
  for (const ch of keys) stored = shown(stored) + ch;
  return shown(stored);
};
test('입력칸에 기본 이름 뒤 빈칸을 적어도 사라지지 않음(단계 이름 칸·역할 칸, ko·en)', () => {
  const src = fs.readFileSync(new URL('../src/components/StageEditor.jsx', import.meta.url), 'utf8');
  assert.match(src, /className=\{`stage-name-input[^`]*`\} value=\{stageLabelOf\(s, t\)\}/, '단계 이름 칸은 stageLabelOf 로 보임');
  assert.match(src, /onChange=\{\(e\) => set\(i, renameStage\(s, e\.target\.value\)\)\}/, '적은 글자 그대로 저장');
  // ko: 글쇠를 하나씩 눌러도 원래처럼 쓴 글자 그대로
  const stageShown = (label) => as('ko', () => m.stageLabelOf({ label }, m.t));
  assert.equal(typeInto(stageShown, '기획 회의'), '기획 회의', 'ko 단계 이름 칸');
  assert.equal(typeInto(stageShown, '기획 '), '기획 ');
  const roleShown = (value) => as('ko', () => m.roleLabel(value, m.t));
  assert.equal(typeInto(roleShown, '기획 리드'), '기획 리드', 'ko 역할 칸');
  assert.equal(typeInto(roleShown, '기획 '), '기획 ');
  // en 도 기본 이름 뒤 빈칸이 붙은 값은 기본 이름이 아니므로 쓴 그대로(빈칸이 사라지지 않음)
  for (const locale of ['ko', 'en']) {
    assert.equal(as(locale, () => m.stageLabelOf({ label: '기획 ' }, m.t)), '기획 ', locale);
    assert.equal(as(locale, () => m.roleLabel('디자인 ', m.t)), '디자인 ', locale);
  }
  // 다 적은 기본 이름은 en 에서 영어로 보임(고치지 않으면 한국어 이름 그대로 저장)
  assert.equal(as('en', () => m.stageLabelOf({ label: '기획' }, m.t)), 'Planning');
  // 실제 역할 칸(RoleField)을 그려 봄: 적는 중인 '기획 ' 은 ko·en 모두 그대로, 저장된 '디자인' 은 en 에서 Design
  const field = (locale, value) => draw(locale, m.RoleField, { label: 'role', value, onChange() {}, options: m.ROLE_PRESETS });
  assert.match(field('ko', '기획 '), /value="기획 "/);
  assert.match(field('en', '기획 '), /value="기획 "/);
  assert.match(field('ko', '디자인'), /value="디자인"/);
  assert.match(field('en', '디자인'), /value="Design"/);
});
