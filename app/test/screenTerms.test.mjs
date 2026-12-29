// 화면 글의 낱말이 용어표(docs/glossary.md)의 "쓰지 않는 말"로 돌아가지 않는지 봅니다(noKeyWord.test.mjs 와 같은 방식).
// 소스에서 주석을 걷어 낸 뒤 남은 문자열·JSX 글에 금지 구문이 없는지 봅니다. 코드 식별자는 영문이라, 주석을 뺀 뒤에 남는 한글은 모두 문자열이나 JSX 글입니다.
// '방'·'공간'·'글'·'지우기'처럼 다른 뜻으로도 쓰이는 낱말은 대표 구문으로 검사합니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { readKoSource } from './koSource.mjs';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const read = (p) => readKoSource(at(p), 'utf8');
const noComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, '')).replace(/(^|[^:])\/\/.*$/gm, '$1');
const walk = (dir) => readdirSync(at(dir), { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : /\.(jsx?|mjs)$/.test(d.name) ? [join(dir, d.name)] : []));

// 쓰지 않는 말 → 쓰는 말
const BANNED = [
  [/방 서버/, '서버'],
  [/(^|[^가-힣])(새 방|방 정보|방 설정|방 나가기|방 삭제|방 이름|이 방의|이 방에|보관된 방|참여 중인 방|방에 올리기|방에 공유)(?![가-힣]*식)/, '채널·다이렉트 메시지'],
  // 사람들과 나누는 곳은 "채널"·"다이렉트 메시지"(docs/glossary.md). 방을 가리키는 대표 구문만 걸어요.
  [/그룹 대화|대화 나가기|대화 초대|대화 참여|안 읽은 대화|대화에 인용 답장|대화 구성원|대화 간격|이전 대화 보이기|이전 대화도 보여요|대화방|이 대화의 봇|대화에서 봇 쉬기/, '채널·다이렉트 메시지'],
  // 대화 안의 "작업 공간"(사람마다 대화에서 일하는 곳)은 팀 단위 워크스페이스와 다른 말이라 걸리지 않아요.
  [/전체 공간|팀 공간|(?<!작업 )공간 관리자|(?<!작업 )공간 설정|(?<!작업 )공간 이름|(?<!작업 )공간 만들기|(?<!작업 )공간 나가기|(?<!작업 )공간 지우기|이 공간/, '워크스페이스'],
  [/안 읽은 글|새 글|고른 글|글 고르기|원래 글|원글|이 글로 가기|쓰다 만 글|볼 수 없는 글|열 수 없는 글|글을 올릴|글을 복사/, '메시지'],
  [/댓글/, '답글'],
  [/고치기|>고침</, '수정·수정됨'],
  [/(공간|워크스페이스|방|대화|기록|메시지|북마크|산출물|자료|세션|사진|단계) 지우기|지운 메시지|내 자료 지우기/, '삭제'],
  [/내려받/, '다운로드'],
  [/파일 붙이기|붙인 파일|로그 붙이기/, '첨부'],
  [/산출물/, '자료'],
  [/직무/, '직함'],
  [/(^|[^이가-힣])메일/, '이메일'],
  [/사람 부르기|Enter 부르기|나를 부른|나를 불렀/, '멘션'],
  // 가위바위보의 "진 한 사람 찾기·이긴 한 사람 찾기"(games.bodyUi.rps.finding)는 게임 규칙 이름이라 '한 사람 찾기'만 허용해요.
  [/(>|'|"|`)찾기(<|'|"|`)|(?<!한 )사람 찾기|담당자 찾기|사용자 찾기|로 찾기|찾는 사람이 없어요|이름으로 추리기/, '검색'],
  [/바로 쓰기|질문·판정에 내 AI/, '받은 질문 자동 조사'],
  [/결정 요청|요청받은 사람/, '판정 요청·담당자'],
  [/흐름 작업/, '작업 흐름'],
  [/보관 풀기|보관을 풀/, '보관 해제'],
  [/다시 해 주세요/, '다시 시도해 주세요'],
  [/참고할 폴더|줄 서 있는 요청|줄 선 요청|별도 창으로|쓰는 법|Mac 에(?![가-힣])/, '참고 폴더·대기 중인 요청·새 창에서 열기·사용법·이 Mac에'],
  // 에이전트와 이어 가는 세션 하나는 화면에서 "작업"(docs/glossary.md). 결과를 내는 것은 "채널에 공유"·"다이렉트 메시지에 공유", AI 가 시작하는 폴더는 "작업 폴더".
  [/세션/, '작업'],
  [/대화에 올리기|대화에 공유|채팅에 올리기|채팅에 공유/, '채널에 공유·다이렉트 메시지에 공유'],
  [/대화에 올렸어요|대화에 올라가요|대화에 올려요|채팅에 올렸어요|채팅에 올려요|올리기 전에 내가 확인|바로 올리게/, '채널에 공유·다이렉트 메시지에 공유(공유했어요·공유돼요·공유하기 전에 내가 확인)'],
  [/님이 맡아요|내가 맡아요/, '담당해요'],
  [/고르지 않기/, '선택 안 함'],
  [/다시 붙여 주세요/, '다시 첨부해 주세요'],
  [/단계별 업무/, '기능 개발(채널 설정의 종류)'],
  [/프로젝트 폴더/, '작업 폴더'],
  // 대화방의 AI 는 "봇"(사람마다 하나)과 "작업 공간"(나만 보는 일하는 곳)으로 불러요(docs/glossary.md "봇과 작업 공간"). 옛 앱 호환 표기 "○○님의 AI"는 core/botName.mjs 에만 있어요.
  [/내 AI|님의 AI(?![가-힣])|님의 AI[가는를와의]/, '봇·작업 공간·작업 맡기기'],
  // 메신저 말씨(docs/glossary.md): 키·번호·복구 같은 암호 말 대신 겪는 상태와 할 일만 말해요.
  [/구성원 확인 요청|새 기기 복구|기기 복구 요청|복구 승인|복구 대기|비밀번호 복구|기존 기기로 복구|보호된 이전 메시지/, '메시지 보기 요청·새 기기 로그인 요청·승인·기다리는 중·비밀번호 재설정·로그인된 기기로 확인'],
  [/확인 번호/, '인증번호'],
  [/컨텍스트/, '기록 길이'],
  [/아직 볼 수 없는 메시지|잠긴 메시지/, '메시지를 기다리는 중'],
  [/격리 실행|격리 상태|격리 확인/, '안전 실행·안전 확인'],
  [/안전 실행 (상태|확인(?!용))/, '안전 확인'],
  [/수정 전 질문|전송 동의(?! 자료)|이어 가는 명령|[가-힣]\(선택\)/, '질문이 바뀌기 전의 답 · 허용 · 터미널 명령 · (선택) 앞은 띄움'],
  // 에이전트·서비스 봇이 무엇을 묻는지 고르는 것은 "승인 방식"(docs/glossary.md, U-050). Codex 의 설정 따르기는 "내 Codex 설정 따르기".
  [/권한 방식|권한 모드|승인 모드|퍼미션/, '승인 방식'],
];
// 말씨(docs/glossary.md 의 "## 말씨"): 일상어 동사 대신 정돈된 낱말을 써요. 글을 짓는 '쓰다'(작성)·파일 쓰기·'홈 폴더'처럼 뜻이 다른 쓰임은 대표 구문으로 비켜 가요.
const SPEECH = [
  [/쓸 수 있어요|쓸 수 없어요|쓸 수 있는|쓸 수 없는|쓸 수는|(^|[^가-힣])안 씀|쓰는 중|쓰지 않아요|이어 쓰기|이어 쓸|이어 써/, '사용(사용할 수 있어요·사용 안 함·사용 중), 대화를 계속하는 것은 이어 가기'],
  [/골라 주세요|골라요|고른 |고르기|고를 수|고르면|고르고|고르지 않았어요/, '선택(선택해 주세요·선택한 ○○)'],
  [/적어 주세요|적으면/, '입력(입력해 주세요)'],
  [/갈래/, '분기'],
  [/띄우|띄워|띄운/, '표시·열기'],
  // "홈"은 막대·탭 첫 자리의 이름이 됐어요. 에이전트 화면의 옛 이름만 걸어요.
  [/홈 대화|홈 세션/, '에이전트·에이전트 작업'],
];
const hits = (src, only = () => true, rules = BANNED) => noComments(src).split('\n').flatMap((line, i) => (only(line) ? rules.filter(([re]) => re.test(line)).map(([re, use]) => `${i + 1}: ${re} → ${use} | ${line.trim().slice(0, 120)}`) : []));

test('화면 글: app/src 의 문자열·JSX 글과 확인 창 글(dialogText.mjs)에 쓰지 않는 말이 없음', () => {
  // whenAsk.js 는 보이는 글이 아니라 사람이 적은 부탁을 읽는 낱말 목록이에요: 사람은 "메일"·"댓글"이라고도 적어요
  const files = [...walk('src'), 'electron/dialogText.mjs'].filter((f) => f !== 'src/lib/whenAsk.js');
  assert.ok(files.length > 50);
  for (const f of files) {
    // Confluence 의 '공간'(linkKind.js)과 내보내는 파일 이름('방', exportDecisions.js)은 화면 낱말이 아닙니다. 금지 구문에 들지 않아 그대로 통과합니다.
    const src = f === 'src/components/StageEditor.jsx' ? read(f).replaceAll('단계 고치기', '').replaceAll('>고치기<', '><') : read(f); // 소유자가 확정한 시안 05 의 창·단추 이름(2026-12-23)
    assert.deepEqual(hits(src), [], f);
  }
});

// 방은 "채널"·"다이렉트 메시지"(docs/glossary.md). "채팅·채팅방·그룹 채팅"은 화면 글에서 없앴어요(방 안의 글을 뜻하던 "채팅"도 "메시지"로).
// 대상: Mac 화면(app/src)·메인 프로세스(app/electron)·core·폰·서버. 주석·로그와 SQL 주석(--)은 빼고 봐요.
// 빼는 것(까닭과 함께):
//  - core/systemText.mjs 의 LEGACY_SYSTEM_TEXT: 운영 서버에 저장된 옛 "채팅" 문구를 알아보는 표(새 문구는 test/systemText.test.mjs 가 봄). 표 밖 글은 아래에서 따로 봐요.
//  - 에이전트에게 보내는 글이 든 파일(AGENT_TEXT_FILES): 화면 글이 아니에요. 그 글의 명칭은 test/agentTerms.test.mjs 가 봐요.
//  - 에이전트에게만 가는 줄(AGENT_LINE): orchestrator.mjs 의 봇 호출 머리말·질문 조사·봇 읽기 블록 답, 흐름 작업 표지 '채널 자료'.
//    electron/ai/elicit.mjs 의 HERE 는 에이전트가 쓴 질문을 알아보는 낱말이에요(에이전트는 "채팅에 붙여넣어 주세요"라고도 적어요).
const LEGACY_TEXT_FILE = 'core/systemText.mjs';
const AGENT_TEXT_FILES = new Set(['electron/prompts.mjs', 'electron/flow.mjs', 'electron/botContext.mjs', 'electron/botTurn.mjs', 'electron/gameReferee.mjs', 'electron/workspaceHandoff.mjs', 'electron/exportChat.mjs']);
const AGENT_LINE = /'채널 자료'|'채널 지침에서 질문이|'다이렉트 메시지\(채널이 아닌 1:1 대화\)'|`채널 정보:|아래 대화·채널 기억|파일 없이 답하세요|'채널의 다른 담당자|이 채널에서 내가\(내 AI가\)|\[공유\] 채널의|채널에 공유하기 전이라 넣지 않았어요|^const HERE = '\(\?:/;
const CHAT_WORD = /채팅/;
// "채팅"은 폰 아래 막대의 탭 이름에만 써요(2026-12-29 소유자 결정, docs/glossary.md). 그 탭을 가리키는 도움말 글("채팅 화면"·"채팅에서는"·막대의 이름 차례)도 같은 이름이에요.
const CHAT_ALLOWED = /mobile\.tabs\.chat|^\s*chat: '채팅',$|검색, 채팅, 에이전트|iPhone[^.]*채팅 화면/;
// 막대·탭 이름 "활동"은 "알림"으로(AI 활동·최근 활동 시각 같은 다른 뜻은 걸리지 않게 이름 자리만 봄)
const ACTIVITY_TAB = /(label|title|aria-label)[=:]\s*['"`{]*활동['"`}]|>활동</;
// 다른 뜻의 "활동"(까닭과 함께): 작업 공간 답의 도구 사용 묶음 머리(AiParts.jsx, "AI 활동" 접기)
const ACTIVITY_OTHER = /className="part-label">활동</;
// "1:1 대화"·한글 글 속 "DM" 대신 "다이렉트 메시지". 폰 목록 위 칸 이름만 "DM"(칸이 좁음)
const DM_WORD = /1:1 대화|(^|[^A-Za-z])DM([^A-Za-z]|$)/;
const DM_ALLOWED = /id: 'dm', text: 'DM', name: '다이렉트 메시지'|iPhone 아래 막대에는[^']* 채널과 DM을/;
// 공유 단추·칩은 방 종류로 갈려 core/roomTerms.mjs 의 shareLabel·sharedChip 으로 지어요(코드에 '채널에 공유' 같은 글을 직접 쓰지 않음)
const SHARE_LITERAL = /['"`](채널|다이렉트 메시지)에 공유['"`]/;
const screenLines = (f) => noComments(read(f)).split('\n').map((line) => line.replace(/(^|\s)--\s.*$/, '')).filter((line) => !/appLog\.|logLine\(|console\./.test(line) && !AGENT_LINE.test(line));
test('화면 글: Mac·메인·core·폰·서버의 글에 "채팅"·탭 이름 "활동"·"1:1 대화"·"DM"이 없고, 공유 단추 글은 roomTerms 로(로그·에이전트 글·옛 문구 표는 빼고 봄)', () => {
  const files = [...walk('src'), ...walk('electron'), ...walk('core'), ...walk('../mobile/src'), ...walk('../server/src')].filter((f) => f !== LEGACY_TEXT_FILE && !AGENT_TEXT_FILES.has(f));
  assert.ok(files.length > 300);
  for (const f of files) {
    const lines = screenLines(f);
    assert.deepEqual(lines.filter((l) => CHAT_WORD.test(l) && !CHAT_ALLOWED.test(l)), [], `${f}: 채팅`);
    assert.deepEqual(lines.filter((l) => ACTIVITY_TAB.test(l) && !ACTIVITY_OTHER.test(l)), [], `${f}: 탭 이름 활동`);
    assert.deepEqual(lines.filter((l) => DM_WORD.test(l) && /[가-힣]/.test(l) && !DM_ALLOWED.test(l)), [], `${f}: 1:1 대화·DM`);
    // ShareBox·ApprovalDialog(공유 답장 단추)는 사전의 chat.shareBox.share 로 그려요(ko 는 shareLabel 로 지어서, 소스를 사전 글로 풀면 같은 글이 보임)
    // core/i18n/ko/ai.mjs: 질문 창(AskPanel)의 [채널에 공유]는 늘 채널 목록으로 보내는 단추라 사전에 그대로 둠(ai.ask.share)
    if (!['src/components/ShareBox.jsx', 'src/dialogs/ApprovalDialog.jsx'].includes(f) && !/(^|\/)i18n\/ko\/ai\.mjs$/.test(f)) assert.deepEqual(lines.filter((l) => SHARE_LITERAL.test(l)), [], `${f}: 공유 단추 글을 직접 씀(core/roomTerms.mjs shareLabel)`);
  }
  // 옛 문구 표는 그 파일의 LEGACY_SYSTEM_TEXT 안에만 "채팅"이 있어요(표 밖 글에는 없음)
  assert.match(read('core/i18n/ko/chat.mjs'), /share: \(p\) => shareLabel\(p\.kind\)/); // ShareBox 의 공유 단추 글은 roomTerms 의 shareLabel 로
  const legacy = noComments(read(LEGACY_TEXT_FILE));
  const table = legacy.slice(legacy.indexOf('export const LEGACY_SYSTEM_TEXT'), legacy.indexOf(']);', legacy.indexOf('export const LEGACY_SYSTEM_TEXT')));
  assert.ok(!CHAT_WORD.test(legacy.replace(table, '')));
  // 빼 둔 에이전트 글 파일이 실제로 있고(이름이 바뀌어 검사 밖으로 새지 않게), 예외 줄·표지가 실제로 쓰여요
  for (const f of AGENT_TEXT_FILES) assert.ok(read(f).length > 0, f);
  assert.equal(walk('../mobile/src').filter((f) => noComments(read(f)).split('\n').some((l) => DM_ALLOWED.test(l))).length, 1, '폰 탭 이름 "DM"은 한 자리에만');
  assert.ok(noComments(read('src/components/AiParts.jsx')).split('\n').some((l) => ACTIVITY_OTHER.test(l)), '활동 예외가 실제로 쓰임');
  assert.ok(noComments(read('electron/orchestrator.mjs')).split('\n').some((l) => AGENT_LINE.test(l)), '에이전트 줄 표지가 실제로 쓰임');
  // 검사가 실제로 잡는지
  assert.ok(CHAT_WORD.test("title: '새 채팅'") && CHAT_WORD.test("'채팅방 기억'") && CHAT_WORD.test("'그룹 채팅'"));
  assert.ok(!CHAT_ALLOWED.test("title: '새 채팅'") && !CHAT_ALLOWED.test("'채팅방 기억'"));
  assert.ok(!CHAT_WORD.test("'채널에 공유' '다이렉트 메시지 정보' '메시지 찾기'"));
  assert.ok(ACTIVITY_TAB.test("label: '활동'") && ACTIVITY_TAB.test('<b>활동</b>'.replace('<b>', '>').replace('</b>', '<')) && !ACTIVITY_TAB.test("'AI 활동 2개'"));
  assert.ok(DM_WORD.test("'1:1 대화 시작'") && DM_WORD.test("'새 DM 보내기'") && !DM_WORD.test("{ id: 'dms' }"));
  assert.ok(SHARE_LITERAL.test("label: '채널에 공유'") && SHARE_LITERAL.test('>{"다이렉트 메시지에 공유"}<'.slice(2, -2)) && !SHARE_LITERAL.test('`${shareLabel(room)}할 내용`'));
});

// 에이전트 화면의 이름은 "작업"(docs/glossary.md): 새 작업·작업 검색·작업 정보·백그라운드 작업·되풀이·기록 길이.
// 화면 글에 남는 "대화"는 말을 주고받는 행위뿐이라, 남겨 둔 것을 아래 허용 목록으로 관리해요. 새로 "대화"를 쓰려면 이 목록에 까닭과 함께 더해요.
const OLD_AGENT_WORDS = /작업으로 보기|작업으로 쓰기|작업으로 사용하는|새 대화|대화 검색|대화 정보|대화 목록|대화 이름|대화 고정|대화 분기|대화 내보내기|여러 대화|에이전트 대화|이전 대화|지난 대화|대화 길이|대화로 이동|대화 단축키|백그라운드 작업|예약 작업/;
const TALK_ALLOWED = [
  /내가 볼 수 있는 대화만 읽고 답해요/, // AI에게 묻기 캡션(사용자가 정한 문구)
  /대화를 읽고 있어요/, // AI에게 묻기: 답을 만드는 중
  /봇끼리 대화/, // 봇들이 서로 말을 주고받는 일(행위)
  /'대화만'|대화만 해요/, // ACP 에이전트의 모드 이름(도구 없이 말만 주고받음)
  /대화를 시작해 보세요/, // 폰 다이렉트 메시지의 빈 줄: 상대와 말을 시작하는 행위
  />대화하기<|dmChat: '대화하기'/, // 사전 room.screen 의 dmChat 도 같은 단추 글 // 메시지 보내기 창의 단추: 그 사람과 말하기
  /대화형으로 (보기|쓰기|사용하는)/, // 화면 형식(말풍선으로 주고받기, 터미널의 반대말). 물건 이름은 "작업"
  /'💬': '대화'|"💬":"[^"]*대화/, // 이모지 이름·검색어
  /(onClick=\{onShow\}>|showInChat: ')대화에서 보기/, // 보조 에이전트 칸: 주고받은 말 속에서 맡긴 그 자리로 감(2026-12-23 총괄). "작업에서 보기"는 뜻이 바로 통하지 않음
  /const DATA = '\(\?:이슈\|/, // lib/whenAsk.js: 사용자가 적은 부탁("어제 대화를 정리해 줘")을 알아보는 표. 화면에 나오지 않음
  // 서비스 봇의 [대화] 탭(서비스 봇 설계안 7.3·결정 32·34): 주인이 봇과 말을 주고받으며 일을 시키고 설정을 정하는 행위. 물건(채널·작업) 이름이 아니에요.
  /label: '대화'|'봇 대화'|봇 대화 ·|>대화 열기<|대화로 (물어보기|만들기|부탁하기|열어요)|대화에서 (봇이 물어요|‘)|봇과 대화하며|대화 대신 직접 정하기|내가 연 대화에서만|폼·대화 카드|^\s*(chat|openChat): '대화( 열기)?',/,
];
// 공식 사이트에서 실제로 이야기를 나누는 행위와 제품의 모드·봇 종류만 허용합니다.
// 한 문장에 예전 화면 이름이 섞여도 잡도록 허용하는 구절만 걷습니다.
const SITE_TALK_COPY = new Set(['content.mjs', 'home-content.mjs', 'documentation-content.mjs'].map(name => '../server/src/ohabout-site/' + name));
const siteTalkRemainder = line => line
  .replace(/일상 대화(?=[,"'])|대화와 협업|대화하고,|대화를 시작한 뒤|채널에서 대화하기|대화를 이어가고/g, '')
  .replace(/대화형으로 (?:연결된|사용하는) 에이전트|대화형으로 연결된 ACP 에이전트|대화형 에이전트|‘대화만’|대화 봇[을은]/g, '');
const TALK_PROMPT_FILES = new Set([LEGACY_TEXT_FILE, 'electron/prompts.mjs', 'electron/askWords.mjs', 'electron/askRun.mjs', 'electron/aiTask.mjs', 'electron/flow.mjs', 'electron/botContext.mjs', 'electron/botTurn.mjs', 'electron/gameReferee.mjs', 'electron/exportChat.mjs', 'src/lib/ticket.js', 'src/lib/reflectCheck.js']);
// AI 에게 보내는 지침 줄(곁 질문·세션 이름 짓기·봇 호출 머리말·셸 기록)은 화면 글이 아니에요.
const TALK_PROMPT_LINE = /이 대화는 봇 주인이|서비스 봇 화면의 대화에서 말했어요|앞 대화|봇 주인과의 대화|대화하듯|'봇 대화' :|곁 질문|대화의 첫 요청|이 대화를 목록에서 알아볼|대화 구성원 \$\{|이 대화에서 부르는 이름|대화체로|아래 대화·채널 기억|'다이렉트 메시지\(채널이 아닌 1:1 대화\)'|\[참고한 대화\]|이 대화의 작업 폴더에서 직접 실행한/;
test('화면 글: 에이전트 세션의 옛 이름(새 대화·대화 정보·백그라운드 작업·예약 작업·대화 길이 등)을 쓰지 않고, 남은 "대화"는 허용 목록의 행위뿐', () => {
  const files = [...walk('src'), ...walk('electron'), ...walk('core'), ...walk('../mobile/src'), ...walk('../server/src')].filter((f) => !TALK_PROMPT_FILES.has(f));
  assert.ok(files.length > 150);
  for (const f of files) {
    const lines = noComments(read(f)).split('\n').map((line) => line.replace(/(^|\s)--\s.*$/, '')).filter((line) => /대화/.test(line.replace(/대화\s?상자/g, '')) && !/appLog\.|logLine\(|console\./.test(line) && !TALK_PROMPT_LINE.test(line));
    assert.deepEqual(lines.filter((line) => OLD_AGENT_WORDS.test(line)), [], `${f}: 옛 이름`);
    const unknown = SITE_TALK_COPY.has(f)
      ? lines.filter(line => /대화/.test(siteTalkRemainder(line)))
      : lines.filter(line => !TALK_ALLOWED.some(re => re.test(line)));
    assert.deepEqual(unknown, [], `${f}: 허용 목록에 없는 "대화"`);
  }
  // 허용 목록이 실제로 쓰이는지(지운 줄이 목록에 남지 않게)
  const all = files.map((f) => noComments(read(f))).join('\n');
  for (const re of TALK_ALLOWED) assert.ok(re.test(all), String(re));
  assert.doesNotMatch(siteTalkRemainder('채널에서 대화하고, 대화 봇을 선택합니다.'), /대화/);
  assert.match(siteTalkRemainder('채널에서 대화하고, 같은 대화에서 답을 확인합니다.'), /대화/);
});

// 방은 "채널"·"다이렉트 메시지"(docs/glossary.md): 이 채널의 …·채널 기억.
// 방을 가리키는 옛 꼴이 화면 글에 다시 들어오면 실패해요. 방법·방식·상대방처럼 다른 낱말은 앞뒤가 한글이라 걸리지 않아요.
const ROOM_WORD = /(?<![가-힣])(?:(?:이|그|다른|나간) 방(?=[의에을이은과으도만]|[^가-힣]|$)|방 (?:기억|사람|정보|설정|이름|서버|번호)|방을 열|방에 들어)/;
// AI 에게 보내는 지침 줄(봇 호출 머리말·질문 조사·맡기기)은 화면 글이 아니에요.
const ROOM_PROMPT_LINE = /^$/; // 에이전트 글의 "방"은 모두 "채널"로 바꿨어요(exportChat.mjs 가 옛 글을 걷는 정규식만 남음)
test('화면 글: 채팅이 이루어지는 곳을 "방"으로 부르지 않음(Mac·core·폰·서버, AI 지침과 로그는 빼고 봄)', () => {
  const files = [...walk('src'), ...walk('electron'), ...walk('core'), ...walk('../mobile/src'), ...walk('../server/src')].filter((f) => !TALK_PROMPT_FILES.has(f));
  for (const f of files) {
    const bad = noComments(read(f)).split('\n').map((line) => line.replace(/(^|\s)--\s.*$/, '')).filter((line) => ROOM_WORD.test(line) && !/appLog\.|logLine\(|console\./.test(line) && !ROOM_PROMPT_LINE.test(line));
    assert.deepEqual(bad, [], f);
  }
  // 검사가 옛 꼴을 실제로 잡는지
  assert.ok(ROOM_WORD.test("const BOT_MEMORY = '방 기억';") && ROOM_WORD.test("'이 방에는 작업 공간이 없어요'"));
  assert.ok(!ROOM_WORD.test("'채널 기억' 방식 방향 상대방 다른 방법으로"));
});

// 같은 것을 여러 이름으로 부르지 않아요(docs/glossary.md): 비교·되풀이(Repeat)·복사해서 이어 하기·보조 에이전트(Sub-agent)·파일 수정은 묻지 않기.
const OLD_NAMES = {
  ko: /견주|견줄|갈라서|갈라 주세요|스테이징|예약 작업|(?<![가-힣])반복을 선택|서브 ?에이전트|하위 에이전트|(?<!파일 )수정 안 묻기/,
  en: /[Ss]cheduled runs\b|repeat schedule|Schedule (?:updated|deleted)|[Ss]ub ?agents?\b|[Dd]on.t ask for file edits|'Accept edits'/,
};
test('사전(ko·en): 비교·되풀이·복사해서 이어 하기·보조 에이전트·승인 방식의 이름이 하나', () => {
  for (const [lang, re] of Object.entries(OLD_NAMES)) {
    const files = walk(`core/i18n/${lang}`);
    assert.ok(files.length > 10);
    for (const f of files) assert.deepEqual(noComments(readFileSync(at(f), 'utf8')).split('\n').filter((line) => re.test(line)), [], f);
  }
  assert.ok(OLD_NAMES.ko.test("'견줄 브랜치가 없어요.'") && OLD_NAMES.ko.test("'갈라서 이어 하기'") && !OLD_NAMES.ko.test("'파일 수정 안 묻기'"));
  assert.ok(OLD_NAMES.en.test("'Schedule deleted.'") && !OLD_NAMES.en.test("'Sub-agent'"));
});

test('릴리스 기록에서 제품의 현재 화면 용어를 사용한다', () => {
  assert.deepEqual(hits(read('src/whats-new.md')), []);
});

test('메인 프로세스·서버: 화면에 닿는 오류·확인 창·알림·메뉴 문구에 쓰지 않는 말이 없음(AI 프롬프트와 앱 기록에만 남는 글은 빼고 봄)', () => {
  // 던지는 오류(IPC 가 그 문구를 화면에 돌려줌), 그 문구를 담은 대문자 상수, 확인 창·알림·메뉴를 만드는 줄만 봅니다.
  const shownLine = (line) => !/appLog\./.test(line) && (/\bthrow\b|\bfriendly\(|\bconfirmBox\(|\bHttpError\(|\brefuse\(|\bbad\(|\bbadKeys\(|\blabel: '|\bmessage: ['`]|\breason: ['`]|\bnotify|^\s*const [A-Z_]+ = ['`]|^\s*[a-z_]+: ['`(]/.test(line));
  const files = ['account', 'aiError', 'aiFiles', 'aiOptions', 'aiSession', 'autoAnswer', 'bookmarks', 'connection', 'content', 'e2ee', 'folderFile', 'ipcGuard', 'keys', 'main', 'preview', 'resume', 'rewrite', 'roomLink', 'roomPurge', 'searchFill', 'searchIndex', 'chatStore', 'update', 'soloRunner', 'soloSessions', 'soloScope', 'mentionIndex', 'mentionText', 'aiCommands', 'memoryFiles', 'rewind'].map((n) => `electron/${n}.mjs`);
  for (const f of [...files, '../server/src/server.js']) assert.deepEqual(hits(read(f), shownLine), [], f);
  // 검사가 실제로 그 줄들을 잡는지: 예전 문구를 넣어 보면 걸립니다.
  assert.equal(hits("throw new Error('방 서버에 연결할 수 없어요.');\nappLog.warn('conn', '방 서버에 닿지 못했어요'); // 방 서버\n", shownLine).length, 1);
  assert.equal(hits("const x = { label: '찾기' };\nconst WAITING = '이 방의 글을 아직 볼 수 없어요.';\n", shownLine).length, 2);
});

// AI 에게 보내는 요청 글(입력칸에 채워 AI 에게 보냄)은 말씨 검사에서 빼요(docs/glossary.md: AI 프롬프트는 대상 아님).
const PROMPT_FILES = new Set(['src/lib/ticket.js', 'src/lib/reflectCheck.js']);

test('말씨: app/src 의 화면 글과 확인 창 글에 일상어 동사(쓸 수 있어요·골라 주세요·적어 주세요·갈래·띄우다·홈 대화)가 없음', () => {
  const files = [...walk('src'), 'electron/dialogText.mjs'].filter((f) => !PROMPT_FILES.has(f));
  // 새 작업 시작 화면의 입력칸 자리 글은 사용자가 시안에서 정한 문구라 이 한 곳만 그대로 둬요.
  const approved = (f, text) => (f === 'src/components/Home.jsx' ? text.replaceAll('에게 맡길 일을 적어 주세요', '에게 맡길 일을 입력해 주세요') : f === 'src/lib/svcText.js' ? text.replaceAll("|| '고른 채널'", "|| '선택한 채널'") : text);
  // 위 svcText.js 한 줄: Slack 규칙 미리 보기의 '고른 채널'은 core/hookPresets/slack.mjs 의 원문과 같아야 해서 그대로 둬요(core 는 이 시험의 대상이 아니에요).
  for (const f of files) assert.deepEqual(hits(approved(f, read(f)), undefined, SPEECH), [], f);
});

test('말씨: 폰(mobile/src)의 화면 글에도 일상어 동사가 없음', () => {
  const files = walk('../mobile/src');
  assert.ok(files.length > 20);
  for (const f of files) assert.deepEqual(hits(read(f), undefined, SPEECH), [], f);
});

test('말씨: 메인 프로세스·서버의 화면에 닿는 오류·확인 창·알림 문구에도 일상어 동사가 없음', () => {
  const shownLine = (line) => !/appLog\./.test(line) && (/\bthrow\b|\bfriendly\(|\bconfirmBox\(|\bHttpError\(|\brefuse\(|\bbad\(|\blabel: '|\bmessage: ['`]|\breason: ['`]|\berror: [`']|\bdesc: '|\bnotify|^\s*const [A-Z_]+ = ['`]|^\s*[a-z_]+: ['`(]/.test(line));
  const names = ['aiCommands', 'aiFiles', 'aiMentionText', 'aiOptions', 'attachments', 'e2ee', 'fileKinds', 'flowRunner', 'folderFile', 'ipcGuard', 'main', 'orchestrator', 'remoteAi', 'resume', 'rewind', 'soloRoutine', 'soloRunner', 'soloScope', 'stageRoles', 'taskDest', 'update', 'workspace', 'workspaceMemory', 'workspaceSync', 'ai/claude', 'ai/codex', 'ai/elicit', 'ai/statusLine'];
  const files = [...names.map((n) => `electron/${n}.mjs`), 'core/content.mjs', 'core/ladder.mjs', 'core/poll.mjs', '../server/src/server.js'];
  for (const f of files) assert.deepEqual(hits(read(f), shownLine, SPEECH), [], f);
  // 검사가 예전 문구를 실제로 잡는지 봐요.
  const old = "throw friendly('홈 대화로 일하는 중이에요.');\nconst x = { label: '안 씀' };\nthrow new Error('폴더를 다시 골라 주세요.');\nreturn { error: '주소를 적어 주세요.' };\nthrow new Error('갈래를 만들지 못했어요.');\n";
  assert.equal(hits(old, shownLine, SPEECH).length, 5);
  // 홈 폴더·파일 쓰기·글을 짓는 뜻은 걸리지 않아요.
  assert.deepEqual(hits("throw new Error('홈 폴더 전체는 선택할 수 없어요.');\nconst x = { desc: '이 Mac 전체를 묻지 않고 읽고 써요.' };\n", shownLine, SPEECH), []);
});

// 봇·작업 공간 개편 1단계: 대화방 화면 글에 낱말 "AI"(단독)·"내 AI"·"님의 AI"를 쓰지 않아요.
// 플랫폼·제품 이름(Claude AI 등 영문 낱말 속), 코드 식별자는 한글과 붙지 않아 걸리지 않아요. 예외는 아래 표에 까닭과 함께 둬요.
const AI_WORD = /내 AI|님의 AI|(?<![A-Za-z0-9_$-])AI(?![A-Za-z0-9_-])/;
const AI_EXCEPTIONS = new Map([
  // 옛 서버가 보내던 거절 문구를 알아보는 상수(서버가 바뀌기 전 응답을 새 문구로 바꿔 보이려고 견줌, 화면에 그대로 내지 않음)
  ['src/lib/outbox.js', /const OLD_NOT_READY = /],
  // 찾기 창 맨 위 "AI에게 묻기" 줄(사용자가 정한 이름, askAvailable() 이 참일 때만 보임)
  ['src/dialogs/SearchPalette.jsx', /AI에게 (묻기|이렇게|물어)/],
  ['src/dialogs/AskPanel.jsx', /AI에게 묻기/],
  ['src/dialogs/Settings.jsx', /AI에게 묻기/],
  ['src/App.jsx', /AI에게 물은 답/],
  ['src/lib/askHandoff.js', /AI에게 묻기/],
  ['../mobile/src/ui/Search.jsx', /AI에게 (묻기|물어)/],
  // 폰 묻기 화면(Mac 의 AskPanel 과 같은 이름)과 그 글 계산(공유 글·작업 첫 글·안내)
  ['../mobile/src/ui/Ask.jsx', /AI에게 묻기/],
  ['../mobile/src/ui/ask.js', /AI에게 (묻기|물)/],
  // 서비스 봇의 "일할 AI" 등: 2026-12-22 확정 시안(17~19번, D-18)에서 소유자가 정한 말
  ['src/components/ServiceBotDialogs.jsx', /일할 AI/],
  ['src/components/ServiceBotSettings.jsx', /일할 AI/],
  ['src/components/ServiceBotStart.jsx', /일할 AI/],
  ['src/components/ServiceBotChat.jsx', /일할 AI/],
  ['src/components/ServiceBotChips.jsx', /일할 AI/],
  ['src/lib/serviceBots.js', /일할 AI/],
  ['src/components/ServiceBots.jsx', /일할 AI/],
  ['../mobile/src/ui/svcBots.js', /일할 AI/],
  ['src/components/ServiceBotTriggers.jsx', /AI 없이 온 내용을/],
  // 폰 설정 › 작업 공간(보기만)의 'AI에게 묻기' 규칙 줄: Mac 설정 › 작업 공간과 같은 이름(폰 점검 PR-07)
  ['../mobile/src/ui/Me.jsx', /AI에게 묻기/],
]);
const aiHits = (file, src) => noComments(src).split('\n').flatMap((line, i) => {
  if (!AI_WORD.test(line) || !/[가-힣]/.test(line)) return [];
  const allowed = AI_EXCEPTIONS.get(file);
  return allowed && allowed.test(line) ? [] : [`${file}:${i + 1}: ${line.trim().slice(0, 120)}`];
});

test('봇 1단계: Mac·폰 화면 글에 "AI" 낱말이 없음(예외는 까닭과 함께 표에)', () => {
  const mac = walk('src').map((f) => [f, read(f)]);
  const phone = readdirSync(at('../mobile/src'), { recursive: true }).filter((f) => /\.(jsx?|mjs)$/.test(f)).map((f) => [`../mobile/src/${f}`, read(`../mobile/src/${f}`)]);
  assert.ok(mac.length > 50 && phone.length > 20);
  assert.deepEqual([...mac, ...phone].flatMap(([f, src]) => aiHits(f, src)), []);
  // 예외 표가 실제로 쓰이는지(지운 줄이 표에 남지 않게)
  for (const [file, re] of AI_EXCEPTIONS) assert.ok(noComments(read(file)).split('\n').some((l) => re.test(l)), file);
});

test('봇 1단계: 폰 잠금 화면 미리보기(iOS·Android)와 서버 폰 알림 문구에도 "AI"·"님의 AI"가 없음', async () => {
  const native = ['../mobile/ios/App/PreviewShared/PreviewMessage.swift', '../mobile/android/app/src/main/java/com/ohabout/mobile/PreviewMessage.java'];
  for (const f of native) assert.deepEqual(aiHits(f, read(f)), [], f);
  const { PUSH_TEXT } = await import('../../server/src/server.js');
  for (const [kind, fn] of Object.entries(PUSH_TEXT)) {
    for (const d of [{ from: '가온' }, { from: '도우미', fromBot: true }]) {
      const text = fn({ ...d, name: '가온', outcome: 'approve', phase: 'soon', gameType: 'dice' });
      assert.doesNotMatch(text, AI_WORD, `${kind}: ${text}`);
      assert.doesNotMatch(text, /봇님/, `${kind}: ${text}`);
    }
  }
});

// 작업 공간의 AI가 하는 일(제안·판단·조사·읽기·기다리기·답하기)의 주어는 "작업 공간"이 아니라 "내 에이전트"·"○○님의 에이전트"·"에이전트"예요.
// "작업 공간"은 곳으로만 써요(열려 있어요·없어요·닫혔어요·작업 공간에서 일하는 중). 아래 키는 주어를 바꾼 글이에요(소유자 결정 2026-12-09).
const AGENT_SUBJECT_KEYS = ['settings.rules.flowDesc', 'settings.myStyle.intro', 'chat.msg.draftQueued', 'chat.turn.kind.ai',
  'ai.subject.workArea', 'ai.rooms.wait.approval', 'ai.rooms.wait.choice', 'ai.task.askedWhy', 'flow.judge.botNotReady', 'flow.judge.reviewing', 'flow.judge.passByBot',
  'flow.assignee.idle', 'flow.line.stuck', 'flow.line.botWaitReview', 'flow.line.limitedOther', 'flow.line.restDefault', 'flow.turn.workAreaWaits',
  'flow.arrival.plan', 'flow.arrival.ask', 'flow.arrival.blocked', 'flow.roles.botDecides', 'flow.roles.hint', 'flow.direction.fixAi',
  'flow.brief.certaintyHelp.guess', 'flow.brief.readLine', 'flow.brief.readLinePartial', 'flow.briefUi.sourcesLabel',
  'flow.panel.judgedStage',
  'flow.core.autoLabel', 'flow.consult.deciderHint', 'mobile.aiState.closedAbort', 'desktop.dialog.confirm.switchAsk',
  'desktop.notify.approvalWaitArea', 'desktop.notify.askWaitArea', 'desktop.notify.formWaitArea', 'desktop.notify.aiDoneArea', 'desktop.notify.aiDoneAreaBody',
  'desktop.notify.flowBrief', 'desktop.notify.flowPlan', 'desktop.notify.flowBlocked', 'desktop.notify.flowAsk', 'desktop.notify.flowDone',
  'notes.local.flowRun.autoJoined', 'notes.local.flowRun.unverified', 'notes.local.flowRun.busyHere', 'notes.local.flow.notReadyPlan',
  'main.app.timeWorkAreaWorking', 'main.app.workAreaBusySo', 'main.logoutAsk.logOutWorkArea'];
// 봇과 함께 쓰는 글(봇은 그대로 두고 일하는 쪽만 에이전트로): 받은 질문은 에이전트가 조사하고 봇이 답을 올려요(composer.hint.bot 과 같은 말).
const AGENT_AND_BOT_KEYS = ['onboarding.welcome.channelD', 'composer.hint.bot', 'desktop.dialog.busy.messageBot'];

test('작업 공간의 AI가 하는 일의 주어는 에이전트예요: "작업 공간이 제안·판단·조사"로 돌아가지 않고, 받은 질문은 에이전트가 조사하고 봇이 올려요', async () => {
  const { default: ko } = await import('../core/i18n/ko/index.mjs');
  const { default: en } = await import('../core/i18n/en/index.mjs');
  const pick = (d, k) => k.split('.').reduce((o, x) => o?.[x], d);
  const h = { josa: () => '가', plural: (n, f) => f.other.replace('#', String(n)), number: String, list: (xs) => xs.join(', '), date: String };
  const show = (v) => (typeof v === 'function' ? v({ who: '가온', name: '가온', me: true, room: '배포', title: '배포', where: '‘배포’ 채널에서', roles: '디자인', n: 2, ask: '', code: 'noFolder', named: '가온', decider: '나래', read: 1, total: 2, partial: 1, list: 'a' }, h) : String(v));
  for (const k of [...AGENT_SUBJECT_KEYS, ...AGENT_AND_BOT_KEYS]) {
    const [k1, e1] = [pick(ko, k), pick(en, k)];
    assert.ok(k1 !== undefined && e1 !== undefined, `${k}: 두 언어에 있음`);
    assert.match(show(k1), /에이전트/, `${k} (ko): ${show(k1)}`);
    assert.doesNotMatch(show(k1), /작업 공간[이은가]/, `${k} (ko): ${show(k1)}`);
    assert.doesNotMatch(show(e1), /work areas?('s)? (suggest|decide|research|read|guess|repl|has|need|is|are|got|stopped|was|named|uses|refers|prepares|joins|can't work)/i, `${k} (en): ${show(e1)}`);
  }
  // 받은 질문: 받은 사람의 에이전트가 조사하고 봇이 답을 올려요(봇이 조사하지 않음)
  assert.equal(pick(ko, 'onboarding.welcome.channelD'), '질문하면 받은 사람의 에이전트가 먼저 조사하고, 봇이 답을 올려요.');
  assert.match(pick(en, 'onboarding.welcome.channelD'), /recipient's agent researches it first, then their bot posts an answer/);
});

// 작업 공간에서 일하는 AI는 "내 에이전트"·"○○님의 에이전트", "봇"은 채널 쪽 일만(docs/glossary.md "봇과 작업 공간", 2026-12-09 소유자 결정).
// 작업 공간의 일(받은 질문 조사·흐름 제안·검토 대기)을 알리는 대표 글이 "봇"으로 돌아가지 않게 봐요. 한국어·영어 같이.
test('작업 공간의 일을 하는 쪽은 "내 에이전트"(my agent): 진행 줄·질문 상태·조사 안내·흐름 표지에 "봇"이 없음', async () => {
  const { default: ko } = await import('../core/i18n/ko/index.mjs');
  const { default: en } = await import('../core/i18n/en/index.mjs');
  const pick = (d, k) => k.split('.').reduce((o, x) => o?.[x], d);
  const show = (v) => (typeof v === 'function' ? v({ who: '가온', name: '가온', asker: '나래', agent: '내 에이전트', text: '생각하고 있어요', n: 3 }, { josa: () => '가', plural: (n, f) => f.other, number: String }) : String(v));
  const KEYS = ['chat.room.myAgent', 'chat.room.agentOf', 'chat.room.reviewMine', 'chat.room.reviewOther', 'chat.room.draftReady', 'chat.turn.aiReview',
    'chat.msg.reAsked', 'composer.askPersonTip', 'misc.ask.aiOff', 'misc.ask.appOff', 'misc.ask.manual', 'misc.ask.modeNotReady', 'misc.ask.modeAuto',
    'settings.rules.auto', 'settings.rules.limitTotal', 'ai.rooms.wait.review', 'flow.panel.src.reported', 'flow.panel.waitQ.closed',
    'flow.consult.aiOpinion', 'notes.question.limit', 'notes.question.changed',
    ...['earlyMe', 'busyMe', 'busy', 'reviewMe', 'review', 'onlineMe', 'online', 'manualMe', 'before', 'offlineMe', 'questionChangedMe', 'failedMe', 'failed', 'limitedMe', 'limited', 'closedMe', 'closed'].map((k) => `chat.msg.qs.${k}`),
    ...AGENT_SUBJECT_KEYS];
  for (const k of KEYS) {
    const [k1, e1] = [pick(ko, k), pick(en, k)];
    assert.ok(k1 !== undefined && e1 !== undefined, `${k}: 두 언어에 있음`);
    assert.doesNotMatch(show(k1), /봇/, `${k} (ko)`);
    assert.doesNotMatch(show(e1), /\bbot\b/i, `${k} (en)`);
  }
  const { koT } = await import('../core/i18n/index.mjs');
  assert.equal(koT('chat.room.agentWork', { agent: koT('chat.room.myAgent'), text: koT('agents.progress.thinking') }), '내 에이전트가 생각하고 있어요');
  assert.equal(koT('chat.room.agentWork', { agent: koT('chat.room.agentOf', { name: '가온' }), text: koT('chat.room.researching') }), '가온님의 에이전트가 조사하고 있어요');
  assert.equal(pick(ko, 'chat.room.myAgent'), '내 에이전트');
  assert.equal(pick(en, 'chat.room.myAgent'), 'My agent');
});

// 동작 이름(docs/glossary.md "동작 이름과 아이콘", U-009·U-012): 사전 값(한국어·영어)에 쓰지 않는 말이 없어요.
// 사전 값은 화면 글 그대로라 키마다 봐요. 검색 낱말(.kw.·settings.keys.)은 옛 말로도 찾게 두는 자리라, 설치 스크립트(server.install.)는 글자까지 고정한 스크립트(server/test/installLocale)라 빼요.
// 승인 방식·항상 승인(권한 방식·계속 허용 등)은 승인 화면 작업 묶음에서 바꾸므로 여기 넣지 않아요.
const DICT_KO_BANNED = [
  [/새로 고침|다시 불러오|다시 읽|새로 읽/, '새로고침·다시 시도'],
  [/지울까요|지웠|지워|지운(?! 줄)|지울 |지우지|지우면|지우려|(?<!(필터|검색|검색어|모두|’) )지우기/, '삭제(입력칸·검색어·필터를 비우는 단추만 지우기)'],
  [/(?<!첫 )채널 만들기|작업 맡기기|작업으로 맡기기|즐겨찾는 그룹|하위 워크스페이스 만들기|서비스 봇 만들기/, '새 채널·새 작업·새 작업으로 시작·새 그룹·새 워크스페이스·새 서비스 봇'],
  [/계정 전환|다른 계정 추가|계정 더하기|다른 계정 더하기|다른 계정으로 로그인/, '계정 추가·계정 바꾸기'],
  [/서버 관리자/, '앱 관리자'],
  [/가입 승인 목록|가입 승인을 기다리는 사람/, '가입 신청'],
  [/에이전트 제공자|에이전트 플랫폼|에이전트 선택 안 함/, '플랫폼·플랫폼 안 정함'],
  [/채널 봇|입장 인사·매크로/, '채널 도우미'],
  [/개인 작업/, '에이전트 작업'],
  [/개선 요청/, '의견 보내기·받은 의견'],
  [/^내 기기$/, '로그인한 기기'],
  [/스레드에서 답하기|본문 복사|에게 답장/, '스레드에 답글·복사·인용 답장'],
  [/메일 확인|이메일 확인/, '이메일 인증'],
  [/(?<!인증)번호 다시 받기|비밀번호 한 번 더|한 번 더 입력|두 칸이 (서로 )?달라요/, '인증번호 다시 받기·비밀번호 확인·비밀번호가 서로 달라요'],
  [/합니다|됩니다/, '해요체'],
];
const DICT_EN_BANNED = [
  [/\bReload/, 'Refresh·Try again'],
  [/server admin/i, 'app admin'],
  [/channel bot|welcome message and macro/i, 'Channel helper'],
  [/AI provider|agent provider|agent platform/i, 'platform'],
  [/favorites? group/i, 'group'],
  [/add another account|sign in with another account/i, 'Add account·Switch account'],
  [/improvement request/i, 'feedback'],
  [/read again/i, 'Refresh·Try again'],
];
// 까닭이 있는 자리: 키 → 까닭
const DICT_ALLOWED = new Map([
  ['ko:main.aiCommands.desc.goal', '작업 목표를 비우는 명령(입력을 비우는 뜻)'],
  ['en:desktop.menu.reload', '개발 메뉴의 창 다시 불러오기(Electron role)'],
]);
const CLEAR_ONLY = /^(지우기|모두 지우기|‘\{q\}’ 지우기)$/; // 입력칸·검색 기록·검토 목록을 비우는 단추
const dictHits = (lang, dict, rules) => {
  const out = [];
  const visit = (o, path) => { for (const [k, v] of Object.entries(o)) {
    const key = path ? `${path}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) { visit(v, key); continue; }
    if (/\.kw\.|^settings\.keys\.|^server\.install\./.test(key) || DICT_ALLOWED.has(`${lang}:${key}`)) continue;
    const text = typeof v === 'function' ? String(v) : Array.isArray(v) ? v.join('\n') : String(v);
    if (lang === 'ko' && CLEAR_ONLY.test(text)) continue;
    for (const [re, use] of rules) if (re.test(text)) out.push(`${lang}:${key} ${re} → ${use} | ${text.slice(0, 100)}`);
  } };
  visit(dict, '');
  return out;
};
test('동작 이름: 한국어·영어 사전 값에 쓰지 않는 말(새로 고침·지우기·채널 만들기·계정 전환·서버 관리자·채널 봇 등)이 없음', async () => {
  const { default: ko } = await import('../core/i18n/ko/index.mjs');
  const { default: en } = await import('../core/i18n/en/index.mjs');
  assert.deepEqual([...dictHits('ko', ko, DICT_KO_BANNED), ...dictHits('en', en, DICT_EN_BANNED)], []);
  // 예외 키가 실제로 있어요(키가 없어지면 표에서도 빼요)
  const pick = (d, k) => k.split('.').reduce((o, x) => o?.[x], d);
  for (const k of DICT_ALLOWED.keys()) { const [lang, key] = k.split(':'); assert.ok(pick(lang === 'ko' ? ko : en, key) !== undefined, k); }
  // 대표 값
  assert.equal(pick(ko, 'misc.pull.failShort'), '새로고침하지 못했어요.');
  assert.equal(pick(en, 'misc.pull.failShort'), "Couldn't refresh.");
  assert.equal(pick(ko, 'misc.notice.refresh'), '새로고침');
  assert.equal(pick(ko, 'misc.pull.busy'), '새로고침하는 중');
  assert.equal(pick(ko, 'chat.desk.reload'), '새로고침');
  assert.equal(pick(ko, 'nav.rail.addAccount'), '계정 추가');
  assert.equal(pick(ko, 'settings.users.pending'), '가입 신청');
  assert.equal(pick(ko, 'room.bot.title'), pick(ko, 'room.set.bot'));
  assert.equal(pick(ko, 'system.roomBot.name'), '채널 도우미');
  // 검사가 실제로 잡는지
  const probe = (re, s) => re.test(s);
  assert.ok(probe(DICT_KO_BANNED[1][0], '그룹 지우기') && probe(DICT_KO_BANNED[1][0], '메모를 지웠어요.') && !probe(DICT_KO_BANNED[1][0], '검색어 지우기') && !probe(DICT_KO_BANNED[1][0], '{path}(지운 줄)'));
  assert.ok(probe(DICT_KO_BANNED[2][0], '새 채널 만들기') && !probe(DICT_KO_BANNED[2][0], '첫 채널 만들기'));
  assert.ok(probe(DICT_KO_BANNED[13][0], '번호 다시 받기 {n}초') && !probe(DICT_KO_BANNED[13][0], '인증번호 다시 받기 ({n}초)'));
  assert.ok(CLEAR_ONLY.test('지우기') && !CLEAR_ONLY.test('그룹 지우기'));
});

// 봇을 부르는 일은 "부르기"(docs/glossary.md "다른 사람이 내 봇 부르기": 부르기·불린 기록·부를 수 있음). 화면 글에 '호출'을 쓰지 않아요(MF-11).
// 빼는 것(까닭과 함께): '도구 호출'(에이전트가 도구를 쓰는 일, 봇 부르기가 아님), 설정 검색어 settings.keys.bot(옛말로도 찾게 일부러 넣은 낱말)
const CALL_WORD = /호출/;
const CALL_ALLOWED = /도구 호출|bot: '봇 이름 별칭 호출 /;
test('화면 글: 한국어 사전에 "호출"이 없음(도구 호출·설정 검색어 빼고)', () => {
  const files = walk('core/i18n/ko');
  assert.ok(files.length > 20);
  const found = files.flatMap((f) => noComments(readFileSync(at(f), 'utf8')).split('\n').filter((l) => CALL_WORD.test(l) && !CALL_ALLOWED.test(l)).map((l) => `${f}: ${l.trim()}`));
  assert.deepEqual(found, []);
  // 검사가 실제로 잡는지, 예외가 실제로 쓰이는지
  assert.ok(CALL_WORD.test("botCallStopped: '봇 호출을 멈췄어요.'") && !CALL_ALLOWED.test("botCallStopped: '봇 호출을 멈췄어요.'"));
  assert.ok(files.some((f) => /도구 호출/.test(readFileSync(at(f), 'utf8'))));
  assert.match(readFileSync(at('core/i18n/ko/settings.mjs'), 'utf8'), CALL_ALLOWED);
});
// 앱 안 사용 안내(core/appGuideText.mjs)의 한국어 표도 같은 말: AI에게 묻기가 이 글을 근거로 사람에게 답해요.
// 빼는 것: 항목 머리 줄 g('id', '제목', '검색어 …')의 검색어(옛말 '호출'로 물어도 찾게 일부러 넣은 낱말)
test('사용 안내: 한국어 본문·예시에 "호출"이 없음(검색어 줄 빼고)', () => {
  const src = readFileSync(at('core/appGuideText.mjs'), 'utf8');
  const ko = src.slice(src.indexOf('  ko: ['), src.indexOf('  en: ['));
  assert.ok(ko.length > 1000);
  const found = ko.split('\n').filter((l) => CALL_WORD.test(l) && !/^\s*g\('/.test(l)).map((l) => l.trim().slice(0, 80));
  assert.deepEqual(found, []);
  assert.ok(ko.split('\n').some((l) => /^\s*g\('/.test(l) && CALL_WORD.test(l)), '검색어 줄의 예외가 실제로 쓰임');
});

// '님' 띄어쓰기(MF-10-1, docs/glossary.md "문장 모양"): 문장 속 호칭은 띄우고("○○ 님이"), 소유 "님의"는 붙여요("○○님의 봇").
// 사전의 이름 자리({name}·${p.x}) 바로 뒤를 봐요. 서버·코드가 데이터로 만들고 알아보는 "○○님의 봇"(core/botName.mjs·서버)과 AI 프롬프트는 사전 밖이라 이 검사와 상관없어요.
const NIM_GLUED = /\}님(?!의)/; // {name}님이 → {name} 님이
const NIM_SPACED_OF = /(\}|') 님의/; // {name} 님의 → {name}님의 (' 님의' 처럼 글로 붙이는 것도)
// 예외(까닭과 함께): owner_busy 는 `${p.who}님` 뒤에 중첩 템플릿이 닫히고 '의'가 와서 소유인데도 바로 뒤가 '의'가 아님
const NIM_ALLOWED = /owner_busy: /;
test('화면 글: 한국어 사전의 "님" 띄어쓰기(문장 속은 띄우고 "님의"는 붙임)', async () => {
  const files = walk('core/i18n/ko');
  assert.ok(files.length > 20);
  const found = files.flatMap((f) => noComments(readFileSync(at(f), 'utf8')).split('\n').filter((l) => (NIM_GLUED.test(l) || NIM_SPACED_OF.test(l)) && !NIM_ALLOWED.test(l)).map((l) => `${f}: ${l.trim()}`));
  assert.deepEqual(found, []);
  // 검사가 실제로 잡는지, 예외가 실제로 쓰이는지
  assert.ok(NIM_GLUED.test("'{name}님이 나갔어요.'") && !NIM_GLUED.test("'{name}님의 봇'") && !NIM_GLUED.test("'{name} 님이'"));
  assert.ok(NIM_SPACED_OF.test("'{name} 님의 프로필'") && NIM_SPACED_OF.test("p.ai ? '의' : ' 님의'") && !NIM_SPACED_OF.test("'{name}님의 프로필'"));
  assert.match(readFileSync(at('core/i18n/ko/bots.mjs'), 'utf8'), NIM_ALLOWED);
  // 고친 문장이 그렇게 나오는지(Mac·폰·서버가 같은 사전을 씀)
  const { createI18n } = await import('../core/i18n/index.mjs');
  const t = createI18n('ko').t;
  assert.equal(t('push.mention', { from: '이동료' }), '이동료 님이 나를 멘션했어요');
  assert.equal(t('games.wordUi.turnOf', { name: '지영' }), '지영 님 차례');
  assert.equal(t('room.info.profileOf', { name: '이동료' }), '이동료님의 프로필');
  assert.equal(t('chat.msg.lockedLine', { name: '이동료', reason: 'x' }), '이동료님의 메시지 · x');
  assert.equal(t('bots.mentionError.ownerOnly', { name: '도우미', owner: '이동료' }), '‘도우미’는 이동료 님만 부를 수 있어요.');
  assert.equal(t('errors.svc_bot_not_allowed', { name: '도우미' }), '‘도우미’는 주인만 부를 수 있어요.');
});

// 따옴표(MF-10-2, docs/glossary.md "문장 모양"): 할 일 제목만 「」, 채널·단계·봇·질문 같은 그 밖의 이름은 ‘’.
// 사전에서 「」 안에는 할 일 제목 자리만 와요. 옛 글을 알아보는 코드(src/lib/flow.js 등)는 두 모양을 모두 읽어요(사전 밖).
const TITLE_QUOTE = /「(?:\{title\}|\$\{p\.title\}|\$\{x\})」/g;
test('화면 글: 한국어 사전의 「」는 할 일 제목에만', async () => {
  const files = walk('core/i18n/ko');
  const found = files.flatMap((f) => noComments(readFileSync(at(f), 'utf8')).split('\n').filter((l) => /[「」]/.test(l.replace(TITLE_QUOTE, ''))).map((l) => `${f}: ${l.trim()}`));
  assert.deepEqual(found, []);
  assert.ok(/[「」]/.test("`「${p.question}」을`".replace(TITLE_QUOTE, '')), '할 일 제목이 아닌 것은 잡아요');
  const { createI18n } = await import('../core/i18n/index.mjs');
  const t = createI18n('ko').t;
  // 할 일 제목: 「」
  assert.equal(t('flow.assignedLine', { from: '이동료', title: '로그인 화면' }), '이동료 님이 「로그인 화면」 분담을 요청했어요.');
  assert.equal(t('flow.notify.assignTitle', { from: '이동료', title: '로그인 화면' }), '이동료 님이 「로그인 화면」 분담을 요청했어요.');
  assert.equal(t('desktop.notify.assignTitled', { name: '이동료', title: '로그인 화면' }), '이동료 님이 「로그인 화면」 분담을 요청했어요.');
  assert.equal(t('flow.panel.task.recallConfirm', { title: '로그인 화면' }), '「로그인 화면」 분담 요청을 거둘까요?');
  assert.equal(t('flow.line.stuck', { title: '로그인 화면' }), '내 에이전트가 「로그인 화면」에서 멈췄어요');
  // 그 밖(채널·단계·질문·판정): ‘’
  assert.equal(t('flow.notify.turn', { title: '배포 준비', stage: '기획' }), '‘배포 준비’ 채널이 기획 단계가 됐어요. 내 차례예요.');
  // 따옴표 뒤 조사는 안의 낱말 끝 받침을 따라요(물음표 같은 끝 문장부호는 빼고 봄)
  assert.match(t('notes.local.flowRun.recipientUnknown', { question: '언제 열까요' }), /^‘언제 열까요’를 /);
  assert.match(t('notes.local.flowRun.recipientUnknown', { question: '배포 날짜를 정할까요?' }), /^‘배포 날짜를 정할까요\?’를 /);
  assert.match(t('notes.local.flowRun.recipientUnknown', { question: '출시 일정' }), /^‘출시 일정’을 /);
  assert.match(t('notes.local.flowRun.ownerUnknown', { title: '로그인', owner: '디자이너' }), /담당자 ‘디자이너’를 확인할/);
  assert.match(t('notes.local.flowRun.alreadyListed', { title: '로그인 화면' }), /^「로그인 화면」은 /);
  assert.match(t('notes.local.flow.docSwap', { title: '배포 준비하기' }), /^「배포 준비하기」는 /);
  assert.equal(t('agents.rule.commandStartsWith', { cmd: 'npm' }), '‘npm’으로 시작하는 명령 모두');
  assert.equal(t('agents.rule.commandStartsWith', { cmd: 'yarn' }), '‘yarn’으로 시작하는 명령 모두');
  assert.equal(t('agents.rule.commandStartsWith', { cmd: 'make' }), '‘make’로 시작하는 명령 모두');
  assert.match(t('agents.codex.hookWaiting', { name: 'lint' }), /^Codex 훅 ‘lint’는 /);
  assert.equal(t('games.secret.liar.why.guessed', { word: '사과' }), '제시어 ‘사과’를 맞혔어요');
  assert.match(t('nav.app.spaceGone', { from: '디자인', to: '전체' }), /‘전체’로 옮겼어요\.$/);
  assert.match(t('server.audit.room_delete', { actor: '가온', space: '팀', detail: '공지' }), /채널 ‘공지’를 삭제했어요\.$/);
});

// 플랫폼 이름(PH-012, docs/glossary.md "Claude Code"): Claude 플랫폼은 봇·채널·에이전트·설정, Mac·폰 모든 화면에서 'Claude Code'.
// 플랫폼 id('claude')·저장값·AI 프롬프트는 그대로예요. 모델 이름(Claude Opus …)과 데스크톱 앱 "Claude 앱"은 플랫폼이 아니라 그대로 둬요.
const CLAUDE_ALONE = /(?<![A-Za-z])Claude(?! Code| 앱| app)(?![A-Za-z])/;
// 예외(까닭과 함께): 자동 승인 방식 설명의 'Claude'는 위험을 판단하는 모델을 가리킴(플랫폼 이름이 아님)
const CLAUDE_ALLOWED = /desc: 'Claude가 위험하다고|desc: 'Asks only about what Claude judges risky/;
test('플랫폼 이름: Claude 플랫폼은 모든 화면에서 "Claude Code"', async () => {
  const { aiLabelOf, agentLabel, providerDisplayName } = await import('../src/lib/format.js');
  const { shortAiName, platformName } = await import('../electron/agentPlatforms.mjs');
  for (const name of [aiLabelOf, agentLabel, providerDisplayName, shortAiName, platformName]) assert.equal(name('claude'), 'Claude Code');
  assert.equal(aiLabelOf('codex'), 'Codex');
  assert.equal(shortAiName('codex'), 'Codex');
  assert.equal(shortAiName('constructor'), '');
  const files = [...walk('core/i18n/ko'), ...walk('core/i18n/en'), 'core/appGuideText.mjs'];
  const found = files.flatMap((f) => noComments(readFileSync(at(f), 'utf8')).split('\n').filter((l) => CLAUDE_ALONE.test(l) && !CLAUDE_ALLOWED.test(l)).map((l) => `${f}: ${l.trim()}`));
  assert.deepEqual(found, []);
  assert.ok(CLAUDE_ALONE.test("closed: 'Claude 작업이 닫혔어요.'") && !CLAUDE_ALONE.test("x: 'Claude Code 작업'") && !CLAUDE_ALONE.test('onlyClaudeTasksOpened: 1') && !CLAUDE_ALONE.test("'Claude 앱에서 열기'"));
  assert.match(readFileSync(at('core/i18n/ko/main.mjs'), 'utf8'), CLAUDE_ALLOWED);
});
