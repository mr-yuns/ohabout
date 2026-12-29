// 내 AI 대화 화면(components/AiChat.jsx)이 메인 프로세스와 주고받는 통로를 '범위'마다 같은 모양으로 묶습니다.
// 범위는 채널(방 번호, ai:* 통로)이거나 홈의 세션(세션 이름, solo:* 통로)입니다. 화면 부품은 이것만 받아 쓰므로 채널과 홈이 같은 코드를 탑니다.
//   key: 범위 이름 · log(): 지난 기록 · live(): 지금 쓰는 중인 진행과 대기 중인 요청 · onLog·onStream: 새 줄·진행 묶음 받기(그 범위 것만)
//   chat·steer·stop·queue·undo·commands·mentions: 보내기·이어 넣기·중지·대기 줄·되돌리기·"/" 목록·@파일 멘션 후보
//   files: 붙이는 파일의 출처 · folder: 내 AI 가 고치거나 만든 파일을 여는 출처
import { aiFiles, folderFiles, soloFiles, soloFolderFiles } from './fileSource.js';

export function roomAi(roomId, room = window.room) {
  return {
    key: roomId,
    log: () => room.aiLog(roomId),
    live: () => room.aiLive(roomId),
    onLog: (fn) => room.onAiLog(({ roomId: r, entry }) => { if (r === roomId && entry) fn(entry); }),
    onStream: (fn) => room.onAiStream((msg) => { if (msg?.roomId === roomId) fn(msg); }),
    chat: (text, fileIds, opts) => room.aiChat(roomId, text, fileIds, opts),
    steer: (text) => room.aiSteer(roomId, text),
    shell: (command) => room.aiShell(roomId, command),
    omitShell: id => room.omitShellOutput(roomId, id),
    side: (question, ask) => room.aiSide(roomId, question, ask),
    sideStop: (ask) => room.aiSideStop(roomId, ask),
    stop: () => room.aiStop(roomId),
    queue: (id, action) => room.aiQueue(roomId, id, action),
    undo: (entryId) => room.aiUndo(roomId, entryId),
    undoCopy: (entryId) => room.aiUndoCopy(roomId, entryId),
    rewind: (entryId, files) => room.aiRewind(roomId, entryId, files),
    retry: (questionId) => room.aiRetry(roomId, questionId),
    summarize: (afterId) => room.aiSummarize(roomId, afterId), // 놓친 내용 요약의 실패 줄 [다시 시도]
    commands: (ai, force) => room.aiCommands(roomId, ai, force),
    mentions: (query) => room.aiMentions(roomId, query),
    memory: (ai) => room.aiMemory(roomId, ai),
    memoryOpen: (ai, id) => room.aiMemoryOpen(roomId, ai, id),
    stopTask: (taskId) => room.aiStopTask(roomId, taskId),
    agentLog: (ref) => room.aiAgentLog(roomId, ref),
    limitAction: (action) => room.aiLimitAction(roomId, action),
    background: () => room.aiBackground(roomId),
    terminals: () => room.aiTerminals(roomId),
    goal: (action) => room.aiGoal(roomId, action),
    stopTerminals: () => room.aiStopTerminals(roomId),
    gitInfo: () => room.aiGitInfo(roomId),
    reviewList: (req) => room.aiReviewList(roomId, req),
    reviewDiff: (req) => room.aiReviewDiff(roomId, req),
    reviewAct: (req) => room.aiReviewAct(roomId, req),
    exportChat: (ai) => room.aiExport(roomId, ai),
    gitRefs: () => room.aiGitRefs(roomId),
    mcp: (ai, action, name, enabled) => room.aiMcp(roomId, ai, action, name, enabled),
    mcpLogin: (ai, name) => room.aiMcpLogin(roomId, ai, name),
    contextUsage: (ai) => room.aiContext(roomId, ai),
    leaveFlow: () => room.flowSetAuto(roomId, false), // 저절로 참여한 작업 흐름을 그만둠(기록 줄의 [그만두기])
    home: false,
    scope: { roomId },
    files: aiFiles(roomId),
    folder: folderFiles(roomId),
  };
}

export function soloAi(key, room = window.room) {
  return {
    key,
    // 이번 실행에서 ohabout으로 주고받은 줄(메모리). 그 앞의 대화는 플랫폼의 세션 저장소에서 따로 읽습니다(history).
    log: () => room.soloLog(key),
    live: () => room.soloLive(key),
    onLog: (fn) => room.onSoloLog(({ key: k, entry }) => { if (k === key && entry) fn(entry); }),
    onStream: (fn) => room.onSoloStream((msg) => { if (msg?.key === key) fn(msg); }),
    chat: (text, fileIds, opts) => room.soloChat(key, text, fileIds, opts),
    steer: (text) => room.soloSteer(key, text),
    shell: (command) => room.soloShell(key, command),
    omitShell: id => room.omitShellOutput(key, id),
    side: (question, ask) => room.soloSide(key, question, ask),
    sideStop: (ask) => room.soloSideStop(key, ask),
    stop: () => room.soloStop(key),
    queue: (id, action) => room.soloQueue(key, id, action),
    undo: (entryId) => room.soloUndo(key, entryId),
    undoCopy: (entryId) => room.soloUndoCopy(key, entryId),
    rewind: (entryId, files) => room.soloRewind(key, entryId, files),
    commands: (_ai, force) => room.soloCommands(key, force),
    mentions: (query) => room.soloMentions(key, query),
    memory: () => room.soloMemory(key),
    memoryOpen: (_ai, id) => room.soloMemoryOpen(key, id),
    stopTask: (taskId) => room.soloStopTask(key, taskId),
    agentLog: (ref) => room.soloAgentLog(key, ref),
    limitAction: (action) => room.soloLimitAction(key, action),
    background: () => room.soloBackground(key),
    terminals: () => room.soloTerminals(key),
    goal: (action) => room.soloGoal(key, action),
    stopTerminals: () => room.soloStopTerminals(key),
    gitInfo: () => room.soloGitInfo(key),
    reviewList: (req) => room.soloReviewList(key, req),
    reviewDiff: (req) => room.soloReviewDiff(key, req),
    reviewAct: (req) => room.soloReviewAct(key, req),
    exportChat: () => room.soloExport(key),
    gitRefs: () => room.soloGitRefs(key),
    mcp: (_ai, action, name, enabled) => room.soloMcp(key, action, name, enabled),
    mcpLogin: (_ai, name) => room.soloMcpLogin(key, name),
    contextUsage: () => room.soloContext(key),
    home: true,
    scope: { key },
    history: (cursor) => room.soloHistory(key, cursor),
    files: soloFiles(key),
    folder: soloFolderFiles(key),
  };
}

/**
 * 에이전트 탭에서 이어 가는 채널 작업 공간(서비스 봇 v2 PR 7): 채널 패널과 같은 범위(채널 번호)의 통로예요. 같은 기록·같은 진행·같은 대기 줄을 보고,
 * 같은 세션·폴더·브랜치·작업 기억으로 보내요. 보낸 요청에는 via:'desk' 를 붙여 두 화면이 "에이전트 탭에서 보냄"을 보여요.
 */
export function workspaceDeskAi(roomId, room = window.room) {
  const base = roomAi(roomId, room);
  return { ...base, chat: (text, fileIds, opts) => room.aiChat(roomId, text, fileIds, { ...(opts || {}), via: 'desk' }) };
}
