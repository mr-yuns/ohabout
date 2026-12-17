// 진행 방식: 고르면 채울 값, 지침 서식 채우기 규칙, 내 방식 저장 검사, 담당 역할 기본값 회귀
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { linkFieldShown, BUILTIN_PRESETS, PRESETS_MAX, featureStages, guideToUpload, guideUntouched, mineKey, minePreset, presetCardDesc, nextGuide, presetFill, presetNameProblem, presetPayload, presetSaveProblem, presetSummary } from '../src/lib/presets.js';
import { DEFAULT_STAGE_LABELS, defaultStageRoles, stagesProblem } from '../src/lib/stages.js';
import { readKoSource } from './koSource.mjs';

const L = (...names) => names.map((label) => ({ label }));
const labels = (list) => list.map((s) => s.label);
const roles = (list) => list.map((s) => s.roles);

test('내장 방식은 기능 개발 · 이슈 처리 · 자유 논의 순서', () => {
  assert.deepEqual(BUILTIN_PRESETS.map((p) => [p.key, p.name]), [['feature', '기능 개발'], ['issue', '이슈 처리'], ['collaboration', '공동 업무'], ['discussion', '자유 논의']]);
});

test('카드 설명 한 줄: 단계 수, 자유 논의는 단계 없이 이야기해요, 흐름을 끈 내 방식은 표시', () => {
  const mine = [{ id: 3, name: '우리 이슈', stages: L('가', '나', '다'), flow: true }, { id: 4, name: '끈 방식', stages: L('가', '나'), flow: false }];
  assert.equal(presetCardDesc('feature', {}), '5단계');
  assert.equal(presetCardDesc('feature', { space: { defaultStages: L('접수', '처리', '종료'), stagesCustom: true } }), '3단계'); // 공간 기본값을 따름
  assert.equal(presetCardDesc('issue', {}), '3단계');
  assert.equal(presetCardDesc('discussion', {}), '단계 없이 이야기해요');
  assert.equal(presetCardDesc(mineKey(3), { mine }), '3단계');
  assert.equal(presetCardDesc(mineKey(4), { mine }), '2단계 · 흐름 꺼짐');
  assert.equal(presetCardDesc(mineKey(9), { mine }), '');
});

