// 채널 관리·설정·로그인 화면 점검(11차): 다른 사람이 바꾼 값 되돌리지 않기, 닫기 전 확인, 보관 권한, 서버 주소 바꾸기,
// 삭제 확인 경고, 열쇠를 기다리는 지침, 같은 이름 경고의 워크스페이스, 내 방식을 불러오지 못했을 때
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { baseChanged, baseField, followField } from '../src/lib/lockedField.js';
import { sameStages } from '../src/lib/stages.js';
import { canArchiveRoom, deleteRoomAsk } from '../src/lib/roomExit.js';
import { splitConfirmTitle } from '../src/lib/confirmText.js';
import { visibleInSpace } from '../src/lib/spaceGroups.js';
import { readKoSource } from './koSource.mjs';

const read = (f) => readKoSource(new URL(`../src/${f}`, import.meta.url), 'utf8');
const sameText = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();

test('1 대화 설정의 보통 칸: 고치지 않은 칸은 다른 사람이 바꾼 값을 따라가고, 고친 칸은 내 값을 지키며 기준과 견줘 보냄', () => {
  // 이름: 창을 연 뒤 다른 사람이 바꿈 → 내가 고치지 않았으면 그 값을 따라가고 보낼 것이 없음
  let title = baseField('주간 회의');
  title = followField(title, '주간 회의(변경)', sameText);
  assert.deepEqual(title, { value: '주간 회의(변경)', base: '주간 회의(변경)' });
  assert.equal(baseChanged(title, sameText), false);
  // 내가 고친 칸: 다른 사람이 또 바꿔도 내 값은 그대로, 보냄
  let desc = { ...baseField('처음 설명'), value: '내가 고친 설명' };
  desc = followField(desc, '남이 고친 설명', sameText);
  assert.deepEqual(desc, { value: '내가 고친 설명', base: '처음 설명' });
  assert.equal(baseChanged(desc, sameText), true);
  // 앞뒤 빈칸만 다르면 고친 것이 아님
  assert.equal(baseChanged({ value: ' 주간 회의 ', base: '주간 회의' }, sameText), false);
  // 종류·작업 흐름·질문 조사·이전 대화 보이기(참거짓 값)
  let flow = followField(baseField(true), false);
  assert.deepEqual([flow, baseChanged(flow)], [{ value: false, base: false }, false]);
  let ctx = { ...baseField(false), value: true };
  ctx = followField(ctx, true); // 남도 같은 값으로 바꿈: 내 값은 그대로, 기준은 창을 연 때의 값
  assert.equal(baseChanged(ctx), true);
  // 단계: sameStages 로 견줌. 같은 내용의 새 목록이 와도 칸을 바꾸지 않음(같은 칸을 돌려줌)
  const s1 = [{ id: 'a', label: '기획', roles: [] }, { id: 'b', label: '개발', roles: [] }];
  const stages = baseField(s1);
  assert.equal(followField(stages, s1.map((s) => ({ ...s })), sameStages), stages);
  const s2 = [...s1, { id: 'c', label: '검토', roles: [] }];
  assert.deepEqual(followField(stages, s2, sameStages), { value: s2, base: s2 });
});

