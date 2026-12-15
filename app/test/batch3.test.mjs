// 화면·문구 이슈 묶음(#21~#42) 시험. 화면 로직은 순수 함수로 빼서 시험하고, 화면 모양은 원본 글에서 확인합니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('#21 폴더 미선택 안내: 토스트·AI 기록 빨간 줄·패널 안 줄을 두지 않고 질문 글 안 줄과 방 아래 배너만 남김', () => {
  const orch = read('electron/orchestrator.mjs');
  const take = orch.slice(orch.indexOf('this.handled.add(key);', orch.indexOf('takeQuestion(roomId, m, { live = false } = {}) {')), orch.indexOf('const allowed = this.limiter.take'));
  assert.ok(take.includes("this.handled.delete(key)"));
  assert.ok(!take.includes("emit('notice'") && !take.includes("emit('log'"));
  assert.ok(!read('src/components/WorkspacePanel.jsx').includes('AI가 참고할 폴더를 고르면 이야기할 수 있어요'));
  assert.ok(read('src/components/Room.jsx').includes("'폴더 선택'"));
});

test('#22 연결 끊김: 홈·방이 따로 띠를 두지 않고 앱 맨 위 안내 띠 하나(AppNotice), 사이드바는 글자 없이 점 색만 바꿈', () => {
  // 2026-12-15 소유자 결정: 연결 끊김·새로고침 실패는 앱 맨 위 띠 하나(한 줄 + ↻). 화면마다 두던 ConnStrip 은 없앴어요.
  assert.ok(read('src/App.jsx').includes('<AppNotice notice={appNotice}'));
  for (const f of ['Home', 'Room']) {
    const src = read(`src/components/${f}.jsx`);
    assert.ok(!src.includes('ConnStrip') && !src.includes('conn-strip'), f);
  }
  const side = read('src/components/Sidebar.jsx');
  assert.ok(!side.includes('접속 중인 사람을 확인할 수 없어요') && !side.includes('다시 연결하고 있어요'));
  assert.ok(!read('src/styles.css').includes('.thread.offline'));
});

test('#25 창 바깥 누르기: 입력하는 창은 닫지 않고, 머리에 × 가 있음', async () => {
  const { outsideCloses } = await import('../src/lib/modal.js');
  const el = {};
  assert.equal(outsideCloses({ target: el, currentTarget: el }), true);
  assert.equal(outsideCloses({ target: el, currentTarget: el }, true), false);
  assert.equal(outsideCloses({ target: {}, currentTarget: el }), false);
  assert.ok(read('src/ui.jsx').includes('className="icon-btn modal-x"'));
  for (const [f, n] of [['RoomDialogs', 4], ['SpaceDialogs', 2], ['FeedbackDialog', 1]]) {
    assert.equal((read(`src/dialogs/${f}.jsx`).match(/<Modal lockOutside /g) || []).length, n, f);
  }
});

