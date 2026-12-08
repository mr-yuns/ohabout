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
  assert.match(main, /if \(BrowserWindow\.getFocusedWindow\(\) \|\| !Notification\.isSupported\(\) \|\| osNotifyOff\(\{ approval: phase === 'waiting' \}\)\) return;/);
  assert.match(main, /entry\.owner\.send\('ui:openTerminal', \{ id: entry\.id \}\)/);
});

test('홈 대화 알림: 에이전트 이름을 앞에 두고(채널은 그대로), 답 알림에 대화 이름', () => {
  assert.match(main, /return isSolo\(scope\) \? t\('desktop\.notify\.withWho', \{ who: platformName\(parseSolo\(scope\)\?\.ai \|\| ai\) \|\| t\('desktop\.notify\.agent'\), what \}\) : channelTitle;/);
  assert.match(main, /notifyWho\(item\.roomId, req\.ai, t\('desktop\.notify\.approvalWait'\), t\('desktop\.notify\.approvalWaitArea'\)\)/);
  assert.match(main, /title: notifyWho\(roomId, '', t\('desktop\.notify\.aiDoneSolo'\), ''\)/);
});

test('ACP 대화 가져오기: 화면은 에이전트와 세션 번호만 보내고, 폴더·이름은 목록에서 다시 찾음', () => {
  assert.match(main, /handle\('solo:import', async \(rawAi, rawId\) => \{/);
  assert.match(main, /return orchestrator\.solo\.acpImport\(homeAiNo\(rawAi\), rawId\);/);
  assert.match(solo, /const found = list\.sessions\.find\(\(x\) => x\.id === sessionId\);/);
  assert.match(solo, /await this\.confirmFolder\(cwd, \{ resume: true \}\);/);
});
