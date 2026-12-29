// 화면 문구 길이 상한(docs/glossary.md "문구 길이 기준"): 확인 창·알림 줄·오류·도움말이 다시 길어지지 않게 봅니다.
// 소스에서 주석을 걷어 낸 뒤 정해진 자리(확인 창 제목·메시지, 알림 줄·오류, 도움말)의 문자열·템플릿 글을 뽑아 길이를 잽니다.
// 템플릿의 ${…} 자리는 이름 세 글자(가나다)로 칩니다. 꼭 길어야 하는 글은 아래 ALLOW 에 까닭과 함께 둡니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { readKoSource } from './koSource.mjs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { splitConfirmTitle, updateAskText } from '../src/lib/confirmText.js';
import { leaveRoomAsk } from '../src/lib/historyText.js';
import { deleteRoomAsk } from '../src/lib/roomExit.js';
import { leaveDmAsk } from '../src/lib/dmList.js';
import { advanceAsk } from '../src/lib/flow.js';
import { manageAsk } from '../src/lib/soloList.js';
import { viewAskText, folderConfirmText, folderServersAsk, busyQuitText } from '../electron/dialogText.mjs';
import { questionContextNotice, loweredSecurity, folderRisk, cleanPrefs } from '../electron/ipcGuard.mjs';
import { homeAsk, deleteAsk } from '../electron/soloRunner.mjs';
import { createI18n } from '../core/i18n/index.mjs';