test('Esc·바깥 누르기: 메뉴·팝오버가 열려 있으면 그것만 닫고, 쓰던 글이 있는 새 방 창은 닫지 않음', async () => {
  const { escTop } = await import('../src/lib/modal.js');
  const closed = [];
  const entry = (name, level = 0) => ({ level, close: () => closed.push(name) });
  // 창 위의 메뉴(level 1)가 먼저. 창이 나중에 다시 올라와도(잠금이 풀려 다시 등록) 메뉴가 먼저 닫힘
  assert.equal(escTop([]), null);
  escTop([entry('창'), entry('메뉴', 1)]).close();
  escTop([entry('메뉴', 1), entry('창')]).close();
  escTop([entry('창'), entry('확인 창')]).close(); // 같은 층에서는 나중에 열린 것
  assert.deepEqual(closed, ['메뉴', '메뉴', '확인 창']);
  // Esc 는 듣는 곳 하나가 누른 순간의 맨 위 하나만 닫음(메뉴가 닫혀 목록에서 빠진 뒤 같은 키로 그 아래 창까지 닫지 않게)
  const ui = read('src/ui.jsx');
  assert.match(ui, /function onEscKey\(e\) \{\n  if \(e\.key !== 'Escape' \|\| e\.isComposing\) return;\n  const top = escTop\(escStack\);\n  if \(top\) \{ escUsed\.add\(e\); top\.close\(\); \}\n\}/);
  assert.equal((ui.match(/addEventListener\('keydown', onEscKey\)/g) || []).length, 1);
  // 메뉴는 내용 크기가 바뀌면(늦게 불러온 목록) 자리를 다시 잡고, Esc 는 메뉴 층(1)에서 듣습니다.
  assert.match(ui, /export function Menu\([^)]*\) \{\n  const ref = useRef\(null\);\n  const \[style, setStyle\] = useState\(\{ visibility: 'hidden' \}\);\n/);
  const menuEsc = ui.slice(ui.indexOf('export function Menu('), ui.indexOf('export function MenuItem('));
  assert.match(menuEsc, /const escClosed = useRef\(false\);\n  useEscape\(\(\) => \{ escClosed\.current = true; onClose\(\); \}, true, 1\);/); // esc 로 닫으면 연 단추로 포커스(menuRadioA11y 시험)
  assert.doesNotMatch(menuEsc, /useEscape\(onClose, true, 1\)/);
  assert.match(ui, /useEscape\(lockEscape \? \(\) => \{\} : onClose\);/);
  // 단계 편집기의 역할 팝오버는 단추 왼쪽 옆에 열려 아래 줄의 역할 단추를 가리지 않음(다른 줄의 단추를 누르면 앞 팝오버가 닫히고 그 줄의 팝오버가 열림)
  const editor = read('src/components/StageEditor.jsx');
  assert.match(editor, /<Menu anchor=\{anchor\} align="right" beside /);
  assert.match(editor, /setMenu\(\(m\) => \(m\?\.key === key \? null : \{ key, anchor \}\)\)/);
  // 새 방 창: 쓰던 글·초대·바꾼 단계(내 역할·작업 흐름·워크스페이스·진행 방식 포함)가 있으면 Esc 로 닫히지 않음(바깥 누르기는 늘 막힘). 자세한 시험은 roomSettings11.test.mjs
  assert.match(read('src/dialogs/RoomDialogs.jsx'), /const edited = !!\(title\.trim\(\) \|\| description\.trim\(\) \|\| guideEdited \|\| invite\.length \|\| stagesEdited \|\| link\.trim\(\)\n/);
  assert.match(read('src/dialogs/RoomDialogs.jsx'), /<Modal lockOutside lockEscape=\{edited\} size="pick-dialog" title="새 채널"/);
});

test('#26 공간 설정: 푸터 "취소 / 저장" 한 쌍으로 이름·설명과 기본 진행 단계를 함께 저장', async () => {
  const { canSaveSpace } = await import('../src/lib/spaceSave.js');
  const base = { manage: true, canStages: true, infoDirty: false, nameEmpty: false, stagesDirty: false, stagesError: '', saving: false };
  assert.equal(canSaveSpace(base), false);
  assert.equal(canSaveSpace({ ...base, infoDirty: true }), true);
  assert.equal(canSaveSpace({ ...base, stagesDirty: true }), true);
  assert.equal(canSaveSpace({ ...base, infoDirty: true, nameEmpty: true }), false);
  assert.equal(canSaveSpace({ ...base, stagesDirty: true, stagesError: '단계 이름이 비었어요.' }), false);
  assert.equal(canSaveSpace({ ...base, infoDirty: true, saving: true }), false);
  assert.equal(canSaveSpace({ ...base, manage: false, infoDirty: true }), false);
  assert.equal(canSaveSpace({ ...base, manage: false, stagesDirty: true }), true);
  assert.equal(canSaveSpace({ ...base, canStages: false, stagesDirty: true }), false);
  const src = read('src/dialogs/SpaceDialogs.jsx');
  assert.ok(src.includes('onClick={saveAll}') && !src.includes('onClick={saveStages}') && !src.includes('onClick={save}>'));
});

test('#28 방 만들기 직후: 역할·AI 창을 자동으로 띄우지 않고, 방에 들어가기 창은 없으며(공개 채널은 채널 둘러보기에서 참여), 폴더 안내는 내 AI 선택 창에 늘 보이고 민감 정보 경고는 한 곳만', () => {
  const app = read('src/App.jsx');
  assert.ok(!app.includes("type: 'join', fresh"));
  const dlg = read('src/dialogs/RoomDialogs.jsx');
  // 방에 들어가기 창은 없음: 초대받은 사람·공개 채널에 참여한 사람은 바로 구성원이고(기본 AI로 시작), 역할은 내 AI 선택 창에서 정함
  // 공개 채널은 '채널 둘러보기' 창(BrowseChannelsDialog)에서 [참여]로 들어옴(2026-12 소유자 결정, 기본은 비공개)
  assert.ok(!dlg.includes('export function JoinDialog') && !dlg.includes('export function BrowseDialog') && dlg.includes('export function InviteDialog') && dlg.includes('export function BrowseChannelsDialog'));
  assert.ok(!app.includes('JoinDialog') && app.includes("type: 'browse'") && !read('src/components/Room.jsx').includes("b.kind === 'join'"));
  // 역할은 채널 정보의 구성원 구역(내 역할 줄)에서 정해요(작업 공간 에이전트·채널 봇 나누기, 봇 창은 플랫폼·모델만).
  assert.ok(read('src/components/InfoPanel.jsx').includes('<HelpTip label="내 역할" text="진행 단계 담당자를 정할 때 사용해요." />'));
  // 폴더를 골라야 AI가 일한다는 안내는 흐름 시작 창과 작업 공간 패널에 접지 않고 보여 줍니다.
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'
  assert.ok(read('src/dialogs/FlowStartDialog.jsx').includes('폴더를 선택해야 작업 공간에서 일해요.'));
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'
  assert.ok(read('src/components/WorkspacePanel.jsx').includes('폴더를 선택하면 작업 공간에서 일해요.'));
  assert.equal((readFileSync(new URL('../core/i18n/ko/room.mjs', import.meta.url), 'utf8').match(/앱 관리자도 볼 수 있어요/g) || []).length, 1); // 문구는 사전에 한 곳만
});

test('#29 알림: 오류는 따로 표시하고 더 오래 두며, 직접 닫을 수 있고, 입력칸과 대화 글자를 가리지 않는 머리글 아래 오른쪽에 뜸', async () => {
  const { toastMs, toastTone } = await import('../src/lib/toast.js');
  assert.equal(toastTone('error'), 'error');
  assert.equal(toastTone(undefined), 'info');
  assert.equal(toastTone('아무거나'), 'info');
  const text = '내 AI가 일을 끝내지 못했어요.';
  assert.ok(toastMs(text, 'error') > toastMs(text, 'info'));
  assert.ok(toastMs(text, 'error') <= 15000 && toastMs('가'.repeat(500)) <= 9000);
  // 창의 가운데 위: 위 막대·안내 띠 아래(--toast-top)에 두어 창 단추·끌기 영역과 입력칸을 가리지 않습니다. 위에서 내려옵니다(ui/toast.css, 폰과 같은 모양).
  const toast = read('src/ui/toast.css');
  const rule = toast.slice(toast.indexOf(':root .toast {'), toast.indexOf('}', toast.indexOf(':root .toast {')));
  assert.ok(rule.includes('left: 50%') && rule.includes('transform: translateX(-50%)') && rule.includes('top: var(--toast-top') && rule.includes('bottom: auto') && !rule.includes('right:'));
  assert.ok(rule.includes('max-width: min(480px, calc(100vw - 32px))') && rule.includes('animation: toast-down'));
  assert.match(toast, /@keyframes toast-down \{ from \{ opacity: 0; transform: translate\(-50%, -14px\) scale\(\.97\); \}/);
  const css = read('src/styles.css');
  // 링크 카드는 회색 바탕이 아니라 강조색 계열(기존 토큰만)
  assert.match(css, /\.link-chip \{[^}]*background: var\(--accent-bg\); border: 1px solid var\(--accent-line\);[^}]*color: var\(--accent-ink\); \}/);
  assert.match(css, /\.link-chip-x \{[^}]*opacity: \.55;[^}]*\}\n\.link-chip-x:hover, \.link-chip-x:focus-visible \{ opacity: 1;/);
  // 사람 칩도 링크 카드와 같은 모양(회색 --chip 이 아니라 강조색 계열), × 는 올리거나 포커스할 때만 진하게
  assert.match(css, new RegExp(`\\.person-chip \\{[^}]*background: var\\(--accent-bg\\); border: 1px solid var\\(--accent-line\\); color: var\\(--accent-ink\\);`));
  assert.match(css, /\.person-chip button \{[^}]*opacity: \.55;[^}]*\}\n\.person-chip button:hover, \.person-chip button:focus-visible \{ opacity: 1;/);
  // 보내기 전 첨부는 칩이 아니라 Claude 입력칸 같은 정사각형 타일: 테두리·바탕은 토큰, 그림은 잘리지 않게, × 는 올리거나 포커스할 때만. 올리는 중인 타일만 회색
  assert.ok(!css.includes('.attach-chip'));
  assert.match(css, /\.attach-tile \{ --tile: 104px;[^}]*width: var\(--tile\); height: var\(--tile\); border-radius: var\(--r-card\); border: 1px solid var\(--line\); background: var\(--surface\);/);
  assert.match(css, /\.attach-thumb \{[^}]*object-fit: contain; \}/);
  assert.match(css, /\.attach-tile \.attach-x \{ position: absolute; top: 4px; right: 4px;[^}]*opacity: 0;/);
  assert.match(css, /\.attach-tile:hover \.attach-x, \.attach-tile:focus-within \.attach-x \{ opacity: 1; \}/);
  assert.match(css, /@media \(hover: none\) \{ \.attach-tile \.attach-x \{ opacity: 1; \} \}/);
  assert.match(css, /\.attach-tile\.loading \{ background: var\(--chip\); border-color: transparent;/);
  assert.match(css, /\.attach-name \{[^}]*-webkit-line-clamp: 2;/);
  assert.match(css, /\.attach-row\.many \{ max-height: 262px; overflow-y: auto;/);
  // 개선 요청 창처럼 좁은 곳에서도 타일이 넘치지 않고 아래 줄로 감깁니다
  assert.match(css, /\.fb-attach \.attach-row \{ margin: 0; flex: 1 0 100%; min-width: 0; \}/);
  const tiles = read('src/components/Attach.jsx');
  assert.match(tiles, /<div key=\{f\.id\} className=\{`attach-tile\$\{f\.image \? ' is-image' : ' is-file'\}`\}>/);
  assert.match(tiles, /className="attach-open" title=\{label\} aria-label="\{name\} 미리보기" onClick=\{\(\) => setViewing\(f\)\}/);
  assert.match(tiles, /const label = f\.size != null \? `\$\{f\.name\} · \$\{fileSize\(f\.size\)\}` : f\.name;/);
  assert.match(tiles, /<div key=\{u\.uploadId\} className="attach-tile loading" role="group"/);
  assert.ok(!tiles.includes('attach-chip'));
  const app = read('src/App.jsx');
  assert.ok(app.includes('className="toast-x"') && app.includes("notify(e.message, null, 'error')"));
});