test('1 화면: 채널 설정(옆 칸)은 칸마다 연 때의 값을 기준으로 두고, 지금 방 값과 견주지 않음', () => {
  const pane = read('components/RoomSettingsPane.jsx');
  const settings = pane.slice(pane.indexOf('export default function RoomSettingsPane'), pane.indexOf('export function GuideEditForm'));
  assert.match(pane, /function useBaseField\(now, same = Object\.is\) \{\n\s*const \[field, setField\] = useState\(\(\) => baseField\(now\)\);\n\s*useEffect\(\(\) => \{ setField\(\(f\) => followField\(f, now, same\)\); \}, \[now\]\);/);
  for (const line of [
    'const [title, setTitle, titleChanged] = useBaseField(room.title, sameText);',
    "const [description, setDescription, descriptionChanged] = useBaseField(room.description || '', sameText);",
    'const [kind, setKind, kindChanged] = useBaseField(room.kind);',
    'const [stages, setStages, stagesChanged] = useBaseField(roomStages(room), sameStages);',
    'const [flow, setFlow, flowChanged] = useBaseField(!!room.flow);',
    'const [questionContext, setQuestionContext, contextChanged] = useBaseField(!!room.questionContext);',
    'const [historyVisible, setHistoryVisible, historyChanged] = useBaseField(room.historyVisible !== false);',
  ]) assert.ok(settings.includes(line), line);
  for (const line of [
    'if (titleChanged) patch.title = title.trim();',
    'if (descriptionChanged) patch.description = description.trim();',
    'if (kindChanged) patch.kind = kind;',
    "if (kind === 'feature' && stagesChanged) patch.stages = stagesPayload(stages);",
    "if (kind === 'feature' && flowChanged) patch.flow = flow;",
    'if (canContext && hasContext && contextChanged) patch.questionContext = questionContext;',
    'if (canContext && hasHistory && historyChanged) patch.historyVisible = historyVisible;',
  ]) assert.ok(settings.includes(line), line);
  // 지금 방 값(room.*)과 견주던 식이 남아 있지 않음
  assert.doesNotMatch(settings, /!== room\.title|!== \(room\.description|kind !== room\.kind|sameStages\(stages, roomStages\(room\)\)|!== !!room\.(flow|questionContext|historyVisible)/);
});

test('2 돌아가기 전 확인: 채널 설정은 보낼 값(patch)과 같은 판정, 새 대화는 내 역할·작업 흐름·워크스페이스·진행 방식까지 봄', () => {
  const dialogs = read('dialogs/RoomDialogs.jsx');
  const pane = read('components/RoomSettingsPane.jsx');
  assert.match(pane, /const edited = Object\.keys\(patch\)\.length > 0;\n\s*const \{ busy, error, submit \} = useSubmit\(async \(\) => \{\n\s*if \(edited\) await window\.room\.api\('PATCH', `\/api\/rooms\/\$\{room\.id\}`, patch\);/);
  // 큰 창이 아니라 옆 칸 안의 한 화면: ‹ 로 돌아가기 전, 고친 칸이 있으면 한 번 물어요
  assert.match(pane, /const back = \(\) => \(edited \? setAskLeave\(true\) : onBack\(\)\);/);
  assert.doesNotMatch(pane, /<Modal/);
  assert.match(dialogs, /\|\| myRole\.trim\(\) \|\| flow !== first\.flow \|\| spaceId !== viewing\?\.id \|\| preset !== 'discussion' \|\| visibility !== 'private'\);/);
  assert.match(dialogs, /<Modal lockOutside lockEscape=\{edited\} size="pick-dialog" title="새 채널"/);
});

test('3 [보관]/[보관 해제]: 방 서버의 canArchive 를 쓰고, 없는 예전 서버면 만든 사람·서버 관리자', () => {
  const me = { id: 7, isAdmin: false };
  // 만든 사람이 워크스페이스를 떠난 채널의 워크스페이스 관리자: 서버가 true 를 실어 줌
  assert.equal(canArchiveRoom({ createdBy: 3, canArchive: true }, me), true);
  // 서버가 false 면 만든 사람·서버 관리자라도 따름(서버가 판정)
  assert.equal(canArchiveRoom({ createdBy: 7, canArchive: false }, me), false);
  // 예전 서버(값 없음): 지금 규칙
  assert.equal(canArchiveRoom({ createdBy: 7 }, me), true);
  assert.equal(canArchiveRoom({ createdBy: 3 }, me), false);
  assert.equal(canArchiveRoom({ createdBy: 3 }, { id: 7, isAdmin: true }), true);
  assert.equal(canArchiveRoom({ createdBy: 3, canArchive: undefined }, me), false);
  // 방 메뉴와 채널 머리의 [보관 해제]가 이 판정을 씀
  assert.match(read('lib/roomActions.js'), /if \(manage && canArchiveRoom\(info, user\)\)/);
  const room = read('components/Room.jsx');
  assert.match(room, /const owner = canArchiveRoom\(\{ createdBy: room\.createdBy, canArchive: info\?\.canArchive \?\? snap\.canArchive \}, user\);/);
  assert.doesNotMatch(room + read('lib/roomActions.js'), /createdBy === user\.id \|\| user\.isAdmin/);
});

test('4 로그인 화면: 서버 주소를 바꿔도 다시 그리지 않고(입력·가입 모드 유지), 이전 서버에만 맞던 상태만 비움', () => {
  assert.ok(!read('App.jsx').includes('<Auth key='));
  const auth = read('components/Auth.jsx');
  assert.match(auth, /const shownServer = useRef\(serverUrl\);\n\s*useEffect\(\(\) => \{\n\s*if \(shownServer\.current === serverUrl\) return;\n\s*shownServer\.current = serverUrl;\n\s*setForm\(\(f\) => \(\{ \.\.\.f, password: '' \}\)\);\n\s*setShowPw\(false\);\n\s*setMode\(\(m\) => \(m === 'signup' \? 'signup' : 'login'\)\);\n\s*setError\(null\);\n\s*setResetInfo\(null\);[\s\S]*?\}, \[serverUrl\]\);/);
  // 이메일·이름·직함은 지우지 않음
  assert.doesNotMatch(auth, /setForm\(\{ email: /);
});

test('5 서버 주소를 고르는 화면이 없음(운영 서버 하나만 씀)', () => {
  const auth = read('components/Auth.jsx');
  assert.doesNotMatch(auth, /ServerDialog|서버 주소 변경|서버 주소 입력/);
  assert.doesNotMatch(read('App.jsx'), /changeServer|onServerChange/);
});

test('6 [대화 나가기]가 삭제 확인으로 바뀔 때: 까닭과 되돌릴 수 없다는 경고를 함께 보임', () => {
  const { q, sub } = splitConfirmTitle(deleteRoomAsk('주간 회의', { last: true }));
  assert.equal(q, '‘주간 회의’ 채널을 삭제할까요?');
  assert.deepEqual(sub.split('\n'), ['마지막 구성원이라 나갈 수 없어요.', '채널과 파일이 모두 삭제되고 되돌릴 수 없어요.']);
  assert.equal(splitConfirmTitle(deleteRoomAsk('주간 회의')).sub, '채널과 파일이 모두 삭제되고 되돌릴 수 없어요.');
});

test('7 대화 열쇠를 기다리는 중이면 지침 연필을 숨김(링크 줄과 같음), 연필은 제목 줄 오른쪽', () => {
  const guide = read('components/Guide.jsx');
  assert.match(guide, /if \(room\.aiGuideLocked === 'waiting' \|\| !canEdit \|\| room\.archived\) return null;/);
  assert.match(guide, /className="room-link-edit fold-edit"/);
  assert.doesNotMatch(guide, /className="quiet-row" onClick=\{onEdit\}/); // 상자 아래 왼쪽의 [지침 수정] 줄은 없음
  assert.match(read('components/InfoPanel.jsx'), /action=\{guideEdit \? null : <GuideEditButton /);
});

test('8 새 대화의 같은 이름 경고: 지금 고른 워크스페이스에 보이는 대화와만 견줌', () => {
  const dialogs = read('dialogs/RoomDialogs.jsx');
  assert.match(dialogs, /const same = rooms\.find\(\(r\) => !r\.dm && visibleInSpace\(r, space\) && String\(r\.title \|\| ''\)\.trim\(\)\.toLowerCase\(\) === finalTitle\.toLowerCase\(\)\);/);
  // App 은 지금 보는 워크스페이스의 목록이 아니라 내 모든 채널을 넘김
  assert.match(read('App.jsx'), /<NewRoomDialog user=\{user\} online=\{connected \? online : null\} favorites=\{favoritePeople\} defaultAi=\{prefs\.defaultAi\} rooms=\{rooms\} /);
  // 같은 판정으로: 팀 워크스페이스를 고르면 그 워크스페이스의 채널만, 전체 워크스페이스면 모두
  const rooms = [{ id: 1, spaceId: 10, title: '배포' }, { id: 2, spaceId: 20, title: '회의' }, { id: 3, spaceId: 1, title: '공지' }];
  const sameIn = (space, title) => rooms.find((r) => !r.dm && visibleInSpace(r, space) && r.title.trim().toLowerCase() === title);
  assert.equal(sameIn({ id: 20 }, '배포'), undefined);
  assert.equal(sameIn({ id: 10 }, '배포')?.id, 1);
  assert.equal(sameIn({ id: 1, isDefault: true }, '회의')?.id, 2);
});

test('9 내 방식을 불러오지 못하면: 예전 서버(not_found)만 빈 목록, 그 밖은 안내 띠(↻), 그동안 [+ 저장]은 개수를 모르므로 막음', () => {
  const ui = read('components/Presets.jsx');
  assert.match(ui, /if \(e\?\.code === 'not_found'\) setMine\(\[\]\);\n\s*else setFailed\(true\);/);
  assert.doesNotMatch(ui, /\.catch\(\(\) => alive && setMine\(\[\]\)\)/);
  assert.match(ui, /\}, \[enabled, attempt\]\);\n\s*return \[mine, setMine, \{ failed, retry: \(\) => setAttempt\(\(n\) => n \+ 1\) \}\];/);
  // 2026-12-15: 카드 아래는 중립 한 줄, 까닭과 ↻(= load.retry)는 앱 맨 위 안내 띠
  assert.match(ui, /\{load\?\.failed && <p className="hint">아직 불러오지 못했어요\.<\/p>\}/);
  assert.match(ui, /useScreenFail\(load\?\.failed \? '내 방식을 불러오지 못했어요\.' : '', \(\) => load\?\.retry\?\.\(\)\);/);
  // [+ 저장] 카드: 목록을 모르면(null) 막음. 저장 칸도 목록을 모르면 저장을 막음
  assert.match(ui, /const unknown = mine === null \|\| mine === undefined;\n\s*const full = \(mine \|\| \[\]\)\.length >= PRESETS_MAX;\n\s*const blocked = unknown \|\| full;/);
  assert.match(ui, /onClick=\{\(\) => \{ if \(!blocked\) onClick\(\); \}\}/);
  assert.match(ui, /const problem = mine \? presetSaveProblem\(\{ name, stages, guide: shownGuide, mine \}\) : '내 방식을 불러온 뒤 저장할 수 있어요\.';/);
  // 새 채널 창은 카드 아래에, 채널 설정 창은 저장 칸 아래에 안내
  const dialogs = read('dialogs/RoomDialogs.jsx') + read('components/RoomSettingsPane.jsx'); // 새 채널 창 + 채널 설정(옆 칸)
  assert.equal((dialogs.match(/const \[mine, setMine, presetsLoad\] = useMyPresets\(\);/g) || []).length, 2);
  assert.match(dialogs, /<PresetCards [^\n]*load=\{presetsLoad\}/);
  assert.match(dialogs, /\{saving && presetsLoad\.failed && <ErrorLine text="내 방식을 불러오지 못했어요\." onRetry=\{presetsLoad\.retry\} \/>\}/);
});

test('r3: 채널 설정은 옆 칸 › 채널 정보 안의 한 화면, 봇 지침은 지침 구역 한 곳에서 고침', () => {
  const app = read('App.jsx');
  const panel = read('components/InfoPanel.jsx');
  const pane = read('components/RoomSettingsPane.jsx');
  // 큰 창은 없어지고 머리 ⋯·진행 줄·작업 공간에서 오는 길은 옆 칸으로
  assert.doesNotMatch(app + read('dialogs/RoomDialogs.jsx'), /RoomSettingsDialog/);
  assert.match(app, /if \(type === 'roomSettings'\) return showRight\('settings'\);/);
  assert.match(app, /if \(type === 'guideEdit'\) return showRight\('guideEdit'\);/);
  assert.match(panel, /focus\.section === 'settings'\) \{ setView\(\{ name: 'settings', linkDraft: focus\.linkDraft \|\| '' \}\)/);
  assert.match(panel, /<RoomSettingsPane key=\{room\.id\} snap=\{snap\} space=\{space\}/);
  assert.match(panel, /<GuideEditForm room=\{room\} draft=\{guideEdit\.draft\}/);
  assert.doesNotMatch(panel, /onOpen\('roomSettings'\)/);
  // 지침 칸·동의 단추는 채널 설정에 다시 두지 않음
  assert.doesNotMatch(pane.slice(0, pane.indexOf('export function GuideEditForm')), /<GuideEditor|WorkspaceConsentButton|patch\.aiGuide/);
});
