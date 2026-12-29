// 검토·실제 앱 확인에서 나온 화면 지적: 보관된 방의 AI·역할 칸, 안내 문구 통일, 줄임표 자리 글, 확인 창과 메뉴의 겹침, 링크 자리 글,
// 방 둘러보기 없애기(초대 전용), 프로필 창의 상태 메시지
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { profileLines, profilePerson } from '../src/lib/members.js';
import { readKoSource } from './koSource.mjs';
import { readFileSync } from 'node:fs';
import { createI18n } from '../core/i18n/index.mjs';
import { roomActions } from '../src/lib/roomActions.js';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');
const walk = (dir) => fs.readdirSync(new URL(`../${dir}`, import.meta.url), { recursive: true }).map(String).filter((n) => /\.(jsx?|mjs|cjs)$/.test(n)).map((n) => `${dir}/${n}`);

test('보관된 방의 내 봇 선택 창: 플랫폼 칸을 막고 까닭을 한 줄로 알림(방 서버가 받지 않는 변경을 보내지 않음), 채널 정보의 역할 칩도 막음', () => {
  const setup = read('src/components/BotChip.jsx');
  assert.match(setup, /export const archivedNote = \(t\) => '보관한 채널이라 봇 플랫폼을 바꿀 수 없어요\.';/);
  assert.match(setup, /const archived = !!room\.archived \|\| !onMine;/);
  assert.match(setup, /if \(\(next === ai && !\(following && next !== 'none'\)\) \|\| saving \|\| archived\) return false;/); // AI 저장을 보내지 않음
  assert.match(setup, /if \(following \|\| saving \|\| archived \|\| !showFollow \|\| !follow\.canFollow\) return false;/); // 기본 따르기도 보내지 않음
  const info = read('src/components/InfoPanel.jsx');
  assert.match(info, /useRoleSave\(me\.role,[^\n]*\n\s*locked: !!room\.archived,/); // 역할 저장을 보내지 않음(채널 정보의 내 역할 줄, lib/roleSave.js)
  assert.match(read('src/lib/roleSave.js'), /locked/);
  assert.equal((setup.match(/disabled: saving \|\| archived \|\|/g) || []).length, 2); // '기본 따르기'·'사용 안 함' 줄
  assert.match(read('src/components/PlatformRows.jsx'), /disabled: saving \|\| !!blocked \|\|/); // 플랫폼 줄(보관된 채널은 blocked 로)
  assert.match(setup, /const blocked = archived \? archivedNote\(t\) : '';/);
  assert.match(info, /label: roleLabel\(r, t\)/); // 역할 이름은 보는 사람의 언어로(Task 4.5)
  assert.match(info, /<Select variant="quiet" size="sm" value=\{role\} options=\{options\} disabled=\{!!room\.archived\}/);
  assert.match(read('src/components/PlatformRows.jsx'), /if \(blocked\) return <div className="menu-label ai-switch-note">\{blocked\}<\/div>;/);
  const chips = read('src/dialogs/RoomDialogs.jsx');
  assert.match(chips, /export function ChipChoice\(\{ value, onChange, presets, placeholder = '직접 입력', maxLength = 20, disabled = false, labelOf = \(p\) => p \}\)/);
  assert.equal((chips.slice(chips.indexOf('export function ChipChoice'), chips.indexOf('// 이름·메일·직무로 사람을 찾습니다')).match(/disabled=\{disabled\}/g) || []).length, 3);
  assert.match(read('src/styles.css'), /\.choice:disabled, \.choice-input:disabled \{ opacity: \.45; cursor: not-allowed; \}/);
});

test('안내 문구: 봇 플랫폼·역할은 ‘내 역할과 봇 플랫폼’에서, 확인할 답은 작업 공간에서 정한다고 한 가지로 알림(1단계 명칭)', () => {
  const files = [...walk('src'), ...walk('electron')];
  // 예전 창 이름("내 역할과 AI"·"‘내 AI’ 창")으로 보내는 안내가 남아 있지 않음
  assert.deepEqual(files.filter((f) => /‘내 역할과 AI’에서|‘내 AI’ 창에서|‘내 AI’에서/.test(read(f))), []);
  assert.ok(read('src/lib/questionStates.js').includes('내 에이전트가 준비되지 않았어요.'));
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'. 봇이 쉬는 대화(ai none)는 "봇이 쉬고 있어요"(봇이 하는 다듬기·요약, lib/aiFirst.js)
  assert.equal(createI18n('ko').t('ai.first.botRests', { where: '이 채널에서는' }), '봇 플랫폼을 선택하면 사용할 수 있어요.');
  // 흐름의 생각하는 일은 작업 공간이 해서, 할 일을 제안받을 수 없는 까닭도 작업 공간에서 확인하라고 알려요
  assert.ok(read('electron/flow.mjs').includes('내 에이전트가 일할 수 없어요. 작업 공간에서 확인해 주세요.'));
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'. 흐름의 생각하는 일은 작업 공간 에이전트가 해서 봇이 쉬어도 멈추지 않고(G6),
  // 에이전트 플랫폼이 없을 때의 안내는 도우미(needAgent) 한 곳에서만 만들어요(실행마다 따로 적으면 이 수가 늘어요).
  const runner = read('electron/flowRunner.mjs');
  assert.equal(runner.split('내 역할과 봇 플랫폼에서 선택해 주세요.').length - 1, 0);
  assert.equal(runner.split('설정에서 작업 공간 기본 플랫폼을 선택해 주세요.').length - 1, 1);
  assert.ok(read('electron/orchestrator.mjs').split('작업 공간에서 확인해 주세요').length - 1 >= 3);
  // 방 메뉴에는 내 봇 설정·내 역할이 없어요(r2 메뉴 다듬기): 내 봇은 머리글 내 봇 칩, 역할은 채널 정보의 구성원 구역에서
  for (const surface of ['row', 'header']) {
    const ids = roomActions({ id: 4, joined: true, memberCount: 2 }, { id: 1 }, { surface }).map((x) => x.id);
    assert.ok(!ids.includes('botSetup') && !ids.includes('members'), surface);
  }
});

test('진행 단계 줄: 이름을 아직 적지 않은 단계는 줄임표가 아니라 "이름 없음"', () => {
  const editor = read('src/components/StageEditor.jsx');
  assert.match(editor, /const stepName = \(s, t\) => stageLabelOf\(s, t\)\.trim\(\) \|\| '이름 없음';/); // 기본 단계 이름은 보는 사람의 언어로(Task 4.5)
  assert.ok(!editor.includes("'…'"));
});

test('확인 창은 열려 있는 메뉴(내 AI 선택 창)보다 위에 떠서 그 메뉴도 가림막으로 덮음', () => {
  const css = read('src/styles.css');
  const z = (sel) => Number(new RegExp(`${sel.replace(/\./g, '\\.')} \\{[^}]*z-index: (\\d+)`).exec(css)[1]);
  assert.ok(z('.overlay.confirm') > z('.menu'), '확인 창 > 메뉴');
  assert.ok(z('.menu') > z('.overlay'), '메뉴 > 보통 대화상자(대화상자 안에서 연 메뉴가 보여야 함)');
  assert.ok(z('.tip') > z('.overlay.confirm'));
  // 알림 줄은 ui/toast.css 한 곳(Mac·폰 같은 모양): z-index 는 --toast-z(Mac 기본 80)
  assert.ok(80 > z('.overlay.confirm') && /z-index: var\(--toast-z, 80\)/.test(read('src/ui/toast.css')));
  assert.match(read('src/ui.jsx'), /<div className=\{`overlay\$\{size === 'confirm' \? ' confirm' : ''\}\$\{centered \? ' center' : ''\}`\}/);
});

test('링크 칸 자리 글, 예전 방 둘러보기는 없고 방은 찾기(⌘K)에서 찾음(공개 채널만 채널 둘러보기에)', () => {
  assert.match(readFileSync(new URL('../core/i18n/ko/chat.mjs', import.meta.url), 'utf8'), /placeholder: 'https:\/\/ 주소',\n    keysTip: '띄어쓰기·Enter·쉼표를 누르면 링크 카드가 돼요\.',/); // 키 안내는 자리 글이 아니라 말풍선(title)에
  const rooms = read('src/dialogs/RoomDialogs.jsx');
  // 예전 방 둘러보기 창과 그 문구·모양은 없음. 같은 이름의 방 안내는 찾기(⌘K)만 가리킴
  // 채널 둘러보기(BrowseChannelsDialog)는 공개 채널 목록(public-rooms)만 보여 줌(비공개 채널은 초대로만)
  assert.ok(!rooms.includes('BROWSE_NO_DESC') && !rooms.includes('export function BrowseDialog'));
  assert.ok(rooms.includes('/public-rooms`') && rooms.includes('/join-public`'));
  assert.ok(rooms.includes('같은 이름의 채널이 있어요.') && !rooms.includes('검색(⌘K)에서 열 수 있어요'));
  assert.ok(!read('src/styles.css').includes('.browse-'));
  // 찾기: 방 이름으로도 찾는다는 자리 글, 결과는 내 방 목록(구성원인 방)에서만 고르고 '참여 전' 표시는 없음
  const palette = read('src/dialogs/SearchPalette.jsx');
  assert.ok(palette.includes(": '검색'}") && !palette.includes('참여 전') && !palette.includes('Icon.Lock'));
  // 방 서버: 방 목록은 내가 구성원인 방만 줌
  const server = readKoSource(new URL('../../server/src/server.js', import.meta.url), 'utf8');
  assert.match(server, /WHERE m\.user_id IS NOT NULL\n\s*AND r\.space_id IN/);
});

// 프로필 창을 실제로 그려 봅니다(react 를 앱의 node_modules 에서 찾게 앱 폴더 안에 묶음).
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-profile-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('프로필 창: 상태 메시지가 있으면 "상태 메시지" 줄로 보이고, 없으면 그 줄이 없음', async () => {
  const out = path.join(dir, 'profile.mjs');
  await build({ entryPoints: [new URL('../src/dialogs/ProfileDialog.jsx', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', loader: { '.png': 'dataurl' }, logLevel: 'silent' });
  const { default: ProfileDialog } = await import(pathToFileURL(out).href);
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const member = { userId: 4, name: '나래', email: 'narae@example.com', title: '기획자', statusText: '회의 중', role: '기획', ai: 'claude', aiStatus: 'online', disabled: false };
  const draw = (person) => renderToStaticMarkup(React.createElement(ProfileDialog, { person, lines: profileLines(person), presence: '접속 중', online: true, action: 'dm', onClose() {}, onDm() {} }));
  // 방 구성원(방 서버가 구성원 줄에 실어 준 상태 메시지)
  const html = draw(profilePerson({ userId: 4, members: [member] }));
  assert.match(html, /<dt>상태 메시지<\/dt><dd class="selectable"><span class="profile-line-value">회의 중<\/span>/);
  assert.match(html, /<dt>직함<\/dt>.*<dt>상태 메시지<\/dt>.*<dt>이메일<\/dt>/s); // 직무 → 상태 메시지 → 메일 순
  // 상태 메시지를 비운 사람: 줄이 없음
  assert.doesNotMatch(draw(profilePerson({ userId: 4, members: [{ ...member, statusText: '' }] })), /상태 메시지/);
});

test('프로필 창의 상태 메시지: 방 구성원 줄 → 넘겨받은 줄(접속 목록) → 내 계정 → 기억해 둔 프로필 순', () => {
  const stale = { statusText: '' }; // 끊겨 있던 사이의 변경을 놓친 기억
  // 접속 목록에서 연 사람: 방금 읽은 목록의 값이 기억해 둔 값보다 먼저
  assert.equal(profilePerson({ userId: 7, person: { name: '접속', statusText: '외근' }, members: [], profile: stale }).statusText, '외근');
  // 방을 나간 글쓴이(이름만 앎): 기억해 둔 프로필에서
  assert.equal(profilePerson({ userId: 9, person: { name: '옛사람' }, members: [], profile: { statusText: '휴가 중' } }).statusText, '휴가 중');
  // 방 구성원: 그 방의 구성원 줄이 먼저(비운 것도 그대로 따름)
  const m = { userId: 2, name: '가람', statusText: '집중' };
  assert.equal(profilePerson({ userId: 2, members: [m], profile: stale }).statusText, '집중');
  assert.equal(profilePerson({ userId: 2, members: [{ ...m, statusText: '' }], profile: { statusText: '옛 상태' } }).statusText, '');
  // 나: 방 맥락이 없으면 내 계정의 값
  assert.equal(profilePerson({ userId: 1, members: [], profile: stale, me: { id: 1, name: '하윤', statusText: '자리 비움' } }).statusText, '자리 비움');
  // 접속 목록의 줄에 상태 메시지를 실어 넘김
});