test('#31 보내기 막힘: 연결·글자 수·올리는 중·받는 사람 없음을 까닭별로 알림', async () => {
  const { sendBlockReason, SEND_BLOCK_NOTE } = await import('../src/lib/sendBlock.js');
  const ok = { connected: true, over: false, uploading: false, asking: false, targetCount: 0, anyTargetDisabled: false };
  assert.equal(sendBlockReason(ok), '');
  assert.equal(sendBlockReason({ ...ok, connected: false, over: true }), 'offline');
  assert.equal(sendBlockReason({ ...ok, over: true }), 'over');
  assert.equal(sendBlockReason({ ...ok, uploading: true }), 'uploading');
  assert.equal(sendBlockReason({ ...ok, asking: true, targetCount: 0 }), 'noTarget');
  assert.equal(sendBlockReason({ ...ok, asking: true, targetCount: 2, anyTargetDisabled: true }), 'disabledTarget');
  assert.equal(sendBlockReason({ ...ok, asking: true, targetCount: 1 }), '');
  for (const k of ['uploading', 'noTarget', 'disabledTarget']) assert.ok(SEND_BLOCK_NOTE[k].endsWith('.'));
  assert.ok(read('src/components/Composer.jsx').includes('sendBlockReason('));
});

test('#33 전체 언급: 한글 조사를 붙여 써도 알아보고, 조사가 아닌 글자가 이어지면 아님', async () => {
  const { hasMentionAll, MENTION_ALL_SOURCE } = await import('../src/lib/mentions.js');
  for (const t of ['@전체에게 공지', '@모두가 확인해 주세요', '@전체에게는 알려요', '@모두의 일', '@all에게', '@ALL은 확인', '확인 @전체에서 봐요', '@모두도']) assert.equal(hasMentionAll(t), true, t);
  for (const t of ['@전체회의', '@모두의견', '@전체가능', '@ALLY', '@allow', 'a@all.com']) assert.equal(hasMentionAll(t), false, t);
  // 강조는 조사를 빼고 @전체 만 칠함
  assert.deepEqual('@전체에게 그리고 @모두가'.match(new RegExp(MENTION_ALL_SOURCE, 'gu')), ['@전체', '@모두']);
});

