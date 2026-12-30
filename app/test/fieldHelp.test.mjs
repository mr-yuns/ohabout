// 제목 옆 도움말(? 말풍선): 늘 보이던 설명 글을 칸 제목 옆 말풍선으로 옮기고, 작업 흐름 스위치와 같은 아이콘·말풍선(Tip)을 씀.
// 칸 아래 hint 에는 입력 검사·상태처럼 그때그때 바뀌는 글만 남습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLOW_START_TEXT } from '../core/flowStart.mjs';
import { readFileSync } from 'node:fs';
import { PASSWORD_MAX, PASSWORD_MIN, checkPassword } from '../electron/e2ee.mjs';
import { checkPassword as checkCore } from '../core/e2ee.mjs';
import { PASSWORD_MAX as RULE_MAX, PASSWORD_MIN as RULE_MIN, passwordMinOf, passwordProblem } from '../electron/passwordRule.mjs';
import { readKoSource } from './koSource.mjs';

const read = (f) => readKoSource(new URL(`../src/${f}`, import.meta.url), 'utf8');

test('공용: Field 의 help 는 HelpTip(= Tip + HelpIcon)으로 제목 옆에 붙음', () => {
  const ui = read('ui.jsx');
  assert.match(ui, /export function HelpIcon\(\{ label, describedBy \}\) \{\n\s*const \{ t \} = useT\(\);\n\s*return <button type="button" className="help-icon" aria-label="\{label\} 도움말" aria-describedby=\{describedBy\}><Icon\.Question size=\{14\} \/><\/button>;/);
  assert.match(ui, /export function HelpTip\(\{ text, label, className = '' \}\) \{\n\s*return <Tip pin text=\{text\} className=\{`help-tip \$\{className\}`\.trim\(\)\}>\{\(id\) => <HelpIcon label=\{label\} describedBy=\{id\} \/>\}<\/Tip>;/);
  assert.match(ui, /export function Field\(\{ label, hint, help, htmlFor, children, optional, aside \}\)/);
  assert.match(ui, /const head = help && label \? <span className="field-title">\{title\}<HelpTip text=\{help\} label=\{label\} \/><\/span> : title;/);
  // 아이콘 색은 토큰(다크 모드에서도 맞음)
  assert.match(read('styles.css'), /\.help-icon \{ [^}]*color: var\(--muted\); \}/);
});

test('도움말(help)은 이름만으로 드러나지 않거나 데이터가 밖으로 나가는 칸에만 넘기고, 칸 아래 hint 는 입력 검사·상태만: 새 방·방 설정·내 역할과 AI·공간·개선 요청·설정', () => {
  const files = ['dialogs/RoomDialogs.jsx', 'components/RoomSettingsPane.jsx', 'dialogs/SpaceDialogs.jsx', 'dialogs/FeedbackDialog.jsx', 'dialogs/Settings.jsx'];
  for (const f of files) assert.doesNotMatch(read(f), /<Field [^>]*hint="/, `${f}: 글자 그대로의 hint 가 남음`);
  const room = read('dialogs/RoomDialogs.jsx') + read('components/RoomSettingsPane.jsx'); // 새 채널 창 + 채널 설정(옆 칸)
  // 남는 도움말: 설명(관리자 열람)·링크(AI 전송)
  for (const pattern of [
    /<Field label="설명" htmlFor="room-desc" optional help="앱 관리자도 볼 수 있어요\.">/,
    /<Field label="링크" htmlFor="room-link" optional help=\{linkHint\(\)\}>/,
    /<Field label="설명" htmlFor="rs-desc" optional help="앱 관리자도 볼 수 있어요\.">/,
    /<Field label="링크" htmlFor="rs-link" optional help=\{linkHint\(\)\} hint=\{!canGuide \? '링크는 이 채널의 구성원만 고칠 수 있어요\.' : room\.linkLocked === 'failed' \? '링크를 열 수 없어요\.' : undefined\}>/,
  ]) assert.match(room, pattern);
  assert.match(room, /help="앱 관리자도 볼 수 있어요\."/);
  // 이름이 설명하는 칸(AI 지침·이전 대화 보이기)은 도움말이 없음
  assert.doesNotMatch(room, /HelpTip|HISTORY_HELP|guideHelp|HELP\.guide/);
  // 내 봇 선택 창: 플랫폼·모델 제목만(도움말 없음). 내 역할은 채널 정보의 구성원 구역에서 도움말과 함께
  // 입력칸 내 봇 칩의 칸: 플랫폼 제목만(도움말 없음)
  const setup = read('components/BotChip.jsx');
  assert.match(setup, /head: '\{where\} 봇 플랫폼',/);
  assert.doesNotMatch(setup, /HelpTip|helpOf|ai-setup-title/);
  assert.match(read('components/InfoPanel.jsx'), /<span className="bot-others-label">내 역할<HelpTip label="내 역할" text="진행 단계 담당자를 정할 때 사용해요\." \/><\/span>/);
  // 칸 아래에 남는 것: 입력 검사·경고·상태. 채널 이름 검사는 칸을 건드린 뒤에만 보임(열자마자 '입력해 주세요'가 뜨지 않게)
  // 말씨 기준(docs/glossary.md): '고르다' → '선택'
  assert.match(room, /<Field label=\{invite\.length > 0 \? '채널 이름' : <>채널 이름<span className="optional">\(필수\)<\/span><\/>\} htmlFor="room-title" optional=\{invite\.length > 0\}>/);
  // 비워 두면 정해지는 이름은 칸 안의 흐린 글로 보임
  assert.match(room, /id="room-title"[^\n]*placeholder=\{autoTitle \|\| /);
  // 공개 범위: 이름이 설명하는 칸이라 도움말 없이 고르기 칸만(고르기마다 설명 글), 새 채널은 기본 비공개
  assert.match(room, /<Field label="공개 범위">\n\s*<Seg cols=\{2\} aria-label="공개 범위" value=\{visibility\}/);
  assert.match(room, /useState\('private'\); \/\/ 공개 범위\(기본 비공개\)/);
  assert.match(room, /kind, visibility, spaceId: space\?\.id/);
  assert.match(read('dialogs/SpaceDialogs.jsx'), /<Field label="설명" htmlFor="space-desc" optional>/);
  assert.match(read('dialogs/SpaceDialogs.jsx'), /<Field label="새 채널의 기본 진행 단계">/);
  // 개선 요청 첨부: 물음표 대신 칸 옆 작은 글
  const feedback = read('dialogs/FeedbackDialog.jsx');
  assert.match(feedback, /<Field label="첨부" optional>/);
  assert.match(feedback, /<span className="hint">최대 5개 · 100MB<\/span>/);
  // 내 방식 저장 칸: 담길 내용 요약(바뀌는 글)만 칸 아래, 관리자 열람은 지침을 담을 때의 경고가 알림
  const presets = read('components/Presets.jsx');
  assert.match(presets, /<span className="preset-save-sum"><span className="hint">\{presetSummary\(\{ stages, flow, guide: shownGuide \}\)\}<\/span><\/span>/);
  assert.doesNotMatch(presets, /HelpTip|PRESET_HELP/);
});

test('수정된 질문의 오래된 AI 답은 승인 카드로 보이지 않고 재조사로 안내함', () => {
  const ai = read('components/WorkspacePanel.jsx');
  assert.match(ai, /const stale = e\.status === 'stale';/);
  assert.match(ai, /질문 수정됨/);
  assert.match(ai, /수정된 질문으로 다시 조사/);
  assert.match(ai, /aiReview\(roomId, e\.id, action/);
  assert.match(ai, /e\.questionText/);
  assert.match(ai, /e\.currentQuestionText/);
  assert.match(ai, /\{stale \? \(/);
});

test('설정 창: 항목 줄의 제목은 SetTitle, 설명은 이름만으로 드러나지 않는 줄에만(D-24), 위험 경고는 그대로', () => {
  const src = read('dialogs/Settings.jsx');
  // 이름만으로 알 수 없는 것만 한 줄로 두고(D-24), 물음표 도움말(help)은 알림 받는 시간의 승인 요청에만 남깁니다.
  // 설명은 흐린 한 줄까지: 첫 문장만 보이고 남은 설명은 ⓘ 말풍선으로(점검 Mac 설정 001~021, lib/descLine.js)
  assert.match(src, /function SetTitle\(\{ title, value, help, desc, warn = false \}\) \{\n\s*const \{ line, more \} = splitDesc\(desc\);\n\s*const tip = \[more, help\]\.filter\(Boolean\)\.join\('\\n\\n'\);\n\s*const head = <div className="set-title"><b>\{title\}<\/b>\{value \? <small className="set-title-value">\{value\}<\/small> : null\}\{tip && <HelpTip label=\{title\} text=\{tip\} \/>\}<\/div>;/);
  assert.match(src, /<SetTitle title="내 차례에 에이전트가 할 일 제안" desc="[^"]*확정은 내가 승인해요\." \/>/);
  assert.match(src, /<SetTitle title="방해 금지" desc="승인 요청도 알리지 않아요\." \/>/);
  assert.match(src, /<SetTitle title="질문 조사에 내 에이전트 설정 사용" \/>/);
  assert.match(src, /<SetTitle title="기본 플랫폼" desc="[^"]+" \/>/);
  // 이름이 곧 하는 일인 줄에는 설명을 두지 않아요
  for (const t of ['알림', '기본 작업 폴더', 'Dock 아이콘에 안 읽은 수 표시', '나를 부르면 Dock 아이콘 움직이기', '나에게 온 질문 자동 조사', '링크 미리보기', '메시지 간격 줄이기']) assert.match(src, new RegExp(`<SetTitle title="${t}" />`), t);
  // "공유하기 전에 내가 확인" 도움말은 흐름 결과가 늘 확인을 거치는 사실과 맞게, core/flowStart.mjs 의 글과 같음(3a-2 2차). 폰과 같은 상수를 그대로 써요.
  assert.ok(src.includes('<SetTitle title="공유하기 전에 내가 확인" desc={flowStartText(t).reviewShareHelp} />'));
  assert.match(src, /import \{ flowStartText \} from '\.\.\/\.\.\/core\/flowStart\.mjs';/);
  assert.match(FLOW_START_TEXT.reviewShareHelp, /^켜면 답을 올리기 전에 내가 먼저 확인해요\. 진행 단계의 결과는 꺼도 확인해요\.$/);
  // 알림 받는 시간은 승인 요청만 언제나 알리는 것, 키워드 알림은 알림을 끈 채널에도 알리는 것이 이름만으로 드러나지 않습니다.
  assert.match(src, /<SetTitle title="알림 받는 시간" desc="[^"]+" help="승인 요청은 언제나 알려요\." \/>/);
  assert.match(src, /<SetTitle title="키워드 알림" desc="알림을 끈 채널에서도 [^"]*" \/>/);
  assert.match(src, /<SetTitle title="시작·끝 시각" desc=\{hours\.start === hours\.end \?/);
  assert.equal((src.match(/help=/g) || []).length, 1);
  assert.match(src, /<SetTitle title=\{title\} \/>/); // 조사 한도 줄
  assert.match(src, /<Field label="상태 메시지" [^\n]*htmlFor="s-status">/);
  // 늘 보이던 <b>제목</b><p>설명</p> 모양은 없음
  assert.equal((src.match(/<b>[^<]+<\/b>\s*<p>/g) || []).length, 0);
  assert.match(src, /<p className="hint warn">\{sentenceLines\('켜면 질문에 든 지시가 내 MCP 도구/); // 위험 경고는 늘 보임
  // 내 AI 자동 진행 스위치·넘길 내용·실행 증거는 이름만
  const panel = read('components/FlowPanel.jsx');
  assert.doesNotMatch(panel, /HelpTip/);
  assert.match(panel, /<div className="mini-label">넘길 내용<\/div>/);
});

test('사용자가 정한 나머지: 구역 설명·단추 옆 안내·연결된 도구 설명은 지우고, 비밀번호 규칙은 자리 글, 위험 경고는 늘 보이게', () => {
  const settings = read('dialogs/Settings.jsx');
  assert.doesNotMatch(settings, /<HelpTip label="다시 확인"|설치하거나 로그인한 뒤 눌러 주세요/);
  assert.doesNotMatch(settings, /실험실|function Labs/); // 실험실 탭은 없음(작업은 늘 있는 정식 기능)
  // 사용자 관리: 제목만, 가입 승인을 끈 동안의 위험은 그 줄의 설명 자리에 주황 한 줄로 늘 보임
  assert.match(settings, /<h2 className="set-head">사용자 관리<\/h2>/);
  assert.match(settings, /<SetTitle title="가입할 때 관리자 승인 받기" warn=\{!settings\.signupApproval\}\s*desc=\{!settings\.signupApproval \? '@\{domain\} 이메일이면 승인 없이 가입돼요\.'/);
  assert.doesNotMatch(settings, /가입 신청을 여기서 승인해야 들어와요|지금은 가입하면 승인 없이 바로 들어와요/);
  // 방 설정의 내 방식 저장 칸: 지침을 담기로 켠 동안만 서버가 볼 수 있다는 경고를 늘 보임
  assert.match(read('components/Presets.jsx'), /\{canGuide && withGuide && <span className="hint warn">\{sentenceLines\('앱 관리자가 이 지침을 볼 수 있어요\./);
  // 말풍선: 열린 동안 스크롤하면 닫힘, mini-label 의 글자 꾸밈은 도움말 래퍼에 걸리지 않음
  assert.match(read('ui.jsx'), /window\.addEventListener\('scroll', hide, true\);/);
  assert.match(read('styles.css'), /\.mini-label > span:not\(\.tip-wrap, \.set-countchip\) \{/); // 개수 꼬리표도 그 꾸밈을 받지 않음
  assert.doesNotMatch(settings, /HelpTip label="팀 워크스페이스"|HelpTip label="감사 기록"|AUDIT_HELP/);
  assert.doesNotMatch(settings, /<p className="set-desc">\{sentenceLines\('아직 시험 중인 기능이에요|<p className="hint">\{sentenceLines\('(공간을 지우면|서버 관리자가 공간에)/);
  // 그대로 둠: 위험 경고는 늘 보임
  assert.match(settings, /<p className="hint warn">\{sentenceLines\('켜면 질문에 든 지시가 내 MCP 도구/);
  // 비밀번호 규칙은 칸 아래 글 대신 자리 글(서버가 알려 준 최소 길이, 기본 6자 이상)
  const auth = read('components/Auth.jsx');
  assert.match(auth, /<Fld label="새 비밀번호" htmlFor="new-pw"/);
  assert.match(auth, /id="new-pw"[^>]*placeholder="[^"]*자 이상"/);
  assert.match(auth, /placeholder=\{signup \? '[^']*자 이상' : undefined\}/);
  assert.doesNotMatch(auth, /잊으면 관리자에게 알려 주세요/);
  // 내 AI 패널: 연결된 도구 줄은 펼치는 단추만(도움말·설명 줄 없음)
  const ai = read('components/WorkspacePanel.jsx');
  assert.doesNotMatch(ai, /HelpTip/);
  assert.doesNotMatch(ai, /<p className="hint">내 \{AI_LABEL\[ai\]\}에 연결해 둔 도구/);
});

test('가입·재설정·복구 입력칸의 최소 길이는 서버가 알려 준 비밀번호 길이와 일치한다', () => {
  const auth = read('components/Auth.jsx');
  for (const field of ['new-pw', 'new-pw2', 'recovery-password']) {
    assert.match(auth, new RegExp(`<PwInput id="${field}"[^>]*minLength=\\{pwMin\\}`));
  }
  assert.match(auth, /minLength=\{signup \? pwMin : undefined\}/);
  assert.doesNotMatch(auth, /minLength=\{(?:signup \? )?\d+/);
  assert.match(auth, /const \[pwMin, setPwMin\] = useState\(PASSWORD_MIN\);/);
  assert.match(auth, /setPwMin\(passwordMinOf\(info\)\)/);
  assert.equal(PASSWORD_MIN, RULE_MIN);
  assert.equal(PASSWORD_MAX, RULE_MAX);
  // 서버 값은 기본값보다 낮추지 않고, 이상한 값은 기본값으로 봅니다.
  assert.equal(passwordMinOf({ passwordMin: 10 }), 10);
  assert.equal(passwordMinOf({ passwordMin: 3 }), PASSWORD_MIN);
  assert.equal(passwordMinOf({ passwordMin: 'x' }), PASSWORD_MIN);
  assert.equal(passwordMinOf(null), PASSWORD_MIN);
});

test('화면이 미리 보는 비밀번호 규칙은 checkPassword 두 판과 같은 답을 낸다', () => {
  const mail = 'Me.Kim@Example.com';
  const said = (check, ...args) => { try { check(args[0], args[1], 'password', args[2]); return null; } catch (e) { return { key: e.key, ...(e.params && { params: e.params }) }; } };
  const seen = new Set();
  for (const min of [undefined, 3, 6, 10]) for (const email of ['', mail, ` ${mail} `]) for (const pw of ['', 'five5', 'sixsix', 'tenletters', 'me.kim', 'ME.KIM', 'me.kim1', mail, mail.toLowerCase(), 'example.com', 'x'.repeat(200), 'x'.repeat(201)]) {
    const want = said(checkPassword, pw, email, min);
    assert.deepEqual([said(checkCore, pw, email, min), passwordProblem(pw, email, min)], [want, want], JSON.stringify({ pw: pw.slice(0, 20), email, min }));
    seen.add(want?.key ?? 'ok');
  }
  assert.deepEqual([...seen].sort(), ['core.password.sameAsEmail', 'core.password.tooLong', 'core.password.tooShort', 'ok']);
});

test('서버 주소가 바뀌면 이전 서버의 비밀번호는 지우고, 이메일·이름·가입 모드는 그대로 둔다(폼을 새로 열지 않음)', () => {
  assert.ok(!read('App.jsx').includes('<Auth key={config.serverUrl}'));
  const auth = read('components/Auth.jsx');
  assert.match(auth, /if \(shownServer\.current === serverUrl\) return;\n\s*shownServer\.current = serverUrl;\n\s*setForm\(\(f\) => \(\{ \.\.\.f, password: '' \}\)\);/);
});
