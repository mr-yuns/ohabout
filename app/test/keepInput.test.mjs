// 쓰던 내용이 사라지거나 엉뚱한 곳으로 가지 않게, 알림이 겹쳐 사라지지 않게 지킵니다(확인용 앱에서 재현한 결함).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { restoreUnsent } from '../src/lib/unsent.js';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');
const app = read('src/App.jsx');

test('질문을 보내는 사이 다른 대화로 옮기면 그 사이 친 글을 초안으로 남기고, 실패하면 보내려던 글과 함께 남김', () => {
  const c = read('src/components/Composer.jsx');
  assert.match(c, /const leftHere = !input\.current && draftKeyRef\.current === draftKey;\n      saveDraft\(draftKey, leftHere \? String\(textRef\.current \|\| ''\) : draftAfterSend\(/);
  assert.match(c, /if \(input\.current\) setText\(\(cur\) => restoreUnsent\(text, cur\)\);\n[^\n]*\n        else saveDraft\(draftKey, restoreUnsent\(text, textRef\.current\)\);/);
  assert.equal(restoreUnsent('보내려던 질문?', '그 사이 친 글'), '보내려던 질문?\n그 사이 친 글');
});

test('알림을 눌러도 쓰던 내용이 있을 수 있는 창은 닫지 않고, 창을 닫은 뒤 그 대화로 옮김', () => {
  assert.match(app, /const HOLDS_INPUT = new Set\(\['artifact', 'feedback', 'invite', 'new', 'newSpace', 'redraft', 'settings', 'soloShare', 'spaceSettings'\]\);/);
  assert.match(app, /if \(o && HOLDS_INPUT\.has\(o\.type\)\) \{ afterOverlay\.current = go; notify\('열려 있는 창을 닫으면 그쪽으로 이동해요\.', null, 'note'\); return; \}/);
  assert.match(app, /window\.room\.onOpenRoom\(\(\{ roomId, messageId, threadId, ai, requestId, flow, stages \}\) => viaNotice\(\(\) => \{/);
  assert.match(app, /\{toastArea\(\(t\) => \{\n[^\n]*\n[^\n]*\n\s+if \(!t\.roomId\) return;\n\s+viaNotice\(\(\) => \{/);
});

test('대화를 만든 뒤 목록 읽기가 실패해도 만들기 실패로 돌려주지 않음(같은 대화가 또 생기지 않게)', () => {
  assert.match(app, /onCreated=\{async \(s, \{ guideFailed, notInvited, linkFailed, linkDraft \} = \{\}\) => \{\n[^\n]*\n          await loadRooms\(\)\.catch\(\(\) => \{\}\);/);
});

test('설정 › 계정: 저장하지 않은 프로필은 Esc·바깥 클릭·탭 이동으로 사라지지 않고, 프로필 오류는 저장 단추 옆에', () => {
  const s = read('src/dialogs/Settings.jsx');
  assert.match(s, /const dirty = accountDirty \|\| botDirty;/); // 계정 탭과 봇 탭(별칭·기억·내 방식, PA7-09)
  // 설정은 앱 화면 전체가 넘어가는 페이지라 바깥이 없고, 저장하지 않은 내용이 있으면 Esc 로 닫히지 않습니다.
  assert.match(s, /<FullPage className="settings" label="설정" onClose=\{onClose\} lockEscape=\{dirty\}>/);
  assert.match(s, /<div className="set-pane" hidden=\{tab !== 'account'\}><Account [^>]*onDirty=\{setAccountDirty\}[^>]*\/><\/div>/);
  assert.match(s, /useEffect\(\(\) => \{ onDirty\?\.\(dirty \|\| !!cur \|\| !!next\); \}, \[dirty, cur, next\]\);/);
  assert.match(s, /\{profileError \? <span className="set-err" role="alert">\{sentenceLines\(profileError\)\}<\/span> : null\}\n[^\n]*\n[^\n]*\n\s*<BusyButton className="btn primary" disabled=\{noName\} why=(?:\{'|")이름을 입력해 주세요\.(?:'\}|") onClick=\{saveProfile\}>/);
  assert.match(s, /\{dirty \|\| profileError \? <div className="set-foot-bar">/, 'DM-02: 저장 줄은 바꾼 것이 있을 때만');
  assert.match(read('src/styles.css'), /\.set-pane \{ display: contents; \}[^\n]*\n\.set-pane\[hidden\] \{ display: none; \}/);
});

test('쓴 내용이 있으면 닫히지 않는 창: 워크스페이스 설정·내 할 일로 추가·개선 요청(파일만 붙여도), 확인 창은 처리 중에', () => {
  assert.match(read('src/dialogs/SpaceDialogs.jsx'), /const unsaved = adds\.length > 0 \|\| \(!saving && \(conflicts\.length > 0 \|\| \(\(dirty \|\| stagesDirty\) && !canSave\)\)\);[\s\S]*?<Modal lockOutside dirty=\{unsaved\}/);
  assert.match(read('src/components/WorkspacePanel.jsx'), /<Modal title="내 할 일로 추가" lockOutside lockEscape=\{busy \|\| !!note\.trim\(\) \|\| title !== \(draft\.titles\[0\] \|\| ''\)\}/);
  assert.match(read('src/dialogs/FeedbackDialog.jsx'), /logText\.trim\(\) \|\| attach\.files\.length \|\| attach\.uploading\)\}/);
  assert.match(read('src/ui.jsx'), /size="confirm" dirty=\{false\} onClose=\{onClose \|\| onReject\} lockEscape=\{!!busy\} lockOutside=\{busy \? 'strict' : false\}>/);
});

test('글과 그림이 함께 든 클립보드(표·문서 앱)는 글로 붙이고, 그림만이거나 Finder 파일이면 첨부', () => {
  assert.match(read('src/components/Attach.jsx'), /if \(text && got\.length === 1 && \/\^image\\\/\/\.test\(got\[0\]\.type\) && text !== got\[0\]\.name\) return;\n      e\.preventDefault\(\);/);
});

test('내 AI 창: 대화를 옮기면 열어 둔 확인 창·메뉴를 닫고, 실패한 보내기는 보낸 대화의 초안으로 되돌림', () => {
  const panel = read('src/components/WorkspacePanel.jsx');
  assert.match(panel, /useEffect\(\(\) => \{ setMenu\(null\); setAskClear\(false\); setAskNew\(false\); setAdopting\(false\); \}, \[room\.id\]\);/);
  const chat = read('src/components/AiChat.jsx');
  assert.match(chat, /let sentKey = keyRef\.current;/);
  assert.match(chat, /returnAiAsks\(\[\{ text: own, files, quotes: picked \}\], \(\) => sentKey\);/);
});

test('내 AI 로그인 단추가 실패하면 알림, 일하는 중에는 이어 가기 메뉴를 끔, 주간 정리 실패는 오류 알림', () => {
  const panel = read('src/components/WorkspacePanel.jsx');
  assert.match(panel, /<AiLoginButton ai=\{ai\} onChecked=\{recheck\} onError=\{\(m\) => onToast\?\.\(m, null, 'error'\)\} \/>/);
  // ⋯ 메뉴는 꼭 필요한 것만: 외부 앱·터미널에서 이어 가기와 주간 정리 초안은 뺐습니다.
  assert.doesNotMatch(panel, /resumeIn\(|aiWeekly\(/);
  assert.match(read('src/components/BotChip.jsx'), /onLoginError: \(m\) => onToast\(m, null, 'error'\),/);
  assert.match(read('src/dialogs/Settings.jsx'), /<AiLoginButton ai=\{agent\.id\} label="로그인" onChecked=\{onReload\} onError=\{setProblem\} \/>/);
});

test('알림 줄: 오류 알림이 떠 있으면 일반 알림은 그 뒤에, 마우스를 올린 동안 새 알림도 사라지지 않음', () => {
  assert.match(app, /if \(toastNow\.current\?\.tone === 'error' && t\.tone !== 'error'\) \{ toastNext\.current = t; return; \}/);
  assert.match(app, /if \(!toastHeld\.current\) timers\.current\.toast = setTimeout\(\(\) => endToast\(\), toastMs\(t\.text, t\.tone, !!t\.action\)\);/);
  assert.match(app, /const holdToast = useCallback\(\(\) => \{ toastHeld\.current = true; clearTimeout\(timers\.current\.toast\); \}, \[\]\);/);
});

test('failed workspace requests preserve newer files and edited quotes in the current or inactive draft', async () => {
  const { mergeAiLog } = await import('../src/lib/unsent.js');
  const { mergeDraftFiles } = await import('../src/lib/roomCache.js');
  const old = [{ id: 5, text: 'sent' }];
  const current = [{ id: 5, text: 'edited' }, { id: 9, text: 'next' }];
  assert.deepEqual(mergeAiLog(old, current), current);
  assert.deepEqual(mergeDraftFiles(current, old), current);
  const chat = read('src/components/AiChat.jsx');
  assert.match(chat, /attach\.add\(files\)/);
  assert.match(chat, /setQuotes\(mergeAiLog\(picked, draftQuotes\.get\(sentKey\)\)\)/);
  assert.match(chat, /if \(quotes\.length\) draftQuotes\.set\(key, mergeAiLog\(quotes, draftQuotes\.get\(key\)\)\);\n    addAiFiles\(key, /, '닫아 둔 자리는 startDraft 시험이 봐요');
});