// 상한(글자 수). 확인 창은 질문 한 줄 + 짧은 보조 한 줄, 알림·오류는 한두 문장, 도움말은 한두 문장.
const LIMIT = { q: 40, sub: 30, notice: 50, help: 70 };
const SENTENCES = { notice: 2, help: 2 };

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const read = (p) => readFileSync(at(p), 'utf8');
const readKo = (p) => readKoSource(at(p), 'utf8'); // t('키') 를 한국어 값으로 풀어 글자 수를 잼
const walk = (dir) => readdirSync(at(dir), { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(join(dir, d.name)) : /\.(jsx?|mjs)$/.test(d.name) ? [join(dir, d.name)] : []));
const noComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, '')).replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');
const len = (s) => [...s.replace(/\s+/g, ' ').trim()].length;
const sentences = (s) => (s.replace(/\s+/g, ' ').trim().match(/[.?!](?=\s|$|[’”'")])/g) || []).length;

/** src[i] 에서 시작하는 문자열·템플릿 글을 읽어 { text, end } 로(${…} 는 '가나다'). 글이 아니면 null. */
function literalAt(src, i) {
  const q = src[i];
  if (q !== "'" && q !== '"' && q !== '`') return null;
  let out = '';
  for (let j = i + 1; j < src.length; j++) {
    const c = src[j];
    if (c === '\\') { const n = src[j + 1]; out += n === 'n' ? '\n' : n; j++; continue; }
    if (c === q) return { text: out, end: j + 1 };
    if (q === '`' && c === '$' && src[j + 1] === '{') {
      let depth = 1; j += 2;
      for (; j < src.length && depth; j++) {
        if (src[j] === '{') depth++;
        else if (src[j] === '}') depth--;
        else if (src[j] === '`' || src[j] === "'" || src[j] === '"') { const inner = literalAt(src, j); if (inner) j = inner.end - 1; }
      }
      j--; out += '가나다'; continue;
    }
    if (q !== '`' && c === '\n') return null;
    out += c;
  }
  return null;
}

/**
 * 소스에서 pattern 바로 뒤의 식(인자 하나·속성 값 하나)에 바로 놓인 글들. 삼항식(조건 ? '가' : '나')이면 두 글 모두.
 * 괄호 안 다른 함수의 인자로 들어간 글은 그 자리의 글이 아니라 빼고, 식은 깊이 0 의 , ; 나 닫는 괄호에서 끝납니다.
 */
function literalsAfter(src, pattern) {
  const out = [];
  const code = noComments(src);
  for (const m of code.matchAll(pattern)) {
    const line = code.slice(0, m.index).split('\n').length;
    let i = m.index + m[0].length;
    let depth = 0;
    for (let guard = 0; i < code.length && guard < 4000; guard++) {
      const c = code[i];
      const lit = literalAt(code, i);
      if (lit) {
        if (depth === 0 && /[가-힣]/.test(lit.text)) out.push({ text: lit.text, line });
        i = lit.end;
        // 글 뒤가 삼항식의 ? 나 : 가 아니면 그 식은 끝(JSX 의 다음 속성으로 넘어가지 않게)
        let k = i;
        while (/\s/.test(code[k] || '')) k++;
        if (depth === 0 && !/[?:]/.test(code[k] || '')) break;
        continue;
      }
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) { depth--; if (depth < 0) break; }
      else if (depth === 0 && (c === ',' || c === ';')) break;
      i++;
    }
  }
  return out;
}

// 꼭 길어야 하는 글: 까닭과 함께. 키는 글의 앞부분(이 글로 시작하면 예외).
const ALLOW = {
  // 구성원 확인 창의 질문은 용어표(docs/glossary.md "아직 볼 수 없어요")가 정한 문장 그대로입니다.
  '가나다 님이 비밀번호를 다시 정했어요.': '용어표가 정한 확인 창 문장',
  // 업데이트 못 함 안내: 무엇이 안 됐는지와 "관리자에게 알려 주세요"를 함께 둬야 해서(서명·형식 검사 실패는 사용자가 고칠 수 없음)
  '새 버전': '업데이트 서명·형식 오류는 관리자에게 알리는 할 일까지 한 줄',
  '다운로드한 앱': '업데이트 파일 검사 실패는 관리자에게 알리는 할 일까지 한 줄',
  '서버에 있는 버전': '업데이트 버전 비교 결과',
  // 아래 넷은 i18n 이전부터 있던 글이라 한국어를 그대로 둡니다(ko 는 바이트 동일). 소스에 글이 안 보여 예전 검사에는 잡히지 않았어요.
  '{platformName}가 이 Mac에 설치되어 있지 않아요.': '이전부터 있던 글: 설치 안 됨과 할 일을 한 줄로',
  '{where} 작업 공간에서 이어 가던 작업이 바뀌었어요.': '이전부터 있던 글: 바뀐 일과 다시 내보내는 방법',
  '{asker} 님이 보낸 질문이 1시간에': '이전부터 있던 글: 한도 알림은 바꾸는 곳까지 한 줄',
  '질문이 수정되어 이전 조건으로 조사한 답은': '이전부터 있던 글: 올리지 않은 까닭과 다시 조사하는 방법',
};
const allowed = (text) => Object.keys(ALLOW).some((k) => text.replace(/\s+/g, ' ').trim().startsWith(k));
// 확인 창 보조 글 한 줄의 예외(줄 전체가 같을 때만)
const SUB_ALLOW = new Map([
  ['워크스페이스 누구나 참여해 이전 메시지까지 볼 수 있어요.', '채널을 공개로 바꾸는 물음: 누구나 참여하는 것과 예전 글까지 보이는 것을 한 문장으로(새 글만 보이는 채널의 문장과 같은 말)'],
]);
const subAllowed = (line) => SUB_ALLOW.has(line.replace(/^\$/, '').trim());

// 도움말 길이 검사의 예외(글 전체가 같을 때만): 봇끼리 서로 부르기 도움말은 이어 부르기 한도(3번)와 [이어 하기] 규칙을 함께 알려야 해요. 예전에는 상수(BOT_CHAIN_HELP)라 이 검사에 잡히지 않았고, 사전 키(t)로 옮기며 잡혀요.
const HELP_ALLOW = new Map([
  ['켜면 봇이 다른 구성원의 봇을 불러 의견을 주고받을 수 있어요. 이어 부르기는 3번까지 바로 되고, 그 뒤에는 사람이 [이어 하기]를 눌러야 해요.', '봇끼리 서로 부르기 한도 규칙'],
]);
const helpAllowed = (text) => HELP_ALLOW.has(text.replace(/\s+/g, ' ').trim());

function confirmProblems(title, where) {
  const { q, sub } = splitConfirmTitle(title);
  const out = [];
  if (allowed(title)) return out;
  if (len(q) > LIMIT.q) out.push(`${where}: 질문 ${len(q)}자 > ${LIMIT.q} | ${q}`);
  // 화면은 보조 글을 문장마다 한 줄로 보여 줍니다(sentenceLines). 한 줄씩 잽니다.
  for (const line of sub.split(/\n|(?<=[.?!])\s+/).filter((l) => !/^(https?:|npm |•)/.test(l.trim()) && !/^[^가-힣]*$/.test(l))) {
    if (len(line) > LIMIT.sub && !subAllowed(line)) out.push(`${where}: 보조 ${len(line)}자 > ${LIMIT.sub} | ${line}`);
  }
  return out;
}

test('확인 창(앱 안 Confirm·ConfirmModal): 질문 40자, 보조 글 한 줄(문장)마다 30자 이하', () => {
  const problems = [];
  let count = 0;
  for (const f of walk('src')) {
    for (const { text, line } of literalsAfter(readKo(f), /<Confirm(?:Modal)?\b[^>]*?\btitle=\{?/g)) { count++; problems.push(...confirmProblems(text, `${f}:${line}`)); }
  }
  assert.ok(count >= 15, `확인 창 제목을 ${count}개만 찾았어요(뽑는 규칙을 확인해 주세요).`);
  // 글을 만드는 함수: 보통 이름으로 불러 봅니다.
  const made = [
    leaveRoomAsk('주문 취소 개선', true), deleteRoomAsk('주문 취소 개선'), deleteRoomAsk('주문 취소 개선', { last: true }), leaveDmAsk('가나다'),
    advanceAsk({ open: 3, fromLabel: '기획', toLabel: '디자인' }), advanceAsk({ open: 0, fromLabel: '기획(기술검토 포함)', toLabel: '디자인 결정' }),
    updateAskText({ version: '0.5.60', canInstall: true }), manageAsk('delete', [{ ai: 'claude' }, { ai: 'codex' }]), manageAsk('archive', [{ ai: 'claude' }], { name: '결제 오류 조사' }),
  ];
  for (const t of made) problems.push(...confirmProblems(t, 'src/lib'));
  assert.deepEqual(problems, []);
});

test('확인 창(메인 프로세스 confirmBox·홈 세션 확인): 질문 40자, 보조 글 한 줄(문장)마다 30자 이하', () => {
  const problems = [];
  let count = 0;
  for (const f of ['electron/main.mjs', 'electron/soloRunner.mjs']) {
    for (const { text, line } of literalsAfter(read(f), /(?:confirmBox|this\.confirm)\(\{\s*message:\s*/g)) { count++; problems.push(...confirmProblems(text, `${f}:${line}`)); }
  }
  // 삼항식으로 고르는 전체 접근 확인(Codex·Claude)
  for (const { text, line } of literalsAfter(read('electron/main.mjs'), /confirmBox\(\{ message: ai === 'codex'\s*/g)) { count++; problems.push(...confirmProblems(text, `electron/main.mjs:${line}`)); }
  // 사전으로 옮긴 확인 창 글(ko). 이름·폴더 같은 자리에는 보통 길이의 값을 넣어 잽니다.
  const koT = createI18n('ko').t;
  const ask = (key, p) => koT(`desktop.dialog.confirm.${key}`, p);
  const fromDict = [
    ask('switchAsk', { n: 1 }), ask('logoutPurge'), ask('extraFolders', { names: '• /Users/me/work' }),
    ask('reviewOff', { where: '이 채널', kind: 'channel' }), ask('saveFile', { name: 'report.pdf', kind: 'pdf' }),
    ask('adoptFolder', { where: '이 채널', kind: 'channel', folder: 'order-policy', reason: ask('adoptOut') }),
    ask('defaultFolder', { path: '/Users/me/work', reason: ask('adoptOut') }),
  ];
  for (const text of fromDict) { count++; problems.push(...confirmProblems(text, 'desktop.dialog.confirm')); }
  assert.ok(count >= 7, `메인 확인 창을 ${count}개만 찾았어요.`);
  const risky = [folderRisk('/Volumes/Data', '/Users/me', { fold: false }), folderRisk('/Users/me/Documents', '/Users/me', { fold: false })];
  const made = [
    questionContextNotice(), homeAsk(), deleteAsk([{ ai: 'claude' }, { ai: 'codex' }]),
    viewAskText({ name: '가나다', places: [{ id: '1', target: '주문 취소 개선', kind: 'room' }] }), viewAskText({ name: '가나다', places: Array(12).fill({ id: '1', target: '배포', kind: 'room' }) }), viewAskText({ name: '', places: [{ id: '1', target: '가나다', kind: 'dm' }] }),
    folderConfirmText('/Users/me/work/order-policy', { level: 'ok' }, false).message, folderConfirmText('/Users/me/work/order-policy', { level: 'ok' }, false, ['github']).message, folderServersAsk(['github']).message, folderServersAsk(['a', 'b', 'c', 'd']).message, ...risky.map((r) => folderConfirmText('/x/Data', r, false).message),
    busyQuitText([{ roomId: 1, title: '주문', running: '답 쓰는 중', edits: 0, queued: 0 }], 'quit').message,
    `보호를 낮추는 설정으로 바꿀까요? ${loweredSecurity({ reviewBeforeShare: true, investigateWithMySettings: false, limits: { perAskerPerHour: 10, totalPerHour: 30, concurrent: 2 } }, cleanPrefs({ investigateWithMySettings: true })).join(' ')}`,
  ];
  for (const t of made) problems.push(...confirmProblems(t, 'electron(만든 글)'));
  // 다이렉트 메시지 쪽 폴더 연결 확인 창은 질문이 44자(이름 ‘order-policy’ 기준, 40자 넘음), 보조 글은 30자예요(2026-12-02 잰 값).
  // 낱말을 줄이지 않고 사용자 결정을 기다려요. 더 길어지면 여기서 알려요.
  const dmFolder = splitConfirmTitle(folderConfirmText('/Users/me/work/order-policy', { level: 'ok' }, true).message);
  assert.deepEqual([len(dmFolder.q), len(dmFolder.sub)], [44, 30], '다이렉트 메시지 폴더 연결 확인 창 길이(사용자 결정 대기)');
  // 끄기·업데이트 확인에는 단추를 풀이하는 줄이 없고, 잃는 것만 한 줄씩 짧게
  for (const l of busyQuitText([{ roomId: 1, title: '주문', running: '', edits: 0, queued: 2, tasks: 1 }], 'update', { files: 1, dialogs: 1 }).detail.split('\n').filter((x) => x && !x.startsWith('•'))) {
    if (/^(끝나면|멈추고) /.test(l)) problems.push(`busyQuitText: 단추 풀이 | ${l}`);
    if (len(l) > LIMIT.notice) problems.push(`busyQuitText: ${len(l)}자 | ${l}`);
  }
  assert.deepEqual(problems, []);
});

function noticeProblems(text, where) {
  if (allowed(text)) return [];
  const out = [];
  if (len(text) > LIMIT.notice) out.push(`${where}: ${len(text)}자 > ${LIMIT.notice} | ${text}`);
  if (sentences(text) > SENTENCES.notice) out.push(`${where}: ${sentences(text)}문장 > ${SENTENCES.notice} | ${text}`);
  return out;
}

test('알림 줄·오류(화면 notify·onToast, 메인 friendly·throw new Error·알림, 서버 HttpError): 50자·두 문장 이하', () => {
  const problems = [];
  let count = 0;
  for (const f of walk('src')) {
    for (const { text, line } of literalsAfter(read(f), /\b(?:notify|onToast|setToast)\(/g)) { count++; problems.push(...noticeProblems(text, `${f}:${line}`)); }
  }
  const electron = walk('electron').filter((f) => !/prompts\.mjs$/.test(f));
  for (const f of electron) {
    for (const { text, line } of literalsAfter(readKo(f), /\b(?:friendly|refuse\([^,]*,|new Error|localError|new (?:[a-z0-9]+\.)?[A-Z][A-Za-z0-9]*Error|bad)\(|\bemit\('notice', [^,]+,\s*|'ai:notice', \{[^}]*?\btext:\s*/g)) { count++; problems.push(...noticeProblems(text, `${f}:${line}`)); }
  }
  // 서버: 사람에게 보이는 HttpError 의 글(셋째 인자). 서버 설정 오류(운영자용 콘솔)는 HttpError 가 아니라 빠집니다.
  for (const { text, line } of literalsAfter(read('../server/src/server.js'), /new HttpError\(\d+, '[a-z_]+',\s*/g)) { count++; problems.push(...noticeProblems(text, `server.js:${line}`)); }
  // 메인의 안내 글은 사전 열쇠(t)로 옮겨 가 있어서 readKo 로 한국어 값을 풀어 잽니다(원문을 읽으면 글이 안 보여 개수가 줄어요).
  assert.ok(count >= 600, `알림·오류 글을 ${count}개만 찾았어요.`);
  assert.deepEqual(problems, []);
});

test('도움말(? 말풍선의 HelpTip text·help, *_HELP 상수): 70자·두 문장 이하', async () => {
  const problems = [];
  let count = 0;
  const check = (text, where) => {
    count++;
    if (helpAllowed(text)) return;
    if (len(text) > LIMIT.help) problems.push(`${where}: ${len(text)}자 > ${LIMIT.help} | ${text}`);
    if (sentences(text) > SENTENCES.help) problems.push(`${where}: ${sentences(text)}문장 > ${SENTENCES.help} | ${text}`);
  };
  for (const f of walk('src')) {
    const src = readKo(f);
    for (const { text, line } of literalsAfter(src, /<HelpTip\b[^>]*?\btext=\{?/g)) check(text, `${f}:${line}`);
    for (const { text, line } of literalsAfter(src, /\bhelp=\{?/g)) check(text, `${f}:${line}`);
    for (const { text, line } of literalsAfter(src, /\b(?:export )?const [A-Z_]*HELP\b[^=]*=\s*/g)) check(text, `${f}:${line}`);
    // 도움말 묶음 객체(const HELP = { ai: '…', … }, MODE_HELP 등)의 값
    for (const block of noComments(src).matchAll(/const [A-Z_]*HELP = \{([\s\S]*?)\n\};/g)) {
      for (const v of block[1].matchAll(/^\s*[a-zA-Z]+:\s*/gm)) { const lit = literalAt(block[1], v.index + v[0].length); if (lit) check(lit.text, `${f} HELP.${v[0].trim()}`); }
    }
  }
  // 사전으로 옮긴 도움말(채널 정보의 내 역할 줄 → room.info.myRoleHelp)은 한국어 값으로 같은 규칙을 지킵니다.
  const koRoom = (await import('../core/i18n/ko/room.mjs')).default;
  check(koRoom.info.myRoleHelp, 'room.info.myRoleHelp');
  // 도움말은 이름만으로 드러나지 않는 칸에만 남겨 개수가 적습니다(뽑는 규칙이 동작하는지만 확인).
  assert.ok(count >= 5, `도움말을 ${count}개만 찾았어요.`);
  assert.deepEqual(problems, []);
});

test('뽑는 규칙이 실제로 긴 글을 잡음: 예전 문구를 넣어 보면 걸림', () => {
  const old = "<Confirm title={'이 판정 카드를 내 화면에서 숨길까요?\\n판정 기록은 지워지지 않고, 다른 사람의 화면에도 그대로 보여요. 채널 정보의 ‘판정 기록’에서 다시 보이게 할 수 있어요.'} />";
  const [lit] = literalsAfter(old, /<Confirm(?:Modal)?\b[^>]*?\btitle=\{?/g);
  assert.ok(confirmProblems(lit.text, 'x').length >= 1);
  const toast = literalsAfter("notify(p.muted ? '이 채널의 알림을 껐어요.\\n나를 멘션한 메시지와 질문·판정, 내 메시지의 답글은 계속 알려요.' : '다시 켰어요.');", /\bnotify\(/g);
  assert.equal(toast.length, 2);
  assert.equal(noticeProblems(toast[0].text, 'x').length, 1);
  assert.equal(literalsAfter('x(`a ${b ? `c` : \'d\'} 가`)', /x\(/g)[0].text, 'a 가나다 가');
});