test('#35 목록을 불러오지 못했을 때: 창 안 붉은 줄 + "다시 시도" 대신 앱 맨 위 안내 띠(↻)와 중립 한 줄', () => {
  // 2026-12-15 소유자 결정: 처음 못 불러온 목록은 useScreenFail 로 안내 띠에 올리고, 그 자리에는 '아직 불러오지 못했어요.'만.
  for (const f of ['BookmarksDialog', 'Settings']) {
    const src = read(`src/dialogs/${f}.jsx`);
    assert.ok(src.includes('useScreenFail(') && src.includes('아직 불러오지 못했어요.') && !src.includes('onRetry={() => { setItems(null)'), f);
  }
  // 받은 의견은 당기기 실패도 띠로(처음 목록을 못 읽으면 줄 + 다시 시도는 그대로 둔 자리)
  assert.ok(read('src/dialogs/FeedbackAdmin.jsx').includes('<PullRefresh pull={pull} />'));
});

test('#37 설정: "협업" 탭을 "알림" 탭과 AI 탭의 "내 AI가 하는 일·질문 조사 한도"로 나누고, 받은 의견 탭 아이콘을 따로 둠', () => {
  const src = read('src/dialogs/Settings.jsx');
  assert.ok(!src.includes("id: 'collab'") && !src.includes('label: \'협업\''));
  // 탭은 묶음(group)별로 나뉩니다: 알림은 '개인', 내 AI 작업(AiRules)은 'AI' 묶음의 따로 된 탭
  assert.ok(src.includes("id: 'notify', group: 'personal', label: '알림'"));
  const notify = src.slice(src.indexOf('function Notify('), src.indexOf('function Appearance('));
  for (const t of ['<SetTitle title="알림"', '<SetTitle title="방해 금지"', 'Dock 숫자', 'Dock 아이콘 흔들기']) assert.ok(notify.includes(t), t);
  assert.ok(!notify.includes('LimitRow') && !notify.includes('질문 조사 때'));
  const rules = src.slice(src.indexOf('function AiRules('), src.indexOf('function Notify('));
  for (const t of ['공유하기 전에 내가 확인', '질문 조사에 내 에이전트 설정 사용', '사용량 경고']) assert.ok(rules.includes(t), t);
  assert.ok(src.includes("{tab === 'rules' && <AiRules prefs={prefs}"));
  assert.ok(src.includes("label: '받은 의견', icon: <Icon.Chat"));
  // 화면 문구가 가리키는 이름과 탭 이름이 맞음
  for (const f of ['electron/orchestrator.mjs', 'electron/ai/codex.mjs']) assert.ok(!read(f).includes('설정 › 협업'), f);
});

