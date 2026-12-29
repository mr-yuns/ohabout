// 3단계 메인 연결(소스 확인): 터미널 출력에서 OSC 7501 상태를 읽어 탭·알림으로 보내고, 홈 대화 알림에 에이전트 이름을 넣고,
// 다른 곳에서 시작한 ACP 대화 가져오기는 세션 번호만 받아 폴더·이름을 에이전트 목록에서 다시 찾습니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
const preload = readFileSync(new URL('../electron/preload.cjs', import.meta.url), 'utf8');
const solo = readFileSync(new URL('../electron/soloRunner.mjs', import.meta.url), 'utf8');

test('터미널: 질문에는 답을 입력으로 돌려주고, 보고는 상태로 바꿔 탭에 보내며, 끝나면 지움', () => {
  assert.match(main, /if \(ev\.type === 'query'\) \{ entry\.child\?\.write\(PROGRAM_STATUS_REPLY\); continue; \}/);
  assert.match(main, /const next = nextProgramStatus\(entry\.status, ev\);\n\s*if \(next !== undefined\) setTerminalStatus\(entry, next\);/);
  assert.match(main, /entry\.exited = true;\n\s*if \(entry\.status\) setTerminalStatus\(entry, null\);/);
  assert.match(main, /entry\.owner\.send\('terminal:status', \{ id: entry\.id, status, phase, agent: terminalAgentName\(entry\) \}\)/);
  assert.match(preload, /onTerminalStatus: \(fn\) => on\('terminal:status', fn\)/);
  assert.match(preload, /terminalStatuses: \(\) => call\('terminal:statuses'\)/);
});

test('터미널 알림: 내 차례이거나 일하던 것이 끝·멈춤일 때만, 앱이 앞에 있으면 띄우지 않음', () => {
  assert.match(main, /if \(!phase \|\| phase === before \|\| phase === 'working' \|\| \(phase !== 'waiting' && before !== 'working'\)\) return;/);
  assert.match(main, /if \(BrowserWindow\.getFocusedWindow\(\) \|\| !notifySupported\(\) \|\| osNotifyOff\(\{ approval: phase === 'waiting' \}\)\) return;/);
  assert.match(main, /entry\.owner\.send\('ui:openTerminal', \{ id: entry\.id \}\)/);
});

test('홈 대화 알림: 제목은 세션 이름 · 상태(플랫폼 이름 없음, 채널은 그대로), 본문은 이름을 겹치지 않음', () => {
  assert.match(main, /const soloNotifyName = \(scope\) => stripBidi\(soloSessionTitle\(scope\)\)[^\n]*\|\| t\('desktop\.notify\.agentTask'\);/);
  assert.match(main, /return isSolo\(scope\) \? t\('desktop\.notify\.withWho', \{ who: soloNotifyName\(scope\), what \}\) : channelTitle;/);
  assert.match(main, /titleOf: soloSessionTitle,/, '폰 알림과 같은 세션 제목');
  assert.match(main, /notifyWho\(item\.roomId, t\('desktop\.notify\.approvalWait'\), t\('desktop\.notify\.approvalWaitArea'\)\), botTitle \? `\$\{item\.roomTitle\} · \$\{approvalNote\(item\)\}` : notifyBody\(item, approvalNote\(item\)\)\)/);
  assert.match(main, /notifyWho\(item\.roomId, t\('desktop\.notify\.askWait'\), t\('desktop\.notify\.askWaitArea'\)\), notifyBody\(item, questions\[0\]\.question\.slice\(0, 80\)\)\)/);
  assert.match(main, /const notifyBody = \(item, rest\) => \(isSolo\(item\.roomId\) \? rest : `\$\{item\.roomTitle\} · \$\{rest\}`\);/);
  assert.match(main, /title: notifyWho\(roomId, t\('desktop\.notify\.aiDoneSolo'\), ''\), body: t\('desktop\.notify\.aiDoneSoloBody'\)/);
  assert.doesNotMatch(main, /aiDoneSoloBodyNamed|platformName\(parseSolo\(scope\)/);
});

test('터미널·한도 이어 가기 알림도 플랫폼 이름 없이 세션 제목 · 상태', () => {
  // CLI 가 제목을 주지 않으면 이어 쓴 홈 세션 이름, 그것도 아니면 "에이전트 작업"
  assert.match(main, /const who = plainPreview\(stripBidi\(status\.title \|\| ''\)\)\.trim\(\)\.slice\(0, 60\) \|\| \(typeof entry\.scope === 'string' && isSolo\(entry\.scope\) \? soloNotifyName\(entry\.scope\) : t\('desktop\.notify\.agentTask'\)\);/);
  assert.match(main, /body: plainPreview\(stripBidi\(status\.msg \|\| t\('desktop\.notify\.terminalBody', \{ where \}\)\)\)/, '제목에 간 세션 제목을 본문에 다시 쓰지 않음');
  assert.match(main, /title: t\('desktop\.notify\.withWho', \{ who, what: t\('ai\.limitWait\.notifyWhat'\) \}\), body: t\('ai\.limitWait\.notifyBody'\)/);
});

test('ACP 대화 가져오기: 화면은 에이전트와 세션 번호만 보내고, 폴더·이름은 목록에서 다시 찾음', () => {
  assert.match(main, /handle\('solo:import', async \(rawAi, rawId\) => \{/);
  assert.match(main, /return orchestrator\.solo\.acpImport\(homeAiNo\(rawAi\), rawId\);/);
  assert.match(solo, /const found = list\.sessions\.find\(\(x\) => x\.id === sessionId\);/);
  assert.match(solo, /await this\.confirmFolder\(cwd, \{ resume: true[^}\n]*\}\);/);
});