test('화면: 진행 방식은 같은 모양의 카드 격자(기본 네 장 → 내 방식 → [+ 저장], 자유 논의면 저장 카드 숨김), 저장 칸은 격자 아래', () => {
  const read = (f) => readKoSource(new URL(`../src/${f}`, import.meta.url), 'utf8');
  const dialogs = read('dialogs/RoomDialogs.jsx');
  const ui = read('components/Presets.jsx');
  const css = read('flow.css');
  // 새 방 창: [+ 저장] 카드와 덮어쓰기는 기능 개발 계열일 때만, 저장 칸은 진행 방식 칸 안(작업 흐름 아래에 떠 있지 않음)
  assert.match(dialogs, /<PresetCards [^\n]*canOverwrite=\{kind === 'feature'\}\n\s*aside=\{kind === 'feature' && <PresetSaveCard /);
  assert.match(dialogs, /<Field label="진행 방식">[\s\S]*?\{kind === 'feature' && saving && \(\n\s*<PresetSaveForm [\s\S]*?<\/Field>/);
  // 방 설정: 진행 단계 칸 안에 [내 방식으로 저장] 단추, 저장 칸은 지침 담기 체크(기본 꺼짐)
  assert.match(dialogs, /<summary>진행 단계<\/summary>\n\s*<StageEditor key=\{preset\}/);
  assert.match(ui, /const \[withGuide, setWithGuide\] = useState\(!withGuideChoice\);/);
  // 카드: 라디오 묶음, 고른 카드만 강조(내 방식 카드 포함), ⋯ 는 카드 고르기를 일으키지 않음, 덮어쓰기는 canOverwrite 일 때만
  assert.match(ui, /<SlideGroup className="preset-grid" variant="ring" role="radiogroup"/); // 고른 카드의 선 하나가 미끄러짐(ui/slide.jsx)
  assert.match(ui, /role="radio" aria-checked=\{value === p\.key\} className=\{`seg-item tall preset-card\$\{value === p\.key \? ' on' : ''\}`\}/);
  assert.match(ui, /className=\{`seg-item tall preset-card mine\$\{on \? ' on' : ''\}`\}/);
  assert.match(ui, /onClick=\{\(e\) => \{ e\.stopPropagation\(\);/);
  assert.match(ui, /\{canOverwrite && <MenuItem [^\n]*>지금 내용으로 덮어쓰기<\/MenuItem>\}/);
  // [+ 저장] 카드: 가득 차면 막고 이유를 툴팁으로
  assert.match(ui, /const full = \(mine \|\| \[\]\)\.length >= PRESETS_MAX;/);
  assert.match(ui, /aria-disabled=\{blocked\} title=\{why\}/); // blocked: 가득 참, 또는 목록을 아직 모름(roomSettings11.test.mjs)
  // 같은 크기: 이름·설명은 한 줄 말줄임
  assert.match(css, /\.preset-card \.seg-label, \.preset-card \.seg-desc \{ display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; \}/);
  // 진행 방식 격자는 늘 2열: 기본 네 장이 빈칸 없이 2×2, 그다음 자리에 내 방식·[+ 저장]이 이어져요(폰 .preset-cards 와 같음).
  assert.match(css, /\.preset-grid \{ display: grid; grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/);
  assert.doesNotMatch(dialogs, /PresetPicker|PresetSelect|preset-mine/);
});

test('화면: 채널 생성의 단계 설정은 접혀 있고 기존 채널에서는 작업 흐름 스위치를 제공, 도움말은 말풍선과 aria-describedby', () => {
  const read = (f) => readKoSource(new URL(`../src/${f}`, import.meta.url), 'utf8');
  const dialogs = read('dialogs/RoomDialogs.jsx') + read('components/RoomSettingsPane.jsx'); // 새 채널 창 + 채널 설정(옆 칸)
  const panel = read('components/FlowPanel.jsx');
  const flowSwitch = read('components/FlowSwitch.jsx'); // 스위치는 흐름 판을 따로 받기 전에도 쓰여 작은 파일로 뗐어요
  const ui = read('ui.jsx');
  const css = read('styles.css');
  // Stage editing is optional during creation. The stage-management switch remains in settings.
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'
  assert.match(dialogs, /<summary>진행 단계<\/summary>\n\s*<StageEditor key=\{preset\}/);
  assert.equal((dialogs.match(/aside=\{<FlowSwitch /g) || []).length, 1);
  assert.doesNotMatch(dialogs, /<Field label="작업 흐름"/);
  // 방 정보의 진행 단계는 스위치 대신 상태 한 줄 + [시작](꺼져 있을 때 시작 창) + '채널 설정에서 바꾸기'(U-030: 켜고 끄기는 채널 설정 한 곳)
  assert.match(panel, /<h3>진행 단계 <span>\{stages\.length\}<\/span>\n\s*<\/h3>\n[^\n]*\n\s*<p className="flow-state-line">/);
  assert.doesNotMatch(panel.slice(panel.indexOf('export function FlowStages(')), /<FlowSwitch /);
  assert.match(panel, /onClick=\{onSettings\}>채널 설정에서 바꾸기<Icon\.Right size=\{12\} \/><\/button>/);
  // 스위치: "작업 흐름" 글자 + 도움말 아이콘 + 스위치를 말풍선(Tip)으로 감싸고, 아이콘과 스위치가 같은 설명 글을 읽음. 브라우저 title 은 쓰지 않음
  assert.match(flowSwitch, /<Tip text=\{flowHelp\(\)\} className="flow-switch">/);
  assert.match(flowSwitch, /<HelpIcon label="작업 흐름" describedBy=\{tipId\} \/>/); // 도움말 아이콘은 ui.jsx 의 HelpIcon(Field 의 help 와 같은 단추)
  assert.match(flowSwitch, /label="작업 흐름 켜기" describedBy=\{tipId\} \/>/);
  assert.doesNotMatch(ui, /export function Toggle\([^)]*title/);
  // 말풍선: 마우스 올림·키보드로 옮긴 포커스로 짧은 지연 뒤 열고(창이 준 포커스로는 열지 않음, test/tip.test.mjs), 나감·포커스 이탈·Esc(아래 창보다 먼저)로 닫음, 설명 글은 늘 있음(aria-describedby 대상)
  assert.match(ui, /onMouseEnter=\{show\} onMouseLeave=\{\(\) => \{ quiet\.current = false; hide\(\); \}\} onFocus=\{\(e\) => \{ if \(keyboardFocus\(e\.target\)\) show\(\); \}\}/);
  assert.match(ui, /useEscape\(hide, open, 2\);/);
  assert.match(ui, /<span id=\{id\} hidden>\{text\}<\/span>/);
  assert.match(ui, /role="tooltip"/);
  // 좁아도 줄바꿈하지 않음: 제목 줄은 한 줄, 스위치 쪽은 줄어들지 않음. 말풍선 색은 토큰
  assert.match(css, /\.field-head \{ display: flex; align-items: center; justify-content: space-between; gap: 12px; min-width: 0; \}/);
  assert.match(css, /\.field-head > \.tip-wrap \{ flex: none; \}/);
  assert.match(css, /\.tip \{ [^}]*background: var\(--surface\); border: 1px solid var\(--line\); box-shadow: var\(--shadow-menu\); color: var\(--ink-2\);/);
});

test('작업 흐름 도움말: 한 줄로 짧게(차례가 오면 AI가 먼저 제안)', async () => {
  const { flowHelp } = await import('../src/lib/flow.js');
  assert.equal(flowHelp(), '차례가 오면 내 에이전트가 할 일을 먼저 제안해요.');
});

test('기능 개발: 공간 기본값이 없으면 내장 5단계와 담당 역할, 작업 흐름 켜짐, 지침 칸은 비움(직접 쓰거나 md 파일)', () => {
  const f = presetFill('feature', { space: null });
  assert.equal(f.kind, 'feature');
  assert.deepEqual(labels(f.stages), ['기획(기술검토 포함)', '디자인 결정', '프론트 전달', '구현', '검증·확정']);
  assert.deepEqual(roles(f.stages), [['기획', '백엔드'], ['디자인', '퍼블리싱', '백엔드'], ['프론트'], ['프론트', '백엔드'], ['기획', '디자인', '프론트', '백엔드']]);
  assert.equal(f.flow, true);
  assert.equal(f.guide, '');
  assert.equal('link' in f, false); // 링크 칸은 진행 방식과 상관없이 보임(새 방 창이 정함)
  assert.equal(stagesProblem(f.stages), '');
  assert.deepEqual(DEFAULT_STAGE_LABELS, labels(f.stages));
  // 서버가 내장 기본값을 준 공간(stagesCustom: false)도 앱의 내장 5단계
  assert.deepEqual(labels(featureStages({ defaultStages: L('옛', '값'), stagesCustom: false })), DEFAULT_STAGE_LABELS);
});

test('기능 개발: 공간에 따로 정한 기본값이 있으면 그 값(예전 서버처럼 stagesCustom 이 없어도)', () => {
  const custom = { defaultStages: [{ id: 's1', label: '접수', roles: ['기획'] }, { id: 's2', label: '종료', roles: [] }], stagesCustom: true };
  const f = presetFill('feature', { space: custom });
  assert.deepEqual(labels(f.stages), ['접수', '종료']);
  assert.deepEqual(roles(f.stages), [['기획'], []]);
  f.stages[0].roles.push('디자인');
  assert.deepEqual(custom.defaultStages[0].roles, ['기획']); // 원본을 고치지 않음
  assert.deepEqual(labels(featureStages({ defaultStages: L('가', '나') })), ['가', '나']);
});

test('이슈 처리: 3단계와 담당 역할, 작업 흐름 켜짐, 지침 칸은 비움. 서버에는 기능 개발 방', () => {
  const f = presetFill('issue', { space: { defaultStages: L('가', '나'), stagesCustom: true } });
  assert.equal(f.kind, 'feature');
  assert.deepEqual(labels(f.stages), ['원인 파악', '수정', '검증·완료']);
  assert.deepEqual(roles(f.stages), [['프론트', '백엔드'], ['프론트', '백엔드'], ['QA']]);
  assert.equal(f.flow, true);
  assert.equal(f.guide, '');
  assert.ok(!labels(f.stages).some((x) => x.includes('기획'))); // 기획 확인은 단계로 두지 않음(흐름 프롬프트의 질문 규칙으로 기획 역할에게 물음)
});

test('자유 논의: 단계 없이, 지침 칸은 건드리지 않음', () => {
  const f = presetFill('discussion', { space: null });
  assert.equal(f.kind, 'discussion');
  assert.equal(f.guide, null);
  assert.equal(presetFill('없는 방식', {}), null);
});

test('내 방식: 저장한 단계·작업 흐름·서식으로 채우고, 서버에는 기능 개발 방', () => {
  const mine = [{ id: 7, name: '우리 이슈', stages: [{ label: '확인', roles: ['QA'] }, { label: '처리' }], flow: false, guide: '## 메모\n', link: true }];
  assert.equal(minePreset(mineKey(7), mine).name, '우리 이슈');
  assert.equal(minePreset(mineKey(8), mine), null);
  const f = presetFill(mineKey(7), { mine });
  assert.equal(f.kind, 'feature');
  assert.deepEqual(f.stages, [{ label: '확인', roles: ['QA'] }, { label: '처리', roles: [] }]);
  assert.equal(f.flow, false);
  assert.equal(f.guide, '## 메모\n');
  assert.equal('link' in f, false); // 서버에 남은 예전 "링크 칸 보이기" 값은 읽지 않음
  assert.equal(presetFill(mineKey(8), { mine }), null); // 지워진 방식
});

test('지침 채우기: 기본 방식은 빈 칸, 내 방식의 서식은 칸이 비었거나 앞서 채운 그대로일 때만 채우고, 사람이 쓴 글은 덮지 않음', () => {
  const MINE = '## 현상\n\n## 재현 경로\n';
  // 처음: 빈 칸에 내 방식의 서식
  assert.deepEqual(nextGuide({ current: '', filled: '', template: MINE }), { guide: MINE, filled: MINE, kept: false });
  // 고치지 않은 내 방식 서식은 기본 방식으로 바꾸면 비워짐(기본 방식은 서식이 없음)
  assert.deepEqual(nextGuide({ current: MINE, filled: MINE, template: '' }), { guide: '', filled: '', kept: false });
  // 공백만 남은 칸도 빈 칸
  assert.equal(nextGuide({ current: '  \n', filled: '', template: MINE }).guide, MINE);
  // 사람이 쓴 글은 그대로: 채울 서식이 있으면 알리고(kept), 기본 방식(서식 없음)으로 바꿀 때는 알리지 않음
  const mine = `${MINE}로그인 단추가 눌리지 않아요.`;
  assert.deepEqual(nextGuide({ current: mine, filled: MINE, template: '## 다른 서식\n' }), { guide: mine, filled: MINE, kept: true });
  assert.deepEqual(nextGuide({ current: '내 기획', filled: '', template: '' }), { guide: '내 기획', filled: '', kept: false });
  // 자유 논의(template null)는 건드리지 않음
  assert.deepEqual(nextGuide({ current: MINE, filled: MINE, template: null }), { guide: MINE, filled: MINE, kept: false });
});

test('올릴 지침: 내용이 없는 제목 구획은 빼고, 남은 글이 없으면 올리지 않음', () => {
  // 내 방식에 저장한 서식: 제목만 있으면 올리지 않고, 제목 밖의 지시 줄은 남음
  assert.equal(guideToUpload('## 목표\n\n## 화면\n'), '');
  assert.equal(guideToUpload('기획 확인은 기획 담당에게 물어요.\n\n## 현상\n\n## 재현 경로\n'), '기획 확인은 기획 담당에게 물어요.');
  assert.equal(guideToUpload(''), '');
  // 채운 제목은 남고 빈 제목만 빠짐
  assert.equal(guideToUpload('## 목표\n\n주문 취소 사유를 줄여요.\n\n## 화면\n\n## API\n  \n## 검증 기준\n사유 5개\n'), '## 목표\n\n주문 취소 사유를 줄여요.\n\n## 검증 기준\n사유 5개');
  // 상위 제목은 아래 하위 제목에 내용이 있으면 남고, 내용 없는 하위 제목만 빠짐
  assert.equal(guideToUpload('## 원인\n### 추정\n서버 시간 초과\n### 확인\n\n## 끝\n'), '## 원인\n### 추정\n서버 시간 초과');
  // 제목이 없는 글(내 방식에 써 둔 실제 지침)은 그대로, 코드 블록 안의 # 줄은 제목이 아님
  assert.equal(guideToUpload('우리 팀 규칙: 커밋은 한국어로.\n'), '우리 팀 규칙: 커밋은 한국어로.');
  assert.equal(guideToUpload('```sh\n# 주석\n```\n## 빈 제목\n'), '```sh\n# 주석\n```');
  // 뺀 제목이 없으면 원문을 앞뒤만 다듬어 그대로(코드 블록 안·밖의 빈 줄을 줄이지 않음) → 안내도 뜨지 않음(화면은 원문과 견줌)
  const plain = '\n첫 줄\n\n\n\n둘째 줄\n```js\nconst a = 1;\n\n\n\nconst b = 2;\n```\n';
  assert.equal(guideToUpload(plain), plain.trim());
  // 뺀 제목이 있으면 그 자리의 겹친 빈 줄만 줄이고, 코드 블록 안의 빈 줄은 그대로
  const mixed = '앞 글\n\n## 빈 제목\n\n\n\n## 코드\n```\nx\n\n\n\ny\n```\n';
  assert.equal(guideToUpload(mixed), '앞 글\n\n## 코드\n```\nx\n\n\n\ny\n```');
});

test('화면: 이슈 처리면 AI 지침 칸의 자리 글이 이슈용(내 방식은 기능 개발 문구), 도움말은 없고, 빼는 제목이 있을 때만 그 안내', () => {
  const dialogs = readKoSource(new URL('../src/dialogs/RoomDialogs.jsx', import.meta.url), 'utf8');
  // 칸 아래에는 바뀌는 상태만, 제목 옆 도움말은 없음(이름이 설명)
  assert.match(dialogs, /: aiGuide\.trim\(\) && guideText !== aiGuide\.trim\(\) \? '내용을 채우지 않은 제목은 빼고 올려요\.'\n\s*: undefined;/);
  assert.match(dialogs, /guideExample\(t, preset\)/);
  assert.match(dialogs, /<Field label="채널 목표와 기준 자료" htmlFor="room-guide" optional hint=\{guideHint\}>/);
  assert.match(readKoSource(new URL('../core/i18n/ko/room.mjs', import.meta.url), 'utf8'), /issue: '예: 로그인 버튼이 눌리지 않아요\.'/);
  assert.match(readKoSource(new URL('../core/i18n/ko/room.mjs', import.meta.url), 'utf8'), /feature: '예: 주문 취소 사유를 다섯 가지로 줄여요\.'/);
  assert.match(readKoSource(new URL('../core/i18n/ko/room.mjs', import.meta.url), 'utf8'), /collaboration: '예: 정책 담당자가/);
  assert.match(dialogs, /<GuideEditor id="room-guide" [^\n]*placeholder=\{guidePlaceholder\} \/>/);
  // 링크를 모르는 예전 방 서버면 그 까닭으로 알림
  const app = readKoSource(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /linkFailed === 'unsupported' \? '이 서버는 링크를 지원하지 않아 링크는 빼고 만들었어요\.'/);
});

test('고친 지침인지(Esc 로 닫히지 않게): 비었거나 채운 서식 그대로가 아니면 고친 것(앞뒤 빈칸 무시)', () => {
  const MINE = '## 목표\n\n## 화면\n';
  assert.equal(guideUntouched('', MINE), true);
  assert.equal(guideUntouched(MINE, MINE), true);
  assert.equal(guideUntouched(`\n${MINE}  `, MINE), true);
  assert.equal(guideUntouched(`${MINE}내용`, MINE), false);
  assert.equal(guideUntouched('직접 쓴 기획', ''), false);
});

test('내 방식 이름 검사: 비었는지·30자·겹침(대소문자·빈칸 무시, 자기 이름은 괜찮음)', () => {
  const mine = [{ id: 1, name: 'Bug Fix' }, { id: 2, name: '우리 방식' }];
  assert.equal(presetNameProblem('  ', mine), '이름을 입력해 주세요.');
  assert.match(presetNameProblem('가'.repeat(31), mine), /30자/);
  assert.equal(presetNameProblem('가'.repeat(30), mine), '');
  assert.equal(presetNameProblem(' bug   fix ', mine), '같은 이름의 내 방식이 있어요.');
  assert.equal(presetNameProblem('bug fix', mine, 1), ''); // 이름 바꾸기에서 자기 자신
  assert.equal(presetNameProblem('새 방식', mine), '');
});

test('내 방식 저장 검사: 개수 상한·단계 규칙·서식 길이', () => {
  const stages = L('가', '나');
  const many = Array.from({ length: PRESETS_MAX }, (_, i) => ({ id: i + 1, name: `방식 ${i}` }));
  assert.match(presetSaveProblem({ name: '새', stages, guide: '', mine: many }), /20개까지/);
  assert.equal(presetSaveProblem({ name: '새', stages, guide: '', mine: many, exceptId: 3 }), ''); // 덮어쓰기는 개수와 상관없음
  assert.match(presetSaveProblem({ name: '새', stages: L('가'), guide: '', mine: [] }), /2개부터 12개/);
  assert.match(presetSaveProblem({ name: '새', stages, guide: '가'.repeat(100001), mine: [] }), /100,000자/);
  assert.equal(presetSaveProblem({ name: '새', stages, guide: '가'.repeat(100000), mine: [] }), '');
  assert.equal(presetSaveProblem({ stages, guide: '', mine: [] }), ''); // 이름 없이(덮어쓰기)
});

test('보낼 모양: 단계는 이름·담당 역할만(id 빼고), 이름 없으면 이름은 싣지 않음', () => {
  const body = presetPayload({ name: ' 우리  방식 ', stages: [{ id: 'sabc', label: ' 기획 ', roles: ['기획'] }, { label: 'BE 작업' }], flow: 1, guide: '  서식 \n' });
  assert.deepEqual(body, { name: '우리 방식', stages: [{ label: '기획', roles: ['기획'] }, { label: 'BE 작업', roles: ['백엔드'] }], flow: true, guide: '서식' }); // "링크 칸 보이기"는 보내지 않음
  assert.equal('name' in presetPayload({ stages: L('가', '나'), flow: false, guide: '' }), false);
  assert.equal(presetSummary({ stages: L('가', '나', '다'), flow: false, guide: '' }), '단계 3개 · 작업 흐름 꺼짐');
  assert.equal(presetSummary({ stages: L('가', '나'), flow: true, guide: 'x' }), '단계 2개 · 작업 흐름 켜짐 · 지침 서식 있음');
});

test('담당 역할 기본값: 이름 표는 그대로, 새 진행 방식의 단계 이름도 이름으로는 담당 없음(역할이 저장되지 않은 방의 담당이 바뀌지 않게)', () => {
  const old = {
    기획: ['기획'], 디자인: ['디자인'], 퍼블리싱: ['퍼블리싱'], 'BE 작업': ['백엔드'], 'FE 작업': ['프론트'], 검증: ['QA'], 완료: [],
    '디자인 결정': [], '프론트 전달': [], 구현: [], '검증·확정': [], 개발: [], '기술 검토': [],
  };
  for (const [label, want] of Object.entries(old)) assert.deepEqual(defaultStageRoles(label), want, label);
  for (const label of ['기획(기술검토 포함)', '원인 파악', '수정', '검증·완료']) assert.deepEqual(defaultStageRoles(label), [], label);
  // 새 방의 결과는 목록에 적은 담당 역할 그대로
  assert.deepEqual(roles(presetFill('issue', {}).stages), [['프론트', '백엔드'], ['프론트', '백엔드'], ['QA']]);
  assert.deepEqual(roles(presetFill('feature', {}).stages)[0], ['기획', '백엔드']);
});

test('공동 업무는 개발 직무를 지정하지 않고 문서와 링크로 단계별 협업을 시작한다', () => {
  const preset = presetFill('collaboration');
  assert.equal(preset.kind, 'feature');
  assert.equal(preset.flow, true);
  assert.equal(preset.guide, '');
  assert.deepEqual(labels(preset.stages), ['요청 정리', '업무 진행', '결과 검토', '완료']);
  assert.deepEqual(roles(preset.stages), [[], [], [], []]);
  preset.stages[0].roles.push('고객지원');
  assert.deepEqual(presetFill('collaboration').stages[0].roles, []);
  assert.equal(linkFieldShown('collaboration'), true);
});