test('#38 질문 모드: 상대 AI 상태 안내는 담당자 단추 말풍선, 앱 꺼짐 같은 경고만 입력칸 아래, 판정 설명은 "판정 필요" 툴팁(짧게)', async () => {
  const { decisionHelp } = await import('../src/lib/askHint.js');
  assert.equal(decisionHelp('tech'), '가능·조건부 가능·불가로 답받기');
  assert.equal(decisionHelp('agree'), '동의·조건부 동의·반대로 답받기');
  const src = read('src/components/Composer.jsx');
  assert.ok(src.includes('<button className="picker" ref={picker} title={askHint || undefined}'));
  assert.ok(src.includes('{askWarn && <div className="ask-hint">{sentenceLines(askWarn)}</div>}'));
  assert.ok(src.includes('title={decisionHelp('));
  assert.ok(!src.includes('가운데 판정해요'));
});

test('#39 입력칸 아래 경고·오류: 도구 단추 줄 밖에서 줄을 바꿔 끝까지 보임', async () => {
  const { composerWarnings } = await import('../src/lib/sendBlock.js');
  const ok = { connected: true, over: false, length: 10, limit: 8000 };
  assert.deepEqual(composerWarnings(ok), []);
  assert.deepEqual(composerWarnings({ ...ok, connected: false }), [], '연결 끊김은 입력칸이 아니라 앱 맨 위 안내 띠가 알림(2026-12-15)');
  assert.deepEqual(composerWarnings({ ...ok, over: true, length: 9000 }), ['지금 9,000자예요. 8,000자까지 보낼 수 있어요.']);
  assert.deepEqual(composerWarnings({ ...ok, fileError: '파일이 너무 커요.', rewriteError: '다듬지 못했어요.', blockNote: '파일을 올리고 있어요.' }), ['다듬지 못했어요.', '파일이 너무 커요.', '파일을 올리고 있어요.']);
  const css = read('src/styles.css');
  const rule = css.slice(css.indexOf('.composer-warn {'), css.indexOf('\n', css.indexOf('.composer-warn {')));
  assert.ok(rule.includes('white-space: pre-line') && !rule.includes('ellipsis') && !rule.includes('nowrap'));
  assert.ok(!read('src/components/Composer.jsx').includes('composer-note warn'));
});

test('#40 좁은 창: 방 머리글이 좁으면 제목보다 단계 이름·참여자·일부 아이콘을 먼저 줄이고, 제목 최소 폭을 늘림', async () => {
  const { headerFit, computeLayout, SIDEBAR_W } = await import('../src/lib/layout.js');
  assert.deepEqual(headerFit(null), { spaceTag: true, stageLabel: true, chips: 'full', people: true, search: true, rename: true, botName: 'full' });
  assert.deepEqual(headerFit(900), { spaceTag: true, stageLabel: true, chips: 'full', people: true, search: true, rename: true, botName: 'full' });
  assert.deepEqual(headerFit(540), { spaceTag: false, stageLabel: false, chips: 'short', people: false, search: true, rename: true, botName: 'full' });
  assert.deepEqual(headerFit(356), { spaceTag: false, stageLabel: false, chips: 'fold', people: false, search: true, rename: true, botName: 'full' });
  // 아주 좁은 칸(두 책상 나란히): 찾기·이름 바꾸기도 더 보기로
  assert.deepEqual(headerFit(252), { spaceTag: false, stageLabel: false, chips: 'fold', people: false, search: false, rename: false, botName: 'icon' });
  // 내 봇 칩은 '내 봇'을 늘 남기고(U-029) 플랫폼 이름만 말줄임으로 줄어요. 아이콘만은 분할 칸처럼 340 아래에서만
  assert.equal(headerFit(760).botName, 'full');
  assert.equal(headerFit(699).botName, 'full');
  assert.equal(headerFit(340).botName, 'full');
  assert.equal(headerFit(330).botName, 'icon');
  // 진행·공지 칩: 잘리지 않게 짧은 꼴('3/5'·'📣') → ⋯ 메뉴로(U-029)
  assert.equal(headerFit(700).chips, 'full');
  assert.equal(headerFit(699).chips, 'short');
  assert.equal(headerFit(419).chips, 'fold');
  assert.equal(headerFit(699).stageLabel || headerFit(699).people || headerFit(559).spaceTag, false, '다른 것을 먼저 접음');
  // 1100 창에 옆 칸(내 AI)을 열어도 이름은 보여요
  const at1100 = computeLayout({ width: 1100, sidebar: SIDEBAR_W, ai: true }).chatWidth;
  assert.notEqual(headerFit(at1100 - 36).botName, 'icon');
  // 최소 창(960)에서 내 AI 를 열면 머리글 안쪽 폭은 가장 좁은 구간
  const chat = computeLayout({ width: 960, sidebar: SIDEBAR_W, ai: true }).chatWidth;
  assert.notEqual(headerFit(chat - 36).chips, 'full');
  const css = read('src/styles.css');
  assert.ok(/\.room-heading h1 \{ min-width: 96px/.test(css));
  const room = read('src/components/Room.jsx');
  assert.ok(room.includes('headerFit(headW)') && read('src/components/RoomMenu.jsx').includes('roomActions(info, user, { surface, platform: \'mac\', beside, newWindow: typeof onNewWindow === \'function\', folded })'));
});

test('#41 안 읽은 수: 공간 전환기·Dock 배지가 한 기준(참여·보관 안 됨·알림 켬)을 씀(홈에는 안 읽은 대화를 두지 않음)', async () => {
  const { countsUnread, badgeCount } = await import('../electron/notifyRules.mjs');
  const { groupUnread } = await import('../src/lib/spaceGroups.js');
  const rooms = [
    { id: 1, joined: true, unread: 2 },
    { id: 2, joined: true, muted: true, unread: 5 },
    { id: 3, joined: true, archived: true, unread: 4 },
    { id: 4, joined: false, unread: 9 },
  ];
  assert.deepEqual(rooms.map(countsUnread), [true, false, false, false]);
  assert.equal(groupUnread(rooms), 2);
  assert.equal(badgeCount(rooms), 2);
  assert.equal(badgeCount([{ ...rooms[0], openRequests: 1 }]), 3); // 판정 요청은 Dock 에 더해 셈
});

test('#42 홈: 대화 목록 대신 혼자 쓰는 내 AI. 첫 대화가 없을 때의 안내와 [새 대화 만들기]는 사이드바의 빈 상태에 둠(채널 둘러보기는 채널 목록에)', () => {
  const home = read('src/components/Home.jsx');
  assert.ok(!home.includes('home-actions') && !home.includes('onSearch') && !home.includes('hasJoined'));
  assert.ok(!home.includes('채팅 둘러보기') && !home.includes('onBrowse'));
  const side = read('src/components/Sidebar.jsx');
  // 채널 목록의 빈 상태: 참여한 채널이 없어요 + [채널 둘러보기]만(U-038). 새 채널은 머리의 + 와 ⌘N, 오른쪽 칸 하나(U-018)
  for (const t of ['label="채널"', '참여한 채널이 없어요.', '다이렉트 메시지가 없어요.']) assert.ok(side.includes(t), t);
  assert.ok(!side.includes('새 채널</button>'), '빈 목록의 [새 채널] 은 뺌');
  assert.match(side, /label="새 채널" shortcut="⌘N"/); // 머리의 +
  assert.doesNotMatch(side, /그룹 채팅|새 채팅/);
  // 공개 채널 찾기: 채널 목록 머리의 [채널 둘러보기]와 빈 상태의 단추(홈 화면에는 없음)
  assert.ok(side.includes('채널 둘러보기') && side.includes('onBrowse') && !side.includes('room-lock'));
  assert.ok(!read('src/home.css').includes('.home-actions'));
});
