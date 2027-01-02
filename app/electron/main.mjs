// ohabout 데스크톱 앱의 메인 프로세스
import { APP_NAME, BRAND_NAME, MAILTO_RE } from '../core/brand.mjs';
import { app, BrowserWindow, ipcMain, dialog, shell, Notification as ElectronNotification, nativeTheme, Menu, ShareMenu, powerMonitor, screen, clipboard, ClipboardItem, nativeImage, session, systemPreferences, safeStorage as keychainStorage } from 'electron';
import { applyTitleDoubleClick } from './titleBar.mjs';

import { chatFontPercent, chatFontSize, chatFontShortcut, nextChatFont } from './chatFont.mjs';
import { plainStorage, adoptKeychainFiles, hasKeychainFiles } from './plainStorage.mjs';
import { safeBox } from './keyStore.mjs';
import { readKept } from './readKept.mjs';
import { randomUUID } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { writeFileSync, mkdtempSync, existsSync, accessSync, mkdirSync, chmodSync, copyFileSync, rmSync, realpathSync, constants as FS } from 'node:fs';
import { tmpdir, hostname, userInfo, homedir } from 'node:os';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { store } from './store.mjs';
import { THUMB_EDGE, FULL_EDGE, videoFile } from './fileKinds.mjs';
import { Connection, ROOM_PROTO } from './connection.mjs';
import { plainHttp, serverAddress } from './serverAddress.mjs';
import { passwordMinOf } from './passwordRule.mjs';
import { cardName, cardTitle } from '../core/myName.mjs';
import { inviteProblem, inviteTokenFromUrl, pendingInvite } from '../core/inviteLinks.mjs';
import { popupInviteShare } from './inviteShare.mjs';
import { svcRunFromUrl } from '../core/serviceBotText.mjs';
import { QUOTE_MAX } from '../core/quotes.mjs';
import { rememberServerId, scopeBaseFor, validServerId } from './serverScope.mjs';
import { Orchestrator, hasChannelWork, repeatsLeft } from './orchestrator.mjs';
import { folderMcpNames, folderMcpServers, folderServersFor, ownFolderMcp } from './ai/ompMcp.mjs';
import { setLiveSummaries, claudeAvailable, claudeTools, claudeInfo, claudeCommands, claudeMcp, claudeContext, followedClaudeUserMode, claudeEffortOf, listClaudeSessions, claudeSessionInfo, claudeSessionMessages, claudeOpenElsewhere, deleteClaudeSession, PLAN_MAX } from './ai/claude.mjs';
import { LOCAL_AGENTS, detectLocalAgents, localAgentIds, probeLocalAgents, firstDefaultPick } from './localAgentConnections.mjs';
import { DEST_LABEL, parseRuleAnswer, ruleShown } from './ai/permissionRules.mjs';
import { elicitAsk, elicitContent } from './ai/elicit.mjs';
import { approvalNote } from './approvalNote.mjs';
import { approvalAbortHow, codexUsageAllowed, codexAvailable, codexTools, codexInfo, codexOwnDefaults, codexCommands, codexMcp, stopCodex, stopPersonalCodex, listCodexThreads, readCodexThread, codexThreadTurns, codexThreadAllTurns, archiveCodexThread, unarchiveCodexThread, deleteCodexThread } from './ai/codex.mjs';
import { codexConfigStamp, toolList } from './ai/toolList.mjs';
import { SoloStore } from './soloStore.mjs';
import { isSolo, namesSession, normSessionId, parseSolo, soloNo as readSoloKey } from './soloScope.mjs';
import { rewindFileSelection, rewindable } from './rewind.mjs';
import { cleanRoutine, dueSlot, routineCut, routineTell, routineView, routineWake, runResult } from './soloRoutine.mjs';
import { MANAGE_ACTIONS, SOLO_MANAGE_MAX, homeFolderFile, homeMentionSkip, channelOf, chatKey } from './soloRunner.mjs';
import { withLastTurns } from './claudeLastTurn.mjs';
import { cleanScope } from './soloRange.mjs';
import { gitInfo, gitRefs } from './gitInfo.mjs';
import { remoteFileDirs, runRemoteReview, runRemoteReviewAct } from './remoteReview.mjs';
import { openPlain, plainPath, readPlain, readPlainPart } from './remoteFile.mjs';
import { REVIEW_FOLDERS_MAX, rememberGitDir, reviewActIn, reviewConfirmNative, reviewDiffIn, reviewInput, reviewListIn } from './gitReview.mjs';
import { chatMarkdown, exportEntries, exportFileName, quotePeople } from './exportChat.mjs';
import { localTranscript, workTurnRefs } from './exportScope.mjs';
import { readUndoRecord } from './undo.mjs';
import { copyUndoFiles } from './undoCopy.mjs';
import { channelTraces, claudeHistory, codexHistory, withCuts, withStops } from './soloSessions.mjs';
import { stopsLine } from '../src/lib/roomExit.js';
import { mergeMe } from '../src/lib/meUpdate.js';
import { wipeRetiredLlmData } from './retiredLlm.mjs';
import { sessionBusy, sessionSlot } from './aiSession.mjs';
import { planAnswer, planChoicesOf, refreshPlans } from './planChoices.mjs';
import { AI_KEYS, keptEffort, ownAfterPick, usualSetting, withUsualEffort, roomOptionsOf, roomOptionsPatch, storedAiOptions, scopedAiOptions, botBaseOptions, prefsWithAiOptions, normalizeAiOptions, phoneTaskMode, rememberedAfterSave, fullAccessNeedsConfirm, fullAccessQuestion, FOLLOW_MODES, sortModels, claudeMode, codexModeNow, acpAgentModes, shownAiOptions } from './aiOptions.mjs';
import { acpSlashItems, appSlashItems, findRunnable, mergeSlashItems, shownSlashItems, typedCommand } from './aiCommands.mjs';
import { appendFileSync, closeSync, readFileSync, renameSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { ReviewDraftMemory } from './answerReviewDrafts.mjs';
import { basename, extname } from 'node:path';
import { configure as configureLogs, setScope, readLog, clearLog, keptOnClear, dropLog, setTrimHandler, wipeLogs, setProblemHandler as setAiLogProblem, flushLogs, reopenLog, unreadLog, sealLocal, openLocal, sealLocalAsync, openLocalAsync, scopeDir, dropUnsent, dropUnsentExcept, hasUnsent } from './privateLog.mjs';
import { Workspaces } from './workspace.mjs';
import { WorkspaceMemory } from './workspaceMemory.mjs';
import { WorkspaceSync } from './workspaceSync.mjs';
import { purgeRoom, dropRoomCopy, sweepLeftCopies, markLeft, popoutToClose, accessVerdict, roomGoneError, sweepWorkspaces } from './roomPurge.mjs';
import { cleanChatGroups } from './chatGroups.mjs';
import { cleanSetting, cleanTheme, THEME_MODES } from '../core/settings.mjs';
import { cleanAppIcon } from '../core/appIcon.mjs';
import { ipcErrorKey } from './ipcErrorKey.mjs';
import { cleanLanguage, resolveLocale } from '../core/i18n/locale.mjs';
import { createI18n, getLocale, setLocale, t } from '../core/i18n/index.mjs';
import { applyLocale, systemLocaleInput } from './locale.mjs';
import { editMenuTemplate } from './editMenu.mjs';
import { menuTemplate } from './menuTemplate.mjs';
import { NOTIFY_TITLE, notifyRoomTitle } from './notifyTitle.mjs';
import { cleanSetupMac } from '../core/onboarding.mjs';
import { alertPlace, botFields, botMemoryRestored, messageAlert } from '../core/botName.mjs';
import { readBotAliases } from '../core/botAliases.mjs';
import { roomKind, roomPlace, roomWord, thatRoom, thisRoom, unnamed } from '../core/roomTerms.mjs';
import { roomNo, idNo, fileNo, countNo, text as cleanText, uuid, askRequest, checkApi, aiNo, homeAiNo, aiOptionScope, stageNo, advanceNext, taskItems, taskPatch, planEdit, assignedEdit, resultEdit, aiOptionsPatch, slashRequest, slashCheck, quotesInput, mentionQuery, opRequest, reviewTargetInput, cleanPrefs, withoutRetiredPrefs, RETIRED_PREFS, defaultAiOf, compactChatOf, loweredAsk, loweredSecurity, favoritePeopleOf, turnsOnQuestionContext, questionContextNotice, isServiceBotControlApi, folderRisk, folderRiskReal, extraFolderRisk, ownFrame, bindWindowNavigation, executableKind, blockedAttachNotice, stripBidi, feedbackFile, feedbackFileName, FEEDBACK_EXTS, isAccountDeletionSend, withoutEditL10n } from './ipcGuard.mjs';
import { DeletionRecord, createAccountDeletion, accountKey, shouldCheckOnStart, deferUnauthorized } from './accountDeletion.mjs';
import { createKeepPurge, resolveKeep } from './keepLogin.mjs';
import { LeftLogins } from './leftLogins.mjs';
import { LeftSaves } from './leftSaves.mjs';
import { LEFT_FOR_GOOD, NO_RETURN, askEnds, clearedEnds, endOf, heldLogins, otherPerson, ownEnds, reasonOf } from './heldLogins.mjs';
import { savedAccounts, keepKeys, keepShut, keylessLogin, keysAtStart, keysOf, loginOf, waitAtMost, lateLogin } from './savedAccounts.mjs';
import { createReopen } from './reopen.mjs';
import { runAccountSwitch } from './accountSwitch.mjs';
import { createIdentityRenewal } from './identityRenewal.mjs';
import { wipeAccountFiles, dropAccountStore, dropWaits, googleKeyOf, keepChatKeys, leftWaits, limitWaitsFile, myFiles, onlyAccount, onlyMyChats, scopeKeyOf, soloChatKeys, sweepLeftChats, undoOf, unsureChatKeys } from './accountScope.mjs';
import { seatOwners } from './seatOwners.mjs';
import { removeAll, wipeNotes } from './wipeNotes.mjs';
import { isLocalError, saidError } from './localError.mjs';
import { kept } from './keptSave.mjs';
import { verifyRelease, checkZip, findBundle, checkBundle, swapArgs, newerVersion, fetchCapped, downloadWithProgress, restartCountdown, friendlyUpdateError, localError, rollbackReason, installCommand, IDLE_TIMEOUT_MS, MAX_ZIP_BYTES } from './update.mjs';
import { appPlace, bundleOf, updatePlan, pickInstalled, placePlan, openKey, moveBodyKey, moveConflict, openInstalledArgs } from './appPlace.mjs';
import { prepareDataDir, DATA_DIR_NAME } from './dataDir.mjs';
import { RELEASE_PUBLIC_KEYS } from './releaseKey.mjs';
import { markQuarantine } from './quarantine.mjs';
import { existsQuietly } from './protectedDirs.mjs';
import { sweepLeftovers, killAll, isTracked } from './procs.mjs';
import { DEFAULT_LIMITS, normalizeLimits } from './limits.mjs';
import { autoAnswerFrom, roomAutoAnswer, switchedOn } from './autoAnswer.mjs';
import { usageWarnAt } from './usage.mjs';
import { createRemoteLimits } from './remoteLimits.mjs';
import { UsageUpload } from './usageUpload.mjs';
import { pickablePlatformIds } from '../core/platformPick.mjs';
import { platformLimitReaders } from './ai/platformLimits.mjs';
import { forgetLocations, locate, locateMany, childEnv } from './ai/locate.mjs';
import { IsolationStatus } from './isolationStatus.mjs';
import { createIsolationPush } from './isolationPush.mjs';
import { isolationSupported, onIsolationNotice, sweepIsolation } from './ai/isolation.mjs';
import { AGENT_PLATFORMS, CHAT_PLATFORM_IDS, canContinueAgentTask, isAcpPlatform, isChatPlatform, cliName, platformCommands, platformName, platformOf, shortAiName } from './agentPlatforms.mjs';
import { AcpPool } from './ai/acp.mjs';
import { PICKS } from '../core/toolPicks.mjs';
import { Tools } from './tools/ipc.mjs';
import { ownOf } from './tools/own.mjs';
import { setToolSource, withBotTools, withToolItems } from './tools/runs.mjs';
import { answerText } from './ai/acpAsk.mjs';
import { readSimHooks, setTestIsolation, testDocumentReader, FLOW_FAST, SIM_ISOLATION_LOG } from './simHooks.mjs';
import { createScanner as programStatusScanner, nextStatus as nextProgramStatus, statusPhase, QUERY_REPLY as PROGRAM_STATUS_REPLY } from './programStatus.mjs';
import { AgentChats } from './agentChats.mjs';
import { TaskWorktrees } from './taskWorktree.mjs';
import { createModelCatalog, binStamp } from './ai/modelCatalog.mjs';
import { createAcpCatalog } from './ai/acpCatalog.mjs';
import { acpModels, isModelSetting, riskyChoice, riskyConfig } from './ai/acpOptions.mjs';
import { koDenies, koModels, koOptionName, koSettingName, koSettings } from './ai/acpKo.mjs';
import { stagePostedFile, commitPostedFiles, postedGuard } from './postedFile.mjs';
import { AiFiles, AI_FILES_PER_MESSAGE, AI_STAGED_MAX, missing, unreadable } from './aiFiles.mjs';
import { newSeal } from '../core/content.mjs';
import { sha256HexAsync } from '../core/e2ee.mjs';
import { sniffImage } from './previewKind.mjs';
import { cleanPlace } from './placeThread.mjs';
import { placeNames } from '../core/placeAsk.mjs';
import { MentionIndex } from './mentionIndex.mjs';
import { memoryList, memoryPath } from './memoryFiles.mjs';
import { watchPresence, IDLE_AWAY_SEC } from './presenceWatch.mjs';
import { buildPreview, heicPicture } from './preview.mjs';
import { VideoFits } from './videoFit.mjs';
import { PHOTO } from '../core/sendFit.mjs';
import { firstScene, movieSeconds, videoLook } from './videoLook.mjs';
import { claudeDocumentBytes } from './claudeDocumentPreview.mjs';
import { folderFile } from './folderFile.mjs';
import { TouchedFiles, quietMiss, touchedFile } from './touchedFiles.mjs';
import { configureCodexGoals } from './ai/codexGoals.mjs';
import { configureAiStore, imageBytes, imageSize, pruneAiStore, readImage, readText, setAiStoreScope } from './ai/aiStore.mjs';
import { remoteImages } from './remoteImage.mjs';
import { sentImages } from './sentImages.mjs';
import { filesThere } from './imageHead.mjs';
import { remoteRoomFiles } from './remoteRoomFiles.mjs';
import { explainSensitive } from './secrets.mjs';
import { resumeCommand, resumeScript, desktopPtyArgs, desktopResult, PTY_BIN, validSessionId, mcpLoginCommand, aiLoginCommand } from './resume.mjs';
import { cachedPreview } from './linkPreview.mjs';
import { shouldNotify, shouldBounce, shouldNotifyAiDone, osNotifyAllowed, badgeLabel, deliverNotify, notificationKey, passGap, badgeAllowed, badgeCount, badgeDelta, shouldTellMain, RoomStates, joinedIn, whenListed, knownRooms, notifyHoursOf, keywordList } from './notifyRules.mjs';
import { KeyVault, trustAnswerApplies } from './keys.mjs';
import * as account from './account.mjs';
import { Content, FILE_MAX, TEXT_MAX } from './content.mjs';
import { KeyStore, restoreSaved } from './keyStore.mjs';
import { TrustStore } from './trustStore.mjs';
import { SearchIndex, searchFilter, searchLimit } from './searchIndex.mjs';
import { bestFirst, matchesQuery } from './choseong.mjs';
import { beginAsk, startAskRun } from './askRun.mjs';
import { createAskSession, joinedRoomsOf } from './askTools.mjs';
import { applyCard, askNoticeKey, undoCard } from '../core/appActions.mjs';
import { createRemoteAskCards, mayRunRemote } from './remoteAskCards.mjs';
import { accountMark, createAskNotice } from './askNotice.mjs';
import { createSendConsent, workGrants } from './sendConsent.mjs';
import { BotMemory } from './botMemory.mjs';
import { DeviceApproval } from '../core/deviceApproval.mjs';
import { DeviceAsk } from '../core/deviceAsk.mjs';
import { createAskAgain, isPress, mayApprove } from './devicePress.mjs';
import { MyStyle, routeSealed } from './myStyle.mjs';
import { liveLines, restoreInput } from '../core/botMemoryMerge.mjs';
import { shelf } from './roomShelf.mjs';
import { ChatStore } from './chatStore.mjs';
import { SearchFill } from './searchFill.mjs';
import { Bookmarks } from './bookmarks.mjs';
import { Reminders } from './reminders.mjs';
import { Scheduled, cleanPayload, afterFailure, sentLate, nextWake, itemView } from './scheduled.mjs';
import { Threads, relatedThreads } from './threads.mjs';
import { plainPreview } from './plainText.mjs';
import { SHELL_LABEL, createTerminal, terminalAsk, terminalBusy, terminalLaunch, terminalSize } from './terminal.mjs';
import { trustBrokenText, folderConfirmText, folderServersText, busyQuitText, quitAskText, writePicked, cleanLeftovers, addLeftovers, hasLeftovers, leftoverQuitText, closeWindowText, workspaceCloseText, workspaceDiscardText, folderWarnText, workspaceTakeoverText, leftoversDiscardAllText, reviewRevertText, repeatsStopText, askedRepeats } from './dialogText.mjs';
import { WS_TEXT, serverNames } from '../core/workspaceText.mjs';
import { QUIT_EXIT_MS, aiBusy, comesBack, quitPlan } from './quitPlan.mjs';
import { QueueKeep } from './queueKeep.mjs';
import { FileKeep } from './fileKeep.mjs';
import { AskLedger } from './askLedger.mjs';
import { runLogout } from './logoutAsk.mjs';
import { ConfirmGate } from './confirmGate.mjs';
import { ViewAsks } from './viewAsks.mjs';
import { PrimaryNavigation, draftKeeper, windowApproval, windowMayAnswer, windowRequests } from './primaryNavigation.mjs';
import { ApprovalUndo } from './approvalUndo.mjs';
import { ApprovalFiles, sweepApprovalFiles } from './approvalFile.mjs';
import { askShown } from './approvalParts.mjs';
import { showUnseen } from '../core/askParts.mjs';
import { sentenceLines } from './lines.mjs';
import * as appLog from './appLog.mjs';
import { AgentPush } from './agentPush.mjs';
import { createRemoteSvc } from './remoteSvc.mjs';
import { createRemoteTools } from './remoteTools.mjs';
import { RemoteAi, remoteFolder, roomFolderFor, publicWorkspace, remoteSteerDeps } from './remoteAi.mjs';
import { OwnerSeen } from './serviceBots/ownerSeen.mjs';
import { SvcRunner, MAX_RUNS as SVC_MAX_RUNS } from './serviceBots/runner.mjs';
import { SvcHome } from './serviceBots/home.mjs';
import { sweepTrials } from './serviceBots/gitBlobs.mjs';
import { createExecute as createSvcExecute } from './serviceBots/execute.mjs';
import { ownerMcpFor, ownerPromptTools } from './serviceBots/ownerMcp.mjs';
import { cleanMcpConfigs } from './serviceBots/mcpConfigFile.mjs';
import { botSlashItems } from './serviceBots/slashItems.mjs';
import { setAppDataDir } from './ai/sensitive.mjs';
import { createAutoConsent } from './serviceBots/autoConsent.mjs';
import { createSvcIpc } from './serviceBots/ipc.mjs';
import { GoogleStore } from './serviceBots/google/store.mjs';
import { GoogleService } from './serviceBots/google/service.mjs';
import { GooglePoller } from './serviceBots/google/poller.mjs';
import { googleEndpoints } from './serviceBots/google/oauth.mjs';
import { createGcloud } from './serviceBots/google/gcloud.mjs';
import { trafficLights, trafficLightsArg, trafficLightsCss } from './trafficLights.mjs';
import { restoredBounds, watchWindowFit } from './windowFit.mjs';
import { POPOUT_FIRST, POPOUT_MIN, WINDOW_MIN } from '../core/windowSize.mjs';
import { memoAddBody, memoEditBody, memoRevGuard, sortMemos } from '../core/memos.mjs';
import { gather } from '../core/gather.mjs';
import { E2eeError } from './e2ee.mjs';

// 암호 처리 오류의 화면 글을 지금 언어로 바꿔요(e2ee.mjs 는 사전을 직접 가져오지 않음). 사전 키는 화면(core/e2ee.mjs)과 같은 core.e2ee.* 한 벌이고, 부를 때마다 t 를 쓰므로 모듈을 불러올 때 글을 만들지 않아요.
E2eeError.localize = (key) => (key ? t(key) : '');

// 앱이 띄운 macOS 알림을 계정별로 기억해 두었다가, 그 계정이 삭제되거나 로그아웃·로그인이 끝나면 알림 센터에서 거둡니다(남의 메시지 미리보기가 남지 않게).
const shownNotifications = new Set();
class Notification extends ElectronNotification {
  constructor(options) {
    super(options);
    try { this.ohAccount = activeAccountId(); } catch { this.ohAccount = null; }
    shownNotifications.add(this);
    if (shownNotifications.size > 300) shownNotifications.delete(shownNotifications.values().next().value);
    for (const event of ['close', 'click', 'failed']) this.once(event, () => shownNotifications.delete(this));
  }
}
function closeNotifications(accountId) {
  if (!accountId) return; // 계정이 정해지지 않았으면 다른 계정의 알림까지 닫지 않습니다.
  for (const n of [...shownNotifications]) {
    if (n.ohAccount && n.ohAccount !== accountId) continue;
    shownNotifications.delete(n);
    try { n.close(); } catch { /* 이미 사라진 알림 */ }
  }
}

const here = dirname(fileURLToPath(import.meta.url));
// 처리하지 못한 예외·거부: 영어 오류 창을 띄우거나 흔적 없이 지나가지 않게 기록(logs/main.log)에 남기고 앱은 이어 갑니다.
// 폴더를 정하기 전에 온 것은 appLog 가 메모리에 모았다가 씁니다.
process.on('uncaughtException', (e) => appLog.error('main', '처리하지 못한 예외', e)); // hangul-ok: log
process.on('unhandledRejection', (e) => appLog.error('main', '처리하지 못한 거부', e)); // hangul-ok: log
// 확인·개발용 환경 변수(ROOM_USER_DATA, VITE_DEV_URL, ROOM_SNAPSHOT, ROOM_RESUME_DRY, ROOM_TEST_*)는 개발 실행에서만 읽습니다.
// 설치본에서는 같은 계정의 다른 프로그램이 환경 변수로 데이터 폴더나 화면 주소를 바꿔 끼울 수 없습니다.
const devEnv = (name) => (app.isPackaged ? '' : process.env[name] || '');
// 시험·화면 측정 창(개발 실행, ROOM_TEST_HIDE_WINDOW=1): 장면마다 크기·밝기를 바꿔 찍는 창이 사람 화면에서 깜빡이지 않게 보이지 않게 둬요.
// 그리기는 그대로라 CDP 로 찍고 누르는 것은 같고(가려진 창도 그리게 하는 KEEP_DRAWING), 사람의 마우스는 지나가며 Dock 아이콘도 숨겨요.
const hideTestWindows = devEnv('ROOM_TEST_HIDE_WINDOW') === '1';
// Dev-only flow simulator hooks (scripts/sim, simHooks.mjs: ROOM_TEST_AI_ISOLATE, ROOM_TEST_READ_DOCS, ROOM_TEST_FLOW_FAST). Same rule as devEnv:
// a packaged app ignores them all. The Claude and Codex runners read the isolation set here (setTestIsolation); acpPool gets it as an option.
// Any sim hook turns macOS notifications off (notifySupported).
const simHooks = readSimHooks({ packaged: app.isPackaged, env: process.env });
setTestIsolation(simHooks.isolate);
const notifySupported = () => !simHooks.quiet && Notification.isSupported();
// 데이터 폴더는 ~/Library/Application Support/ohabout 하나예요(다른 이름의 폴더는 읽지도 옮기지도 않음, dataDir.mjs).
// 설정을 읽거나 창을 열기 전에, 다른 무엇보다 먼저 정합니다. 단일 실행 잠금(아래)은 잠금 파일이 이 폴더에 생기므로 그 뒤에 겁니다.
// 그 자리에 폴더가 아닌 것이 있으면 덮어쓰지 않고 알린 뒤 끝냅니다.
if (devEnv('ROOM_USER_DATA')) {
  app.setPath('userData', devEnv('ROOM_USER_DATA'));
} else {
  // 실패 글도 기기 언어로 나오게 언어를 먼저 정해요(설정은 아직 못 읽음, MA2-43)
  try { setLocale(resolveLocale({ setting: 'auto', ...systemLocaleInput(app, simHooks.systemLang) })); } catch {}
  try {
    app.setPath('userData', prepareDataDir(app.getPath('appData')).path);
  } catch (e) {
    try { appLog.configure({ dir: join(app.getPath('appData'), DATA_DIR_NAME, 'logs') }); appLog.error('boot', '데이터 폴더를 준비하지 못했어요', e); } catch {} // hangul-ok: log
    dialog.showErrorBox(t('desktop.dialog.startFailTitle'), sentenceLines(`${e?.message || e}\n${t('desktop.dialog.startFailHint')}`));
    process.exit(1); // 여기서 바로 끝냅니다(아래 코드가 빈 새 폴더를 만들지 않게).
  }
}
// Chromium의 Local Storage와 캐시도 같은 프로필을 쓰게 합니다.
app.setPath('sessionData', app.getPath('userData'));
// 앱 기록: 데이터 폴더의 logs/main.log (appLog.mjs). 대화 내용·열쇠·토큰은 남기지 않습니다.
appLog.configure({ dir: join(app.getPath('userData'), 'logs') });
if (simHooks.isolate) appLog.info('sim', SIM_ISOLATION_LOG); // dev-only marker the sim harness checks before plan/work stages
// 두 번 실행 막기: 같은 데이터 폴더로 ohabout이 이미 떠 있으면(터미널·open -n·다른 곳의 앱 사본) 이 실행은 그 창을 앞으로 가져오고 바로 끝냅니다.
// 두 앱이 대화 보관소·내 AI 기록·설정을 함께 쓰면 기록이 깨집니다. 잠금은 데이터 폴더에 생기므로 폴더를 옮긴(정한) 뒤에, 그리고 그 폴더의
// 무엇(남은 AI 프로세스 정리, 설정 다듬기)도 건드리기 전에 겁니다. 개발 실행에서 ROOM_USER_DATA 를 다르게 주면 폴더가 달라 따로 뜹니다.
// 대화 보관소는 보관소 폴더에도 잠금 파일을 둡니다(chatStore.mjs). 이 잠금이 풀린 사이에 떠도 그 보관소는 한 앱만 씁니다.
if (!app.requestSingleInstanceLock()) {
  appLog.info('boot', '같은 데이터 폴더로 켜진 ohabout이 있어 이 실행은 끝냅니다.'); // hangul-ok: log
  process.exit(0); // 여기서 바로 끝냅니다(아래 코드가 켜져 있는 앱의 AI 프로세스나 파일을 건드리지 않게).
}
// 없앤 기능(API 키로 연결한 LLM)이 남긴 자료(API 키·MCP 설정·폴더 없는 대화)를 한 번 지웁니다(retiredLlm.mjs).
// 두 번 실행 막기 잠금을 잡은 뒤, 어떤 보관소도 열기 전에 합니다.
try {
  const removed = wipeRetiredLlmData(app.getPath('userData'));
  if (removed?.length) appLog.info('boot', `없앤 기능의 자료를 지웠어요: ${removed.join(', ')}`); // hangul-ok: log
} catch (e) { appLog.warn('boot', '없앤 기능의 자료를 지우지 못했어요', e); } // hangul-ok: log
function inviteForApp(raw) {
  const token = inviteTokenFromUrl(raw, store.get('serverUrl'));
  if (!token) return false;
  store.set('pendingInvite', { token, at: Date.now(), server: store.get('serverUrl') });
  if (app.isReady()) showPrimaryWindow().webContents.send('invite:changed', true);
  return true;
}
// 서비스 봇 "ohabout에서 열기"(ohabout://svc-run/<실행>, 서버 /o/svc-run/:id 쪽이 엶): 화면이 실행이 어디 있는지 물어 봇 홈·결과 카드로 가요.
let pendingSvcRun = 0;
function svcRunForApp(raw) {
  const id = svcRunFromUrl(raw);
  if (!id) return false;
  pendingSvcRun = id;
  if (app.isReady()) showPrimaryWindow().webContents.send('svcRun:open', id);
  return true;
}
const openForApp = (url) => inviteForApp(url) || svcRunForApp(url);
app.on('open-url', (event, url) => { if (openForApp(url)) event.preventDefault(); });
app.on('second-instance', (_event, argv) => {
  if (!argv.some(openForApp) && app.isReady()) showPrimaryWindow();
});
process.argv.slice(1).some(openForApp);
appLog.info('boot', `ohabout ${app.getVersion()} 시작 (Electron ${process.versions.electron}, macOS ${process.getSystemVersion?.() || ''}, ${app.isPackaged ? '설치본' : '개발 실행'})`); // hangul-ok: log
// 설정 파일은 0600, 데이터 폴더는 0700 으로 맞춥니다(예전 버전·설치 스크립트가 넓게 만든 것도 좁힙니다).
store.harden();
// 한 줄 설치가 적어 둔 서버 주소(install-server): 한 번 읽고 지웁니다. 설정의 주소와 다르면(다른 서버의 한 줄 설치로 다시 설치함)
// 그 주소로 바꾸고, 옛 서버의 로그인(토큰)은 버립니다(새 서버에 다시 로그인). 설치 스크립트는 이 Mac 에서 도는 프로그램이라,
// 여기서 받는 주소는 사용자가 직접 실행한 설치의 주소입니다.
(function applyInstallServer() {
  const file = join(app.getPath('userData'), 'install-server');
  let raw;
  try { raw = readFileSync(file, 'utf8'); } catch { return; }
  try { rmSync(file, { force: true }); } catch {}
  let url;
  try { url = serverAddress(raw.trim()); } catch { appLog.warn('boot', '한 줄 설치가 적어 둔 서버 주소를 읽지 못했어요'); return; } // hangul-ok: log
  const current = store.get('serverUrl');
  if (url === current) return;
  store.set('token', '');
  store.set('serverUrl', url);
  appLog.info('boot', '한 줄 설치에 쓴 서버 주소로 바꿨어요'); // hangul-ok: log
})();
// 지난번에 앱이 강제로 꺼져 남은 AI 프로세스(claude, codex app-server)가 있으면 끝냅니다.
try { sweepLeftovers(join(app.getPath('userData'), 'children.json')); } catch {}

// 앱 화면의 주소: 묶어 둔 index.html(개발 실행이면 개발 서버). 이 화면에서 온 요청만 받습니다.
const INDEX_FILE = join(here, '..', 'dist', 'index.html');
const INDEX_URL = pathToFileURL(INDEX_FILE).href;

// 확인: 질문 한 줄과 [승인] [거절]. 질문은 메인 프로세스가 정해 주 창의 확인 모달(ui:confirm)로 띄우고, 답은 ui:confirmAnswer 로만 받습니다
// (주 창의 우리 화면이 보낸 것만, 번호가 맞을 때 한 번). 주 창이 없거나 화면이 아직 준비되지 않았으면 같은 문구의 네이티브 대화상자로 묻습니다.
// dismissable: Esc·바깥 누르기가 거절이 아니라 "닫기"(답하지 않음)가 됩니다. 결과: { ok, checked, dismissed }
// approve·danger: 동작 단추 이름과 빨간 단추(예: 작업 공간 닫기, dialogText.mjs 의 workspaceCloseText). 없으면 질문 문장의 동사로 정합니다.
const confirmGate = new ConfirmGate();
async function confirmBox({ message, checkbox = '', dismissable = false, force = false, signal, approve = '', reject = '', later = false, danger = false, keys = false, person = null }) {
  // 개발 실행의 화면 확인용: ROOM_TEST_AUTO=1 은 "확인", check 는 체크까지, deny 는 "취소"를 고른 것으로 칩니다.
  if (devEnv('ROOM_TEST_AUTO')) return { ok: devEnv('ROOM_TEST_AUTO') !== 'deny', checked: devEnv('ROOM_TEST_AUTO') === 'check', dismissed: false };
  if (confirmGate.available) {
    // 꼭 답해야 하는 확인(폴더 연결·보호 낮추기 등)을 방 별도 창에서 시작했으면 주 창을 앞으로 가져옵니다(확인 모달은 주 창에만 떠서, 별도 창에서는 보이지 않은 채 멈춤).
    if ((!dismissable || (force && !person)) && [...roomWindows.values()].includes(BrowserWindow.getFocusedWindow())) showPrimaryWindow();
    return confirmGate.ask({ message, checkbox, dismissable, force, signal, approve, reject, later, danger, keys, person });
  }
  const opts = { type: 'question', message: sentenceLines(message), buttons: [reject || t('common.cancel'), approve || t('common.ok')], defaultId: 0, cancelId: 0, noLink: true, ...(signal ? { signal } : {}), ...(checkbox ? { checkboxLabel: checkbox, checkboxChecked: false } : {}) };
  const r = win && !win.isDestroyed() ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
  return { ok: r.response === 1, checked: !!r.checkboxChecked, dismissed: false, ...(person ? { picked: person.places.map((p) => p.id) } : {}) };
}

// 남은 되풀이가 멈추는 일(orchestrator.askRepeats)을 시작하기 전에 물어요. 폰은 폰 화면에서 묻고 답(stopRepeats)만 보내요.
// again: 줄에서 기다리는 사이 늘어 다시 묻는 것. 그사이 창을 닫았으면 묻지 않고 쓰던 글을 입력칸으로 돌려놓아요(orchestrator.repeatsAgain).
// jobs: 함께 멈추는 백그라운드 작업의 수(orchestrator.askStops). what: 하려던 일(dialogText.mjs repeatsStopText), more: 그 질문에 넣을 값
const confirmStops = (what, more = {}) => async (n, { again = false, signal = null, jobs = 0, ...p } = {}) => (!again || (!!win && !win.isDestroyed())) && (await confirmBox({ ...repeatsStopText(what, { ...p, ...more, n, jobs }), signal })).ok;
// stop: 폰이 물은 되풀이 수, told: 함께 물은 백그라운드 작업 수. 그사이 더 늘었으면 새 수로 다시 묻게 해요. 수를 모르는 옛 폰은 true.
const phoneRepeats = (stop, told = 0) => (stop === true ? async () => true : Number.isSafeInteger(stop) ? async (n, { jobs = 0 } = {}) => { if (n > stop || jobs > told) throw repeatsLeft(n, jobs); return true; } : null);
// 그 Claude 세션을 터미널·Claude 앱으로 넘기기 전에 물어요. 일하는 중이면 묻지 않아요(부른 쪽이 막음). → 되풀이를 멈추는 함수, 취소면 null
async function askSessionRepeats(sessionId, what) {
  const live = orchestrator.claudeLive;
  const scope = live.holder(normSessionId(sessionId));
  return scope === undefined || live.busy(scope) ? () => {} : orchestrator.askRepeats(scope, confirmStops(what));
}

// 로그아웃·계정 바꾸기로 멈추는 내 에이전트의 일 { n: 일하는 곳의 수, unsure: 다 읽지 못해 더 있을 수 있음, held: 멈춘 뒤 보내지 않은 요청이 있음, lost: 그 가운데 계정을 바꾸면 돌아오지 않는 것이 있음 }
async function leavingWork() {
  const busy = await orchestrator.busyNow();
  return { n: busy.filter((b) => !b.maybe && !b.idle).length, unsure: busy.some((b) => b.unsure), held: busy.some((b) => b.held), lost: busy.some((b) => b.idle && !comesBack(b)) };
}

// 묻기 전에 목록을 기다리는 동안 다시 눌러도 확인 창은 하나: 같은 일을 묻는 중이면 둘째 부름은 취소로 돌려줘요
const askingNow = new Set();
async function askOnce(what, run) {
  if (askingNow.has(what)) return false;
  askingNow.add(what);
  try { return await run(); } finally { askingNow.delete(what); }
}

// 업데이트하기 전에 내 AI 가 하던 일을 보여 주고 고르게 합니다. 일이 없으면 묻지 않습니다. → 'go' | 'cancel'
// (⌘Q 로 끌 때는 아래 confirmQuit 이 한 번만 묻습니다: 끝내기·취소.)
// 끝나면: 그때 일하던 방들의 일이 끝날 때까지 기다립니다. 멈추고: 바로 'go'(멈추고 기록을 남기는 것은 끄는 쪽에서 합니다).
// 개발 실행의 확인용: ROOM_TEST_QUIT=wait·stop·cancel 이면 그것을 고른 것으로 칩니다.
// 화면의 남은 것(쓰다 만 대화상자 글)과 실행 중인 터미널도 함께 보여 줍니다(사라지므로).
let quitNow = null; // "끝나면 업데이트"로 기다리는 중에 [지금 업데이트]·신호면('now') 기다리지 않고 바로 멈추고, 'cancel'(알림 줄의 취소·⌘Q 로 끄기)이면 그만둡니다
let busyAsk = null; // 떠 있는 끄기 확인 창을 닫는 장치(신호로 끌 때 닫음)
// "끝나면 종료·업데이트"로 기다리는 중: 화면이 위쪽 알림 줄로 늘 보이고 [지금 끄기·업데이트] [취소]를 받습니다(app:quitWait).
let quitWait = null;
function setQuitWait(wait) {
  quitWait = wait;
  send('app:quitWait', wait);
}
// 화면이 알려 준 남은 것(창마다, ui:dirty)과 메인이 센 실행 중인 터미널. owner 를 주면 그 창 것만 셉니다.
const dirtyBy = new Map();
function leftovers(owner = null) {
  const shown = [...dirtyBy].filter(([contents]) => !contents.isDestroyed() && (!owner || contents === owner)).map(([, left]) => left);
  return addLeftovers(shown, [...terminals.values()].filter((entry) => (!owner || entry.owner === owner) && terminalBusy(entry)).length);
}
// 업데이트를 묻는 중(목록을 기다리거나 창이 떠 있음)의 { stop: 그 창을 취소로 닫는 장치, done: 닫힌 뒤 }. ⌘Q·Dock 종료·재시동이 오면 닫고 끄기로 이어 가요
let updateAsk = null;
async function askBusy(action, { plainConfirm = '' } = {}) {
  if (updateAsk || quitNow || quitChecking) return 'cancel'; // 이미 묻거나 기다리는 중(끄기 창이 떠 있을 때도)
  const stop = new AbortController(), run = askBusyOnce(action, plainConfirm, stop.signal);
  const mine = updateAsk = { stop, done: run.then(() => {}, () => {}) };
  try { return await run; } finally { if (updateAsk === mine) updateAsk = null; }
}
async function askBusyOnce(action, plainConfirm, signal) {
  const all = await Promise.race([orchestrator.busyNow(), new Promise((r) => { signal.addEventListener('abort', () => r(null), { once: true }); })]);
  if (!all || signal.aborted || quitDecided) return 'cancel'; // 기다리는 사이 끄기를 누름
  const busy = all.filter((b) => !comesBack(b));
  const left = leftovers();
  // 일이 없으면 묻지 않습니다. 다만 화면이 "일하는 중"이라 자기 확인 창을 건너뛰고 보낸 업데이트면 평범한 확인을 대신 합니다.
  // 내 AI 는 쉬어도 끄면 사라질 것이 있으면 그것을 보이고 묻습니다.
  if (!busy.length && hasLeftovers(left)) {
    if (devEnv('ROOM_TEST_QUIT')) return devEnv('ROOM_TEST_QUIT') === 'cancel' ? 'cancel' : 'go';
    const text = leftoverQuitText(left, action);
    const opts = { type: 'warning', message: text.message, detail: text.detail, buttons: text.buttons, defaultId: 0, cancelId: 1, noLink: true, signal };
    return (askWindow() ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)).response === 0 && !signal.aborted ? 'go' : 'cancel';
  }
  if (!busy.length) return plainConfirm && (!(await confirmBox({ message: plainConfirm, signal })).ok || signal.aborted) ? 'cancel' : 'go';
  const text = busyQuitText(busy, action, left);
  let pick = { wait: 0, stop: 1, cancel: 2 }[devEnv('ROOM_TEST_QUIT')];
  if (pick === undefined) {
    const opts = { type: 'warning', message: text.message, detail: text.detail, buttons: text.buttons, defaultId: 0, cancelId: 2, noLink: true, signal };
    pick = (askWindow() ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)).response;
  }
  if (pick === 2 || signal.aborted) return 'cancel';
  updateAsk = null; // 여기부터는 물은 뒤예요. "끝나면 업데이트"로 기다리는 동안의 ⌘Q 는 끄기 창이 물어요
  if (pick === 0) {
    // 기다리는 동안 위쪽 알림 줄로 보입니다. [지금 …]이나 ⌘Q·신호면 기다리지 않고 멈춘 뒤 하고, [취소]면 그만둡니다.
    setQuitWait({ action, text: text.waiting });
    const how = await Promise.race([orchestrator.whenIdle(busy).then(() => 'idle'), new Promise((ok) => { quitNow = (v = 'now') => ok(v); })]);
    quitNow = null;
    setQuitWait(null);
    if (how === 'cancel') return 'cancel';
    if (how === 'now') pick = 1;
  }
  // 업데이트는 받고 설치하는 동안 몇 분 걸리므로, "멈추고 업데이트"면 지금 멈춥니다(끄기는 끄는 쪽에서 바로 멈춤).
  if (pick === 1 && action === 'update') await orchestrator.stopForQuit();
  return 'go';
}
const reopen = createReopen(app); // [앱 다시 열기]: 꺼진 뒤 다시 켜요
let quitReady = false; // 내 AI 의 일을 확인하고 정리했으니 그대로 끕니다
let quitChecking = false; // 확인 창이 떠 있거나 끝나기를 기다리는 중(⌘Q 를 또 눌러도 두 번 묻지 않음)
let quitDecided = false; // 이미 정해진 끄기(업데이트로 다시 열기, 신호): 묻지 않고 멈춘 뒤 끕니다
let updateAsking = false;

let win = null;
const roomWindows = new Map();
const terminals = new Map();
const terminalWindowGeneration = new WeakMap();
let terminalGeneration = 0;
// reason·roomName·dm: 메인이 스스로 닫은 까닭(room_access: 채널·다이렉트 메시지에 접근할 수 없음)과 그 이름·종류(dm, 모르면 null). 화면은 이것으로 알리고 탭을 끝난 탭으로 남깁니다.
function closeTerminal(entry, { notify = true, reason = '', roomName = '', dm = null } = {}) {
  if (!terminals.delete(entry.id)) return;
  if (notify && !entry.owner.isDestroyed()) entry.owner.send('terminal:removed', { id: entry.id, ...(reason ? { reason, roomName, dm } : {}) });
  if (entry.child && !entry.exited) entry.child.kill();
  else void entry.finish();
}
function closeTerminals(options) {
  terminalGeneration++;
  for (const entry of terminals.values()) {
    if (entry.sid) orchestrator.releaseSession(entry.holder, entry.ai, entry.sid);
    closeTerminal(entry, options);
  }
}
const primaryNavigation = new PrimaryNavigation();
const viewedRooms = new Map();
const reviewDrafts = new ReviewDraftMemory();
// 확인 대기인 답 줄에 주 창의 고친 글을 붙여요(폰 기록·알림이 Mac 에서 고치던 글과 그 표를 함께 받게, remoteWork.mjs draft·base)
const withReviewDraft = (scope, e) => { const d = e?.type === 'answer' && reviewDrafts.main.get(scope)?.get(e.id); return d ? { ...e, reviewDraft: d } : e; };
// 고친 글이 바뀌면 그 방을 보는 폰에 그 답 줄을 다시 보내요(Mac 은 글자마다 저장해 잠깐 모아서)
const reviewPushes = new Map();
const pushReviewDraft = (roomId, entryId) => {
  const k = `${roomId}:${entryId}`;
  clearTimeout(reviewPushes.get(k));
  reviewPushes.set(k, setTimeout(() => { reviewPushes.delete(k); const e = orchestrator.me && readLog(roomId).find((x) => x.id === entryId); if (e) remoteAi.entry(roomId, withReviewDraft(roomId, e)); }, 400));
};
const appWindows = () => [win, ...roomWindows.values()].filter(w => w && !w.isDestroyed());
const windowRoom = (contents) => [...roomWindows].find(([, w]) => !w.isDestroyed() && w.webContents === contents)?.[0] || null;
// 앱이 스스로 닫는 창(로그아웃·방 삭제·방 나감): 창 닫기 전 확인(남은 것)을 묻지 않습니다.
const closingByApp = new WeakSet();
function closeRoomWindows() {
  closeTerminals();
  acpPool.closeAll(); // 로그아웃: 띄워 둔 ACP 에이전트 프로세스도 닫음
  for (const w of [...roomWindows.values()]) if (!w.isDestroyed()) { closingByApp.add(w); w.close(); }
}
// 방 하나의 별도 창을 닫습니다(삭제된 방·내가 나간 방: roomPurge.mjs 의 popoutToClose).
function closeRoomWindow(roomId) {
  reviewDrafts.drop(roomId);
  // 그 채널에서 연 터미널도 끝냅니다. 화면이 안내 없이 탭을 지우지 않게 까닭과 채널 이름을 함께 보냅니다.
  const roomName = stripBidi(search.rooms.get(roomId)?.title || '').slice(0, 200);
  const dm = orchestrator.roomDm(roomId);
  for (const entry of terminals.values()) if (entry.scope === roomId) closeTerminal(entry, { reason: 'room_access', roomName, dm });
  const w = roomWindows.get(roomId);
  if (w && !w.isDestroyed()) { closingByApp.add(w); w.close(); }
}
const roomAccessChecks = new Map();
function verifyOpenRoomAccess(joined) {
  if (!orchestrator.me || !conn.connected) return;
  const members = joined && new Set(joined);
  // 주 창이 보고 있는 방(viewedRooms)도 확인합니다. 워크스페이스가 삭제되면 그 방은 주 창에서도 닫혀야 합니다(보내면 실패하므로).
  const ids = new Set([...roomWindows.keys(), ...[...viewedRooms.values()].filter(Number.isSafeInteger), ...[...terminals.values()].map(entry => entry.scope).filter(Number.isSafeInteger), ...orchestrator.workRoomIds(), ...reviewDrafts.main.keys(), ...reviewDrafts.popouts.keys()]);
  const epoch = orchestrator.epoch;
  for (const roomId of ids) {
    if (members?.has(roomId)) continue;
    const check = {};
    roomAccessChecks.set(roomId, check);
    conn.api('GET', `/api/rooms/${roomId}?limit=1`).catch(error => {
      if (accessVerdict(error, { current: roomAccessChecks.get(roomId) === check && epoch === orchestrator.epoch, connected: conn.connected }) !== 'lost') return;
      orchestrator.revokeRoomAccess(roomId);
      closeRoomWindow(roomId);
      noteLeftRoom(roomId);
      send('server:event', { type: 'room.accessLost', roomId });
    }).finally(() => { if (roomAccessChecks.get(roomId) === check) roomAccessChecks.delete(roomId); });
  }
}
const conn = new Connection();
// 이 Mac 의 이름(서버의 기기 목록과 폰의 "내 Mac" 목록에 보임). 끝의 .local 은 뺍니다.
const macName = () => (hostname() || 'Mac').replace(/\.local$/i, '').slice(0, 60);
conn.configure({ device: macName() });
// 사람에게 보이는 이 Mac 이름(PH-023): 설정 › 로그인한 기기에서 바꾼 이름(서버 label), 없으면 자동 이름(macName). macName 은 서버에 알리는 기기 값·나가는 글 검사에 그대로 써요.
let macLabel = '';
let macLabelGen = 0; // 로그아웃·계정 바뀜마다 올려 옛 계정의 늦은 답이 새 계정의 이름을 덮지 않게
const macShownName = () => macLabel || macName();
const refreshMacLabel = () => {
  const gen = macLabelGen;
  return conn.api('GET', '/api/me/devices').then((r) => { if (gen === macLabelGen) macLabel = String(r?.devices?.find((d) => d.current)?.device || '').slice(0, 60); }, () => {});
};
// 로그아웃·계정 전환·세션 끝: 그 계정에서 붙인 이 Mac 이름을 잊어요(다음 계정의 서비스 봇·작업 흐름에 옛 이름이 가지 않게, 감사 참고7)
const forgetMacLabel = () => { macLabelGen += 1; macLabel = ''; };
let presence = null; // 이 Mac 을 쓰고 있는지 살피는 것(앱이 준비되면 시작)
const pendingApprovals = new Map();
const approvalFiles = new ApprovalFiles({ open: (file) => shell.openPath(file) }); // 너무 긴 요청의 내용 전체([파일로 열어 보기])
sweepApprovalFiles(); // 지난번에 갑자기 꺼져 남은 것(명령에 비밀값이 있을 수 있음). 지금 켜져 있는 다른 앱의 것은 둬요
let approvalSeq = 1;
// 홈 세션 제목(폰 알림·Mac 알림·다시 켠 창의 탭이 같이 씀), 모르면 ''
function soloSessionTitle(key) { return orchestrator.solo?.titleOf(key) || ''; }
// 내 에이전트 세션의 폰 알림(agentPush.mjs): 홈 세션의 끝남·나를 기다림을 서버에 알리면 서버가 내 폰으로 보내요.
// 로그인했을 때만, 세션 키·플랫폼·세션 제목·상태만 보내요(답·명령·출력·경로는 보내지 않음). 읽었거나 답했거나 이 Mac 창이 앞이면 보내지 않아요.
const agentPush = new AgentPush({
  send: (body) => (orchestrator.me ? conn.api('POST', '/api/me/agent-push', body, { timeout: 10000 }) : Promise.resolve(null)),
  isSolo,
  aiOf: (key) => parseSolo(key)?.ai || '',
  nameOf: platformName,
  titleOf: soloSessionTitle,
  focused: () => !!BrowserWindow.getFocusedWindow(),
  unreadOf: (key) => soloStore.get(key)?.unreadReply,
  pending: (id) => pendingApprovals.has(id),
  log: (where, e) => appLog.info('push', where, e),
});

function showPrimaryWindow() {
  if (!win || win.isDestroyed()) createWindow();
  win.show();
  win.focus();
  return win;
}
const MAIN_ONLY_COMMANDS = new Set(['home', 'newRoom', 'newDm', 'replaySetup']);
function send(channel, payload) {
  if (channel === 'ui:openRoom' || channel === 'ui:openSolo' || channel === 'ui:openSpace') {
    primaryNavigation.send(channel, payload);
    return;
  }
  if (channel === 'menu:command') {
    const focused = BrowserWindow.getFocusedWindow() || win;
    // 홈·새 채널은 주 창의 일입니다. 별도 창에서 누르면 주 창을 앞으로 가져와 거기서 합니다(별도 창이 다른 채널로 바뀌지 않게).
    if (MAIN_ONLY_COMMANDS.has(payload) && focused && !focused.isDestroyed() && windowRoom(focused.webContents)) {
      showPrimaryWindow();
      primaryNavigation.send(channel, payload);
      return;
    }
    if (focused && !focused.isDestroyed()) focused.webContents.send(channel, payload);
    return;
  }
  for (const target of appWindows()) target.webContents.send(channel, payload);
}

// 권한 확인: 담당자 본인 화면에만 띄우고 답을 기다립니다.
// 창이 닫혀 있어도 요청을 잃지 않게 보관하고, 창이 열리면 다시 보여 줍니다.
// 기한은 없어요: 사람이 답하거나, 그 차례를 멈추거나(중지·로그아웃·채널 정리·앱 종료) 할 때까지 기다려요(Claude Code·Codex 앱처럼 나중에 답해도 이어 감).
// 끝난 까닭(approval:cancel 의 reason): abort(중지·로그아웃·채널 정리·앱 종료) · answered(답함). 기한이 없어 timeout 은 더 만들지 않아요(옛 판의 값).
const CANCEL_REASON = { abort: 'abort', user: 'answered' };
function sendApproval(item, pending, how = 'user', ended = {}) {
  // 같은 사용자의 폰에도 알립니다(원격 내 AI). 폰에서 답하면 아래 대기 목록에서 빠지므로 Mac 의 같은 카드도 닫힙니다(먼저 온 답 하나만).
  try { remoteAi.approval(item, pending, how); } catch (e) { appLog.warn('remote', '폰에 승인 요청을 알리지 못했어요', e); } // hangul-ok: log
  const channel = pending ? 'approval:request' : 'approval:cancel';
  const shown = appWindows().map((target) => [target.webContents, target === win ? item : windowApproval(item, windowRoom(target.webContents))]);
  const keeper = draftKeeper(shown.filter(([, scoped]) => scoped === item).map(([contents]) => contents), ended);
  for (const [contents, scoped] of shown) {
    if (scoped) contents.send(channel, pending ? scoped : { id: item.id, reason: CANCEL_REASON[how] || 'answered', drop: contents !== keeper }); // drop: 쓰던 글을 입력칸에 돌려놓지 않음
  }
}
/** 고른 모델·생각 강도·승인 방식을 도는 것에 닿게 하고, 떠 있는 계획 카드가 말하는 방식도 맞춰요. scope: 고른 대화(aiOptionScope), 범위 없는 저장이면 null */
function applyPicked(ai, scope) {
  const refresh = () => refreshPlans(pendingApprovals.values(), (item) => sendApproval(item, true));
  const applied = orchestrator.applyOptions(ai, refresh, scope?.key || (scope?.use !== 'bot' && scope?.roomId) || null); // Claude 는 실제로 바뀐 뒤에야 그 방식을 내놓아요
  refresh();
  return applied;
}
function openApprovalRequest(item) {
  showPrimaryWindow();
  if (isSolo(item.roomId)) send('ui:openSolo', { key: item.roomId, requestId: item.id });
  else if (item.roomId) send('ui:openRoom', { roomId: item.roomId, ai: true, requestId: item.id });
}
// 에이전트 작업 알림의 이름: 홈 세션 이름, 없으면 "에이전트 작업". 플랫폼 이름은 넣지 않아요(2026-12-21 소유자 결정, 폰 알림과 같게).
const soloNotifyName = (scope) => stripBidi(soloSessionTitle(scope)).replace(/\s+/g, ' ').trim().slice(0, 60) || t('desktop.notify.agentTask');
// 알림 제목: 홈 대화는 세션 이름을 앞에 둡니다("배포 점검 · 확인을 기다려요"). 채널은 지금처럼 '내 AI'.
function notifyWho(scope, what, channelTitle) {
  return isSolo(scope) ? t('desktop.notify.withWho', { who: soloNotifyName(scope), what }) : channelTitle;
}
// 승인·질문 알림의 본문: 채널은 "채널 이름 · 내용", 홈 대화는 제목에 세션 이름이 있으니 내용만(roomTitle 은 "에이전트 · 세션 이름").
const notifyBody = (item, rest) => (isSolo(item.roomId) ? rest : `${item.roomTitle} · ${rest}`);
function waitForApproval(item, req, title, body) {
  const { id } = item;
  const { signal } = req;
  if (signal?.aborted) return Promise.resolve({ answer: 'deny', how: 'abort' });
  return new Promise((resolve) => {
    // 실행부가 계획 카드 대신 보낸 말을 고칠 점으로 받아 닫은 것(PLAN_FEEDBACK)은 멈춤이 아니라 [계속 계획]이에요(how 'feedback', 칸은 "계속 계획하기로 했어요").
    const abort = () => finish('deny', approvalAbortHow(signal));
    const finish = (answer, how = 'user', dest = '') => {
      const ended = pendingApprovals.get(id);
      if (!pendingApprovals.delete(id)) return;
      signal?.removeEventListener('abort', abort);
      sendApproval(item, false, how, ended);
      agentPush.seen(item.roomId); // 폰에 알렸으면 미뤄 둔 알림을 지움
      resolve({ answer, how, dest });
    };
    pendingApprovals.set(id, { item, finish, req });
    signal?.addEventListener('abort', abort, { once: true });
    // 진행 중인 도구의 승인 카드를 요청과 같은 번호로 먼저 그립니다.
    try { req.onRequest?.(item); } catch {}
    if (!pendingApprovals.has(id)) return;
    if (!win || win.isDestroyed()) showPrimaryWindow();
    sendApproval(item, true);
    agentPush.needs(item); // 홈 세션이면 잠시 뒤에도 기다릴 때 폰 알림
    // 승인 요청은 답할 때까지 그 차례가 멈춰 있으므로 알림 받는 시간 밖이어도 알립니다(알림 끄기·방해 금지만 따름, notifyRules.mjs osNotifyAllowed).
    if ((!win || !win.isFocused()) && notifySupported() && !osNotifyOff({ approval: true })) {
      const n = new Notification({ title, body });
      n.on('click', () => openApprovalRequest(item));
      n.show();
    }
  });
}
// 승인·질문·입력 카드가 나온 방의 종류(카드 글의 "채널"/"다이렉트 메시지", core/roomTerms.mjs). 에이전트 작업(문자열 범위)이거나 모르면 null.
const approvalDm = (req) => (typeof req.dm === 'boolean' ? req.dm : typeof req.roomId === 'number' ? roomStates.get(req.roomId)?.dm ?? null : null);
// 카드·띠에 보일 온 곳의 이름: 에이전트 작업은 목록과 같은 지금 이름(처음 보낸 글로 지은 이름이 아님), 모르면 받은 이름
const askTitleOf = (req) => stripBidi((isSolo(req.roomId) && soloSessionTitle(req.roomId)) || req.roomTitle).slice(0, 200);
async function askApproval(req) {
  const id = approvalSeq++;
  // 허용할 내용을 빠짐없이: 명령·실행 조건·파일·나머지 값을 칸(parts)으로 나눠 싣고, 글자 방향을 뒤집거나 폭이 없는 글자는 눈에 보이게 바꿔요(approvalParts.mjs)
  // 계획 승인 카드는 계획 전체를 보여야 승인할 수 있어, 계획 글의 상한(PLAN_MAX, 200KB)까지 싣습니다.
  const { full, shown } = askShown(req, req.kind === 'plan' ? { limit: PLAN_MAX } : {});
  const item = {
    id, roomId: req.roomId, roomTitle: askTitleOf(req), dm: approvalDm(req), ai: req.ai, tool: showUnseen(req.tool).slice(0, 200), server: req.server ? stripBidi(req.server).slice(0, 200) : undefined, kind: req.kind,
    ...shown, outside: !!req.outside, cwd: req.cwd, reason: req.reason ? showUnseen(req.reason).slice(0, 2000) : undefined,
    // 누구의 일인지: 내 요청(chat)인지, 누가 보낸 질문을 조사하는 중(question)인지. 질문 조사에서는 "계속 허용"을 받지 않습니다.
    // brief: 내 채널의 기준 문서 조사(내 일이지만 링크·지침 같은 채널 글을 읽다 나온 요청)
    context: req.context?.kind === 'question' || req.context?.kind === 'brief' ? { kind: req.context.kind, asker: stripBidi(req.context.asker || '').slice(0, 120) } : { kind: 'chat' },
    // 기한이 없어 expiresAt·waitMin 은 싣지 않아요(화면·폰은 값이 없으면 남은 시간을 보이지 않음). 만든 시각은 "3분 전" 표시에 써요(폰의 내 확인 필요).
    createdAt: new Date().toISOString(),
    noRemember: !!req.noRemember, ...(typeof req.request === 'string' ? { request: req.request.slice(0, 20) } : {}), // request: Codex 가 무엇을 묻는지(더 넓은 권한·접속·터미널에 넣을 글자)
    ...(req.ruleOnly ? { ruleOnly: true } : {}), // 똑같은 요청·도구 단위로는 기억하지 않고 플랫폼이 준 규칙(브라우저의 사이트)만 고를 수 있음
    // 한 번만 허락할 수 없는 요청(ACP 가 계속 허락만 줌): 카드의 주 단추가 [계속 허락]이 돼요. change: 지우기·옮기기(제목이 고치기와 달라요)
    ...(req.onceMissing ? { onceMissing: true } : {}), ...(['delete', 'move'].includes(req.change) ? { change: req.change } : {}),
    // 서비스 봇 실행의 확인(serviceBots/runner.mjs, 설계안 7.7): 어느 봇·어느 실행인지(내 차례·폰의 "서비스 봇" 항목, 기한 없음)
    ...(req.svcBot && typeof req.svcBot === 'object' ? { svcBot: { botId: Number(req.svcBot.botId) || 0, botName: stripBidi(String(req.svcBot.botName || '')).slice(0, 60), runId: Number(req.svcBot.runId) || 0, askId: Number(req.svcBot.askId) || 0, ...(typeof req.svcBot.waitId === 'string' ? { waitId: req.svcBot.waitId.slice(0, 40) } : {}), ...(req.svcBot.where ? { where: stripBidi(String(req.svcBot.where)).slice(0, 200) } : {}) } } : {}),
    // 서비스 봇 확인의 나눈 글(재검토 N6): 앱이 꺼낸 대상·앱이 붙인 까닭·에이전트가 적은 까닭. 가운데 창이 봇 카드와 같은 차례로 그려요(화면은 shownText 로 제어 문자를 빼고 자름).
    ...(req.svcBot && typeof req.svcBot === 'object' && (req.why !== undefined || req.agentReason !== undefined) ? { target: stripBidi(String(req.target ?? '')).slice(0, 2000), why: stripBidi(String(req.why ?? '')).slice(0, 2000), agentReason: stripBidi(String(req.agentReason ?? '')).slice(0, 2000) } : {}),
    // 다른 사람이 봇을 부른 일이면 그 사람이 쓴 글 그대로(정함 142). 봇이 옮긴 말(agentReason·detail)과 따로 보여요
    ...(req.svcBot && req.said?.text ? { said: { who: stripBidi(String(req.said.who || '')).slice(0, 80), text: showUnseen(req.said.text), ...(req.said.cut ? { cut: true } : {}) } } : {}),
    ...(req.kind === 'svcSettings' ? { settingsCheck: req.settingsCheck === 'changed' ? 'changed' : 'new' } : {}), // 봇 설정 확인: 제목을 사실대로 고름
    // 남의 글 확인 카드(3a-2): 할 일 제목·플랫폼(카드에 보일 것만)
    ...(req.kind === 'flowForeign' && req.flow && typeof req.flow === 'object' ? { flow: { title: stripBidi(String(req.flow.title || '')).slice(0, 200), platform: String(req.flow.platform || '').slice(0, 40), askMode: String(req.flow.askMode ?? '').slice(0, 40), foreign: req.flow.foreign === 'external' ? 'external' : 'members', ...(req.flow.handoff === true ? { handoff: true } : {}) } } : {}),
    // 계속 승인 체크 상자의 글(엔진마다 기억하는 범위가 다름. 예: MCP 도구는 입력이 달라도 이 세션 동안 그 도구를 허용)
    ...(req.rememberLabel ? { rememberLabel: stripBidi(String(req.rememberLabel)).slice(0, 80), rememberTip: stripBidi(String(req.rememberTip || '')).slice(0, 200) || undefined } : {}),
    // 계획 승인 카드의 "승인한 뒤" 선택지(planChoices.mjs)
    ...(req.kind === 'plan' && planChoicesOf(req).length ? { planChoices: planChoicesOf(req) } : {}),
    // "다시 묻지 않기"(엔진이 준 규칙 제안, ai/permissionRules.mjs): 보일 글과 고를 수 있는 저장 위치만 화면에 넘깁니다. 질문 조사·폴더 밖 읽기에는 없음. 범위를 다 적지 못하는 규칙은 싣지 않아요(ruleShown).
    ...(req.rule && ruleShown(req.rule) && !req.noRemember && !req.outside && typeof req.onRule === 'function' ? { rule: { label: String(req.rule.label), raw: showUnseen(req.rule.raw || '').slice(0, 500), ...(req.rule.by ? { by: stripBidi(req.rule.by).slice(0, 60) } : {}), dests: (req.rule.dests || []).filter((d) => Object.hasOwn(DEST_LABEL, d)), dest: Object.hasOwn(DEST_LABEL, req.rule.dest) ? req.rule.dest : '' } } : {}),
  };
  const botTitle = item.svcBot ? t('desktop.notify.svcAskTitle', { bot: item.svcBot.botName || t('desktop.notify.svcFallback') }) : '';
  if (item.truncated) approvalFiles.keep(id, full);
  const { answer, how, dest } = await waitForApproval(item, req, botTitle || notifyWho(item.roomId, t('desktop.notify.approvalWait'), t('desktop.notify.approvalWaitArea')), botTitle ? `${item.roomTitle} · ${approvalNote(item)}` : notifyBody(item, approvalNote(item)));
  approvalFiles.drop(id);
  const fixed = (answer === 'room' && (item.noRemember || item.ruleOnly || item.outside)) || (answer === 'rule' && !item.rule) ? 'once' : answer;
  const final = (item.truncated || item.blank) && fixed !== 'deny' ? 'deny' : fixed; // 다 보이지 못했거나 무엇을 하는지 모르는 요청은 승인할 수 없어요
  try { req.onSettled?.(how, { blocked: final !== fixed }); } catch {} // blocked: 사람은 허용했는데 앱이 막음(사람의 거절이 아니에요)
  if (final === 'rule') { try { req.onRule(dest); } catch (e) { appLog.warn('approval', '다시 묻지 않기를 넘기지 못했어요', e); } } // hangul-ok: log
  return final;
}
// 내 AI 가 되묻는 선택지(Claude 의 AskUserQuestion, Codex 의 requestUserInput). 승인 창과 같은 줄에 세웁니다.
// 답은 { 질문 id: 고른 보기나 직접 쓴 글 } 이고, 닫거나 차례가 멈추면 null 입니다. 권한을 주는 답이 아니라 글자뿐입니다.
async function askChoice(req) {
  const id = approvalSeq++;
  const questions = (Array.isArray(req.questions) ? req.questions : []).slice(0, 20).map((q) => ({
    id: String(q.id ?? q.question ?? '').slice(0, 2000), header: stripBidi(q.header || '').slice(0, 60), question: stripBidi(q.question || '').slice(0, 2000), multi: !!q.multiSelect, ...(q.own === false ? { own: false } : {}), // own: 직접 쓴 답을 받을 자리가 없는 에이전트면 입력칸을 두지 않아요
    options: (Array.isArray(q.options) ? q.options : []).slice(0, 30).map((o) => ({ label: stripBidi(o?.label || '').slice(0, 200), description: stripBidi(o?.description || '').slice(0, 500), ...(typeof o?.preview === 'string' && o.preview.trim() ? { preview: stripBidi(o.preview).slice(0, 4000) } : {}) })).filter((o) => o.label),
  })).filter((q) => q.id && q.question);
  if (!questions.length) return null;
  const item = { id, choice: true, createdAt: new Date().toISOString(), roomId: req.roomId, roomTitle: askTitleOf(req), dm: approvalDm(req), ai: req.ai, questions };
  const { answer } = await waitForApproval(item, req, notifyWho(item.roomId, t('desktop.notify.askWait'), t('desktop.notify.askWaitArea')), notifyBody(item, questions[0].question.slice(0, 80)));
  return answer && typeof answer === 'object' ? answer : null;
}
// MCP 서버가 묻는 입력 폼(#19, MCP elicitation). 승인 카드와 같은 자리(내 AI 말풍선·승인 창 줄)에 작은 폼으로 보입니다.
// 칸은 요청 스키마를 ai/elicit.mjs 로 바꾼 것만(글·숫자·불리언·선택), 모르는 칸이 있으면 묻지 않고 거절합니다. 주소를 여는 요청(url)은 칸 없이 주소를 보이고, [열기]를 누르면 기본 브라우저로 엽니다.
// 답은 { action: 'accept', content } 또는 { action: 'decline' } 이고, 닫거나 차례가 멈추면 거절입니다. 보내기는 사람이 실제로 눌렀을 때만 받습니다.
async function askForm(req) {
  const r = req?.request || {};
  const ask = elicitAsk(r);
  if (!ask) return { action: 'decline' };
  const id = approvalSeq++;
  const server = stripBidi(r.serverName || 'MCP').slice(0, 200);
  const item = { id, form: true, createdAt: new Date().toISOString(), roomId: req.roomId, roomTitle: askTitleOf(req), dm: approvalDm(req), ai: req.ai, server, tool: createI18n('ko').t('desktop.notify.formTool', { server }), summary: stripBidi(r.title || r.displayName || '').slice(0, 200), message: stripBidi(r.message || '').slice(0, 4000), fields: ask.fields || [], ...(ask.url ? { url: ask.url, host: ask.host } : {}) };
  const { answer } = await waitForApproval(item, req, t('desktop.notify.formWaitArea'), `${item.roomTitle} · ${item.url ? approvalNote(item) : t('desktop.notify.formTool', { server })}`);
  return answer?.action === 'accept' && answer.content && typeof answer.content === 'object' ? { action: 'accept', content: answer.content } : { action: 'decline' };
}
// 로그아웃·종료로 닫는 승인은 사람이 거절한 것이 아니라 멈춘 것(abort)으로 끝냅니다(기록에 "멈춰서 답하지 않음").
function denyAllApprovals() {
  for (const { finish } of [...pendingApprovals.values()]) finish('deny', 'abort');
}

// 이 Mac(이 앱 설치본)을 가리키는 번호: 같은 계정으로 앱을 여러 개 켰을 때 질문을 한 곳만 맡게 하는 데 씁니다.
if (!store.get('deviceId')) store.set('deviceId', randomUUID());
// 바꾼 기기 이름을 이어받는 설치 번호(감사 P2-2): 로그인할 때만 서버에 보내고(서버는 SHA-256만 둠) 다른 곳에는 싣지 않아요.
// deviceId 는 서비스 봇의 실행 Mac 등으로 같은 계정에 보이는 값이라 따로 만들어요. 같은 이름의 남의 로그인이 내가 붙인 이름을 얻지 못하게.
// 서버 주소(origin)마다 따로 만들어 installTags 에 둬요(감사 참고 B, 서버끼리 같은 설치를 이어 보지 못하게. account.mjs installTag).
const installTags = () => { const all = store.get('installTags'); return all && typeof all === 'object' && !Array.isArray(all) ? all : {}; };
const installTagNow = () => account.installTag((origin) => (Object.hasOwn(installTags(), origin) ? installTags()[origin] : ''), (origin, tag) => store.set('installTags', { ...installTags(), [origin]: tag }), store.get('serverUrl'));
// 설치 번호와 함께 이 Mac 의 옛 로그인의 해시를 보내요: 서버가 내 기기 목록에서 이 Mac 의 옛 줄만 치우게
const endsHere = ownEnds(store, app.getPath('userData'), () => [{ serverUrl: store.get('serverUrl'), token: store.raw('token') }, ...accounts.kept(), ...held.list(), ...(store.raw('left') || []), ...cleared.list()]);
const INSTALL_PATHS = new Set(['/api/login', '/api/password/reset-finish', '/api/password/recovery/finish']);
const withInstall = (path, body) => (INSTALL_PATHS.has(path) && body && typeof body === 'object' ? { ...body, install: installTagNow(), ends: endsHere(store.get('serverUrl')) } : body);
// 질문의 첨부는 앱 전용 폴더(userData/attachments/<질문 번호>/)에만 내려받고, 조사가 끝나면 지웁니다.
// 종단간 암호화의 열쇠 보관소: 내 개인 열쇠와 공간·방 열쇠를 로그인해 있는 동안 메모리에 둡니다(로그아웃·만료 때 지움).
// 화면(렌더러)에는 열쇠를 넘기지 않습니다.
const vault = new KeyVault({ api: (method, path, body) => conn.api(method, path, body) });
vault.on('problem', (e) => appLog.warn('keys', `열쇠를 맞추지 못했어요 (${e?.code || ''})`, e)); // hangul-ok: log
// 서버 답을 믿을 수 없어 맞추기를 멈춘 중인지(keys.mjs 'held'): 화면 맨 위 띠로 알리고 ↻ 로 다시 맞춰요(keys:resync).
vault.on('held', (on) => send('keys:held', !!on));

// ---------- 열쇠를 건네기 전의 확인(사람이 승인해야 건네는 경우)
// 열쇠 보관소는 이 방의 열쇠를 건네받은 증거(믿는 구성원이 서명한 줄)가 없는 처음 보는 사람의 열쇠 요청을 자동으로 건네지 않고 여기로 묻습니다
// (keys.mjs 의 'ask'). 초대받은 사람은 초대한 사람의 서명 줄이 있어 묻지 않고 받습니다. 비밀번호를 새로 정한 사람은 묻지도 알리지도 않습니다.
// 질문은 메인 프로세스가 정하고(confirmBox), 승인은 사람이 직접 누른 입력일 때만 받습니다(ui:confirmAnswer).
// 이름·방 이름은 방 서버가 알려 준 값이라 안내용입니다(글자 방향을 뒤집는 문자는 지우고 길이를 자릅니다).
// 요청은 사람마다 한 번만 물어요(viewAsks.mjs). 설정 › 계정의 목록과 사이드의 배지도 같은 목록을 써요.
const viewAsks = new ViewAsks({
  pending: () => vault.pendingAsks(),
  answer: (id, decision) => vault.answer(id, decision),
  confirm: ({ message, person, signal, force }) => confirmBox({ message, person, signal, force, dismissable: true, approve: t('ui.approve'), reject: t('ui.reject') }),
  update: (signal, person) => confirmGate.update(signal, person),
  promote: (signal) => confirmGate.promote(signal),
  push: (list) => send('keys:asks', list),
  roomOf: (roomId) => roomStates.get(roomId),
});
vault.on('ask', (ask) => {
  // 개발 실행의 화면 확인용: ROOM_TEST_AUTO=deny 는 "거절", 그 밖의 값은 "건네주기"를 고른 것으로 칩니다.
  if (devEnv('ROOM_TEST_AUTO')) return void vault.answer(ask.id, devEnv('ROOM_TEST_AUTO') === 'deny' ? 'deny' : 'grant');
  viewAsks.add(ask);
});
vault.on('ask-cancelled', () => viewAsks.settle());
vault.on('changed', () => viewAsks.settle());
// 방 서버에 맡겨 둔 열쇠 기억이 풀리지 않거나, 이 Mac 에 둔 사본보다 과거로 돌아가 있음(지워짐·옛 값으로 되돌려짐):
// 조용히 받아들이지 않고, 사람이 정할 때까지 열쇠를 받지도 건네지도 않습니다.
// 묻는 창은 세션에 묶습니다: 로그아웃(endSession → forgetLocal)하면 창을 닫고, 답은 물었을 때의 계정(사용자·서버)이 지금과 같을 때만 씁니다.
let trustAsk = null; // { controller, userId, serverUrl }
const trustAccount = () => ({ userId: vault.me?.userId, serverUrl: store.get('serverUrl') });
vault.on('trust-broken', async (info = {}) => {
  // 왜 멈췄는지(missing: 서버에 없음, rollback: 이 Mac 이 확인한 번호보다 낮음, unreadable: 풀리지 않음)를 앱 로그에 남깁니다. 화면 문구는 그대로입니다.
  appLog.warn('keys', `열쇠 기억 확인이 필요해요: ${info.reason || ''}${info.local ? ' (이 Mac 사본과 다름)' : ''}`); // hangul-ok: log
  // 이 Mac 에 사본이 있어도 조용히 이어 가지 않고 사람이 정할 때까지 멈춥니다(취소하면 멈춘 채로 두고 다음 로그인에서 다시 묻습니다).
  if (trustAsk) return;
  const asked = { controller: new AbortController(), ...trustAccount() };
  trustAsk = asked;
  let answer = { ok: false };
  try {
    // 이 물음은 계정의 언어를 읽기 전에 와요. 언어가 정해진 뒤에 글을 만들어요(한국어 글에 영어 단추가 섞이지 않게, MR-14).
    for (let i = 0; i < 100 && orchestrator.me?.id !== asked.userId && !asked.controller.signal.aborted; i += 1) await new Promise((done) => setTimeout(done, 100));
    answer = await confirmBox({ ...trustBrokenText(info), signal: asked.controller.signal });
  } catch { /* 로그아웃으로 닫힘 */ } finally {
    if (trustAsk === asked) trustAsk = null;
  }
  if (answer.ok && !asked.controller.signal.aborted && trustAnswerApplies(asked, trustAccount())) vault.resetTrust();
});
// 열쇠 기억을 이 Mac 에도 둡니다(trustStore.mjs). 앱을 다시 켰을 때 방 서버의 기억이 지워졌거나 옛 값으로 되돌려졌는지 견주는 데 씁니다.
// 로그아웃해도 지우지 않고, "이 Mac 에서 내 자료 지우기"로만 지웁니다.
// macOS 키체인을 쓰지 않습니다(앱을 업데이트할 때마다 키체인 암호를 묻는 창이 뜨고, 거부하면 로그아웃됐음).
// 이 Mac 에 두는 열쇠는 나만 읽을 수 있는 파일(0600)에 둡니다. 예전에 키체인으로 잠가 둔 열쇠 파일은 창을 열기 전에 한 번 이 형식으로 옮깁니다
// (앱 준비 뒤, 아래 whenReady 에서. 풀지 못한 것만 지움).
const safeStorage = plainStorage();
const trustStore = new TrustStore({ dir: join(app.getPath('userData'), 'trust'), safeStorage });
// 내용 잠그기·풀기 계층: 화면과 내 AI 가 방 서버와 주고받는 내용은 모두 여기를 거칩니다(나갈 때 잠그고, 받을 때 풉니다).
// 이 Mac 에서 글 찾기(⌘K)에 쓰는 색인: 내용 계층이 푼 글을 받아 계정·서버별로 따로 두고, 디스크에는 나만 읽을 수 있는 0600 파일로 둡니다
// (searchIndex.mjs). 풀지 못한 글은 넣지 않습니다.
const search = new SearchIndex({ dir: join(app.getPath('userData'), 'search'), safeStorage });
// 이 Mac 의 대화 보관소(chatStore.mjs): 방 서버가 보관하는 대화의 사본입니다. 푼 글과 첨부를 여기에 두어 빨리 보여 주고 찾기에 쓰며,
// 서버에 본문이 없는 옛 글(서버가 대화를 보관하기 전에 내용이 지워진 글)은 여기에 받아 둔 내용으로 보여 줍니다.
// 로그아웃해도 지우지 않고, "이 Mac 에서 내 자료 지우기"로만 지웁니다(지워도 서버에 있는 대화는 다시 받습니다).
// 디스크에 쓰지 못하게 되면(디스크 가득 등) 화면 위 알림 줄로 알리고 그동안은 메모리에만 둡니다.
const chats = new ChatStore({
  dir: join(app.getPath('userData'), 'chats'), safeStorage,
  onState: (state) => {
    if (state.problem) appLog.warn('chats', `대화 보관소를 디스크에 두지 못하고 메모리에만 둬요 (${state.problem}${state.code ? ` ${state.code}` : ''})`); // hangul-ok: log
    else if (state.persistent) appLog.info('chats', '대화 보관소를 다시 디스크에 써요'); // hangul-ok: log
    send('store:state', state);
  },
});
// 찍은 위치를 빼지 못한 사진·동영상은 붙이는 때나 바로 보내는 때 한 번 물어요(content.mjs checkPlace).
const askPlace = async ({ names, attaching }) => (await confirmBox(attaching
  ? { message: `${t('core.content.placeAttachAsk', { n: names.length })}\n${placeNames(names)}`, approve: t('core.content.placeAttach') }
  : { message: `${t('core.content.placeLeft', { n: names.length })}\n${placeNames(names)}`, approve: t('core.content.placeSend') })).ok;
const videoShot = { thumb: (path, size) => nativeImage.createThumbnailFromPath(path, size), open: (png) => nativeImage.createFromBuffer(png) }; // 동영상의 첫 장면(videoLook.mjs)
// 에이전트에 붙인 동영상(이 Mac 의 앱 전용 폴더): 채널 글처럼 첫 장면과 길이 { p, s } 를 보여 주고, 보기 창에서 틀어요. 동영상이 아니거나 읽지 못하면 첫 장면은 null
const VIDEO_MIME = { mov: 'video/quicktime', webm: 'video/webm' };
let lookLine = Promise.resolve(); // 한 번에 하나씩(여러 동영상을 한꺼번에 그려도 메인 프로세스가 막히지 않게)
const agentLook = ({ path, name }, read = readFileSync) => {
  if (!videoFile({ name })) return Promise.resolve(null);
  const run = lookLine.then(async () => {
    const p = await firstScene(path, videoShot);
    return p && { p, s: movieSeconds(read(path)) };
  });
  lookLine = run.catch(() => {});
  return run;
};
const agentVideo = ({ path, name }) => {
  if (!videoFile({ name })) throw localError(t('main.app.fileCantPreviewed'));
  return { bytes: readFileSync(path), mime: VIDEO_MIME[String(name).split('.').pop().toLowerCase()] || 'video/mp4' };
};
const unasked = new WeakSet(); // 위치가 남았는데 물은 적이 없다고 적힌 내용: 뺀 것을 다시 읽어서는 남았는지 모를 수 있어 그대로 믿어요
const content = new Content({
  askPlace, cleanPlace: async (bytes) => { const now = await cleanPlace(bytes); return unasked.has(bytes) ? { ...now, left: true } : now; },
  videoLook: (file) => videoLook(file, { dir: previewTmp, ...videoShot }),
  store: chats,
  vault,
  liveNames: () => conn.health?.liveNames === true,
  api: (method, path, body) => conn.api(method, path, body),
  upload: (path, bytes, headers) => conn.upload(path, bytes, headers),
  download: (path) => conn.download(path),
  onMessages: (messages) => search.put(messages),
});
async function reconcileDeletedAuthors() {
  const health = conn.health;
  if (!health?.accountDeletionProofs || !vault.unlocked) return;
  const generation = vault.generation;
  await Promise.all([vault.sync(), search.ready]);
  if (generation !== vault.generation) return;
  const result = await content.reconcileDeletedAuthors(health.serverId, search.cachedAuthorIds());
  if (generation !== vault.generation) return;
  if (result.unverified?.length) {
    appLog.info('account', `삭제된 계정의 글을 확인하지 못한 작성자가 ${result.unverified.length}명 있어요(알림은 띄우지 않음)`); // hangul-ok: log
    send('server:event', { type: 'account.cache.unverified' });
  }
  if (!result.authors.length) return;
  await search.removeAuthors(result.authors);
  if (generation !== vault.generation) return;
  bookmarks.invalidate();
  send('server:event', { type: 'account.cache.removed', authors: result.authors });
}
// 찾기 색인의 이름 맞추기: 꺼져 있던 사이 바뀐 이름을 연결될 때마다 물어요(켜져 있는 동안은 member.changed 로).
async function refreshIndexNames() {
  if (conn.health?.liveNames !== true) return;
  const generation = vault.generation;
  await search.ready;
  // 새 이름으로 바꾸기 전에 지금까지의 이름을 기억해 둬요(그 이름으로 쓰던 글을 보낼 때 누구인지 알아보게)
  for (const [roomId, names] of search.names) content.rememberNames(roomId, names);
  const wanted = search.people();
  for (let i = 0; i < wanted.length && generation === vault.generation; i += 50) {
    const { rooms } = await conn.api('POST', '/api/names', { rooms: wanted.slice(i, i + 50) });
    if (generation !== vault.generation) return;
    for (const r of rooms || []) search.setNames(r.roomId, r.names);
  }
}
// 지난 글 채우기: 로그인한 뒤 뒤에서 천천히(요청 하나에 1초씩 쉬며) 내가 참여한 방의 지난 글을 받아 색인에 넣습니다(searchFill.mjs).
// 받은 글은 위의 내용 계층을 거치며 풀려 색인에 들어갑니다. 열쇠가 아직 없는 방은 열쇠가 온 뒤에 받습니다.
const searchFill = new SearchFill({
  index: search, request: (method, path) => content.request(method, path), roomReady: (roomId) => vault.roomState(roomId) === 'ready',
  // 새 서버는 한 쪽의 스레드 댓글을 한 번에 줘요(스레드마다 묻지 않게). 요청 하나가 여러 스레드를 받으니 4초씩 쉬어 1분에 서버가 하는 일을 예전과 비슷하게 둬요. 다시 붙은 뒤 첫 요청은 0~8초 흩뜨려 서버를 다시 켠 직후 몰리지 않게 해요.
  batchReplies: () => conn.health?.repliesBatch === true, batchGapMs: 4000, startJitterMs: 8000,
  // 방 목록을 온전히 받을 때마다: 사본은 있는데 목록에 없는 방을 방 서버에 따로 물어 "없는 방"(404 no_room)이라는 답을 받으면 표시해 두고,
  // 표시한 지 7일이 지나면 그 방의 사본을 지웁니다(roomPurge.mjs). 그 사이 다시 구성원이 되면 표시를 풉니다.
  // 홈 세션 목록도 이 목록으로 "채널에 묶인 세션"을 가립니다: 삭제됐거나 나간 채널에 남은 세션은 홈에서 이어 가거나 보관·삭제할 수 있습니다.
  onRooms: (ids) => {
    orchestrator.solo.setJoined(ids);
    sweepLeft(ids).catch((e) => appLog.warn('room', '빠진 방의 사본을 살피지 못했어요', e)); // hangul-ok: log
    verifyOpenRoomAccess(ids);
  },
});
// 앱을 다시 열어도 비밀번호를 다시 묻지 않게, 개인 열쇠를 앱 데이터 폴더의 나만 읽을 수 있는 0600 파일에 둡니다(keyStore.mjs).
const keyStore = new KeyStore({ file: join(app.getPath('userData'), 'session-key.bin'), safeStorage });
const seats = seatOwners(store, app.getPath('userData')); // 자료 폴더의 주인
const wipes = wipeNotes(store, app.getPath('userData')); // 지우다 꺼졌거나 지우지 못한 것
// 계정 전환: 이 Mac 에서 로그인한 계정들(store 'accounts': { id, base, serverUrl, userId, email, name, title, token, keep }). keep === false 는 "로그인 유지" 를 끈 계정(앱을 끌 때·켤 때 지움).
// 지금 계정을 세워 둘 때는 서버에서 로그아웃하지 않고, 개인 열쇠를 계정마다 따로 잠근 0600 파일에 둡니다(그 계정으로 돌아올 때 비밀번호 없이 이어 감).
// 대화 보관소·찾기 색인·내 AI 기록은 처음부터 서버·계정마다 따로 두므로 섞이지 않습니다. 로그아웃하거나 로그인이 끝난 계정은 목록과 파일에서 지웁니다.
// 만료된 계정은 주인만 따로 적어(held, heldLogins.mjs) 보내지 않은 글과 파일을 남기고, 다른 계정도 로그인해 두었으면 목록에 '다시 로그인' 줄로 보입니다.
let sessionBase = null; // 지금 로그인한 계정의 서버 범위 기준(startSession 이 정함)
let sessionKeep = true; // 지금 계정의 "로그인 유지"(startSession 이 정함, 계정을 세워 둘 때 목록 항목에 이어 줌)
const accountIdOf = (base, userId) => `${base}\n${userId}`;
const accountKeys = (id) => new KeyStore({ file: join(app.getPath('userData'), `account-${createHash('sha256').update(id).digest('hex').slice(0, 24)}.key`), safeStorage });
const accounts = savedAccounts(store, { left: (a) => void leftLogins.end(a) }); // 고쳐 쓸 때는 잠긴 토큰까지 그대로(savedAccounts.mjs)
const accountList = accounts.list;
const putAccount = accounts.put; // 못 적으면 던져요
const held = heldLogins(store);
function dropAccount(id) {
  if (!id) return;
  accounts.drop(id);
  held.drop(id);
  accountKeys(id).clear();
}
const postEnds = (serverUrl, body) => {
  const side = new Connection();
  side.configure({ serverUrl, token: '' });
  return side.api('POST', '/api/session-ends', body, { timeout: 8000 });
};
const cleared = clearedEnds(store, { post: (serverUrl, wiped) => postEnds(serverUrl, { sessions: [], wiped }), unsent: (base, userId) => hasUnsent(base, userId) });
/** 이 계정의 줄과 열쇠, 보내지 않은 파일과 지시를 지워요. 쓰던 글은 주인이 없어진 것을 보고 화면이 지워요(App.jsx dropStrayDrafts). a.end: 끝난 로그인이면 지운 것을 서버에도 알려요 */
function forgetAccount(a) {
  cleared.note(a);
  dropUnsent(a.base, a.userId);
  dropAccount(a.id);
  send('accounts:changed');
}
/** 로그인이 끝난 계정을 목록에서 빼요. 만료면 토큰과 열쇠만 지우고 주인을 적어 둬요. 먼저 적어, 사이에 꺼져도 글의 주인을 잃지 않아요 */
function endAccount(id, reason) {
  const a = id && accounts.kept().find((x) => x.id === id);
  if (!a) return;
  if (LEFT_FOR_GOOD.has(reason)) { forgetAccount({ ...a, end: reason === 'device_removed' ? endOf(a.token) : '' }); return; }
  held.put(a, [...accountList(), ...held.list().filter((x) => x.listed)].some((x) => x.id !== id));
  accounts.drop(id);
  accountKeys(id).clear();
  send('accounts:changed'); // 보고 있던 줄에 '다시 로그인'이 붙게
}
/** 로그인한 사람이 없을 때 저장된 로그인이 끝난 것을 앎(켤 때, 삭제 결과를 확인하다가) */
function endStoredLogin(reason) {
  const token = store.get('token');
  if (token) endAccount(accountList().find((a) => a.token === token)?.id, reason);
  keyStore.clear();
  store.set('token', '');
  conn.configure({ token: '' });
}
// 만료를 안 뒤에 그 계정이 지워졌거나 사용이 중지됐거나 이 Mac 을 내보냈으면 남긴 것을 지워요. 세워 둔 계정도 함께 물어요.
// 켤 때, 창이 앞에 올 때, 잠자기에서 깰 때 묻고, 까닭 없이 끝난 로그인은 곧바로 물어요(now). 토큰이 아니라 그 해시만 보내요.
const ENDS_EVERY_MS = 10 * 60e3;
let endsNext = 0;
async function checkEnds({ now = false } = {}) {
  if (!now && Date.now() < endsNext) return;
  endsNext = Date.now() + ENDS_EVERY_MS;
  held.stale().forEach(forgetAccount);
  const parked = () => accountList().filter((a) => a.id !== activeAccountId() && a.token !== store.get('token')).map((a) => ({ ...a, end: endOf(a.token) })); // 지금 로그인은 요청과 소켓이 알려 줘요
  const rows = () => [...held.list(), ...parked()].filter((a) => sameServer(a.serverUrl));
  await cleared.send();
  const { gone, failed } = await askEnds(rows(), (serverUrl, sessions) => postEnds(serverUrl, { sessions }));
  if (failed) endsNext = Math.min(endsNext, Date.now() + 60e3);
  if (!gone.length) return;
  await lateSignIn.idle(); // 로그인하는 중이면 끝난 뒤에: 그 사이 다시 로그인한 계정은 줄이 바뀌어 건드리지 않아요
  const same = rows();
  gone.filter((g) => same.some((x) => x.id === g.id && x.end === g.end)).forEach(forgetAccount);
}
const lookEnds = (o) => { void checkEnds(o).catch((e) => appLog.warn('account', '끝난 로그인의 까닭을 묻지 못했어요', e)); }; // hangul-ok: log
// 목록에서 뺄 계정이 저장된 지금 로그인의 주인이면(키체인을 거절해 로그인 화면에 있음) 그 로그인과 열쇠도 지워요. 지운 토큰을 돌려줘요.
// 부르는 곳은 둘: 사람이 뺄 때(account:remove), 서버가 끝났다고 답했거나 열쇠가 서버와 다를 때(account:switch 의 drop).
async function forgetLoginOf(target) {
  if (orchestrator.me) return '';
  const { token, keys } = await loginOf(target, { token: store.raw('token'), accounts: accounts.kept(), keyStore });
  if (!token || orchestrator.me || store.raw('token') !== token) return ''; // 보는 사이 로그인이 바뀌었으면 건드리지 않아요
  store.set('token', ''); // 토큰부터: 사이에 꺼져도 뺀 계정으로 이어지지 않게
  if (keys) keyStore.clear();
  conn.configure({ token: '' });
  return token;
}
// 로그인한 사람 없이 남아 있는 지난 로그인(키체인을 거절했거나 업데이트 화면에서 옴)을 자리에서 비우고 목록의 줄로만 둬요. 열쇠는 그 계정의 파일로 옮겨, 고르면 비밀번호 없이 이어져요.
async function parkStored() {
  const saved = await keepKeys({ token: store.raw('token'), accounts: accounts.kept(), keyStore, accountKeys });
  store.set('token', '');
  if (saved) keyStore.clear();
}
// 서버 주소를 옮기는 길은 이것 하나예요(로그인한 사람은 부르기 전에 세워 둠). 저장된 토큰은 늘 저장된 주소의 것이에요: 주소만 옮기면 다음에 켤 때 지난 로그인이 다른 서버로 나가요.
async function moveServer(serverUrl) {
  if (serverUrl !== store.get('serverUrl') && store.raw('token')) await parkStored();
  store.set('serverUrl', serverUrl);
  conn.configure({ serverUrl, token: '' });
}
// 잠긴 로그인을 풀어요(키체인을 다시 물음). 답이 없으면 오래 붙잡지 않고, 늦게 허용한 것은 로그인한 사람이 없을 때만 이어 가요.
const KEYCHAIN_WAIT_MS = 30e3;
const lateSignIn = lateLogin({ waiting: () => !orchestrator.me && !!store.get('token'), resume: () => send('auth:opened') });
// 로그인이 바뀌는 요청: 도는 동안에는 늦게 온 키체인 허용이 끼어들지 않고(handle 이 봐요), 계정 빼기도 기다려요(account:remove)
const SIGN_IN_CALLS = new Set(['auth:restore', 'auth:login', 'auth:resetFinish', 'auth:recoveryFinish', 'auth:deviceRecoveryFinish', 'account:switch', 'identity:finish']);
async function openLogins() {
  const work = store.openSecrets().catch((e) => appLog.warn('account', '로그인 토큰을 풀지 못했어요', e)); // hangul-ok: log
  await waitAtMost(work, KEYCHAIN_WAIT_MS, () => { void leftLogins.flush(); lateSignIn.opened(); });
}
// 켤 때: 로그인 토큰을 풀고, 0.5.0·0.5.1 이 키체인으로 잠가 둔 열쇠 파일을 옮겨요(한 번만. 열쇠만 다시 잠그면 그때 받아 둔 대화는 그대로 읽혀요).
// 보통은 로그인을 되살리거나 보관소를 열기 전에(창을 열기 전) 끝나요. macOS 가 키체인 암호를 묻는 중이면 창이 뜨지 않아 멈춘 것처럼 보이니
// 잠깐만 기다리고 창을 열어요. 그 사이 auth:restore 는 풀지 못한 로그인으로 답하고, 늦게 끝나면 로그인한 사람이 없을 때만 이어 가요.
const KEYCHAIN_START_MS = 3e3;
let startKeys = Promise.resolve();
let oldKeys = false; // 예전 열쇠 파일을 아직 옮기지 못함
function openKeysAtStart() {
  let late = false;
  oldKeys = hasKeychainFiles(app.getPath('userData'));
  const work = (async () => {
    try {
      const r = await store.openSecrets();
      if (r.plain || r.failed) appLog.info('boot', `로그인 토큰 잠그기: 옮김 ${r.plain}, 풂 ${r.opened}, 풀지 못함 ${r.failed}`); // hangul-ok: log
    } catch (e) {
      appLog.warn('boot', '로그인 토큰을 풀지 못했어요', e); // hangul-ok: log
    }
    try {
      const box = safeBox(keychainStorage);
      // 창이 열린 뒤라면 하던 로그인이 끝나기를 기다렸다가, 로그인한 사람이 있으면 그 보관소를 건드리지 않고 다음에 켤 때 옮겨요
      const ready = async () => { if (late) await lateSignIn.idle(); return !orchestrator.me; };
      const r = await adoptKeychainFiles(app.getPath('userData'), (raw) => box.open(raw), { ready });
      if (r) appLog.info('boot', `예전 키체인 열쇠 파일: 옮김 ${r.moved}, 지움 ${r.dropped}, 다음에 다시 ${r.kept}`); // hangul-ok: log
    } catch (e) {
      appLog.warn('boot', '예전 키체인 열쇠 파일을 옮기지 못했어요', e); // hangul-ok: log
    }
    oldKeys = false;
  })();
  startKeys = waitAtMost(work, KEYCHAIN_START_MS, () => { void leftLogins.flush(); lateSignIn.opened(); }).then((done) => { late = !done; });
  return startKeys;
}
// 서버의 로그인 끝내기(로그아웃·세워 둔 계정 빼기). 지금 연결과 다른 토큰일 수 있어 직접 보내요. 끊겨 있으면 이어질 때 끝내요.
const leftLogins = new LeftLogins({
  read: () => store.raw('leftLogins'), // 잠긴 줄도 그대로(지우지 않게)
  write: (list) => store.set('leftLogins', list),
  post: async (s, ms = 5000) => {
    if (!s.token || !sameServer(s.serverUrl)) return 400; // 보낼 곳이 없으면 끝난 것으로 봐요
    const r = await fetch(`${s.serverUrl}/api/logout`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Room-Proto': ROOM_PROTO, 'Content-Language': getLocale(), Authorization: `Bearer ${s.token}` }, signal: AbortSignal.timeout(ms) });
    return r.status;
  },
});
const activeAccountId = () => (sessionBase && orchestrator.me ? accountIdOf(sessionBase, orchestrator.me.id) : null);
// "로그인 유지" 를 끈(keep === false) 계정: 앱을 끌 때·켤 때 이 Mac 의 토큰·계정 열쇠 파일·목록 항목을 지우고 서버 로그인도 짧게 끝내 봅니다(keepLogin.mjs).
const keepPurge = createKeepPurge({
  list: () => [...accounts.kept(), ...held.list()], // 풀지 못한 토큰도 그대로(서버의 로그인을 나중에라도 끝내게). 만료된 계정은 토큰이 없어 남긴 것만 지워요
  drop: (id) => { const a = accounts.kept().find((x) => x.id === id) || held.find(id); if (a) forgetAccount(a); },
  token: () => store.raw('token'),
  forgetCurrent: () => { keyStore.clear(); store.set('token', ''); },
  logout: (a, ms) => (a.token ? logoutParked(a, ms) : undefined),
  wipeIndex: () => search.wipeExcept(accountList()), // 지운 계정의 찾기 색인(다른 저장된 계정의 색인은 그대로)
});
// 내 AI 조정부가 보는 방 서버: 같은 내용 계층을 거칩니다(받은 글은 풀린 채로, 올리는 답은 잠겨서 나감). 첨부도 풀어서 받습니다.
// 이 Mac 에 받아 둔 글 하나(북마크·다시 알림이 서버에 묻지 않고 제목과 미리보기를 채울 때). 받아 두지 않았으면 null.
const localMessage = (ref) => {
  const body = chats.get(ref.roomId, ref.messageId);
  const room = search.rooms.get(ref.roomId);
  const indexed = search.byRoom.get(ref.roomId)?.get(ref.messageId);
  if (!body || !room || search.authorBlocked(indexed?.authorId ?? body.by)) return null;
  return { ...ref, roomTitle: room.title, body: body.body || indexed?.text || t('main.app.messageAttachment'), threadId: ref.threadId || indexed?.threadId || null, authorName: indexed?.authorName, authorId: indexed?.authorId, ...botFields(indexed), createdAt: indexed?.createdAt };
};
const accountScope = () => orchestrator.me ? { serverUrl: store.scopeBase(), userId: orchestrator.me.id } : null;
const bookmarks = new Bookmarks({
  store,
  request: (method, path, body) => content.request(method, path, body),
  session: accountScope,
  online: () => conn.connected,
  localMessage,
  roomOf: (roomId) => roomStates.get(roomId),
  onChange: (refs) => send('bookmarks:changed', refs),
  onLost: (e) => sayLost(e),
});
// 사람이 누른 것을 이 Mac 에 적지 못했어요(디스크가 가득 참): 앱을 끄면 사라질 수 있어 알려요
function sayLost(e) {
  appLog.warn('config', '사람이 한 일을 적지 못했어요', e); // hangul-ok: log
  send('ai:notice', { roomId: null, text: t('core.sealed.stale'), tone: 'error' });
}
kept.onLost = sayLost;
const reminders = new Reminders({ store, session: accountScope });
// 스레드 모아 보기(threads.mjs): 내가 관련된 스레드의 방·스레드 번호만 이 Mac 에 적고, 요약은 방 서버에서·미리보기는 이 Mac 의 사본에서 읽습니다.
const threads = new Threads({ store, session: accountScope });
// 받은 글에서 내가 관련된 스레드를 찾아 적고, 새로 생기면 화면에 알립니다. live: 방금 올라온 글(끊은 스레드에 내가 답하거나 멘션되면 다시 따라감).
function noteThreads(messages, live = false) {
  if (!orchestrator.me) return;
  try {
    if (threads.note(relatedThreads(messages, orchestrator.me.id), { live })) send('threads:changed');
  } catch (e) { appLog.warn('thread', '스레드 목록을 적지 못했어요', e); } // hangul-ok: log
}
// 내용 계층이 푼 글(채널·스레드 응답, 지난 글 채우기, 실시간 이벤트)을 찾기 색인에 넣는 통로에서 관련 스레드도 적습니다(이 기능 전에 생긴 스레드도 채움).
content.onMessages = ((putIndex) => (messages) => { putIndex(messages); noteThreads(messages); })(content.onMessages);
// 화면에 넘길 다시 알림 목록: 알린 것(fired)에는 이 Mac 에 받아 둔 글의 채널 이름·미리보기를 붙입니다("내 차례"의 다시 볼 것).
function reminderView() {
  if (!orchestrator.me) return [];
  return reminders.refs().map((r) => {
    if (!r.fired) return r;
    const m = localMessage(r);
    return { ...r, roomTitle: m?.roomTitle || roomStates.get(r.roomId)?.title || unnamed(roomStates.get(r.roomId), t), body: m?.body || '', authorName: m?.authorName || '', authorId: m?.authorId || 0, ...botFields(m) };
  });
}
// 다음 다시 알림 시각에 깨어납니다. 잠자기·시계 변경에 늦지 않게 한 번에 1시간까지만 기다리고 다시 잽니다.
let reminderTimer = null;
function scheduleReminders() {
  clearTimeout(reminderTimer);
  reminderTimer = null;
  if (!orchestrator.me) return;
  const next = reminders.next();
  if (next == null) return;
  reminderTimer = setTimeout(fireReminders, Math.min(Math.max(next - Date.now(), 1000), 3600e3));
  reminderTimer.unref?.();
}
function fireReminders() {
  if (!orchestrator.me) return;
  const due = reminders.fireDue();
  if (due.length) {
    const view = reminderView();
    send('reminders:changed', view);
    if (notifySupported() && !osNotifyOff()) {
      // 한꺼번에 여럿이면(잠자기에서 깸 등) 알림을 쏟지 않고 하나로 묶습니다.
      const first = view.find((r) => r.roomId === due[0].roomId && r.messageId === due[0].messageId) || due[0];
      const n = new Notification(due.length > 1
        ? { title: t('desktop.notify.remindMany'), body: t('desktop.notify.remindManyBody', { n: due.length }) }
        : { title: t('desktop.notify.remindOne'), subtitle: first.roomTitle || '', body: plainPreview(first.body || '') || t('desktop.notify.remindOneFallback') });
      n.on('click', () => {
        showPrimaryWindow();
        if (due.length > 1) primaryNavigation.send('ui:openTurn'); // 주 창에만, 창이 막 열리는 중이면 준비될 때까지 들고 있다가 보냅니다.
        else send('ui:openRoom', { roomId: first.roomId, messageId: first.messageId, threadId: first.threadId || null });
      });
      n.show();
    }
  }
  scheduleReminders();
}
// 예약 전송(scheduled.mjs): 정한 시각이 되면 메인이 지금 일반 메시지를 보내는 길(내용 계층 content.request, 화면의 api 통로가 쓰는 것과 같음)로 직접 보냅니다.
// 화면을 거치지 않으므로 주 창이 닫혀 있어도 보내고, 창이 여럿이어도 보내는 곳은 여기 하나입니다. 보낼 때는 예약마다 정한 clientId 를 그대로 씁니다.
const scheduled = new Scheduled({ dir: join(app.getPath('userData'), 'scheduled'), safeStorage });
let scheduledLate = []; // 정한 시각보다 늦게 보낸 것(화면 위 알림 줄). 앱이 켜져 있는 동안만, 화면이 닫기를 누를 때까지 둡니다.
let scheduledTimer = null;
let scheduledRun = null;
const scheduledView = () => ({ items: scheduled.items().map(itemView), late: scheduledLate });
const onScheduled = () => { planScheduled(); send('scheduled:changed', scheduledView()); };
// 로그아웃·로그인 만료·계정 바꾸기: 이 계정의 예약을 닫고 타이머를 멈춥니다(지우지 않음, 같은 계정으로 다시 로그인하면 이어서 보냄).
function closeScheduled() {
  scheduled.close();
  scheduledLate = [];
  planScheduled();
}
// 다음 예약 시각에 깨어납니다. 다시 알림처럼 한 번에 1시간까지만 기다리고 다시 잽니다(잠자기·시계 변경).
function planScheduled() {
  clearTimeout(scheduledTimer);
  scheduledTimer = null;
  if (!scheduled.scopeId || !conn.connected) return; // 끊겨 있으면 연결될 때 부름(conn 'status')
  const next = nextWake(scheduled.items());
  if (next == null) return;
  scheduledTimer = setTimeout(fireScheduled, Math.min(Math.max(next - Date.now(), 1000), 3600e3));
  scheduledTimer.unref?.();
}
// 차례가 된 예약을 보냅니다. 한 번에 한 흐름만 돌고(타이머·연결·지금 보내기가 겹쳐도 같은 예약을 두 번 꺼내지 않음), 연결이 없으면 연결될 때 다시 부릅니다.
function fireScheduled() {
  if (scheduledRun || !conn.connected || !vault.unlocked) return scheduledRun;
  const scopeId = scheduled.scopeId;
  // 보낼 예약이 없어 바로 끝나더라도 실행 기록을 남긴 뒤에 해제합니다.
  scheduledRun = Promise.resolve().then(async () => {
    for (;;) {
      if (scheduled.scopeId !== scopeId) return; // 계정이 바뀜: 남은 것은 그 계정으로 다시 로그인할 때 같은 clientId 로 보냄
      // 한 번에 하나씩 '보내는 중'으로 디스크에 먼저 적고 꺼냅니다. 보내는 사이 지운 예약은 꺼내지 않습니다.
      const item = scheduled.claimNext();
      if (!item) break;
      send('scheduled:changed', scheduledView());
      await sendScheduled(item, scopeId);
      // 기다림으로 돌아갔으면(연결 끊김·로그인 만료·서버가 바쁨) 이번에는 멈추고 다음 깰 때 보냅니다(한 흐름에서 같은 것을 거듭 보내지 않게).
      if (scheduled.get(item.id)?.state === 'waiting') break;
    }
  }).catch((e) => {
    appLog.warn('scheduled', '예약 메시지를 보내지 못했어요', e); // hangul-ok: log
  }).finally(() => {
    scheduledRun = null;
    onScheduled();
  });
  return scheduledRun;
}
async function sendScheduled(item, scopeId) {
  const generation = vault.generation;
  const changed = () => generation !== vault.generation || scheduled.scopeId !== scopeId;
  try {
    await content.request('POST', `/api/rooms/${item.roomId}/messages`, { ...item.payload, clientId: item.id });
    if (changed()) return;
    scheduled.update(item.id, () => null, scopeId);
    if (sentLate(item)) scheduledLate = [...scheduledLate, { id: item.id, roomId: item.roomId, at: item.at, roomTitle: roomStates.get(item.roomId)?.title || search.rooms.get(item.roomId)?.title || '' }].slice(-20);
  } catch (e) {
    if (changed()) return;
    // 로그인이 끝났으면 실패로 두지 않고 기다림으로 돌립니다(다시 로그인하면 보냄).
    const expired = e?.status === 401;
    scheduled.update(item.id, (x) => (expired ? { ...x, state: 'waiting', tryAfter: 0 } : afterFailure(x, e, Date.now(), conn.connected)), scopeId);
    if (expired && e.code === 'unauthorized' && store.get('token')) expireSession(reasonOf(e));
  }
}
const secureConn = {
  api: (method, path, body) => content.request(method, path, body),
  openRoom: (room) => content.openRoom(room), // opens a 409 detail (the shared response opener does not open error bodies)
  send: (payload) => conn.send(payload),
  get connected() { return conn.connected; },
  download: async (path) => {
    const m = /^\/api\/rooms\/(\d+)\/files\/([\w-]+)$/.exec(path);
    if (!m) throw localError(t('main.app.fileNotFound'));
    return content.downloadFile(Number(m[1]), m[2]);
  },
};
// 작업 흐름: 단계를 넘길지 묻는 확인 창. 주 창의 확인 모달이 준비돼 있을 때만 띄웁니다(앱을 켜는 중에 네이티브 창이 뜨지 않게).
// 띄울 수 없으면 null 을 돌려주고, 흐름 실행부가 다음 확인 때 다시 묻습니다. Esc·바깥 누르기는 "닫기"(답하지 않음)입니다.
// 다른 사람이 먼저 넘겼거나 조건이 바뀌면 흐름 실행부가 signal 로 떠 있는 창을 거둡니다.
// 띄울 수 없거나(화면이 아직 준비되지 않음) 떠 있던 창이 화면을 다시 읽으며 사라졌으면 null: 흐름 실행부가 화면이 준비됐을 때 다시 묻습니다.
const askFlowConfirm = ({ message, signal }) => (confirmGate.available ? confirmGate.ask({ message, dismissable: true, signal }).then((r) => (r?.gone ? null : r)) : Promise.resolve(null));
// 개발 실행에서만(패키징되지 않았고 ROOM_FAKE_AI 가 있을 때): 그 모듈의 run 함수를 AI 실행 함수로 꽂고(sessionApi 가 있으면 세션 이름·갈래·되감기 함수도), AI 를 쓸 수 있다고 알립니다. 설치본에서는 devEnv 가 늘 빈 값입니다.
const fakeAi = !app.isPackaged && devEnv('ROOM_FAKE_AI') ? await import(pathToFileURL(devEnv('ROOM_FAKE_AI')).href) : null;
// 개발용: ACP 플랫폼을 실제 CLI 대신 이 스크립트(test/fixtures/fake-acp-agent.mjs 같은 가짜 ACP 에이전트)로 띄웁니다.
const fakeAcp = !app.isPackaged && devEnv('ROOM_FAKE_ACP') ? devEnv('ROOM_FAKE_ACP') : '';
// 홈의 세션(채널 없이 혼자 쓰는 내 AI): 이 Mac 의 Claude·Codex 세션 목록과 지난 대화를 읽는 함수들. 읽기만 합니다(토큰을 쓰지 않는 조회).
// 개발 실행에서만(패키징되지 않았고 ROOM_FAKE_SESSIONS 가 있을 때): 그 모듈의 api 를 대신 씁니다(시험·화면 확인에서 지어낸 세션을 보이게).
const fakeSessions = !app.isPackaged && devEnv('ROOM_FAKE_SESSIONS') ? await import(pathToFileURL(devEnv('ROOM_FAKE_SESSIONS')).href) : null;
const soloApi = fakeSessions?.api || {
  listClaude: async (opts) => withLastTurns(await listClaudeSessions(opts)), claudeInfo: async (id, dir) => (await withLastTurns([await claudeSessionInfo(id, dir)].filter(Boolean)))[0] || null, claudeMessages: (id, dir) => claudeSessionMessages(id, dir),
  listCodex: (opts) => listCodexThreads(opts), codexThread: (id) => readCodexThread(id), codexTurns: (id, opts) => codexThreadTurns(id, opts), codexAllTurns: (id) => codexThreadAllTurns(id),
  claudeElsewhere: () => claudeOpenElsewhere({ skip: isTracked }),
  // 보관·삭제(화면이 확인 창을 거친 뒤에만 부름. 세션 번호와 폴더는 soloRunner 가 플랫폼이 알려 준 값으로 넘김)
  listCodexArchived: (opts) => listCodexThreads({ ...opts, archived: true }),
  codexArchive: (id) => archiveCodexThread(id), codexUnarchive: (id) => unarchiveCodexThread(id), codexDelete: (id) => deleteCodexThread(id),
  claudeDelete: (id, cwd, opts) => deleteClaudeSession(id, cwd, opts),
};
// 홈 세션의 이 Mac 전용 정보(이름·폴더·마지막 사용). 대화 내용은 두지 않습니다(soloStore.mjs).
const soloStore = new SoloStore(join(app.getPath('userData'), 'solo'), {
  keep: () => orchestrator.solo.keptKeys(),
  onBack: () => { orchestrator.emit('soloList', { cached: true }); planRoutines(); }, // 읽지 못하던 목록에 있던 예약 작업의 시계도 걸어요
  // 수를 넘어 목록에서 빠진 ACP 대화는 다시 열 길이 없어, 기록과 파일 사본도 지워요(주인 없이 남으면 계정을 지울 때도 찾지 못함)
  onDrop: ({ ai, sessionId }) => { try { if (isAcpPlatform(ai)) agentChats.remove(chatKey(ai, sessionId)); } catch (e) { appLog.warn('ai', '목록에서 빠진 대화의 기록을 지우지 못했어요', e); } }, // hangul-ok: log
});
// ACP 에이전트(Cursor·Copilot 등) 홈 대화의 기록: 각 CLI 가 지난 대화를 넘겨주는 표준 방법이 없어 이 Mac 에 ohabout이 남깁니다(agentChats.mjs, 0600).
const agentChats = new AgentChats(join(app.getPath('userData'), 'agent-chats'));
// ACP 에이전트 프로세스: 홈 세션마다 하나를 띄워 두고 이어 씁니다(ai/acp.mjs). 개발 실행에서 ROOM_FAKE_ACP 가 있으면 가짜 에이전트 스크립트를 띄웁니다.
// ACP 에이전트별로 마지막에 받은 세션 설정 목록(모델·모드 등): 대화를 열기 전에도 고를 수 있게 기억합니다(ai/acpCatalog.mjs).
const acpLoginNeeded = new Set(); // 로그인이 필요하다고 답한 ACP 에이전트(이번 실행 동안)
const acpCatalog = createAcpCatalog({ file: join(app.getPath('userData'), 'acp-settings.json') });
const acpPool = new AcpPool({
  clientInfo: { name: 'ohabout', title: BRAND_NAME, version: app.getVersion() },
  onSettings: (agent, settings) => acpCatalog.take(agent, settings),
  onList: (agent, can) => { if (acpCatalog.takeList(agent, can)) orchestrator.emit('soloList', { cached: true }); }, // 새 작업 칸의 [이전 작업 가져오기]
  // 방금 연 세션에서 기다릴 설정: 그 에이전트에서 전에 받은 목록의 id(모델 설정은 'model'). 처음이면 null(고른 것 모두 기다림).
  // 승인을 건너뛰게 하는 설정 값은 사람이 확인 창에서 고른 기록(acpRiskyOk)이 있을 때만 씁니다(쓰는 때 다시 봄).
  allowRisky: (agent, id, value) => (store.get('acpRiskyOk')?.[agent] || []).includes(`${id}=${value}`),
  // 로그인: ACP 는 설치만 확인할 수 있어서, 세션을 열다 로그인이 필요하다고 답하면 그 에이전트를 "로그인 필요"로 두고(화면에 [로그인]),
  // 다음에 세션을 열면 지워요. 바뀌었을 때만 AI 상태를 다시 알려요.
  onAuth: (agent, ok) => { if (acpLoginNeeded.has(agent) === !ok) return; if (ok) acpLoginNeeded.delete(agent); else acpLoginNeeded.add(agent); aiChanged(); },
  knownIds: (agent) => { const c = acpCatalog.get(agent); return c.state === 'saved' ? new Set(c.settings.flatMap((x) => (isModelSetting(x) ? [x.id, 'model'] : [x.id]))) : null; },
  sessionRules: soloStore.sessionRules,
  testIsolation: simHooks.isolate, // dev-only sim hook: MCP config preflight + only the file's MCP servers
  ...(fakeAcp ? { spawnAgent: (_agent, cwd) => spawn(process.execPath, [fakeAcp], { cwd, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['pipe', 'pipe', 'pipe'] }) } : {}),
});
app.on('will-quit', () => { acpPool.closeAll(); approvalFiles.clear(); reopen.relaunch(); });
// 도구(마켓플레이스, tools/): 앱에 한 번 추가하면 모든 에이전트에서 써요. 토큰·입력값은 이 Mac 의 키체인으로 잠가 <자료>/tools/secrets.bin 에만 둬요.
const tools = new Tools({
  dir: join(app.getPath('userData'), 'tools'), safeStorage: keychainStorage, env: () => childEnv(), warn: (text, e) => appLog.warn('tools', text, e),
  openExternal: (url) => (devEnv('ROOM_TEST_OPEN_LOG') ? appendFileSync(devEnv('ROOM_TEST_OPEN_LOG'), `${url}\n`) : shell.openExternal(url)),
  pickFolder: async () => {
    const picked = devEnv('ROOM_TEST_PICK_FOLDER') || await dialog.showOpenDialog(win, { properties: ['openDirectory'], message: t('main.tools.pickFolder') }).then((r) => (r.canceled ? '' : r.filePaths[0] || ''));
    if (!picked) return null;
    const risk = folderRiskReal(picked);
    if (risk.level === 'block') throw localError(risk.reason);
    return picked;
  },
  // 큰 로고는 화면에 쓰는 크기로 줄여요(가장 크게 그리는 자리의 두 배)
  shrink: (data, mime) => { const img = nativeImage.createFromBuffer(data); const { width, height } = img.getSize(); const edge = Math.max(width, height); return edge > 256 ? { data: img.resize({ width: Math.round((width * 256) / edge), height: Math.round((height * 256) / edge), quality: 'best' }).toPNG(), mime: 'image/png' } : { data, mime }; },
  // 다른 앱에서도 사용: 내 Claude·Codex 의 설정이 바뀌는 일이라 시험용 실행(가짜 AI·격리)에서는 하지 않아요
  share: fakeAi || simHooks.isolate ? null : { locate },
  onCatalog: (c) => send('tools:catalogChanged', c), onChanged: (mine) => { send('tools:changed', mine); remoteAi.toolsChanged(mine); },
});
app.on('will-quit', () => tools.close());
// 도구 화면을 처음 열어도 바로 보이게 미리 받아 둬요. 개발자 도구가 없는 Mac 에서 git 을 부르면 설치 창이 뜨므로 있을 때만요
setTimeout(() => execFile('/usr/bin/xcode-select', ['-p'], (e) => { if (!e) tools.market.warm(PICKS).catch((err) => appLog.warn('tools', 'warm', err)); }), 15e3).unref();
setTimeout(() => tools.shareLater(), 20e3).unref(); // 꺼진 사이 다 맞추지 못한 '다른 앱에서도 사용'을 이어 해요
// 에이전트 실행(ai/*.mjs)이 싣는 도구의 재료(tools/runs.mjs). 켜 두었고 쓸 수 있는 것만 나와요
setToolSource({ ready: () => (fakeAi && !devEnv('ROOM_TEST_TOOLS') ? [] : tools.ready()), bridge: (tool, mcp, o) => tools.links.bridge(tool, mcp, o), pending: () => tools.pending(), settled: () => tools.settled(), marks: (paths) => tools.links.marks(paths), heard: (marks, o) => tools.links.heard(marks, o), shared: (which) => tools.shared(which), own: (which) => (simHooks.isolate ? {} : ownOf(which)), warn: (what, e) => appLog.warn('tools', what, e) });
// ACP 고를 목록 미리 받기(Orca 방식): 에이전트를 연결하는 순간, 그리고 앱이 켜질 때 목록이 없거나 오래됐으면 버릴 세션으로 받아 둡니다.
// 빈 폴더(ai-empty)에서 열고, 프롬프트는 보내지 않고(사용량 없음), 권한은 모두 거절하고, 받으면 닫고 지웁니다(AcpPool.probe).
// 상태: loading(받는 중) · failed(못 받음, error 에 까닭). 끝나면 화면에 알립니다(ai:acpCatalog).
const ACP_CATALOG_STALE_MS = 7 * 24 * 3600e3;
const acpProbes = new Map(); // 에이전트 → { state, error, at, run }
const acpWarmed = new Set(); // 이번 실행에서 켤 때 받기를 한 번 해 본 에이전트(실패해도 되풀이하지 않음)
function acpProbeState(ai) {
  const p = acpProbes.get(ai);
  return p ? { state: p.state, ...(p.error ? { error: p.error } : {}) } : null;
}
function probeAcp(ai, { force = false } = {}) {
  const cur = acpProbes.get(ai);
  if (cur?.state === 'loading') return cur.run;
  if (!force && acpCatalog.get(ai).state === 'saved' && Date.now() - acpCatalog.get(ai).at < ACP_CATALOG_STALE_MS) return Promise.resolve(acpCatalog.get(ai));
  const epoch = orchestrator.epoch;
  const entry = { state: 'loading', error: '', at: Date.now() };
  entry.run = (async () => {
    send('ai:acpCatalog', { ai, state: 'loading' });
    try {
      const dir = orchestrator.emptyDir;
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      await acpPool.probe({ agent: ai, cwd: dir, signal: AbortSignal.timeout(60e3) });
      acpProbes.delete(ai);
    } catch (e) {
      entry.state = 'failed';
      entry.error = (e?.code === 'stopped' || e?.code === 'aborted' ? t('main.app.didntRespondTime') : String(e?.message || e || '').replace(/^멈췄어요$/, t('main.app.didntRespondTime'))).slice(0, 300) || t('main.app.couldntGetList'); // hangul-ok: legacy fallback (older stop text without a code; the code is checked first)
      appLog.warn('acp', `${platformName(ai)} 고를 목록을 미리 받지 못했어요`, e); // hangul-ok: log
    }
    if (epoch === orchestrator.epoch) send('ai:acpCatalog', { ai, state: acpProbes.get(ai)?.state || 'saved' });
    return acpCatalog.get(ai);
  })();
  acpProbes.set(ai, entry);
  return entry.run;
}
// 켤 때(AI 확인 뒤): 연결했고 쓸 수 있는 ACP 에이전트 가운데 목록이 없거나 오래된 것만, 두 개씩 차례로.
function warmAcpCatalogs(result) {
  const due = Object.entries(result || {}).filter(([id, r]) => isAcpPlatform(id) && r?.connected && r?.available && r?.login !== 'needed' && !acpWarmed.has(id)
    && (acpCatalog.get(id).state !== 'saved' || Date.now() - acpCatalog.get(id).at >= ACP_CATALOG_STALE_MS)).map(([id]) => id);
  for (const id of due) acpWarmed.add(id);
  const next = async () => { for (let id = due.shift(); id; id = due.shift()) await probeAcp(id).catch(() => null); };
  void Promise.all([next(), next()]);
}
// Claude·Codex 모델 목록: 설치된 실행 파일이 알려 준 목록을 실행 파일별로 기억해 두고(앱 데이터 폴더), 실행할 때마다 AI 를 새로 띄우지 않습니다.
const modelCatalog = createModelCatalog({
  file: join(app.getPath('userData'), 'ai-models.json'),
  stampOf: async (ai) => binStamp(await locate(ai)),
  fetchers: { claude: () => claudeInfo(true), codex: () => codexInfo() },
});
// 고르지 않은 추론 강도로 쓸 단계를 모델마다 적은 목록(aiOptions.mjs withUsualEffort): 내 Claude·Codex 설정에 적어 둔 단계, 없으면 보통. 화면·폰·실행·서비스 봇이 모두 이 목록을 봐요.
// folder: 그 작업의 폴더(주면 그 폴더에 따로 둔 Claude·Codex 설정까지 봐요)
const usualModels = async (ai, models, folder = '') => {
  if (ai !== 'claude' && ai !== 'codex') return models;
  if (ai === 'claude') return withUsualEffort(models, (id) => claudeEffortOf(id, folder));
  const own = await codexOwnDefaults(folder);
  return withUsualEffort(models, () => own.effort, own);
};
const agentModels = async (ai, folder = '') => usualModels(ai, await modelCatalog.models(ai), folder);
// 내가 맡긴 일의 작업용 폴더(git worktree): 앱 전용 폴더에만 만들고, 일이 끝나면 지웁니다. 앱을 켤 때 오래된 것(3일)도 지웁니다.
// ROOM_TASK_WORKTREES: 개발·시험용으로 다른 곳에 둘 때(앱 데이터가 /tmp 아래인 시험 환경에서 Codex 샌드박스 프로필이 너무 길어지는 문제를 피함).
const taskWorktrees = new TaskWorktrees(process.env.ROOM_TASK_WORKTREES || join(app.getPath('userData'), 'task-worktrees'), { env: () => childEnv() });
setTimeout(() => { taskWorktrees.sweep().catch((e) => appLog.warn('ai', '오래된 작업용 폴더를 지우지 못했어요', e)); }, 30e3).unref?.(); // hangul-ok: log
const localAgentAllowed = (ai) => (!!orchestrator.me && localAgentIds(store.scopedPrefs().localAgents).includes(ai));
const soloNo = (value) => {
  const key = readSoloKey(value);
  if (!localAgentAllowed(parseSolo(key).ai)) throw localError(t('main.app.connectAgentFirstThen'));
  return key;
};
// 작업 공간(docs/features.md "작업 공간"): 방 × 나마다 하나, [작업 공간 열기]로만 생겨요. 바뀌면 서버(room_workspaces, 잠근 값만)·화면·폰에 알려요.
// 없앤 설정 키(3a-2)가 옛 설정 파일에 남아 있으면 한 번 지워요(다시 읽히거나 다른 기기로 옮겨 가지 않게).
{ const saved = store.get('prefs'); if (saved && typeof saved === 'object' && RETIRED_PREFS.some((k) => Object.hasOwn(saved, k))) store.set('prefs', withoutRetiredPrefs(saved)); }
const workspaces = new Workspaces({
  root: () => join(app.getPath('userData'), 'workspaces'), server: () => store.scopeBase(), userId: () => orchestrator?.me?.id || 0,
  seal: sealLocal, open: openLocal, env: () => childEnv(),
  onChange: (roomId) => { send('ws:changed', { roomId }); workspaceSync?.schedule(roomId); },
  // 크기를 다 셈(뒤에서 나눠 셈, 3a-2 C2): 화면·폰이 다시 읽게만 알리고 서버에는 올리지 않아요(크기는 올리지 않음)
  onSized: (roomId) => { send('ws:changed', { roomId }); remoteAi?.workspace(roomId); },
  beforeOpen: () => relinkLeft(), // 열다 실패하면 git 이 끊긴 연결을 정리하니, 앞사람의 옮긴 작업 폴더를 먼저 알려요
});
const workspaceMemory = new WorkspaceMemory({ env: () => childEnv() });
configureCodexGoals(join(app.getPath('userData'), 'codex-goals.json')); // 이어 여는 동안 잠깐 멈춘 Codex 목표(스레드 번호와 멈춘 때만)
// 한도 뒤 자동 이어 가기의 기다림(limitWait.mjs): 이 Mac 의 앱 데이터 폴더에 범위·시각·상태만(비밀값 없음). 계정마다 account 칸으로 나눠요.
const LIMIT_WAITS_FILE = limitWaitsFile(app.getPath('userData'));
// shut: 켤 때 파일이 있는데 읽지 못함(다시 읽힐 때까지 덮지 않음) · left: 그 뒤 읽힌 앞의 기다림(이번 실행에는 이어 가지 않고 파일에만 함께 남김. 그사이 일이 달라졌을 수 있어 다음에 켜면 저절로 잇지 않고 물어요)
// gone: 그사이 사람이 이어 했거나 지운 범위·계정(limitWait.mjs). 앞의 기다림에서도 빼요
const limitStore = {
  shut: false,
  left: [],
  gone: [],
  load: () => {
    limitStore.shut = false;
    let text;
    try { text = readKept(LIMIT_WAITS_FILE, 'utf8'); } catch { limitStore.shut = true; return []; }
    try { const v = JSON.parse(text); return Array.isArray(v) ? v.slice(0, 200) : []; } catch { return []; }
  },
  save: (list, gone) => {
    if (gone && !limitStore.shut && !limitStore.left.length) return;
    if (gone) limitStore.gone.push(gone);
    if (limitStore.shut) limitStore.left = limitStore.load().filter(Boolean).map((x) => (['scheduled', 'unknown', 'running'].includes(x.state) ? { ...x, state: 'confirm' } : x));
    if (limitStore.shut) return;
    limitStore.left = limitStore.left.filter((x) => !list.some((w) => w.scope === x.scope) && !limitStore.gone.some((is) => is(x)));
    limitStore.gone = [];
    try {
      const tmp = `${LIMIT_WAITS_FILE}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify([...list, ...limitStore.left].slice(0, 200)), { mode: 0o600 });
      renameSync(tmp, LIMIT_WAITS_FILE);
    } catch (e) { appLog.warn('limit', '한도 기다림을 저장하지 못했어요', e); } // hangul-ok: 이 Mac 의 기록(appLog)
  },
};
// askReadyTest(개발 실행에서만, ROOM_TEST_ASK_ACP=assist): ACP 묻기를 안전 실행 확인 없이 대신 해 주기가 되는 것으로 봐요(확인용). 설치본에서는 devEnv 가 늘 빈 값이에요.
// Dev-only sim hooks: ROOM_TEST_FLOW_FAST shortens the human waits (FLOW_FAST); ROOM_TEST_READ_DOCS reads channel links from that folder (otherwise readPlanDocument).
const orchestrator = new Orchestrator({ connection: secureConn, askApproval, askChoice, askForm, askConfirm: askFlowConfirm, undoDir: join(app.getPath('userData'), 'undo'), deviceId: () => String(store.get('deviceId') || ''), attachRoot: join(app.getPath('userData'), 'attachments'), aiModels: async (ai, folder) => (localAgentAllowed(ai) ? await agentModels(ai, folder) : []), ...(simHooks.flowFast ? FLOW_FAST : {}),
  deps: { localAgentAllowed, limitStore, limitPrecheck: (w) => (w.platform === 'codex' && !fakeAi ? codexUsageAllowed() : null), promptTap: simHooks.promptTap || undefined, readDocument: simHooks.readDocs ? testDocumentReader(simHooks.readDocs) : undefined, askReadyTest: devEnv('ROOM_TEST_ASK_ACP') === 'assist' ? () => ({ ready: 'ok', reason: '', assist: true }) : null, acpSettings: (ai, roomId) => acpSettingsFor(ai, roomId), worktrees: taskWorktrees, workspaces, workspaceMemory, runners: { acp: (o) => acpPool.run(o), acpPrepare: (o) => acpPool.prepare(o), acpClose: (key, opts) => acpPool.close(key, opts), acpOpen: () => acpPool.open(), acpList: (o) => acpPool.listSessions(o), acpRead: (o) => acpPool.readSession(o), ...(fakeAi ? { claude: fakeAi.run, codex: fakeAi.run, ...(fakeAi.side ? { claudeSide: fakeAi.side, codexSide: fakeAi.side } : {}) } : {}) }, ...(fakeAi?.sessionApi ? { sessionApi: fakeAi.sessionApi } : {}), ...(fakeAi?.codexApi ? { codexApi: fakeAi.codexApi } : {}), solo: { localAgentAllowed, store: soloStore, api: soloApi, chats: agentChats, front: () => !!BrowserWindow.getFocusedWindow(), confirm: (q) => confirmBox(q), roomTitle: (roomId) => search.rooms.get(roomId)?.title || '', dataDir: app.getPath('userData') } } });
acpPool.onOwnWork = (key) => orchestrator.acpOwnWork(key);
orchestrator.stopChildAgent = (scope, id) => acpPool.stopChild(isSolo(scope) ? scope : `room:${scope}`, id);
// 이 계정의 기본 AI(작업 흐름 채널에 초대받았을 때 채널을 열지 않아도 맞추는 데 씁니다)
orchestrator.defaultAi = () => prefsNow().defaultAi;
// 작업 공간은 기본 플랫폼(설정 › 에이전트 연결, 계정별 개인 설정)으로 일해요: orchestrator.workspaceAi·agentAi 가 작업 공간 플랫폼이 없는 방에서 읽어요(R2).
// 따로 두던 "작업 공간 기본 플랫폼"은 없앴어요(2026-12-15 소유자 결정). 저장돼 있던 옛 값(defaultWorkspaceAi)은 읽지 않아요.
orchestrator.workspaceDefault = () => prefsNow().defaultAi;
// 방 기억(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): 서버에 내 열쇠로 잠가 두고(user_sealed), 이 Mac 에는 잠긴 사본을 둬요. 바뀌면 화면(설정·작업 공간 패널·봇 답의 "기억했어요")에 알려요.
const botMemory = new BotMemory({
  api: (method, path, body) => secureConn.api(method, path, body),
  me: () => (vault.unlocked && vault.me ? { userId: vault.me.userId, publicKey: vault.me.publicKey, privateKey: vault.me.privateKey } : null),
  root: () => join(app.getPath('userData'), 'botmem'),
  server: () => store.scopeBase(),
  onChange: (roomId, doc) => send('botMemory:changed', { roomId, lines: liveLines(doc) }),
  // 서버가 예전 판으로 돌아가 이 Mac 의 기억으로 다시 맞춤: 기록에만 남기고, 맞추다가 사라진 줄이 있을 때만 그 대화에 말해요.
  onRestored: (roomId, { lost }) => {
    appLog.warn('ai', `방 기억을 이 Mac 의 것으로 다시 맞췄어요 (대화 ${roomId} · 사라진 줄 ${lost})`); // hangul-ok: 이 Mac 의 기록(appLog)
    if (lost) send('ai:notice', { roomId, text: botMemoryRestored(roomStates.get(roomId), t) });
  },
});
orchestrator.botMemory = botMemory;
// 내 방식(piece 4): 나만 읽는 값 style:mine(서버에는 내 열쇠로 잠근 채). 사본은 방 기억과 같은 폴더, 반복 횟수는 기록 열쇠로 잠근 파일이에요(방 번호는 쓰지 않음).
const myStyle = new MyStyle({
  api: (method, path, body) => secureConn.api(method, path, body),
  me: () => (vault.unlocked && vault.me ? { userId: vault.me.userId, publicKey: vault.me.publicKey, privateKey: vault.me.privateKey } : null),
  root: () => join(app.getPath('userData'), 'botmem'),
  server: () => store.scopeBase(),
  candidatesDir: () => scopeDir(),
  seal: sealLocal, open: openLocal,
  onChange: (doc) => send('myStyle:changed', myStyle.view(doc)),
  // 물음이 생겼거나 답이 끝났으면 그 방의 흐름 상태를 다시 보내요(방향 카드와 같은 길).
  onAsk: (roomId) => { try { orchestrator.emit('flow', roomId, orchestrator.flowState(roomId)); } catch {} },
});
orchestrator.myStyle = myStyle;
// 새 기기 로그인 승인(core/deviceApproval.mjs, 폰과 같은 규칙): 화면에 보인 요청만 승인하고, 내 메모·봇 기억·지난 글의 열쇠를 새 기기로 함께 옮겨요.
const deviceApproval = new DeviceApproval({
  api: (method, path, body) => conn.api(method, path, body),
  vault,
  serverId: () => { const base = store.scopeBase(); return base.startsWith('ohabout-server:') ? base.slice('ohabout-server:'.length) : ''; },
  flush: async () => { await botMemory.flush(); await myStyle.flush(); },
  log: (step, error) => appLog.warn('account', `새 기기로 옮길 것: ${step}`, error), // hangul-ok: log
});
// 새 기기의 로그인을 묻는 창(core/deviceAsk.mjs, 소유자 결정 61번): 상태는 여기서 정하고 주 창은 그리기만 해요. 승인은 keys:replacementAnswer 에서만 받아요.
const deviceAsk = new DeviceAsk({
  view: () => deviceApproval.view(),
  approve: (requestId, { partial }) => {
    const epoch = orchestrator.epoch, base = store.scopeBase();
    const check = () => { if (store.scopeBase() !== base || orchestrator.epoch !== epoch) throw localError(t('main.app.accountChangedSignRequest')); };
    return deviceApproval.approve(requestId, { check, partial });
  },
  reject: (requestId, password) => deviceApproval.reject(requestId, { email: orchestrator.me.email, password }),
  push: (ask, end = null) => { if (win && !win.isDestroyed()) win.webContents.send('ui:deviceAsk', { ask, end }); },
  newId: randomUUID,
  restUntil: (requestId) => askDeviceAgain.restUntil(requestId),
});
// 봇의 방 검색(3.1 의 5): 이 Mac 의 찾기 색인에서 그 방의 글 번호만 찾아요(내용은 봇 실행부가 서버에서 다시 받아 읽을 권한을 확인).
orchestrator.searchRoom = (roomId, query, opts) => search.findInRoom(roomId, query, opts);
// 안전 실행 확인 결과(isolationStatus.mjs, docs/ACP.md "안전 실행"): 이 Mac 의 isolation.json. 격리를 확인한 플랫폼만 남의 호출을 바로 실행해요.
// 샌드박스 층 검사 도구는 /bin/zsh 예요(설치본은 runAsNode 퓨즈가 꺼져 앱 실행 파일을 node 로 띄울 수 없음, ai/isolation.mjs CHECKER).
const isolationStatus = new IsolationStatus({
  file: join(app.getPath('userData'), 'isolation.json'), locate, env: childEnv(),
  runTurn: (id, prompt, o) => orchestrator.isolationProbe(id, prompt, o),
  runTools: (id, prompt, o) => orchestrator.askToolProbe(id, prompt, o),
  runMcp: (id, prompt, o) => orchestrator.askMcpProbe(id, prompt, o),
  log: (text, e) => appLog.warn('isolation', text, e),
});
orchestrator.isolation = isolationStatus;
// 에이전트가 이 앱의 자료 폴더(로그인 토큰·열쇠)를 읽거나 고치지 않게 거절 규칙에 더해요(ai/sensitive.mjs, 보안 검토 4)
setAppDataDir(app.getPath('userData'));
orchestrator.isolationSupported = isolationSupported;
// 앱이 켜질 때 남은 안전 실행 임시 홈(로그인 토큰 사본)을 나이와 상관없이 지워요. 같은 Mac 의 다른 ohabout이 지금 쓰는 것(주인 표시의 프로세스가 살아 있음)은 빼요.
try { sweepIsolation({ warn: (t) => appLog.warn('isolation', t) }); } catch (e) { appLog.warn('isolation', '남은 안전 실행 임시 홈을 지우지 못했어요', e); } // hangul-ok: log
// 안전 실행이 끝난 뒤 알릴 것(로그인 토큰이 격리 안에서 바뀌었는데 원래 로그인에 돌려놓지 못함 → 다시 로그인이 필요할 수 있음)은 주인 Mac 알림으로 보여요.
onIsolationNotice((text) => {
  appLog.warn('isolation', text);
  if (notifySupported() && !osNotifyOff()) new Notification({ title: t('desktop.notify.isolationTitle'), body: String(text).slice(0, 200) }).show();
});
// 서비스 봇 실행기(서비스 봇 설계안 3절, serviceBots/runner.mjs): 이 Mac 이 봇의 실행 Mac 이면 대기열의 요청을 받아 주인의 에이전트로 실행해요.
// 서버가 서비스 봇을 켜 둔 계정(features.serviceBots)에서만 돌고(orchestrator.setUser 가 켜고 끔), 앱을 끄거나 로그아웃하면 받은 요청을 돌려놓아요.
// 봇 폴더는 앱 데이터의 svcbots/ 아래(home.mjs), 실행 기록은 이 Mac 의 기록 열쇠로 잠가요(privateLog.sealLocal).
/** 봇마다 하나씩 앱 설정에 적어 두는 값(1000개까지) */
const svcNotes = (name) => ({
  get: (botId) => { const all = store.get(name), k = svcSeenKey(botId); return all && typeof all === 'object' && Object.hasOwn(all, k) ? all[k] : undefined; },
  set: (botId, value) => { const { [svcSeenKey(botId)]: _old, ...rest } = store.get(name) || {}; store.set(name, Object.fromEntries([...Object.entries(rest), [svcSeenKey(botId), value]].slice(-1000))); },
});
const svcHome = new SvcHome({
  root: () => app.getPath('userData'), server: () => store.scopeBase(), userId: () => orchestrator.me?.id || 0,
  seal: (botId, kind, bytes) => sealLocal(botId, kind, bytes), open: (botId, kind, blob) => openLocal(botId, kind, blob),
  // 앱이 만든 봇 폴더의 표시(봇을 삭제할 때 그 폴더가 맞는지 봐요)
  made: svcNotes('svcBotFolders'),
  // 앱이 만든 작업 복사본의 자리와 원래 저장소(휴지통으로 옮긴 뒤 저장소에서 그 기록만 빼요)
  trees: svcNotes('svcBotTrees'),
  // 주인이 시작한 실행이 남긴 브랜치(봇에게 이어 고쳐 달라고 할 때 여기 있는 것만 다시 열어요)
  branches: svcNotes('svcBotBranches'),
});
// signKey·signPublicKey: 봇 설정·요청에 주인 서명을 더하고 확인해요(core/sealed.mjs sealOwned·serviceBotInbox.mjs sealOwnerAsk). 확인은 이 보관소의 공개 서명 열쇠로만.
const svcKeys = () => (vault.unlocked && vault.me ? { userId: vault.me.userId, publicKey: vault.me.publicKey, privateKey: vault.me.privateKey, signKey: vault.me.signKey, signPublicKey: vault.me.signPublicKey } : null);
// 서비스 봇 Google 연결(serviceBots/google/, 설계안 4.3 Google, PR 12): 주인의 Google Cloud 앱으로 이 Mac 에서 로그인하고(루프백 + PKCE),
// 토큰은 이 Mac 키체인(Electron safeStorage, google.bin)에만 둬요. 앱이 켜져 있는 동안 1분마다 Gmail·Calendar 를 확인해 봉한 요청을 대기열에 넣어요.
// 개발·시험: OHABOUT_GOOGLE_BASE 에 이 컴퓨터의 가짜 Google 주소를 주면 그곳으로 가요(개발 실행에서만 읽고, 127.0.0.1·localhost 만 받음).
const googleStore = new GoogleStore({ file: join(app.getPath('userData'), 'google.bin'), safeStorage: keychainStorage, gone: { get: () => store.get('googleGone') || [], set: (keys) => store.set('googleGone', keys) } });
const google = new GoogleService({
  store: googleStore, key: () => (orchestrator.me?.id ? `${store.scopeBase()}|${orchestrator.me.id}` : null),
  api: (method, path, body) => secureConn.api(method, path, body), device: () => String(store.get('deviceId') || ''), deviceName: () => macShownName(), email: () => orchestrator.me?.email || '',
  // 개발 실행의 화면 확인용: ROOM_TEST_OPEN_LOG 에 파일을 주면 동의 화면 주소를 시스템 브라우저 대신 그 파일에 적어요(시험 브라우저로 열어 눌러 봐요)
  open: (url) => (devEnv('ROOM_TEST_OPEN_LOG') ? appendFileSync(devEnv('ROOM_TEST_OPEN_LOG'), `${url}\n`) : shell.openExternal(url)), endpoints: googleEndpoints(devEnv('OHABOUT_GOOGLE_BASE')),
  log: { info: (what, text, e) => appLog.info(what, text, e), warn: (what, text, e) => appLog.warn(what, text, e) },
});
google.on('changed', () => send('svcGoogle:changed'));
// 주인 방식 Claude 봇 실행의 내 MCP 정의 파일(실행마다 0600, 끝나면 지움). 꺼질 때 남은 것은 켤 때 지워요(serviceBots/mcpConfigFile.mjs, 보안 검토 M3)
const svcMcpConfigDir = join(app.getPath('userData'), 'svc-mcp');
// 켤 때 남은 파일 지우기: 끝나기 전에는 새 실행이 파일을 쓰지 않아요(createSvcExecute mcpConfigReady, 재검토 N4)
const svcMcpConfigReady = cleanMcpConfigs(svcMcpConfigDir).then((n) => { if (n) appLog.info('svcBots', `지난 실행이 남긴 내 MCP 정의 파일 ${n}개를 지웠어요`); }).catch((e) => appLog.warn('svcBots', '남은 내 MCP 정의 파일을 지우지 못했어요', e)); // hangul-ok: log
// 이 Mac 이 주인이 저장한 것으로 확인한 봇 설정·지시문의 해시(서버·사용자·봇마다, serviceBots/ownerSeen.mjs). 봇 폴더는 실행이 쓸 수 있어 앱 설정에 둬요.
const svcSeenKey = (key = '') => `${store.scopeBase()}|${orchestrator.me?.id || 0}|${key}`;
const svcSeenAll = () => { const all = store.get('svcOwnerSeen'); return all && typeof all === 'object' && !Array.isArray(all) ? all : {}; };
const svcGitSeenAll = () => { const all = store.get('svcGitSeen'); return all && typeof all === 'object' && !Array.isArray(all) ? all : {}; };
const svcOwnerSeen = new OwnerSeen({
  get: (key) => { const all = svcSeenAll(), k = svcSeenKey(key); return Object.hasOwn(all, k) ? all[k] : undefined; },
  set: (key, v) => { const { [svcSeenKey(key)]: _old, ...rest } = svcSeenAll(); store.set('svcOwnerSeen', Object.fromEntries([...Object.entries(rest), [svcSeenKey(key), v]].slice(-1000))); },
});
const svcRunner = new SvcRunner({
  api: (method, path, body) => secureConn.api(method, path, body), me: svcKeys, device: () => String(store.get('deviceId') || ''), deviceName: () => macShownName(), home: svcHome,
  execute: createSvcExecute({ runners: orchestrator.runners, available: (ai) => localAgentAllowed(ai), models: agentModels,
    // 주인 방식 실행에 싣는 내 MCP 서버(Claude·Codex, 서버 정의만 옮김. 안전 모드·남의 글로 시작한 실행에는 싣지 않음: serviceBots/ownerMcp.mjs)
    ownerMcp: (ai, o) => (fakeAi ? null : withBotTools(ai, ownerMcpFor(ai), o)),
    ownerPromptTools: () => (fakeAi ? [] : ownerPromptTools()),
    // ACP 안전 모드는 AI에게 묻기와 같이 도구 시험을 통과한 에이전트만, 묻지 않고 도구를 쓰면 그 에이전트를 막아요(보안 검토 2)
    acpReady: (ai, o) => orchestrator.askReady(ai, o), onAcpTools: (ai) => isolationStatus.markTools(ai, false),
    codexHomeDir: join(app.getPath('userData'), 'svc-codex-home'), mcpConfigDir: svcMcpConfigDir, mcpConfigReady: svcMcpConfigReady, warn: (t) => appLog.warn('svcBots', t) }),
  askApproval: (req) => askApproval(req), screen: (text) => orchestrator.screenOut(text), env: () => childEnv(),
  maxRuns: () => Number(store.get('svcBotsMaxRuns')) || SVC_MAX_RUNS, ownerName: () => orchestrator.me?.name || '', connected: () => conn.connected,
  machine: () => ({ macName: macName(), userName: (() => { try { return userInfo().username || ''; } catch { return ''; } })() }), // 원본으로 나가는 답 검사(extGuard)
  google, trash: (path) => shell.trashItem(path),
  ownerSeen: svcOwnerSeen,
  // 봇이 일하는 동안 바뀐 git 설정을 알아보는 저장소마다의 기준(값은 해시만, serviceBots/gitTrust.mjs). 저장소는 봇이 쓸 수 있어 앱 설정에 둬요.
  gitSeen: {
    get: (top) => { const all = svcGitSeenAll(), k = svcSeenKey(top); return Object.hasOwn(all, k) ? all[k] : undefined; },
    set: (top, v, now = false) => { const { [svcSeenKey(top)]: _old, ...rest } = svcGitSeenAll(); store[now ? 'setNow' : 'set']('svcGitSeen', Object.fromEntries([...Object.entries(rest), [svcSeenKey(top), v]].slice(-200))); },
    entries: () => Object.entries(svcGitSeenAll()).filter(([k]) => k.startsWith(svcSeenKey())).map(([k, v]) => [k.slice(svcSeenKey().length), v]),
  },
  // 이 Mac 이 받아들인 봇의 권한 방식(넓어지면 실행 전에 물음, runner.mjs #permissionCheck). 봇 폴더는 실행이 쓸 수 있어 앱 설정에 둬요(서버·사용자·봇마다).
  permissionSeen: {
    get: (botId) => { const all = store.get('svcPermissionSeen'); const k = `${store.scopeBase()}|${orchestrator.me?.id || 0}|${botId}`; return all && typeof all === 'object' && Object.hasOwn(all, k) ? all[k] : undefined; },
    set: (botId, p) => { const all = store.get('svcPermissionSeen'); store.set('svcPermissionSeen', { ...(all && typeof all === 'object' ? all : {}), [`${store.scopeBase()}|${orchestrator.me?.id || 0}|${botId}`]: p }); },
  },
  log: { info: (what, text, e) => appLog.info(what, text, e), warn: (what, text, e) => appLog.warn(what, text, e) },
});
orchestrator.svc = svcRunner;
const googlePoller = new GooglePoller({
  service: google, api: (method, path, body) => secureConn.api(method, path, body), me: svcKeys, device: () => String(store.get('deviceId') || ''),
  log: { info: (what, text, e) => appLog.info(what, text, e), warn: (what, text, e) => appLog.warn(what, text, e) },
});
orchestrator.googlePoller = googlePoller;
// 우리 회사 마켓: 주소는 서버의 내 정보(toolMarket)에 실려 오고, 바꾸는 것은 회사 대표 관리자만. 이 칸을 모르는 옛 서버에서는 보이지 않아요
orchestrator.onUser = (user) => tools.setCompany({ url: user?.toolMarket || '', admin: typeof user?.toolMarket === 'string' && user.orgRole === 'main' });
svcRunner.on('changed', (list) => { send('svcBots:active', list); remoteAi.svcChanged(); });
svcRunner.on('asks', (list) => send('svcBots:asks', list));
svcRunner.on('notice', (n) => send('svcBots:notice', n));
svcRunner.on('held', () => autoConsent.poke());
const svcIpc = createSvcIpc({
  session: () => JSON.stringify([conn.serverUrl, orchestrator.me?.id, vault.generation, orchestrator.epoch]),
  api: (method, path, body) => secureConn.api(method, path, body), me: svcKeys, features: () => orchestrator.me?.features, device: () => String(store.get('deviceId') || ''), deviceName: () => macShownName(),
  runner: svcRunner, home: svcHome, ownerSeen: svcOwnerSeen,
  picked: () => [...store.rooms().flatMap(([, r]) => [r?.folder, ...(Array.isArray(r?.extraFolders) ? r.extraFolders : [])]), ...soloStore.recentFolders(), ...soloStore.all().map(([, s]) => s?.cwd)], trash: (path) => shell.trashItem(path),
  respond: (id, answer) => { const pending = pendingApprovals.get(id); if (!pending) return false; pending.finish(answer, 'user', ''); return true; },
  maxRuns: { get: () => store.get('svcBotsMaxRuns'), set: (n) => store.set('svcBotsMaxRuns', n) },
  google, googlePoller, gcloud: createGcloud({ env: () => childEnv() }),
  slashItems: (bot) => botSlashItems(bot, { home: svcHome.dirOf(bot.id), held: () => svcHome.held(bot.id), ownerMcp: (ai) => (fakeAi ? fakeAi.ownerMcp?.(ai) || null : ownerMcpFor(ai)), skills: (dir) => (fakeAi ? [] : claudeCommands(dir, { bot: true })) }),
});
// 자동 실행이 보내기 허용을 따르게: 정한 적 없으면 화면이 묻고, 거두거나 거절하면 끄고, 다시 허용하면 이어서 켜요
const autoConsent = createAutoConsent({
  bots: () => svcIpc.list(), triggers: (botId) => svcIpc.triggers(botId), api: (method, path, body) => secureConn.api(method, path, body), consents: () => myAiConsents(),
  who: () => vault.unlocked && orchestrator.me?.features?.serviceBots === true && accountMark(orchestrator), online: () => conn.connected, held: () => svcRunner.held(),
  said: { get: () => { const rows = store.scopedPrefs().svcAutoNo; return Array.isArray(rows) ? rows : []; }, set: (svcAutoNo) => store.setScopedPrefs({ svcAutoNo }) },
  changed: (asks) => { send('svcBots:autoAsks', asks); remoteAi.svcChanged({ data: true }); svcRunner.recheck(); },
  log: { warn: (what, text, e) => appLog.warn(what, text, e) },
});
svcRunner.consentFor = autoConsent.decide;
// 폰의 서비스 봇 화면(remoteSvc.mjs): Mac 화면과 같은 함수로 읽고 시켜요
const remoteSvc = createRemoteSvc({ ipc: svcIpc, api: (method, path, body) => secureConn.api(method, path, body), features: () => orchestrator.me?.features, autoConsent, changed: (botId) => send('server:event', { type: 'svc.changed', botId }), session: () => JSON.stringify([conn.serverUrl, orchestrator.me?.id, vault.generation, orchestrator.epoch]) });
// 폰도 같은 안전 실행 상태 표를 보게 계정 설정(botIsolation)에 올려요(isolationPush.mjs).
const isolationPush = createIsolationPush({
  ready: () => !!orchestrator.me && conn.connected, rows: () => isolationStatus.list(),
  put: (value) => secureConn.api('PUT', '/api/me/settings/botIsolation', { value }),
  onError: (e) => appLog.info('isolation', '안전 실행 상태를 계정에 올리지 못했어요', e), // hangul-ok: log
});
// "내 AI" 창에서 붙인 파일은 앱 전용 폴더(userData/ai-files/…)에만 둡니다. 방 서버로 보내지 않습니다.
const aiFiles = new AiFiles(join(app.getPath('userData'), 'ai-files'));
// 홈 세션에 붙인 파일도 앱 전용 폴더에만 둡니다. 그 줄(이번 실행의 대화)이 메모리에만 있으므로 파일도 이번 실행 동안만 두고, 앱을 켤 때 지난 것을 지웁니다.
try { rmSync(join(app.getPath('userData'), 'solo-files'), { recursive: true, force: true }); } catch {}
const soloFiles = new AiFiles(join(app.getPath('userData'), 'solo-files'));
// @파일 멘션 색인(이 Mac 메모리만). 로그아웃·계정 전환·만료·내 자료 삭제 때 비웁니다.
const mentions = new MentionIndex();
const soloSlots = new Map(); // 홈 세션 이름 → 첨부 폴더에 쓰는 번호(이번 실행 동안, 로그아웃하면 비움)
let soloSlotSeq = 0;
const SOLO_SLOTS_MAX = 200;
const soloSlot = (key) => {
  if (!soloSlots.has(key)) {
    if (soloSlots.size >= SOLO_SLOTS_MAX) soloSlots.delete(soloSlots.keys().next().value); // 오래된 것부터(그 세션의 첨부는 다시 붙이면 됨)
    soloSlots.set(key, (soloSlotSeq += 1));
  }
  return soloSlots.get(key);
};
// 에이전트 작업에 붙인 파일의 자리: 이번 실행의 것(soloFiles), 없으면 ACP 대화의 기록 옆에 둔 지난 실행의 사본(agentChats.mjs)
const soloFileAt = (key, ref) => {
  try { return soloFiles.resolve(soloSlot(key), ref); } catch (e) {
    const path = orchestrator.solo.savedFile(key, ref);
    if (!path) throw e;
    return { path, name: ref.file };
  }
};
// 열어 둔 Claude 세션(#4)이 처음부터 함께 열 그 범위의 첨부 폴더(채널은 room-N, 홈은 그 세션의 칸). 붙일 때마다 세션 옵션이 바뀌지 않게 늘 같은 폴더.
orchestrator.attachDirOf = (scope) => { try { return isSolo(scope) ? soloFiles.roomDir(soloSlot(scope)) : aiFiles.roomDir(scope); } catch { return ''; } };
// 예약 작업(soloRoutine.mjs): 홈 세션의 정보(soloStore 의 routine)에 둔 반복·시각마다 같은 요청을 그 홈 세션에 보냅니다.
// 보내는 길은 화면의 보내기(solo:chat)와 같은 orchestrator.solo.prepare → chat 이라, 확인 창·승인 요청(답할 때까지 기다림)·"내 AI가 답했어요" 알림 규칙이 그대로입니다.
// 결과는 그 홈 세션에만 남고 채널로는 아무것도 보내지 않습니다. 앱이 켜져 있고 Mac 이 깨어 있을 때만 돌고, 놓친 회차는 다음에 켤 때 한 번만 따라잡습니다.
// 그 시각에 그 대화가 일하는 중(줄 선 요청 포함)이면 줄을 세우지 않고 그 회차를 건너뛴 뒤 까닭을 남깁니다(사람이 이어 가는 대화 사이에 끼어들지 않게).
// 계정마다 따로 둔 soloStore 에서 읽으므로 로그아웃·계정 바꾸기 뒤에는 옛 계정의 예약이 보이지 않고, 도는 중에 계정이 바뀌면 결과를 적지 않습니다.
const routineRuns = new Set(); // 지금 도는 예약 작업의 홈 세션 이름
let routineTimer = null;
const soloRoutineView = (key) => routineView(soloStore.get(key), Date.now(), routineRuns.has(key));
// 다음 회차에 깨어납니다. 다시 알림처럼 한 번에 1시간까지만 기다리고 다시 잽니다(잠자기·시계 변경). minWait: 로그인 직후 따라잡기를 조금 늦춤.
function planRoutines(minWait = 1000) {
  clearTimeout(routineTimer);
  routineTimer = null;
  if (!orchestrator.me) return;
  const now = Date.now();
  const times = soloStore.all().map(([, m]) => routineWake(m.routine, now)).filter(Number.isFinite);
  if (!times.length) return;
  routineTimer = setTimeout(fireRoutines, Math.min(Math.max(Math.min(...times) - now, minWait), 3600e3));
  routineTimer.unref?.();
}
function fireRoutines() {
  if (!orchestrator.me) return;
  const now = Date.now();
  for (const [key, m] of soloStore.all()) {
    const slot = routineRuns.has(key) ? null : dueSlot(m.routine, now);
    if (slot != null) runRoutine(key, slot).catch((e) => appLog.warn('routine', '예약 작업을 돌리지 못했어요', e)); // hangul-ok: log
  }
  planRoutines();
}
async function runRoutine(key, slot) {
  const scope = soloStore.file;
  const routine = soloStore.get(key)?.routine;
  if (!routine) return;
  const moved = () => !orchestrator.me || soloStore.file !== scope;
  const busy = () => orchestrator.solo.busyKeys().has(key);
  const telling = routineTell(soloStore.get(key));
  // 이번 회차를 먼저 적어 둡니다(같은 회차를 두 번 돌리지 않게, 돌다 앱이 꺼져도 다시 돌지 않게).
  // mine: 내가 취소했거나 앱을 끄느라 못 한 것이라 알리지 않음
  const mark = (result, why = '', { mine = false } = {}) => {
    if (moved()) return;
    const { tell, told } = telling(mine ? 'running' : result);
    const cur = soloStore.get(key)?.routine;
    if (cur) soloStore.put(key, { routine: { ...cur, last: { slot, at: Date.now(), result, ...(why ? { why: String(why).slice(0, 200) } : {}), ...(told ? { told } : {}) } } });
    orchestrator.emit('session', key);
    orchestrator.emit('soloList', { cached: true }); // 목록의 시계·'실패'(Mac·폰)
    if (tell && cur) { notifyRoutine(key, result, why); agentPush.routine(key, result); }
  };
  routineRuns.add(key);
  try {
    mark('running');
    // 이 Mac 에 적지 못했으면 보내지 않아요: 적지 못한 채 앱이 꺼지면, 다시 켰을 때 같은 회차를 또 돌려요
    try { soloStore.settle(); } catch (e) { return mark('failed', saidError(e) || t('core.sealed.stale')); }
    const info = await orchestrator.solo.info(key);
    if (moved()) return;
    if (info.archived) return mark('skipped', t('main.app.taskArchived'));
    if (busy()) return mark('skipped', t('main.app.timeWorkAreaWorking'));
    const c = await orchestrator.solo.prepare(key, { servers: false }); // 직접 보낼 때와 같은 확인(채널에 묶인 대화·폴더·다른 앱에서 열림)
    if (moved()) return;
    if (busy()) return mark('skipped', t('main.app.timeWorkAreaWorking'));
    const as = await soloTyped(key, c, routine.text, false); // 내가 적어 둔 말이라, 맨 앞의 "/이름"은 직접 보낼 때처럼 명령이에요
    if (moved()) return;
    if (busy()) return mark('skipped', t('main.app.timeWorkAreaWorking'));
    const before = new Set(orchestrator.solo.log(key).map((e) => e.id));
    await orchestrator.solo.chat(c, routine.text, null, as.command, as.op, null, { auto: true });
    if (moved()) return;
    // 이번 요청의 줄(me)과 그 요청에 붙은 오류 줄로 결과를 가립니다. 내 줄이 없으면 시작 전에 취소된 것입니다.
    const added = orchestrator.solo.log(key).filter((e) => !before.has(e.id));
    const mine = added.find((e) => e.type === 'me');
    const failed = mine && added.find((e) => e.type === 'error' && e.userEntryId === mine.id);
    mark(...runResult(mine, failed), { mine: !mine || !!failed?.quit });
  } catch (e) {
    mark(e?.code === 'cancelled' ? 'skipped' : 'failed', e?.message || '', { mine: e?.code === 'cancelled' });
  } finally {
    routineRuns.delete(key);
    if (!moved()) orchestrator.emit('session', key);
  }
}
// 내 AI 기록은 이 Mac 에만 두고, 디스크에는 나만 읽을 수 있는 0600 파일로 둡니다(privateLog.mjs). 로그아웃해도 지우지 않지만 그대로 남습니다.
configureLogs({ dir: join(app.getPath('userData'), 'private'), safeStorage });
// 줄 서 있던 내 지시: 앱이 꺼져도 남겼다가 다시 켜면 화면이 그 입력칸의 쓰던 글로 돌려놓아요(저절로 시작하지 않음, queueKeep.mjs).
const queueKeep = new QueueKeep({
  dir: scopeDir, seal: (bytes) => sealLocal(1, 'queue', bytes), open: (blob) => openLocal(1, 'queue', blob), warn: (text, e) => appLog.warn('ai', text, e),
  keepFiles: (scope, item) => { void keepQueued(scope, item).catch(() => {}); }, dropFiles: (ids) => fileKeep.drop(ids),
});
orchestrator.queueKeep = queueKeep;
// 붙여 두고 보내지 않은 파일: 앱이 꺼져도 남기고, 보내거나 빼면 지워요(fileKeep.mjs). 화면은 번호로만 가리켜요(src/lib/keptFiles.js).
const keepKind = (id) => `f.${id.replaceAll('-', '')}`;
const fileKeep = new FileKeep({
  dir: scopeDir, seal: (id, bytes) => sealLocalAsync(1, keepKind(id), bytes), open: (id, blob) => openLocalAsync(1, keepKind(id), blob),
  sealList: (bytes) => sealLocal(1, 'files', bytes), openList: (blob) => openLocal(1, 'files', blob), warn: (text, e) => appLog.warn('files', text, e),
});
// 로그아웃: 옆에 치워 둔 것까지. 기록 열쇠를 쓸 수 없는 실행에서도 지워요.
const clearUnsent = () => { queueKeep.clear(); fileKeep.clear(); dropUnsent(); };
// 보내기 전에 임시 폴더의 것이 없어졌으면 남겨 둔 것에서 다시 꺼내요(AiFiles.ready)
aiFiles.copy = soloFiles.copy = (id) => fileKeep.read(id);
/**
 * 폰이 가리킨 파일을 보내기 전에 꺼내요. 꺼내지 못한 것은 임시로 붙여 둔 자리만 잊고 bad_request 로 답해, 폰이 갖고 있는 것을 다시 올려 보내게 해요(remote.js send).
 * 잠가 둔 사본(fileKeep)은 지우지 않아요: 줄에서 취소해 돌려준 파일은 폰에 내용이 없고, 이번에만 못 읽었을 수 있어요. 다음 보내기에서 phoneKept 가 다시 되살려요.
 */
async function phoneFilesReady(files, ids) {
  try { await files.ready(ids); } catch (e) {
    if (e?.code !== 'unreadable') throw e;
    for (const id of e.ids) files.discard(id);
    throw Object.assign(e, { code: 'bad_request', remote: true });
  }
}
// 이 Mac 에만 두는 첨부(작업 공간 aiFiles·에이전트 soloFiles)의 자리: 기록 줄의 key 가 있으면 에이전트 작업
const keptPlace = (row) => (row.key ? { files: soloFiles, slot: soloSlot(row.key) } : { files: aiFiles, slot: row.roomId });
const placeOf = (scope) => (isSolo(scope) ? { key: scope } : { roomId: scope });
// 화면이 적은 것(쓰던 글, 붙인 파일의 번호)은 몇 초 모였다가 디스크에 써져요. 그사이 갑자기 꺼지면 남겨 둔 파일의 주인을 알 수 없으니, 붙이거나 보낼 때 곧바로 쓰게 해요.
let screenSave = null;
// 붙이는 중인 파일(위치를 빼고 이 Mac 에 쓰는 1~2초): 그사이 앱을 끄거나 창을 닫으면 마저 남긴 다음에 꺼요.
const keepWork = new Set();
const keeping = (fn) => async (...args) => {
  const work = fn(...args);
  keepWork.add(work);
  try { return await work; } finally { keepWork.delete(work); }
};
const leftSaves = new LeftSaves(); // 저장 단추 없이 저장되는 칸에 적던 값도 끄거나 닫기 전에 창이 저장하게 해요
/** → 'saved' | 'failed'(저장하지 못한 것이 남음) | 'slow'(아직 저장하는 중) */
async function keepsDone(ms = 3000, windows = appWindows()) {
  const saved = leftSaves.ask(windows), end = Date.now() + ms;
  const wait = (n) => new Promise((ok) => { setTimeout(ok, Math.max(0, n)); });
  while (keepWork.size && Date.now() < end) {
    await Promise.race([Promise.allSettled(keepWork), wait(end - Date.now())]);
    await wait(80); // 화면이 번호를 적고 다음 파일을 이어 붙일 틈
  }
  return await saved;
}
const closingWindows = new Set(); // 저장하고 곧 닫히는 창: 확인 창을 여기에 붙이면 함께 사라져 답을 받지 못해요
const askWindow = () => (win && !win.isDestroyed() && !closingWindows.has(win) ? win : null);
const saveScreen = () => { screenSave ||= setTimeout(() => { screenSave = null; try { session.defaultSession.flushStorageData(); } catch {} }, 200); };
/** 에이전트·작업 공간에 붙이는 파일: 찍은 위치를 빼고 붙여 둔 뒤 이 Mac 에도 남겨요. 물어야 하면 아무것도 두지 않고 그 지문(ask)이 든 오류를 던져요(부른 쪽이 모아서 한 번에 물음, core/placeAsk.mjs) */
const askWhenAttaching = (bytes, { name, placeOk }) => {
  if (placeOk === null) unasked.add(bytes);
  return content.checkPlace(bytes, { name, placeOk, attaching: true, later: true }).catch((e) => { throw e?.code ? e : unreadable(name); }); // 까닭이 없는 오류: 위치를 빼는 일꾼이 멈췄거나 읽다 멎음
};
const stageAsked = keeping(async (files, slot, scope, { name, bytes }) => {
  const still = holdSession();
  fileKeep.check(bytes.byteLength);
  files.admit(slot, name, bytes.byteLength);
  const plain = await askWhenAttaching(bytes, { name });
  still();
  return keepStaged(scope, files.stage(slot, { name, bytes: plain.bytes, placeOk: plain.placeOk }), still);
});
/** 붙여 둔 파일(rec)을 남겨요. 남길 자리가 없으면 붙이지 않고 까닭을 알려요. 찍은 위치가 남았는데 묻지 못한 것(placeOk: null, 옛 폰이 올린 것)은 이번 실행 동안만 둬요. */
async function keepStaged(scope, rec, still) {
  const { files } = keptPlace(placeOf(scope));
  try { await keepCopy(scope, rec, {}, still); } catch (e) {
    if (!files.staged.has(rec.id)) return rec; // 남기는 사이에 뺐거나 보냄
    files.discard(rec.id);
    throw e;
  }
  saveScreen();
  return rec;
}
/** still: 붙이기 시작한 로그인 그대로인지(holdSession). 기다리는 사이 계정이 바뀌면 다음 계정의 자리에 적지 않게 넣기 바로 앞에서 봐요. */
async function keepCopy(scope, rec, more = {}, still = holdSession()) {
  const at = placeOf(scope);
  const { path, placeOk } = keptPlace(at).files.staged.get(rec.id) || {};
  if (!path || placeOk === null) return;
  const bytes = await readFile(path);
  still();
  await fileKeep.put(rec.id, bytes, { ...at, group: 'ai', placeOk, name: rec.name, mime: rec.mime, image: rec.image, ...(rec.posted ? { posted: rec.posted } : {}), ...more });
}
/** 정말 줄 서게 된 지시의 파일: 폰이 올린 것은 아직 남기지 않았으니 여기서 남겨요(Mac 에서 붙인 것은 이미 있음). 폰이 들고 있던 것(phone)은 이제 이 지시의 것이에요 */
async function keepQueued(scope, item) {
  const at = placeOf(scope);
  const { files, slot } = keptPlace(at);
  for (const { id, file, ...info } of item.kept) {
    if (!fileKeep.get(id)) {
      if (info.placeOk === null) continue; // 찍은 위치가 남았는데 묻지 못한 것은 따로 남기지 않아요
      const bytes = await readFile(join(files.roomDir(slot), item.batch, file));
      if (!queueKeep.waits(item.id)) return;
      await fileKeep.put(id, bytes, { ...at, group: 'ai', ...info });
    }
    if (fileKeep.get(id)?.phone) fileKeep.note(id, { phone: '' });
  }
}
/** 남겨 둔 것을 붙여 둔 것으로 되살려요. 내용은 보거나 보낼 때 꺼내요. */
function restage(row) {
  const { files, slot } = keptPlace(row);
  return files.restore(slot, row, () => fileKeep.read(row.id));
}
function uncommitted(scope, out) {
  if (!out?.batch) return [];
  const { files, slot } = keptPlace(placeOf(scope));
  return files.uncommit(slot, out);
}
/** 시작하지 못한 지시의 파일을 붙여 둔 것으로 돌려놓아요(줄에서 취소함) → 화면에 줄 목록 */
function returnFiles(scope, out) {
  const back = uncommitted(scope, out);
  for (const rec of back) void keepCopy(scope, rec).then(saveScreen, () => {}); // 자리가 없으면 이번 실행 동안만 둠
  return back;
}
// 폰에서 줄의 지시를 취소해 돌려준 파일: 내용은 이 Mac 에만 있고 폰은 번호만 들고 있어요. 그 폰이 다시 보내거나 뺄 때까지 폰의 표시(phone)를 붙여 남기고, 이 Mac 의 화면에는 보이지 않아요.
// 폰이 알려 주지 못하고 사라지면(로그아웃·앱 삭제) 폰의 쓰던 글과 같은 기한(mobile draftStore.js)에 치워요.
const PHONE_KEEP_MS = 30 * 24 * 3600e3;
function returnToPhone(scope, out, phone) {
  const { files } = keptPlace(placeOf(scope));
  const back = uncommitted(scope, out);
  for (const rec of back) {
    files.staged.get(rec.id).phone = true; // Mac 입력칸의 개수 한도에 세지 않음
    if (phone) void keepCopy(scope, rec, { phone }).catch(() => {});
  }
  return back;
}
/** 폰이 가리킨 번호가 그 파일이면 붙여 둔 것으로 되살려요(이 Mac 을 다시 켠 뒤에도) → { key: 작업 또는 방, from: 폰, size, image } */
function phoneKept(id) {
  const row = fileKeep.get(id);
  if (!row?.phone) return null;
  restage(row);
  return { key: row.key || row.roomId, from: row.phone, size: row.size, image: row.image };
}
const phoneRows = () => fileKeep.list().filter((r) => r.phone);
// 화면이 켤 때 부름: ids(주 창만)는 초안과 보내지 못한 글이 가리키는 번호. 어디에도 없는 파일은 지우고, 남은 것을 되살려 알려 줘요.
handle('kept:list', (ids) => {
  if (!orchestrator.me || !fileKeep.ready) return null; // 로그인 전이거나 이번에는 읽을 수 없음: 화면은 적어 둔 번호를 그대로 둬요
  if (Array.isArray(ids) && fileKeep.missed([...ids, ...queueKeep.fileIds()])) send('ai:notice', { roomId: null, text: t('main.fileKeep.missed') }); // 치워 둔 파일이 입력칸이나 보낼 글에 붙어 있었을 때만
  if (Array.isArray(ids) && queueKeep.ready) fileKeep.only([...ids, ...queueKeep.fileIds(), ...phoneRows().filter((r) => r.at > Date.now() - PHONE_KEEP_MS).map((r) => r.id)], !queueKeep.lost);
  return fileKeep.list().filter((row) => !row.phone).map((row) => {
    if (row.group !== 'room') return { group: row.group, ...restage(row) };
    if (row.up) void adoptKept(row).catch(() => {});
    return keptRoomFile(row);
  });
});
handle('kept:drop', (ids) => { if (orchestrator.me && Array.isArray(ids)) fileKeep.drop(ids); return true; });
const keptRoomFile = ({ id, group, roomId, name, size, mime, image, w, h, up }) => ({ group, keep: id, roomId, id: up || '', name, size, mime, image, ...(w > 0 && h > 0 ? { w, h } : {}) });
/** 앱을 끄기 전에 방에 올려 둔 파일을 다시 글에 붙일 수 있게 해요(열쇠는 남겨 둔 것). 동영상은 첫 장면도 다시 읽어요. */
async function adoptKept(row) {
  const look = /^video\//.test(row.mime) && content.videoLook ? fileKeep.read(row.id).then((bytes) => bytes && content.videoLook({ name: row.name, bytes })) : null;
  await content.adoptFile(row.roomId, row.up, { ...row, look });
}
/** 남겨 둔 파일을 방에 올려요. 서버에 이미 있으면 같은 번호를 돌려받고(다시 올리지 않음), 서버가 치웠으면 새로 올려요. still: 보내기를 누른 로그인인지(holdSession) */
async function uploadKept(row, still = holdSession()) {
  const bytes = await fileKeep.read(row.id);
  still();
  // 이번에만 못 읽었을 수 있어 '고른 파일을 읽을 수 없음'(unreadable, 화면이 칸과 사본을 함께 치움)으로 답하지 않아요: 칸에 실패로 남아 다시 올릴 수 있어요
  if (!bytes) throw Object.assign(missing([row]), { code: 'keep_unread' });
  const send = async (seal) => {
    const up = await content.uploadFile(row.roomId, bytes, { name: row.name, mime: row.mime, seal, placeOk: row.placeOk });
    fileKeep.note(row.id, { seal, up: up.id, ups: [...new Set([...(row.ups || []), up.id])], image: !!up.image, ...(up.w > 0 && up.h > 0 ? { w: up.w, h: up.h } : {}) });
    return { ...up, keep: row.id };
  };
  try { return await send(row.seal); } catch (e) {
    if (e.place) fileKeep.drop([row.id]); // 위치가 남은 것을 그대로 보내지 않겠다고 함
    if (e?.code !== 'file_changed') throw e;
    still();
    // 서버에 그 줄만 남고 내용이 치워졌거나, 앱이 바뀌어 위치를 빼는 법이 달라졌음: 새 열쇠로 새로 올려요
    return send(newSeal(e.digest || row.seal.digest));
  }
}
/** 글 보내기: 붙인 파일이 서버에서 치워졌으면(24시간) 남겨 둔 것을 다시 올려 한 번 더 보내고, 보냈으면 남겨 둔 것을 지워요. */
async function requestWithKept(method, path, body, still = holdSession()) {
  const m = method === 'POST' && Array.isArray(body?.files) && body.files.length ? /^\/api\/rooms\/(\d{1,15})\/messages$/.exec(path) : null;
  if (!m) return content.request(method, path, body);
  const rows = body.files.map((id) => fileKeep.byUp(Number(m[1]), id));
  saveScreen();
  let out;
  try { out = await content.request(method, path, body); } catch (e) {
    if (e?.code !== 'bad_file' || rows.some((r) => !r)) throw e;
    const files = [];
    for (const row of rows) files.push((await uploadKept(row, still)).id);
    still();
    out = await content.request(method, path, { ...body, files });
  }
  fileKeep.drop(rows.filter(Boolean).map((r) => r.id));
  return out;
}
/** 방의 첨부 내용: 아직 보내지 않은 내 파일이면 남겨 둔 것(연결이 없거나 서버가 치웠어도 보임), 아니면 서버에서 */
async function roomFileBytes(roomId, fileId) {
  const row = fileKeep.byUp(roomId, fileId);
  const bytes = row && await fileKeep.read(row.id);
  return bytes ? { bytes, mime: row.mime, name: row.name } : content.downloadFile(roomId, fileId);
}
// 폰에서 받은 지시의 번호(두 번 일하지 않게)
const phoneAsks = new AskLedger({ dir: scopeDir, seal: (bytes) => sealLocal(1, 'asks', bytes), open: (blob) => openLocal(1, 'asks', blob), warn: (text, e) => appLog.warn('remote', text, e) });
orchestrator.on('queueKept', () => send('ai:queueKept', null));
handle('ai:queueKeptList', () => {
  if (!orchestrator.me || !fileKeep.ready) return [];
  orchestrator.askAgain(queueKeep.asks());
  return queueKeep.take().map((x) => ({ ...x, files: x.files.map((id) => fileKeep.get(id)).filter(Boolean).map(restage) }));
});
handle('ai:queueKeptDone', (ids) => { if (orchestrator.me && Array.isArray(ids)) queueKeep.done(ids.map(String)); return true; });
let keyAside = ''; // 기록 열쇠가 풀리지 않아 붙인 파일까지 옮겨 둔 폴더(바로 뒤의 fileKeep.load 가 씀)
// 내 AI 기록을 열지 못했으면(파일·열쇠가 깨짐) 예전 것은 옆에 남겨 두고 새로 시작했다고 알립니다.
setAiLogProblem((kind, detail) => {
  if (kind === 'read') return void appLog.warn('ailog', `작업 공간 기록을 지금 읽지 못해 그대로 둬요 (${detail})`); // hangul-ok: log
  appLog.warn('ailog', `작업 공간 기록을 열지 못해 새로 시작해요 (${kind}${kind === 'room' ? ` 방 ${detail}` : ''})`); // hangul-ok: log
  if (kind === 'key') { keyAside = detail; send('ai:notice', { roomId: null, text: t('main.app.couldntOpenWorkArea') }); }
  else if (kind === 'room') send('ai:notice', { roomId: detail, text: t('main.app.workAreaReadFailed', { where: thisRoom(roomStates.get(detail), '의', t), kind: roomKind(roomStates.get(detail)) }) }); // hangul-ok: Korean-only josa argument of a dictionary sentence
});
// 기록이 넘쳐 오래된 줄이 빠지면 그 줄에 붙어 있던 파일도 지웁니다.
setTrimHandler((roomId, dropped) => {
  for (const e of dropped) {
    if (e?.batch) aiFiles.removeBatch(roomId, e.batch);
    if (e?.type === 'answer') reviewDrafts.drop(roomId, e.id);
  }
});
// PDF 미리보기를 만들 때만 잠깐 쓰는 임시 폴더. 앱을 켤 때 남은 것을 지웁니다.
const previewTmp = join(app.getPath('userData'), 'preview-tmp');
try { rmSync(previewTmp, { recursive: true, force: true }); } catch {}
const videoFits = new VideoFits({ root: previewTmp }); // 큰 동영상 줄이기
// 에이전트 대화의 도구 결과 이미지·긴 출력 전체(ai/aiStore.mjs): 계정마다 잠가서 두고(로그인할 때 setAiStoreScope), 하루에 한 번 30일 넘게 안 쓴 것·500MB 넘는 몫을 지웁니다.
try { configureAiStore(join(app.getPath('userData'), 'ai-store'), { safeStorage }); } catch {}
setInterval(() => { try { pruneAiStore(); } catch {} }, 24 * 3600e3).unref?.();
// 작업마다 그 작업의 도구가 다룬 파일(폴더 밖 파일은 이 목록에 있을 때만 열기, touchedFiles.mjs). 진행·기록을 화면에 넘길 때 채웁니다.
const touched = new TouchedFiles();
orchestrator.approvalUndo = new ApprovalUndo({ load: () => store.get('approvalUndone'), save: (list) => store.set('approvalUndone', list), changed: () => { for (const w of appWindows()) w.webContents.send('approval:undos', orchestrator.approvalUndo.view()); } });
orchestrator.on('notice', (roomId, text, act = '') => send('ai:notice', { roomId, text, ...(act ? { act } : {}) }));
// 홈 세션의 알림은 채널의 것과 다른 통로(solo:*)로 보냅니다(화면이 방 번호로 다루는 곳에 섞이지 않게).
orchestrator.on('session', (roomId) => (isSolo(roomId) ? send('solo:session', { key: roomId }) : send('ai:session', { roomId })));
orchestrator.on('soloMoved', (key, was, now) => remoteAi.soloMoved(key, was, now));
orchestrator.on('soloList', details => { send('solo:list', details || {}); remoteAi.soloChanged(); });
orchestrator.on('soloRead', () => remoteAi.soloChanged());
orchestrator.on('workspace', (roomId) => { send('ws:changed', { roomId }); remoteAi.workspace(roomId); });
// 서버에 작업 공간 있음·상태·플랫폼(평문)과 보이기용 값(내 열쇠로 잠근 sealed: 이름·브랜치 이름·최근 요약 3줄)을 올려요(workspaceSync.mjs).
const workspaceSync = new WorkspaceSync({
  api: (method, path, body) => secureConn.api(method, path, body),
  me: () => (vault.unlocked && vault.me ? { userId: vault.me.userId, publicKey: vault.me.publicKey, privateKey: vault.me.privateKey } : null),
  record: (roomId) => workspaces.get(roomId), save: (roomId, patch) => workspaces.save(roomId, patch, 'takeover'), recent: (roomId) => workspaces.recent(roomId), title: (roomId) => search.rooms.get(roomId)?.title || '',
  enabled: () => orchestrator.me?.features?.workspaces === true, device: () => String(store.get('deviceId') || ''), deviceName: () => macShownName(),
  // 서버 줄이 다른 Mac 의 것: 이 Mac 의 작업 공간은 그대로 두고 패널·폰에 알림 줄(바뀔 때만 저장해 다시 올리기가 돌지 않게)
  onElsewhere: (roomId, other) => {
    const rec = workspaces.get(roomId);
    if (!rec) return;
    const name = other ? String(other.name || '') : null;
    if ((rec.elsewhere ? String(rec.elsewhere.name || '') : null) === name) return;
    workspaces.save(roomId, { elsewhere: other ? { name, at: new Date().toISOString() } : undefined }, 'elsewhere');
  },
  warn: (t, e) => appLog.info('workspace', t, e),
});
// 열기 전에 서버 줄이 다른 Mac 의 것인지 봐요(작업 공간은 방 × 사람마다 하나, orchestrator.openWorkspace).
orchestrator.workspaceOwner = (roomId) => workspaceSync.owner(roomId);
// 넘겨받기: 확인 창을 거친 열기(orchestrator.openWorkspace 의 confirmTakeover)만 부르는 한 길(workspaceSync.allowTakeover)
orchestrator.workspaceTakeover = (roomId, other) => workspaceSync.allowTakeover(roomId, other); // 확인 창에서 본 서버 줄(device·rev·at)
// 시작·다시 연결 때 한 번 맞추기: 도는 차례가 없는데 'working' 으로 남은 레코드(앱이 죽음)는 쉼으로 되돌리고, 이 Mac 의 레코드를 서버에 올리고,
// 꺼진 동안 닫아 서버에만 남은 이 Mac 의 줄은 지워요(workspaceSync.reconcile).
async function reconcileWorkspaces() {
  if (!orchestrator.me) return;
  const ids = workspaces.rooms();
  for (const id of ids) {
    const rec = workspaces.get(id);
    if (rec?.state === 'working' && !orchestrator.running.has(id)) workspaces.save(id, { state: 'idle' }, 'reconcile');
  }
  const r = await workspaceSync.reconcile(ids);
  if (r.deleted) appLog.info('workspace', `서버에 남은 작업 공간 줄을 지웠어요 (${r.deleted}개)`); // hangul-ok: log
}
// 방이 없어졌을 때(나감·삭제·꺼진 동안 없어짐) 그 방 작업 공간 정리(workspace.mjs retire): 변경이 없으면 닫기와 같게, 있으면 작업 폴더를 남기고 "대화 없음"으로.
// title: 남긴 작업 폴더를 설정에서 알아볼 대화 이름. 방의 자료를 지우기 전에 읽어 둔 것을 넘겨요(지운 뒤에는 알 수 없음).
const knownRoomTitle = (roomId) => roomStates.get(roomId)?.title || search.rooms.get(roomId)?.title || '';
function retireWorkspace(roomId, title = knownRoomTitle(roomId)) {
  if (!workspaces.has(roomId)) return Promise.resolve();
  return orchestrator.retireWorkspace(roomId, { title }).then((r) => {
    if (r.kept) appLog.info('workspace', `없어진 대화의 작업 폴더에 커밋하지 않은 변경이 있어 남겨 뒀어요 (대화 ${roomId})`); // hangul-ok: log
    if (r.closed || r.kept) send('ws:leftovers');
  }).catch((e) => appLog.warn('workspace', '없어진 대화의 작업 공간을 정리하지 못했어요', e)); // hangul-ok: log
}
// 방별 상태가 조정부에서 바뀜(바로 쓰기의 기준 번호가 정해짐): 화면이 그 방의 상태를 다시 받게 알립니다.
orchestrator.on('local', (roomId) => send('room:localChanged', roomLocal(roomId)));
// 앱이 방식을 바꿈(계획을 승인하며 고름, 가져온 작업이 떠나 채널의 방식이 돌아옴): 보고 있는 Mac·폰의 칩을 다시 읽게
orchestrator.on('options', (scope, ai) => { send('ai:options', { ai, ...(isSolo(scope) ? { key: scope } : { roomId: scope }) }); remoteAi.optionsChanged(scope); });
orchestrator.on('activity', (roomId) => (isSolo(roomId) ? send('solo:activity', { key: roomId, activity: orchestrator.activity(roomId) }) : send('ai:activity', { roomId, activity: orchestrator.activity(roomId) })));
orchestrator.on('error', (roomId, e) => (isSolo(roomId) ? send('solo:error', { key: roomId, message: e.message }) : send('ai:error', { roomId, message: e.message })));
orchestrator.on('log', (roomId, entry) => {
  if (!entry) return;
  if (entry.type === 'answer' && entry.status !== 'pending') reviewDrafts.drop(roomId, entry.id);
  // 에이전트 대화의 답 알림(화면의 알림 줄)이 대화 이름을 쓸 수 있게 이름을 같이 보내요.
  if (isSolo(roomId)) send('solo:log', { key: roomId, entry, name: entry.type === 'ai' ? stripBidi(orchestrator.solo.store?.get(roomId)?.name || '').slice(0, 60) : '' });
  else send('ai:log', { roomId, entry });
  notifyAiDone(roomId, entry);
  if (!(entry.type === 'error' && !entry.limit && routineRuns.has(roomId))) agentPush.done(roomId, entry); // 되풀이의 실패는 runRoutine 이 한 번만 알림. 홈 세션의 끝남·실패·한도: 잠시 뒤에도 읽지 않았으면 폰 알림
});
// 내 비공개 대화의 답(type 'ai')이 끝났는데 앱이 뒤에 있으면 macOS 알림을 띄웁니다. 누르면 그 방의 내 AI 창을 엽니다.
// 같은 줄이 고쳐져 다시 오면(되돌리기 표시 등) 다시 알리지 않습니다. 답 내용은 알림에 넣지 않습니다(이 Mac 화면 밖으로 내보내지 않게).
const aiDoneSeen = new Set();
function notifyAiDone(roomId, entry) {
  // 흐름 작업의 답·놓친 내용 요약에는 띄우지 않습니다(진행 현황·요약 창에서 따로 알림).
  if (entry.type !== 'ai' || entry.flowWork || entry.summary || entry.id == null || aiDoneSeen.has(`${roomId}:${entry.id}`)) return;
  if (aiDoneSeen.size > 500) aiDoneSeen.clear();
  aiDoneSeen.add(`${roomId}:${entry.id}`);
  const focused = !!BrowserWindow.getFocusedWindow();
  if (!notifySupported() || !allowedNow((prefs) => shouldNotifyAiDone(prefs, { appFocused: focused }))) return;
  const title = stripBidi(orchestrator.titles.get(roomId) || '').slice(0, 60);
  // 홈 대화: "세션 이름 · 답했어요" / "작업에 답이 왔어요."(이름은 제목에만). 채널: 지금처럼 채널 이름만(답 내용은 넣지 않음).
  const n = isSolo(roomId)
    ? new Notification({ title: notifyWho(roomId, t('desktop.notify.aiDoneSolo'), ''), body: t('desktop.notify.aiDoneSoloBody') })
    : new Notification({ title: t('desktop.notify.aiDoneArea'), body: title ? t('desktop.notify.aiDoneAreaBody', { where: roomPlace(roomStates.get(roomId), title, '에서', t), title, kind: roomKind(roomStates.get(roomId)) }) : t('desktop.notify.aiDoneAreaBodyPlain') }); // hangul-ok: Korean-only josa argument of a dictionary sentence
  n.on('click', () => { showPrimaryWindow(); if (isSolo(roomId)) send('ui:openSolo', { key: roomId }); else send('ui:openRoom', { roomId, ai: true }); });
  n.show();
}
// 되풀이(예약 작업)가 실패했거나 앱이 건너뜀: 앱이 뒤에 있으면 macOS 알림. 누르면 그 작업을 엽니다. 되풀이 실패는 처음 한 번만(routineTell).
// 실패한 까닭은 넣지 않습니다(플랫폼이 쓴 글이라 명령·경로가 섞일 수 있음, 작업 정보에서 봄). 건너뛴 까닭은 앱이 쓴 글이라 그대로.
function notifyRoutine(key, result, why) {
  if (!notifySupported() || BrowserWindow.getFocusedWindow() || !allowedNow((prefs) => osNotifyAllowed(prefs))) return;
  const failed = result === 'failed';
  const n = new Notification({ title: notifyWho(key, t(failed ? 'desktop.notify.routineFailed' : 'desktop.notify.routineSkipped'), ''), body: failed ? t('desktop.notify.routineFailedBody') : why });
  n.on('click', () => { showPrimaryWindow(); send('ui:openSolo', { key }); });
  n.show();
}
// 한도가 풀려 이어 가기를 시작함: 앱이 뒤에 있으면 macOS 알림 한 번(알림 설정을 따름). 누르면 그 대화를 엽니다.
// 제목은 "세션 이름 · 이어서 진행해요"(채널은 채널 이름), 본문은 까닭 한 줄. 플랫폼 이름은 넣지 않아요(2026-12-21).
orchestrator.on('limitResume', (scope, w) => {
  if (!notifySupported() || BrowserWindow.getFocusedWindow() || !allowedNow((prefs) => prefs.notifications !== false)) return;
  const who = isSolo(scope) ? soloNotifyName(scope) : stripBidi(String(w?.title || '')).trim().slice(0, 80) || t('desktop.notify.agentTask');
  const n = new Notification({ title: t('desktop.notify.withWho', { who, what: t('ai.limitWait.notifyWhat') }), body: t('ai.limitWait.notifyBody') });
  n.on('click', () => { showPrimaryWindow(); if (isSolo(scope)) send('ui:openSolo', { key: scope }); else send('ui:openRoom', { roomId: scope, ai: true }); });
  n.show();
});
// 내 AI 의 진행(조각): 조정부가 약 50ms 묶어 바뀐 조각만 넘깁니다. 모든 창(별도 창 포함)에 보냅니다.
orchestrator.on('live', (roomId, payload) => {
  if (Array.isArray(payload?.changes)) touched.addParts(roomId, payload.changes.map((c) => c?.part));
  return isSolo(roomId) ? send('solo:stream', { key: roomId, ...payload }) : send('ai:stream', { roomId, ...payload });
});
// 진행 처음 상태·기록을 화면에 넘기면서 그 안의 다룬 파일을 기억합니다.
const withTouched = (scope, value, entries) => { try { if (entries) touched.addEntries(scope, entries); else touched.addParts(scope, value?.live?.parts); } catch {} return value; };
// 원격 내 AI(docs/remote-ai.md): 같은 사용자의 폰이 이 Mac 의 내 AI 를 씁니다. 실행은 아래의 기존 경로(홈 대화·채널의 내 AI·승인)를 그대로 타고,
// 폰이 보고 있는 범위의 진행만 폰용으로 줄여 보냅니다. 폰에서 온 요청은 Mac 에 확인 창을 띄우지 않고, 확인이 필요하면 폰에서 물어요(soloRunner.mjs askPhone).
// 폰에 보낼 도구 결과 이미지(remoteImage.mjs): 작은 판(aiImageThumb)과 크게 볼 때의 선명한 판(aiImageFull)을 따로 기억하고, 만들기는 한 번에 하나씩. 계정이 바뀌면 비웁니다.
const aiImages = remoteImages({ read: imageBytes, sizeOf: imageSize, decode: (b) => nativeImage.createFromBuffer(b), check: () => needUser() });
// 폰에 보일 내가 보낸 사진(sentImages.mjs): 그 범위의 그 말에 붙은 그림만. 채널 첨부는 aiFiles, 홈 대화 첨부는 soloFileAt 이 찾아요.
// 폰이 부르는 첨부 읽기는 모두 openPlain 판정(remoteFile.mjs): 에이전트가 첨부 폴더의 파일을 파이프(열면 멈춤)·링크·하드 링크로 바꿔도 읽지 않아요.
const sentFileAt = (scope, ref) => (isSolo(scope) ? soloFileAt(scope, ref) : aiFiles.resolve(scope, ref));
const sentPlainAt = (scope, ref) => {
  const at = sentFileAt(scope, ref);
  const path = plainPath(at.path);
  closeSync(openPlain(path).fd); // 첫 장면은 경로로 그려서 그리기 전에 한 번 봐요
  return { ...at, path };
};
const sentPics = sentImages({
  log: (scope) => orchestrator.shellAttachmentLog(scope),
  read: (scope, ref) => readPlain(sentFileAt(scope, ref).path),
  sizeOf: imageSize, decode: (b) => nativeImage.createFromBuffer(b), check: () => needUser(),
  look: async (scope, ref) => agentLook(sentPlainAt(scope, ref), readPlain),
  readPart: (scope, ref, at, length) => readPlainPart(sentFileAt(scope, ref).path, at, length),
});
// 내 계정의 보내기 동의(원격 요청의 확인과 묻기 안내의 철회 확인이 함께 씀)
const myAiConsents = async () => { needUser(); return conn.api('GET', '/api/me/ai-consents'); };
const askNotice = createAskNotice({ store, consents: myAiConsents, who: () => accountMark(orchestrator), changed: () => send('prefs:changed', prefsNow()) });
// 이 Mac 에서 시작한 일의 철회 확인: 보내기 바로 앞(orchestrator.checkConsent)과 화면에서 보내기를 누른 때(askConsent). 새로 읽을 때마다 도는 일 가운데 거둔 것을 멈춰요
const sendConsent = createSendConsent({ store, consents: myAiConsents, who: () => accountMark(orchestrator), online: () => conn.connected, changed: (now) => {
  // 한쪽이 실패해도 다른 쪽은 그대로 멈춰요
  try { orchestrator.withdraw(now); } catch (e) { appLog.warn('ai', '보내기 동의를 거둔 일을 다 멈추지 못했어요', e); } // hangul-ok: 이 Mac 의 기록(appLog)
  try { svcRunner.withdraw(now.grants, now.off); } catch (e) { appLog.warn('ai', '보내기 동의를 거둔 서비스 봇을 멈추지 못했어요', e); } // hangul-ok: 이 Mac 의 기록(appLog)
  const asks = [...askRuns.values()].filter((run) => askNotice.seen(run.agent, run.assist));
  if (asks.length) void askNotice.sync().then(() => { for (const run of asks) if (!askNotice.seen(run.agent, run.assist)) run.ac.abort('consent'); });
} });
const consentOff = sendConsent.withdrawn;
orchestrator.consentOff = consentOff;
svcRunner.consentOff = consentOff;
// 폰의 도구 화면(remoteTools.mjs)
const remoteTools = createRemoteTools({
  tools, bad: () => Object.assign(localError(t('main.remoteAi.couldntProcessRequest')), { code: 'bad_request' }), warn: (what, e) => appLog.warn('tools', `phone ${what}`, e),
  smallLogo: (url) => { const img = nativeImage.createFromDataURL(url); return img.isEmpty() ? '' : img.resize({ width: 128 }).toDataURL(); },
});
// 화면의 보내기 → 그 일이 보내는 것(sendConsent.mjs workGrants). 거둔 것이 있으면 처리하기 전에 돌려보내고, 화면이 지금 있는 동의 창으로 물어 허용하면 같은 요청을 다시 불러요(src/lib/sendConsent.js).
const roomWork = (roomId, files = []) => orchestrator.sends(roomNo(roomId), { files });
const soloWork = (key, files = []) => orchestrator.sends(soloNo(key), { files });
const attached = (staged, ids) => (Array.isArray(ids) ? ids : []).map((id) => staged.get(id)).filter(Boolean);
const queueWork = (no) => (scope, id, mode) => (['send', 'steer'].includes(mode) ? orchestrator.sends(no(scope), orchestrator.waiting.get(no(scope))?.find((x) => x.id === id)) : []);
// 기준 문서 카드가 확인을 기다리면, 방향을 올리거나 그만둘 때 할 일 제안 조사가 바로 이어져요(flowRunner planAfterSave)
const planNext = (roomId, action, id = roomNo(roomId), brief = orchestrator.flow.currentBrief(id)) => store.room(id).brief?.confirm === 'wait'
  && (action === 'post' || !orchestrator.flow.drafts.has(id)) && (action !== 'discard' || (!brief?.summary && !brief?.diff?.length));
// 새로 보내는 요청을 더하면 여기에도 넣어요. 보내지 않는 것은 까닭과 함께 test/sendTable.test.mjs 에 적어요(둘 다 없으면 시험이 떨어져요).
const SENDS = {
  ...Object.fromEntries(['ai:steer', 'ai:side', 'ai:retry', 'ai:reviewWorkspaceDecision', 'flow:start', 'flow:resume', 'flow:note', 'flow:plan', 'flow:answerPlan', 'flow:review',
    'ai:redraft', 'flow:brief', 'flow:reviewAccept', 'flow:reviewFromAnswer', 'ws:handoff', 'ws:handoffRetry', 'ws:taskCarry', 'ws:continueChannelWork'].map((name) => [name, (roomId) => roomWork(roomId)])),
  'ws:open': (roomId, carry, skipFirst) => (skipFirst !== true && orchestrator.firstWorkStatus(workspaces.get(roomNo(roomId))) === 'failed' ? roomWork(roomId) : []), // 끝내지 못한 첫 작업을 다시 보낼 때만
  'ai:review': (roomId, entryId, action) => (action === 'retry' ? roomWork(roomId) : []),
  'flow:resolveResult': (roomId, entryId, action) => (action === 'answer' && orchestrator.logs.readLog(roomNo(roomId)).find((x) => x.id === entryId)?.taskId != null ? roomWork(roomId) : []), // 답하면 그 할 일을 이어 해요
  'flow:direction': (roomId, action, payload) => ((action === 'revise' ? !payload?.fields : ['post', 'propose', 'discard'].includes(action) && planNext(roomId, action)) ? roomWork(roomId) : []),
  'flow:setAuto': (roomId, on) => (on === true ? roomWork(roomId) : []), // 켜면 할 일 제안 조사가 바로 돌 수 있어요
  ...Object.fromEntries(['solo:steer', 'solo:side'].map((name) => [name, (key) => soloWork(key)])),
  'ai:chat': (roomId, text, ids) => roomWork(roomId, attached(aiFiles.staged, ids)),
  'solo:chat': (key, text, ids) => soloWork(key, attached(soloFiles.staged, ids)),
  'ai:rewrite': (roomId) => workGrants(orchestrator.aiOf(roomNo(roomId)), { rewrite: true }),
  'ai:queue': queueWork(roomNo), 'solo:queue': queueWork(soloNo),
  'ai:limitAction': (roomId, action) => (action === 'now' ? roomWork(roomId) : []), 'solo:limitAction': (key, action) => (action === 'now' ? soloWork(key) : []),
};
// 누른 화면의 계정이 지금 계정일 때만 받는 요청: AI 에게 보내거나, 명령을 돌리거나, AI 가 할 일을 시작·예약하는 것(위의 것 모두 포함).
// 계정을 바꾸는 동안 메인이 화면보다 먼저 새 계정이 돼서, 없으면 앞 계정에서 누른 글이 새 계정으로 가요. 넣지 않은 것은 test/sendTable.test.mjs 에 까닭과 함께.
const BY_SENDER = new Set([...Object.keys(SENDS),
  'ai:shell', 'solo:shell', 'ai:summarize', 'ask:start', 'ai:share', 'ws:handoffPost', 'ws:platform', 'ws:taskChange', 'ai:adoptSession', 'solo:routine', 'scheduled:add',
  'tasks:add', 'tasks:update', 'flow:advance', 'flow:pass', 'flow:consultSend', 'flow:consultAnswer', 'flow:consultReask', 'flow:resolveAssigned', 'flow:claim', 'flow:resolvePlan',
  'svcBots:ask', 'svcBots:runNow', 'svcBots:retry', 'svcBots:retryRun', 'svcBots:approve', 'svcBots:extAct', 'svcBots:resendReply', 'svcBots:create', 'svcBots:finish', 'svcBots:saveTrigger', 'svcBots:saveTriggerText',
  'tools:companyMarket']); // 회사 마켓은 AI 에게 보내지 않지만, 앞 계정에서 누른 주소가 새 계정의 회사에 들어가면 안 돼요
function mustBeSender(channel, by) {
  if (orchestrator.me && BY_SENDER.has(channel) && !(by && sentBy(by))) throw localError(t('main.app.accountChangedSoPrevious'), { code: 'session_changed' });
}
async function askConsent(channel, args) {
  if (!orchestrator.me || !SENDS[channel]) return;
  const off = await consentOff(SENDS[channel](...args).filter((g) => g.provider), { where: args[0], pressed: true });
  if (off.length) throw localError(t('notes.local.orch.consentOff'), { code: 'consent_off', grants: off });
}
const remoteAi = new RemoteAi({
  send: (msg) => conn.send(msg),
  me: () => (vault.unlocked && vault.me ? { userId: vault.me.userId, publicKey: vault.me.publicKey, privateKey: vault.me.privateKey, signPublicKey: vault.me.signPublicKey, signKey: vault.me.signKey } : null),
  device: () => String(store.get('deviceId') || ''),
  prefs: () => { const p = prefsNow(); return { remoteAi: p.remoteAi !== false, remoteApprovals: p.remoteApprovals !== false }; },
  deps: {
    info: remoteInfo,
    aiConsents: myAiConsents,
    aiProvider: async (scope, target) => {
      needUser();
      if (scope === 'ask') return askAgent()?.id;
      if (scope === 'private') return parseSolo(soloNo(target)).ai;
      if (scope === 'service') return remoteSvc.provider(target);
      const roomId = roomNo(target);
      const { me } = await conn.api('GET', `/api/rooms/${roomId}?limit=1`);
      return scope === 'rewrite' ? me?.ai : orchestrator.workspaceAi(roomId, me?.ai || null);
    },
    limits: remoteLimitsNow,
    // 설정 › 작업 공간 규칙(보기만, 폰 설정의 '작업 공간'): 화면(Settings.jsx AiRules)과 같은 기본값
    rules: () => { const p = prefsNow(); return { reviewBeforeShare: !!p.reviewBeforeShare, aiAutoAnswer: !!p.aiAutoAnswer, flowAutoJoin: p.flowAutoJoin !== false, askAi: p.askAi !== false, remoteAi: p.remoteAi !== false, remoteApprovals: p.remoteApprovals !== false, investigateWithMySettings: !!p.investigateWithMySettings, aiAutoResume: p.aiAutoResume !== false, limits: p.limits || { perAskerPerHour: 10, totalPerHour: 30, concurrent: 2 }, usageWarnAt: usageWarnAt(p.usageWarnAt) }; },
    // 읽어 둔 목록을 줍니다. 다만 Mac 앱을 켠 뒤 에이전트 화면을 한 번도 열지 않아 Claude·Codex 목록을 아직 읽지 않았으면 이번에 읽습니다
    // (폰 확인: Mac 의 대화 78개 가운데 ohabout이 직접 아는 1개만 보였음).
    // 읽다 실패한 플랫폼도 다시 읽어요(owed. again: 폰에서 사람이 다시 시도함). failed·waiting: 아직 한 번도 읽지 못한 플랫폼. 보일 것이 하나도 없으면 "작업이 없음"이 아니라 실패로 답해요
    soloList: async (again) => {
      needUser();
      const { rows, failed, waiting } = await orchestrator.solo.phoneList(again);
      if (failed.length && !rows.length) throw localError(t('main.soloSessions.couldntReadList'));
      return { rows, failed, waiting };
    },
    soloHistory: async (key, cursor) => {
      needUser();
      const user = orchestrator.me?.id;
      const page = await orchestrator.solo.history(soloNo(key), cursor === null ? null : cleanText(cursor, 2000, 'readPosition'));
      if (user && user === orchestrator.me?.id) sentPics.remember(soloNo(key), page?.entries); // 읽는 사이 계정이 바뀌었으면 기억하지 않음
      return page;
    },
    asks: phoneAsks,
    askEntry: (scope, askId) => (typeof scope === 'number' ? orchestrator.shellAttachmentLog(roomNo(scope)) : orchestrator.shellAttachmentLog(soloNo(scope))).findLast((e) => e.askId === askId) || null,
    soloFresh: () => orchestrator.solo.freshList(),
    soloRecent: (key) => (orchestrator.me ? orchestrator.shellAttachmentLog(soloNo(key)) : []),
    // 폰에서 그 작업을 보고 있으면 새 답변을 읽음으로(Mac 의 solo:readReply 와 같은 기록)
    soloRead: (key) => {
      needUser();
      const k = soloNo(key);
      const id = soloStore.get(k)?.unreadReply;
      const changed = !!id && soloStore.readReply(k, id);
      if (changed) { orchestrator.emit('soloList', { cached: true }); agentPush.seen(k); }
      return changed;
    },
    svc: remoteSvc,
    tools: remoteTools,
    // 서비스 봇 실행 기록(폰 svcBots.runLog): 이 Mac 에 남은 기록과, 이 Mac 이 그 봇의 실행 Mac 인지(아니면 폰이 다른 Mac 에 물음)
    // owned: 자세한 내용(한 일·조각)을 줄 때는 그 봇이 아직 내 봇인지 서버에 먼저 확인해요(남의 봇·지운 봇이면 서버 오류를 그대로 던짐, svcBots.runLog 첫 쪽·svcBots.runPart)
    svcRunLog: async (botId, runId, { owned = false } = {}) => {
      needUser();
      const mine = owned ? (await secureConn.api('GET', `/api/svc-bots/${botId}`))?.bot : null;
      if (owned && !mine) throw Object.assign(localError(t('main.remoteAi.macIsntOneRan')), { code: 'not_host', remote: true });
      const log = svcHome.readRunLog(botId, runId);
      if (log) return { host: true, log };
      const { bot } = mine ? { bot: mine } : await secureConn.api('GET', `/api/svc-bots/${botId}`);
      return { host: !!bot?.hostDevice && bot.hostDevice === String(store.get('deviceId') || ''), log: null };
    },
    // 기억 정리 [되돌리기](폰 svcBots.revertUpkeep): 이 Mac 이 그 봇의 실행 Mac 일 때만(아니면 not_host)
    svcRevertUpkeep: async (botId, runId, force) => {
      needUser();
      const { bot } = await secureConn.api('GET', `/api/svc-bots/${botId}`);
      if (!bot?.hostDevice || bot.hostDevice !== String(store.get('deviceId') || '')) throw Object.assign(localError(t('main.app.macIsntOneRuns')), { code: 'not_host', remote: true });
      try { return await svcIpc.revertUpkeep(botId, runId, { force }); } catch (e) { throw Object.assign(e, { remote: true }); }
    },
    // 도구 결과 이미지 → 폰용 작은 JPEG(답 카드), 선명한 판(크게 보기, 긴 변 2560px·1M 글자 안, 나눠 보냄)
    aiImageThumb: (ref) => aiImages.thumb(ref),
    aiImageFull: (ref) => aiImages.full(ref),
    sentThumb: (scope, entryId, i) => sentPics.thumb(scope, entryId, i),
    sentFull: (scope, entryId, i) => sentPics.full(scope, entryId, i),
    sentLook: (scope, entryId, i) => sentPics.look(scope, entryId, i),
    sentVideo: (scope, entryId, i, part) => sentPics.video(scope, entryId, i, part),
    sentFile: (scope, entryId, i, part) => sentPics.file(scope, entryId, i, part), // 보낸 그 밖의 파일(PDF·코드·문서)
    roomGone: (roomId) => orchestrator.roomUnavailable(roomNo(roomId)), // 나가거나 접근을 거둔 방(ai.sentFile 거절)
    soloStart: remoteSoloStart,
    soloSend: remoteSoloSend,
    // 폰 새 작업의 여러 파일(solo.file, PH-018 후속): 다 받은 파일을 Mac 새 작업 화면의 첨부와 같은 보관소(soloFiles, 내용으로 그림인지 봄)에 둬요.
    // 이 Mac 에 있는 작업에만(폰의 새 작업은 solo.start 가 soloStore 에 줄을 만든 뒤 파일을 보내요, 감사 P2-5). 없는 작업 이름으로 칸을 늘리지 않게
    soloFile: (key, file) => {
      needUser();
      const k = soloNo(key);
      if (!soloStore.get(k)) throw Object.assign(localError(t('main.remoteAi.taskNotFound')), { code: 'bad_request', remote: true });
      return soloFiles.receive(soloSlot(k), { name: file.name, bytes: file.bytes, placeOk: file.placeOk, phone: true }); // 폰 파일은 Mac 화면의 붙여 두기 상한에 세지 않음(PHONE_FILES_COUNT 가 따로 셈)
    },
    soloFileDrop: (id) => { fileKeep.drop([id]); soloFiles.discard(id); },
    // 폰이 서버에 잠가 올린 파일(info.attach.drop): 이 Mac 의 로그인으로 받고, 다 받아 확인하면 지워요. 번호 모양은 remoteAi 가 봤어요
    dropFetch: (id, max) => { needUser(); return conn.dropDownload(id, max); },
    dropDelete: (id) => conn.api('DELETE', `/api/me/drops/${id}`),
    soloFileStaged: (id) => soloFiles.staged.has(String(id)), // 보내기가 실패했을 때 이미 요청 폴더로 옮긴 번호를 가려 잊게(감사 참고 C)
    soloKnown: (key) => { try { return !!soloStore.get(soloNo(key)); } catch { return false; } }, // 첫 조각에서 미리 봄(조각을 다 받은 뒤가 아니라)
    soloStop: (key) => { needUser(); return orchestrator.cancel(soloNo(key)); },
    // 폰 목록 줄의 밀기·길게 누르기(P2): Mac 화면의 solo:pin·solo:rename·solo:fork·solo:manage 와 같은 실행부.
    // 삭제는 폰이 확인 시트로 물은 뒤에만 와서 Mac 확인 창을 다시 띄우지 않아요(confirmed). 다른 정리와 겹치면 runManage 가 막아요.
    // id: 그 폰에 마지막으로 보여 준 세션(remoteAi 가 기억함, 1.0.97 폰은 이름만 보냄). 지금 그 이름의 세션과 다르면 하지 않아요.
    soloSession: (key) => (orchestrator.me ? orchestrator.solo.sessionOf(soloNo(key)) : ''),
    soloPin: (key, pinned, id) => { needUser(); return orchestrator.solo.pin(soloNo(key), pinned, id); },
    soloRename: (key, raw, id) => { needUser(); return orchestrator.solo.rename(soloNo(key), cleanText(raw, 200, 'taskName'), id); },
    soloFork: (key, id, agree = '') => { needUser(); return orchestrator.solo.fork(soloNo(key), { remote: true, id, agree }); },
    // busy: 폰이 확인할 때 본 "일하는 중"(목록을 받은 때의 값). 그 뒤에 일을 시작했으면 묻지 않고 멈추지 않게 거절해요(Mac 확인 창은 그때 센 수로 물음).
    // held: 폰이 줄 선 요청이 있다고 말하고 물음(삭제). 말하지 않았으면(그사이 생김·옛 폰) 묻지 않고 버리지 않게 거절해요. 보관은 입력칸으로 돌려놓아 묻지 않아요
    soloManage: (action, key, busy, stopRepeats, id, undo, held) => {
      needUser();
      if (!MANAGE_ACTIONS.includes(action)) throw localError(t('main.app.couldntProcessRequestPlease'));
      const k = soloNo(key);
      if (!busy && orchestrator.running.has(k)) throw localError(t('notes.local.solo.busyTryAgain'), { code: 'busy' });
      if (action === 'delete' && !held && orchestrator.solo.heldOf(k)) throw localError(sessionBusy({ waiting: 1 }), { code: 'busy' });
      if (action === 'delete') appLog.info('remote', `폰에서 작업을 지워요: ${k}`); // hangul-ok: 이 Mac 의 기록(appLog), 되돌릴 수 없는 일을 남겨 둠
      return runManage((opts) => orchestrator.solo.manage(action, [k], { ...opts, sessions: { [k]: id }, confirmed: action === 'delete', confirmRepeats: phoneRepeats(stopRepeats) }), { undo: undo === true });
    },
    roomAsk: remoteRoomAsk,
    // 일하는 중 지금 보내기(폰, info.steer): Mac 의 solo:steer·ai:steer 와 같은 실행부, 첫 대기 요청 지금 보내기(queue.steer)는 ai:queue·solo:queue 의 steer 로(remoteAi.mjs remoteSteerDeps)
    ...remoteSteerDeps({ orchestrator, roomNo: (v) => roomNo(v), soloNo: (v) => soloNo(v), needUser: () => needUser(), body: (text) => cleanText(text, 100000, 'sendBody'), isCommand: phoneCommand }), // 아래에서 정의하는 도우미는 부를 때 찾게(화살표로 감쌈)
    queueFiles: returnToPhone, phoneKept, // 폰에서 취소한 지시의 파일(queue.cancel)
    // 폰 채널의 내 AI 의 여러 파일(room.file): Mac 채널 입력창의 내 AI 첨부(aiFile:add)와 같은 보관소(aiFiles, 방마다)에 두고 room.ask 의 files 로 commit 해요.
    // 첫 조각에서 room.ask 와 같은 준비 확인(작업 공간 없음·플랫폼 준비 안 됨)으로 막아 헛되이 다 올리지 않게
    roomFileReady: (roomId) => { needUser(); roomFiles.roomFileReady(roomNo(roomId)); },
    roomFile: (roomId, file) => { needUser(); return roomFiles.roomFile(roomNo(roomId), file); },
    roomFileDrop: (id) => { fileKeep.drop([id]); roomFiles.roomFileDrop(id); },
    roomFileStaged: (id) => roomFiles.roomFileStaged(id),
    // 문장 다듬기(폰): 화면의 ai:rewrite 와 같은 검사·같은 실행
    roomRewrite: (roomId, text, style) => { needUser(); if (!orchestrator.me) throw localError(t('main.app.signUse')); return orchestrator.rewrite(roomNo(roomId), cleanText(text, 20000, 'rewriteBody'), style); },
    // AI에게 묻기·메시지 찾기(폰): 화면과 같은 검사·같은 실행(startAsk), 폰이 정하는 값은 질문·워크스페이스·앞선 쌍뿐
    askStatus: () => remoteAsk.status(),
    askNotice: (key) => remoteAsk.notice(key),
    askStart: (req, emit, sid, ref) => remoteAsk.start(req, emit, sid, ref),
    askStop: (id, sid) => remoteAsk.stop(id, sid),
    askCard: (sid, id, what) => remoteAsk.card(sid, id, what),
    askAbort: () => remoteAsk.abortAll(),
    askFind: (query, spaceId, filter) => remoteAsk.find(query, spaceId, filter),
    // 확인 대기인 답에 Mac(또는 폰)에서 고치던 글(reviewDrafts)을 붙여요: 폰도 고치던 글부터 보여요(remoteWork.mjs draft)
    roomLog: async (roomId) => { needUser(); const id = roomNo(roomId); await needLog(id); void orchestrator.settleHandoffs(id); return orchestrator.shellAttachmentLog(id).map((e) => withReviewDraft(id, e)); },
    // 폰의 변경 사항 보기(remoteReview.mjs): 폴더는 Mac 화면(ai:review*·solo:review*)과 같은 판정(reviewRoomDirs·solo.fileContext)으로 정해요.
    reviewFolder: (key, agree) => { needUser(); return orchestrator.solo.confirmRemoteView(soloNo(key), agree); },
    review: (kind, scope, req, opts) => { needUser(); return runRemoteReview(kind, scope, req, remoteReviewHost, opts); },
    // 폰의 담기·빼기·되돌리기: Mac 화면의 ai:reviewAct·solo:reviewAct 와 같은 reviewActIn·같은 휴지통(reviewWrite.trash). 되돌리기 확인은 폰이 같은 글로 물어요
    reviewAct: (scope, req) => { needUser(); return runRemoteReviewAct(scope, req, remoteReviewHost, reviewWrite); },
    // 폰이 여는 작업 폴더의 파일(file.read·file.exists, remoteFile.mjs): 폴더는 변경 사항 보기와 같은 판정
    fileDirs: (scope) => { needUser(); return remoteFileDirs(typeof scope === 'string' ? { key: scope } : { roomId: scope }, remoteReviewHost); },
    roomSummarize: (roomId, afterId) => { needUser(); return orchestrator.summarize(roomNo(roomId), countNo(afterId)); },
    roomStop: (roomId) => { needUser(); return orchestrator.cancel(roomNo(roomId)); },
    // 폰의 백그라운드 작업 멈추기·한도 기다림 단추(설계 agent-visibility 4.7): Mac 화면의 ai:stopTask·ai:limitAction 과 같은 길
    // 범위는 Mac 화면과 같은 검사로 읽어요(홈 대화는 연결을 끈 에이전트면 거절: soloNo)
    stopTask: (scope, taskId) => { needUser(); return orchestrator.stopTask(isSolo(scope) ? soloNo(scope) : roomNo(scope), taskNo(taskId)); },
    // 폰의 바뀐 파일 카드 [되돌리기]: Mac 화면의 ai:undo·solo:undo 와 같은 길
    undoTurn: (scope, entryId) => { needUser(); return isSolo(scope) ? orchestrator.solo.undo(soloNo(scope), uuid(entryId, 'entryNo')) : orchestrator.undo(roomNo(scope), uuid(entryId, 'entryNo')); },
    // 폰의 [여기서부터 다시](turn.rewind, Mac 의 ai:rewind·solo:rewind 와 같은 실행부). 되감을 수 있는지는 Mac 화면과 같은 판정(rewindable·ACP 아님·일하지 않음)
    rewindCheck: (scope, entryId) => { needUser(); return remoteRewindCheck(scope, uuid(entryId, 'entryNo')); },
    // phone: 그 말의 파일을 입력칸에 다시 붙일 폰(Mac 의 되감기처럼 filesBack, 없으면 붙이지 않음). 되감기 전에 그 말을 읽어 둬요(되감으면 기록에서 빠짐)
    rewind: async (scope, entryId, files, phone = null) => {
      needUser();
      const s = remoteScopeNo(scope), id = uuid(entryId, 'entryNo');
      if (!remoteRewindCheck(scope, id).can) throw localError(orchestrator.sessionBusyReason(s) || t('notes.local.orch.rewindNotCurrent'));
      const e = phone === null ? null : mineEntry(s, id);
      const r = await orchestrator.rewind(s, id, { files: files === true });
      if (!e?.files?.length) return r;
      const back = await phoneFilesAgain(s, e, phone).catch(() => ({ files: [], missing: e.files.length }));
      return { ...r, attach: back.files, missing: back.missing };
    },
    editFiles: (scope, entryId, phone) => { needUser(); const s = remoteScopeNo(scope); const e = mineEntry(s, uuid(entryId, 'entryNo')); if (!e) throw localError(t('notes.local.orch.rewindNotCurrent')); return phoneFilesAgain(s, e, phone); }, // [수정해서 보내기]의 파일
    // ! 셸 모드(turn.shell): Mac 입력칸과 같은 폴더·같은 판정(roomShell·soloShell). 사람이 친 명령인지는 폰의 서명된 요청으로 봐요(Mac 의 needTypedCommand 자리)
    shell: (scope, text) => { needUser(); const command = cleanText(text, 4000, 'commandToRun'); return isSolo(scope) ? soloShellRun(soloNo(scope), command) : roomShellRun(roomNo(scope), command); },
    omitShell: (scope, id) => { needUser(); if (!orchestrator.omitShellNote(remoteScopeNo(scope), uuid(id, 'entryNo'))) throw localError(t('main.app.outputBeingSentAlready')); return true; },
    goal: (scope, action) => { needUser(); return orchestrator.goal(remoteScopeNo(scope), goalAction(action)); },
    approvalUndo: (token) => { needUser(); return orchestrator.approvalUndo.undo(String(token ?? '').slice(0, 64)); },
    approvalUndos: () => { needUser(); return orchestrator.approvalUndo.view(); },
    // 폰의 보조 에이전트 상세(설계 agent-activity P4): Mac 화면의 ai:agentLog 와 같은 길
    agentLog: (scope, ref) => { needUser(); return orchestrator.agentLog(isSolo(scope) ? soloNo(scope) : roomNo(scope), agentRef(ref)); },
    limitAction: (scope, action) => { needUser(); return orchestrator.limitAction(isSolo(scope) ? soloNo(scope) : roomNo(scope), limitActionArg(action)); },
    // 작업 공간(ws.*): 보기·[작업 공간 열기]. 닫기는 지울 것을 Mac 에서 확인해야 해서 폰에서 하지 않아요.
    wsStops: (roomId) => { needUser(); return orchestrator.leaveStops([roomNo(roomId)]); },
    consentStops: () => { needUser(); return consentStops(); },
    wsInfo: (roomId) => { needUser(); return publicWorkspace(orchestrator.workspaceInfo(roomNo(roomId))); },
    redraft: (roomId, requestId, questionId, note) => { needUser(); return orchestrator.redraft(roomNo(roomId), idNo(requestId, 'decisionRequestNo'), idNo(questionId, 'questionNo'), cleanText(note, 5000, 'note')); }, // 판정 카드 [다시 조사 요청](ai:redraft 와 같음)
    // 작업 공간 기록의 질문 답 카드(ai:review 와 같음)·기준 문서 요약 확인(flow:brief 와 같음)
    // 폰 답 카드에서 고친 칸(ai:reviewEdit 와 같은 판단·같은 보관소, 주 창의 것으로)
    answerEdit: (roomId, entryId, field, value) => {
      needUser();
      const id = roomNo(roomId), row = uuid(entryId, 'reviewNo');
      if (orchestrator.roomUnavailable(id) || !['share', 'sources'].includes(field) || typeof value !== 'string') return false;
      const entry = readLog(id).find((x) => x.id === row);
      if (!entry || entry.type !== 'answer' || entry.status !== 'pending') return false;
      reviewDrafts.edit(null, id, entry, field, cleanText(value, field === 'share' ? 20000 : 2000));
      // 열려 있는 주 창의 답 카드도 바로 바꿔요(Mac 에서 치고 있는 칸은 화면이 지킴). 주 창의 보관소라 별도 창에는 보내지 않아요
      const draft = reviewDrafts.main.get(id)?.get(entry.id) || null;
      if (win && !win.isDestroyed()) win.webContents.send('ai:reviewDraft', { roomId: id, entryId: entry.id, draft });
      pushReviewDraft(id, entry.id); // 다른 폰도
      return { draft };
    },
    taskCancel: (roomId, entryId) => { needUser(); return orchestrator.aiTaskCancel(roomNo(roomId), taskEntryId(entryId)); },
    // 옛 맡긴 일 [작업 공간에서 이어 하기](ws:taskCarry 와 같은 길): 넘겨받기 확인 창은 폰에 없어 다른 Mac 에 열린 작업 공간이면 ws_elsewhere 로 알려요
    wsTaskCarry: async (roomId, entryId, carry, folder, stopRepeats) => { needUser(); const id = roomNo(roomId); const r = await orchestrator.carryTask(id, taskEntryId(entryId), { carry: flowCarry(carry), pickFolder: phonePick(id, folder), confirmRepeats: phoneRepeats(stopRepeats) }); orchestrator.reportStatus(id); return { started: !!r?.started, cancelled: !!r?.cancelled }; },
    answerReview: (roomId, entryId, action, edited) => { needUser(); return orchestrator.resolveReview(roomNo(roomId), uuid(entryId, 'entryNo'), action, edited ? { share: cleanText(edited.share, 20000, 'postBody'), ...(edited.sources !== undefined ? { sources: cleanText(edited.sources, 2000, 'sources') } : {}) } : undefined); },
    flowBrief: (roomId, action, entryId, text) => { needUser(); return orchestrator.flowAnswerBrief(roomNo(roomId), action, uuid(entryId, 'entryNo'), action === 'correct' ? cleanText(text, 1000, 'fixBody') : ''); },
    // 진행 단계의 "내가 확인할 것"(Mac FlowChecks 와 같은 IPC 길): 흐름 상태 읽기, 할 일 제안·결과·맡긴 일 처리, 보류 제안의 조건 답·다시 확인
    flowChecks: (roomId) => { needUser(); return orchestrator.flowState(roomNo(roomId)); }, // flow:state
    flowPlan: (roomId, entryId, action, edited) => { needUser(); if (!['approve', 'decline', 'check'].includes(action)) throw localError(t('main.app.couldntProcessRequestPlease')); return orchestrator.resolvePlan(roomNo(roomId), uuid(entryId, 'entryNo'), action, planEdit(edited)); }, // flow:resolvePlan
    flowResult: (roomId, entryId, action, edited) => { needUser(); if (!['share', 'discard', 'answer', 'check'].includes(action)) throw localError(t('main.app.couldntProcessRequestPlease')); return orchestrator.resolveResult(roomNo(roomId), uuid(entryId, 'entryNo'), action, resultEdit(edited)); }, // flow:resolveResult
    flowAssigned: (roomId, taskId, action, edited) => { needUser(); if (!['approve', 'decline'].includes(action)) throw localError(t('main.app.couldntProcessRequestPlease')); return orchestrator.resolveAssigned(roomNo(roomId), idNo(taskId, 'taskNo'), action, assignedEdit(edited)); }, // flow:resolveAssigned
    flowAnswerPlan: (roomId, id, condition, answer) => { needUser(); return orchestrator.flow.plan(roomNo(roomId), false, { id: uuid(id, 'proposalNo'), condition: cleanText(condition, 1000, 'waitCondition'), answer: cleanText(answer, 4000, 'conditionAnswer') }); }, // flow:answerPlan
    flowReplan: (roomId, fresh) => { needUser(); return orchestrator.flowPlan(roomNo(roomId), fresh === true); }, // flow:plan
    consultReask: (roomId, qid, to) => { needUser(); return orchestrator.flowConsultReask(roomNo(roomId), idNo(qid, 'questionNo'), idNo(to)); }, // flow:consultReask
    // 나에게 온 질문 카드의 내 봇 조사(Mac QuestionState 와 같은 길): [다시 조사](ai:retry)·[취소](ai:cancelQuestion), 표시에 쓰는 이 Mac 의 표(src/lib/questionStates.js 의 pendingQuestionsOf·failedQuestionsOf 와 같은 규칙)
    questionRetry: (roomId, qid, unanswered) => { needUser(); return orchestrator.retry(roomNo(roomId), idNo(qid, 'questionNo'), unanswered === true); },
    questionCancel: (roomId, qid) => { needUser(); return orchestrator.cancelQueuedQuestion(roomNo(roomId), idNo(qid, 'questionNo')); },
    questionMarks: async (roomId) => {
      needUser();
      const id = roomNo(roomId);
      await needLog(id);
      const log = readLog(id);
      const pending = log.filter((e) => e.status === 'pending' && (e.type === 'answer' || (e.type === 'aitask' && e.dest === 'answer'))).map((e) => (e.type === 'aitask' ? e.origin?.id : e.questionId));
      const failed = new Set();
      for (const e of log) { if (!e?.questionId) continue; if (e.type === 'error') failed.add(e.questionId); else if (e.type === 'answer') failed.delete(e.questionId); }
      const local = roomLocal(id);
      // 협의 카드(Mac ConsultCard): 나에게 온 협의에 내 에이전트가 낸 참고 의견과, 닫았지만 새 사람에게 아직 보내지 못한 다시 묻기(flow:state 의 consultOpinions·consults)
      const f = orchestrator.flowState(id) || {};
      const reasks = (f.consults || []).filter((c) => c?.reaskPending && Number.isSafeInteger(c.messageId)).map((c) => c.messageId);
      return { pending, failed: [...failed], queued: local.queuedQuestions || [], autoFrom: local.autoAnswerOn ? local.autoAnswerFrom || 0 : 0, canInvestigate: !!orchestrator.agentAi(id), opinions: f.consultOpinions || {}, reasks };
    },
    // 작업 공간 ⋯ 메뉴(Mac WorkspacePanel 과 같은 IPC 길). 플랫폼은 그 작업 공간의 것(화면의 wsAi)
    wsMenu: async (roomId) => {
      needUser();
      const id = roomNo(roomId);
      const ai = orchestrator.workspaceAi(id);
      const session = ai ? await orchestrator.sessionInfo(id, ai).catch(() => null) : null;
      const local = roomLocal(id);
      // [여기서 채널 일 이어 하기]: Mac 메뉴와 같은 조건(열린 작업 공간이 아직 채널 일을 시작하지 않았고, 채널에 살펴볼 내용이 있음)
      const snap = orchestrator.workspaceInfo(id)?.canContinueChannelWork ? await conn.api('GET', `/api/rooms/${id}`).catch(() => null) : null;
      const continueHere = !!(snap?.me && !snap.room?.archived && hasChannelWork(snap.room));
      return { ai: ai || '', session: session ? { has: !!session.has, name: String(session.name || ''), busy: !!session.busy } : null, folder: !!local.folder, continueHere, extras: local.extraFolders, autoAnswer: local.autoAnswer, autoAnswerOn: !!local.autoAnswerOn, autoAnswerDefault: !!local.autoAnswerDefault, reviewBeforeShare: !!local.reviewBeforeShare, switchBlock: orchestrator.sessionBusyReason(id) || '' };
    },
    wsRename: async (roomId, name) => { needUser(); const id = roomNo(roomId); const ai = orchestrator.workspaceAi(id); if (!ai) throw localError(t('main.app.couldntProcessRequestPlease')); const r = await orchestrator.renameSession(id, ai, cleanText(name, 200, 'taskName')); return { name: String(r?.name || '') }; }, // ai:renameSession
    wsNewSession: (roomId, stopRepeats) => { needUser(); const id = roomNo(roomId); const ai = orchestrator.workspaceAi(id); if (!ai) throw localError(t('main.app.couldntProcessRequestPlease')); return orchestrator.startNewSession(id, ai, phoneRepeats(stopRepeats)); }, // ai:newSession(남은 되풀이는 폰이 물음)
    // [에이전트 작업 가져오기]: Mac 창의 목록(ai:homeSessions, 작업 공간 플랫폼 것만)과 옮기기(remoteAdopt). 작업 공간을 끝내야 하는 작업은 까닭과 함께 흐리게
    wsAdoptable: async (roomId) => { needUser(); const id = roomNo(roomId); const ai = adoptAi(orchestrator.workspaceAi(id) || ''); const rows = await orchestrator.solo.adoptable(ai); return { ai, rows: rows.map((r) => ({ ...r, why: r.why || (orchestrator.adoptEnds(id, r.cwd) ? t('main.remoteAi.adoptEndsMacOnly') : '') })) }; },
    wsAdoptSession: (roomId, ai, key, asked) => remoteAdopt(roomId, ai, key, asked),
    wsExport: (roomId) => { needUser(); const id = roomNo(roomId); const ai = orchestrator.workspaceAi(id); if (!ai) throw localError(t('main.app.couldntProcessRequestPlease')); return exportRoomTask(null, id, ai, '', async (name, body) => ({ name: `${markdownBase(name)}.md`, body })); }, // ai:export 와 같은 글(저장은 폰에서)
    wsAutoAnswer: (roomId, value) => { needUser(); const id = roomNo(roomId); const r = setAutoAnswer(id, value); orchestrator.emit('local', id); return r; }, // room:setAutoAnswer
    wsReview: (roomId, on) => { needUser(); const id = roomNo(roomId); store.setRoom(id, { reviewBeforeShare: on === true }); orchestrator.emit('local', id); return roomLocal(id); }, // room:setReview(끄는 쪽 확인은 폰이 같은 글로 물음)
    wsExtraFolders: (roomId, change) => { needUser(); return remoteExtraFolders(roomNo(roomId), change); }, // room:setExtraFolders(더하는 폴더는 폰 폴더 시트의 것만, 확인은 폰이 같은 글로 물음)
    wsClearLog: (roomId) => { needUser(); const id = roomNo(roomId); const log = clearRoomLog(id); send('ai:logCleared', { roomId: id, entries: log }); return log; }, // ai:clearLog, 열려 있는 Mac 작업 공간도 지운 기록(남긴 줄만)으로 바로 바꿔요
    wsMemory: (roomId) => { needUser(); return orchestrator.openMemory(roomNo(roomId)); }, // ws:memoryReveal 와 같은 파일·같은 '봤음' 표시
    wsReviewDecision: (roomId, messageId, stopRepeats) => { needUser(); return orchestrator.reviewWorkspaceDecision(roomNo(roomId), idNo(messageId, 'messageNo'), { confirmRepeats: phoneRepeats(stopRepeats) }); },
    wsNoticeClose: (roomId) => { needUser(); return publicWorkspace(orchestrator.closeSharedNotice(roomNo(roomId))); },
    wsMemoryOk: (roomId, mark) => { needUser(); return publicWorkspace(orchestrator.confirmMemory(roomNo(roomId), mark)); },
    // carry 는 폰의 바람일 뿐이에요: 옮길 옛 세션이 실제로 있을 때만 옮겨요(orchestrator.openWorkspace 가 다시 판단).
    // folder: 폰이 고른 폴더(3b 검토 F9). 다른 검사를 다 지나 폴더가 없는 자리에서만 연결해요(G5, pickFolder).
    wsOpen: async (roomId, carry, folder, skipFirst) => { needUser(); const id = roomNo(roomId); await orchestrator.openChannelWorkspace(id, { carry: carry === true, pickFolder: phonePick(id, folder), skipFirst: skipFirst === true }); return publicWorkspace(orchestrator.workspaceInfo(id)); },
    // [채널 내용 먼저 살펴보기](묻고 시작): Mac IPC ws:continueChannelWork 와 같은 길
    wsContinueChannelWork: async (roomId, stopRepeats) => { needUser(); const id = roomNo(roomId); await orchestrator.continueChannelWork(id, { confirmRepeats: phoneRepeats(stopRepeats) }); return publicWorkspace(orchestrator.workspaceInfo(id)); },
    // 흐름 작업 [시작]·[지시 더하기](3a-2): Mac IPC 와 같은 검사(orchestrator 가 할 일·차례·작업 공간을 다시 봄). 폰에는 넘겨받기 확인 창을 주지 않아요.
    flowUnqueue: async (roomId, taskId) => { needUser(); orchestrator.flowUnqueue(roomNo(roomId), taskId); return {}; }, // [시작 취소]: 앞 일이 끝나기를 기다리는 [시작]을 거둠
    flowAuto: async (roomId, on) => { needUser(); orchestrator.flowSetAuto(roomNo(roomId), on === true); kept.press(`flow:${roomId}`); return {}; }, // "내 에이전트가 할 일 제안" 스위치
    flowStart: async (roomId, taskId, carry, folder, stopRepeats) => { needUser(); const id = roomNo(roomId); const r = await orchestrator.flowStart(id, idNo(taskId, 'taskNo'), { carry: flowCarry(carry), pickFolder: phonePick(id, folder), confirmRepeats: phoneRepeats(stopRepeats) }); return { cancelled: !!r?.cancelled }; },
    // 넘기기(3b): 폰의 [넘기기]는 Mac 이 처리해요(같은 길, 값은 Mac 이 다시 판단). 폰에는 넘겨받기 확인 창이 없어 다른 Mac 에 열린 작업 공간은 안내만.
    wsHandoff: async (roomId, messageId, carry, folder, stopRepeats) => { needUser(); const id = roomNo(roomId); const r = await orchestrator.acceptHandoff(id, idNo(messageId, 'messageNo'), { carry: flowCarry(carry), pickFolder: phonePick(id, folder), confirmRepeats: phoneRepeats(stopRepeats) }); orchestrator.reportStatus(id); return { started: !!r?.started, cancelled: !!r?.cancelled }; },
    wsHandoffPost: async (roomId, logId, text) => { needUser(); const r = await orchestrator.postHandoffResult(roomNo(roomId), uuid(logId, 'entryNo'), cleanText(text, 20000, 'postBody')); return { posted: Number.isSafeInteger(r?.posted) ? r.posted : null, ...(r?.noCard ? { noCard: true } : {}) }; },
    // 작업 공간 플랫폼 바꾸기(4단계): Mac 머리줄 고르기와 같은 길
    // jobs: 폰이 물은 백그라운드 작업 수(null: 그것을 말할 줄 모르는 옛 폰이라 되풀이만 물음)
    wsSetPlatform: async (roomId, platform, stopRepeats, jobs = null) => { needUser(); const id = roomNo(roomId); const r = await orchestrator.wsSetPlatform(id, platform, { confirmRepeats: phoneRepeats(stopRepeats, jobs || 0), jobs: jobs !== null }); orchestrator.reportStatus(id); return { changed: !!r?.changed, count: r?.count || 0 }; },
    // 채팅방 봇의 모델·추론 강도(폰 채널 입력칸의 내 봇 시트): Mac 채널 입력칸의 내 봇 칩(AiMeter modelOnly, ai:setOptions { roomId, use: 'bot' })과 같은 칸(botOptions)·같은 맞추기.
    // 폰은 모델·추론 강도만 바꿔요. 승인 방식 같은 다른 값은 이 방에 따로 둔 값 그대로라(없으면 기본값) 폰에서 보호를 낮출 수 없어요.
    roomBotOptions: async (roomId, rawAi, patch) => {
      needUser();
      const ai = optionAi(rawAi);
      if (!localAgentAllowed(ai)) throw localError(t('main.app.connectAgentFirstThen4'));
      const scope = aiOptionScope(ai, { roomId: roomNo(roomId), use: 'bot' }, soloStore, myRooms);
      const models = isAcpPlatform(ai) ? (acpChoices(ai, scope).state === 'live' ? acpChoices(ai, scope).models : []) : await modelCatalog.models(ai);
      if (patch) {
        // aiOptionsPatch 는 모든 칸을 채워 돌려주므로(빈 값 = 기본값) 폰이 보낸 칸(모델·추론 강도)만 골라 써요.
        const keys = ['model', 'effort'].filter((k) => Object.hasOwn(patch, k) && AI_KEYS[ai].includes(k));
        const clean = aiOptionsPatch(ai, Object.fromEntries(keys.map((k) => [k, patch[k]])));
        const pick = Object.fromEntries(keys.map((k) => [k, clean[k] || '']));
        const merged = normalizeAiOptions(ai, { ...currentOptions(ai, scope, models), ...pick }, models);
        const own = ownAfterPick(scopeOwn(scope, ai), pick, merged, effortKept(ai, scope, models));
        // 봇 칸은 기억한 값(다음 새 작업의 시작 값)에 옮기지 않아요(rememberOptions 는 내 에이전트의 작업에서 고른 것만).
        store.setRoom(scope.roomId, roomOptionsPatch(store.room(scope.roomId), ai, own, 'bot'), `bot:${scope.roomId}`);
      }
      const now = normalizeAiOptions(ai, currentOptions(ai, scope, models), models);
      return { model: now.model || '', effort: now.effort || '' };
    },
    commands: remoteCommands, // 폰 입력칸의 "/" 목록
    mentions: remoteMentions, // 폰 입력칸의 @파일 찾기
    soloOptions: remoteTaskOptions, // 에이전트 작업의 모델·추론 강도·승인 방식(폰 작업 화면의 칩)
    // 폰 작업 정보의 되풀이와 기록 길이(Mac 작업 정보 칸과 같은 판정·같은 값)
    // 폰이 이름 같은 파일을 가려 열게, 고친 파일을 이 폴더들 안의 자리로 바꿔 보내요(remotePath.mjs). 변경 사항의 폴더와 같은 차례
    workDirs: (scope) => (typeof scope === 'string' ? [orchestrator.solo.folderOf(scope)] : reviewRoomDirs(scope).map((d) => (typeof d === 'string' ? d : d?.path || ''))),
    soloFacts: (key) => ({ routine: soloRoutineView(key), usage: orchestrator.solo.log(key).findLast((e) => e.type === 'ai' && e.usage?.window > 0)?.usage }),
    // 작업 공간의 모델·추론 강도·승인 방식(폰 작업 공간의 칩 시트): Mac 작업 공간 입력칸 AiMeter 와 같은 칸(scope { roomId }, lib/aiBackend.js)·같은 맞추기
    wsOptions: (roomId, rawAi, patch, confirmed) => { needUser(); const ai = optionAi(rawAi); return remoteScopeOptions(ai, { roomId: roomNo(roomId) }, patch, undefined, confirmed); },
    wsTaskChange: async (roomId, logId, action) => { needUser(); return orchestrator.taskChangeAct(roomNo(roomId), uuid(logId, 'entryNo'), action === 'undo' ? 'undo' : 'apply'); },
    wsHandoffRetry: async (roomId, logId, stopRepeats) => { needUser(); const id = roomNo(roomId); const r = await orchestrator.retryHandoff(id, uuid(logId, 'entryNo'), { confirmRepeats: phoneRepeats(stopRepeats) }); orchestrator.reportStatus(id); return { started: !!r?.started, cancelled: !!r?.cancelled }; },
    flowLeave: async (roomId) => { needUser(); orchestrator.flowSetAuto(roomNo(roomId), false); kept.press(`flow:${roomId}`); }, // 저절로 참여한 작업 흐름을 그만둠(끄기만)
    flowNote: async (roomId, taskId, text, carry, folder, stopRepeats) => { needUser(); const id = roomNo(roomId); const r = await orchestrator.flowNote(id, idNo(taskId, 'taskNo'), cleanText(text, 4000, 'extraInstruction'), { carry: flowCarry(carry), pickFolder: phonePick(id, folder), confirmRepeats: phoneRepeats(stopRepeats) }); return { how: String(r?.how || '') }; },
    liveSnapshot: (scope) => orchestrator.live.snapshot(scope),
    // 폰의 [전체 보기](turn.part): 잘린 도구 출력의 전체(Mac 화면의 ai:output 과 같은 보관소, 참조는 Mac 이 조각에서 꺼냄)
    readOutput: (ref) => readText(ref),
    activity: (scope) => orchestrator.activity(scope),
    approvalItems: () => [...pendingApprovals.values()].map(({ item }) => item),
    approvalItem: (id) => pendingApprovals.get(id)?.item || null,
    // 폰의 답: Mac 의 [승인]·[거절]과 같은 처리(finish). 이미 답했거나 끝났으면 false(먼저 온 답 하나만 반영).
    respondApproval: (id, answer) => { const pending = pendingApprovals.get(id); if (!pending) return false; pending.finish(answer, 'user', ''); return true; },
  },
});
orchestrator.on('live', (scope, payload) => remoteAi.live(scope, payload));
orchestrator.on('activity', (scope) => remoteAi.activity(scope, orchestrator.activity(scope)));
orchestrator.on('log', (scope, entry) => remoteAi.entry(scope, withReviewDraft(scope, entry)));
orchestrator.on('error', (scope, e) => remoteAi.error(scope, e?.message || ''));
// 폰에 알릴 이 Mac 의 정보: 쓸 수 있는 AI(대화로 쓰는 플랫폼 모두: Claude·Codex·ACP 에이전트)와 모델 목록, 새 대화에 쓸 수 있는 폴더(이 Mac 에서 이미 확인한 최근 폴더, askFolders 는 내 작업이 있던 폴더).
// 사용 한도: 이 Mac 에서 연결한 대화 플랫폼 모두(설정 › 봇의 에이전트 고르기와 같은 규칙). Claude·Codex 는 Mac 화면과 같은 조회, 그 밖의 플랫폼은
// 설치된 CLI 가 알려 주는 값(ai/platformLimits.mjs, 지금은 Antigravity)이고 읽을 곳이 없으면 빈 목록("한도를 볼 수 없어요"). 60초 동안 받아 둔 값을 써요.
// 폰(경고 기준과 함께, 설정 › 사용량 경고)·Mac 에이전트 탭(ai:limitsAll)·Mac 대화 화면(ai:limits)이 같은 값을 봐요.
// 시험 실행(가짜 AI)에서는 설치된 CLI 를 부르지 않고, 가짜 AI 가 준 조회(fakeAi.limits)가 있으면 Claude·Codex 것도 그것으로 바꿔요.
const otherLimits = (fakeAi || fakeAcp) ? (fakeAi?.limits || {}) : platformLimitReaders({ locate: async (id) => [...(await locateMany(platformCommands(id))).values()].find(Boolean) || null, env: childEnv });
const remoteLimitsRead = createRemoteLimits({
  ids: () => pickablePlatformIds(CHAT_PLATFORM_IDS, localAgentAllowed, ''),
  fetchers: fakeAi?.limits
    ? { claude: (force) => claudeInfo(force === true), codex: () => codexInfo(), ...otherLimits } // 시험 실행: 가짜 조회가 Claude·Codex 것도 바꿔요
    : { ...otherLimits, claude: (force) => claudeInfo(force === true), codex: () => codexInfo() }, // 실제 조회기가 Claude·Codex 를 조용히 덮지 못하게
  nameOf: platformName,
  onRead: () => usageUpload.note(),
});
// 한도와 함께 보내는 이 Mac 의 설정: 경고 기준·기본 플랫폼
const usageFacts = () => { const p = prefsNow(); return { warnAt: usageWarnAt(p.usageWarnAt), platform: defaultAiOf(p) }; };
// 받아 둔 한도의 마지막 값을 계정에 잠가 남겨요(usageUpload.mjs): 이 Mac 이 꺼져 있어도 폰이 봐요.
const usageUpload = new UsageUpload({
  api: (method, path, body) => secureConn.api(method, path, body), me: svcKeys, device: () => String(store.get('deviceId') || ''),
  snapshot: (since) => { const v = remoteLimitsRead.kept(since); return v && { at: v.at, data: { platforms: v.platforms, ...usageFacts() } }; },
  busy: () => remoteLimitsRead.busy(), enabled: () => prefsNow().remoteAi !== false, online: () => !!orchestrator.me && conn.connected,
  log: (e) => appLog.info('usage', '사용 한도를 계정에 남기지 못했어요', e), // hangul-ok: log
});
async function remoteLimitsNow(force = false) {
  needUser();
  const read = await remoteLimitsRead({ force: force === true });
  const at = remoteLimitsRead.kept()?.at; // ago: 읽은 지 얼마나 됐는지. 폰이 계정에 남은 값과 어느 것이 새것인지 견줘요
  return { ...read, ...(at ? { ago: Math.max(0, Date.now() - at) } : {}), ...usageFacts() };
}
// 폰이 고를 수 있는 폴더(remoteFolder 의 검사): 이미 확인한 최근 폴더와 기본 작업 폴더. more: 방금 폰에서 승인한 것
const phoneFolders = (more = []) => ({ recentFolders: [...soloStore.recentFolders(), ...more], defaultFolder: defaultWorkFolderNow(), confirmed: (f) => orchestrator.solo.folderConfirmed(f), exists: (f) => existsQuietly(f, existsSync) });
async function remoteInfo() {
  needUser();
  const ai = await checkAi(false).catch(() => ({}));
  const solo = orchestrator.solo;
  const usable = (f) => existsQuietly(f, existsSync) && solo.folderConfirmed(f) && !solo.folderProblem(f, { home: false });
  const defaultFolder = defaultWorkFolderNow();
  // 모델 목록: Claude·Codex 는 설치된 CLI 가 알려 준 목록, ACP 에이전트는 그 에이전트에서 마지막에 받은 목록(ai/acpCatalog.mjs, 이름은 한국어 사전으로).
  // 모든 플랫폼이 같은 규칙: 이 Mac 에서 연결한 것만 보내요(폰은 이 목록에 있는 것만 새 대화로 시작). 'default'(기본 모델)는 폰이 따로 보여 주므로 빼요.
  const choicesOf = async (id) => {
    if (!ai[id]?.available) return [];
    if (isAcpPlatform(id)) return koModels(id, acpModels(acpCatalog.get(id).settings)).slice(0, 50).map((m) => ({ id: m.id, name: m.name }));
    const models = await agentModels(id).catch(() => []);
    // Mac 의 모델 단추와 같은 목록: 계열끼리 모아 새 버전을 위로
    // 추론 강도 단계(폰의 모델 고르기가 씀): 그 모델이 아는 단계만. defaultEffort 는 고르지 않았을 때 쓰는 단계
    const efforts = (m) => (Array.isArray(m.efforts) ? { efforts: m.efforts.filter((e) => typeof e === 'string' && /^[a-z]{1,20}$/.test(e)).slice(0, 10), ...(typeof m.defaultEffort === 'string' && m.defaultEffort ? { defaultEffort: m.defaultEffort } : {}) } : {});
    return sortModels(models.slice(0, 50).map(m => ({ id: m.id || m.value || m, name: m.name || m.displayName || m.id || m.value || m, ...efforts(m) })).filter(m => typeof m.id === 'string' && m.id !== 'default'));
  };
  // 새 작업이 시작할 값(플랫폼마다 마지막으로 고른 모델·추론 강도, solo.create 와 같은 scopedAiOptions): 폰 새 작업 시트가 처음에 이 값을 골라 둬요(D20). 강도는 그 모델에 없는 단계여도 기억한 값 그대로(폰이 모델을 바꾸면 되살림).
  // mode: 새 작업이 시작할 승인 방식(Mac 새 작업 화면의 승인 방식 단추와 같은 값: 고른 것, 없으면 Claude 는 내 설정의 defaultMode, Codex 는 내 Codex 설정이 여는 방식). 폰 새 작업 시트의 승인 방식 칩(PH-018)
  // modes(Codex): 승인 방식을 고르지 않았고 폴더 신뢰에 따라 달라지면 그 폴더의 실제 값(mode 와 다른 폴더만, 폰이 고른 폴더로 보여 줌)
  const startFolders = [...new Set([...(defaultFolder && usable(defaultFolder) ? [defaultFolder] : []), ...soloStore.recentFolders().filter(usable).slice(0, 30)])];
  const askFolders = solo.askFolders();
  const lastOf = async (id) => {
    if (!ai[id]?.available) return null;
    const models = isAcpPlatform(id) ? acpModels(acpCatalog.get(id).settings) : await modelCatalog.models(id).catch(() => []);
    const o = normalizeAiOptions(id, scopedAiOptions(store.get('prefs') || {}, id, null), models);
    const own = id === 'codex' && !o.approval ? await codexOwnDefaults() : null;
    const mode = isAcpPlatform(id) ? o.approval || '' : id === 'claude' ? claudeMode(o, FOLLOW_MODES.has(followedClaudeUserMode()) ? followedClaudeUserMode() : '') : o.approval || own.mode || '';
    const modes = own ? [...startFolders, ...askFolders].map((f) => [f, own.modeIn(f)]).filter(([, m]) => m && m !== mode) : [];
    return { model: o.model || '', ...(AI_KEYS[id].includes('effort') ? { effort: o.effort || '', lastEffort: storedAiOptions(store.get('prefs') || {}, id).effort || '' } : {}), mode, ...(modes.length ? { modes: Object.fromEntries(modes) } : {}), ...agentModesFor(id, null, o) };
  };
  const ids = CHAT_PLATFORM_IDS.filter((id) => ai[id]?.connected === true);
  const lists = await Promise.all(ids.map(choicesOf));
  const lasts = await Promise.all(ids.map((id) => lastOf(id).catch(() => null)));
  const folders = soloStore.recentFolders().filter(usable).slice(0, 30);
  return {
    device: macName(),
    agentSessionModels: true,
    startEffort: true, // 새 작업(solo.start)에 고른 추론 강도(effort)를 받아 모델과 함께 그 작업에 적고 기억해요. 옛 Mac 은 없어서 폰이 추론 강도 막대를 숨겨요.
    startMode: true, // 새 작업(solo.start)에 고른 승인 방식(mode)을 받아요(PH-018). 보호를 크게 낮추는 방식은 폰에서 물어 확인을 받은 것만(startConfirm, remoteAi.mjs info). 옛 Mac 은 없어서 폰이 새 작업 시트에 승인 방식 칩을 그리지 않아요.
    roomFolder: true, // 작업 공간 열기·[시작]·[넘기기]에 폰이 고른 폴더(folder)를 받아요(3b 검토 F9). 옛 Mac 은 없어서 폰이 Mac 에서 고르라고 안내해요.
    ais: ids.map((id, i) => ({ id, name: platformName(id), connected: true, ok: !!ai[id]?.available && ai[id].login !== 'needed', available: !!ai[id]?.available, ...(ai[id]?.login ? { login: ai[id].login } : {}), choices: lists[i], ...(lasts[i] ? { last: lasts[i] } : {}) })),
    folders,
    askFolders, // 내 작업이 있지만 최근 쓴 폴더에는 없는 폴더: 아직 확인하지 않았으면 새 작업을 시작할 때 폰에서 물어요
    defaultFolder: defaultFolder && usable(defaultFolder) ? defaultFolder : '',
    // 폴더에 적힌 MCP 서버의 이름(있는 폴더만): 폰의 작업 공간 폴더 시트가 Mac 확인 창과 같은 문장으로 함께 보이고, 승인하면 보인 이름을 돌려줘요.
    folderServers: folderServersFor([...startFolders, ...askFolders]),
    // 폴더마다 위험 수준(ok 가 아닌 것만, 3b 검토 G1). 폰의 작업 공간 폴더 고르기는 warn 폴더를 고를 수 없게 보여요(까닭 글은 core/workspaceText.mjs 한곳).
    folderLevels: Object.fromEntries(startFolders.map((f) => [f, phoneFolderRisk(f).level]).filter(([, level]) => level !== 'ok')),
  };
}
// 폰에서 고르는 작업 공간 폴더의 위험 수준(folderRisk). 개발 실행의 화면 확인용: ROOM_TEST_WARN_FOLDER 에 적은 폴더는 warn 으로 봐요(사용자의 실제 문서 폴더를 열지 않고 확인).
// 적힌 경로와 실제 경로 둘 다로 봐요(folderRiskReal, 3b 검토 H1). 시험용 값은 수준을 올리기만 해요(block 은 그대로).
const phoneFolderRisk = (f) => { const r = folderRiskReal(f); return r.level === 'ok' && devEnv('ROOM_TEST_WARN_FOLDER') && f === devEnv('ROOM_TEST_WARN_FOLDER') ? { level: 'warn', reason: t('main.app.folderTreatedWarningFolder') } : r; };
// 에이전트 작업의 모델·추론 강도·승인 방식(폰 작업 화면의 칩): Mac 작업 화면의 메뉴(AiMeter, ai:setOptions { key })와 같은 칸·같은 맞추기.
// 폰이 고른 칸만 바꾸고, 그 작업에 따로 둔 다른 값은 그대로예요. 승인 방식(mode)은 phoneTaskMode 가 다시 확인해요.
// 폰 새 작업 시트에서 고른 모델·추론 강도도 이 길로 그 작업에 적어요(remoteSoloStart).
async function remoteTaskOptions(rawKey, patch, confirmed) {
  needUser();
  const key = soloNo(rawKey);
  return remoteScopeOptions(optionAi(parseSolo(key).ai), { key }, patch, undefined, confirmed);
}
// 폰이 고른 값을 Mac 화면의 AiMeter 와 같은 범위 칸에 저장하고 지금 값을 돌려줘요(에이전트 작업 { key } · 작업 공간 { roomId }).
// fields: 고칠 칸. 승인 방식 칸은 Mac 이 확인한 것만 더해요(phoneTaskMode, 새 작업은 remoteSoloStart 가 먼저 봄).
// confirmed: 보호를 크게 낮추는 방식인지 폰에서 물어 [바꾸기]를 받았는지. 저장하면 열려 있는 세션에도 Mac 에서 고른 것과 같은 길로 닿아요.
async function remoteScopeOptions(ai, where, patch, fields = ['model', 'effort'], confirmed = false) {
  const still = holdSession();
  if (!localAgentAllowed(ai)) throw localError(t('main.app.connectAgentFirstThen4'));
  if (where.key) await orchestrator.solo.mustKnow(where.key); // 다른 Mac 의 작업(고른 Mac 이 바뀐 사이 옛 폰이 물음)이면 여기서 거절: 저장할 곳이 없는데 플랫폼의 마지막 값만 바뀌지 않게
  const scope = aiOptionScope(ai, where, soloStore, myRooms);
  acpScopeOk(ai, scope);
  const models = isAcpPlatform(ai) ? (acpChoices(ai, scope).state === 'live' ? acpChoices(ai, scope).models : []) : await modelCatalog.models(ai);
  if (patch) {
    still();
    if (patch.mode !== undefined) { const mode = phoneTaskMode(ai, patch.mode, { own: scopeOwn(scope, ai), confirmed }); patch = { ...patch, ...mode }; fields = [...fields, ...Object.keys(mode)]; }
    const keys = fields.filter((k) => Object.hasOwn(patch, k) && AI_KEYS[ai].includes(k));
    const clean = aiOptionsPatch(ai, Object.fromEntries(keys.map((k) => [k, patch[k]])));
    const pick = Object.fromEntries(keys.map((k) => [k, clean[k] || '']));
    const merged = normalizeAiOptions(ai, { ...currentOptions(ai, scope, models), ...pick }, models);
    const own = ownAfterPick(scopeOwn(scope, ai), pick, merged, effortKept(ai, scope, models));
    await saveScopeOptions(scope, ai, own);
    still();
    rememberOptions(ai, scope, pick);
    send('ai:options', { ai, ...where }); // Mac 화면의 칩도 새 값으로
    remoteAi.optionsChanged(where.key || where.roomId); // 그 대화를 보고 있는 다른 폰의 칩도
    await applyPicked(ai, scope);
    if (isAcpPlatform(ai)) await acpPool.apply(acpScopeKey(scope), normalizeAiOptions(ai, currentOptions(ai, scope, models), models)).catch(() => null);
  }
  const now = normalizeAiOptions(ai, currentOptions(ai, scope, models), models);
  // 고르지 않은 승인 방식: Claude 는 내 설정의 defaultMode, Codex 는 내 설정이 실제로 여는 방식(codexOwnMode 값, 폰이 이름을 붙임)
  const mode = isAcpPlatform(ai) ? now.approval || '' : ai === 'claude' ? claudeMode(now, FOLLOW_MODES.has(followedClaudeUserMode()) ? followedClaudeUserMode() : '') : codexModeNow(now, now.approval || now.collab === 'plan' ? '' : (await codexOwnDefaults(scopeFolder(scope))).mode);
  // usualEffort: 고르지 않은 추론 강도로 쓰는 단계. 폰이 받아 둔 모델 목록에는 폴더에 따로 둔 설정이 없어 여기서 이 작업의 폴더로 풀어 보내요(Mac 칩과 같은 값)
  const usualEffort = now.effort || isAcpPlatform(ai) ? '' : shownAiOptions(ai, now, await usualModels(ai, models, scopeFolder(scope))).effort || '';
  return { model: now.model || '', effort: now.effort || '', ...(usualEffort ? { usualEffort } : {}), mode, ...agentModesFor(ai, scope, now) };
}
// 폰의 승인 방식 칩이 함께 보일 에이전트의 자기 모드(Mac 칩과 같은 판정·같은 이름, acpAgentModes). 없으면 칸을 넣지 않아요.
function agentModesFor(ai, scope, options) {
  if (!isAcpPlatform(ai)) return {};
  const settings = koSettings(ai, acpChoices(ai, scope).settings);
  const agentModes = acpAgentModes(settings, shownAiOptions(ai, options, [], settings).config);
  return agentModes.length ? { agentModes } : {};
}
// 폰에서 새 홈 대화: 폴더는 이 Mac 에서 이미 확인한 것(최근 폴더·기본 작업 폴더, remoteFolder)과 내 작업이 있던 것(askFolders).
// effort 를 주면(새 폰의 새 작업 시트: 플랫폼 → 모델 → 추론 강도) 고른 모델·추론 강도를 Mac 새 작업 화면의 칩에서 고른 것과 같게 적어요:
// 그 작업 칸에 저장하고 플랫폼마다 마지막 값으로 기억해요(remoteTaskOptions = ai:setOptions { key } 와 같은 맞추기, D20).
// 값이 맞지 않으면 작업을 만들기 전에 거절해요. effort 가 없으면(옛 폰) 예전처럼 모델만 그 작업에 두고 나머지는 마지막 값으로 시작해요.
// mode(새 폰의 승인 방식 칩, PH-018): 시작한 작업에서 바꿀 때와 같은 검사(phoneTaskMode)로 목록에 있는 값만 받고, 보호를 크게 낮추는 방식(모든 권한 건너뛰기·전체 접근)은
// 폰에서 확인을 받은 것(confirmed)만 받아요. 아니면 작업을 만들기 전에 거절해요. 고른 값은 그 작업 칸에 적고 플랫폼마다 마지막 값으로 기억해요(보호를 크게 낮추는 방식은 기억하지 않음).
// folder 가 info.askFolders 의 아직 확인하지 않은 폴더면 폰에서 물은 뒤(agree) 써요.
async function remoteSoloStart(rawAi, folder, model, effort, mode, confirmed = false, agree = '') {
  needUser();
  const ai = homeAiNo(rawAi);
  const solo = orchestrator.solo;
  const asked = folder !== '' && solo.askFolders(200).includes(folder); // 한도를 넉넉히: 시트를 연 뒤 목록이 밀려도 고른 폴더를 거절하지 않게
  if (!asked) remoteFolder(folder, phoneFolders());
  const chosen = await chosenSoloModel(ai, model);
  const modePatch = mode === undefined ? null : phoneTaskMode(ai, mode, { confirmed });
  if (asked) solo.confirmRemoteFolder(folder, agree); // 나머지가 맞는지 다 본 뒤에 물어요
  const { cwd } = remoteFolder(folder, phoneFolders(asked ? [folder] : []));
  if (effort === undefined && !modePatch) return solo.create(ai, cwd, { model: chosen, remote: true });
  const picked = { model: chosen, ...(effort !== undefined && AI_KEYS[ai].includes('effort') ? { effort } : {}), ...(modePatch || {}) };
  aiOptionsPatch(ai, picked); // 모양 확인(맞지 않으면 여기서 거절, 작업은 만들지 않음)
  const key = await solo.create(ai, cwd, { model: chosen, remote: true });
  await remoteScopeOptions(optionAi(ai), { key }, picked, ['model', 'effort', ...Object.keys(modePatch || {})]);
  return key;
}
// 폰에서 작업 공간을 열·[시작]·[넘기기] 때 폴더가 없으면 폰이 고른 폴더를 이 대화에 연결해요(3b 검토 F9). 부르는 곳은 openWorkspace 의 폴더 없음 자리뿐(G5).
// 고를 수 있는 것은 새 홈 대화와 같은 목록·같은 검사(remoteFolder: 이 Mac 에서 이미 확인한 최근 폴더·기본 작업 폴더, "폰에서도 승인 받기"가 켜져 있으면 askFolders 도)이고, 막는 폴더(folderRisk)는 받지 않아요.
// 이미 쓸 수 있는 폴더가 있는 대화는 폰에서 바꾸지 않아요(바꾸기는 Mac 에서). 폴더 내용이 답으로 채팅방에 나갈 수 있다는 안내는 폰 시트가 보여요.
function remoteRoomFolder(roomId, picked) {
  const { path: folder, servers } = typeof picked === 'string' ? { path: picked, servers: [] } : picked; // servers: 폰 시트가 보인 MCP 서버의 이름
  const solo = orchestrator.solo;
  const before = store.room(roomId);
  const asks = prefsNow().remoteApprovals ? solo.askFolders(200) : []; // 내 작업이 있던 폴더: 폰 시트에서 고른 것이 곧 승인이에요(시트가 쓰임과 MCP 서버를 알려요)
  const { cwd, same } = roomFolderFor(folder, {
    ...phoneFolders(asks), confirmed: (f) => (solo.folderConfirmed(f) || asks.includes(f)) && !solo.folderProblem(f, { home: false }),
    // Mac 의 폴더 연결 확인 창(room:setFolder)은 warn 폴더에 까닭을 보이고 "답을 올리기 전에 내가 먼저 확인"도 고르게 해요. 폰에는 그 창이 없어 ok 만(G1).
    risk: phoneFolderRisk, macOnly: `${WS_TEXT.pickMacOnly}. ${WS_TEXT.pickMacOnlyWhy}`,
    current: { folder: before.folder || '', ok: !!before.folder && orchestrator.folderState(roomId) === 'ok' },
    dm: roomStates.get(roomId)?.dm ?? null,
  });
  if (servers.length) {
    const has = folderMcpNames(cwd);
    solo.markServers(cwd, servers.filter((n) => has.includes(n)));
  }
  if (same) return;
  if (asks.includes(cwd)) soloStore.markFolderOk(cwd);
  store.setRoom(roomId, { folder: cwd }, `folder:${roomId}`);
  if (before.folder) orchestrator.folderChanged(roomId);
  orchestrator.reportStatus(roomId);
  orchestrator.emit('local', roomId);
  orchestrator.sync().catch(() => {});
}
const phonePick = (roomId, folder) => (folder === undefined ? null : () => remoteRoomFolder(roomId, folder));
// 폰의 [에이전트 작업 가져오기](ws.adoptSession): ai:adoptSession 과 같은 판정·같은 차례이되 Mac 확인 창 대신 폰이 물어요.
// 옮길지·폴더 바꿈·MCP 서버·끊기는 것을 한 번에 묻는 Mac 창은 confirm_needed(ask 'adopt', 물은 내용의 지문 mark)로 돌려보내 폰이 같은 글로 묻고(UsePrompt),
// 그 창이 없을 때 남은 되풀이나 그사이 늘어난 되풀이는 repeats_left 로 폰이 물어요(STOPS_FOR 'move'). "폰에서도 승인 받기"를 끈 Mac 은 물을 것이 있으면 unconfirmed(remoteAi).
// 지금 작업 공간을 끝내야 하는 작업은 끝내기가 Mac 에서만이라 mac_only. 작업 공간을 새로 열 때는 폰 ws.open 처럼 다른 Mac 을 넘겨받는 확인을 하지 않아요.
async function remoteAdopt(rawRoom, rawAi, rawKey, { agree = '', stop = false } = {}) {
  needUser();
  const roomId = roomNo(rawRoom);
  const ai = adoptAi(rawAi);
  const key = soloNo(rawKey);
  const busy = orchestrator.sessionBusyReason(roomId);
  if (busy) throw localError(busy);
  const current = orchestrator.roomGuard(roomId);
  let c = await orchestrator.solo.adoptCheck(key, ai, orchestrator.roomDm(roomId));
  if (!current()) throw localError(t('main.app.taskWasntImported'));
  if (orchestrator.adoptEnds(roomId, c.cwd)) throw localError(t('main.remoteAi.adoptEndsMacOnly'), { code: 'mac_only', key: 'main.remoteAi.adoptEndsMacOnly' });
  const needsOpen = !workspaces.has(roomId), here = !needsOpen; // 열려 있는 작업 공간(같은 폴더)으로 옮김: 옮길지와 끊기는 것만 물어요
  const before = store.room(roomId);
  const ends = [...new Set([ai === 'claude' ? orchestrator.claudeLive.holder(c.sessionId) : isAcpPlatform(ai) ? key : undefined, ai === 'claude' || (needsOpen && before.folder !== c.cwd) ? roomId : undefined].filter((x) => x !== undefined))];
  const risk = folderRiskReal(c.cwd);
  if (risk.level === 'block') throw localError(risk.reason);
  const base = c.cwd.replace(/\/+$/, '').split('/').pop() || c.cwd;
  const repeats = orchestrator.repeatsIn(ends);
  const [stops, cuts] = await Promise.all([orchestrator.moveStops(roomId, key), orchestrator.moveCuts(roomId, ai, key, { folder: c.cwd, sessionId: c.sessionId })]);
  const has = here ? {} : folderMcpServers(c.cwd), servers = Object.keys(has);
  const change = !here && !!before.folder && before.folder !== c.cwd;
  const warn = !here && risk.level === 'warn' && before.folder !== c.cwd ? (risk.code === 'volume' ? 'disk' : risk.code === 'homeBroad' ? 'home' : 'other') : '';
  let told = -1; // 폰이 물은 되풀이 수(Mac 창과 같이 함께 물었으면 그 수)
  if (here || change || warn || servers.length || stops.jobs || stops.unsure || cuts.jobs || cuts.repeats) { // 알릴 것이 없으면 묻지 않음(Mac 과 같음)
    const { names, n } = serverNames(servers), jobs = cuts.jobs + stops.jobs, reps = cuts.repeats + repeats;
    // 폰이 자기 언어로 그리는 값(ipcErrorKey 가 숫자·글만 12개까지 실어요)
    const params = { ask: 'adopt', how: change ? 'folder' : 'move', kind: roomKind(roomStates.get(roomId)) || 'channel', ...(change ? { folder: base.length > 40 ? `${base.slice(0, 38)}…` : base } : { name: String(c.name || '') }),
      ...(warn ? { warn, dir: String(risk.dir || '') } : {}), ...(n ? { servers: names, n } : {}), ...(jobs ? { jobs } : {}), ...(reps ? { repeats: reps } : {}), ...(stops.unsure ? { unsure: 1 } : {}) };
    const mark = createHash('sha256').update(JSON.stringify([roomId, key, c.cwd, c.sessionId || '', params, Object.entries(has)])).digest('hex');
    if (agree !== mark) throw localError(t('main.remoteAi.adoptMacOnly'), { code: 'confirm_needed', key: 'main.remoteAi.adoptMacOnly', params: { ...params, mark } });
    orchestrator.solo.markServers(c.cwd, servers, true, has); // 폰에 보인 때의 내용으로 승인을 적어요
    told = repeats;
  }
  const checked = await orchestrator.solo.adoptCheck(key, ai, orchestrator.roomDm(roomId));
  if (!current() || checked.cwd !== c.cwd || checked.sessionId !== c.sessionId) throw localError(t('main.app.taskWasntImported'));
  c = checked;
  const asked = Math.max(told, Number.isSafeInteger(stop) ? stop : stop === true ? Infinity : -1);
  const stopRepeats = await orchestrator.askAllRepeats(ends, async (n) => { if (n > asked) throw repeatsLeft(n); return true; });
  if (!stopRepeats || !current()) throw Object.assign(localError(t('main.app.taskWasntImported')), { code: 'cancelled' });
  const sid = `${ai}:${c.sessionId}`;
  orchestrator.managing ||= new Set();
  if (orchestrator.managing.has(sid)) throw localError(t('main.app.agentScreenTidyingTask'));
  orchestrator.managing.add(sid);
  try {
    const [entries, own] = await Promise.all([orchestrator.solo.adoptHistory(key), orchestrator.ownModeOf(ai, c.cwd)]);
    if (!current()) throw localError(t('main.app.taskWasntImported'));
    let created = null;
    if (needsOpen) {
      if (workspaces.has(roomId)) throw localError(t('main.app.taskWasntImported'));
      created = await orchestrator.openChannelWorkspace(roomId, { adopt: { folder: c.cwd, ai } });
      if (!created || !current() || workspaces.get(roomId)?.id !== created.id) throw Object.assign(localError(t('main.app.taskWasntImported')), { code: 'cancelled' });
    }
    orchestrator.adoptSession(roomId, { ai, sessionId: c.sessionId, name: c.name, entries, folder: c.cwd, held: true, stopRepeats, own });
    send('ai:options', { ai, roomId });
    orchestrator.continueFirstWork(roomId, created);
  } finally {
    orchestrator.managing.delete(sid);
  }
  orchestrator.reportStatus(roomId);
  orchestrator.sync().catch(() => {});
  return publicWorkspace(orchestrator.workspaceInfo(roomId));
}
// 폰의 [수정해서 보내기]·[여기서부터 다시]가 그 말의 파일을 다시 붙임(Mac 화면 fileSource resend·aiFile:again 과 같은 사본): 보낸 묶음(batch)에서 새로 붙여
// 폰이 받은 번호로 돌려줘요(queue.cancel 이 돌려주는 파일과 같게, Mac 화면의 개수에 세지 않고 폰이 빼거나 보낼 때까지 남김). 찍은 위치는 보낼 때 적힌 답대로(Mac 창 없이).
// 지난 기록에서 이름만 읽은 파일(batch 없음)·지워진 파일은 붙이지 않고 그 수(missing)를 알려요(Mac 의 "찾지 못한 파일" 알림과 같음).
const mineEntry = (scope, entryId) => {
  const s = remoteScopeNo(scope);
  const at = isSolo(s) ? orchestrator.solo.savedKey(s) : '';
  const rows = isSolo(s) ? [...orchestrator.solo.log(s), ...(at ? orchestrator.solo.chats.read(at) : [])] : orchestrator.logOf(s).readLog(s);
  return rows.find((e) => e?.type === 'me' && e.id === entryId) || null;
};
async function phoneFilesAgain(scope, e, phone) {
  const list = Array.isArray(e?.files) ? e.files.slice(0, AI_FILES_PER_MESSAGE) : [];
  if (!list.length || !e.batch) return { files: [], missing: list.length };
  const solo = isSolo(scope), files = solo ? soloFiles : aiFiles;
  const refs = list.map((f) => ({ name: fileLabel(f?.name), file: String(f?.file || '').slice(0, 300), placeOk: f?.placeOk }));
  const done = await files.again(solo ? soloSlot(scope) : scope, e.batch, refs, undefined, solo ? (ref) => soloFileAt(scope, ref) : undefined);
  for (const rec of done) {
    files.staged.get(rec.id).phone = true; // Mac 입력칸의 개수 한도에 세지 않음(returnToPhone 과 같음)
    if (phone) void keepCopy(scope, rec, { phone }).catch(() => {});
  }
  return { files: done, missing: list.length - done.length };
}
// 폰에서 받은 작은 그림을 그 범위의 첨부로 둡니다(내용으로 그림인지 다시 봄). 돌려주는 번호를 보내기에 넘깁니다.
function remoteImage(files, slot, image) {
  if (!image) return [];
  const rec = files.stage(slot, { name: fileLabel(image.name), bytes: image.bytes });
  if (!rec.image) { files.discard(rec.id); throw localError(t('main.app.onlyImagesAttachedPhone')); }
  return [rec.id];
}
// 폰에서 홈 대화로 보내기: solo:chat 과 같은 경로(글과 작은 그림, 새 폰은 먼저 받아 둔 파일 files. 글이 그 작업의 명령이면 명령으로: typedCommand). 확인이 필요한 대화는 폰에서 묻게 돌려보내요(prepare 의 remote).
// now: 폰이 일하는 중 [지금 보내기]로 파일을 붙여 보낸 말(solo.chat 의 now: 줄에 세운 뒤 곧바로 이어 넣음)
async function remoteSoloSend(rawKey, text, image, files = [], askId = '', agree = '', now = false) {
  needUser();
  const key = soloNo(rawKey);
  const body = cleanText(text, 100000, 'sendBody');
  const still = holdSession();
  const c = await orchestrator.solo.prepare(key, { remote: true, agree });
  await phoneFilesReady(soloFiles, files); // 이 Mac 을 다시 켠 뒤 되살린 파일(phoneKept)은 지금 꺼내요
  const as = await soloTyped(key, c, body, !!image || !!files.length);
  still();
  // 폰이 가리킨 받아 둔 파일이 이 작업의 보관소에 다 있어야 보내요(감사 참고 C): 하나라도 없으면 commit 이 빼고 첨부 없이 메시지만 가므로
  // bad_request 로 거절해 폰이 파일을 다시 올리게 해요(폰은 bad_request 면 다음 시도에 다시 올림)
  if (!files.every((id) => soloFiles.staged.get(String(id))?.roomId === soloSlot(key))) throw Object.assign(localError(t('main.remoteAi.couldntProcessRequest')), { code: 'bad_request', remote: true });
  const ids = [...remoteImage(soloFiles, soloSlot(key), image), ...files];
  const attach = ids.length ? soloFiles.commit(soloSlot(key), ids) : null;
  orchestrator.solo.chat(c, body, attach, as.command, as.op, null, { askId, now: now === true });
  return true;
}
// 글로만 온 "/이름 …"이 명령인지(aiCommands.mjs typedCommand). 목록은 Mac 입력칸의 "/" 목록과 같은 것
const soloTyped = (key, c, body, files) => typedCommand(c.ai, body, () => soloSlash(c.ai, c.cwd, false, key), { files });
const roomTyped = (roomId, body, files) => { const ai = orchestrator.workspaceAi(roomId); return typedCommand(ai, body, () => slashItems(roomId, ai), { files }); };
/**
 * 폰 입력칸의 "/" 목록(remoteAi.mjs ai.commands): 그 자리의 Mac 입력칸이 보이는 것과 같은 목록과 앱 명령이에요. 폰에 없는 화면의 앱 명령은 폰이 빼요(mobile/src/ui/slashList.js).
 * 폴더에서 Claude Code·Codex 를 띄워 읽으므로 Mac 과 같은 폴더 판정을 거쳐요. 열 수 없는 폴더·모르는 채널이면 null.
 * 서비스 봇은 그 봇의 실행이 싣는 것만(serviceBots/slashItems.mjs): 내 MCP 서버와 Claude 봇 폴더의 스킬.
 */
async function remoteCommands({ key, roomId, botId, ai, folder }) {
  needUser();
  const still = holdSession();
  const full = (id, items, home) => items && mergeSlashItems([], [...appSlashItems(isAcpPlatform(id) ? 'claude' : id, { home }).filter((i) => !isAcpPlatform(id) || ['new', 'resume', 'export', 'model', 'mode'].includes(i.act)), ...items]);
  const read = async () => {
    if (botId) return svcIpc.commands(botId);
    if (roomId) {
      if (orchestrator.roomUnavailable(roomId)) return null;
      const id = orchestrator.workspaceAi(roomId);
      return id ? full(id, await slashItems(roomId, id), false) : null;
    }
    if (key) {
      const c = await orchestrator.solo.fileContext(soloNo(key)).catch(() => null);
      return c && full(c.ai, await soloSlash(c.ai, c.cwd, false, key), true);
    }
    const id = homeAiNo(ai);
    const solo = orchestrator.solo;
    const asks = solo.askFolders(200); // 목록을 받은 뒤 밀려난 폴더도
    if (folder && !solo.folderConfirmed(folder) && asks.includes(folder)) return full(id, [], true); // 아직 묻지 않은 폴더에서는 플랫폼을 띄우지 않고 앱 명령만
    const { cwd } = remoteFolder(folder, phoneFolders(asks));
    return solo.folderProblem(cwd, { home: false }) ? null : full(id, await soloSlash(id, cwd), true);
  };
  const items = await read();
  still();
  return items || null;
}
/** 폰 입력칸의 @파일 찾기(remoteAi.mjs ai.mentions): Mac 입력칸과 같은 폴더·같은 판정·같은 가림. 아직 시작하지 않은 새 작업은 확인받은 폴더만. 쓸 수 없으면 빈 목록 */
async function remoteMentions({ key, roomId, folder }, query) {
  needUser();
  const still = holdSession();
  const read = async () => {
    if (roomId) return roomMentions(roomId, query);
    if (key) return soloMentions(key, query);
    const solo = orchestrator.solo;
    if (!folder || !solo.folderConfirmed(folder)) return null;
    const { cwd } = remoteFolder(folder, phoneFolders(solo.askFolders(200)));
    return solo.folderProblem(cwd, { home: false }) ? null : mentions.search([mentionRoot(cwd)], mentionQuery(query));
  };
  const found = await read();
  still();
  return found?.items || [];
}
// 폰의 지금 보내기(steer)가 끼워 넣지 않을 글인지. 목록을 읽는 사이 로그아웃했으면 던져요
async function phoneCommand(scope, body) {
  const still = holdSession();
  const c = typeof scope === 'number' ? null : await orchestrator.solo.fileContext(scope).catch(() => null);
  const as = typeof scope === 'number' ? await roomTyped(scope, body, false) : c ? await soloTyped(scope, c, body, false) : {};
  still();
  return !!(as.command || as.op);
}
// 폰에서 채널의 내 AI 에게 묻기: ai:chat 과 같은 경로(고른 글 없이 글과 작은 그림, 새 폰은 먼저 받아 둔 파일 files. 글이 명령이면 명령으로: typedCommand). 채널에 올리는 일은 폰이 방 서버로 직접 합니다.
async function remoteRoomAsk(rawRoom, text, image, files = [], askId = '', stopRepeats = false, agree = '', now = false) {
  needUser();
  const roomId = roomNo(rawRoom);
  const body = cleanText(text, 100000, 'sendBody');
  const still = holdSession();
  await phoneFilesReady(aiFiles, files);
  const as = await roomTyped(roomId, body, !!image || !!files.length);
  still();
  roomFiles.roomAskReady(roomId, files); // 준비 확인(remoteRoomReady) → 받아 둔 파일 확인. 보낼 수 없으면 되풀이를 묻지 않아요
  await orchestrator.solo.roomElsewhere(roomId, { remote: true, agree });
  return orchestrator.chatAsked(roomId, phoneRepeats(stopRepeats), (stop) => { still(); roomFiles.roomAsk(roomId, body, image, files, askId, stop, now === true ? { ...as, now: true } : as); }, { command: !!(as.command || as.op) }); // askFromPhone(remoteRoomFiles.mjs)
}
// 폰 채널의 내 AI 의 파일·묻기(remoteRoomFiles.mjs): Mac 채널 입력창과 같은 보관소(aiFiles)·같은 준비 확인
const roomFiles = remoteRoomFiles({ files: aiFiles, ready: remoteRoomReady, ask: (...args) => orchestrator.askFromPhone(...args), image: (roomId, img) => remoteImage(aiFiles, roomId, img) });
// 폰이 채널의 내 AI 에 묻거나 파일을 올리기 전의 확인(room.ask·room.file 첫 조각이 같이 씀)
function remoteRoomReady(roomId) {
  // 작업 공간 차례라 작업 공간 플랫폼의 준비로 봐요(4단계 잔여 L2, 봇 플랫폼 기본 인자에 기대지 않게 늘 드러내 넘김)
  const why = orchestrator.notReadyWhy(roomId, orchestrator.workspaceAi(roomId));
  if (why) throw localError(t('main.app.workAreaCantUsed', why));
  // 작업 공간은 [작업 공간 열기]로만 생겨요. 작업 공간이 없는 방의 요청(옛 폰의 room.ask 포함)은 열지 않고, 옛 폰도 읽을 수 있게 오류 글로 안내해요(orchestrator.phoneAskReady).
  orchestrator.phoneAskReady(roomId);
}
orchestrator.on('review', (roomId, entry) => {
  if (!win || win.isFocused() || !notifySupported() || osNotifyOff()) return;
  // 어느 채널의 초안인지 적고, 누르면 그 채널의 작업 공간으로(다른 알림과 같게, MA2-42)
  const n = new Notification({ title: t('desktop.notify.draftTitle'), subtitle: stripBidi(knownRoomTitle(roomId)).slice(0, 200), body: plainPreview(entry.title || '') });
  n.on('click', () => { showPrimaryWindow(); send('ui:openRoom', { roomId, ai: true }); });
  n.show();
});
// 작업 흐름: 이 방의 흐름 상태가 바뀌면(제안·결과 도착, 작업 시작·끝, 멈춤) 화면에 알립니다. 확인할 것이 생기면 macOS 알림도 띄웁니다.
orchestrator.on('flow', (roomId, state) => { send('flow:changed', { roomId, state }); remoteAi.workspace(roomId); }); // 폰의 작업 공간 화면도 시작 줄(할 일 도착·도는 작업)을 다시 받음
orchestrator.on('flowReview', (roomId, { kind, entry, roomTitle }) => {
  // A consult draft or a review card stays on the screen only (they are this person's own next click, not an arrival).
  if (!entry || kind === 'consult' || kind === 'review' || (win && win.isFocused() && currentRoom === roomId) || !notifySupported() || osNotifyOff()) return;
  const n = new Notification({
    title: kind === 'brief' ? t('desktop.notify.flowBrief') : kind === 'plan' ? t('desktop.notify.flowPlan') : entry.outcome === 'blocked' ? t('desktop.notify.flowBlocked') : entry.outcome === 'ask' ? t('desktop.notify.flowAsk') : t('desktop.notify.flowDone'),
    subtitle: stripBidi(roomTitle || '').slice(0, 200), body: plainPreview(kind === 'brief' ? entry.summary?.goal || '' : kind === 'plan' ? (entry.items || []).map((i) => i.title).join(', ') : entry.title || ''),
  });
  n.on('click', () => { showPrimaryWindow(); send('ui:openRoom', { roomId }); });
  n.show();
});
// 할 일이 왔어요(3a-2): 흐름 작업은 [시작]을 눌러야 돌아요. 새로 온 할 일은 한 번 알려요(그 방을 보고 있으면 화면 줄로 충분).
// 폰은 서버 알림(flow_start, 서버가 [시작] 대기 상태를 받으면 보냄)으로 받아요.
const FLOW_WHY_KEY = { answers: 'desktop.notify.flowWhyAnswers', resume: 'desktop.notify.flowWhyResume' };
orchestrator.on('flowIncoming', (roomId, { title, why, roomTitle }) => {
  if ((win && win.isFocused() && currentRoom === roomId) || !notifySupported() || osNotifyOff()) return;
  const n = new Notification({ title: t('desktop.notify.flowIncoming'), subtitle: stripBidi(roomTitle || '').slice(0, 200), body: t('desktop.notify.flowIncomingBody', { title: plainPreview(stripBidi(title || '')).slice(0, 60), why: FLOW_WHY_KEY[why] ? t(FLOW_WHY_KEY[why]) : '' }).trim() });
  n.on('click', () => { showPrimaryWindow(); send('ui:openRoom', { roomId }); });
  n.show();
});
// 확인 대기 중인 제안·결과가 15분 넘게 남아 있으면 한 번 더 알립니다(방·기록마다 한 번).
orchestrator.on('flowRemind', (roomId, { roomTitle }) => {
  if (!notifySupported() || osNotifyOff()) return;
  const n = new Notification({ title: t('desktop.notify.flowRemindTitle'), body: t('desktop.notify.flowRemindBody', { room: plainPreview(stripBidi(roomTitle || '')).slice(0, 60) }) });
  n.on('click', () => { showPrimaryWindow(); send('ui:openRoom', { roomId }); });
  n.show();
});
let currentRoom = null;
// 보고 있는 방을 서버에 알립니다. roomId 는 앞에 있는 창의 방(예전 서버는 이것만 봄)이고, roomIds 에는 열린 모든 창이 보는 방을 함께 보내
// 나란히 띄워 둔 창에도 입력 중·AI 진행 문구가 오게 합니다(서버 server.js 의 view 처리).
function sendView() {
  const roomIds = [...new Set([...viewedRooms.values()].filter((id) => Number.isSafeInteger(id) && id > 0))].slice(0, 20);
  conn.send({ type: 'view', roomId: currentRoom || 0, roomIds });
}
// 열쇠가 바뀌면(새로 받음, 바뀜, 잠김) 화면에 알립니다. 화면은 "열쇠를 기다리는 중"이던 방과 글을 다시 읽어 풀린 내용을 보여 줍니다.
// 열쇠를 못 받아 미뤄 둔 질문이 있을 수 있으니 내 AI 도 방을 다시 훑습니다. 잇달아 바뀔 때는 한 번으로 모읍니다.
// 열쇠 보관소는 서버와 맞출 때마다 알리므로, 가진 열쇠나 기다리는 까닭(keyNote)이 실제로 달라졌을 때만 넘깁니다.
let keysSeen = '';
const keysNow = () => `${vault.unlocked}|${[...vault.roomKeys].map(([id, keys]) => `${id}:${[...keys.keys()].join(',')}:${vault.keyNote(id)}`).join('|')}`;
const keysSoon = gather(() => {
  if (keysNow() === keysSeen) return;
  keysSeen = keysNow();
  send('keys:changed', { unlocked: vault.unlocked });
  if (vault.unlocked && conn.connected) orchestrator.sync().catch(() => {});
  // 열쇠가 없어 건너뛴 방과, 못 푼 글이 있던 방의 지난 글을 다시 받아 찾기 색인에 넣습니다.
  if (vault.unlocked && conn.connected) searchFill.start('keys');
}, 300);
vault.on('changed', keysSoon.run);
// 방에서 받아 풀어 둔 파일이 남는 임시 폴더: 내 AI 조사용으로 내려받은 첨부(attachments), PDF 미리보기를 만들 때 쓰는 폴더(preview-tmp).
// 쓰고 나면 그때그때 지우지만, 하던 일이 중간에 끊겼을 때를 대비해 로그아웃·로그인 만료·앱 종료 때도 통째로 지웁니다(앱을 켤 때도 지움).
function clearTempFiles() {
  videoFits.stopAll(); // 줄이던 동영상은 다음 계정으로 이어지지 않아요
  for (const dir of ['attachments', 'preview-tmp']) { try { rmSync(join(app.getPath('userData'), dir), { recursive: true, force: true }); } catch {} }
}
// 로그인이 끝나면 열쇠와 함께 지울 것: 메모리의 파일 열쇠와, 이 Mac 에 잠가 둔 개인 열쇠, 그리고 이 계정의 찾기 색인(풀어 둔 글)
function forgetKeys() {
  vault.lock();
  content.forget();
  keyStore.clear();
  searchFill.stop();
  search.close({ wipe: true });
  chats.close(); // 받아 둔 대화는 디스크에 잠긴 채로 남깁니다(다시 로그인하면 이어서 봄).
}
// 로그인이 끝날 때 열쇠와 함께 정리할 나머지: 떠 있던 열쇠 확인 창을 닫고, 풀어 둔 파일이 남은 임시 폴더를 지웁니다.
// 화면에 쓰던 글(입력칸 초안)은 화면 쪽이 지웁니다(App.jsx 의 resetSession).
function forgetLocal() {
  deviceAsk.clear();
  deviceApproval.reset();
  myStyle.reset(); // 내 방식의 메모리 사본·반복 횟수·열린 물음을 비워요(디스크의 사본은 그 계정의 열쇠로만 열림)
  botMemory.reset(); // 방 기억의 메모리 사본을 비워요(디스크의 사본은 그 계정의 열쇠로만 열리는 잠긴 값이라 남겨 둠)
  reviewDrafts.drop();
  isolationPush.stop();
  viewAsks.clear();
  trustAsk?.controller.abort(); // 열쇠 기억 확인 창도 닫습니다(다음 세션에서 다시 물을 수 있게 표시도 비움).
  trustAsk = null;
  clearTempFiles();
}

conn.on('status', (status) => {
  roomAccessChecks.clear();
  if (status !== 'connected') orchestrator.mentionReady.clear();
  send('conn:status', status);
  if (status === 'connected') {
    setOutdated(false); // 서버가 이 앱을 다시 받음
    appLog.info('conn', '방 서버에 연결됐어요'); // hangul-ok: log
    void refreshMacLabel(); // 이 Mac 이름(바꾼 이름)을 서버에서 읽어 둬요(다른 Mac·서비스 봇에 보이는 이름)
    later(() => { void accountDeletion.checkAll(); }, 2000, 8000); // 다른 계정의 남은 삭제 요청 결과도 뒤에서 확인
    later(() => { void reconcileWorkspaces().catch((e) => appLog.warn('workspace', '작업 공간 상태를 맞추지 못했어요', e)); }, 1500, 6000); // hangul-ok: log
    if (primaryClosed() && orchestrator.me) refreshRoomStates(0); // 끊긴 사이 놓친 방 변화(초대·보관)를 창 없이도 맞춤
    if (currentRoom || [...viewedRooms.values()].some(Boolean)) sendView(); // 다시 연결되면 보고 있던 방을 다시 알립니다.
    verifyOpenRoomAccess();
    checkAi().catch(() => {});
    // 나머지는 흩뜨려 시작합니다(서버를 다시 켤 때 모든 앱이 같은 순간에 요청을 몰아 보내지 않게).
    // 내 AI 의 방 훑기 → 찾기 색인 채우기 → 새 버전 확인 순으로, 각각 몇 초 안에서 무작위로 늦춥니다.
    later(() => orchestrator.sync().catch((e) => appLog.warn('ai', '방을 다시 훑지 못했어요', e)), 200, 2000); // hangul-ok: log
    // 연결될 때마다: 꺼져 있거나 끊겨 있던 동안 온 글을 찾기 색인에 채우고, 지난 글 받기를 이어 갑니다.
    later(() => { if (vault.unlocked && conn.connected) searchFill.start('connected'); }, 3000, 8000);
    later(checkUpdate, 5000, 20000);
    if (orchestrator.me) later(() => { void askNotice.sync(); }, 1000, 4000); // 꺼져 있거나 끊긴 동안 폰에서 거둔 묻기 동의를 반영
    later(fireScheduled, 2000, 5000); // 끊긴 동안·꺼져 있던 동안 시각이 된 예약 메시지(방 열쇠를 받은 뒤에 보내게 조금 늦춤)
    later(() => { svcRunner.sweep().finally(() => svcRunner.wake()); }, 3000, 8000); // 봇 설정을 한 번 살핀 뒤, 꺼져 있던 동안 쌓인 서비스 봇 요청(열쇠를 맞춘 뒤에 받게 조금 늦춤)
    later(() => { void botMemory.resend(); void myStyle.flush().catch(() => {}); }, 1000, 4000); // 끊긴 채 고친 봇 기억·내 방식 올리기(PA7-17)
    later(() => { void isolationPush.joined(); }, 4000, 10000); // 안전 실행 상태 표(판이 바뀌어 다시 확인 필요가 된 것 포함)를 폰과 맞춤
    later(() => usageUpload.connected(), 4000, 10000); // 끊긴 사이 계정에 남기지 못한 사용 한도
    later(() => { void bookmarks.connected(); }, 300, 1500); // 끊긴 사이 누른 북마크를 올리고 다른 기기에서 바뀐 것을 받음
  }
});
// 실시간 연결의 상태(붙는 중·연결됨·못 붙어 기다리는 중과 그 이유)를 화면에 그대로 알립니다. 끊긴 까닭은 기록에도 남깁니다.
conn.on('state', (state) => {
  if (state.status === 'waiting') appLog.info('conn', `연결을 기다려요: ${state.reason || ''}${state.retryAt ? ` (${Math.max(0, Math.round((state.retryAt - Date.now()) / 1000))}초 뒤 다시)` : ''}`); // hangul-ok: log
  send('conn:state', state);
});
// 실시간 메시지를 처리하다 난 오류: 다음 메시지는 그대로 받고 기록만 남깁니다.
conn.on('handlerError', (e, what) => appLog.error('conn', `실시간 메시지(${String(what).slice(0, 40)})를 처리하지 못했어요`, e)); // hangul-ok: log
// min~max 밀리초 사이의 무작위 시간 뒤에 합니다(연결 직후 요청을 흩뜨리는 데 씀).
function later(fn, min, max) {
  setTimeout(fn, min + Math.random() * (max - min)).unref?.();
}
// 로그인이 끝났을 때(만료, 다른 곳에서 비밀번호 변경, 관리자의 재설정·중지): 하던 일을 멈추고 열쇠를 지운 뒤 로그인 화면으로 보냅니다.
// 까닭에 따라 보내지 않은 글과 파일을 남기거나 지웁니다(heldLogins.mjs LEFT_FOR_GOOD, 화면은 App.jsx resetSession). 까닭을 모르면 만료로 보고 남긴 뒤 서버에 물어요.
async function expireSession(why) {
  const reason = why || 'expired';
  if (identityRenewal.hold(reason)) return; // [본인 확인하기]를 마치는 중: 서버가 옛 로그인을 끊은 것이라 답을 보고 정해요
  const ended = sessionBase && orchestrator.me ? { base: sessionBase, userId: orchestrator.me.id } : null;
  closeNotifications(activeAccountId());
  endAccount(activeAccountId(), reason);
  sessionBase = null;
  bookmarks.invalidate();
  roomStates.clear();
  clearTimeout(roomStatesTimer);
  primaryNavigation.clear();
  agentPush.clear();
  closeRoomWindows();
  denyAllApprovals();
  if (LEFT_FOR_GOOD.has(reason)) clearUnsent(); else { queueKeep.close(); fileKeep.close(); } // 만료면 쓰던 글처럼 남겨요(다시 로그인할 수 없는 계정은 지움)
  orchestrator.setUser(null); applyThemeMode(); applyLocaleNow(); // 계정이 바뀌면 그 계정의 밝기·언어로(로그아웃하면 시스템·기기 언어)
  stopPersonalCodex();
  // 폰이 보고 있던 범위·받는 중·받아 둔 파일(크기 합)과 바꾼 이 Mac 이름을 잊어요(감사 P2-1): 같은 Mac 에 다시 로그인한 계정이
  // 옛 계정의 받아 둔 파일 크기 때문에 첨부를 too_big 으로 거절당하지 않게. 정리 타이머도 함께 멈춰요(endSession 과 같게)
  usageUpload.stop();
  remoteAi.reset();
  forgetMacLabel();
  forgetKeys();
  forgetLocal();
  setScope(null, null);
  void setAiStoreScope(null, null);
  aiImages.clear();
  sentPics.clear();
  aiFiles.setScope(null, null);
  soloFiles.setScope(null, null);
  soloSlots.clear();
  mentions.clear();
  svcIpc.dropTyped();
  soloStore.setScope(null, null);
  closeScheduled();
  planRoutines(); // 로그아웃·만료: 예약 작업 타이머를 멈춤(정보는 계정별로 남아 같은 계정으로 다시 로그인하면 이어 감)
  pickedFoldersByScope.clear();
  conn.disconnect();
  store.set('token', '');
  conn.configure({ token: '' });
  // 다른 기기에서 이 계정이 삭제됐으면 이 Mac 에 남은 그 계정의 자료도 그 계정 범위만 지웁니다.
  if (reason === 'account_deleted' && ended) await wipeAccountDisk(ended.base, ended.userId).catch((e) => appLog.warn('account', '삭제된 계정의 자료를 마저 지우지 못했어요', e)); // hangul-ok: log
  send('auth:expired', { reason });
  if (!why) lookEnds({ now: true });
}
conn.on('unauthorized', (reason) => {
  // 이 계정의 삭제를 서버에 보내는 중에 서버가 먼저 보내는 "계정 삭제됨"은 응답을 받은 뒤 한 번에 처리합니다(endDeletedAccount).
  if (deferUnauthorized(reason, deletingKey, activeAccountId())) { deferredDeleted = deletingKey; return; }
  expireSession(reason);
});
// 같은 계정으로 다른 기기·창에서 이미 너무 많이 열려 있어 서버가 이 앱의 연결을 받지 않은 경우: 바로 다시 붙지 않고 알려 줍니다.
// 연결은 간격을 늘려 가며 천천히 다시 붙어 봅니다. 같은 안내를 되풀이해 띄우지 않습니다.
let limitedNoticeAt = 0;
conn.on('limited', (_reason, wait = 60e3) => {
  if (Date.now() - limitedNoticeAt < 10 * 60e3) return;
  limitedNoticeAt = Date.now();
  send('ai:notice', { roomId: null, text: t('main.app.couldntConnectBecauseToo') });
});
// 서버가 준 내 정보를 메인도 바로 써요. 화면이 없어도(창을 닫아 둠) 봇이 채널에 쓰는 내 이름은 지금 보이는 이름이어야 해요.
function adoptMe(user) {
  const next = mergeMe(orchestrator.me, user);
  if (next && next !== orchestrator.me) orchestrator.setUser(next);
}
const readMe = () => conn.api('GET', '/api/me').then((r) => adoptMe(r?.user)).catch(() => {});
conn.on('message', (raw) => {
  if (raw?.type === 'hello') adoptMe(raw.user); // 끊긴 사이 바뀐 내 이름(비공개로 바꿈 등): 봇이 채널에 쓰는 이름이 옛것으로 남지 않게
  if (raw?.type === 'org_changed') void readMe();
  if (['hello', 'consents.changed'].includes(raw?.type)) sendConsent.refresh();
  if (['hello', 'consents.changed', 'svc.changed'].includes(raw?.type) || (raw?.type === 'event' && raw.event === 'svc.placed')) autoConsent.poke();
  if (raw?.type === 'devices.changed') void refreshMacLabel(); // 내 기기 이름이 바뀜(이 Mac 이나 폰에서). 화면에도 그대로 가요
  if (['account.cache.removed', 'account.cache.unverified'].includes(raw?.type)) return; // 이 기기의 확인 결과만 화면에 전합니다.
  if (raw?.type === 'hello' || raw?.type === 'account.deletion.changed') {
    reconcileDeletedAuthors().catch((error) => appLog.warn('chats', '작성자의 삭제 확인 기록을 읽지 못했어요', error)); // hangul-ok: log
  }
  if (raw?.type === 'hello') refreshIndexNames().catch((error) => appLog.warn('chats', '찾기에 둔 글의 이름을 맞추지 못했어요', error)); // hangul-ok: log
  if (raw?.type === 'settings.changed' && raw.key === 'botIsolation') isolationPush.seen(raw.value);
  // 방 기억이 다른 기기에서 바뀜(내용 없이 키·판만 옴): 다시 읽어 화면에 알려요.
  if (raw?.type === 'sealed.changed') { routeSealed(raw, { myStyle, botMemory }); return; } // style:* 는 내 방식, 나머지는 방 기억
  if (raw?.type === 'bookmarks.changed') { bookmarks.heard(raw.items); return; } // 다른 기기에서 넣거나 뺀 북마크(화면에는 bookmarks:changed 로 감)
  usageUpload.onMessage(raw); // 다른 Mac 이 계정에 남긴 사용 한도
  // 서비스 봇: 새 요청(svc.inbox)이면 실행기가 대기열을 봐요. 화면에는 server:event 로 그대로 가요(봇 목록·실행 상태 다시 읽기).
  if (raw?.type === 'svc.inbox') svcRunner.wake();
  if (['svc.changed', 'svc.inbox', 'svc.run', 'svc.extAsk'].includes(raw?.type)) { remoteSvc.touch(raw.botId ?? raw.run?.botId); remoteAi.svcChanged({ data: true }); } // 폰의 서비스 봇 화면
  if (raw?.type === 'svc.run') svcRunner.noteRun(raw.run); // 봇을 지우거나 채널에서 빼 서버가 끝낸 일은 바로 멈춰요
  // 승인한 뒤 새 기기가 마치기 전에 메모 등이 바뀌었으면 옮길 것을 다시 만들어 맡겨요(내가 승인한 요청만).
  if (raw?.type === 'key.replacement') {
    void deviceApproval.onServerMessage(raw);
    // 새 기기가 기다려요: 앱을 보고 있으면 화면이 묻고(lib/deviceAskWhen.js), 아니면 macOS 알림도 띄워요(창을 저절로 앞으로 올리지 않음).
    // quiet: 같은 번호로 요청이 되풀이된 것(서버가 셈). 목록만 다시 읽고 알림은 띄우지 않아요.
    if (raw.state === 'waiting' && !raw.quiet && vault.me && !(win && !win.isDestroyed() && win.isFocused())) notify({ kind: 'device_request', body: t('desktop.notify.deviceRequestBody') });
  }
  // 원격 내 AI: 같은 사용자의 폰이 보낸 잠긴 요청(서버는 중계만 함). 화면에는 넘기지 않습니다.
  if (raw?.type === 'remote' || raw?.type === 'remote_error') { remoteAi.onMessage(raw).catch((e) => appLog.warn('remote', '원격 요청을 처리하지 못했어요', e)); return; } // hangul-ok: log
  // 회사(조직): 회사 관리자에게 온 새 가입 신청(org_pending)은 앱 관리자의 가입 신청 알림과 같은 길(notify)로 보냅니다.
  if (raw.type === 'org_pending') raw = { type: 'notify', kind: 'org_pending', count: Math.max(0, Number(raw.count) || 0), ...(typeof raw.name === 'string' ? { name: raw.name.slice(0, 60) } : {}) };
  if (['hello', 'blocks.changed'].includes(raw.type) && (raw.user?.id ?? raw.userId) === vault.me?.userId && Array.isArray(raw.blockedUserIds)) {
    const was = search.blockedAuthors;
    search.setBlockedAuthors(raw.blockedUserIds);
    content.blockedAuthors = new Set(raw.blockedUserIds);
    if ([...was].some((id) => !search.blockedAuthors.has(id))) {
      for (const roomId of search.rooms.keys()) {
        search.setCursor(roomId, { head: 0, tail: 0, done: false, walkedAt: 0 });
        search.clearThreads(roomId);
      }
      searchFill.start('connected');
    }
    if (raw.type === 'hello' && (was.size !== search.blockedAuthors.size || [...was].some((id) => !search.blockedAuthors.has(id)))) {
      send('server:event', { type: 'blocks.changed', userId: raw.user.id, blockedUserIds: raw.blockedUserIds });
    }
  }
  // 알림: 서버는 어느 방의 어느 글인지만 알려 줍니다. 그 글을 받아 풀어서 보여 줄 글을 채운 뒤 화면과 macOS 알림에 넘깁니다.
  if (raw.type === 'notify') {
    deliverNotify((m) => content.describeNotify(m), raw, [(filled) => send('server:event', filled), notify]);
    vault.onServerMessage(raw);
    return;
  }
  // 실시간 이벤트에 든 잠긴 내용은 여기서 풀어 화면과 내 AI 에 넘깁니다(열쇠가 없거나 내용이 바뀐 글은 locked 표시가 붙습니다).
  // 구성원의 앱이 접속했거나 작업 흐름을 지원한다고 알림: 그 사람을 기다리는 방의 조건을 다시 봅니다.
  // 서버는 내 접속 표시도 내 기기들에 보내요. 나를 기다리는 일은 이 Mac 이 스스로 하니 내 것은 건너뛰어요.
  if (raw.type === 'presence' && raw.online && raw.userId !== orchestrator.me?.id) orchestrator.flowPresence(raw.userId);
  if (raw.type === 'room.cleared') clearLocalRoom(raw.roomId, raw.fromId);
  // 내가 삭제한 방(이 기기나 같은 계정의 다른 기기): 이 Mac 에 남아 있던 그 방의 자료를 모두 지웁니다.
  if (raw.type === 'rooms.changed' && raw.deleted && raw.mine) purgeLocalRoom(raw.removed);
  // 삭제된 방·내가 나간 방의 별도 창은 닫습니다(빈 뼈대로 남지 않게).
  if (raw.type === 'event' && raw.event === 'member.changed' && orchestrator.me
      && (raw.data?.left ?? raw.data?.member?.userId) === orchestrator.me.id) roomAccessChecks.delete(raw.roomId);
  if (raw.type === 'spaces.changed' && raw.removed) verifyOpenRoomAccess();
  const gone = popoutToClose(raw, orchestrator.me?.id);
  if (gone) closeRoomWindow(gone);
  // 방 서버가 내가 방에서 빠졌다고 알림(다른 기기에서 나감, 공간에서 빠짐 등): 사본을 바로 지우지 않고 표시만 해 둡니다(7일 뒤에 지움).
  // 이 앱에서 직접 나간 경우는 그 요청이 성공했을 때 바로 지웁니다(api 통로). 이 Mac 에만 있는 옛 글이 방 서버의 말만으로 사라지지 않게.
  if (raw.type === 'event' && raw.event === 'member.changed' && orchestrator.me && raw.data?.left === orchestrator.me.id) noteLeftRoom(Number(raw.roomId));
  const renamed = raw.type === 'event' && raw.event === 'member.changed' ? raw.data?.member ?? raw.data?.renamed : null;
  if (renamed) search.setNames(Number(raw.roomId), { [renamed.userId]: renamed.name });
  const msg = content.openEvent(raw);
  if (msg.type === 'event' && msg.event === 'message.created' && msg.data?.threadId) noteThreads([msg.data], true);
  send('server:event', msg);
  watchRoomEvent(msg);
  // 풀지 못한 글은 내 AI 에 넘기지 않습니다(열쇠를 받으면 방을 다시 훑을 때 맡습니다).
  if (msg.type === 'event' && !msg.data?.locked && !msg.data?.concealed) orchestrator.onEvent(msg.roomId, msg.event, msg.data).catch((e) => appLog.warn('ai', `실시간 이벤트(${msg.event})를 처리하지 못했어요`, e)); // hangul-ok: log
  // 공간에 들어가거나 빠지면 맡을 방이 달라집니다. 내 AI 가 모든 공간의 방을 다시 훑게 합니다(보고 있는 공간과 상관없이).
  if (msg.type === 'spaces.changed') orchestrator.sync().catch(() => {});
  // 방 목록이 바뀌면(방·공간에서 빠짐, 새 방에 들어감) 찾기 색인도 맞춥니다: 빠진 방의 글을 지우고 새 방의 글을 받습니다.
  if (['rooms.changed', 'spaces.changed'].includes(msg.type) && vault.unlocked) searchFill.start('rooms');
  // 연결됐을 때(hello)와 서버가 열쇠가 바뀌었다고·누가 열쇠를 기다린다고 알릴 때: 열쇠를 다시 맞춥니다(받기, 새로 만들기, 건네주기).
  vault.onServerMessage(msg);
});

// 알림 제목(notifyTitle.mjs): 나에게 온 질문·멘션·판정 요청·판정 결과·초대를 macOS 알림으로 알립니다(지금 보고 있는 방이면 생략).
// 창을 닫아 둔 동안에는 화면이 배지를 고칠 수 없으므로, 그동안 온 새 글을 화면과 같은 규칙(notifyRules.mjs badgeDelta)으로 메인에서 더해 둡니다.
let badgeBase = 0;
let badgeExtra = 0;
function showBadge() {
  // 배지 끄기·방해 금지·알림 끄기면 지웁니다(화면의 badgeCount 와 같은 기준).
  if (process.platform === 'darwin') app.dock?.setBadge(badgeAllowed(store.get('prefs') || {}) ? badgeLabel(badgeBase + badgeExtra) : '');
}
// 주 창을 닫아 둔 동안(win 없음) 새 글의 알림·배지를 메인이 직접 판단하려고 방의 참여·알림 끔 상태를 기억합니다.
// 방 목록 응답(화면의 GET /api/rooms, 창이 없을 때는 메인이 다시 읽음)과 room.prefs 이벤트로 맞춥니다.
const roomStates = new RoomStates();
// 내가 있는 채널인지: 찾기 색인의 목록은 로그인하고 조금 뒤에 차므로, 화면이 받아 둔 채널 목록에서도 봐요(그사이 연 채널의 모델 칸이 비지 않게)
const myRooms = joinedIn(search, roomStates);
const primaryClosed = () => !win || win.isDestroyed();
let roomStatesTimer = null;
function readRoomStates() {
  const epoch = orchestrator.epoch;
  return content.request('GET', '/api/rooms').then((r) => { if (epoch === orchestrator.epoch) roomStates.replace(r?.rooms); }).catch(() => {});
}
function refreshRoomStates(delay = 1000) {
  clearTimeout(roomStatesTimer);
  roomStatesTimer = setTimeout(readRoomStates, delay);
  roomStatesTimer.unref?.();
}
// 창이 있으면 지금처럼 화면이 ui:newMessage·ui:badge 로 알리고, 창이 없을 때만 메인이 같은 규칙으로 알립니다(두 번 뜨지 않게).
function watchRoomEvent(msg) {
  if (msg.type === 'room.prefs') roomStates.patch(Number(msg.roomId), { muted: !!msg.muted, mute: msg.mute === 'off' ? 'off' : msg.muted ? 'mention' : 'on' });
  if (!primaryClosed() || !orchestrator.me) return;
  if (msg.type === 'blocks.changed') {
    const generation = vault.generation;
    content.request('GET', '/api/rooms').then(({ rooms }) => {
      if (generation !== vault.generation || !primaryClosed()) return;
      roomStates.replace(rooms);
      badgeBase = badgeCount(rooms, store.get('prefs') || {});
      badgeExtra = 0;
      showBadge();
    }).catch(() => {});
  }
  const me = orchestrator.me;
  if (['rooms.changed', 'spaces.changed'].includes(msg.type) || (msg.type === 'event' && msg.event === 'member.changed' && (msg.data?.left ?? msg.data?.member?.userId) === me.id)) refreshRoomStates();
  if (msg.type !== 'event' || msg.event !== 'message.created') return;
  // 방 상태를 아직 모르면(첫 목록 읽기 실패·끊겼다 붙음) 먼저 읽은 뒤 판단합니다(알림·배지가 소리 없이 빠지지 않게).
  if (!roomStates.get(Number(msg.roomId))) { void readRoomStates().then(() => tellClosed(msg, me)); return; }
  tellClosed(msg, me);
}
function tellClosed(msg, me) {
  if (!primaryClosed() || orchestrator.me?.id !== me.id) return;
  const room = roomStates.get(Number(msg.roomId));
  if (!room) return;
  const tell = shouldTellMain(msg.data, room, me, (store.get('prefs') || {}).notifyKeywords);
  if (tell) notify({ kind: 'chat', ...tell });
  const more = badgeDelta(msg.data, room, me.id, store.get('prefs') || {});
  if (more) {
    badgeExtra += more;
    showBadge();
  }
}
// 알림 끄기·방해 금지: 내 AI 의 macOS 알림(승인 요청·초안 확인·작업 흐름)도 끕니다. 새 글 알림과 같은 설정을 따릅니다(notifyRules.mjs).
// 알림 받는 시간 밖이면 승인 요청({ approval: true })만 알리고 나머지(초안 확인·작업 흐름·다시 알림)는 띄우지 않고 묶어 알릴 수에 셉니다.
function osNotifyOff({ approval = false } = {}) {
  return !allowedNow((prefs) => osNotifyAllowed(prefs, new Date(), { approval }));
}
// 알림 받는 시간: 일정 밖이라서만 띄우지 않은 알림을 세 두었다가, 일정이 다시 시작되면 macOS 알림 하나로 묶어 알립니다.
// 일정을 빼고 다시 판정해 띄울 것이었으면 "일정 밖이라서"입니다. 세는 수는 이 앱이 켜져 있는 동안만 기억합니다(앱을 끄면 버림).
let heldOutside = 0;
let heldTimer = null;
// counts: 일정 밖이라서만 띄우지 않은 것을 셀지(새 글 알림은 20초 간격을 통과한 것만 셈)
function allowedNow(check, counts = () => true) {
  const prefs = store.get('prefs') || {};
  if (check(prefs)) return true;
  if (check({ ...prefs, notifyHours: null }) && counts()) holdOutside();
  return false;
}
function holdOutside() {
  heldOutside++;
  if (heldTimer) return;
  // 1분마다 일정이 다시 시작됐는지 봅니다(알림 끄기·방해 금지 중이면 그것이 풀릴 때까지 기다림).
  heldTimer = setInterval(() => {
    if (!osNotifyAllowed(store.get('prefs') || {})) return;
    clearInterval(heldTimer);
    heldTimer = null;
    const n = heldOutside;
    heldOutside = 0;
    if (!n || !orchestrator.me || !notifySupported()) return;
    const note = new Notification({ title: t('desktop.notify.heldTitle'), body: t('desktop.notify.heldBody', { n }) });
    note.on('click', () => showPrimaryWindow());
    note.show();
  }, 60e3);
  heldTimer.unref?.();
}
// 같은 사람이 같은 방에서 같은 종류의 알림을 되풀이하면 짧은 시간 안에는 한 번만 띄웁니다(알림이 쏟아지지 않게). 배지는 그대로 셉니다.
const NOTIFY_GAP_MS = 20e3;
// Dock 아이콘 튀기기는 글이 연달아 와도 3초에 한 번까지만 합니다.
const BOUNCE_GAP_MS = 3e3;
let lastBounce = 0;
function bounceDock(m, ctx) {
  if (process.platform !== 'darwin' || !shouldBounce(m, store.get('prefs') || {}, ctx)) return;
  const now = Date.now();
  if (now - lastBounce < BOUNCE_GAP_MS) return;
  lastBounce = now;
  app.dock?.bounce('informational');
}
const lastNotified = new Map();
// 누르면 그 방의 진행 현황(flow)을 여는 알림: 내 차례·분담 요청·돌려보냄.
// 단계 담당자 지목은 수락·거절 자리가 있는 진행 단계(stages)로 바로 가요(확인할 것이 있어도 그 구역으로 내리지 않게).
const FLOW_NOTIFY = ['turn', 'assign', 'returned'];
const flowOpen = (kind) => (FLOW_NOTIFY.includes(kind) ? { flow: true } : kind === 'stage_nominated' ? { stages: true } : {});
const lastHeld = new Map(); // 알림 받는 시간 밖이라 묶어 알릴 것의 20초 간격(띄운 알림의 간격과 따로)
function notify(m) {
  if (!NOTIFY_TITLE[m.kind]) return;
  m = { ...m, ...(m.roomTitle !== undefined ? { roomTitle: notifyRoomTitle(m, roomStates.get(Number(m.roomId)), t) } : {}) };
  const focusedWin = BrowserWindow.getFocusedWindow();
  const ctx = { focusedRoom: focusedWin ? viewedRooms.get(focusedWin.webContents.id) : null };
  bounceDock(m, ctx);
  if (!notifySupported()) return;
  // 알림 끄기·방해 금지·알림을 끈 방·보고 있는 방이면 띄우지 않습니다(규칙은 notifyRules.mjs).
  // 띄우지 않은 알림이 같은 키의 20초 간격을 쓰지 않도록, 간격은 띄울 알림만 셉니다.
  // 알림 받는 시간 밖이라서만 띄우지 않은 것은 일정이 다시 시작될 때 묶어 알립니다(allowedNow).
  // 그 수도 20초 간격을 통과한 것만 셉니다(시간 안이었다면 1개만 떴을 연속 글은 1개로).
  const key = notificationKey(m);
  const now = Date.now();
  if (!allowedNow((prefs) => shouldNotify(m, prefs, ctx), () => passGap(lastHeld, key, now, NOTIFY_GAP_MS))) return;
  if (!passGap(lastNotified, key, now, NOTIFY_GAP_MS)) return;
  // 메시지 알림은 이 Mac 이 푼 내용이 있으면 제목에 보낸이(· 종류), 본문에 그 내용을 보여요(풀지 못하면 예전 문장, core/botName.mjs messageAlert).
  const alert = messageAlert(m, t);
  const n = new Notification({ title: alert ? alert.title : NOTIFY_TITLE[m.kind](m), subtitle: (alert ? alertPlace(m) : m.roomTitle) || m.spaceName || '', body: alert ? alert.body : plainPreview(m.body || '') });
  n.on('click', () => {
    // 그 채널을 별도 창으로 열어 두었으면 그 창을 앞으로 가져와 거기서 보여 줍니다(주 창에 같은 채널을 하나 더 열지 않게).
    const popout = m.roomId ? roomWindows.get(Number(m.roomId)) : null;
    if (popout && !popout.isDestroyed()) {
      if (popout.isMinimized()) popout.restore();
      popout.show();
      popout.focus();
      popout.webContents.send('ui:openRoom', { roomId: Number(m.roomId), messageId: m.messageId, threadId: m.threadId || null, ...flowOpen(m.kind) });
      return;
    }
    showPrimaryWindow();
    // 다른 공간의 방이어도 화면이 그 공간으로 바꾼 다음 방을 엽니다.
    // 내 차례·분담 요청·돌려보냄은 앱 안 알림 줄처럼 그 방의 진행 현황(flow)을, 단계 담당자 지목은 진행 단계(stages)를 엽니다.
    if (m.roomId) send('ui:openRoom', { roomId: m.roomId, messageId: m.messageId, threadId: m.threadId || null, ...flowOpen(m.kind) });
    if (m.kind === 'space_added' && m.spaceId) send('ui:openSpace', { spaceId: m.spaceId });
    if (m.kind === 'pending') primaryNavigation.send('menu:command', 'users');
    if (m.kind === 'org_pending') primaryNavigation.send('menu:command', 'users');
    if (m.kind === 'device_request') primaryNavigation.send('menu:command', 'newDevice');
  });
  n.show();
}

// 서버 범위를 정합니다: /api/health 의 서버 고유 번호(serverId)가 있으면 그 번호로, 닿지 못하면 기억해 둔 "주소 → 번호"로, 둘 다 없으면 주소로.
// 저장소를 열기 전에 합니다(serverScope.mjs).
async function openServerScope() {
  const url = store.get('serverUrl');
  let serverId = null;
  try {
    const health = await conn.api('GET', '/api/health', undefined, { timeout: 5000 });
    serverId = validServerId(health?.serverId) ? health.serverId : null;
    rememberServerId(store, url, serverId);
  } catch {}
  const base = scopeBaseFor(store, url, serverId);
  store.setScopeBase(base);
  return base;
}
// keys: 로그인하며 푼 내 열쇠({ publicKey, privateKey, signPublicKey, signKey }). 열쇠 보관소에 넣고, 공간·방 열쇠는 연결되면(hello) 받아 풉니다.
// remember: 비밀번호로 방금 로그인했으면 개인 열쇠와 서명 열쇠를 0600 파일에 둡니다(다음에 앱을 열 때 비밀번호 없이 이어 가게).
async function startSession(token, user, keys, { remember = true, keep } = {}) {
  const resumedStoredLogin = !remember && !!store.get('token');
  const base = await openServerScope();
  // 지난 로그인이 남은 로그인 화면(키체인 거절·업데이트 필요)에서 다른 계정으로 들어옴: 열쇠 파일을 덮기 전에 그 계정의 파일에 둬요
  if (remember) await keepKeys({ token: store.raw('token'), accounts: accounts.kept(), keyStore, accountKeys, except: accountIdOf(base, user.id) });
  sessionBase = base;
  sessionKeep = resolveKeep(keep, accountList().find((a) => a.id === accountIdOf(base, user.id)));
  forgetMacLabel(); // 새 계정의 이름은 연결되면 다시 읽어요
  const id = accountIdOf(base, user.id), serverUrl = store.get('serverUrl');
  const was = accounts.kept().find((a) => a.id === id);
  try { await takeSeat(base, user, was || held.find(id), () => { if (was?.token && was.token !== token) void leftLogins.end(was); }, remember); } catch (e) {
    // 들어가지 못했으니 방금 만든 로그인이 서버와 기기 목록에 남지 않게. 디스크가 가득 차 적어 두지 못했으면 보내기만 해요
    // 목록에 있는 토큰은 계정을 바꾸던 것(전부터 쓰던 로그인)이라 두어요: 끝내면 다음에 고를 때 스스로 로그아웃한 것으로 보고 글을 지워요
    if (remember && !accounts.kept().some((a) => a.token === token)) void leftLogins.end({ serverUrl, token }).catch(() => leftLogins.post({ serverUrl, token })).catch(() => {});
    throw e;
  }
  // 같은 주소에서 서버를 새로 시작함: 번호가 같은 옛 줄은 그 서버의 것이 아니에요. 두면 쓰던 글의 주인이 둘이 돼 서로 지워요(held.signedIn 과 같은 규칙)
  for (const a of accounts.kept().filter((x) => x.id !== id && x.serverUrl === serverUrl && x.userId === user.id)) {
    if (a.token && a.token !== token) void leftLogins.end(a);
    dropAccount(a.id);
  }
  const before = held.list();
  putAccount({ id, base, serverUrl, userId: user.id, email: user.email || '', name: cardName(user), title: cardTitle(user), tone: user.tone ?? null, token, keep: sessionKeep }, remember);
  held.signedIn({ id, serverUrl, userId: user.id });
  if (!store.lostAccounts()) dropUnsentExcept([...accountList(), ...held.list()]); // 목록에 없던 다른 계정이 남겨 둔 파일과 지시: 화면이 그 계정의 글을 지우는 때(App.jsx dropStrayDrafts)와 같게
  before.filter((x) => x.id !== id && !held.find(x.id)).forEach(cleared.note); // 위와 화면이 지운 것을 서버에 알려요
  // 계정을 바꾸면 같은 방·메시지 번호가 재사용될 수 있으므로 이전 세션의 알림 억제와 방 상태를 버립니다.
  lastNotified.clear();
  lastHeld.clear();
  heldOutside = 0;
  roomStates.clear();
  reviewDrafts.drop();
  closeScheduled(); // 옛 계정의 예약을 먼저 닫습니다(새 계정의 연결로 옛 계정의 예약이 나가지 않게). 새 계정의 것은 아래에서 엽니다.
  content.forget();
  vault.open({ userId: user.id, serverId: base.startsWith('ohabout-server:') ? base.slice('ohabout-server:'.length) : '', publicKey: keys.publicKey, privateKey: keys.privateKey, signPublicKey: keys.signPublicKey, signKey: keys.signKey, local: trustStore.scope(base, user.id), carried: keys.carried });
  // 되살린 열쇠가 다른 기준(옛 주소)으로 저장돼 있었으면 지금 기준으로 다시 저장합니다.
  if (remember || keys.serverUrl !== base) keyStore.save({ serverUrl: base, userId: user.id, publicKey: keys.publicKey, privateKey: keys.privateKey, signPublicKey: keys.signPublicKey, signKey: keys.signKey }).catch(() => {});
  // 이 서버·계정의 찾기 색인을 엽니다(다른 계정의 것과 섞이지 않게 따로 둠). 기록 읽기는 뒤에서 하고, 로그인을 기다리게 하지 않습니다.
  searchFill.stop();
  search.open(base, user.id);
  // 이 서버·계정의 대화 보관소를 엽니다. 방을 읽기 전에 다 읽어 둡니다(서버가 내용을 지운 글을 여기서 꺼내 보여 주므로).
  await chats.open(base, user.id).catch(() => {});
  conn.configure({ token });
  if (user.userBlocks) {
    const generation = vault.generation;
    const blocks = await conn.api('GET', '/api/me/blocks', undefined, { timeout: 5000 }).catch(() => null);
    if (generation === vault.generation && Array.isArray(blocks?.items)) {
      const ids = blocks.items.map((row) => row.userId);
      search.setBlockedAuthors(ids);
      content.blockedAuthors = new Set(ids);
    }
  }
  store[remember ? 'setNow' : 'set']('token', token);
  keyAside = '';
  await setScope(base, user.id); // 내 AI 기록의 열쇠를 0600 파일에서 읽은 뒤에 내 AI를 켭니다.
  fileKeep.load(keyAside);
  queueKeep.load();
  aiImages.clear();
  sentPics.clear();
  setAiStoreScope(base, user.id).catch(() => {}); // 도구 결과 보관소: 열쇠를 푸는 동안은 메모리에만 둡니다.
  aiFiles.setScope(base, user.id);
  soloFiles.setScope(base, user.id);
  soloStore.setScope(base, user.id);
  orchestrator.setUser(user); askNotice.adopt(); applyThemeMode(); applyLocaleNow(); // 계정이 바뀌면 그 계정의 밝기·언어로(로그아웃하면 시스템·기기 언어)
  scheduleReminders(); // 이 계정의 다시 알림을 다시 겁니다(앱을 꺼 둔 사이 지난 것은 곧바로 알림).
  // 이 계정의 예약 메시지를 엽니다. 앱을 꺼 둔 사이 지난 것은 연결되면 곧바로 보내고 늦게 보냈다고 알립니다.
  if (!(await scheduled.open(base, user.id))) appLog.warn('scheduled', '예약 메시지를 열지 못했어요'); // hangul-ok: log
  onScheduled();
  for (const [key, m] of soloStore.all()) { // 돌다가 앱이 꺼진 회차는 여기서 실패로 굳힘(목록·홈·작업 정보가 같게)
    const cut = routineRuns.has(key) ? null : routineCut(m.routine, m.at);
    if (cut) soloStore.put(key, { routine: cut });
  }
  planRoutines(10e3); // 이 계정의 예약 작업을 겁니다(꺼져 있던 동안 놓친 회차는 조금 뒤 한 번만 따라잡음)
  if (resumedStoredLogin) store.migrateLegacyPrefs(orchestrator.handledKey(), user.id, { resume: true });
  else store.consumeLegacyPrefs();
  conn.connect();
}
/**
 * 이 자리(서버와 번호)의 주인을 지금 사람으로 적어요. 주인이 번호만 같은 다른 사람이었으면 앞사람의 예약·내 AI 기록·파일·대화 사본·작업 공간을
 * 하나도 잇지 않게 먼저 떼어 내요(seatOwners.mjs setAside, 쓰던 글은 화면의 claimDrafts). leaving: 앞사람의 줄이 없어지기 직전에 부름.
 * was: 계정 목록이나 만료 기록의 줄. 있으면 표시보다 이것을 믿어요(로그인마다 새로 적음). 로그아웃했으면 없어서 표시를 봐요.
 * now: 이미 적혀 있던 로그인을 이어 가는 것이면 false(주인을 적지 못해도 이어 감).
 * 떼어 내지 못하면 던져서 로그인하지 않아요: 들어가면 앞사람의 것이 이 사람에게 보여요. 떼어 냈는데 지우지 못한 것은 다음에 켤 때 그것만 지워요(seats.sweep).
 */
async function takeSeat(base, user, was, leaving, now = true) {
  wipes.stop(base, user.id); // 이 자리의 자료는 이제 지울 것이 아니에요(앱이 도는 동안에는 남지 않는 표시)
  const known = !!was?.email && !!user.email;
  if (!(known ? otherPerson(was, user) : seats.taken(base, user))) { seats.put(base, user, now); return; }
  if (known) seats.put(base, { id: user.id, email: was.email }); // 줄은 곧 없어져요: 떼어 내다 꺼져도 다음에 알게
  const ud = app.getPath('userData');
  const chats = soloChatKeys(ud, base, user.id, chatKey).map((key) => agentChats.path(key));
  try { seats.setAside(base, user.id, [...chats, ...undoOf(ud, base, user.id, { alone: onlyAccount(ud, store, base, user.id) }).files]); } catch (e) {
    appLog.warn('account', '번호가 같은 앞사람의 자료를 떼어 내지 못했어요', e); // hangul-ok: log
    throw localError(t('main.app.seatNotCleared'));
  }
  leaving();
  await relinkLeft();
  const google = googleKeyOf(base, user.id);
  await googleStore.update(google, () => null).catch((e) => { // 키체인이 닫혀 있음: 열리면 읽기 전에 지워요(GoogleStore gone)
    store.set('googleGone', [...new Set([...(store.get('googleGone') || []), google])]);
    appLog.warn('account', '번호가 같은 앞사람의 Google 연결을 아직 지우지 못했어요', e); // hangul-ok: log
  });
  dropSeat(base, user.id);
  seats.put(base, user);
}
/** 떼어 내며 옮긴 작업 폴더를 원래 저장소에 알려요. 알리지 못했거나 그 전에 꺼졌으면 다음에 켤 때 다시 해요. */
async function relinkLeft() {
  for (const e of await seats.relink((rec) => workspaces.relink(rec))) appLog.warn('workspace', '옮긴 작업 폴더를 원래 저장소에 알리지 못했어요', e); // hangul-ok: log
}

// 이 Mac 에서 Claude·Codex 를 쓸 수 있는지 확인하고, 조정부에도 알려 줍니다.
let aiAvailabilityProbe;
// 마지막 확인 결과는 잠깐(AI_CHECK_TTL) 다시 씁니다: 내 AI 메뉴를 열 때마다 실행 파일을 다시 찾으면 메뉴가 늦게 채워집니다.
// [다시 확인]·에이전트 연결 바꾸기(aiChanged)는 새로 확인합니다.
const AI_CHECK_TTL = 60e3;
let aiCheckCache = null; // { epoch, owner, at, result }
// Claude·Codex 밖의 플랫폼(ACP·터미널)은 CLI 가 설치돼 있는지만 봅니다. 로그인은 각 CLI 의 것이라, 쓸 때 로그인이 필요하다고 답하면 그때 알립니다.
async function platformProbe(id) {
  const found = await locateMany(platformCommands(id));
  const path = [...found.values()].find(Boolean);
  if (!path) return { available: false, login: 'missing', help: t('main.app.couldntFindInstallThen', { cliName: cliName(id) }) };
  // ACP 에이전트가 쓸 때 로그인이 필요하다고 답했으면 [로그인]을 보이게 'needed'(Claude·Codex 와 같은 표시)
  return { available: true, login: isAcpPlatform(id) && acpLoginNeeded.has(id) ? 'needed' : 'local', path };
}
const localAgentProbes = {
  claude: () => fakeAi ? { available: true, login: 'local' } : claudeAvailable(),
  codex: () => fakeAi ? { available: true, login: 'local' } : codexAvailable(),
  ...Object.fromEntries(AGENT_PLATFORMS.filter((p) => p.connect !== 'native').map((p) => [p.id, () => (fakeAi || fakeAcp) ? { available: true, login: 'local' } : platformProbe(p.id)])),
};
async function checkLocalAgent(id) {
  if (!localAgentAllowed(id)) return { connected: false, available: false, login: 'disconnected' };
  try { return { ...await localAgentProbes[id](), connected: true }; }
  catch { return { connected: true, available: false, login: 'unknown' }; }
}
// login: 로그인을 다시 볼 ACP 에이전트 번호들(없으면 로그인이 필요했던 것 모두). 세션을 열면 그 에이전트가 로그인 창을 띄울 수 있어, 사람이 누르지 않은 확인은 빈 목록으로 불러요.
function checkAi(refresh = false, { login = null } = {}) {
  const epoch = orchestrator.epoch, owner = orchestrator.me?.id;
  if (!refresh && aiCheckCache && aiCheckCache.epoch === epoch && aiCheckCache.owner === owner && Date.now() - aiCheckCache.at < AI_CHECK_TTL) return Promise.resolve(aiCheckCache.result);
  if (aiAvailabilityProbe && aiAvailabilityProbe.epoch === epoch && aiAvailabilityProbe.owner === owner && !refresh) return aiAvailabilityProbe.result;
  if (refresh) forgetLocations();
  const record = { epoch, owner };
  aiAvailabilityProbe = record;
  record.result = (async () => {
    // [다시 확인]·로그인하고 돌아왔을 때: 로그인이 필요했던 ACP 에이전트는 버릴 세션을 열어 다시 봐요(프롬프트 없음, 열리면 표시를 지움).
    if (refresh) await Promise.all([...acpLoginNeeded].filter((id) => localAgentAllowed(id) && (!login || login.includes(id))).map((id) => probeAcp(id, { force: true }).catch(() => null)));
    const result = Object.fromEntries(await Promise.all(LOCAL_AGENTS.map(async (id) => [id, await checkLocalAgent(id)])));
    if (aiAvailabilityProbe === record && orchestrator.epoch === epoch && orchestrator.me?.id === owner) {
      orchestrator.setAiAvailability(result);
      aiCheckCache = { epoch, owner, at: Date.now(), result };
      if (owner) warmAcpCatalogs(result);
    }
    return result;
  })().finally(() => { if (aiAvailabilityProbe === record) aiAvailabilityProbe = null; });
  return record.result;
}

// 화면에서 온 요청을 받는 통로. 요청을 보낸 곳이 이 앱의 창이고, 그 창의 맨 위 화면이 앱 자신의 화면일 때만 받습니다
// (끼워 넣은 프레임이나 다른 주소로 바뀐 화면에서 온 요청은 거절). 각 처리기는 인자를 ipcGuard 의 함수로 확인합니다.
function trustedSender(e) {
  try {
    const owner = appWindows().find(w => w.webContents === e.sender);
    if (!owner) return false;
    const frame = e.senderFrame;
    if (!frame || frame !== owner.webContents.mainFrame) return false;
    return ownFrame(frame.url, { indexUrl: INDEX_URL, devUrl: devEnv('VITE_DEV_URL') });
  } catch {
    return false;
  }
}
// 사람이 누른 것이 이 Mac 의 파일(설정·홈 대화 목록·예약 메시지·작업 공간 기록)에 남아야 하는 요청: 디스크가 가득 차 적지 못했으면 "저장하지 못했어요."를 한 번 알려요(keptSave.mjs).
// 잃어도 다시 묻거나 저절로 돌아오는 것(본 안내, 초대 넣어 두기, 창과 글자 크기)과 내 AI 가 일하며 적는 것은 조용히 다시 적어요.
const HAND_SAVES = new Set([
  'auth:logout', 'auth:forget', 'account:remove',
  'room:setFolder', 'room:setExtraFolders', 'room:applyDefaultFolder', 'room:setReview', 'room:setAutoAnswer', 'room:agentOn', 'room:clear', 'room:delete',
  'ai:connectLocal', 'ai:disconnectLocal', 'ai:setOptions', 'ai:newSession', 'ai:adoptSession', 'ai:renameSession', 'ai:clearLog', 'ai:stopTask', 'ws:platform', 'prefs:set', 'svcBots:setMaxRuns',
  'flow:setAuto', 'flow:stop', 'flow:resume', 'scheduled:add', 'scheduled:sendNow', 'scheduled:cancel',
  'solo:new', 'solo:import', 'solo:fork', 'solo:pin', 'solo:rename', 'solo:routine', 'solo:manage', 'solo:manageScope', 'solo:forgetFolder', 'solo:stopTask',
]);
const handSaved = (channel, [what]) => `${channel}:${what && typeof what === 'object' ? Object.keys(what).join() : what ?? ''}`;
// 우리가 직접 만든 안내(localError 로 쓴 글)만 local 표시를 달아요. 라이브러리·시스템 오류 글은 화면에 그대로 보이지 않아요(언어와 무관).
function handle(channel, call, { sender = false, terminal = false } = {}) {
  const fn = SIGN_IN_CALLS.has(channel) ? (...args) => lateSignIn.during(() => call(...args)) : call;
  ipcMain.handle(channel, async (e, ...sent) => {
    const by = sent[0]?.sentBy || null; // 누른 화면의 계정(preload.cjs call)
    const args = by ? sent.slice(1) : sent;
    if (!trustedSender(e)) return { ok: false, error: { code: 'forbidden', message: t('main.app.featureIsntAvailableScreen') } };
    try {
      if (terminal) {
        const [id, ...input] = args;
        return { ok: true, data: await fn(terminalOwner(e, id), ...input) };
      }
      mustBeSender(channel, by);
      await askConsent(channel, args);
      mustBeSender(channel, by); // 동의를 확인하는 사이 바뀌었을 수 있음
      const { missed } = kept;
      const data = await (sender ? fn(e, ...args) : fn(...args));
      if (kept.missed !== missed && HAND_SAVES.has(channel)) kept.press(handSaved(channel, args));
      return { ok: true, data };
    } catch (e) {
      const said = saidError(e);
      const own = isLocalError(e) || (!!said && said !== e.message); // 앱이 쓴 글(시스템 오류를 바꿔 말한 것 포함)
      if (e.message && said !== e.message) appLog.warn('ipc', `요청을 처리하지 못했어요: ${channel}`, e); // hangul-ok: 이 Mac 의 기록(appLog). 화면에는 앱이 쓴 글만 가므로 까닭은 여기 남아요
      return { ok: false, error: { code: e.code || 'error', ...(e.status >= 100 && e.status < 600 ? { status: e.status } : {}), ...(own ? { local: true } : {}), ...(e.place ? { place: true } : {}), ...(e.ask ? { ask: e.ask } : {}), ...(e.grants ? { grants: e.grants } : {}), message: said || t('main.app.couldntProcessRequestPlease'), ...(e.detail ? { detail: e.detail } : {}), ...ipcErrorKey(e) } };
    }
  });
}

// 각 ohabout 창은 자기 세션 탭에서 연 PTY만 제어합니다.
function terminalOwner(e, id) {
  const entry = terminals.get(id);
  if (!entry || entry.owner !== e.sender) throw localError(t('main.app.couldntFindWindowsTerminal'));
  return entry;
}
async function terminalTarget(scope, mode, parent, previous, { agent = '', folder } = {}) {
  let cwd;
  let picked = false;
  let ai = agent || mode;
  let sid;
  // 앞 터미널의 폴더를 이어받습니다. 채널 터미널은 다시 열 때마다 채널 참여·보관 여부와 지금 채널 폴더를 확인합니다(보관·폴더 해제 뒤 예전 폴더로 열리지 않게).
  if (agent && folder !== undefined && scope === null) {
    cwd = homeSessionFolder(folder); // 새 대화 창에서 고른 폴더(최근 폴더·고르기 창에서 고른 것·기본 작업 폴더만)
  } else if (previous && mode !== 'resume' && typeof scope !== 'number') {
    cwd = previous.launch.cwd;
    picked = !!previous.launch.picked;
  } else if (scope === null) {
    if (mode === 'resume') throw localError(t('main.app.selectTaskResumeFirst'));
  } else if (typeof scope === 'number') {
    const rid = roomNo(scope);
    const snap = await content.request('GET', `/api/rooms/${rid}?limit=1`);
    if (!snap?.me || snap.room?.archived) throw localError(t('main.app.joinThenOpen', { where: roomWord(snap?.room || roomStates.get(rid), '에', t), kind: roomKind(snap?.room || roomStates.get(rid)) })); // hangul-ok: Korean-only josa argument of a dictionary sentence
    cwd = roomFolderOk(rid);
    // 채널 폴더가 없으면, 앞 터미널에서 사용자가 직접 고른 폴더만 이어받습니다(분할·새 탭마다 다시 묻지 않게. 예전 채널 폴더는 이어받지 않음).
    if (!cwd && previous?.launch?.picked && mode !== 'resume') { cwd = previous.launch.cwd; picked = true; }
    if (mode === 'resume') {
      ai = orchestrator.workspaceAi(rid, snap.me.ai); // 작업 공간 세션(작업 공간 플랫폼, 4단계 검토 K4)
      sid = orchestrator.chatLocal(rid)[sessionSlot(ai)];
    }
  } else {
    const context = await orchestrator.solo.fileContext(soloNo(scope), { confirmForTerminal: true });
    cwd = context.cwd;
    if (mode === 'resume') { ai = context.ai; sid = context.sessionId; }
  }
  if (!cwd && mode !== 'resume') {
    // 개발·시험 실행: ROOM_TEST_PICK_FOLDER 가 있으면 고르기 창 대신 그 폴더(dialog:pickFolder 와 같음)
    const testPick = devEnv('ROOM_TEST_PICK_FOLDER');
    const chosen = testPick ? { canceled: false, filePaths: [testPick] } : await dialog.showOpenDialog(parent, { properties: ['openDirectory'], message: t('desktop.dialog.pick.terminalFolder') });
    if (chosen.canceled || !chosen.filePaths[0]) return null;
    cwd = chosen.filePaths[0];
    picked = true;
  }
  const bin = mode === 'agent' ? [...(await locateMany(platformCommands(ai))).values()].find(Boolean) || '' : mode === 'shell' || !['claude', 'codex'].includes(ai) ? '' : await locate(ai);
  const launch = terminalLaunch(cwd, mode, ai, sid, bin);
  if (picked) launch.picked = true; // 사용자가 고른 폴더(이어 여는 터미널이 다시 묻지 않고 씀)
  return { launch, ai, sid };
}

handle('terminal:open', async (e, input) => {
  needUser();
  if (Date.now() - (windowInput.get(e.sender) || 0) > INPUT_WINDOW_MS) throw localError(t('main.app.selectItemRunTerminal'));
  const epoch = orchestrator.epoch;
  const generation = terminalGeneration;
  const owner = e.sender;
  const windowGeneration = terminalWindowGeneration.get(owner);
  const checkOwner = () => {
    if (epoch !== orchestrator.epoch || generation !== terminalGeneration || !orchestrator.me ||
        owner.isDestroyed() || windowGeneration !== terminalWindowGeneration.get(owner)) {
      throw localError(t('main.app.screenRequestedTerminalHas'));
    }
  };
  const asked = terminalAsk(input, localAgentAllowed); // 에이전트는 설정에서 연결한 플랫폼만
  // 앞 터미널의 폴더는 같은 범위(같은 채널·대화·홈)일 때만 이어받습니다(화면이 다른 범위의 탭을 넘겨도 그 폴더로 열리지 않게).
  const from = input.fromTab ? terminalOwner(e, input.fromTab) : null;
  const previous = from && String(from.scope ?? '') === String(input.scope ?? '') ? from : null;
  const target = await terminalTarget(input.scope ?? null, input.mode, BrowserWindow.fromWebContents(e.sender), previous, asked);
  if (!target) return { cancelled: true };
  checkOwner();
  const { launch, ai, sid } = target;
  const resumeKey = sid ? soloStore.freeKey(ai, sid) : null;
  if (input.expectedResumeKey && !namesSession(input.expectedResumeKey, ai, sid)) {
    throw localError(t('main.app.agentTaskHasChanged'));
  }
  const id = randomUUID();
  const holder = `terminal:${id}`;
  if (sid) {
    for (const other of terminals.values()) {
      if (!other.exited && other.ai === ai && other.sid === sid) {
        if (other.owner !== owner) throw localError(t('main.app.anotherOhaboutWindowsTerminal'));
        return other.tab;
      }
    }
    if (ai === 'claude' && claudeOpenElsewhere({ skip: isTracked }).some((other) => normSessionId(other) === normSessionId(sid))) {
      throw localError(t('main.app.closeClaudeCodeWindow'));
    }
    const lock = `${ai}:${normSessionId(sid)}`;
    const taken = () => orchestrator.sessionBusyReason(input.scope) || (orchestrator.managing?.has(lock) || orchestrator.inUse.has(lock) ? t('main.app.taskUseElsewhereTry') : '');
    let busy = taken();
    if (!busy && ai === 'claude') {
      const stopRepeats = await askSessionRepeats(sid, 'terminal');
      if (!stopRepeats) return { cancelled: true };
      checkOwner();
      busy = taken(); // 묻는 사이 다른 곳이 쓰기 시작했으면 되풀이를 멈추지 않아요
      if (!busy) stopRepeats();
    }
    if (busy || !orchestrator.useSession(holder, ai, sid)) throw new Error(busy || t('main.app.taskUseElsewhereTry'));
  }
  let resumeToken;
  let finished = false;
  async function finish() {
    if (finished) return;
    finished = true;
    try {
      if (resumeToken) {
        const result = await orchestrator.terminalResumeFinish(resumeToken);
        if (result.reason === 'transcript_unavailable') throw localError(t('main.app.couldntSyncTerminalTask'));
      }
    } catch (err) {
      appLog.warn('terminal', '터미널에서 이어 쓴 대화를 불러오지 못했어요', err); // hangul-ok: log
      if (epoch === orchestrator.epoch) orchestrator.emit('notice', input.scope, t('main.app.couldntLoadTerminalTask'));
    } finally {
      if (sid) orchestrator.releaseSession(holder, ai, sid);
    }
  }
  try {
    if (sid) resumeToken = await orchestrator.terminalResumeStart(input.scope, ai, sid, launch.cwd);
    checkOwner();
    const tab = { id, label: launch.label, cwd: launch.cwd, scope: input.scope, mode: input.mode, resumeKey, ...(input.mode === 'agent' ? { agent: input.agent } : {}) };
    terminals.set(id, { id, tab, holder, ai, sid, scope: input.scope, owner, launch, child: null, exited: false, finish, pendingChars: 0, paused: false });
    return tab;
  } catch (err) {
    await finish();
    throw err;
  }
}, { sender: true });

// 터미널로 연 에이전트의 상태(OSC 7501, programStatus.mjs): CLI 가 출력에 적어 보내는 상태를 읽어 탭·목록·알림에 씁니다.
// 사용자의 Claude·Codex 설정 파일에 훅을 깔지 않습니다. 상태를 보내지 않는 CLI(셸 등)는 상태 없이 그대로입니다.
const STATUS_APP = { claude: 'claude', codex: 'codex', grok: 'grok', 'kimi-code': 'kimi', kimi: 'kimi', 'kiro-cli': 'kiro', pi: 'pi', omp: 'omp' };
function terminalAgentName(entry) {
  const app = entry.status?.app;
  const id = app ? (STATUS_APP[app] || AGENT_PLATFORMS.find((p) => p.cmd === app)?.id) : '';
  return (id && platformName(id)) || (entry.launch?.label !== SHELL_LABEL ? entry.launch?.label : '') || t('desktop.notify.agent');
}
function setTerminalStatus(entry, status) {
  const before = statusPhase(entry.status);
  entry.status = status;
  const phase = statusPhase(status);
  if (!entry.owner.isDestroyed() && terminals.has(entry.id)) entry.owner.send('terminal:status', { id: entry.id, status, phase, agent: terminalAgentName(entry) });
  // 알림: 내 차례가 됐거나(승인·질문·로그인), 일하던 것이 끝나거나 멈췄을 때만. 앱이 앞에 있으면 띄우지 않습니다.
  if (!phase || phase === before || phase === 'working' || (phase !== 'waiting' && before !== 'working')) return;
  if (BrowserWindow.getFocusedWindow() || !notifySupported() || osNotifyOff({ approval: phase === 'waiting' })) return;
  // 제목은 "세션 제목 · 상태"(CLI 가 알려 준 제목 → 이어 쓴 홈 세션 이름 → "에이전트 작업"), 본문은 CLI 의 한 줄 또는 폴더. 플랫폼 이름은 넣지 않아요(2026-12-21).
  const who = plainPreview(stripBidi(status.title || '')).trim().slice(0, 60) || (typeof entry.scope === 'string' && isSolo(entry.scope) ? soloNotifyName(entry.scope) : t('desktop.notify.agentTask'));
  const what = phase === 'waiting' ? t(`desktop.notify.terminalWait.${['permission', 'question', 'auth'].includes(status.kind) ? status.kind : 'turn'}`) : phase === 'done' ? t('desktop.notify.terminalDone') : t('desktop.notify.terminalStopped');
  const title = t('desktop.notify.withWho', { who, what });
  const where = basename(entry.launch?.cwd || '') || t('desktop.notify.terminal');
  const n = new Notification({ title, body: plainPreview(stripBidi(status.msg || t('desktop.notify.terminalBody', { where }))).slice(0, 140) });
  n.on('click', () => { showPrimaryWindow(); if (!entry.owner.isDestroyed()) entry.owner.send('ui:openTerminal', { id: entry.id }); });
  n.show();
}
handle('terminal:statuses', (e) => [...terminals.values()].filter((t) => t.owner === e.sender && t.status).map((t) => ({ id: t.id, status: t.status, phase: statusPhase(t.status), agent: terminalAgentName(t) })), { sender: true });

handle('terminal:ready', (entry, size) => {
  if (entry.child || entry.exited) throw localError(t('main.app.terminalHasAlreadyStarted'));
  try {
    const { id } = entry;
    const scan = programStatusScanner();
    entry.child = createTerminal(entry.launch, size, (data) => {
      entry.lastOutputAt = Date.now(); // 끌 때 확인: Claude Code·Codex 가 지금 출력 중인지(쉬고 있으면 묻지 않음)
      if (entry.owner.isDestroyed() || !terminals.has(id)) return;
      for (const ev of scan(data)) {
        if (ev.type === 'query') { entry.child?.write(PROGRAM_STATUS_REPLY); continue; } // 이 터미널이 상태를 읽는다고 답함(Claude Code 는 답을 받아야 보냄)
        const next = nextProgramStatus(entry.status, ev);
        if (next !== undefined) setTerminalStatus(entry, next);
      }
      entry.pendingChars += data.length;
      entry.owner.send('terminal:data', { id, data });
      if (!entry.paused && entry.pendingChars >= 128 * 1024) {
        entry.child.pause();
        entry.paused = true;
      }
    }, ({ exitCode, signal }) => {
      entry.exited = true;
      if (entry.status) setTerminalStatus(entry, null);
      void entry.finish();
      if (!entry.owner.isDestroyed() && terminals.has(id)) entry.owner.send('terminal:exit', { id, code: exitCode, signal });
    });
  } catch (err) {
    void entry.finish();
    entry.exited = true;
    throw err;
  }
  return true;
}, { terminal: true });
handle('terminal:consumed', (entry, chars) => {
  if (!Number.isSafeInteger(chars) || chars < 1) return;
  entry.pendingChars = Math.max(0, entry.pendingChars - chars);
  if (entry.paused && !entry.exited && entry.pendingChars <= 32 * 1024) {
    entry.paused = false;
    entry.child.resume();
  }
}, { terminal: true });
handle('terminal:write', (entry, text) => {
  if (typeof text !== 'string' || text.length > 1024 * 1024) throw localError(t('main.app.thatsMoreThanEntered'));
  if (entry.child && !entry.exited) entry.child.write(text);
}, { terminal: true });
handle('terminal:resize', (entry, raw) => {
  const { cols, rows } = terminalSize(raw);
  if (entry.child && !entry.exited) entry.child.resize(cols, rows);
}, { terminal: true });
// 탭의 ×·⌘W 가 닫기 전에 물을지: 명령이 도는 중이거나 에이전트가 일하는·내 답을 기다리는 중이면 참(끄기 전 확인과 같은 기준)
handle('terminal:busy', (entry) => terminalBusy(entry) || (!entry.exited && ['working', 'waiting'].includes(statusPhase(entry.status))), { terminal: true });
handle('terminal:close', (entry) => closeTerminal(entry), { terminal: true });
// 오른쪽 클릭의 [붙여넣기]: ⌘V 와 같은 붙여넣기를 그 창에 시켜요(화면은 클립보드를 직접 읽지 않음). 그 창에서 사람이 방금 눌렀을 때만.
handle('terminal:paste', (entry) => {
  if (entry.exited || Date.now() - (windowInput.get(entry.owner) || 0) > INPUT_WINDOW_MS) return false;
  entry.owner.paste();
  return true;
}, { terminal: true });
// 터미널 글에 적힌 파일(⌘클릭): 터미널을 연 폴더 안의 파일만. 폴더 밖·비밀값이 들 수 있는 파일·로그인 정보 폴더는 없는 것으로 봐요(홈 폴더 세션과 같은 판정).
const terminalFile = (entry, raw) => { needUser(); return homeFolderFile({ cwd: entry.launch.cwd, protect: orchestrator.solo.protectDirs() }, cleanText(raw, 2000, 'filePath')); };
// 가리키기만 해도 부르므로 macOS 가 허용을 묻는 폴더(다운로드 등)는 건드리지 않아요. 홈 폴더에서 연 터미널이면 그 아래의 그런 폴더도 없는 것으로 봐요.
handle('terminal:files', (entry, list) => {
  const { cwd } = entry.launch;
  const home = orchestrator.solo.isHome(cwd);
  return pathList(list).map((p) => { try { return !!p && !(home ? quietMiss(resolve(cwd, p)) : quietMiss(p, cwd)) && !!terminalFile(entry, p); } catch { return false; } });
}, { terminal: true });
handle('terminal:filePreview', async (entry, raw) => {
  const f = terminalFile(entry, raw);
  const name = basename(f.abs);
  return { ...(await buildPreview({ name, mime: '', bytes: readFileSync(f.abs) }, previewTmp)), name, path: f.rel, line: f.line, end: f.end };
}, { terminal: true });
handle('terminal:fileReveal', (entry, raw) => { shell.showItemInFolder(terminalFile(entry, raw).abs); return true; }, { terminal: true });
handle('terminal:fileOpen', (entry, raw) => openInDefaultApp(terminalFile(entry, raw).abs), { terminal: true });

// popoutRoomIds: 지금 열려 있는 별도 창의 방(주 창이 켜질 때 그 창들의 쓰던 글은 옮기지 않음)
handle('invite:pending', () => {
  const saved = store.get('pendingInvite');
  if (saved && !pendingInvite(saved)) store.set('pendingInvite', null); // 기한이 지난 링크의 비밀값을 남겨 두지 않아요
  return !!pendingInvite(saved, Date.now(), store.get('serverUrl')); // 다른 서버에 연결했을 때 받은 초대는 두었다가 그 서버로 돌아오면 물어요
});
handle('invite:dismiss', () => { store.set('pendingInvite', null); return true; });
// 들어가기 전 창에 보일 채널 이름(core/keys.mjs inviteTitle). 모르면(끝난 링크·다른 계정의 링크·옛 서버·끊김) ''
handle('invite:title', async () => {
  const invite = store.get('pendingInvite'), token = pendingInvite(invite, Date.now(), store.get('serverUrl')), epoch = orchestrator.epoch;
  if (!orchestrator.me || !token) return '';
  const title = await vault.inviteTitle(token);
  return orchestrator.epoch === epoch && store.get('pendingInvite') === invite ? title : '';
});
handle('invite:share', (e, link) => popupInviteShare({ ShareMenu, window: BrowserWindow.fromWebContents(e.sender), zoom: e.sender.getZoomFactor(), server: store.get('serverUrl') }, link), { sender: true });
handle('invite:accept', async (expectedUserId) => {
  needUser();
  if (orchestrator.me.id !== expectedUserId) throw localError(t('main.app.accountHasChangedPlease'));
  const invite = store.get('pendingInvite');
  const token = pendingInvite(invite, Date.now(), store.get('serverUrl'));
  if (!token) {
    if (!pendingInvite(invite)) store.set('pendingInvite', null);
    throw localError(t('main.app.pleaseOpenInviteLink'));
  }
  const epoch = orchestrator.epoch;
  const accepted = await content.request('POST', '/api/invite-links/accept', { token }).catch((e) => {
    if (inviteProblem(e) === 'ended' && store.get('pendingInvite') === invite) store.set('pendingInvite', null); // 다시 쓸 수 없는 링크라 다음에 켤 때 또 묻지 않게
    throw e;
  });
  if (orchestrator.epoch !== epoch) throw localError(t('main.app.accountHasChangedPlease'));
  if (!Number.isSafeInteger(accepted?.roomId) || accepted.roomId < 1
      || !Number.isSafeInteger(accepted?.spaceId) || accepted.spaceId < 1) throw localError(t('main.app.couldntVerifyInviteResult'));
  if (store.get('pendingInvite') === invite) store.set('pendingInvite', null);
  return accepted;
});
handle('config:get', (e) => ({ serverUrl: store.get('serverUrl'), loggedIn: !!store.get('token'), lastEmail: store.get('lastEmail') || '', insecure: plainHttp(store.get('serverUrl')), windowRoomId: windowRoom(e.sender), popoutRoomIds: [...roomWindows.keys()] }), { sender: true });
// 앱을 다시 열었을 때: 저장된 로그인(토큰)과 0600 파일에 둔 개인 열쇠가 둘 다 있으면 비밀번호 없이 이어 갑니다.
//   ok       이어 감(서버가 아는 지금 계정·공개 열쇠와 저장해 둔 열쇠가 맞을 때만)
//   offline  서버에 닿지 못했거나, 저장된 설정·열쇠를 지금 읽지 못함(unread). 화면이 될 때까지 다시 시도. 저장값은 그대로 둠
//   expired  로그인이 끝나 있음(만료, 다른 곳에서 비밀번호 변경, 관리자의 재설정·중지). 저장값을 지움
//   sealed   키체인을 거절해 저장된 로그인을 풀지 못함(끝난 것이 아님. 저장값은 그대로 둠)
//   left     묻는 사이 로그아웃함(화면은 이미 로그인 화면)
//   locked   열쇠를 되살릴 수 없음(저장값이 없거나 계정·열쇠 쌍이 바뀜). 지난 로그인을 서버에서 끝내고 비밀번호로 다시 로그인
let resuming = null; // 저장된 로그인으로 세션을 여는 중(auth:forget 이 기다려요)
let configShut = false; // 설정 파일을 읽지 못한 채 켜졌음
handle('auth:restore', async (event) => {
  await startKeys; // 켜는 중에 Dock 으로 창이 먼저 열린 때
  // 설정 파일을 지금 읽지 못함: 로그인이 없는 것처럼 보일 뿐이라 아무것도 지우지 않아요. 서버에 닿지 못한 때처럼 화면이 조금 뒤 다시 불러, 읽히면 그대로 이어 가요
  if (store.unread()) { configShut = true; return { status: 'offline', unread: true }; }
  if (configShut) { configShut = false; await store.openSecrets(); }
  wipeLeft();
  // 앱을 켠 처음: 로그인 유지를 끄고 쓰던 계정(앱이 비정상으로 꺼져 남은 것 포함)을 지웁니다. 비밀번호 없이 이어 가기보다 먼저.
  await keepPurge.purgeOnStart();
  later(lookEnds, 1000, 3000);
  // 창만 닫았다가 다시 연 경우(앱은 켜져 있었음): 로그인과 열쇠가 메인 프로세스에 그대로 있으므로 그대로 이어 갑니다.
  if (store.get('token') && vault.unlocked && orchestrator.me) {
    return { status: 'ok', user: orchestrator.me, reviewDrafts: reviewDrafts.restore(windowRoom(event.sender)) };
  }
  later(() => { void accountDeletion.checkAll(); }, 3000, 9000); // 로그인이 없어도 다른 계정의 남은 삭제 요청 결과를 뒤에서 확인
  // 삭제 요청을 보낸 뒤 응답을 받지 못한 채 앱이 꺼졌다면 먼저 결과를 확인합니다. 다른 계정의 저장된 로그인이 있으면 그 계정은 평소처럼 되살립니다.
  const records = await accountDeletion.peek();
  const sent = records.find((r) => r.token === store.get('token')) || records[0]; // 저장된 로그인과 맞는 요청을 먼저
  if (shouldCheckOnStart(sent, store.get('token'))) {
    try {
      const r = await accountDeletion.check(accountKey(sent));
      if (r?.state === 'server_removed') return { status: 'deletion_removed' };
      if (r?.state === 'processing') return { status: 'deletion_processing' };
      if (!store.get('token')) return { status: 'deletion_not_received' }; // 로그인이 끝난 채 요청도 닿지 않았어요
    } catch {
      // 결과를 아직 몰라도 기록은 남아 [삭제 결과 확인]을 누를 수 있습니다. 로그인이 없으면 그 단추가 있는 안내를 보여 줍니다.
      if (!store.get('token')) return { status: 'deletion_unconfirmed' };
    }
  }
  const owner = store.get('token') && accountList().find((a) => a.token === store.get('token'));
  if (owner?.serverUrl && owner.serverUrl !== store.get('serverUrl')) await parkStored(); // 예전 판이 주소만 옮겨 적은 것: 다른 서버로 보내지 않아요
  if (!store.get('token')) {
    // 키체인을 거절해 풀지 못한 것은 로그아웃이 아니에요: 열쇠를 지우지 않고, 다시 열거나 목록에서 고르면 이어 가요
    if (await keepShut({ token: store.raw('token'), accounts: accounts.kept(), keyStore, accountKeys })) return { status: 'sealed' };
    keyStore.clear();
    search.wipeExcept(accountList()); // 로그인이 없으면 목록에 없는 계정의 찾기 색인은 두지 않습니다(저장된 다른 계정의 색인은 그대로).
    return { status: 'none' };
  }
  if (oldKeys) return { status: 'sealed' }; // 예전 열쇠 파일을 아직 옮기는 중: 지금 읽으면 읽지 못한 열쇠로 보고 지워요. 다 옮기면 이어 가요(openKeysAtStart)
  const token = store.get('token');
  conn.configure({ token });
  // 서버가 아는 지금 계정·공개 열쇠와 저장해 둔 열쇠가 맞을 때만 이어 갑니다(keyStore.mjs 의 restoreSaved).
  // 저장값은 서버 범위 기준(서버 고유 번호, 서버에 닿기 전이라 기억해 둔 번호로)과 비교합니다.
  const serverUrl = store.get('serverUrl');
  const keyBase = scopeBaseFor(store, serverUrl);
  const keyFile = await keysAtStart({ token, base: keyBase, accounts: accountList(), keyStore, accountKeys });
  const r = await restoreSaved({ keyStore: keyFile, serverUrl: keyBase, api: (method, path) => conn.api(method, path, undefined, { timeout: 8000 }) });
  if (store.get('token') !== token) { // 묻는 사이 로그아웃함(auth:forget): 늦은 답으로 다시 들어가지 않아요
    r.keys?.privateKey?.fill(0);
    r.keys?.signKey?.fill(0);
    return { status: 'left' };
  }
  if (r.status === 'ok' && (resuming || orchestrator.me)) { // 겹쳐 물은 앞의 이어 가기가 이미 여는 중이거나 열었음
    r.keys.privateKey.fill(0);
    r.keys.signKey.fill(0);
    await resuming;
    return orchestrator.me ? { status: 'ok', user: orchestrator.me } : { status: 'left' };
  }
  if (r.status === 'ok') {
    setOutdated(false);
    resuming = (async () => {
      if (keyFile !== keyStore) { // 계정을 바꾸는 틈에 꺼졌음: 지금 열쇠 파일도 이 계정 것으로 맞춰요(앞 계정의 것은 그 계정의 파일로)
        await keepKeys({ token: '', accounts: accounts.kept(), keyStore, accountKeys, except: accountIdOf(r.keys.serverUrl, r.keys.userId) });
        await keyStore.save(r.keys);
      }
      await startSession(token, r.user, r.keys, { remember: false });
    })();
    try { await resuming; } finally { resuming = null; }
    return { status: 'ok', user: r.user, ...(wipedSeats.delete(activeAccountId()) ? { wiped: store.get('serverUrl') } : {}) };
  }
  // 서버에 닿지 못했거나 잠시 답하지 못한 것: 로그인과 저장값을 그대로 두고 다시 시도합니다.
  if (r.status === 'offline') return { status: 'offline', ...(r.unread ? { unread: true } : {}) };
  setOutdated(false); // 서버가 이 앱의 요청에 답했음
  const login = { serverUrl, token };
  endStoredLogin(r.reason);
  if (r.status === 'locked') void logoutParked(login); // 이 Mac 을 먼저 정리해요. 서버부터 끝내고 꺼지면 다음에 켤 때 로그아웃한 것으로 보고 글을 지워요
  search.wipeExcept(accountList()); // 이 로그인이 끝난 계정의 색인만 지웁니다
  return { status: r.status, reason: r.reason };
}, { sender: true });
// 비밀번호는 방 서버로 보내지 않습니다. 비밀번호로 계산한 로그인용 값만 보내고, 받은 잠긴 개인 열쇠를 이 Mac 에서 풉니다(account.mjs).
const authApi = (method, path, body) => conn.api(method, path, withInstall(path, body));
// 새로 정하는 비밀번호의 최소 길이: 서버가 /api/health 의 passwordMin 으로 알려 준 값(서버는 비밀번호를 모르므로 앱이 확인).
// 읽지 못하면 마지막으로 읽은 서버 정보의 값, 그것도 없으면 기본값(passwordRule.mjs).
async function passwordMin() {
  try { return passwordMinOf(await conn.api('GET', '/api/health', undefined, { timeout: 5000 })); } catch { return passwordMinOf(conn.health); }
}
handle('auth:login', async ({ email, password, keep } = {}) => {
  conn.configure({ token: '' });
  const { token, user, ...keys } = await account.login(authApi, { email: cleanText(email, 320, 'email'), password: cleanText(password, 1000, 'password') });
  store.set('lastEmail', user.email);
  await startSession(token, user, keys, { keep: keep !== false }); // 로그인 유지를 끄면 앱을 끄거나 켤 때 이 계정의 로그인(토큰·열쇠 파일·계정 목록)을 지웁니다
  return user;
});
// 관리자가 재설정한 뒤: 임시 비밀번호를 확인하고 새 비밀번호를 정하면 바로 로그인됩니다.
// 예전 비밀번호로 잠근 개인 열쇠는 풀 수 없어 새 열쇠 쌍을 만듭니다. 이메일 인증번호(code)까지 맞아야 하고, 맞으면 전에 있던 공간·방의 열쇠를 다른 구성원의 앱이
// 묻지 않고 다시 건넵니다(core/account.mjs finishReset).
handle('auth:resetFinish', async ({ email, tempPassword, newPassword, code, keep } = {}) => {
  conn.configure({ token: '' });
  const { token, user, ...keys } = await account.finishReset(authApi, { email: cleanText(email, 320, 'email'), tempPassword: cleanText(tempPassword, 1000, 'password'), newPassword: cleanText(newPassword, 1000, 'password'), code: code ? cleanText(code, 8, 'verificationCode') : '' }, { passwordMin: await passwordMin() });
  store.set('lastEmail', user.email);
  await startSession(token, user, keys, { keep: keep !== false });
  return user;
});

function recoveryConnection(expectedServer) {
  const serverUrl = store.get('serverUrl');
  const epoch = orchestrator.epoch;
  const check = () => {
    if (expectedServer !== serverUrl || serverUrl !== store.get('serverUrl') || epoch !== orchestrator.epoch ||
        orchestrator.me || store.get('token')) {
      throw Object.assign(localError(t('main.app.signStateServerHas')), { code: 'session_changed' });
    }
  };
  check();
  const recovery = new Connection();
  recovery.configure({ serverUrl });
  return { check, api(method, path, body) { check(); return recovery.api(method, path, withInstall(path, body)); } };
}
handle('auth:recoveryStart', async ({ serverUrl, email } = {}) => {
  const { api } = recoveryConnection(serverUrl);
  return api('POST', '/api/password/recovery/start', { email: cleanText(email, 320, 'email').trim() });
});
handle('auth:recoveryCheck', async ({ serverUrl, email, code } = {}) => {
  const { api } = recoveryConnection(serverUrl);
  return api('POST', '/api/password/recovery/check', { email: cleanText(email, 320, 'email').trim(), code: cleanText(code, 8, 'verificationCode') });
});
function recoveryInput({ email, code, newPassword }) {
  return { email: cleanText(email, 320, 'email').trim(),
    code: cleanText(code, 8, 'verificationCode'), newPassword: cleanText(newPassword, 1000, 'password') };
}

async function completeRecovery({ token, user, ...keys }, check, keep = true) {
  try { check(); } catch (error) {
    keys.privateKey.fill(0);
    keys.signKey.fill(0);
    throw error;
  }
  store.set('lastEmail', user.email);
  await startSession(token, user, keys, { keep: keep !== false });
  return user;
}

handle('auth:recoveryFinish', async ({ serverUrl, keep, ...request } = {}) => {
  const { api, check } = recoveryConnection(serverUrl);
  const health = await api('GET', '/api/health');
  return completeRecovery(await account.finishPasswordRecovery(api, recoveryInput(request), { passwordMin: passwordMinOf(health) }), check, keep);
});

// 닫힌 채널의 [본인 확인하기]: 로그인한 채 이메일 인증번호로 비밀번호를 새로 정해요(identityRenewal.mjs). 이메일은 화면에서 받지 않아요.
const identityRenewal = createIdentityRenewal({
  me: () => orchestrator.me,
  mark: () => orchestrator.epoch,
  changed: () => Object.assign(localError(t('main.app.signStateServerHas')), { code: 'session_changed' }),
  connect: () => {
    const side = new Connection();
    side.configure({ serverUrl: store.get('serverUrl') });
    return (method, path, body) => side.api(method, path, withInstall(path, body));
  },
  // 이 Mac 이 예전 열쇠를 가지고 있으니 내 메모·봇 기억·지난 글의 열쇠를 새 열쇠로 옮기며 바꿔요(deviceApproval.mjs renew)
  reset: async (api, input) => deviceApproval.renew(api, input, { passwordMin: passwordMinOf(await api('GET', '/api/health')) }),
  close: () => endSession({ park: true }), // 계정 목록의 줄은 그대로 두고 새 로그인으로 바꿔 적어요
  open: ({ token, user, ...keys }) => startSession(token, user, keys, { keep: sessionKeep }),
  expire: (reason) => expireSession(reason),
  onError: (e) => appLog.error('account', '비밀번호를 새로 정한 뒤 다시 열지 못했어요', e), // hangul-ok: log
});
handle('identity:start', () => identityRenewal.start());
// working: 내 에이전트가 일하는 중(마치면 멈춘다고 알려요)
handle('identity:check', async (code) => { await identityRenewal.check(cleanText(code, 8, 'verificationCode')); const work = await leavingWork(); return { working: work.n > 0, unsure: work.unsure }; });
handle('identity:finish', async ({ sender }, { code, newPassword, roomId } = {}) => {
  const popout = !!windowRoom(sender);
  const user = await identityRenewal.finish(cleanText(code, 8, 'verificationCode'), cleanText(newPassword, 1000, 'password'));
  if (popout) showPrimaryWindow(); // 따로 뗀 창은 로그인이 바뀌면 닫혀요
  send('auth:renewed', { user });
  if (Number.isSafeInteger(roomId) && roomId > 0) primaryNavigation.send('ui:openRoom', { roomId });
  return true;
}, { sender: true });

const deviceRecoveries = new Map();
function dropDeviceRecovery(contents, entry = deviceRecoveries.get(contents)) {
  if (!entry || deviceRecoveries.get(contents) !== entry) return;
  deviceRecoveries.delete(contents);
  clearTimeout(entry.timer);
  contents.removeListener('destroyed', entry.destroy);
  entry.ticket?.cancel();
}

handle('auth:deviceRecoveryStart', async ({ sender }, { serverUrl, ...request } = {}) => {
  dropDeviceRecovery(sender);
  const { api, check } = recoveryConnection(serverUrl);
  const entry = { check, destroy: () => dropDeviceRecovery(sender, entry) };
  deviceRecoveries.set(sender, entry);
  sender.once('destroyed', entry.destroy);
  try {
    const health = await api('GET', '/api/health');
    const ticket = await account.createDeviceRecovery(api, { ...recoveryInput(request), device: macName() },
      { passwordMin: passwordMinOf(health),
        // 이 Mac 이 전에 이 계정으로 적어 둔 기억(로그인할 때 여는 것과 같은 자리). 옮겨 받은 것이 정말 내 기기의 것인지 견줘요.
        remembered: (userId) => trustStore.scope(scopeBaseFor(store, serverUrl, validServerId(health?.serverId) ? health.serverId : null), userId).load() });
    if (deviceRecoveries.get(sender) !== entry) {
      ticket.cancel();
      throw localError(t('main.app.newDeviceSignRequest'));
    }
    entry.ticket = ticket;
    entry.timer = setTimeout(entry.destroy, Math.max(0, Date.parse(ticket.expiresAt) - Date.now()));
    entry.timer.unref?.();
    return { state: 'waiting', expiresAt: ticket.expiresAt };
  } catch (error) {
    dropDeviceRecovery(sender, entry);
    throw error;
  }
}, { sender: true });
handle('auth:deviceRecoveryStatus', async ({ sender }) => {
  const entry = deviceRecoveries.get(sender);
  if (!entry?.ticket) return { state: 'expired' };
  entry.check();
  return entry.ticket.status();
}, { sender: true });
handle('auth:deviceRecoveryFinish', async ({ sender }, { keep } = {}) => {
  const entry = deviceRecoveries.get(sender);
  if (!entry?.ticket) throw localError(t('main.app.newDeviceSignRequest2'));
  const out = await entry.ticket.finish();
  const check = () => {
    if (deviceRecoveries.get(sender) !== entry) throw localError(t('main.app.screenClosedSignNew'));
    entry.check();
    dropDeviceRecovery(sender, entry);
  };
  return completeRecovery(out, check, keep);
}, { sender: true });
handle('auth:deviceRecoveryCancel', ({ sender }) => dropDeviceRecovery(sender), { sender: true });
// 로그인 전에도 읽을 수 있는 서버 정보(가입할 때 관리자 승인이 필요한지 등). 가입 화면의 안내 문구를 맞추는 데 씁니다.
handle('server:info', () => conn.api('GET', '/api/health', undefined, { timeout: 5000 }));
// 설정 › 사용자 관리의 "서버 상태": 경고 메시지·마지막 백업은 앱 관리자 전용(/api/admin/health)입니다.
// 이 API 가 없는 옛 서버(404)는 공개 /api/health 가 아직 같은 내용을 주므로 그것을 그대로 쓰고, 관리자가 아니면(403) 아무것도 주지 않습니다.
handle('server:adminHealth', async () => {
  try {
    return await conn.api('GET', '/api/admin/health', undefined, { timeout: 5000 });
  } catch (e) {
    if (e?.status === 403) return { unavailable: 'not_admin' };
    if (e?.status === 404) return conn.api('GET', '/api/health', undefined, { timeout: 5000 });
    throw e;
  }
});
// 서버에 닿지 못한 화면의 [로그아웃]: 보통 로그아웃과 같이 한 번 묻고 이 Mac 에서 바로 끝내요. 서버의 로그인은 적어 두었다가 이어지면 끝내요.
// 묻는 사이 같은 로그인이 이어졌으면 그대로 끝내고, 다른 로그인으로 바뀌었으면 건드리지 않아요.
handle('auth:forget', () => askOnce('logout', async () => {
  const token = store.get('token'), same = () => !orchestrator.me || store.get('token') === token;
  const work = await leavingWork();
  return runLogout({ working: work.n > 0, unsure: work.unsure, held: work.held, confirm: confirmBox, end: forgetStored, same });
}));
async function forgetStored() {
  await resuming?.catch(() => {});
  if (orchestrator.me) return void await endSession(); // 묻는 사이 이어짐
  closeTerminals();
  if (store.unread()) store.leave(await keyStore.owner()); // 무엇을 끝낼지 아직 몰라요: 다시 읽히면 finishLeft 가 이어서 해요
  const token = store.raw('token'), kept = accounts.kept();
  let mine = null;
  for (const a of kept) if (!mine && (await loginOf(a, { token, accounts: kept, keyStore })).token) mine = a;
  await resuming?.catch(() => {}); // 열쇠 파일을 읽는 사이 이어 가기의 답이 왔음. 여기부터는 기다리지 않고 한 번에 끝내요
  if (orchestrator.me) return void await endSession();
  const ending = [{ serverUrl: mine?.serverUrl || store.get('serverUrl'), token }, ...(mine && mine.token !== token ? [mine] : [])].filter((a) => a.token);
  for (const a of ending) leftLogins.note(a); // 지우기 전에 적어 둬요(사이에 꺼져도 서버의 로그인을 끝내게)
  store.set('token', '');
  keyStore.clear();
  conn.configure({ token: '' });
  if (mine) forgetAccount(mine);
  search.wipeExcept(accountList());
  for (const a of ending) void leftLogins.end(a);
}
/** 설정을 읽지 못한 채 로그아웃한 계정(store.leave)의 열쇠 파일과 남긴 것을 지워요. 그사이 다시 로그인한 계정은 그대로 둬요 */
function wipeLeft() {
  const rows = store.get('signedOut');
  if (!Array.isArray(rows)) return;
  for (const a of rows) if (!accounts.kept().some((x) => x.id === a.id)) forgetAccount(a);
  store.set('signedOut', undefined);
}
/** 그 설정이 이제 읽힘: 토큰과 목록의 줄은 store 가 비웠고, 나머지를 지우고 서버의 로그인을 끝내요 */
async function finishLeft() {
  wipeLeft();
  await store.openSecrets(); // 켤 때 풀지 못한 토큰들. 서버의 로그인은 풀린 값으로만 끝낼 수 있어요
  await leftLogins.flush();
}
handle('conn:state', () => conn.state);
// 대화 보관소를 디스크에 두고 있는지(화면 위 알림 줄)
handle('store:state', () => chats.state);
// 화면에서 난 오류(그리기 오류, 처리하지 못한 예외·거부)를 같은 기록 파일에 남깁니다. 1분에 30줄까지만 받습니다(같은 오류가 되풀이될 때 기록이 넘치지 않게).
let rendererErrors = [];
handle('app:logError', (payload) => {
  const now = Date.now();
  rendererErrors = rendererErrors.filter((t) => now - t < 60e3);
  if (rendererErrors.length >= 30) return false;
  rendererErrors.push(now);
  const p = payload && typeof payload === 'object' ? payload : {};
  const where = String(p.where || 'screen').replace(/[^\w-]/g, '').slice(0, 30) || 'screen';
  appLog.error(`screen:${where}`, String(p.message || '').slice(0, 500), p.stack ? { name: String(p.name || 'Error').slice(0, 60), message: '', stack: String(p.stack).slice(0, 2000) } : undefined);
  return true;
});
handle('conn:reconnect', () => conn.reconnectManually());
// 화면이 알려요(lib/appNotice.js useAutoReconnect): 끊긴 채로 사람이 앱을 만짐 → 다음 차례를 기다리지 않고 붙음, 인터넷이 돌아옴(online) → 바로 다시 붙음
handle('conn:now', () => { conn.reconnectNow(); return true; });
handle('conn:networkBack', () => { conn.networkBack(); return true; });
// 가입: 이 Mac 에서 열쇠 쌍을 만들고, 개인 열쇠를 비밀번호에서 나온 값으로 잠가 올립니다.
// code: 가입 메일 인증번호(서버가 /api/health 의 signupCode 로 필요하다고 알릴 때만 실음).
handle('auth:signup', async ({ email, name, password, title, code } = {}) => account.signup(authApi, { email: cleanText(email, 320, 'email'), name: cleanText(name, 200, 'name'), password: cleanText(password, 1000, 'password'), title: cleanText(title, 200, 'jobTitle'), ...(code ? { code: signupCode(code) } : {}) }, { passwordMin: await passwordMin() }));
// 가입 메일 인증번호 받기: 그 메일로 6자리 번호를 보내 달라고 서버에 부탁합니다(이미 쓰는 메일이어도 서버는 같은 답).
handle('auth:signupCode', async (email) => conn.api('POST', '/api/signup/code', { email: cleanText(email, 320, 'email') }));
function signupCode(raw) {
  const code = String(raw ?? '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(code)) throw Object.assign(localError(t('main.app.enter6DigitVerification')), { code: 'bad_code' });
  return code;
}
// park: 계정 전환으로 세워 둠(서버에서 로그아웃하지 않고, 계정 목록과 그 계정의 열쇠 파일은 남김. 화면은 부른 쪽이 정리).
async function endSession({ park = false } = {}) {
  abortAsks();
  const leaving = store.get('token'); // 아래에서 지우기 전에(서버의 로그인을 끝낼 때 씀)
  if (!park) closeNotifications(activeAccountId());
  if (!park) dropAccount(activeAccountId());
  sessionBase = null;
  bookmarks.invalidate();
  primaryNavigation.clear();
  agentPush.clear();
  closeRoomWindows();
  if (park) { queueKeep.close(); fileKeep.close(); } else clearUnsent();
  orchestrator.setUser(null); applyThemeMode(); applyLocaleNow(); // 계정이 바뀌면 그 계정의 밝기·언어로(로그아웃하면 시스템·기기 언어)
  stopPersonalCodex(); // 도는 AI 작업부터 멈춥니다.
  denyAllApprovals();
  usageUpload.stop();
  remoteAi.reset();
  forgetMacLabel();
  forgetKeys(); // 열쇠를 메모리와 이 Mac의 저장값에서 지웁니다.
  forgetLocal(); // 열쇠 확인 창과, 풀어 둔 파일이 남은 임시 폴더를 정리합니다.
  setScope(null, null);
  void setAiStoreScope(null, null);
  aiImages.clear();
  sentPics.clear();
  aiFiles.setScope(null, null);
  soloFiles.setScope(null, null);
  soloSlots.clear();
  mentions.clear();
  svcIpc.dropTyped();
  soloStore.setScope(null, null);
  closeScheduled();
  planRoutines(); // 로그아웃·만료: 예약 작업 타이머를 멈춤(정보는 계정별로 남아 같은 계정으로 다시 로그인하면 이어 감)
  pickedFoldersByScope.clear();
  if (!park) await leftLogins.end({ serverUrl: conn.serverUrl, token: leaving }, 5000); // 끊겨 있으면 적어 두었다가 이어질 때 끝내요
  conn.disconnect();
  store.set('token', '');
  conn.configure({ token: '' });
  if (!park) send('auth:expired', { reason: 'logout' });
}
// 지금 계정을 세워 둡니다: 열쇠를 그 계정의 파일에 잠가 두고(안전하게 둘 수 없으면 전환하지 않음) 로그아웃 없이 세션을 닫습니다.
async function parkSession() {
  abortAsks();
  const me = orchestrator.me;
  const token = store.get('token');
  if (!me || !token || !sessionBase || !vault.unlocked || !vault.me) return;
  const id = accountIdOf(sessionBase, me.id);
  const saved = await accountKeys(id).save({ serverUrl: sessionBase, userId: me.id, publicKey: vault.me.publicKey, privateKey: vault.me.privateKey, signPublicKey: vault.me.signPublicKey, signKey: vault.me.signKey });
  if (!saved) throw localError(t('main.app.cantSwitchAccountsBecause'));
  putAccount({ id, base: sessionBase, serverUrl: store.get('serverUrl'), userId: me.id, email: me.email || '', name: cardName(me), title: cardTitle(me), tone: me.tone ?? null, token, keep: sessionKeep });
  await endSession({ park: true });
}
// 세워 둔 계정의 로그인을 서버에서 끝냅니다(지금 연결과 다른 토큰이라 직접 보냄). 닿지 못해도 이 Mac 에서는 지웁니다.
async function logoutParked(a, ms = 5000) {
  await leftLogins.end(a, ms);
}
const sameServer = (url) => { try { const u = new URL(url); return u.protocol === 'https:' || u.protocol === 'http:'; } catch { return false; } };
// 이 Mac 에서 로그인한 계정 목록(토큰은 화면에 주지 않음). current: 지금 계정, ended: 로그인이 만료돼 비밀번호를 다시 받아야 하는 계정
handle('account:list', () => {
  const current = activeAccountId();
  const view = (a) => ({ id: a.id, userId: a.userId, email: a.email, name: a.name, title: a.title, tone: a.tone ?? null, serverUrl: a.serverUrl || '', current: a.id === current });
  return [...accountList().map(view), ...held.list().filter((a) => a.listed).map((a) => ({ ...view(a), ended: true }))];
});
// 쓰던 글을 남길 주인들: 목록의 계정과, 만료됐지만 줄은 만들지 않은 계정(이 Mac 에 하나뿐이던 계정)까지
// 한 자리(주소와 번호)에는 하나만: 예전 판이 둘을 남겼으면 나중에 로그인한 쪽이에요(둘을 주면 화면이 번갈아 남의 글로 보고 지워요)
handle('account:owners', () => (store.unread() ? null : [...new Map([...held.list(), ...accountList()].map((a) => [`${a.serverUrl || ''}\n${a.userId}`, { serverUrl: a.serverUrl || '', userId: a.userId, email: a.email || '' }])).values()])); // 설정을 읽지 못했으면 null: 화면은 아무 글도 지우지 않아요
// 화면이 주인 없는 쓰던 글을 지웠음. owners: 지울 때 본 주인들(account:owners 의 답)
handle('account:swept', (owners) => { if (Array.isArray(owners)) void cleared.swept(owners); });
// 저장된 계정마다 서버에 가볍게 물어 로그인이 끝난 계정을 알려 줍니다(목록의 "다시 로그인" 표시). 병렬·짧은 대기, 닿지 못하면 표시하지 않습니다.
handle('account:expired', async () => {
  const current = activeAccountId();
  const out = {};
  await Promise.all(accountList().filter((a) => a.id !== current && a.token && sameServer(a.serverUrl)).map(async (a) => {
    try {
      const c = new Connection();
      c.configure({ token: a.token, serverUrl: a.serverUrl });
      await c.api('GET', '/api/me', undefined, { timeout: 3000 });
    } catch (e) { if (e?.status === 401) out[a.id] = true; }
  }));
  return out;
});
// 계정 전환: id 가 있으면 그 계정으로, null 이면 다른 계정 추가(지금 계정을 세워 두고 로그인 화면으로).
//   ok      전환함({ user }) · none  로그인 화면(계정 추가. 만료된 줄을 골랐으면 { email, serverUrl, kept: 풀지 못한 지난 로그인이 자리에 그대로 있음 }) · offline  그 서버에 닿지 못함
//   expired/locked  그 계정의 로그인이 끝나 목록에서 뺌({ name: 알림에 넣음, email: 로그인 화면에 채워 넣음 })
//   sealed  이 Mac 의 키체인을 쓸 수 없거나 답이 없어 그 로그인을 풀지 못함(끝난 것이 아님. 앱을 다시 열면 키체인을 다시 물어요)
//   resume  (함께) 로그인 화면에서 골랐는데 그 계정은 열지 못하고 지난 로그인만 풀림: 화면이 auth:restore 를 한 번 더 불러요
//   stayed  바꾸지 못해 지금 계정에 그대로 있음. 새 계정이 이어지는지 먼저 확인한 뒤에만 지금 계정을 세워 둬요(QA PA7-05·07).
//   failed  확인은 됐지만 여는 중에 실패함({ message }). 두 계정 모두 목록에 남아 있어요.
// opts.relogin { email, serverUrl }: 로그인이 끝난 계정으로 다시 로그인하러 감(id 는 null). 지금 계정을 세워 두고 그 이메일을 채운 로그인 화면으로.
// 계정을 바꾸기 전에 물을 것(일하는 중인 작업 공간)이 있으면 묻기 → true(바꿔도 됨)·false(취소).
// 화면은 이 답을 받은 뒤에야 "바꾸는 중"으로 표시해요(묻는 동안 서비스 봇 화면·메모의 고치던 글이 사라지지 않게). asked: 이미 물었음.
// 다른 계정 추가(id 가 없음)는 '추가'라는 말로 묻고, 멈출 작업 수를 함께 보여요(MX-009: 추가를 눌렀는데 '바꿀까요?'라고 물었음).
const switchAsk = (id, { n, unsure, lost }) => {
  const work = { n, more: [unsure ? t(n ? 'ai.chat.stopsMore' : 'ai.chat.stopsMaybe') : '', stopsLine({ held: lost })].filter(Boolean).join(' ') };
  return id ? { message: t('desktop.dialog.confirm.switchAsk', work), approve: t('desktop.dialog.confirm.switchGo') } : { message: t('desktop.dialog.confirm.addAsk', work), approve: t('desktop.dialog.confirm.addGo') };
};
handle('account:switchAsk', async (id) => {
  const target = typeof id === 'string' ? accountList().find((a) => a.id === id) : null;
  if (target && target.id === activeAccountId()) return true;
  const work = await leavingWork();
  return (!work.n && !work.unsure && !work.lost) || !!(await confirmBox(switchAsk(id, work))).ok;
});
handle('account:switch', async (id, opts) => {
  const asked = opts?.asked === true;
  if (id !== null && typeof id !== 'string') throw localError(t('main.app.accountValueIsntValid'));
  let target = id ? accountList().find((a) => a.id === id) : null;
  const ended = id && !target ? held.find(id) : null; // '다시 로그인' 줄: 물을 로그인이 없으니 바로 비밀번호를 받아요
  if (id && !target && !ended) throw localError(t('main.app.couldntFindSavedAccount'));
  if (target && target.id === activeAccountId()) return { status: 'ok', user: orchestrator.me, serverUrl: conn.serverUrl };
  if (!asked) {
    const work = await leavingWork();
    if ((work.n || work.unsure || work.lost) && !(await confirmBox(switchAsk(id, work))).ok) return { status: 'cancelled' };
  }
  if (!target) {
    const again = ended || (opts?.relogin && typeof opts.relogin === 'object' ? opts.relogin : null);
    const email = again ? cleanText(again.email, 320, 'email') : '';
    await parkSession();
    if (!again) { store.set('lastEmail', ''); return { status: 'none' }; }
    // 주소는 화면이 준 값을 그대로 쓰지 않고, 방금 바꾸려던 계정의 서버일 때만 옮겨요.
    if (ended || (goneServer && again.serverUrl === goneServer)) await moveServer(again.serverUrl);
    store.set('lastEmail', email);
    return { status: 'none', email, serverUrl: conn.serverUrl, ...(store.raw('token') ? { kept: true } : {}) };
  }
  const r = await runAccountSwitch({
    unlock: async () => {
      if (!accounts.sealed(target.id)) return true;
      await openLogins();
      if (accounts.sealed(target.id)) return false;
      target = accountList().find((a) => a.id === target.id);
      void leftLogins.flush();
      return !!target;
    },
    // 지금 연결을 건드리지 않게 다른 연결로 물어요. 여기서는 열쇠 파일을 지우지 않아요: 지우는 것은 끝난 것을 안 뒤의 drop 하나예요.
    check: async () => {
      const side = new Connection();
      side.configure({ serverUrl: target.serverUrl, token: target.token });
      const file = orchestrator.me ? accountKeys(target.id) : await keysOf(target, { keyStore, accountKeys });
      const api = (method, path) => side.api(method, path, undefined, { timeout: 8000 });
      const r = await restoreSaved({ keyStore: { load: (o) => file.load(o), clear() {} }, serverUrl: target.base, api });
      return r.noKeys ? keylessLogin(r, api) : r;
    },
    mark: () => orchestrator.epoch,
    changed: () => localError(t('main.app.accountChangedSignRequest')),
    signedIn: () => orchestrator.me,
    park: parkSession,
    open: async ({ user, keys }) => {
      await moveServer(target.serverUrl);
      conn.configure({ token: target.token });
      store.setNow('token', target.token);
      store.set('lastEmail', user.email);
      await startSession(target.token, user, keys, { keep: target.keep !== false });
    },
    close: () => endSession({ park: true }),
    drop: async (r) => {
      await forgetLoginOf(target);
      endAccount(target.id, r.reason);
      if (r.status === 'locked') void logoutParked(target); // 열쇠가 서버와 달라 쓸 수 없는 로그인: 켤 때처럼 서버에서도 끝내요
    },
    onError: (e) => appLog.error('account', '계정을 바꾸는 중에 새 계정을 열지 못했어요', e), // hangul-ok: log
  });
  if (r.status === 'ok') return { ...r, serverUrl: conn.serverUrl };
  // 고른 계정이 지난 로그인의 주인인데 이 Mac 에 열쇠가 없음: 이어 갈 수 없어 비밀번호를 받아요. 로그인은 목록에 그대로 두고 자리만 비워요(비밀번호 재설정이 막히지 않게)
  if (r.noKeys && !orchestrator.me && target.token === store.get('token')) store.set('token', '');
  if (!orchestrator.me && store.get('token')) r.resume = true; // 고른 계정은 열지 못했지만 지난 로그인이 남아 있음(늦게 풀렸거나 업데이트 화면에서 옴): 화면이 그 로그인으로 이어 가요
  // 주소를 옮긴 뒤 열지 못했을 수도 있어(failed) 지금 주소를 늘 함께 알려요: 화면의 주소가 어긋나면 다시 로그인해도 보내기가 모두 거절돼요(mustBeSender)
  if (r.status !== 'expired' && r.status !== 'locked') return { ...r, serverUrl: conn.serverUrl };
  goneServer = target.serverUrl;
  const email = NO_RETURN.has(r.reason) ? '' : target.email; // 다시 들어갈 수 없는 계정의 이메일은 채우지 않아요
  if (!r.stayed && !r.resume) { await moveServer(target.serverUrl); store.set('lastEmail', email); } // 이어 갈 로그인이 있으면 그 서버에 그대로
  return { ...r, name: target.name || target.email, email, serverUrl: target.serverUrl };
});
let goneServer = ''; // 바꾸려다 로그인이 끝난 것을 안 계정의 서버(다시 로그인하러 갈 때만 씀)
// 세워 둔 계정을 이 Mac 에서 빼기(서버의 그 로그인도 끝냄). 지금 계정은 로그아웃으로 뺍니다.
// 되돌릴 수 없어 한 번 물어요(폰과 같음). 보내지 않은 글(drafts: 화면이 봄)이나 파일·지시가 남아 있을 때만 그것도 지워진다고 말해요. 취소하면 false.
handle('account:remove', async (id, { drafts = false } = {}) => {
  const row = accounts.kept().find((a) => a.id === id) || held.find(id);
  if (!row) return false;
  const message = t(drafts === true || hasUnsent(row.base, row.userId) ? 'auth.saved.removeAskUnsent' : 'auth.saved.removeAsk', { name: row.name || row.email });
  if (!(await confirmBox({ message, approve: t('auth.saved.remove'), danger: true })).ok) return false;
  await lateSignIn.idle(); // 로그인하는 중이면 끝난 뒤에 빼요(그 사이에는 토큰과 열쇠 파일의 주인이 달라 남의 로그인을 지울 수 있음)
  const target = accounts.kept().find((a) => a.id === id);
  if (!target) { // 만료된 계정의 줄: 끝낼 로그인은 없고, 남겨 둔 글과 파일을 지워요
    const old = held.find(id);
    if (old) forgetAccount(old);
    return !!old;
  }
  if (target.id === activeAccountId()) throw localError(t('main.app.signOutAccountUse'));
  const ending = [target];
  leftLogins.note(target); // 지우기 전에 적어 둬요(사이에 꺼져도 서버의 로그인을 끝내게)
  const login = await forgetLoginOf(target); // dropAccount 보다 먼저(계정 번호로 주인을 봐요)
  if (login && login !== target.token) { ending.push({ ...target, token: login }); leftLogins.note(ending[1]); }
  forgetAccount(target);
  for (const a of ending) await logoutParked(a);
  return true;
});
handle('auth:logout', () => askOnce('logout', async () => {
  // 로그아웃은 늘 한 번 묻습니다. 내 AI 가 일하는 중이면 그 사실도 알려요(로그아웃하면 도는 작업이 멈추고 기다리던 승인은 거절됩니다). 취소하면 false.
  const epoch = orchestrator.epoch, work = await leavingWork();
  return runLogout({ working: work.n > 0, unsure: work.unsure, held: work.held, confirm: confirmBox, end: () => endSession(), same: () => orchestrator.epoch === epoch });
}));
// 계정 삭제(설정 › 계정): 비밀번호 확인 → 서명 → 요청 기록 → 서버 요청(accountDeletion.mjs). 서버가 받았거나 지웠으면 이 Mac 의 그 계정 자료와 로그인을 정리합니다.
// 삭제된 계정은 지금 로그인한 계정이 아니라 기록의 base·userId 로 가려내 그 계정 범위만 지웁니다(accountScope.mjs). 다른 계정의 자료는 건드리지 않습니다.
let deletingKey = null; // 삭제를 서버에 보내는 중인 계정(accountKey)
let deferredDeleted = null; // 보내는 중에 미뤄 둔 "계정 삭제됨" 알림이 온 계정
/** 그 계정의 설정 칸(옆에 남긴 설정 파일까지)·한도 기다림·계정 목록의 줄과 열쇠를 지워요. → 지우지 못한 설정 파일들 */
function dropSeat(base, userId) {
  dropAccountStore(store, base, userId);
  orchestrator.limitWait?.forget(scopeKeyOf(base, userId));
  dropAccount(accountIdOf(base, userId));
  send('accounts:changed'); // 그 계정의 쓰던 글도 화면이 바로 지우게
  return store.dropAside();
}
/** 지울 것을 먼저 적어 둬요(도중에 꺼지면 finishWipes 가 이어서 지움) → 이 계정의 되돌리기 보관 파일들. live: 지금 로그인한 계정이라 내 기록의 답 줄로도 가려요 */
function noteWipe(base, userId, { live = false, ...more } = {}) {
  const ud = app.getPath('userData');
  const { files, unsure } = undoOf(ud, base, userId, { alone: onlyAccount(ud, store, base, userId), ...(live ? { said: (roomId, id) => JSON.stringify(readLog(roomId)).includes(id) } : {}) });
  if (unsure) appLog.info('account', `누구 것인지 알 수 없는 되돌리기 보관 ${unsure}개는 남겨요`); // hangul-ok: log
  return wipes.begin(base, userId, { ...more, undo: files.map((file) => basename(file)) }).undo.filter((name) => /^[\w-]+\.json$/.test(name)).map((name) => join(ud, 'undo', name));
}
/** 홈 대화의 기록(agent-chats)을 지워요. 지우지 못했거나 다른 계정의 것일 수도 있는 것은 이름을 적어 둬요: 홈 세션 정보는 이미 지웠으니, 다시 지울 때와 켤 때(sweepLeftChats) 거기서 찾아요. → 남은 이름들 */
function wipeChats(base, userId, keys, unsure) {
  for (const key of keys) { try { agentChats.remove(key); } catch (e) { appLog.warn('account', '대화의 기록을 지우지 못했어요', e); } } // hangul-ok: log
  const left = [...new Set([...keys, ...unsure])].filter((key) => agentChats.has(key));
  if (left.length) {
    try { keepChatKeys(app.getPath('userData'), base, userId, left); } catch (e) { appLog.warn('account', '지우지 못한 대화의 기록을 적어 두지 못했어요', e); } // hangul-ok: log
  }
  return left;
}
// 그 계정의 디스크 자료·설정 칸·Google 연결 토큰·계정 목록 항목을 지웁니다. 지우지 못한 것이 있으면 던져서 요청 기록을 남깁니다(다시 확인하거나 다음에 켜면 이어서 지움).
// google: 켤 때처럼 키체인을 아직 열지 않았으면 false(googleGone 에 적어 두면 읽기 전에 지움)
async function wipeAccountDisk(base, userId, { chatKeys = soloChatKeys(app.getPath('userData'), base, userId, chatKey), unsure = unsureChatKeys(app.getPath('userData'), base, userId, chatKey), google = true } = {}) {
  // ACP 대화 기록(agent-chats)은 세션 이름으로만 파일을 가려서, 홈 세션 정보 파일을 지우기 전에 읽어 둔 목록으로 지웁니다.
  // 홈 세션 정보가 500개를 넘으면 빠지는 세션의 기록은 그때 지워요(soloStore 의 onDrop). 그 전 판에서 빠진 것은 계정 표시가 없어 찾을 수 없습니다.
  const undo = noteWipe(base, userId, { account: true, chats: chatKeys, unsure });
  const left = wipeAccountFiles(app.getPath('userData'), base, userId, undo), failed = [...left];
  // 다른 계정의 것일 수도 있는 기록만 남았으면 끝난 것으로 봐요: 그 계정의 목록을 읽지 못하는 동안에는 다시 확인해도 같아서 삭제 요청이 끝나지 않아요
  if (wipeChats(base, userId, chatKeys, unsure).some((key) => chatKeys.includes(key))) failed.push('agent-chat');
  if (google) await googleStore.update(googleKeyOf(base, userId), () => null).catch((e) => { failed.push('google'); appLog.warn('account', '삭제된 계정의 Google 연결을 지우지 못했어요', e); }); // hangul-ok: log
  const rest = [...dropSeat(base, userId), ...leftWaits(app.getPath('userData'), base, userId)]; // 옆에 남긴 설정 파일과, 한도 기다림에서 이 계정의 줄을 빼지 못함
  left.push(...rest); failed.push(...rest);
  if (!store.flush()) failed.push('config'); // 메모리에서만 지워지고 파일에는 남음
  if (!failed.length) seats.clear(base, userId); // 남은 것이 있으면 주인 표시도 둬요
  wipes.end(base, userId, left);
  if (failed.length) throw Object.assign(localError(t('main.app.deviceStillHasData')), { code: 'deletion_cleanup' });
}
const wipedSeats = new Set(); // 내 자료를 지우다 꺼져 켤 때 이어서 지운 계정: 화면이 적어 둔 글도 지우게 로그인을 이을 때 알려요
/** 지우다 꺼졌거나 지우지 못한 것을 이어서 지워요. 켤 때, 아무도 로그인하기 전에 불러요 */
function finishWipes() {
  const ud = app.getPath('userData');
  for (const { base, userId, ...row } of wipes.rows()) {
    try {
      if (row.left) { wipes.retry({ base, userId, left: row.left }, (path) => path === basename(limitWaitsFile(ud)) && (dropWaits(ud, base, userId), true)); continue; }
      const where = [ud, base, userId, chatKey];
      const chatKeys = [...new Set([...(row.chats || []), ...soloChatKeys(...where)])], unsure = [...new Set([...(row.unsure || []), ...unsureChatKeys(...where)])];
      if (row.account) {
        store.set('googleGone', [...new Set([...(store.get('googleGone') || []), googleKeyOf(base, userId)])]);
        void wipeAccountDisk(base, userId, { chatKeys, unsure, google: false }).catch((e) => appLog.warn('account', '삭제된 계정의 자료를 마저 지우지 못했어요', e)); // hangul-ok: log
        continue;
      }
      const undo = noteWipe(base, userId), { logs, files } = myFiles(ud, base, userId);
      const left = removeAll([...undo, logs, ...files, ...(row.all ? [join(ud, 'agent-chats')] : []), ...TEMP_COPIES.map((dir) => join(ud, dir))]);
      wipeChats(base, userId, chatKeys, unsure);
      dropAccountStore(store, base, userId, { keep: true });
      try { dropWaits(ud, base, userId); } catch { left.push(limitWaitsFile(ud)); }
      wipes.end(base, userId, left);
      wipedSeats.add(accountIdOf(base, userId));
    } catch (e) { appLog.warn('account', '지우다 만 자료를 마저 지우지 못했어요', e); } // hangul-ok: log
  }
}
async function endDeletedAccount(rec, result) {
  const id = accountIdOf(rec.base, rec.userId);
  const reason = result.state === 'server_removed' ? 'deletion_removed' : 'deletion_processing';
  const live = activeAccountId() === id;
  const where = [app.getPath('userData'), rec.base, rec.userId, chatKey];
  let chatKeys = soloChatKeys(...where), unsure = unsureChatKeys(...where); // 아래 정리가 홈 세션 정보 파일을 지우기 전에 읽음
  if (live) {
    wipes.begin(rec.base, rec.userId, { account: true, chats: chatKeys, unsure }); // 멈추고 닫는 사이 꺼져도 다음에 켤 때 이어서 지우게
    const gone = await wipeLiveAccount({ deleted: true }); // 열려 있는 계정이면 도는 일과 메모리부터 멈추고 지움(다시 열지 않음)
    [chatKeys, unsure] = [[...chatKeys, ...gone.keys], [...unsure, ...gone.unsure]]; // 멈추는 사이 새로 적힌 것까지
    store.set('lastEmail', '');
    await endSession({ park: true }); // 서버에 계정이 없으니 로그아웃 요청 없이 닫음. 기록 파일을 마저 쓰는 것도 여기서 끝남
  }
  // 세션을 닫은 뒤에 디스크를 지웁니다(닫으면서 내 AI 기록을 다시 쓰는 일이 지운 폴더를 되살리지 않게).
  let failure = null;
  try { await wipeAccountDisk(rec.base, rec.userId, { chatKeys, unsure }); } catch (e) { failure = e; }
  closeNotifications(id);
  if (live) send('auth:expired', { reason });
  else if (!orchestrator.me && store.get('token') === rec.token) {
    keyStore.clear();
    search.wipeAll();
    store.set('token', '');
    store.set('lastEmail', '');
    conn.configure({ token: '' });
    send('auth:expired', { reason });
  }
  if (failure) throw failure;
}
const accountDeletion = createAccountDeletion({
  record: new DeletionRecord({ dir: join(app.getPath('userData'), 'account-deletion'), safeStorage }),
  session: () => {
    const me = orchestrator.me;
    const token = store.get('token');
    if (!me || !token || !sessionBase || !vault.unlocked) return null;
    return { user: me, token, serverUrl: store.get('serverUrl'), base: sessionBase, epoch: `${orchestrator.epoch}:${vault.generation}` };
  },
  connect: ({ token, serverUrl }) => { const c = new Connection(); c.configure({ token, serverUrl }); return c; },
  proof: (api, input) => account.accountDeletionProof(api, input),
  sign: (text) => vault.sign(text),
  endLocal: endDeletedAccount,
  sending: (rec) => { deletingKey = accountIdOf(rec.base, rec.userId); },
  // 결과 확인이 401 이면 그 요청을 보낸 로그인이 끝난 것: 지금 저장된 로그인이 그 로그인일 때만 로그인을 끝냅니다(다른 토큰으로 다시 로그인했으면 건드리지 않음).
  expired: async (rec, e) => {
    if (store.get('token') !== rec.token) return;
    if (orchestrator.me) await expireSession(reasonOf(e));
    else { endStoredLogin(reasonOf(e)); search.wipeAll(); }
  },
  settled: (rec) => {
    const key = accountIdOf(rec.base, rec.userId);
    deletingKey = null;
    // 보내는 중에 미뤄 둔 "계정 삭제됨" 알림이 왔는데 결과를 적용하지 못했다면(응답이 끊김) 지금 로그인 끝남으로 처리합니다.
    if (deferredDeleted === key) {
      deferredDeleted = null;
      if (activeAccountId() === key) void expireSession('account_deleted');
    }
  },
});
handle('account:delete', async (password) => ({ state: (await accountDeletion.delete(cleanText(password, 1000, 'password'))).state }));
handle('account:deletionCheck', async () => { const r = await accountDeletion.check(); return r ? { state: r.state } : accountDeletion.last(); });
// 지금 로그인한 계정의 삭제 요청만 봅니다(로그인 화면에서는 남은 요청이 있는지).
handle('account:deletionPending', async () => { await accountDeletion.load(); return accountDeletion.pending(); });
// 이 Mac 에서 내 자료 지우기: 이 계정의 내 AI 기록·붙인 파일·방별 폴더와 세션 번호·처리한 질문 목록·마지막 이메일을 지웁니다.
// 화면에 쓰던 글(입력칸 초안)은 화면 쪽이 함께 지우고, 들고 있던 방·스레드도 비운 뒤 다시 읽습니다. Claude·Codex 가 따로 보관하는 세션 기록은 지우지 않습니다.
// 설정 화면은 먼저 묻고(local:wipeAsk) 확인을 받은 뒤에 지우기를 불러요. 그래야 확인 창이 떠 있는 동안 단추가 처리 중(스피너)으로 보이지 않아요.
// 받은 확인은 바로 뒤 지우기 한 번에만, 잠깐 동안만 쓰여요. 확인 없이 부르면 여기서 다시 물어요.
const WIPE_ASK_MS = 60_000;
let wipeAskedAt = 0;
handle('local:wipeAsk', async () => {
  const answer = await confirmBox({ message: t('desktop.dialog.confirm.logoutPurge') });
  wipeAskedAt = answer.ok ? Date.now() : 0;
  return { ok: !!answer.ok };
});
handle('local:wipe', async () => {
  const asked = wipeAskedAt > 0 && Date.now() - wipeAskedAt < WIPE_ASK_MS;
  wipeAskedAt = 0;
  if (!asked) {
    const answer = await confirmBox({ message: t('desktop.dialog.confirm.logoutPurge') });
    if (!answer.ok) return { wiped: false };
  }
  return wipeLocalData();
});
// 열려 있는 계정의 도는 일·메모리·자료를 멈추고 지웁니다(다시 열거나 다시 받지 않음). 이 Mac 에서 내 자료 지우기와 계정 삭제가 같이 씁니다.
// deleted: 계정 삭제(서버에 계정이 없으니 올리지 못한 고침을 올려 보지 않고, 남은 파일은 뒤에서 모두 지움)
async function wipeLiveAccount({ deleted = false } = {}) {
  abortAsks();
  reviewDrafts.drop();
  closeTerminals();
  const epoch = orchestrator.epoch;
  const mine = orchestrator.me ? [app.getPath('userData'), store.scopeBase(), orchestrator.me.id] : null, seat = mine?.slice(1);
  if (mine) noteWipe(...seat, { live: true }); // 멈추기를 기다리는 사이 꺼져도 다음에 켤 때 이어서 지우게
  const sending = deleted ? null : sendMemory();
  await orchestrator.dropMyWork();
  if (epoch !== orchestrator.epoch) throw localError(t('main.app.accountChangedSoPrevious')); // 멈추기를 기다리는 사이 계정이 바뀜: 다른 계정의 자료를 지우지 않음
  orchestrator.shellNotes.clear();
  fileKeep.clear(); // 붙여 두고 보내지 않은 파일
  queueKeep.clear(); // 줄 서 있던 내 지시: 파일과 메모리를 함께(메모리에 남기면 다음에 줄이 바뀔 때 다시 적힘)
  await sending;
  if (epoch !== orchestrator.epoch) throw localError(t('main.app.accountChangedSoPrevious'));
  orchestrator.dropUndo();
  const chatsLeft = { all: !!mine && onlyMyChats(...mine), keys: mine ? soloChatKeys(...mine, chatKey) : [], unsure: mine ? unsureChatKeys(...mine, chatKey) : [] }; // ACP 대화 기록은 계정마다 따로 두지 않아, 목록을 지우기 전에 내 것을 읽어 둬요
  // 되돌리기 보관도: 내 기록과 홈 목록이 있어야 내 것인지 가려요. 잠긴 파일이 있어도 나머지 기록은 지우게 파일마다 지운 뒤 기록을 새로 시작해요(wipeLogs)
  const left = mine ? removeAll([...noteWipe(...seat, { live: true, all: chatsLeft.all, chats: chatsLeft.keys, unsure: chatsLeft.unsure }), myFiles(...mine).logs]) : [];
  const logsGone = await wipeLogs();
  if (epoch !== orchestrator.epoch) throw localError(t('main.app.accountChangedSoPrevious')); // 여기서부터는 끝까지 기다림 없이 지워요
  queueKeep.clear(); fileKeep.clear(); // 지우는 사이에 적힌 것(지운 열쇠로 잠겨 열 수도 없음)
  phoneAsks.clear();
  aiFiles.wipeScope();
  soloFiles.wipeScope();
  soloSlots.clear();
  mentions.clear();
  svcIpc.dropTyped();
  acpPool.closeAll();
  wipeMyStyleLocal(myStyle); // 내 방식의 반복 횟수(이 Mac 의 잠긴 파일과 메모리)와 열린 물음(안의 채널 맥락)도 지워요. 다음 셈이 지운 횟수를 다시 쓰지 않게
  myStyle.reset(); botMemory.reset(); // 늦게 온 답이 지운 사본을 다시 적지 않게
  void setAiStoreScope(null, null); // 도구 결과 보관소도 닫아요(닫은 동안은 메모리에만)
  aiImages.clear();
  sentPics.clear();
  workspaces.memJournal.clear(); // 작업 공간 일지(파일은 아래에서)
  orchestrator.solo.wipe(); // 도는 홈 작업을 멈추고 메모리를 비운 뒤 홈 세션의 이름·폴더 정보를 지움(Claude·Codex 의 세션 자체는 그 앱의 것이라 지우지 않음)
  planRoutines(); // 예약 작업도 홈 세션 정보와 함께 지워졌으니 타이머를 멈춤
  if (orchestrator.me) {
    orchestrator.limitWait?.forget(orchestrator.handledKey()); // 한도가 풀리기를 기다리던 대화(제목이 적혀 있음)
    searchFill.stop();
    search.close({ wipe: true }); // 찾기 색인(이 Mac 에 풀어 둔 글)
    chats.wipe(); // 이 Mac 에 받아 둔 대화와 첨부(사본)
    trustStore.wipe(store.scopeBase(), orchestrator.me.id); // 열쇠 기억의 사본(열쇠 보관소가 지금 가진 기억은 다음에 열쇠를 맞출 때 다시 씀)
    bookmarks.clear(); reminders.clear(); threads.clear();
    store.set('svcOwnerSeen', Object.fromEntries(Object.entries(svcSeenAll()).filter(([k]) => !k.startsWith(svcSeenKey()))));
    store.set('svcGitSeen', Object.fromEntries(Object.entries(svcGitSeenAll()).filter(([k]) => !k.startsWith(svcSeenKey()))));
    store.set('svcBotBranches', Object.fromEntries(Object.entries(store.get('svcBotBranches') || {}).filter(([k]) => !k.startsWith(svcSeenKey()))));
  }
  scheduled.wipe(); // 보내지 않은 예약 메시지도 지웁니다(본문이 이 Mac 에만 있음).
  scheduledLate = [];
  store.clearScope();
  store.setScopedPrefs({ defaultFolder: '', defaultFolderApproval: null });
  pickedFolders().clear();
  const handled = store.get('handled') || {};
  if (orchestrator.me) delete handled[orchestrator.handledKey()];
  store.set('handled', handled);
  if (orchestrator.me) orchestrator.dropGuideSessions();
  orchestrator.handled = new Set();
  const { files, kept } = mine ? myFiles(...mine) : { files: [], kept: [] };
  if (mine) left.push(...removeAll(files), ...leftWaits(...mine));
  return { ...chatsLeft, left, gone: logsGone && !left.length && !kept.length };
}
/** 이 Mac 에만 남은 방 기억·내 방식의 고침을 올려 봐요. 지우기 전이라 짧게만 기다려요(올리지 못한 파일은 남김, accountScope.mjs myFiles) */
async function sendMemory(ms = 5000) {
  if (conn.connected) await Promise.race([Promise.allSettled([botMemory.sendAll(), myStyle.flush()]), new Promise((ok) => { setTimeout(ok, ms); })]);
}
// 내 방식에서 이 Mac 에만 있는 것: 반복 횟수(잠긴 파일과 메모리), 열린 "다음에도 이렇게 할까요?" 물음과 그 안전 맥락(지침·이름), 본 합의 표시.
// 물음이 떠 있던 채널에는 흐름 상태를 다시 보내 카드를 거둬요. 서버의 style:mine(저장한 항목)은 그대로예요.
function wipeMyStyleLocal(ms) {
  const rooms = [...ms.asks.keys()];
  ms.candidates.clear();
  ms.asks.clear();
  ms.seen.clear();
  for (const roomId of rooms) try { ms.onAsk(roomId); } catch { /* the next state build drops it */ }
}
const TEMP_COPIES = ['resume', 'attachments', 'preview-tmp']; // 이 Mac 의 이어 가기 정보와 임시 파일(계정마다 나누지 않음)
// 이 Mac 에서 내 자료 지우기: 위를 지운 뒤 내 ACP 대화 기록과 이 Mac 의 이어 가기 정보·임시 파일도 지우고, 계속 쓰는 계정이면 빈 색인·보관소로 다시 시작합니다.
// 지우지 못한 것이 있으면 나머지를 다 한 뒤 { wiped: false, left: 글 }로 답해요. 다시 누르거나 다음에 켜면 남은 것을 이어 지워요.
async function wipeLocalData() {
  const ud = app.getPath('userData'), seat = orchestrator.me ? [store.scopeBase(), orchestrator.me.id] : null;
  let gone = false;
  try {
    const w = await wipeLiveAccount();
    videoFits.stopAll();
    // ACP 대화 기록: 이 Mac 의 다른 계정이 쓰는 것은 남겨요
    const left = [...w.left, ...removeAll([...(w.all ? [join(ud, 'agent-chats')] : []), ...TEMP_COPIES.map((dir) => join(ud, dir))])];
    const chatsLeft = seat ? wipeChats(...seat, w.keys, w.unsure) : [];
    gone = w.gone && !left.length && !chatsLeft.length;
    if (seat) wipes.end(...seat, left); // 다시 열기 전에: 이제부터 적는 것은 새 자료
  } finally { if (seat && !quitDecided) wipes.stop(...seat); } // 끄는 중이면 표시를 남겨 다음에 켤 때 이어서 지워요
  if (orchestrator.me) {
    search.open(store.scopeBase(), orchestrator.me.id);
    setAiStoreScope(store.scopeBase(), orchestrator.me.id).catch(() => {});
    await chats.open(store.scopeBase(), orchestrator.me.id).catch(() => {});
    if (conn.connected) { searchFill.start('connected'); void botMemory.resend(); void myStyle.load().catch(() => {}); }
  }
  send('bookmarks:changed', []);
  if (conn.connected) void bookmarks.connected(); // 계속 쓰는 계정이면 계정에 있는 북마크를 다시 받음
  send('threads:changed');
  scheduleReminders();
  send('reminders:changed', []);
  onScheduled();
  send('prefs:changed', prefsNow());
  store.set('lastEmail', '');
  orchestrator.sync().catch(() => {});
  if (!store.flush()) gone = false; // 메모리에서만 지워지고 파일에는 남음
  return gone ? { wiped: true } : { wiped: false, left: t('mobile.bridge.deleteCleanup') };
}
// 화면이 방 서버 API 를 부르는 통로: 정해진 메서드와 /api/ 로 시작하는 경로만 받습니다(다른 호스트로 토큰이 가지 않게).
/** 지금 로그인을 붙들어요. 돌려주는 함수를 보내기 바로 앞에서 부르면, 기다리는 사이 로그아웃하거나 계정을 바꿨을 때 멈춰요(앞 계정의 글이 새 계정으로 가지 않게). */
function holdSession() {
  const generation = vault.generation;
  return () => {
    if (generation !== vault.generation) {
      const error = localError(t('main.app.accountChangedSoPrevious'));
      error.code = 'session_changed';
      throw error;
    }
  };
}
// by: 화면이 저절로 보내는 글(보낼 줄)의 계정 { serverUrl, userId }. 계정을 바꾸는 동안에는 화면이 메인보다 늦게 바뀌어, 새 연결을 보고 앞 계정의 줄을 보낼 수 있어요.
const sentBy = (by) => by.userId === orchestrator.me?.id && String(by.serverUrl || '').replace(/\/+$/, '') === conn.serverUrl;
handle('api', async (rawMethod, rawPath, rawBody, by = null) => {
  const { method, path } = checkApi(rawMethod, rawPath);
  let body = withoutEditL10n(method, path, rawBody); // 화면이 보낸 글 고치기는 번역 칸 없이(사람의 말)
  if (isServiceBotControlApi(method, path, body)) throw localError(t('main.app.handleItemDirectlyService'));
  if (isAccountDeletionSend(method, path)) throw localError(t('main.app.deleteAccountSettingsAccount'));
  const assertSession = holdSession();
  if (by && orchestrator.me && !sentBy(by)) throw Object.assign(localError(t('main.app.accountChangedSoPrevious')), { code: 'session_changed' });
  const updateProfile = (result) => {
    // 읽기(GET)도: 다른 기기에서 고친 이름을 화면이 다시 읽었을 때
    if (['PATCH', 'GET'].includes(method) && path === '/api/me' && result?.user && result.user.id === orchestrator.me?.id) {
      // 계정을 바꿀 때는 현재 사용자 이름과 직함을 계정 목록에 저장합니다.
      orchestrator.setUser(result.user);
    }
    return result;
  };
  try {
    // 비밀번호가 실린 요청(내 비밀번호 바꾸기, 관리자의 비밀번호 재설정)은 화면이 보낸 그대로 서버에 보내지 않습니다(서버는 비밀번호를 받지 않음).
    // 방 핵심(account.mjs)이 로그인용 값으로 바꿔 보내고, 재설정이면 이 Mac 에서 만든 임시 비밀번호를 응답에 붙여 화면에 한 번 보여 줍니다.
    if (account.passwordRequestKind(method, path, body)) {
      const result = await account.sendPasswordRequest(authApi, { method, path, body }, {
        email: orchestrator.me?.email, privateKey: vault.me?.privateKey, signKey: vault.me?.signKey, passwordMin, check: assertSession,
      });
      assertSession();
      return updateProfile(result);
    }
    // 화면은 평문만 주고받습니다. 내용이 든 요청(글·댓글·고치기·판정 메모·AI 지침·산출물)은 여기서 방 열쇠로 잠가 보내고,
    // 받은 응답의 잠긴 내용은 풀어서 화면에 줍니다(content.mjs). 서버가 "방 열쇠가 바뀌었어요"라고 돌려보내면 열쇠를 맞춘 뒤 다시 잠가 보냅니다.
    // 새 구성원이 생기는 요청(초대, 공간에 넣기, 가입 승인)에는 그 사람용으로 잠근 열쇠를 실어 보내고,
    // 방·1:1 대화·공간을 만든 뒤에는 바로 열쇠를 만들어 올립니다.
    // 방 설정에서 "질문 조사 때 방의 최근 대화 참고"를 켜는 요청은 이 Mac 의 주인에게 한 번 더 확인합니다(화면의 스크립트가 몰래 켤 수 없게).
    // 거절하면 그 값만 빼고 보냅니다. 남는 것이 없으면 지금 방 정보를 돌려줍니다(화면의 스위치가 원래대로 돌아갑니다).
    if (turnsOnQuestionContext(method, path, body)) {
      const answer = await confirmBox({ message: questionContextNotice() });
      assertSession();
      if (!answer.ok) {
        const { questionContext, ...rest } = body;
        if (!Object.keys(rest).length) return { room: (await content.request('GET', path)).room };
        body = rest;
      }
    }
    // 화면이 방 정보를 읽으면 그 방의 작업 흐름도 곧 한 번 봅니다(내 차례인지, 넘길 때가 됐는지). 기능 개발 방이 아닌 것으로 본 방은 건너뜁니다.
    // 화면은 방을 처음 열 때 ?dmSpaces=1 만 붙여 읽어요(1:1 대화의 dm.spaceIds). 앞뒤 쪽·최신 쪽 읽기는 예전처럼 건너뜁니다.
    const roomRead = method === 'GET' ? /^\/api\/rooms\/(\d{1,15})(?:\?dmSpaces=1)?$/.exec(path) : null;
    if (roomRead) orchestrator.flowCheck(Number(roomRead[1]));
    // 내가 이 방의 작업 흐름을 직접 켜면(진행 현황·진행 줄·방 설정) 내 AI도 참여하는 것으로 정합니다(따로 묻지 않음).
    const flowOn = method === 'PATCH' && body && typeof body === 'object' && body.flow === true ? /^\/api\/rooms\/(\d{1,15})$/.exec(path) : null;
    if (flowOn) orchestrator.flowJoined(Number(flowOn[1]));
    // 내가 이 앱에서 직접 방을 나감: 요청이 성공하면 이 Mac 의 그 방 대화 사본을 바로 지웁니다(roomPurge.mjs).
    const leaving = method === 'POST' ? /^\/api\/rooms\/(\d{1,15})\/leave$/.exec(path) : null;
    const result = await requestWithKept(method, path, body, assertSession);
    assertSession();
    if (method === 'GET' && (path === '/api/rooms' || path === '/api/rooms?dmSpaces=1')) roomStates.replace(result?.rooms); // 창을 닫은 뒤 새 글 알림·배지를 판단할 때 씀
    // 쪽으로 받은 방 목록·ids= 로 받은 방(설계 H4c)은 전체가 아니라 합쳐요(받지 않은 방의 상태를 지우지 않게). 창을 닫으면 전체를 다시 읽어요(refreshRoomStates). ids= 로 물었는데 답에 없는 방(구성원이 아님)과 이 앱에서 나간 방은 지워요.
    else if (method === 'GET' && /^\/api\/rooms\?(?!.*archived=1)(?=.*(?:limit=|ids=))/.test(path)) roomStates.merge(result?.rooms, (/[?&]ids=([\d,]+)/.exec(path)?.[1] || '').split(',').filter(Boolean).map(Number));
    if (leaving) roomStates.merge([], [Number(leaving[1])]);
    if (leaving) dropRoomCopy(Number(leaving[1]), roomCopyDeps());
    return updateProfile(result);
  } catch (e) {
    assertSession();
    // 세션이 만료됐으면 로그인 화면으로 돌아갑니다.
    if (e.status === 401 && e.code === 'unauthorized' && store.get('token')) expireSession(reasonOf(e));
    throw e;
  }
});
// 화면에 돌려주는 방별 상태: 폴더와 준비 상태만 줍니다(AI 세션 번호 같은 값은 화면에 필요하지 않습니다).
const roomLocal = (roomId) => {
  const local = store.room(roomId);
  return {
    roomId,
    // aiChosen: 이 Mac 에서 이 방의 AI(안 씀 포함)를 정한 적이 있는지. 없을 때만 방을 처음 열 때 기본 AI로 맞춥니다.
    aiChosen: local.aiChosen === true,
    folder: local.folder || '', extraFolders: Array.isArray(local.extraFolders) ? local.extraFolders : [], reviewBeforeShare: !!local.reviewBeforeShare,
    // 남의 질문·판정에 내 AI 바로 쓰기: autoAnswer 는 이 방의 값(true/false, 없으면 null=기본값 따름), autoAnswerOn 은 지금 실제로 적용되는 값
    // autoAnswerFrom: 바로 쓰기를 켠 때의 마지막 글 번호. 이 번호까지의 질문은 스스로 조사하지 않아, 화면이 그 카드에 [내 AI로 조사]를 그대로 보입니다.
    autoAnswer: roomAutoAnswer(local), autoAnswerOn: orchestrator.autoAnswer(roomId), autoAnswerDefault: prefsNow().aiAutoAnswer === true, autoAnswerFrom: autoAnswerFrom(local),
    queuedQuestions: orchestrator.queuedQuestions(roomId), // 줄에 서서 차례를 기다리는 질문 조사
    claudeSessionId: local.claudeSessionId ? 'set' : '', codexThreadId: local.codexThreadId ? 'set' : '',
    // 봇 플랫폼의 준비(봇 호출·질문 조사·할 일 제안). 작업 공간 쪽은 아래 ws* 칸
    ready: orchestrator.isReady(roomId, orchestrator.roomAi.get(roomId)), folderState: orchestrator.folderState(roomId), notReady: orchestrator.notReadyReason(roomId, orchestrator.roomAi.get(roomId)),
    // 이 채널에서 쓰기로 한 AI 를 이 Mac 에서 실행할 수 없음(설치·로그인). 폴더 안내보다 먼저 보이고, 화면이 [로그인]을 둡니다.
    aiDown: (() => { const a = orchestrator.roomAi.get(roomId); return !!a && a !== 'none' && orchestrator.aiOk[a] === false; })(), activity: orchestrator.activity(roomId),
    // ai: 위 ready·aiDown 을 계산한 이 방의 AI. AI 를 막 바꾼 직후 화면이 옛 AI 의 값으로 동작을 이어 하지 않게 견줍니다(src/lib/aiFirst.js).
    ai: orchestrator.roomAi.get(roomId) || 'none',
    // 작업 공간 플랫폼(4단계, 봇 플랫폼과 따로): 작업 공간 패널의 준비 줄·세션 메뉴가 이 값으로 봐요. 작업 공간이 없으면 봇 플랫폼과 같아요.
    ...(() => { const w = orchestrator.workspaceAi(roomId); return { wsAi: w || 'none', wsReady: orchestrator.isReady(roomId, w), wsNotReady: orchestrator.notReadyReason(roomId, w), wsAiDown: !!w && w !== 'none' && orchestrator.aiOk[w] === false }; })(),
    // 흐름의 생각하는 일을 하는 작업 공간 에이전트의 플랫폼(R2: 작업 공간 → 기본 플랫폼 → 봇, 없으면 null). 화면의 흐름·작업 공간 쪽 조건(src/lib/agentSettings.js)이 봐요.
    agentAi: orchestrator.agentAi(roomId) || null,
  };
};
handle('room:local', (roomId) => roomLocal(roomNo(roomId)));
// 에이전트 연결(Claude·Codex)이 바뀌면 다시 확인한 뒤 화면(홈 목록의 AI 탭·새 대화 메뉴)에 알려 새 상태를 읽게 합니다.
function aiChanged() {
  codexToolList.forget();
  aiAvailabilityProbe = null;
  aiCheckCache = null;
  checkAi(true).catch(() => {}).finally(() => send('ai:changed'));
}
// 회사 관리자의 가입 승인·거절(같은 회사, 회사 관리자가 승인하는 신청만. 서버가 확인).
handle('org:review', async (id, status) => {
  needUser();
  if (!Number.isSafeInteger(id) || id <= 0) throw localError(t('main.app.userNumberIsntValid'));
  if (status !== 'active' && status !== 'rejected') throw localError(t('main.app.statusValueIsntValid'));
  return conn.api('PATCH', `/api/org/users/${id}`, { status });
});
// 서브 관리자 정하기·해제(회사 관리자가 같은 회사 사람을. 회사 관리자인지와 같은 회사인지는 서버가 확인).
handle('org:subAdmin', async (id, sub) => {
  needUser();
  if (!Number.isSafeInteger(id) || id <= 0) throw localError(t('main.app.userNumberIsntValid'));
  if (typeof sub !== 'boolean') throw localError(t('main.app.settingValueIsntValid'));
  return conn.api('PATCH', `/api/org/admins/${id}`, { sub });
});
// 회사 대표 관리자 인계. 현재 대표만 같은 회사의 활성 구성원에게 넘길 수 있습니다.
handle('org:mainAdmin', async (id) => {
  needUser();
  if (!Number.isSafeInteger(id) || id <= 0) throw localError(t('main.app.userNumberIsntValid'));
  return conn.api('PATCH', `/api/org/admins/main/${id}`, {});
});
// 폴더는 메인 프로세스가 연 "폴더 고르기" 창에서 고른 것만 받습니다. 화면이 경로를 글자로 보내 "/" 같은 곳을 지정할 수 없습니다.
const pickedFoldersByScope = new Map();
const pickedFolders = () => {
  const key = orchestrator.me ? orchestrator.handledKey() : '';
  if (!key) return new Set();
  if (!pickedFoldersByScope.has(key)) pickedFoldersByScope.set(key, new Set());
  return pickedFoldersByScope.get(key);
};
handle('room:setFolder', async (rawRoom, folder, reviewOn) => {
  const roomId = roomNo(rawRoom);
  if (typeof folder !== 'string' || !pickedFolders().has(folder)) throw localError(t('main.app.onlyFoldersChoseSelect'));
  const risk = folderRiskReal(folder); // 실제 경로로도(링크로 ~/Documents 전체를 가리키면 확인 창에 그 까닭)
  if (risk.level === 'block') throw localError(risk.reason);
  const before = store.room(roomId);
  // 방에 폴더를 처음 연결하거나 다른 폴더로 바꿀 때 한 번 알립니다: 이 폴더의 내용이 답으로 방에 나갈 수 있어요.
  // 같은 폴더를 다시 골라도, 앱이 실어 줄 MCP 서버 가운데 승인하지 않은 것이 있으면 물어요([사용 안 함]을 되돌리는 길).
  const has = folderMcpServers(folder), servers = Object.keys(has); // 창에 보인 때의 내용으로 승인을 적어요
  if (before.folder !== folder || (servers.length && ownFolderMcp(orchestrator.workspaceAi(roomId)) && orchestrator.solo.folderServers(folder).ok.length < servers.length)) {
    // 글은 dialogText.mjs 의 folderConfirmText(체크박스가 있는 창에서 잘리지 않게 짧게 씀)
    const answer = await confirmBox({
      ...folderConfirmText(folder, risk, roomStates.get(roomId), servers),
      // 이미 켜져 있거나 이번 저장에서 켜는 중이면 같은 설정을 또 묻지 않습니다.
      ...(before.reviewBeforeShare || reviewOn === true ? {} : { checkbox: t('desktop.dialog.confirm.reviewCheckbox', { where: thisRoom(roomStates.get(roomId), '에서는', t), kind: roomKind(roomStates.get(roomId)) }) }), // hangul-ok: Korean-only josa argument of a dictionary sentence
    });
    if (!answer.ok) {
      const e = localError(t('main.app.folderWasntConnected'));
      e.code = 'cancelled';
      throw e;
    }
    orchestrator.solo.markServers(folder, servers, true, has);
    store.setRoom(roomId, { folder, ...(answer.checked ? { reviewBeforeShare: true } : {}) });
    // 다른 폴더로 바꿨으면 다음 요청부터 새 세션으로 시작합니다(세션은 폴더에 묶여 있음). 내 AI 기록에 구분 줄이 남습니다.
    if (before.folder && before.folder !== folder) orchestrator.folderChanged(roomId);
  }
  orchestrator.reportStatus(roomId);
  orchestrator.sync().catch(() => {});
  return roomLocal(roomId);
});
const EXTRA_FOLDERS_MAX = 5;
// 이 방의 추가 폴더(참고 폴더 말고 내 AI가 더 읽을 저장소·자료 폴더, 5개까지). 새로 더하는 폴더는 "고르기" 창에서 고른 것만 받고,
// 이미 연결해 둔 폴더는 그대로 두거나 뺄 수 있습니다. 새 폴더를 더할 때 한 번 확인받습니다(이 폴더의 내용도 답으로 방에 나갈 수 있음).
handle('room:setExtraFolders', async (rawRoom, folders) => {
  const roomId = roomNo(rawRoom);
  const before = store.room(roomId);
  const had = Array.isArray(before.extraFolders) ? before.extraFolders : [];
  if (!Array.isArray(folders) || folders.length > EXTRA_FOLDERS_MAX) throw localError(t('main.app.extraFoldersMax', { max: EXTRA_FOLDERS_MAX }));
  const next = [];
  for (const f of folders) {
    if (typeof f !== 'string' || (!had.includes(f) && !pickedFolders().has(f))) throw localError(t('main.app.onlyFoldersAddedAdd'));
    // 실제 경로로도 봐요(folderRiskReal). 다만 이미 연결해 둔 폴더가 지금 없으면(외장 디스크를 뺐음 등) 적힌 경로만 봐서 그대로 두어,
    // 관계없는 폴더 더하기·빼기가 막히지 않게 해요(3b 검토 J1). 다시 생긴 폴더는 실행 쪽(orchestrator.extraFolders)이 읽기 전에 실제 경로로 다시 봐요.
    const risk = extraFolderRisk(f, { had, exists: (p) => existsQuietly(p, existsSync) });
    if (risk.level === 'block') throw localError(`${f.replace(app.getPath('home'), '~')}: ${risk.reason}`);
    if (f !== before.folder && !next.includes(f)) next.push(f);
  }
  const added = next.filter((f) => !had.includes(f));
  if (added.length) {
    const names = added.map((f) => f.replace(app.getPath('home'), '~')).join('\n');
    const answer = await confirmBox({ message: t('desktop.dialog.confirm.extraFolders', { names }) });
    if (!answer.ok) {
      const e = localError(t('main.app.extraFolderWasntConnected'));
      e.code = 'cancelled';
      throw e;
    }
  }
  store.setRoom(roomId, { extraFolders: next });
  if (next.length !== had.length || next.some(folder => !had.includes(folder))) orchestrator.flow.projectChanged(roomId);
  return roomLocal(roomId);
});
// 폰의 작업 공간 ⋯ [추가 폴더]: room:setExtraFolders 와 같은 판정(개수·extraFolderRisk·작업 폴더 빼기). 더하는 폴더는 폰의 폴더 시트가 보여 준 것만
// (Mac 의 '고르기 창에서 고른 것만' 자리: 이 Mac 에서 확인한 작업 폴더·기본 작업 폴더, 실제 경로 판정 folderRiskReal 이 ok). 빼는 것은 지금 목록에 있는 것만.
// 연결 확인(Mac 확인 창)은 폰이 같은 글로 묻고 보내요. change: { add: 폴더 경로 } | { remove: 폴더 경로 }
function remoteExtraFolders(roomId, change) {
  const before = store.room(roomId);
  const had = Array.isArray(before.extraFolders) ? before.extraFolders : [];
  const add = typeof change?.add === 'string' ? change.add : null;
  const remove = typeof change?.remove === 'string' ? change.remove : null;
  if ((add === null) === (remove === null)) throw localError(t('main.app.couldntProcessRequestPlease'));
  if (remove !== null) {
    if (!had.includes(remove)) throw localError(t('main.app.onlyFoldersAddedAdd'));
    store.setRoom(roomId, { extraFolders: had.filter((f) => f !== remove) });
  } else {
    if (had.includes(add) || add === before.folder) return roomLocal(roomId);
    if (had.length >= EXTRA_FOLDERS_MAX) throw localError(t('main.app.extraFoldersMax', { max: EXTRA_FOLDERS_MAX }));
    const solo = orchestrator.solo;
    const offered = [...soloStore.recentFolders(), ...(prefsNow().remoteApprovals ? solo.askFolders(200) : []), defaultWorkFolderNow()].filter(Boolean);
    if (!offered.includes(add) || !existsQuietly(add, existsSync) || solo.folderProblem(add, { home: false }) || phoneFolderRisk(add).level !== 'ok') throw localError(t('main.app.onlyFoldersAddedAdd'));
    const risk = extraFolderRisk(add, { had, exists: (p) => existsQuietly(p, existsSync) });
    if (risk.level === 'block') throw localError(`${add.replace(app.getPath('home'), '~')}: ${risk.reason}`);
    store.setRoom(roomId, { extraFolders: [...had, add] });
  }
  orchestrator.flow.projectChanged(roomId);
  orchestrator.emit('local', roomId);
  return roomLocal(roomId);
}
// 이 방에서만 "올리기 전에 내가 확인"을 켜고 끕니다(전체 설정이 켜져 있으면 그쪽이 우선).
handle('room:setReview', async (rawRoom, on) => {
  const roomId = roomNo(rawRoom);
  // 끄는 쪽(답을 바로 올리게 됨)만 확인 창을 거칩니다.
  if (on !== true && store.room(roomId).reviewBeforeShare) {
    const answer = await confirmBox({ message: t('desktop.dialog.confirm.reviewOff', { where: thisRoom(roomStates.get(roomId), '에서', t), kind: roomKind(roomStates.get(roomId)) }) }); // hangul-ok: Korean-only josa argument of a dictionary sentence
    if (!answer.ok) return roomLocal(roomId);
  }
  store.setRoom(roomId, { reviewBeforeShare: on === true });
  return roomLocal(roomId);
});
// 이 방의 AI(안 씀 포함)를 정했다는 표시: 화면이 역할·AI 를 저장한 뒤 남깁니다(lib/roomAi.js 의 saveMine). 한 번 남기면 기본 AI로 다시 맞추지 않습니다.
handle('room:aiChosen', (rawRoom) => {
  const roomId = roomNo(rawRoom);
  store.setRoom(roomId, { aiChosen: true });
  return roomLocal(roomId);
});
// 이 방에서 흐름에 작업 공간 에이전트로 참여하는지('on'|'off'): 봇 플랫폼을 ai 로 바꾼다고 보고 셈(orchestrator.agentAi, R2). saveMine 이 구성원 줄의 agent 칸으로 보내요.
handle('room:agentOn', (rawRoom, rawAi) => {
  const roomId = roomNo(rawRoom);
  const ai = typeof rawAi === 'string' && CHAT_PLATFORM_IDS.includes(rawAi) ? rawAi : null;
  return orchestrator.agentAi(roomId, ai) ? 'on' : 'off';
});
// 이 방에서 남의 질문·판정 요청에 내 AI를 바로 쓸지: true/false 는 이 방만의 값, 그 밖(null)은 설정의 기본값을 따릅니다.
// 바뀌면 상대에게 보이는 상태를 다시 알립니다. 꺼짐에서 켜짐으로 바뀌었으면 켠 뒤에 온 질문만 맡게 기준을 다시 잡습니다
// (autoAnswer.mjs: 다시 훑을 때 그 방의 마지막 글 번호를 기준으로 적음. 밀려 있던 질문은 카드의 [내 AI로 조사]로).
handle('room:setAutoAnswer', (rawRoom, value) => setAutoAnswer(roomNo(rawRoom), value));
function setAutoAnswer(roomId, value) { // 폰의 작업 공간 ⋯ [받은 질문 자동 조사]도 같은 길
  const before = orchestrator.autoAnswer(roomId);
  store.setRoom(roomId, { autoAnswer: typeof value === 'boolean' ? value : undefined });
  const after = orchestrator.autoAnswer(roomId);
  if (switchedOn(before, after)) store.setRoom(roomId, { autoAnswerPending: true });
  // 끄면 지금 도는 받은 질문 자동 조사만 멈춥니다(내 대화·요약·흐름 작업·내가 누른 조사는 그대로).
  if (before && !after && orchestrator.running.get(roomId)?.automatic) orchestrator.abortJob(roomId);
  orchestrator.reportStatus(roomId);
  if (after) orchestrator.sync().catch(() => {});
  return roomLocal(roomId);
}
handle('dialog:pickFolder', async () => {
  const pickEpoch = orchestrator.epoch;
  const pickUserId = orchestrator.me?.id;
  let picked = devEnv('ROOM_TEST_PICK_FOLDER');
  if (!picked) {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], message: t('desktop.dialog.pick.referenceFolder') });
    if (r.canceled || !r.filePaths[0]) return null;
    picked = r.filePaths[0];
  }
  if (!orchestrator.me || orchestrator.epoch !== pickEpoch || orchestrator.me.id !== pickUserId) throw localError(t('main.app.accountChangedSoFolder'));
  // 디스크 전체·홈 폴더 전체·시스템 폴더·로그인 정보가 든 폴더는 고를 수 없습니다. 심볼릭 링크로 그런 곳을 가리켜도 같습니다.
  const pickRisk = folderRiskReal(picked);
  if (pickRisk.level === 'block') throw new Error(pickRisk.reason);
  const pickedForUser = pickedFolders();
  if (pickedForUser.size > 50) pickedForUser.clear();
  pickedForUser.add(picked);
  return picked;
});

// 개인 기본 폴더는 chooser 로 고른 경로라도 재시작·계정 전환 뒤 다시 검증합니다.
// realpath 와 읽기·쓰기 권한을 확인하되, 위험 폴더 정책은 기존 folderRisk 를 그대로 적용합니다.
const usableDefaultFolder = (folder) => {
  if (typeof folder !== 'string' || !folder) return '';
  let real;
  try {
    real = realpathSync(folder);
    if (!statSync(real).isDirectory()) return '';
    accessSync(real, FS.R_OK | FS.W_OK | FS.X_OK);
  } catch { return ''; }
  for (const p of [folder, real]) if (folderRisk(p).level === 'block') return '';
  return real;
};
const defaultWorkFolderNow = () => {
  const saved = store.scopedPrefs().defaultFolder;
  const real = usableDefaultFolder(saved);
  if (!real || real !== saved) return '';
  return real;
};
const defaultFolderDetails = (folder) => {
  const real = usableDefaultFolder(folder);
  return real ? { real, risk: folderRiskReal(folder) } : null;
};
handle('ai:check', (refresh) => checkAi(!!refresh));
const defaultOnFirstConnect = async (found, existing, epoch, owner) => {
  const defaultAi = defaultAiOf(store.scopedPrefs());
  if (defaultAi) return '';
  const { bot } = await secureConn.api('GET', '/api/me/bot');
  const picked = firstDefaultPick({ found, existing, defaultAi, botPlatform: bot?.platform || '' });
  if (!picked || epoch !== orchestrator.epoch || owner !== orchestrator.me?.id) return '';
  await secureConn.api('PUT', '/api/me/bot', { platform: picked });
  if (epoch !== orchestrator.epoch || owner !== orchestrator.me?.id) return '';
  store.setScopedPrefs({ defaultAi: picked });
  return picked;
};
handle('ai:connectLocal', async (requested = 'all') => {
  needUser();
  if (requested !== 'all' && !LOCAL_AGENTS.includes(requested)) throw localError(t('main.app.agentCantConnectedMac'));
  const epoch = orchestrator.epoch;
  const owner = orchestrator.me.id;
  forgetLocations();
  const existing = localAgentIds(store.scopedPrefs().localAgents);
  // 살피기가 끝난 것부터 바로 저장해요: 느린 것을 기다리는 동안 사람이 끊은 것을 마지막 저장이 되살리지 않게
  const { ready, missing } = await probeLocalAgents(localAgentProbes, requested === 'all' ? LOCAL_AGENTS : [requested], (id) => {
    if (epoch !== orchestrator.epoch || owner !== orchestrator.me?.id) return;
    // 전부터 연결돼 있던 것은 다시 저장하지 않아요(살피는 사이 끊었으면 그대로)
    if (!existing.includes(id)) store.setScopedPrefs({ localAgents: localAgentIds([...localAgentIds(store.scopedPrefs().localAgents), id]) });
    if (localAgentIds(store.scopedPrefs().localAgents).includes(id)) send('ai:ready', id);
  });
  if (epoch !== orchestrator.epoch || owner !== orchestrator.me?.id) throw localError(t('main.app.ohaboutAccountChangedSo'));
  const kept = localAgentIds(store.scopedPrefs().localAgents), found = ready.filter((id) => kept.includes(id));
  if (found.length) {
    aiChanged();
    orchestrator.emit('soloList', { cached: false });
  }
  // 처음 연결한 대화용 에이전트는 기본 플랫폼(이 Mac 의 기본 AI + 봇 기본 플랫폼)으로 정해요. 이미 고른 값은 덮지 않아요.
  if (found.length) {
    try {
      const picked = await defaultOnFirstConnect(found, existing, epoch, owner);
      if (picked) { void orchestrator.defaultAgentChanged().catch(() => {}); send('prefs:changed', prefsNow()); send('ai:defaultSet', { ai: picked, label: platformName(picked) }); }
    } catch (e) { appLog.info('agents', '첫 기본 플랫폼을 정하지 못했어요', e); } // hangul-ok: log
  }
  // 새로 연결한 ACP 에이전트: 대화 전에도 모델·모드를 고를 수 있게 목록을 바로 받아 둡니다(기다리지 않음).
  for (const id of found.filter((x) => isAcpPlatform(x) && !existing.includes(x))) { acpWarmed.add(id); void probeAcp(id, { force: true }).catch(() => null); }
  return { connected: found, added: found.filter((id) => !existing.includes(id)), missing };
});
// 처음 설정의 에이전트 찾기: 연결하지 않은 것도 설치·로그인을 살펴 보여 줘요(연결은 하지 않음).
// checkAi 는 연결한 것만 쓸 수 있다고(available) 알려 다른 화면·조정부가 그대로 믿으니, 이 결과는 조정부에 알리거나 캐시하지 않아요.
// o 가 배열이면 그 번호만 조용히 다시 봐요: 앱으로 돌아왔을 때 찾지 못했던 것만. 연결한 것을 다시 확인하거나 세션을 여는 일(로그인 창이 뜰 수 있음)은 하지 않아요.
// o.login: 방금 [로그인]을 누른 에이전트('' 이면 저절로 찾는 것). 주지 않으면 로그인이 필요했던 것을 모두 다시 봐요.
handle('ai:detectLocal', async (o) => {
  needUser();
  const login = typeof o?.login === 'string' ? LOCAL_AGENTS.filter((id) => id === o.login) : null;
  const epoch = orchestrator.epoch;
  const owner = orchestrator.me.id;
  const only = Array.isArray(o) ? localAgentIds(o).filter((id) => !localAgentAllowed(id)) : null;
  if (only) forgetLocations();
  const found = only ? await detectLocalAgents(localAgentProbes, {}, only) : await detectLocalAgents(localAgentProbes, await checkAi(true, { login }));
  if (epoch !== orchestrator.epoch || owner !== orchestrator.me?.id) throw localError(t('main.app.accountChangedFindAgain'));
  return found;
});
// 화면의 [다시 받기]: 그 ACP 에이전트의 고를 목록을 버릴 세션으로 다시 받습니다.
handle('ai:acpProbe', async (rawAi) => {
  needUser();
  const ai = optionAi(rawAi);
  if (!isAcpPlatform(ai) || !localAgentAllowed(ai)) throw localError(t('main.app.connectAgentFirstThen3'));
  await probeAcp(ai, { force: true });
  const p = acpProbeState(ai);
  if (p?.state === 'failed') throw localError(t('main.app.couldntGetList2', { platformName: platformName(ai), error: p.error }));
  const c = acpChoices(ai, null);
  return { ...acpView(ai, c), acp: true, options: storedAiOptions(store.get('prefs') || {}, ai), userMode: '' };
});
handle('ai:disconnectLocal', async (id) => {
  needUser();
  if (!LOCAL_AGENTS.includes(id)) throw localError(t('main.app.couldntFindConnectionInfo'));
  return askOnce(`disconnect:${id}`, () => disconnectLocal(id));
});
async function disconnectLocal(id) {
  // 도는 차례·백그라운드 작업·되풀이가 끊기면 먼저 물어요(취소면 false)
  const epoch = orchestrator.epoch, cut = await orchestrator.platformStops(id);
  if (orchestrator.epoch !== epoch) return false;
  const working = orchestrator.platformWorks(id) || svcRunner.worksOn(id) || [...askRuns.values()].some((run) => run.agent === id);
  if ((working || cut.jobs || cut.repeats || cut.unsure) && (!(await confirmStops('disconnect', { name: platformName(id), working, unsure: cut.unsure })(cut.repeats, { jobs: cut.jobs })) || orchestrator.epoch !== epoch)) return false;
  const personal = store.scopedPrefs();
  store.setScopedPrefs({ localAgents: localAgentIds(personal.localAgents).filter((ai) => ai !== id), ...(personal.defaultAi === id ? { defaultAi: 'none' } : {}) });
  // 여기부터는 이미 끊은 것이에요: 뒷정리 하나가 잘못돼도 나머지를 마치고 화면에 알려요(끊었는데 연결됨으로 남지 않게)
  const failed = (e) => appLog.warn('agents', '연결을 끊은 뒤의 정리를 다 하지 못했어요', e); // hangul-ok: log
  for (const tidy of [
    () => orchestrator.disconnectPlatform(id, { wasDefault: personal.defaultAi === id }),
    () => svcRunner.disconnect(id),
    () => { for (const run of askRuns.values()) if (run.agent === id) run.ac.abort('disconnect'); },
    () => { if (id === 'codex') codexToolList.forget(); },
    () => acpPool.closeAgent(id),
    () => orchestrator.solo.source?.reset(),
    () => orchestrator.solo.content?.clear(),
  ]) try { tidy(); } catch (e) { failed(e); }
  try { await checkAi(true); } catch (e) { aiCheckCache = null; failed(e); } // 옛 확인 결과를 다시 쓰지 않게
  if (personal.defaultAi === id) void orchestrator.defaultAgentChanged().catch(() => {}); // 기본 플랫폼이 없어지면 방의 에이전트도 바뀌어요
  orchestrator.emit('soloList', { cached: false }); // 기억을 비웠으니 다시 읽게(cached 로 읽으면 다른 에이전트의 작업까지 잠깐 사라져요)
  send('prefs:changed', prefsNow());
  send('ai:changed');
  return true;
}
handle('ai:stop', (roomId) => orchestrator.cancel(roomNo(roomId)));
handle('ai:cancelQuestion', (roomId, questionId) => orchestrator.cancelQueuedQuestion(roomNo(roomId), idNo(questionId, 'questionNo')));
handle('ai:retry', (roomId, questionId, onlyUnanswered) => orchestrator.retry(roomNo(roomId), idNo(questionId, 'questionNo'), onlyUnanswered === true));
// 내 AI 가 한 번의 작업에서 고친 파일을 되돌립니다. 무엇을 되돌릴지는 화면이 아니라 이 Mac 의 기록(entryId 로 찾음)이 정합니다.
handle('ai:undo', (roomId, entryId) => orchestrator.undo(roomNo(roomId), uuid(entryId, 'entryNo')));
async function saveUndoCopy(scope, entryId) {
  needUser();
  const epoch = orchestrator.epoch, userId = orchestrator.me.id;
  const logs = orchestrator.logOf(scope);
  const current = () => logs.readLog(scope).find(e => e.id === entryId && !e.undo?.done)?.undo?.id;
  const id = current();
  if (!id) throw localError(t('main.app.theresNoEarlierFile'));
  const record = readUndoRecord(orchestrator.undoDir, id);
  if (!record.some(file => file.existed)) return { folder: null, files: [] };
  const dest = devEnv('ROOM_TEST_SAVE_DIR') || (await dialog.showOpenDialog(win, {
    properties: ['openDirectory', 'createDirectory'], message: t('desktop.dialog.pick.undoFolder'),
  })).filePaths[0];
  if (!dest) return null;
  if (orchestrator.epoch !== epoch || orchestrator.me?.id !== userId || current() !== id) throw localError(t('main.app.accountEditHistoryChanged'));
  const saved = await writePicked(() => copyUndoFiles(dest, record));
  shell.showItemInFolder(saved.folder);
  return saved;
}
handle('ai:undoCopy', (roomId, entryId) => saveUndoCopy(roomNo(roomId), uuid(entryId, 'entryNo')));
// 대화 되감기: 무엇을 되감을지는 이 Mac 의 기록(entryId 로 찾음)이 정하고, files 는 그 뒤에 고친 파일도 되돌릴지(참·거짓만)
handle('ai:rewind', (roomId, entryId, files) => orchestrator.rewind(roomNo(roomId), uuid(entryId, 'entryNo'), { files: files === true }));
// fileIds: "내 AI" 창에서 붙여 둔 파일들. 보낼 때 그 요청의 폴더로 옮기고, 내 AI 에게 그 폴더 하나만 읽기를 더 허용합니다.
// opts.quotes: 방의 대화에서 고른 글. 데이터 블록으로만 넘기고 내 AI 기록(이 Mac)에 함께 남깁니다.
// opts.command: "/" 목록에서 고른 명령으로 보냅니다. 이름은 그 AI 의 실제 목록(메인 프로세스가 읽어 둔 것)에서 다시 찾고,
// 없으면 보내지 않습니다(화면이 임의의 이름이나 스킬 경로를 넣을 수 없게).
// 보낼 때 함께 넘기는 "내 AI" 첨부 번호: 화면이 붙일 수 있는 수(AI_FILES_PER_MESSAGE)까지 받고, 넘으면 일부만 보내지 않고 거절합니다.
// (예전에는 앞 10개만 남기고 조용히 버려, 화면에는 붙어 있는데 내 AI 에게는 가지 않았음)
function aiFileIds(fileIds) {
  if (!Array.isArray(fileIds)) return [];
  if (fileIds.length > AI_FILES_PER_MESSAGE) throw localError(t('main.app.filesAtOnce', { max: AI_FILES_PER_MESSAGE }));
  return fileIds.map((id) => uuid(id, 'fileNo'));
}
handle('ai:chat', async (rawRoom, text, fileIds, opts) => {
  const roomId = roomNo(rawRoom);
  const body = cleanText(text, 100000, 'sendBody');
  const why = orchestrator.notReadyWhy(roomId, orchestrator.workspaceAi(roomId)); // 작업 공간 플랫폼(4단계 잔여 L1)
  if (why) throw localError(t('main.app.workAreaCantUsed', why));
  const still = holdSession();
  const ids = aiFileIds(fileIds);
  const posted = ids.some(id => aiFiles.staged.get(id)?.posted) ? postedContext(roomId) : null;
  const want = slashRequest(body, opts);
  let command = null;
  if (want) {
    const item = findRunnable(await slashItems(roomId, want.ai), want.name);
    if (!item) throw localError(t('main.app.couldntFindCommandSelect', { name: want.name }));
    command = { ai: want.ai, item };
  } else if (isAcpPlatform(orchestrator.workspaceAi(roomId))) ({ command } = await roomTyped(roomId, body, false)); // ACP 는 화면이 "/이름 …"을 글로 보내요
  const quotes = quotesInput(opts); // 방의 대화에서 고른 글(모양·상한을 확인한 것만)
  // 앱 명령으로 부르는 Codex 기능(/compact·/review·/init): 이 채널의 AI 가 Codex 일 때만
  const op = opRequest(opts);
  if (op && command) throw localError(t('main.app.selectOnlyOneCommand'));
  const target = reviewTargetInput(opts); // /review 의 검토 대상(Codex review/start 의 target)
  if (target && op !== 'review') throw localError(t('main.app.commandFormatIsntValid'));
  await aiFiles.ready(ids); // 껐다 켠 뒤 되살린 파일은 지금 꺼내요
  still();
  // 사라진 파일이 있으면 되풀이를 묻기 전에 알려요(글만 보내지 않음)
  if (!ids.every((id) => aiFiles.staged.get(id)?.roomId === roomId)) throw localError(t('chat.attachUi.postUnavailable'));
  await orchestrator.solo.roomElsewhere(roomId);
  await orchestrator.confirmServers(roomId);
  still();
  const sent = await orchestrator.chatAsked(roomId, confirmStops('chat'), (stopRepeats) => {
    still();
    const attach = posted
      ? commitPostedFiles(posted, ids)
      : ids.length ? aiFiles.commit(roomId, ids) : null;
    // via: 에이전트 탭에서 이어 간 작업 공간(서비스 봇 v2 PR 7)이 보낸 요청이면 'desk'. 두 화면이 같은 기록에 "에이전트 탭에서 보냄"을 보여요.
    // now: 일하는 중 [지금 보내기]로 파일·고른 글을 붙인 말(줄에 세운 뒤 곧바로 이어 넣음)
    try { orchestrator.chat(roomId, body, attach, command, quotes, op, target, opts?.via === 'desk' ? 'desk' : '', null, '', stopRepeats, '', null, null, opts?.now === true); } catch (e) { returnFiles(roomId, attach); throw e; }
  }, { command: !!(command || op) });
  if (!sent) throw Object.assign(localError(t('main.app.couldntProcessRequestPlease')), { code: 'cancelled' }); // 화면은 쓴 글을 되돌려 놓기만 해요
  return true;
});
// 일하는 중에 보내기(⌘Enter·보내기 단추): 지금 도는 내 대화·흐름 작업에 글을 이어 넣습니다. 글만 받고(파일·고른 글을 붙인 말은 ai:chat 의 now 로, 명령은 끝난 뒤 보내기로),
// 글의 상한은 ai:chat 과 같습니다. 끼워 넣지 못하면 { ok: false } 를 돌려주고 화면이 ai:chat 으로 줄을 세웁니다.
// ! 셸 모드: 내가 친 명령을 이 채널의 참고 폴더에서 실행합니다(승인 방식과 상관없이, Claude Code 의 ! 와 같음). 줄을 서고 [중지]로 멈춥니다.
// 셸 명령은 화면이 아니라 사람이 직접 친 것만 받습니다(화면에 끼어든 스크립트가 몰래 명령을 실행하지 못하게. 승인 단추와 같은 기준).
const needTypedCommand = () => { if (Date.now() - lastRealInput > INPUT_WINDOW_MS) throw localError(t('main.app.typeCommandYourselfSend')); };
handle('shell:omit', (scope, id) => {
  needUser();
  if (!orchestrator.omitShellNote(isSolo(scope) ? soloNo(scope) : roomNo(scope), uuid(id, 'entryNo'))) throw localError(t('main.app.outputBeingSentAlready'));
  return true;
});
handle('ai:shell', async (rawRoom, text) => {
  needTypedCommand();
  return roomShellRun(roomNo(rawRoom), cleanText(text, 4000, 'commandToRun'));
});
// 채널 작업 공간의 ! 셸 명령(Mac 입력칸과 폰의 turn.shell 이 같이 씀)
async function roomShellRun(roomId, command) {
  const why = orchestrator.notReadyWhy(roomId, orchestrator.workspaceAi(roomId));
  if (why) throw localError(t('main.app.commandsCantRunRight', why));
  orchestrator.shell(roomId, command, async () => {
    const snap = await orchestrator.conn.api('GET', `/api/rooms/${roomId}`);
    const bot = snap?.me?.ai;
    if (!bot || bot === 'none') throw localError(t('main.app.botRestingHere', { where: thisRoom(snap?.room, '에서는', t), kind: roomKind(snap?.room) })); // hangul-ok: Korean-only josa argument of a dictionary sentence
    const ai = orchestrator.workspaceAi(roomId, bot); // 셸 출력이 붙는 세션은 작업 공간 세션(4단계 검토 K4)
    const local = orchestrator.chatLocal(roomId);
    return { ai, cwd: local.folder || '', threadId: ai === 'codex' ? local.codexThreadId || '' : '' };
  });
  return true;
}
// 곁 질문(Claude /btw·Codex /side): 이 채널의 내 AI 세션 맥락을 보되 기록을 바꾸지 않는 일회용 질문. 답은 부른 곳에만 돌려줍니다(일하는 중에도 됨).
handle('ai:side', async (rawRoom, text, ask) => {
  const roomId = roomNo(rawRoom);
  const question = cleanText(text, 20000, 'questionBody');
  return orchestrator.side(roomId, question, async () => {
    const snap = await orchestrator.conn.api('GET', `/api/rooms/${roomId}`);
    const bot = snap?.me?.ai;
    if (!bot || bot === 'none') throw localError(t('main.app.botRestingHere', { where: thisRoom(snap?.room, '에서는', t), kind: roomKind(snap?.room) })); // hangul-ok: Korean-only josa argument of a dictionary sentence
    const ai = orchestrator.workspaceAi(roomId, bot); // 곁 질문은 작업 공간 세션의 맥락(4단계 검토 K4)
    const why = orchestrator.notReadyWhy(roomId, ai);
    if (why) throw localError(t('main.app.questionsCantAskedRight', why));
    const local = orchestrator.chatLocal(roomId);
    return { ai, cwd: local.folder || '', sessionId: (ai === 'codex' ? local.codexThreadId : local.claudeSessionId) || '', options: local.aiOptions?.[ai] };
  }, uuid(ask));
});
handle('ai:sideStop', (rawRoom, ask) => orchestrator.stopSide(roomNo(rawRoom), uuid(ask)));
handle('ai:steer', (rawRoom, text) => orchestrator.steer(roomNo(rawRoom), cleanText(text, 100000, 'sendBody')));
// 세션 정보 칸: 백그라운드 작업 멈추기(작업 번호는 실행부가 알려 준 모양만), 폴더의 git 정보(폴더는 메인이 그 채널의 참고 폴더·추가 폴더로만 정함)
const limitActionArg = (raw) => { if (!['cancel', 'now', 'accept', 'drop'].includes(raw)) throw localError(t('main.app.taskNumberIsntValid')); return raw; };
const taskNo = (raw) => { const s = String(raw ?? ''); if (!/^[\w.-]{1,120}$/.test(s)) throw localError(t('main.app.taskNumberIsntValid')); return s; };
// 보조 에이전트 상세를 여는 값: 번호 모양만 남겨요(Codex 자식 대화 번호에는 : 가 올 수 있음). 하나도 없으면 거절.
const agentRef = (raw) => {
  const r = raw && typeof raw === 'object' ? raw : {};
  const one = (v) => (typeof v === 'string' && /^[\w.:-]{1,120}$/.test(v) ? v : '');
  const ref = { taskId: one(r.taskId), toolUseId: one(r.toolUseId), thread: one(r.thread), rev: typeof r.rev === 'string' ? r.rev.slice(0, 200) : '' };
  if (!ref.taskId && !ref.toolUseId && !ref.thread) throw localError(t('main.app.taskNumberIsntValid'));
  return ref;
};
handle('ai:stopTask', (rawRoom, rawTask) => orchestrator.stopTask(roomNo(rawRoom), taskNo(rawTask)));
// 보조 에이전트 상세(설계 agent-activity P4): 받은 지시·그 에이전트의 대화·결과. 읽기만 해요.
handle('ai:agentLog', (rawRoom, ref) => orchestrator.agentLog(roomNo(rawRoom), agentRef(ref)));
// 한도 기다림 카드의 단추(지금 취소·지금 다시 시도·그 시각에 이어서 하기·그만두기, limitWait.mjs)
handle('ai:limitAction', (rawRoom, rawAction) => orchestrator.limitAction(roomNo(rawRoom), limitActionArg(rawAction)));
// 지금 앞에서 도는 명령·보조 AI 를 뒤로 보내기(Claude Code 의 Ctrl+B). 새로 실행하는 것이 없어 그 범위의 도는 실행에만 보냅니다.
handle('ai:background', (rawRoom) => orchestrator.backgroundNow(roomNo(rawRoom)));
// Codex 백그라운드 터미널 보기·모두 멈추기(Codex 의 /ps·/stop, 실험 API). 그 채널의 Codex 세션 것만.
handle('ai:terminals', (rawRoom) => orchestrator.terminals(roomNo(rawRoom)));
// Codex 목표 읽기·지우기(#11). 정하기는 ai:chat 의 /goal(op goal)로만(사람이 입력한 요청).
const goalAction = (raw) => { if (!['get', 'clear'].includes(raw)) throw localError(t('main.app.goalActionIsntValid')); return raw; };
// 폰 원격의 범위(홈 대화 이름·채널 번호) → 실행부의 범위
const remoteScopeNo = (scope) => (isSolo(scope) ? soloNo(scope) : roomNo(scope));
const REWIND_LIVE = new Set(['running', 'waiting', 'paused']);
/** 폰의 [여기서부터 다시]가 그 말에 되는지와 확인 창의 수(Mac AiChat 의 rewinds·rewindFileSelection·rewindStops 와 같은 판정) */
function remoteRewindCheck(scope, entryId) {
  const s = remoteScopeNo(scope);
  const solo = isSolo(scope);
  const log = (solo ? orchestrator.solo.logs : orchestrator.logs).readLog(s);
  const ai = solo ? parseSolo(s)?.ai : orchestrator.workspaceAi(s);
  const can = rewindable(log).has(entryId) && !isAcpPlatform(ai) && !orchestrator.running.has(s) && !orchestrator.sessionBusyReason(s);
  const { files, legacy } = rewindFileSelection(log, entryId);
  const stops = (orchestrator.live.extra(s).tasks || []).filter((x) => REWIND_LIVE.has(x?.state) && !x.fg);
  const repeats = stops.filter((x) => x.kind === 'repeat').length;
  return { can, files, legacy, stops: { jobs: stops.length - repeats, repeats } };
}
handle('ai:goal', (rawRoom, rawAction) => orchestrator.goal(roomNo(rawRoom), goalAction(rawAction)));
handle('ai:stopTerminals', (rawRoom) => orchestrator.stopTerminals(roomNo(rawRoom)));
// 폴더 하나의 git 정보. 읽지 못하면 failed(화면이 '바뀐 파일이 없어요' 대신 다시 하기를 보임)
const readGitInfo = (dir) => gitInfo(dir).then((git) => ({ git }), () => ({ git: null, failed: true }));
handle('ai:gitInfo', async (rawRoom) => {
  const roomId = roomNo(rawRoom);
  const folder = store.room(roomId).folder;
  if (!orchestrator.me || !folder || orchestrator.folderState(roomId) !== 'ok') return [];
  // 변경 사항 창이 쓸 git 폴더도 처음 보는 때 기억해요(reviewGitDirs). 작업 공간 worktree 는 레코드로 확인하므로 참고·추가 폴더만.
  for (const dir of [folder, ...orchestrator.extraFolders(roomId)].slice(0, 6)) void rememberGitDir(dir, reviewGitDirs);
  return Promise.all([folder, ...orchestrator.extraFolders(roomId)].slice(0, 6).map(async (dir) => ({ name: basename(dir), path: dir, ...(await readGitInfo(dir)) })));
});
handle('ai:gitRefs', async (rawRoom) => {
  const roomId = roomNo(rawRoom);
  const folder = store.room(roomId).folder;
  if (!orchestrator.me || !folder || orchestrator.folderState(roomId) !== 'ok') return null;
  return gitRefs(folder);
});
// 변경 사항 창(검토, gitReview.mjs): 폴더는 ai:gitInfo 와 같은 판정(참고 폴더가 있음)으로 메인이 정하고(작업 폴더 + 추가 폴더), 화면은 폴더 번호·범위·경로·묶음 번호·지문만 보내요.
// 바꾸는 요청은 로그인한 사람만, 되돌리기는 늘 메인의 확인 창을 거치고, 새 파일은 휴지통으로 옮겨요.
// 폰의 변경 사항 읽기(remoteReview.mjs runRemoteReview)가 기대는 Mac 쪽: 폴더는 Mac 화면과 같은 판정(reviewRoomDirs·solo.fileContext), 차례는 그 범위의 기록에서만 찾아요.
// 폰이 가리킨 차례가 지난 대화에 있을 수 있어 홈 대화는 플랫폼 기록의 앞 2쪽까지 찾아봐요(채널은 기록만).
const remoteReviewHost = {
  roomUnavailable: (roomId) => orchestrator.roomUnavailable(roomNo(roomId)),
  roomDirs: (roomId) => reviewRoomDirs(roomNo(roomId)),
  soloContext: (key) => orchestrator.solo.fileContext(soloNo(key)),
  entry: async (scope, id) => {
    const isSoloScope = scope.key !== undefined;
    const no = isSoloScope ? soloNo(scope.key) : roomNo(scope.roomId);
    const hit = (await orchestrator.shellAttachmentLog(no)).find((e) => e?.id === id);
    if (hit || !isSoloScope) return hit || null;
    let cursor = null;
    for (let i = 0; i < 2; i++) {
      const page = await orchestrator.solo.history(no, cursor).catch(() => null);
      const found = (page?.entries || []).find((e) => e?.id === id);
      if (found) return found;
      cursor = page?.cursor || null;
      if (!cursor) return null;
    }
    return null;
  },
  get known() { return reviewGitDirs; },
};
const reviewRoomDirs = (roomId) => {
  const folder = store.room(roomId).folder;
  if (!orchestrator.me || !folder || orchestrator.folderState(roomId) !== 'ok') return [];
  // 첫 폴더는 에이전트가 실제로 고치는 곳: 작업 공간이 있으면 그 작업 폴더(worktree 모드면 작업 공간의 worktree), 없으면 참고 폴더.
  // worktree 모드는 레코드를 함께 넘겨, 작업 폴더 안의 `.git` 대신 레코드로 확인한 관리 폴더로 git 을 불러요(gitReview.mjs openRepo).
  const ws = workspaces.get(roomId);
  const work = ws?.mode === 'worktree' && ws.cwd ? { path: ws.cwd, rec: ws, name: basename(ws.folder || folder) } : orchestrator.chatLocal(roomId).folder || folder;
  return [work, ...orchestrator.extraFolders(roomId)].slice(0, REVIEW_FOLDERS_MAX);
};
// 되돌리기 확인: 모두 되돌리기·새 파일을 휴지통으로 옮기는 되돌리기는 macOS 대화 상자(화면이 답할 수 없음), 그 밖(묶음·고친 파일)은 화면 안 확인 모달
const reviewNative = async (text) => {
  if (devEnv('ROOM_TEST_AUTO')) return (await confirmBox(text)).ok;
  const [message, ...rest] = String(text.message || '').split('\n');
  const opts = { type: 'warning', message, detail: rest.join('\n'), buttons: [text.approve, t('common.cancel')], defaultId: 1, cancelId: 1, noLink: true }; // macOS 는 첫 단추가 오른쪽: 앱 안 확인 창과 같은 [취소] [되돌리기] 차례, Return 은 취소
  return (win && !win.isDestroyed() ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)).response === 0;
};
// 폴더마다 처음 본 git 폴더(rev-parse --absolute-git-dir·--git-common-dir 의 실제 경로)를 이 Mac 에 기억해요(gitReview.mjs openRepo):
// 에이전트가 작업 폴더의 .git 을 다른 곳의 가짜 git 폴더로 바꾸면 git_link_changed. 세션 정보의 git 정보를 처음 읽을 때도 기억해요. 최근 300개.
const reviewGitDirs = {
  get: (top) => { const all = store.get('reviewGitDirs'); return all && typeof all === 'object' && Object.hasOwn(all, top) ? all[top] : null; },
  set: (top, v) => {
    const all = { ...(store.get('reviewGitDirs') || {}) };
    all[top] = { gitDir: String(v.gitDir), common: String(v.common) };
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 300))) delete all[k];
    store.set('reviewGitDirs', all);
  },
};
const reviewWrite = { confirm: async (info) => (reviewConfirmNative(info) ? reviewNative(reviewRevertText(info)) : (await confirmBox(reviewRevertText(info))).ok), trash: (path) => shell.trashItem(path), known: reviewGitDirs };
handle('ai:reviewList', async (rawRoom, raw) => { const roomId = roomNo(rawRoom); return reviewListIn(reviewRoomDirs(roomId), reviewInput(raw), { known: reviewGitDirs }); });
handle('ai:reviewDiff', async (rawRoom, raw) => { const roomId = roomNo(rawRoom); return reviewDiffIn(reviewRoomDirs(roomId), reviewInput(raw), { known: reviewGitDirs }); });
handle('ai:reviewAct', async (rawRoom, raw) => { needUser(); const roomId = roomNo(rawRoom); return reviewActIn(reviewRoomDirs(roomId), reviewInput(raw, { act: true }), reviewWrite); });
// 내 AI 입력칸의 "/" 목록: 그 방의 작업 폴더에서 그 AI 가 쓸 수 있는 명령·스킬·MCP(토큰을 쓰지 않는 조회, 잠깐 캐시)
// force: 창을 새로 열었거나 AI 를 바꾼 뒤 처음 묻는 것이면 캐시를 건너뜁니다.
// 읽지 못했으면(폴더가 아직 준비되지 않은 것 포함) 빈 목록이 아니라 null: 화면이 읽은 것으로 치지 않고 다음에 다시 물어요(solo:commands 도 같음).
function slashItems(roomId, ai, force = false) {
  if (isAcpPlatform(ai)) return Promise.resolve(withToolItems(ai, acpSlashItems(acpPool.commands(`room:${roomId}`, ai)), { own: acpPool.ownTools(ai, store.room(roomId).folder) })); // ACP: 그 채널 세션이 알린 명령
  if (fakeAi?.commands) return Promise.resolve(withToolItems(ai, fakeAi.commands(ai)));
  const folder = store.room(roomId).folder;
  if (!folder || orchestrator.folderState(roomId) !== 'ok') return Promise.resolve(null);
  return (ai === 'codex' ? codexCommands(folder, { force }) : claudeCommands(folder, { force })).then((items) => withToolItems(ai, items)).catch(() => null);
}
handle('ai:commands', async (rawRoom, rawAi, force) => shownSlashItems(await slashItems(roomNo(rawRoom), optionAi(rawAi), force === true)));
// 내가 쓴 글 속의 스킬을 실행에 붙일 때 읽는 목록(orchestrator.skillsFor). 화면의 "/" 목록과 같은 것이고 경로는 여기서만 써요.
orchestrator.agentItems = async (scope, ai) => (typeof scope === 'number' ? slashItems(scope, ai) : soloSlash(ai, (await orchestrator.solo.fileContext(scope)).cwd, false, scope));
// 내 AI 입력칸의 @파일·@폴더 멘션: 그 채널의 참고 폴더(와 추가 폴더) 안의 파일·폴더를 검색합니다. 폴더가 준비되지 않았으면 빈 목록.
// 목록은 이 Mac 의 메모리에만 두고(mentionIndex.mjs: .gitignore·비밀값 규칙·상한), 서버로 보내지 않습니다.
const mentionRoot = (dir, prefix = '') => ({ dir, label: basename(dir), prefix });
async function roomMentions(rawRoom, query) {
  const roomId = roomNo(rawRoom);
  const q = mentionQuery(query);
  if (!orchestrator.me || orchestrator.roomUnavailable(roomId)) return { items: [], partial: false };
  const folder = store.room(roomId).folder;
  if (!folder || orchestrator.folderState(roomId) !== 'ok') return { items: [], partial: false };
  return mentions.search([mentionRoot(folder), ...orchestrator.extraFolders(roomId).map((d) => mentionRoot(d, `${d.replace(/\/+$/, '')}/`))], q);
}
handle('ai:mentions', roomMentions);
// /memory: 이 채널의 AI 가 읽는 지침 파일(CLAUDE.md·AGENTS.md) 목록과 편집기에서 열기. 경로는 화면이 보내지 않고 번호로만 고릅니다.
// 내 대화의 작업 폴더(작업 공간이 있으면 그 폴더). /memory 는 작업 기억 진입 파일도 보여요(memoryFiles.mjs).
const roomFolderOk = (roomId) => orchestrator.chatCwd(roomId);
const roomMemoryOpts = (roomId) => { const ws = workspaces.get(roomId); return ws ? { workspace: ws } : {}; };
handle('ai:memory', (rawRoom, rawAi) => { needUser(); const roomId = roomNo(rawRoom); return memoryList(cliProvider(aiNo(rawAi), 'guideFile'), roomFolderOk(roomId), roomMemoryOpts(roomId)); });
handle('ai:memoryOpen', async (rawRoom, rawAi, id) => {
  needUser();
  const roomId = roomNo(rawRoom);
  const r = await shell.openPath(memoryPath(cliProvider(aiNo(rawAi), 'guideFile'), roomFolderOk(roomId), countNo(id), roomMemoryOpts(roomId)));
  if (r) throw localError(t('main.app.couldntOpenEditor'));
  return true;
});
// 놓친 내용 요약: 결과는 "내 AI" 창에만 보입니다(방에 올리지 않음).
handle('ai:summarize', (roomId, afterId) => orchestrator.summarize(roomNo(roomId), countNo(afterId)));
// 방을 열거나 내 AI 창을 열 때: 그 방에서 지금 쓰는 중인 진행과 줄 서 있는 요청(메모리에만 있음)
handle('ai:live', (roomId) => withTouched(roomNo(roomId), orchestrator.live.snapshot(roomNo(roomId))));
handle('ai:reviews', () => (orchestrator.me ? orchestrator.reviewRooms() : {}));
// 줄 서 있는 내 요청을 빼거나(cancel), 멈춘 뒤 기다리던 것을 이어 보냅니다(send). 뺀 요청에 붙였던 파일은 붙여 둔 것으로 돌려놓습니다(입력칸에 글과 함께).
handle('ai:queue', async (rawRoom, id, action) => {
  const roomId = roomNo(rawRoom);
  const mode = action === 'steer' ? 'steer' : action === 'send' ? 'send' : 'cancel';
  const out = await orchestrator.queueAction(roomId, uuid(id, 'requestNo'), mode);
  return mode === 'steer' ? out : out ? { text: out.text, files: returnFiles(roomId, out), ...(out.quotes ? { quotes: out.quotes } : {}) } : true;
});
handle('ai:rewrite', (roomId, text, style) => {
  if (!orchestrator.me) throw localError(t('main.app.signUse'));
  return orchestrator.rewrite(roomNo(roomId), cleanText(text, 20000, 'rewriteBody'), style);
});
handle('reminders:list', () => reminderView());
// 글 하나에 다시 알림을 걸거나(at: ISO 시각) 지웁니다(at: null). 내 차례에서 연 다시 볼 것도 null 로 지웁니다.
handle('reminders:set', (roomId, messageId, threadId, at) => {
  if (at !== null && typeof at !== 'string') throw localError(t('main.app.reminderTimeIsntValid'));
  reminders.set(roomId, messageId, threadId, at);
  scheduleReminders();
  const view = reminderView();
  send('reminders:changed', view);
  return view;
});
// 스레드 모아 보기: 목록(요약은 방 서버, 미리보기는 이 Mac 의 사본)과 팔로우 끊기(목록에서만 뺌)
handle('threads:hidden', () => threads.hidden()); // 이 Mac 의 알림 목록에서 숨긴 스레드(새 답글 스레드는 방 서버에서 받음)
handle('threads:unfollow', (roomId, threadId) => {
  threads.unfollow(roomId, threadId);
  send('threads:changed');
  return true;
});
// 예약 전송: 목록(본문 포함, 이 Mac 의 화면에만)·예약하기·지금 보내기(보내지 못한 것은 다시 보내기)·취소(본문을 돌려줘 입력칸으로 되돌리거나 버림)
const scheduleId = (id) => { if (typeof id !== 'string' || !/^s[\w-]{8,62}$/.test(id)) throw localError(t('main.app.scheduledMessageNumberIsnt')); return id; };
handle('scheduled:list', () => scheduledView());
handle('scheduled:add', (roomId, payload, at) => {
  needUser();
  scheduled.add(roomNo(roomId), cleanPayload(payload, TEXT_MAX), at);
  onScheduled();
  return scheduledView();
});
handle('scheduled:sendNow', (id) => {
  needUser();
  // 시각을 지금으로 당겨 기다림으로 돌립니다(보내는 중이면 그대로). 같은 clientId 를 그대로 쓰므로 겹쳐 눌러도 한 번만 올라갑니다.
  if (!scheduled.update(scheduleId(id), (x) => (x.state === 'sending' ? x : { ...x, state: 'waiting', at: new Date().toISOString(), tries: 0, tryAfter: 0, error: '' }))) throw localError(t('main.app.couldntFindScheduledMessage'));
  onScheduled();
  fireScheduled();
  return scheduledView();
});
handle('scheduled:cancel', (id) => {
  needUser();
  const item = scheduled.get(scheduleId(id));
  if (!item) throw localError(t('main.app.couldntFindScheduledMessage'));
  if (item.state === 'sending') throw localError(t('main.app.itsBeingSentSo'));
  scheduled.update(item.id, () => null);
  onScheduled();
  return { text: item.payload.body, roomId: item.roomId };
});
handle('scheduled:dismissLate', () => {
  scheduledLate = [];
  send('scheduled:changed', scheduledView());
  return true;
});
handle('bookmarks:refs', () => bookmarks.refs());
handle('bookmarks:list', () => bookmarks.list());
handle('bookmarks:set', async (roomId, messageId, on) => {
  if (typeof on !== 'boolean') throw localError(t('main.app.saveOptionIsntValid'));
  const refs = await bookmarks.set(roomId, messageId, on);
  send('bookmarks:changed', refs);
  return refs;
});
// 1:1 대화 나가기: 방 서버가 내 시작점을 마지막 글로 올리면, 이 Mac 에 받아 둔 그 앞의 대화·첨부·찾기 색인·북마크도 지웁니다.
// 같은 계정의 다른 기기는 방 서버가 보내는 room.cleared 로 같은 일을 합니다. 열쇠와 열쇠 기억은 건드리지 않습니다(구성원 그대로).
function clearLocalRoom(roomId, upTo) {
  if (!Number.isSafeInteger(roomId) || roomId <= 0 || !Number.isSafeInteger(upTo) || upTo < 0) return;
  reviewDrafts.drop(roomId);
  chats.clearRoom(roomId, upTo);
  chats.flush();
  search.clearRoom(roomId, upTo);
  const refs = bookmarks.dropRoom(roomId, upTo);
  if (refs) send('bookmarks:changed', refs);
  if (reminders.dropRoom(roomId, upTo)) onReminders();
  if (threads.dropRoom(roomId, upTo)) send('threads:changed');
  if (scheduled.dropRoom(roomId)) onScheduled(); // 나간 다이렉트 메시지에 예약해 둔 메시지는 보내지 않습니다.
}
handle('room:clear', async (rawRoom) => {
  const roomId = roomNo(rawRoom);
  const out = await content.request('POST', `/api/rooms/${roomId}/clear`);
  clearLocalRoom(roomId, Number(out?.fromId) || 0);
  return { fromId: Number(out?.fromId) || 0 };
});
// 삭제된 방의 이 Mac 자료 정리(roomPurge.mjs): 받아 둔 대화·찾기 색인·북마크뿐 아니라 그 방에서 돌던 내 AI 작업과 승인 대기,
// 내 AI 기록·첨부, 방별 상태(폴더 경로·세션 번호·스위치 값·작업 흐름 상태)까지 지웁니다. 쓰다 만 글은 화면이 같은 알림을 받고 지웁니다.
// 방 하나의 대화 사본을 지울 때 쓰는 것들(roomPurge.mjs 의 dropRoomCopy·sweepLeftCopies)
const onReminders = () => { scheduleReminders(); send('reminders:changed', reminderView()); };
const onThreads = () => send('threads:changed');
const roomCopyDeps = () => ({ chats, search, bookmarks, onBookmarks: (refs) => send('bookmarks:changed', refs), reminders, onReminders, threads, onThreads, scheduled, onScheduled });
// "빠진 방" 표시: 계정·서버마다 따로, 이 Mac 의 설정 파일에 둡니다(방 번호 → 표시한 때).
const leftMarks = (scope) => ({ ...((store.get('leftRooms') || {})[scope] || {}) });
const saveLeftMarks = (scope, marks) => store.set('leftRooms', { ...(store.get('leftRooms') || {}), [scope]: marks });
function noteLeftRoom(roomId) {
  reviewDrafts.drop(roomId);
  void retireWorkspace(roomId); // 나간 대화(직접 나감·빠짐)의 작업 공간 정리: 변경이 없으면 닫고, 있으면 작업 폴더를 남김
  const scope = bookmarks.scope();
  if (!scope) return;
  const marks = leftMarks(scope);
  if (markLeft(marks, roomId, Date.now())) saveLeftMarks(scope, marks);
}
async function sweepLeft(joined) {
  const scope = bookmarks.scope();
  if (!scope) return;
  const marks = leftMarks(scope);
  const out = await sweepLeftCopies(joined, {
    ...roomCopyDeps(), marks,
    // 그 방이 없다는 답(404 no_room)을 방 서버가 분명히 줬을 때만 '빠짐'으로 봅니다. 요청 실패나 그 밖의 답은 모름입니다.
    check: async (roomId) => {
      try {
        await conn.api('GET', `/api/rooms/${roomId}?limit=1`);
        return 'member';
      } catch (e) {
        return e?.status === 404 && e?.code === 'no_room' ? 'gone' : 'unknown';
      }
    },
  });
  if (bookmarks.scope() !== scope) return; // 그사이 계정이 바뀜: 표시를 저장하지 않습니다(지운 것이 있어도 그 계정의 보관소에서 지운 것).
  if (out.changed) saveLeftMarks(scope, marks);
  // 작업 공간: 목록에 없는 방 가운데 방 서버가 들어갈 수 없다고 분명히 답한 방(꺼져 있던 동안 나가거나 지워진 것 포함)의 작업 공간을 정리해요.
  // 서버·계정은 정리 바로 앞에서 다시 확인해요(기다리는 사이 바뀌면 새 계정의 같은 방 번호를 정리하지 않게, roomPurge.sweepWorkspaces).
  const base = store.scopeBase(), user = orchestrator.me?.id;
  await sweepWorkspaces({
    joined, rooms: workspaces.rooms(), isOrphan: (id) => !!workspaces.get(id)?.orphan,
    sameScope: () => bookmarks.scope() === scope && store.scopeBase() === base && orchestrator.me?.id === user,
    check: (id) => conn.api('GET', `/api/rooms/${id}?limit=1`).then(() => 'member', (e) => (roomGoneError(e) ? 'gone' : 'unknown')),
    retire: (id) => retireWorkspace(id),
  });
  if (out.dropped.length) appLog.info('room', `빠진 지 7일이 지난 방의 사본을 지웠어요 (${out.dropped.length}개)`); // hangul-ok: log
}
function purgeLocalRoom(roomId) {
  reviewDrafts.drop(roomId);
  fileKeep.drop(fileKeep.list().filter((r) => r.roomId === roomId).map((r) => r.id)); // 붙여 두고 보내지 않은 파일
  const title = knownRoomTitle(roomId); // 아래에서 찾기 색인까지 지우기 전에
  const scope = bookmarks.scope();
  purgeRoom(roomId, {
    orchestrator, approvals: pendingApprovals, chats, search, bookmarks, logs: { dropLog }, aiFiles, store, solo: soloStore,
    onBookmarks: (refs) => send('bookmarks:changed', refs), reminders, onReminders, threads, onThreads, scheduled, onScheduled,
    sameScope: () => bookmarks.scope() === scope,
  }).catch((e) => appLog.warn('room', '삭제된 방의 자료를 정리하지 못했어요', e)).then(() => { if (bookmarks.scope() === scope) return retireWorkspace(roomId, title); }); // hangul-ok: log
}
// 방 삭제(구성원이 나 혼자인 방): 방 서버에서 방을 지운 뒤, 이 Mac 에 남아 있던 그 방의 자료를 모두 지웁니다.
// 같은 계정의 다른 기기는 방 서버가 보내는 rooms.changed(deleted·mine)로 같은 일을 합니다.
handle('room:delete', async (rawRoom) => {
  const roomId = roomNo(rawRoom);
  await content.request('DELETE', `/api/rooms/${roomId}`);
  purgeLocalRoom(roomId);
  closeRoomWindow(roomId);
  return true;
});
handle('ui:ready', (e) => primaryNavigation.markReady(e.sender), { sender: true });
// 창 머리(끌기 영역)를 더블클릭: macOS 설정대로 확대/축소·최소화(titleBar.mjs). 사용자 점검에서 더블클릭해도 아무 일이 없었음.
handle('window:titleDoubleClick', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  let pref = '';
  try { pref = process.platform === 'darwin' ? systemPreferences.getUserDefault('AppleActionOnDoubleClick', 'string') : ''; } catch { /* 설정을 읽지 못하면 기본(확대/축소) */ }
  return applyTitleDoubleClick(w, pref);
}, { sender: true });
// 별도 창이 스스로 닫힐 때(채널을 잃음·나감): 앱이 닫는 창이라 '남은 것' 확인을 거치지 않습니다(더 쓸 수 없는 채널의 첨부를 묻지 않게).
handle('window:closeSelf', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (!w || w === win || w.isDestroyed()) return false;
  closingByApp.add(w);
  w.close();
  return true;
}, { sender: true });
// ⌘W 로 창 닫기: 화면의 window.close() 는 창의 'close' 를 거치지 않고 바로 닫아, 적던 값을 저장하지도 쓰던 글을 묻지도 않아요. 빨간 닫기 단추와 같은 길로 닫아요.
handle('window:close', (e) => { BrowserWindow.fromWebContents(e.sender)?.close(); }, { sender: true });
handle('window:openInMain', (roomId, messageId, threadId) => {
  if (!orchestrator.me) throw localError(t('main.app.signUse'));
  const navigation = {
    roomId: roomNo(roomId),
    messageId: messageId ? idNo(messageId, 'messageNo') : null,
    threadId: threadId ? idNo(threadId, 'threadNo') : null,
  };
  showPrimaryWindow();
  primaryNavigation.send('ui:openRoom', navigation);
  return true;
});
handle('window:openRoom', async (rawRoom) => {
  if (!orchestrator.me) throw localError(t('main.app.signUse'));
  const roomId = roomNo(rawRoom);
  const scope = bookmarks.scope();
  const snapshot = await content.request('GET', `/api/rooms/${roomId}`);
  if (bookmarks.scope() !== scope) throw localError(t('main.app.accountChangedSoWindow'));
  if (!snapshot.me) throw localError(t('main.app.onlyChannelsDirectMessages'));
  const existing = roomWindows.get(roomId);
  if (existing && !existing.isDestroyed()) { existing.show(); existing.focus(); return true; }
  createWindow(roomId);
  return true;
});
// 이 Mac 의 기록이 있는데 읽지 못하면 빈 대화로 보이지 않게 던져요. 화면(Mac·폰)이 까닭과 [다시 시도]를 보여요. 그사이 주고받은 줄은 창에 새 줄이 올 때와 같은 길로 보내요.
async function needLog(roomId, late = null) {
  if (await reopenLog(roomId)) return;
  if (late) for (const entry of orchestrator.shellAttachmentLog(roomId)) late('ai:log', { roomId, entry });
  throw localError(t('solo.ui.histFailed'));
}
handle('ai:log', async (roomId) => { await needLog(roomNo(roomId), send); const log = await orchestrator.shellAttachmentLog(roomNo(roomId)); void orchestrator.settleHandoffs(roomNo(roomId)); return withTouched(roomNo(roomId), log, log); });
// 기록을 지우면 그 방에서 내 AI 에게 붙였던 파일도 함께 지웁니다.
handle('ai:reviewEdit', (event, rawRoom, rawEntry, field, value) => {
  needUser();
  const roomId = roomNo(rawRoom), entryId = uuid(rawEntry, 'reviewNo');
  const popoutRoom = windowRoom(event.sender);
  if ((popoutRoom && popoutRoom !== roomId) || orchestrator.roomUnavailable(roomId)) return;
  if (!['share', 'sources'].includes(field) || typeof value !== 'string') throw localError(t('main.app.answerReviewInputIsnt'));
  const entry = readLog(roomId).find(row => row.id === entryId);
  if (entry) reviewDrafts.edit(popoutRoom, roomId, entry, field, cleanText(value, field === 'share' ? 20000 : 2000));
  if (entry && !popoutRoom) pushReviewDraft(roomId, entry.id); // 그 방을 보는 폰도 Mac 에서 고친 글로(폰은 주 창의 보관소를 봐요)
}, { sender: true });
handle('ai:clearLog', (rawRoom) => clearRoomLog(roomNo(rawRoom)));
function clearRoomLog(roomId) { // 폰의 작업 공간 ⋯ [기록 삭제]도 같은 길
  // 일하는 중에 지우면 도는 답·진행이 지운 기록 뒤에 다시 붙어 섞입니다. 끝난 뒤에 지웁니다.
  // 줄 서 있는 요청·백그라운드 작업도 같습니다(끝난 뒤 지운 기록에 다시 씀).
  if (orchestrator.jobs.has(roomId) || orchestrator.busyRooms().some((b) => b.roomId === roomId && !b.quiet && !b.idle)) throw Object.assign(localError(t('main.app.workAreaBusySo')), { code: 'busy' });
  if (unreadLog(roomId)) throw localError(t('solo.ui.histFailed')); // 남길 줄을 가릴 수 없어 지우지 않아요
  orchestrator.clearShellAttachments(roomId);
  // 남기는 답(확인 대기)의 고쳐 쓰던 초안은 그대로 두고, 지우는 답의 초안만 지웁니다.
  const before = readLog(roomId);
  for (const e of before) if (e.type === 'answer' && !keptOnClear(e)) reviewDrafts.drop(roomId, e.id);
  clearLog(roomId);
  orchestrator.pruneTaskPlaces(roomId, before); // 지운 맡긴 일의 작업용 폴더·세션 기록
  aiFiles.clearRoom(roomId);
  const log = orchestrator.shellAttachmentLog(roomId);
  return withTouched(roomId, log, log); // 남긴 줄(확인 대기): 화면이 따로 다시 읽다 실패해 빈 기록처럼 보이지 않게
}
// 공유 글에 붙일 첨부 번호: 5개를 넘으면 잘라 버리지 않고 거절합니다(빠진 파일이 서버에 붙지 않은 채 남지 않게).
function shareFiles(list) {
  if (!Array.isArray(list)) return [];
  if (list.length > 5) throw localError(t('main.app.upload5FilesOnce'));
  return list.map(fileNo);
}
handle('ai:reviewWorkspaceDecision', (rawRoom, messageId) => orchestrator.reviewWorkspaceDecision(roomNo(rawRoom), idNo(messageId, 'message'), { confirmRepeats: confirmStops('carry') }));
// 답과 함께 남길 판정은 사람이 고른 셋 가운데 하나예요(고르지 않은 채 남기지 않게)
function replyOutcome(value) {
  if (!['approve', 'conditional', 'reject'].includes(value)) throw localError(t('errors.bad_outcome'));
  return value;
}
handle('ai:share', (roomId, text, opts) => orchestrator.share(roomNo(roomId), cleanText(text, 20000, 'shareBody'), {
  ...(opts?.replyQuestion ? { confirmDecision: opts.confirmDecision === true, ...(opts.confirmDecision === true ? { outcome: replyOutcome(opts.outcome) } : {}), replyQuestion: { questionId: idNo(opts.replyQuestion.questionId, 'message'), questionRev: opts.replyQuestion.questionRev } } : {}),
  questionTo: opts?.questionTo ? idNo(opts.questionTo, 'owner') : undefined, needsDecision: opts?.needsDecision === true, decisionKind: opts?.decisionKind === 'review' ? 'review' : undefined,
  files: shareFiles(opts?.files), clientId: opts?.clientId === undefined ? undefined : uuid(opts.clientId, 'shareNo'),
  // 그 답을 만든 플랫폼(표시용, 작업 공간 기록의 답 줄): 짧은 문자열만 넘기고 실행부가 아는 플랫폼인지 봐요.
  ...(typeof opts?.platform === 'string' && opts.platform.length <= 40 ? { platform: opts.platform } : {}),
  ...(typeof opts?.deliver === 'string' && opts.deliver.length <= 20000 ? { deliver: opts.deliver } : {}), // 그 답의 전달 항목 목록(글을 고치지 않았을 때만 옴)
}));
handle('ai:review', (roomId, entryId, action, edited) => {
  if (!['share', 'discard', 'retry'].includes(action)) throw localError(t('main.app.couldntProcessRequestPlease'));
  const fix = edited && typeof edited === 'object' ? { share: cleanText(edited.share, 20000, 'postBody'), ...(edited.sources !== undefined ? { sources: cleanText(edited.sources, 2000, 'sources') } : {}) } : edited === undefined || edited === null ? undefined : cleanText(edited, 20000, 'postBody');
  return orchestrator.resolveReview(roomNo(roomId), uuid(entryId, 'entryNo'), action, fix);
});
// ---------- 작업 흐름(docs/flow-design.md 9절): 할 일, 내 AI의 제안·작업·결과, 단계 넘기기
handle('tasks:list', async (roomId) => (await content.listTasks(roomNo(roomId))));
handle('tasks:add', (roomId, items) => content.addTasks(roomNo(roomId), taskItems(items)));
handle('tasks:update', (roomId, taskId, patch) => content.updateTask(roomNo(roomId), idNo(taskId, 'taskNo'), taskPatch(patch)));
handle('flow:advance', (roomId, from, force, next) => orchestrator.flowAdvance(roomNo(roomId), stageNo(from), force === true, advanceNext(next)).then((r) => r.room));
// "이 단계에서 할 일 없음" 표시를 손으로 남기거나 지웁니다(AI가 판단하는 단계). 이유 한 줄은 내용 계층이 잠가 올립니다.
handle('flow:pass', (roomId, stageId, on, note) => (on === true ? content.passStage(roomNo(roomId), stageNo(stageId), { note: cleanText(note, 200, 'reason') }) : content.cancelPass(roomNo(roomId), stageNo(stageId))));
handle('flow:state', (roomId) => orchestrator.flowState(roomNo(roomId)));
// 이번 실행에서 흐름 상태를 알린 방들의 지금 상태. 화면이 켜지면서 한 번 읽어, 구독하기 전에 나간 알림(확인할 제안·결과)을 놓치지 않습니다.
handle('flow:states', () => (orchestrator.me ? orchestrator.flowStates() : []));
handle('flow:setAuto', (roomId, on) => orchestrator.flowSetAuto(roomNo(roomId), on === true));
handle('flow:answerPlan', (roomId, id, condition, answer) => orchestrator.flow.plan(roomNo(roomId), false, {
  id:uuid(id, 'proposalNo'), condition:cleanText(condition, 1000, 'waitCondition'), answer:cleanText(answer, 4000, 'conditionAnswer'),
}));
handle('flow:plan', (roomId, fresh) => orchestrator.flowPlan(roomNo(roomId), fresh === true));
handle('flow:brief', (roomId, action, entryId, text) => {
  if (!['confirm', 'correct'].includes(action)) throw localError(t('main.app.couldntProcessRequestPlease'));
  return orchestrator.flowAnswerBrief(roomNo(roomId), action, uuid(entryId, 'entryNo'), action === 'correct' ? cleanText(text, 1000, 'fixBody') : '');
});
// Channel direction (piece 1): the direction card's clicks. Answers are only ever this person's own click; rows are checked here and again in the runner.
const DIRECTION_ACTIONS = ['answer', 'post', 'propose', 'revise', 'discard'];
const directionRows = (rows) => {
  const entries = rows && typeof rows === 'object' && !Array.isArray(rows) ? Object.entries(rows) : [];
  if (!entries.length || entries.length > 12 || entries.some(([, v]) => !['agree', 'change', 'object'].includes(v))) throw localError(t('main.app.couldntProcessRequestPlease'));
  return Object.fromEntries(entries.map(([k, v]) => [stageNo(k), v]));
};
const directionFields = (f) => (f && typeof f === 'object' && !Array.isArray(f) ? { produce: cleanText(f.produce, 160, 'fixBody'), done: cleanText(f.done, 160, 'fixBody') } : null);
handle('flow:direction', (roomId, action, payload) => {
  if (!DIRECTION_ACTIONS.includes(action)) throw localError(t('main.app.couldntProcessRequestPlease'));
  const id = roomNo(roomId);
  const p = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
  if (action === 'answer') return orchestrator.flowDirectionAnswer(id, idNo(p.rev), directionRows(p.rows), cleanText(p.note, 200, 'reason'));
  if (action === 'post') return orchestrator.flowDirectionPost(id, uuid(p.entryId, 'entryNo'));
  if (action === 'propose') return orchestrator.flowDirectionPropose(id, p.draftId == null ? null : uuid(p.draftId, 'entryNo'), countNo(p.baseRev));
  if (action === 'revise') {
    const fields = directionFields(p.fields);
    const instruction = cleanText(p.instruction, 1000, 'fixBody');
    if (!fields && !instruction.trim()) throw localError(t('main.app.couldntProcessRequestPlease'));
    return orchestrator.flowDirectionRevise(id, stageNo(p.stageId), fields, fields ? '' : instruction);
  }
  return orchestrator.flowDirectionDiscard(id);
});
// Re-review and consults (pieces 2·3). Every one is this person's own click: a review stays on this Mac, a consult goes out only from flow:consultSend,
// and an answer or a re-ask is checked again by the server (target only, asker only, one answer).
const reviewIds = (ids) => {
  if (!Array.isArray(ids) || !ids.length || ids.length > QUOTE_MAX) throw localError(t('main.app.couldntProcessRequestPlease'));
  return [...new Set(ids.map((x) => idNo(x, 'messageNo')))];
};
const CONSULT_CHOICES = ['A', 'B', 'C', 'other'];
const consultDue = (v) => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string' || v.length > 40 || !Number.isFinite(Date.parse(v))) throw localError(t('main.app.couldntProcessRequestPlease'));
  return new Date(Date.parse(v)).toISOString();
};
const consultEdits = (e) => {
  if (e === null || e === undefined) return {};
  if (typeof e !== 'object' || Array.isArray(e)) throw localError(t('main.app.couldntProcessRequestPlease'));
  const out = {};
  if (e.issue !== undefined) out.issue = cleanText(e.issue, 300, 'fixBody');
  if (e.why !== undefined) out.why = cleanText(e.why, 300, 'fixBody');
  if (e.options !== undefined) {
    if (!Array.isArray(e.options) || e.options.length < 2 || e.options.length > 3) throw localError(t('main.app.couldntProcessRequestPlease'));
    out.options = e.options.map((o) => ({ text: cleanText(o?.text, 200, 'fixBody'), impact: cleanText(o?.impact, 200, 'fixBody') }));
  }
  if (e.noGroundsShown === true) out.noGroundsShown = true;
  return out;
};
handle('flow:review', (roomId, ids) => orchestrator.flowReview(roomNo(roomId), reviewIds(ids)));
handle('flow:reviewAccept', (roomId, logId) => orchestrator.flowReviewAccept(roomNo(roomId), uuid(logId, 'entryNo')));
handle('flow:reviewDismiss', (roomId) => orchestrator.flowReviewDismiss(roomNo(roomId)));
handle('flow:reviewFromAnswer', (roomId) => orchestrator.flowReviewFromAnswer(roomNo(roomId)));
handle('flow:consultSend', (roomId, draftId, to, dueAt, edits) => orchestrator.flowConsultSend(roomNo(roomId), uuid(draftId, 'entryNo'), to === null || to === undefined ? null : idNo(to), consultDue(dueAt), consultEdits(edits)));
handle('flow:consultDiscard', (roomId, draftId) => orchestrator.flowConsultDiscard(roomNo(roomId), uuid(draftId, 'entryNo')));
handle('flow:consultAnswer', (roomId, qid, choice, note, files, rev) => {
  const id = roomNo(roomId);
  if (rev === undefined || rev === null) throw localError(t('main.app.couldntProcessRequestPlease')); // the question rev the person saw
  const text = cleanText(note, 500, 'decisionNote');
  if (!CONSULT_CHOICES.includes(choice) || (choice === 'other' && !text.trim())) throw localError(t('main.app.couldntProcessRequestPlease'));
  if (files !== undefined && files !== null && (!Array.isArray(files) || files.length > 5)) throw localError(t('main.app.couldntProcessRequestPlease'));
  return orchestrator.flowConsultAnswer(id, idNo(qid, 'questionNo'), choice, text, (files || []).map(fileNo), countNo(rev));
});
handle('flow:consultReask', (roomId, qid, to) => orchestrator.flowConsultReask(roomNo(roomId), idNo(qid, 'questionNo'), idNo(to)));
// [시작]·[지시 더하기](3a-2): 작업 공간이 없으면 [시작]이 열어요(Mac 은 넘겨받기 확인 창 길이 있음). carry: true·false·null(옛 세션이 있으면 고르게 ws_choose).
const flowCarry = (v) => (v === true || v === false ? v : null);
const flowTakeover = async (other) => (await confirmBox(workspaceTakeoverText(other))).ok;
handle('flow:start', async (roomId, taskId, carry) => { const id = roomNo(roomId); const r = await orchestrator.flowStart(id, idNo(taskId, 'taskNo'), { carry: flowCarry(carry), confirmTakeover: flowTakeover, confirmRepeats: confirmStops('start') }); orchestrator.reportStatus(id); return r; });
handle('flow:note', async (roomId, taskId, text, carry) => { const id = roomNo(roomId); const r = await orchestrator.flowNote(id, idNo(taskId, 'taskNo'), cleanText(text, 4000, 'extraInstruction'), { carry: flowCarry(carry), confirmTakeover: flowTakeover, confirmRepeats: confirmStops('note') }); orchestrator.reportStatus(id); return r; });
handle('flow:unqueue', (roomId, taskId) => orchestrator.flowUnqueue(roomNo(roomId), idNo(taskId, 'taskNo')));
handle('flow:stop', (roomId) => orchestrator.flowStop(roomNo(roomId)));
handle('flow:resume', (roomId) => orchestrator.flowResume(roomNo(roomId)));
handle('flow:resolveAssigned', (roomId, taskId, action, edited) => {
  if (!['approve', 'decline'].includes(action)) throw localError(t('main.app.couldntProcessRequestPlease'));
  return orchestrator.resolveAssigned(roomNo(roomId), idNo(taskId, 'taskNo'), action, assignedEdit(edited));
});
handle('flow:claim', (roomId, action, taskId) => {
  if (!['take', 'release', 'decline', 'recall'].includes(action)) throw localError(t('main.app.couldntProcessRequestPlease'));
  return orchestrator.flowClaim(roomNo(roomId), action, ['decline', 'recall'].includes(action) ? idNo(taskId, 'taskNo') : null);
});
handle('flow:resolvePlan', (roomId, entryId, action, edited) => {
  if (!['approve', 'decline', 'check'].includes(action)) throw localError(t('main.app.couldntProcessRequestPlease'));
  return orchestrator.resolvePlan(roomNo(roomId), uuid(entryId, 'entryNo'), action, planEdit(edited));
});
handle('flow:resolveResult', (roomId, entryId, action, edited) => {
  if (!['share', 'discard', 'answer', 'check'].includes(action)) throw localError(t('main.app.couldntProcessRequestPlease'));
  return orchestrator.resolveResult(roomNo(roomId), uuid(entryId, 'entryNo'), action, resultEdit(edited));
});
handle('ai:redraft', (roomId, requestId, questionId, note) => orchestrator.redraft(roomNo(roomId), idNo(requestId, 'decisionRequestNo'), idNo(questionId, 'questionNo'), cleanText(note, 5000, 'note')));
// ---------- 옛 "작업 맡기기" 항목(aiTask.mjs). 3b 에서 새로 맡기기(ai:task)·[다시 쓰기]·[보내기](ai:taskSend)·승인 방식 안내(ai:taskMode)는 없앴어요
// (넘기기가 대신함, docs/ACP.md "봇 → 작업 공간 넘기기"). 옛 항목은 읽기 전용 카드로 남고 [작업 공간에서 이어 하기](ws:taskCarry)가 작업 공간에 넘겨요.
// 남긴 것(옛 항목을 끝내는 데 실제로 쓰는 것만): 업데이트 전에 남은 "하는 중" 항목의 [그만두기](ai:taskCancel),
// 판정 카드의 옛 판정 초안(Message.jsx AiDecisionDraft)이 쓰는 고르기 저장(ai:taskEdit)·닫기(ai:taskClose)·내 파일 붙이기(ai:taskUpload).
const taskEntryId = (raw) => uuid(raw, 'taskEntryNo');
handle('ai:taskCancel', (rawRoom, rawEntry) => orchestrator.aiTaskCancel(roomNo(rawRoom), taskEntryId(rawEntry)));
handle('ai:taskEdit', (rawRoom, rawEntry, patch) => {
  if (!patch || typeof patch !== 'object') throw localError(t('main.app.editedContentIsntValid'));
  return orchestrator.aiTaskEdit(roomNo(rawRoom), taskEntryId(rawEntry), {
    ...(patch.body !== undefined ? { body: cleanText(patch.body, 20000, 'sendContent') } : {}),
    ...(patch.decisionNote !== undefined ? { decisionNote: cleanText(patch.decisionNote, 500, 'decisionNote') } : {}),
    ...(patch.outcome !== undefined ? { outcome: String(patch.outcome) } : {}),
    ...(patch.attach && typeof patch.attach === 'object' ? { attach: patch.attach } : {}),
  });
});
handle('ai:taskClose', (rawRoom, rawEntry, status, messageId) => {
  if (!['discarded', 'sent'].includes(status)) throw localError(t('main.app.couldntProcessRequestPlease'));
  return orchestrator.aiTaskClose(roomNo(rawRoom), taskEntryId(rawEntry), status, messageId === undefined || messageId === null ? null : idNo(messageId, 'decisionMessageNo'));
});
// 옛 맡긴 일에 붙였던 내 파일을 방에 올립니다(판정 카드의 옛 판정 초안에서 "붙이기"를 켠 것만, 판정 직전에). refs: "요청 번호/파일 이름"
// 첨부와 같은 제한(실행 파일·20MB·5개)을 보고, 글자 파일에 비밀값처럼 보이는 내용이 있으면 force 없이는 올리지 않습니다.
async function taskUploads(roomId, entryId, refs, force) {
  if (!Array.isArray(refs) || !refs.length) return [];
  if (refs.length > 5) throw localError(t('main.app.send5FilesOnce'));
  const entry = readLog(roomId).find((e) => e.id === entryId && e.type === 'aitask');
  if (!entry) throw localError(t('main.app.couldntFindRequestedTask'));
  const owned = new Map((entry.rounds || []).flatMap((r) => (r.batch ? (r.files || []).map((f) => [`${r.batch}/${f.file}`, { ...f, batch: r.batch }]) : [])));
  const found = [];
  const ready = [...new Set(refs.map(String))].map((ref) => {
    const f = owned.get(ref);
    if (!f) throw localError(t('main.app.fileCantSentAlong'));
    const { path } = aiFiles.resolve(roomId, { batch: f.batch, file: f.file });
    const name = fileLabel(f.name);
    const blocked = blockedAttachNotice(name);
    if (blocked) throw new Error(blocked);
    const bytes = readFileSync(path);
    if (bytes.length > FILE_MAX) throw localError(t('main.app.file20MbLarger', { name }));
    const head = bytes.subarray(0, 512 * 1024);
    const hit = f.image || head.includes(0) ? null : explainSensitive(head.toString('utf8'));
    if (hit) found.push(`${name}(${hit.kind})`);
    return { name, bytes, mime: mimeLabel(f.mime) };
  });
  if (found.length && !force) throw Object.assign(localError(t('main.app.someFilesAppearContain', { files: found.join(', ') })), { code: 'sensitive' });
  const ids = [];
  for (const f of ready) ids.push((await content.uploadFile(roomId, f.bytes, { name: f.name, mime: f.mime })).id);
  return ids;
}
handle('ai:taskUpload', async (rawRoom, rawEntry, refs, force) => taskUploads(roomNo(rawRoom), taskEntryId(rawEntry), refs, force === true));
// Codex 는 목록을 물을 때마다 내 도구 서버를 모두 띄워서, 그 AI 를 보는 화면에서만(ais) 묻고 한 번 읽은 것은 바뀔 때까지 다시 씁니다.
const codexToolList = toolList({ read: codexTools, stamp: codexConfigStamp });
handle('ai:tools', async (rawRoom, opts) => {
  const folder = rawRoom ? store.room(roomNo(rawRoom)).folder : undefined;
  const wants = (ai) => localAgentAllowed(ai) && (!Array.isArray(opts?.ais) || opts.ais.includes(ai));
  const [claude, codex] = await Promise.all([wants('claude') ? claudeTools(folder) : null, wants('codex') ? codexToolList.get({ refresh: opts?.refresh === true }) : null]);
  // isolation: 마지막 질문 조사·요약 세션에 실제로 실린 도구·MCP(격리가 됐는지 설정 › AI 에서 볼 수 있게)
  return { claude: { ...claude, lastRun: orchestrator.lastMcp.claude || null, isolation: orchestrator.lastIsolation || null }, codex };
});
// 내 AI 의 모델 목록·사용 한도와 지금 고른 모델
const aiName = (ai) => {
  if (ai !== 'claude' && ai !== 'codex') throw localError(t('main.app.platformNameIsntValid'));
  return ai;
};
const CLI_PROVIDERS = new Set(['claude', 'codex']);
// 대화 화면으로 쓰는 플랫폼(Claude·Codex·ACP). 작업 공간을 열 때 고른 플랫폼(ws:open)은 조정부가 연결·준비까지 다시 봐요(openWorkspace).
const chatAi = (ai) => {
  if (!isChatPlatform(ai)) throw localError(t('main.app.platformNameIsntValid'));
  return ai;
};
// 에이전트 화면의 작업을 채널 작업 공간으로 이어 갈 수 있는 플랫폼(Claude·Codex·ACP, agentPlatforms.canContinueAgentTask).
const adoptAi = (ai) => {
  if (!platformOf(ai)) throw localError(t('main.app.platformNameIsntValid'));
  if (!canContinueAgentTask(ai)) throw localError(t('main.app.agentDoesntSupport', { action: t('main.app.agentAction.importAgentTask') }));
  return ai;
};
// 모델·승인 방식을 고를 수 있는 AI: Claude·Codex 와 ACP 플랫폼(ACP 는 홈 대화 범위 { key } 만 받음).
const optionAi = (ai) => {
  if (ai === 'claude' || ai === 'codex' || isAcpPlatform(ai)) return ai;
  throw localError(t('main.app.platformNameIsntValid'));
};
/**
 * ACP 의 고를 목록: 열려 있는 그 대화의 세션(live)이 있으면 그것, 없으면 그 에이전트에서 마지막에 받은 목록(saved), 그것도 없으면 none.
 * models 는 모델 설정의 고를 것, settings 는 모델 밖의 설정(모드·생각 수준 등, 에이전트가 준 이름·설명 그대로)입니다.
 */
/** ACP 설정의 범위가 그 대화·채널의 에이전트와 맞는지(홈 대화는 aiOptionScope 가, 채널은 지금 고른 내 AI 와 대조) */
// 봇 전용 칸({ roomId, use: 'bot' }, 채널 봇 창의 모델 칩)은 작업 공간 세션이 아니라 견주지 않아요(봇 플랫폼과 작업 공간 플랫폼은 따로).
function acpScopeOk(ai, scope) {
  if (!isAcpPlatform(ai) || !scope?.roomId || scope.use === 'bot') return;
  const wsAi = orchestrator.workspaceAi(scope.roomId); // 채널의 ACP 세션(room:번호)은 작업 공간 세션이라 작업 공간 플랫폼과 대조(4단계)
  if (wsAi && wsAi !== ai) throw localError(t('main.app.settingNotForWorkArea', { where: thisRoom(roomStates.get(scope.roomId), '의', t), kind: roomKind(roomStates.get(scope.roomId)) })); // hangul-ok: Korean-only josa argument of a dictionary sentence
}
// 흐름 작업·넘기기 확인 카드의 미리 보기(orchestrator.flowWide, flowGate.acpWidePredict): 그 방 작업 공간 세션이 열려 있으면 지금 값, 아니면 마지막에 받은 목록.
function acpSettingsFor(ai, roomId) {
  if (!isAcpPlatform(ai)) return null;
  const live = acpPool.settings(`room:${roomId}`);
  if (live) return { settings: live, live: true };
  const c = acpCatalog.get(ai);
  return c.state === 'saved' ? { settings: c.settings, live: false } : null;
}
// AcpPool 의 범위(홈 대화 키, 채널은 room:번호). 봇 전용 칸은 열린 세션이 없어(봇은 일회용 실행) 마지막에 받은 목록을 쓰고 작업 공간 세션에 적용하지 않아요.
const acpScopeKey = (scope) => (scope?.key ? scope.key : scope?.roomId && scope.use !== 'bot' ? `room:${scope.roomId}` : '');
function acpChoices(ai, scope) {
  const live = acpScopeKey(scope) ? acpPool.settings(acpScopeKey(scope)) : null;
  const src = live ? { settings: live, state: 'live' } : acpCatalog.get(ai);
  // risky: 승인을 건너뛰게 하는 값(화면이 '위험'으로 보이고, 고르면 메인 프로세스가 확인 창을 띄움)
  const settings = src.settings.filter((s) => !isModelSetting(s)).map((s) => ({ ...s, options: s.options.map((o) => (riskyChoice(s, o.value, ai) ? { ...o, risky: true } : o)) }));
  // probe: 목록을 미리 받는 중(loading)이거나 못 받았을 때(failed, error)만. 열린 세션의 목록이면 넣지 않습니다.
  const probe = src.state === 'live' ? null : acpProbeState(ai);
  return { models: acpModels(src.settings), settings, state: src.state, ...(probe ? { probe } : {}) };
}
// 화면(Mac·폰)에 넘길 모양: 설정·모델의 이름과 설명을 한국어 사전(ai/acpKo.mjs)으로 바꿔요. 위험 판정(risky)은 원문으로 이미 했어요.
const acpView = (ai, c) => ({ ...c, models: koModels(ai, c.models), settings: koSettings(ai, (c.settings || []).map((s) => ({ ...s, usual: usualSetting(s) }))) });
const cliProvider = (ai, action) => {
  if (!CLI_PROVIDERS.has(ai)) throw localError(t('main.app.agentDoesntSupport', { action: t(`main.app.agentAction.${action}`) }));
  return ai;
};
// options: 모델과 세부 설정(추론 강도·속도 등). 모델 목록에 맞지 않게 된 값은 고르지 않음('')으로 돌려 보여 줍니다.
// userMode: 승인 방식을 고르지 않았을 때 실제로 쓰는 것. Claude 는 내 Claude 설정의 권한 모드(따르는 것만, 없으면 ''), Codex 는 내 Codex 설정이 여는 방식(codexOwnMode 값).
// models 의 defaultEffort: 고르지 않은 추론 강도로 쓰는 단계(usualModels). Codex 는 추론 요약·답 길이도 같은 방법으로 적어요.
// scope: 그 값을 쓰는 세션({ roomId } 채널의 세션, { key } 홈의 세션). 주면 그 세션에 기억한 값(없으면 AI 별 전역값)을 보고 그 세션에 저장합니다.
const scopeOwn = (scope, ai) => {
  if (!scope) return undefined;
  if (scope.key) return parseSolo(scope.key)?.ai === ai ? soloStore.get(scope.key)?.options : undefined;
  return roomOptionsOf(store.room(scope.roomId), ai, scope.use);
};
/** 그 범위의 작업 폴더(모르면 ''): Codex 승인 방식을 폴더 신뢰로 풀 때 */
const scopeFolder = (scope) => (scope?.key ? soloStore.get(scope.key)?.cwd : scope?.roomId ? store.room(scope.roomId)?.folder : '') || '';
const saveScopeOptions = async (scope, ai, options) => {
  if (!scope) return;
  // 홈 대화: 기록이 없는 대화(Claude·Codex 앱에서 시작해 아직 보내지 않은 것)도 기록을 만들어 저장합니다.
  if (scope.key) { if (parseSolo(scope.key)?.ai === ai) await orchestrator.solo.keepOptions(scope.key, options); return; }
  if (scope.use === 'bot') store.setRoom(scope.roomId, roomOptionsPatch(store.room(scope.roomId), ai, options, scope.use));
  else orchestrator.pickRoomOptions(scope.roomId, ai, options);
};
// 채널 봇 칸(use 'bot')에서 고르지 않은 칸은 가장 가벼운 모델·가장 낮은 추론 강도(botBaseOptions). models: 그 플랫폼의 모델 목록
const currentOptions = (ai, scope, models) => scopedAiOptions(store.get('prefs') || {}, ai, scopeOwn(scope, ai), ...(scope?.use === 'bot' ? [botBaseOptions(ai, models, isAcpPlatform(ai) ? acpChoices(ai, scope).settings : [])] : []));
// 저장할 때 그 작업·채널에서 고른 추론 강도는 단계가 없는 모델로 바꿔도 남겨요(keptEffort). 채널 봇 칸은 그 칸에 고른 것만(물려받은 가장 낮은 단계는 적지 않음).
const effortKept = (ai, scope, models) => (scope?.use === 'bot' ? scopeOwn(scope, ai) : currentOptions(ai, scope, models));
const keepEffort = (ai, options, scope, models) => keptEffort(options, effortKept(ai, scope, models));
/**
 * 플랫폼마다 마지막으로 고른 값을 기억해요(aiOptions.mjs rememberedAfterSave): 다음 새 작업(홈 작업·폰 새 작업)이 이 값으로 시작하고,
 * 따로 고르지 않은 채널 작업 공간·흐름 작업·곁가지 질문도 이 값을 따라요(가져온 작업의 방식은 가져올 때 그대로, orchestrator.adoptMode). 채널 봇 칸(use 'bot')은 기억하지 않아요(봇은 가장 가벼운 값에서 시작).
 * picked: 이번에 고른 칸들(모두 또는 폰처럼 모델·추론 강도만). 기억한 다른 칸은 그대로예요.
 */
function rememberOptions(ai, scope, picked) {
  if (scope?.use === 'bot') return;
  if (scope?.roomId) picked = orchestrator.ownPicks(scope.roomId, ai, picked); // 가져온 작업 때문에 좁힌 방식은 새 작업으로 이어지지 않게
  const prefs = store.get('prefs') || {};
  const risky = isAcpPlatform(ai) && picked.config ? riskyConfig(acpChoices(ai, scope).settings, picked.config, {}, ai).map((r) => `${r.id}=${r.value}`) : [];
  store.set('prefs', prefsWithAiOptions(prefs, ai, rememberedAfterSave(prefs, ai, { ...storedAiOptions(prefs, ai), ...picked }, risky)));
}
handle('ai:info', async (rawAi, force, rawScope) => {
  const ai = optionAi(rawAi);
  if (!localAgentAllowed(ai)) return { available: false, connected: false, models: [], options: {}, userMode: '' };
  if (rawScope?.roomId) await whenListed(search, roomStates, roomNo(rawScope.roomId));
  const scope = aiOptionScope(ai, rawScope, soloStore, myRooms);
  acpScopeOk(ai, scope);
  if (isAcpPlatform(ai)) {
    const c = acpChoices(ai, scope);
    // 기억한 목록은 지난 세션 것이라 고른 값을 지우지 않습니다(목록에 없는 값은 실행부가 건너뜀). 열린 세션의 목록에 없는 모델만 기본으로 돌립니다.
    const options = normalizeAiOptions(ai, currentOptions(ai, scope, c.models), c.state === 'live' ? c.models : []);
    return { available: true, connected: true, acp: true, ...acpView(ai, c), limits: [], model: options.model, options, userMode: '' };
  }
  const live = ai === 'codex' ? await codexInfo() : await claudeInfo(!!force);
  // Claude·Codex: 새로 읽은 모델 목록은 기억해 두고, 읽지 못했으면(시간 초과 등) 같은 실행 파일에서 읽어 둔 목록을 씁니다.
  const info = await modelCatalog.take(ai, live);
  const options = normalizeAiOptions(ai, currentOptions(ai, scope, info.models), info.models);
  // Codex 계획 모드를 이 Codex 가 알려 주지 않으면(실험 API 를 받지 않는 판) 고른 계획 모드는 보이지 않게 끔
  if (ai === 'codex' && !info.planMode) options.collab = '';
  if (ai === 'codex') {
    const own = await codexOwnDefaults(scopeFolder(scope));
    return { ...info, models: withUsualEffort(info.models, () => own.effort, own), model: options.model, options, userMode: own.mode };
  }
  const userMode = ai === 'claude' && FOLLOW_MODES.has(followedClaudeUserMode()) ? followedClaudeUserMode() : '';
  return { ...info, models: await usualModels(ai, info.models, scopeFolder(scope)), model: options.model, options, userMode };
});
// 한 플랫폼의 사용 한도(대화 화면의 사용량 메뉴·/status). ACP 에이전트는 ai:info 와 따로 읽어 느린 CLI 가 모델 고르기를 막지 않게 해요.
handle('ai:limits', async (rawAi, force) => {
  const ai = optionAi(rawAi);
  if (!localAgentAllowed(ai)) return { limits: [], source: false };
  return { limits: await remoteLimitsRead.of(ai, force === true), source: remoteLimitsRead.has(ai), ...remoteLimitsRead.stale(ai) };
});
// 에이전트 탭의 사용 한도 메뉴(Mac): 폰의 에이전트 탭과 같은 값(연결한 플랫폼 모두, 같은 차례·같은 상태, 60초 받아 둔 값, 느린 조회는 플랫폼마다 기다림 제한).
handle('ai:limitsAll', (force) => remoteLimitsNow(force === true)); // force: 에이전트 탭의 [새로고침]
// 모델·세부 설정을 함께 저장합니다(다음 요청부터 적용). 아는 키·값 모양만 받고, 모델에 맞는지는 알고 있는 목록으로 다시 맞춥니다.
const fullAccessAsk = { claude: null, codex: null }; // 떠 있는 전체 접근·모든 권한 건너뛰기 확인 창(AI 마다, 같은 요청은 합침)
const riskyAsk = {}; // 떠 있는 ACP 위험 설정 확인 창(에이전트·범위·내용마다)
handle('ai:setOptions', async (rawAi, raw, rawScope) => {
  const ai = optionAi(rawAi);
  if (!localAgentAllowed(ai)) throw localError(t('main.app.connectAgentFirstThen4'));
  const patch = aiOptionsPatch(ai, raw);
  const scope = aiOptionScope(ai, rawScope, soloStore, myRooms);
  acpScopeOk(ai, scope);
  // 보호를 크게 낮추는 저장(Codex 전체 접근, Claude 모든 권한 건너뛰기)은 화면이 아니라 메인 프로세스의 확인 창으로 한 번 더 받습니다(화면의 스크립트가 대신 누를 수 없게).
  if (fullAccessNeedsConfirm(ai, patch, { scoped: !!scope, own: scopeOwn(scope, ai), global: storedAiOptions(store.get('prefs') || {}, ai) })) {
    // 확인 창이 떠 있는 동안 다른 세부 설정을 바꿔 같은 저장이 또 오면 창을 또 띄우지 않고 같은 답을 기다립니다.
    const q = fullAccessQuestion(ai);
    fullAccessAsk[ai] ||= confirmBox({ message: q.ask }).finally(() => { fullAccessAsk[ai] = null; });
    const answer = await fullAccessAsk[ai];
    if (!answer.ok) {
      const e = new Error(q.no);
      e.code = 'cancelled';
      throw e;
    }
  }
  // ACP: 승인을 건너뛰게 하는 에이전트 설정(Gemini yolo, Kiro autonomous 등)으로 바꾸는 저장도 같은 확인 창을 거칩니다.
  if (isAcpPlatform(ai)) {
    // 이미 확인한 값(acpRiskyOk 기록)은 다시 묻지 않아요. 기록이 없으면 전에 저장한 값이어도 물어요(실행부도 기록이 없으면 쓰지 않음).
    const confirmed = new Set(store.get('acpRiskyOk')?.[ai] || []);
    const raw = acpChoices(ai, scope).settings;
    const risky = riskyConfig(raw, patch.config, {}, ai).filter((r) => !confirmed.has(`${r.id}=${r.value}`));
    if (risky.length) {
      const name = platformName(ai);
      // 확인 창은 범위·내용마다 따로: 같은 범위의 같은 값만 떠 있는 창의 답을 함께 기다립니다(다른 요청이 이 답을 빌려 쓰지 않게).
      const askKey = JSON.stringify([ai, scope || null, risky.map((r) => `${r.id}=${r.value}`)]);
      const settingOf = (r) => raw.find((x) => x.id === r.id) || { id: r.id };
      const ask = risky.every((r) => koDenies(ai, settingOf(r), r.value)) ? 'main.app.useDecline' : 'main.app.useRunEditWithout';
      riskyAsk[askKey] ||= confirmBox({ message: t(ask, { name, join: risky.map((r) => t('main.app.settingItem', { setting: koSettingName(ai, settingOf(r)), option: koOptionName(ai, settingOf(r), r.value) })).join(', '), name2: name }) }).finally(() => { delete riskyAsk[askKey]; });
      const answer = await riskyAsk[askKey];
      if (!answer.ok) throw Object.assign(localError(t('main.app.settingWasntChanged')), { code: 'cancelled' });
      // 확인한 값을 남겨, 실행부가 쓰는 때 다시 볼 수 있게 합니다(allowRisky).
      const ok = store.get('acpRiskyOk') || {};
      store.setNow('acpRiskyOk', { ...ok, [ai]: [...new Set([...(ok[ai] || []), ...risky.map((r) => `${r.id}=${r.value}`)])].slice(-50) });
    }
  }
  const info = { models: isAcpPlatform(ai) ? (acpChoices(ai, scope).state === 'live' ? acpChoices(ai, scope).models : []) : await modelCatalog.models(ai) };
  const stored = keepEffort(ai, normalizeAiOptions(ai, patch, info.models), scope, info.models), options = normalizeAiOptions(ai, stored, info.models);
  // 범위가 있으면 그 세션에 저장하고, 고른 값은 플랫폼마다 기억해 다음 새 작업이 그 값으로 시작해요(rememberOptions). 범위 없는 저장은 기억한 값을 그대로 바꿔요.
  if (scope) {
    await saveScopeOptions(scope, ai, stored);
    rememberOptions(ai, scope, stored);
  } else store.set('prefs', prefsWithAiOptions(store.get('prefs') || {}, ai, stored));
  await applyPicked(ai, scope); // 켜져 있는 Claude 세션(/loop 포함)에도 바로
  if (scope && scope.use !== 'bot') remoteAi.optionsChanged(scope.key || scope.roomId); // 그 대화를 보고 있는 폰의 칩도
  // ACP: 그 대화(홈 대화·채널)의 세션이 열려 있으면 고른 값을 바로 에이전트에 씁니다(일하는 중이면 모드와 승인을 건너뛰는 값만 바로, 나머지는 그 차례가 끝난 뒤).
  if (isAcpPlatform(ai) && acpScopeKey(scope)) await acpPool.apply(acpScopeKey(scope), options).catch(() => null);
  return options;
});
// ACP 대화에서 고를 목록이 아직 없을 때(처음 쓰는 에이전트): 보내기 전에 그 대화의 세션을 열어 목록을 받습니다(화면의 "목록 받기").
handle('ai:acpPrepare', async (rawAi, rawScope) => {
  needUser();
  const ai = optionAi(rawAi);
  if (!isAcpPlatform(ai) || !localAgentAllowed(ai)) throw localError(t('main.app.connectAgentFirstThen3'));
  const scope = aiOptionScope(ai, rawScope, soloStore, myRooms);
  if (!scope?.key) throw localError(t('main.app.scopeIsntValid'));
  await orchestrator.solo.prepareAcp(scope.key);
  const c = acpChoices(ai, scope);
  const options = normalizeAiOptions(ai, currentOptions(ai, scope, c.models), c.state === 'live' ? c.models : []);
  return { available: true, connected: true, acp: true, ...acpView(ai, c), limits: [], model: options.model, options, userMode: '' };
});

// ---------- 첨부 파일
// 올릴 때는 파일마다 새 열쇠로 잠가 올리고(서버에는 잠긴 내용과 크기만 남음), 받을 때는 그 파일이 붙은 글에서 꺼낸 열쇠로 풉니다(content.mjs).
// 화면에는 풀린 그림·미리보기만 넘기고, 열쇠는 넘기지 않습니다.
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.heic': 'image/heic', '.heif': 'image/heif', '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv', '.json': 'application/json', '.zip': 'application/zip' };
// 파일 이름·종류는 헤더에 실리므로 줄바꿈·제어 문자를 지우고 길이를 자릅니다.
// 글자 방향을 뒤집는 제어 문자와 보이지 않는 글자도 지웁니다(저장된 이름이 "…dnammoc.png" 처럼 실제와 다르게 보이지 않게).
const fileLabel = (name) => basename(stripBidi(String(name || '파일').normalize('NFC')).replace(/[\u0000-\u001f\u007f\u200b-\u200d\u2060\ufeff]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 200) || '파일'; // hangul-ok: default attachment file name
const mimeLabel = (mime) => (/^[\w.+-]+\/[\w.+-]+$/.test(String(mime || '')) ? String(mime) : 'application/octet-stream');
handle('file:cancelDraft', (roomId, uploadId) => { fileKeep.drop([uuid(uploadId, 'uploadNo')]); return content.forgetUpload(roomNo(roomId), uploadId); });
// 화면이 붙인 파일: 이름·종류·내용(실행 파일과 큰 파일은 화면도 먼저 막지만, 여기서 한 번 더 확인합니다)
function roomUpload(file) {
  if (!file || typeof file !== 'object' || !(file.bytes instanceof ArrayBuffer || ArrayBuffer.isView(file.bytes))) throw localError(t('main.app.fileUploadIsntValid'));
  const name = fileLabel(file.name);
  const blocked = blockedAttachNotice(name);
  if (blocked) throw new Error(blocked);
  const buf = file.bytes instanceof ArrayBuffer ? Buffer.from(file.bytes) : Buffer.from(file.bytes.buffer, file.bytes.byteOffset, file.bytes.byteLength);
  if (buf.length > FILE_MAX) throw localError(t('main.app.file20MbLarger', { name }));
  return { name, buf, mime: mimeLabel(file.mime), uploadId: file.uploadId === undefined ? '' : uuid(file.uploadId, 'uploadNo') };
}
handle('file:upload', async (rawRoom, file) => {
  const { buf, ...info } = roomUpload(file);
  return content.uploadFile(roomNo(rawRoom), buf, { ...info, attaching: true });
});
// 찍은 위치가 남은 파일들(붙이거나 올리다 받은 지문 ask)을 그대로 붙일지·보낼지 창 하나로 물어요. → 그대로 두겠다고 한 지문들
handle('file:places', (ids, attaching) => {
  needUser();
  return content.askPlaces((Array.isArray(ids) ? ids : []).slice(0, AI_FILES_PER_MESSAGE).map((id) => String(id)), { attaching: attaching === true });
});
// 올리기 전에 이 Mac 에 먼저 남겨요: 올리는 사이나 보내기 전에 앱이 꺼져도 다시 고르지 않게. 찍은 자리를 뺀 것만 남겨요(다 빼지 못하면 남기지 않고 그 지문 ask 를 알려 화면이 모아서 물어요). 잠가 둘 수 없는 Mac 이면 false
handle('file:keep', keeping(async (rawRoom, file) => {
  const roomId = roomNo(rawRoom);
  const { buf, name, mime, uploadId } = roomUpload(file);
  const still = holdSession();
  if (fileKeep.get(uploadId)) return true;
  fileKeep.check(buf.length);
  const { bytes: plain, placeOk } = await askWhenAttaching(buf, { name });
  still();
  if (!fileKeep.ready) return false;
  const image = !!sniffImage(Buffer.from(plain.buffer, plain.byteOffset, plain.byteLength));
  const seal = newSeal(await sha256HexAsync(plain));
  still();
  const row = await fileKeep.put(uploadId, plain, { group: 'room', roomId, name, mime, image, seal, placeOk });
  if (!row) throw Object.assign(localError(t('core.content.cancelled')), { code: 'cancelled' }); // 남기는 사이에 뺐어요
  saveScreen();
  return true;
}));
// 남겨 둔 파일을 올려요(붙인 뒤, 다시 시도, 앱을 다시 켠 뒤)
handle('file:again', (rawRoom, id) => {
  const row = fileKeep.get(uuid(id, 'uploadNo'));
  if (!row || row.roomId !== roomNo(rawRoom)) throw localError(t('main.app.fileNotFound'));
  return uploadKept(row);
});
// 이미지는 화면에 바로 보여 줄 수 있게 data URL 로 돌려줍니다(글에 이미지라고 적힌 종류만).
// 대화창 목록에 쓰는 그림이라, 큰 그림은 긴 변 1280px 로 줄여서 넘깁니다(원본은 "크게 보기"가 따로 받습니다).
// 크기만 큰 그림 여러 장으로 화면 메모리를 다 쓰게 만들 수 없게 하려는 것입니다. 움직이는 GIF 는 줄이지 않습니다.
function thumbnail(bytes, mime, edge = THUMB_EDGE) {
  if (mime === 'image/gif') return null;
  try {
    const img = nativeImage.createFromBuffer(bytes);
    const { width, height } = img.getSize();
    if (!width || !height || Math.max(width, height) <= edge) return null;
    const small = img.resize(width >= height ? { width: edge, quality: 'good' } : { height: edge, quality: 'good' });
    return mime === 'image/png' ? `data:image/png;base64,${small.toPNG().toString('base64')}` : `data:image/jpeg;base64,${small.toJPEG(85).toString('base64')}`;
  } catch {
    return null;
  }
}
handle('file:image', async (roomId, fileId, full) => {
  const { bytes, mime } = await roomFileBytes(roomNo(roomId), fileNo(fileId));
  if (/^image\/hei[cf]$/.test(mime)) return heicPicture(bytes, previewTmp, full === true ? FULL_EDGE : THUMB_EDGE); // [내려받기]는 보낸 그대로예요
  if (!/^image\/(png|jpeg|gif|webp)$/.test(mime)) throw localError(t('main.app.fileCantPreviewed'));
  // 크게 보기: 아주 큰 그림을 여기서 풀고 줄이면 앱 전체가 멈춰서, 원본을 넘기고 화면의 일꾼이 줄여요(src/lib/imageShrink.js)
  if (full === true && /png|jpeg/.test(mime)) { const { width = 0, height = 0 } = imageSize(bytes) || {}; if (Math.max(width, height) > FULL_EDGE) return { bytes, mime, edge: FULL_EDGE }; }
  return (full === true ? null : thumbnail(bytes, mime)) || `data:${mime};base64,${bytes.toString('base64')}`;
});
// 동영상의 첫 장면과 길이. 글에 담겨 온 것뿐이라 파일을 받지 않아요(없으면 null)
handle('file:look', (roomId, fileId) => { roomNo(roomId); return content.lookOf(fileNo(fileId)); });
// 보기 창에서 틀 동영상(하나에 20MB 까지)
handle('file:video', async (roomId, fileId) => {
  const { bytes, mime, name } = await roomFileBytes(roomNo(roomId), fileNo(fileId));
  if (!videoFile({ name, mime })) throw localError(t('main.app.fileCantPreviewed'));
  return { bytes, mime };
});
// 큰 동영상: 화면이 고른 파일을 조각으로 받아 줄인 내용을 돌려줘요(videoFit.mjs). 화면은 그것을 고른 파일 대신 붙여요(찍은 위치 확인·남기기·올리기는 그대로 거침).
const FIT_PIECE = 8 * 1024 * 1024;
const fitFailed = (e, name) => {
  if (e?.code === 'cancelled') return Object.assign(localError(t('core.content.cancelled')), { code: 'cancelled' });
  appLog.warn('files', '동영상을 줄이지 못했어요', e); // hangul-ok: log
  return e?.code === 'no_space' ? Object.assign(localError(t('main.fileKeep.noSpace')), { code: 'no_space' }) : Object.assign(localError(t('main.app.file20MbLarger', { name })), { code: 'file_too_large' });
};
handle('video:open', async (id, file) => {
  needUser();
  const name = fileLabel(file?.name);
  const [max, target] = [file?.max, file?.target].map((n) => (Number.isSafeInteger(n) && n > 0 && n <= FILE_MAX ? n : undefined));
  try { await videoFits.open(uuid(id, 'uploadNo'), { name, size: Number(file?.size), max: max || FILE_MAX, target }); } catch (e) { throw fitFailed(e, name); }
});
handle('video:write', async (id, bytes, rawName) => {
  if (!(bytes instanceof Uint8Array) || bytes.length > FIT_PIECE) throw localError(t('main.app.fileUploadIsntValid'));
  try { await videoFits.write(uuid(id, 'uploadNo'), bytes); } catch (e) { throw fitFailed(e, fileLabel(rawName)); }
});
handle('video:fit', async (e, id, side, rawName) => {
  needUser();
  const still = holdSession();
  const tell = (x) => { if (!e.sender.isDestroyed()) e.sender.send('video:progress', { id, ...x }); };
  try {
    const source = videoFits.source(uuid(id, 'uploadNo'));
    if (source) void firstScene(source, videoShot).then((look) => { if (look) tell({ look }); });
    const bytes = await videoFits.fit(id, Number(side), (part) => tell({ part }));
    still();
    return bytes;
  } catch (err) { throw err?.code === 'session_changed' ? err : fitFailed(err, fileLabel(rawName)); }
}, { sender: true });
handle('video:stop', (id) => videoFits.stop(uuid(id, 'uploadNo')));
// 보낼 아이폰 사진(HEIC): 화면이 풀 수 없어 다른 프로세스가 줄여 JPEG 로 바꿔요(preview.mjs heicPicture)
handle('photo:heic', async (bytes) => {
  needUser();
  if (!(bytes instanceof Uint8Array)) throw localError(t('main.app.fileUploadIsntValid'));
  const src = await heicPicture(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), previewTmp, PHOTO.edge);
  return Buffer.from(src.slice(src.indexOf(',') + 1), 'base64');
});

// 크게 보기 창의 그림을 클립보드로 복사합니다(⌘C·복사 단추). 화면이 보이던 그림(data 주소)만 받습니다.
// 다른 앱은 대개 정지 그림만 읽으므로 그림으로 넣습니다(GIF 는 첫 장면).
const CLIPBOARD_IMAGE_MAX = 64 * 1024 * 1024;
// 클립보드의 GIF 원본(macOS 의 com.compuserve.gif). Electron 은 운영체제 고유 형식을 이 이름으로 읽고 씁니다.
const CLIPBOARD_GIF = 'electron application/osclipboard;format="com.compuserve.gif"';
const dataBytes = (text, re) => { const m = re.exec(String(text || '')); return m && text.length <= CLIPBOARD_IMAGE_MAX ? Buffer.from(text.slice(m[0].length), 'base64') : null; };
handle('clipboard:image', async (src, gif) => {
  const bytes = dataBytes(src, /^data:image\/(png|jpeg);base64,/);
  const img = bytes ? nativeImage.createFromBuffer(bytes) : null;
  if (!img || img.isEmpty()) throw localError(t('main.app.couldntReadImageSo'));
  // GIF 는 정지 그림과 함께 원본도 넣어, GIF 를 받는 곳(ohabout·Slack 등)에 붙이면 움직이게 합니다.
  const gifBytes = dataBytes(gif, /^data:image\/gif;base64,/);
  const parts = { 'image/png': new Blob([img.toPNG()], { type: 'image/png' }) };
  if (gifBytes?.subarray(0, 4).toString('latin1') === 'GIF8') parts[CLIPBOARD_GIF] = new Blob([gifBytes]);
  await clipboard.write([new ClipboardItem(parts)]);
  return true;
});
// 붙여넣기: 브라우저·다른 앱에서 GIF 를 복사하면 클립보드에 정지 그림(PNG)과 GIF 원본이 함께 들어옵니다.
// 화면은 정지 그림만 받으므로, GIF 원본이 있으면 그것을 돌려줘 움직이는 그림으로 붙게 합니다.
handle('clipboard:gif', async () => {
  if (!(await clipboard.has(CLIPBOARD_GIF))) return null;
  const item = (await clipboard.read()).find((x) => x.types.includes(CLIPBOARD_GIF));
  const blob = item && await item.getType(CLIPBOARD_GIF);
  if (!blob || blob.size > 20 * 1024 * 1024) return null;
  const bytes = Buffer.from(await blob.arrayBuffer());
  return bytes.subarray(0, 4).toString('latin1') === 'GIF8' ? bytes : null;
});

// ---------- 개선 요청(왼쪽 아래 계정 메뉴 › 개선 요청 보내기)
// 내용은 서버 관리자가 읽는 평문이라 방 대화의 잠그는 계층(content)을 거치지 않고 방 서버로 바로 보냅니다(/api/feedback 은 content.mjs 의 평문 목록에 있음).
// 첨부(이미지·동영상, 하나에 100MB)는 주소가 /api/feedback 으로 고정된 전용 통로(conn.feedbackUpload)로 이름을 헤더에 실어 올리고, 내용이 확장자와 맞는지는 방 서버가 확인합니다.
// 진단 정보: 앱에 묶은 Claude SDK 판과 이 Mac 의 claude·codex 판(--version, 5초 제한). 10분 동안 기억하고, 새로 읽을 때 기록에도 남깁니다.
let aiVersionsCache = null;
function sdkVersion() {
  try {
    const main = createRequire(import.meta.url).resolve('@anthropic-ai/claude-agent-sdk');
    return JSON.parse(readFileSync(join(dirname(main), 'package.json'), 'utf8')).version || '';
  } catch {
    return '';
  }
}
async function cliVersion(name) {
  try {
    const bin = await locate(name);
    if (!bin) return '없음'; // hangul-ok: CLI version text (also goes into feedback uploads)
    const out = await new Promise((ok) => execFile(bin, ['--version'], { timeout: 5000, env: process.env }, (e, stdout) => ok(e ? '' : String(stdout))));
    return out.trim().split('\n')[0].slice(0, 80) || '확인 못 함'; // hangul-ok: CLI version text (also goes into feedback uploads)
  } catch {
    return '확인 못 함'; // hangul-ok: CLI version text (also goes into feedback uploads)
  }
}
async function aiVersions() {
  if (aiVersionsCache && Date.now() - aiVersionsCache.at < 10 * 60e3) return aiVersionsCache.data;
  const [claude, codex] = await Promise.all([cliVersion('claude'), cliVersion('codex')]);
  const data = { sdk: sdkVersion(), claude, codex };
  aiVersionsCache = { at: Date.now(), data };
  appLog.info('ai', `Claude SDK ${data.sdk || '?'} · claude ${claude} · codex ${codex}`);
  return data;
}
handle('feedback:env', async () => ({ appVersion: app.getVersion(), os: `macOS ${process.getSystemVersion()}`, ai: await aiVersions().catch(() => null) }));
// 개선 요청에 붙일 최근 기록(가린 뒤의 것). 붙일지는 사람이 고르고, 붙이기 전에 화면에 그대로 보여 줍니다.
handle('feedback:log', (max) => appLog.recent(Math.max(500, Math.min(4000, Number(max) || 2500))));
handle('feedback:upload', async (rawId, file) => {
  const id = idNo(rawId, 'requestNo');
  const { name, bytes } = feedbackFile(file);
  const { bytes: plain } = await content.checkPlace(bytes, { name, later: true });
  const out = await conn.feedbackUpload(id, plain, name);
  return out.file;
});
handle('feedback:saveDraft', async (file) => {
  const { name, bytes } = feedbackFile(file);
  return saveDownloaded(name, async (path) => writeFileSync(path, bytes, { mode: 0o600 }));
});
// 관리자가 첨부 이미지를 화면에 띄웁니다(이미지로 확인된 종류만, 큰 그림은 줄여서).
handle('feedback:image', async (rawId, rawFile, mime, full = false) => {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(String(mime))) throw localError(t('main.app.fileCantPreviewed'));
  const { bytes } = await conn.feedbackDownload(idNo(rawId, 'requestNo'), fileNo(rawFile));
  const small = thumbnail(bytes, mime, full === true ? FULL_EDGE : THUMB_EDGE);
  if (small) return small;
  if (bytes.length > 25 * 1024 * 1024) throw localError(t('main.app.tooLargePreviewDownload'));
  return `data:${mime};base64,${bytes.toString('base64')}`;
});
handle('feedback:save', async (rawId, rawFile, rawName) => {
  const name = feedbackFileName(rawName);
  if (!FEEDBACK_EXTS.includes(name.slice(name.lastIndexOf('.') + 1).toLowerCase())) throw localError(t('main.app.fileCantDownloaded'));
  const { bytes } = await conn.feedbackDownload(idNo(rawId, 'requestNo'), fileNo(rawFile));
  return saveDownloaded(name, async (path) => writeFileSync(path, bytes, { mode: 0o644 }));
});

// 저장할 곳을 묻습니다. 개발 실행에서 ROOM_TEST_SAVE_DIR 을 주면 창 없이 그 폴더에 저장합니다(화면 확인용).
async function askSavePath(name, filters, parent = win) {
  const safe = fileLabel(name).replace(/[\\/:*?"<>|]/g, '_');
  if (devEnv('ROOM_TEST_SAVE_DIR')) return join(devEnv('ROOM_TEST_SAVE_DIR'), safe);
  const r = await dialog.showSaveDialog(parent, { defaultPath: join(app.getPath('downloads'), safe), ...(filters ? { filters } : {}) });
  return r.canceled || !r.filePath ? null : r.filePath;
}
// 방에서 받은 파일을 저장합니다.
// - 실행되거나 설치가 시작될 수 있는 종류(.command, .pkg, .app, .dmg, .sh 등)는 저장하기 전에 한 번 알립니다.
// - 저장한 파일에는 격리 표시를 붙여, 처음 열 때 macOS 가 한 번 더 확인하게 합니다.
async function saveDownloaded(name, write) {
  const kind = executableKind(name);
  if (kind) {
    const answer = await confirmBox({ message: t('desktop.dialog.confirm.saveFile', { name: fileLabel(name), kind }) });
    if (!answer.ok) return null;
  }
  const path = await askSavePath(name);
  if (!path) return null;
  // 저장 실패(공간 부족·권한·읽기 전용)는 영어 시스템 오류와 전체 경로 대신 우리말 안내로 알립니다.
  await writePicked(() => write(path));
  markQuarantine(path);
  shell.showItemInFolder(path);
  return path;
}
handle('file:save', async (rawRoom, rawFile) => {
  const roomId = roomNo(rawRoom);
  const fileId = fileNo(rawFile);
  // 이름은 화면이 보낸 값이 아니라 글 안에 잠겨 있던 이름을 씁니다(실행될 수 있는 종류인지도 그 이름으로 봅니다).
  const { bytes, name } = await roomFileBytes(roomId, fileId);
  return saveDownloaded(name, async (path) => writeFileSync(path, bytes, { mode: 0o644 }));
});

// 미리보기: 이미지는 그림, PDF 는 쪽마다 그림, 텍스트는 글자 그대로. 그 밖의 형식은 kind 가 none 이라 이름·크기만 보여 줍니다.
// 어느 것도 파일을 열어 실행하지 않습니다(이미지·PDF 는 그림으로 바꾸고, 글자는 글자로만 그립니다).
handle('file:preview', async (roomId, fileId) => {
  const { bytes, mime, name } = await roomFileBytes(roomNo(roomId), fileNo(fileId));
  return buildPreview({ name: fileLabel(name), mime, bytes }, previewTmp);
});
// 글 찾기(⌘K 의 "메시지" 결과): 방 서버는 잠긴 본문을 읽을 수 없어 찾아 주지 못합니다. 앱이 받아 푼 글을 모아 둔 이 Mac 의 색인에서 찾습니다
// (searchIndex.mjs, docs/e2ee-design.md 5절·8절 "찾기 색인과 지난 글 채우기"). 내가 참여한 방의 글만, 지금 공간 안에서 찾습니다. 화면에는 찾은 말 앞뒤만 넘깁니다.
// 방 이름 찾기는 화면이 방 목록에서 하고, 사람 찾기는 서버(/api/users)가 그대로 합니다.
const searchRuns = new WeakMap();
handle('search:messages', (e, query, spaceId, rawScope, rawFilter, rawLimit) => {
  needUser();
  const q = cleanText(query, 200, 'searchText');
  // scope: { roomId, room: true } 는 그 채널, { roomId, rootId } 는 그 스레드에서만 찾습니다.
  const scope = rawScope == null ? null : rawScope.room === true ? { roomId: roomNo(rawScope.roomId), room: true } : { roomId: roomNo(rawScope.roomId), rootId: idNo(rawScope.rootId, 'messageNo') };
  // filter: ⌘K 거르기 칩(보낸 사람·기간·종류). 맞지 않는 값은 버립니다(searchIndex.mjs 의 searchFilter). 칩만 고르면 찾는 말이 비어도 찾습니다.
  const filter = searchFilter(rawFilter);
  const run = (searchRuns.get(e.sender) || 0) + 1;
  searchRuns.set(e.sender, run);
  return search.find(q, spaceId == null ? null : idNo(spaceId, 'workspaceNo'), searchLimit(rawLimit), scope,
    () => !e.sender.isDestroyed() && searchRuns.get(e.sender) === run, filter);
}, { sender: true });
const botAliases = (roomId, owners) => readBotAliases((method, path) => conn.api(method, path), roomId, owners);
handle('room:botAliases', (roomId, owners) => botAliases(roomNo(roomId), (Array.isArray(owners) ? owners : []).slice(0, 100).map((x) => idNo(x)))); // 찾기 결과의 봇 이름(core/botAliases.mjs)
// 묻기 세션(askTools.mjs)이 읽는 앱 자료: 읽기 함수만 넘겨요(설정 바꾸기·서버에 쓰는 요청은 없음, 실행은 사용자가 카드를 눌렀을 때 화면에서).
// 서버에서 읽는 것은 채널별 동의 여부, 방 구성원 수와 봇 별칭, 사람 찾기이고, 모두 지금 로그인한 이 서버예요.
// 사람 찾기에 메일 주소 모양(@)은 보내지 않아요(서버가 메일 주소로 찾은 사람을 기록해 보이는 범위가 넓어짐). 세션도 먼저 거절해요.
// 차단한 사람·숨긴 사람은 세션의 find_people 이 걸러요. 묻기마다 새로 만들어(새 객체) 동시에 도는 묻기끼리 나눠 쓰지 않아요. screen 은 아래 askScreen.
function askDeps() {
  return {
    index: search,
    screen: askScreen,
    aiConsents: (id, provider) => conn.api('GET', `/api/rooms/${id}/ai-consents?provider=${encodeURIComponent(provider)}`),
    rooms: () => joinedRoomsOf(search.rooms, search.kinds, (id) => roomStates.get(id)),
    botAliases,
    roomInfo: (id) => conn.api('GET', `/api/rooms/${id}?limit=1`).then((r) => ({ memberCount: Number(r?.room?.memberCount ?? r?.memberCount) || null })),
    people: (q, spaceId) => (String(q).includes('@') ? Promise.resolve([]) : conn.api('GET', `/api/users?q=${encodeURIComponent(q)}&limit=20${spaceId ? `&spaceId=${spaceId}` : ''}`).then((r) => r?.users || [])),
    blocked: (id) => !!content.blockedAuthors?.has(id),
    prefs: prefsNow,
    bots: () => svcIpc.list(),
    bot: (id) => svcIpc.get(id),
    triggers: (id) => svcIpc.triggers(id),
    user: () => orchestrator.me,
  };
}
// AI에게 묻기(⌘K, askRun.mjs): 질문과 관련 글 발췌를 이 Mac 의 기본 에이전트에게 넘겨 답을 받아요(에이전트의 도구는 웹 찾기·읽기뿐). 서버에는 질문과 발췌를 보내지 않고, 답은 창을 닫으면 사라져요(앱 기록에는 종류만).
// 읽는 범위는 이 Mac 의 찾기 색인(내가 참여한 방의 풀린 글, 차단한 사람·지운 글 제외)이고 워크스페이스를 정하면 그 안의 방만이에요. 화면은 방·글 번호를 정하지 못해요.
const askRuns = new Map(); // askId → { ac, owner('window'|'remote:<폰 세션>'), agent, assist }
// 묻기에 쓰는 에이전트: 기본 에이전트가 대화 플랫폼(Claude·Codex·ACP)이면 그 에이전트예요. Claude·Codex 는 웹 말고 다른 도구를 설정으로 끈 실행이고(via: 'native'),
// ACP 는 이 Mac 의 안전 실행 확인(웹 말고 다른 도구를 묻지 않고 쓰지 않는지)을 통과한 것만 실제로 써요(via: 'acp', orchestrator.askReady).
// ACP 에이전트는 사용자가 고른 다른 AI 회사로 보내는 경우가 많아 만든 곳(maker)을 말하지 않아요.
const ASK_MAKERS = { claude: 'Anthropic', codex: 'OpenAI' };
const askAgent = () => {
  const ai = defaultAiOf(prefsNow());
  if (!ai || !isChatPlatform(ai) || !localAgentAllowed(ai)) return null;
  const acp = isAcpPlatform(ai);
  return { id: ai, name: shortAiName(ai) || platformName(ai), maker: acp ? '' : ASK_MAKERS[ai], via: acp ? 'acp' : 'native' };
};
// 보내는 발췌·봇 목적 글의 비밀값 모양을 가려요(가리지 못하면 null: 그 글은 보내지 않음).
function askScreen(text) {
  const out = orchestrator.screenOut(text);
  return out.withheld ? null : out.text;
}
// 폰에 보낸 묻기 답의 카드·확인된 번호(폰마다, remoteAskCards.mjs): ask.card 와 폰의 이어 묻기가 이 기록만 써요. 계정이 바뀌면 비워요.
const remoteCards = createRemoteAskCards();
// 계정을 바꾸거나 이 Mac 의 내 자료를 지울 때: 돌고 있는 묻기를 모두 멈추고 비워요(답이 다른 계정 화면에 가지 않게).
function abortAsks() {
  for (const run of askRuns.values()) run.ac.abort('stopped');
  askRuns.clear();
  remoteCards.clear();
}
// 상태: 화면(ask:status)과 폰(원격 ask.status)이 같은 값을 받아요. noticed: 처음 안내를 이 에이전트에 대해 본 적이 있는지(기본 에이전트가 바뀌면 다시 안내),
// ready: 이 에이전트로 지금 물을 수 있는지('ok') / 안전 실행 확인이 필요한지('check') / 쓰지 않는지('blocked'). 에이전트가 없으면 null. reason: 그 까닭(화면·폰이 그대로 보임).
// assist: 대신 해 주기(카드)가 되는지, noticeKey: 처음 안내를 봤다고 적을 값(core/appActions.mjs askNoticeKey: assist 가 아니면 좁은 안내의 값).
async function askStatusNow() {
  const p = prefsNow();
  const agent = askAgent();
  const st = agent ? await orchestrator.askReady(agent.id, { web: true }) : null;
  const assist = st?.assist === true;
  if (askNotice.pending()) await askNotice.sync(); // 업데이트 직후 계정이 여럿이면: 옛 기록이 이 계정의 것인지 먼저 확인
  const noticed = !!agent && askNotice.seen(agent.id, assist);
  if (!noticed) void askNotice.sync(); // 안내를 읽는 동안 지난 철회를 미리 반영해, 동의하자마자 다시 묻지 않게 해요
  // connected: 물을 수 있는 에이전트를 이 Mac 에 연결해 두었는지(agent 가 null 일 때 '연결'과 '기본 정하기' 가운데 무엇을 안내할지)
  const connected = localAgentIds(store.scopedPrefs().localAgents).some((id) => isChatPlatform(id));
  return { enabled: p.askAi !== false, connected, noticed, noticeKey: agent ? askNoticeKey(agent.id, assist) : '', agent, ready: st ? st.ready : null, reason: st ? st.reason : '',
    assist };
}
handle('ask:status', async () => {
  needUser();
  return askStatusNow();
});
// 묻기 한 번 시작: 주 창(ask:start)과 폰(원격 ask.start, remoteAi.mjs)이 같은 검사·같은 실행을 써요. 폰이 넘기는 값은 askRequest 가 걸러 낸 질문·워크스페이스·앞선 쌍뿐이고,
// 읽는 범위(색인의 내가 참여한 채널, 차단한 사람·지운 글 제외, 다이렉트 메시지는 어느 범위에서도 제외)·발췌 한도·비밀값 가리기·웹만 쓰는 실행·처음 안내 확인·동시 2개는 모두 이 Mac 에서 정해요.
async function startAsk(req, { emit, owner }) {
  // 전체 보기든 워크스페이스든 다이렉트 메시지와 종류를 모르는 방은 읽지 않아요(색인이 방 목록을 받을 때 종류를 앎, searchIndex.excerpts). 보내는 발췌는 비밀값 모양을 가려요(askScreen).
  return beginAsk({ orchestrator, notice: askNotice, prefs: prefsNow, agent: askAgent,
    createSession: (agent) => createAskSession({ provider: agent?.id, spaceId: req.spaceId, context: req.context, prior: req.prior, deps: askDeps() }),
    start: (o) => startAskRun({ ...o, runs: askRuns, req, owner, emit, index: search, screen: askScreen, run: (r) => orchestrator.runAskAssist(o.agent.id, r), log: appLog }) });
}
handle('ask:start', async (e, raw) => {
  needUser();
  if (e.sender !== win?.webContents || Date.now() - (windowInput.get(e.sender) || 0) > INPUT_WINDOW_MS) throw localError(t('main.app.askDirectlyMainWindow'));
  const req = askRequest(raw);
  return await startAsk(req, { owner: 'window', emit: (payload) => { if (!e.sender.isDestroyed()) e.sender.send('ask:event', payload); } });
}, { sender: true });
// 폰 카드가 바꾸는 이 Mac 의 알림 설정: 화면의 카드와 같은 prefs:set 길(setPrefsNow). 계정 설정(밝기·강조색)은 폰이 계정 설정 길로 바꿔 여기로 오지 않아요.
const CARD_PREF_KEYS = ['notifications', 'dnd', 'notifyKeywords'];
const cardPrefs = {
  getPrefs: async () => prefsNow(),
  setPrefs: (patch) => {
    if (Object.keys(patch).some((k) => !CARD_PREF_KEYS.includes(k))) throw localError(t('ai.card.changed'));
    return setPrefsNow(patch);
  },
};
// 폰의 원격 묻기(remoteAi.mjs ask.*): 폰은 자기가 시작한 묻기만 멈출 수 있고(이 Mac 의 화면이 시작한 것은 못 멈춤), 끄거나 계정이 바뀌면 모두 멈춰요.
const remoteAsk = {
  status: async () => { needUser(); return askStatusNow(); },
  // 처음 안내를 폰에서 읽고 동의함: 지금 에이전트의 지금 판 안내일 때만 이 Mac 의 본 기록에 적어요(화면의 [물어보기]와 같은 칸).
  notice: async (key) => {
    needUser();
    const mark = accountMark(orchestrator);
    const agent = askAgent();
    const st = agent ? await orchestrator.askReady(agent.id, { web: true }) : null;
    return !!agent && accountMark(orchestrator) === mark && askNotice.accept(key, agent.id, st?.assist === true);
  },
  // 답의 카드와 확인된 번호는 그 폰의 것으로 적어 두고(ask.card·이어 묻기), 이어 묻기의 앞선 카드·번호는 폰이 보낸 참조(ref)로 그 기록에서만 다시 만들어요.
  start: async (asked, send, sid, ref = null) => {
    needUser();
    const emit = (payload) => { if (payload?.state === 'answer') remoteCards.keep(sid, payload.cards, payload.id, payload.known); send(payload); };
    const req = { ...asked, prior: remoteCards.prior(sid, ref) };
    return startAsk(req, { owner: `remote:${sid}`, emit });
  },
  // 폰의 카드 [적용]·[승인]·[되돌리기](remoteAi.mjs ask.card): 그 폰에 보낸 카드만, 이 Mac 에 적어 둔 값 그대로 화면의 카드와 같은 applyCard·undoCard 로.
  // 되돌릴 값(record)도 이 Mac 에만 있어요. 적용은 한 번만(다시 눌러도 그대로 'done'), 되돌리면 그 카드는 끝나요(화면의 카드와 같음).
  card: async (sid, rawId, what) => {
    needUser();
    const id = uuid(rawId, 'questionNo');
    const kept = remoteCards.get(sid, id);
    if (!kept || !mayRunRemote(kept.card) || (what === 'undo' && !kept.record)) throw Object.assign(localError(t('ai.card.changed')), { code: 'gone' });
    if (what === 'apply') {
      kept.applying ??= applyCard(kept.card, cardPrefs).then((record) => { kept.record = record; }, (e) => { kept.applying = null; throw e; });
      await kept.applying;
      return 'done';
    }
    const res = await undoCard(kept.card, kept.record, cardPrefs);
    remoteCards.drop(sid, id);
    return res === 'undone' ? 'undone' : 'kept';
  },
  stop: (rawId, sid) => { needUser(); const run = askRuns.get(uuid(rawId, 'questionNo')); if (!sid || run?.owner !== `remote:${sid}`) return false; run.ac.abort('stopped'); return true; },
  abortAll: () => { for (const run of askRuns.values()) if (String(run.owner).startsWith('remote:')) run.ac.abort('stopped'); },
  // 폰의 메시지 찾기: 이 Mac 의 찾기 색인(내가 참여한 방의 풀린 글)에서만. 결과는 줄여서 줘요(remoteAi.mjs slimHit).
  // filter: 홈 찾기의 거르기 칩(⌘K 와 같은 searchFilter 로 다시 확인). 칩만 고르면 찾는 말이 비어도 찾아요.
  find: (query, spaceId, rawFilter) => { needUser(); const filter = searchFilter(rawFilter); return search.find(query || !filter ? cleanText(query, 200, 'searchText') : '', spaceId == null ? null : idNo(spaceId, 'workspaceNo'), 20, null, undefined, filter); },
};
handle('ask:stop', (rawId) => {
  needUser();
  const run = askRuns.get(uuid(rawId, 'questionNo'));
  run?.ac.abort('stopped');
  return true;
});
// 안전 실행 상태 표(설정 › 봇 › 안전 실행 상태): 대화 플랫폼마다 확인함·확인 전·다시 확인 필요·실패·설치 안 됨. [안전 실행 확인]은 그 플랫폼을 실제로 격리해 돌려 봐요.
handle('isolation:list', async () => {
  const rows = await isolationStatus.list();
  void isolationPush.opened(rows); // 폰의 안내("Mac 설정에서 안전 실행 상태를 열어 주세요")대로 열면 폰에도 보이게
  return { supported: isolationSupported(), rows };
});
// 실제 묻기에서 막힌 에이전트(도구를 쓰려 함)의 막힘을 사람이 직접 풂: 주 창에서 방금 실제로 누른 입력만, 풀면 도구 시험 결과가 지워져 다시 확인해야 써요.
handle('isolation:unblock', async (e, rawId) => {
  needUser();
  if (e.sender !== win?.webContents || Date.now() - (windowInput.get(e.sender) || 0) > INPUT_WINDOW_MS) throw localError(t('main.app.pressDirectlyMainWindow'));
  const id = typeof rawId === 'string' && CHAT_PLATFORM_IDS.includes(rawId) ? rawId : null;
  if (!id) throw localError(t('main.app.unknownPlatform'));
  const released = isolationStatus.releaseBlock(id);
  appLog.info('isolation', `묻기 막힘 풀기: ${id} ${released ? '풀었어요' : '막혀 있지 않았어요'}`); // hangul-ok: log
  send('isolation:changed', { rows: await isolationStatus.list() });
  return { released };
}, { sender: true });
handle('isolation:check', async (e, rawId) => {
  needUser();
  const id = typeof rawId === 'string' && CHAT_PLATFORM_IDS.includes(rawId) ? rawId : null;
  if (!id) throw localError(t('main.app.unknownPlatform'));
  if (!(await isolationStatus.binOf(id))) throw localError(t('main.app.isntInstalledMacInstall', { platformName: platformName(id) }));
  if (!localAgentAllowed(id)) throw localError(t('main.app.connectFirstSettingsConnect', { platformName: platformName(id) }));
  if (!isolationSupported()) throw localError(t('main.app.safeRunIsntAvailable'));
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort('timeout'), 5 * 60e3);
  try {
    const job = isolationStatus.check(id, { signal: ac.signal });
    send('isolation:changed', { rows: await isolationStatus.list() }); // "확인하는 중"
    const row = await job;
    appLog.info('isolation', `안전 실행 확인: ${id} ${row?.state || ''}${row?.why ? ` (${row.why})` : ''}`); // hangul-ok: log
    return row;
  } finally {
    clearTimeout(timer);
    send('isolation:changed', { rows: await isolationStatus.list() });
    void isolationPush.now();
  }
}, { sender: true });
// 방 기억 보기·고치기(설정 › 봇 › 방 기억, 작업 공간 패널, 봇 답의 [취소]). 서버에 닿지 못하면 이 Mac 의 사본으로 보이고 고친 것은 다음에 올려요.
handle('botMemory:get', async (roomId) => {
  needUser();
  const r = await botMemory.load(roomNo(roomId));
  return { lines: liveLines(r.doc), rev: r.rev, offline: !!r.offline, pending: !!r.pending };
});
handle('botMemory:edit', async (req) => {
  needUser();
  const op = ['add', 'edit', 'remove', 'restore'].includes(req?.op) ? req.op : null;
  if (!op) throw localError(t('main.app.unknownRequest'));
  // restore: 화면이 지우기 전에 받아 둔 줄(지운 뒤 알림의 [되돌리기]). 모양은 core/botMemoryMerge.mjs 의 cleanLine 이 다시 확인해요.
  const line = op === 'restore' ? restoreInput(req.line) : null;
  if (op === 'restore' && !line) throw localError(t('main.app.unknownRequest'));
  const r = await botMemory.edit(roomNo(req.roomId), { op, id: cleanText(req.id || '', 60, 'lineNo'), text: cleanText(req.text || '', 400, 'content'), line });
  return { lines: liveLines(r.doc), rev: r.rev, offline: !!r.offline, pending: !!r.pending };
});
// 방 기억이 있는 대화 목록(설정 › 봇 › 방 기억): 대화 이름은 이 Mac 이 아는 것(찾기 색인의 방 목록)으로 붙여요.
handle('botMemory:rooms', async () => {
  needUser();
  return (await botMemory.rooms()).map((x) => ({ ...x, title: search.rooms.get(x.roomId)?.title || '', dm: roomStates.get(x.roomId)?.dm ?? null })); // dm: 방 종류(모르면 null, 줄 이름·기억 이름)
});
// 내 방식(설정 › 내 방식, 방향 카드 아래 "다음에도 이렇게 할까요?"): 서버에 닿지 못하면 이 Mac 의 사본으로 보이고 고친 것은 다음에 올려요.
const MY_STYLE_OPS = ['edit', 'remove', 'restore', 'removeAll', 'unmuteAll', 'learn'];
const MY_STYLE_CHOICES = ['save', 'editSave', 'never', 'later'];
const MY_STYLE_POSITIONS = ['first', 'middle', 'last', 'any'];
const styleFp = (v) => { const s = cleanText(v, 16, 'content'); if (!/^[0-9a-f]{16}$/.test(s)) throw localError(t('main.app.unknownRequest')); return s; };
const styleFields = (f) => {
  if (f === undefined || f === null) return undefined;
  if (typeof f !== 'object' || Array.isArray(f)) throw localError(t('main.app.unknownRequest'));
  // 위치는 정해 둔 값만 받아요(모르는 op·choice 와 같은 길로 거절). 보내지 않았으면 항목의 지금 위치를 그대로 둬요.
  if (f.when && typeof f.when === 'object' && f.when.position !== undefined && !MY_STYLE_POSITIONS.includes(f.when.position)) throw localError(t('main.app.unknownRequest'));
  const when = f.when && typeof f.when === 'object' ? { stageRole: cleanText(f.when.stageRole, 80, 'content'), ...(f.when.position !== undefined ? { position: f.when.position } : {}) } : undefined;
  return { ...(when ? { when } : {}), produceKind: cleanText(f.produceKind, 80, 'content'), deciderRole: cleanText(f.deciderRole, 80, 'content'), doneKind: cleanText(f.doneKind, 80, 'content') };
};
handle('myStyle:get', async () => { needUser(); return myStyle.get(); });
handle('myStyle:edit', async (req) => {
  needUser();
  const op = MY_STYLE_OPS.includes(req?.op) ? req.op : null;
  if (!op) throw localError(t('main.app.unknownRequest'));
  return myStyle.edit({ op, id: cleanText(req.id || '', 60, 'lineNo'), ...(op === 'edit' ? { fields: styleFields(req.fields) } : {}), ...(op === 'learn' ? { on: req.on === true } : {}) });
});
handle('myStyle:answer', async (req) => {
  needUser();
  const choice = MY_STYLE_CHOICES.includes(req?.choice) ? req.choice : null;
  const list = Array.isArray(req?.rows) ? req.rows : null;
  if (!choice || !list || list.length > 12) throw localError(t('main.app.unknownRequest'));
  const rows = list.map((r) => ({ fp: styleFp(r?.fp), ...(r?.fields !== undefined ? { fields: styleFields(r.fields) } : {}) }));
  return myStyle.answer({ roomId: roomNo(req.roomId), askId: cleanText(req.askId || '', 60, 'lineNo'), choice, rows });
});
// 서비스 봇(serviceBots/ipc.mjs): 4단계 화면이 쓸 통로. 잠긴 값(봇 설정·트리거 지시문·실행 요약)은 여기서 풀고 잠가요.
function needSvcBotInput(sender) {
  if (sender !== win?.webContents || Date.now() - (windowInput.get(sender) || 0) > INPUT_WINDOW_MS) throw Object.assign(localError(t('main.app.pressButtonDirectlyMain')), { code: 'need_press' });
}
handle('svcBots:device', () => { needUser(); return svcIpc.device(); });
handle('svcBots:list', () => { needUser(); return svcIpc.list(); });
handle('svcBots:get', (botId) => { needUser(); return svcIpc.get(botId); });
handle('svcBots:leaving', (botId) => { needUser(); return svcIpc.leaving(botId); });
handle('svcBots:delete', (e, botId, seen) => { needUser(); needSvcBotInput(e.sender); return svcIpc.deleteBot(botId, seen); }, { sender: true });
handle('svcBots:create', (e, input) => { needUser(); needSvcBotInput(e.sender); return svcIpc.createServiceBot(input); }, { sender: true });
handle('svcBots:finish', (e, botId, setup) => { needUser(); needSvcBotInput(e.sender); return svcIpc.finishServiceBot(botId, setup); }, { sender: true });
// "하는 일"은 적는 동안 화면이 보내 받아 둬요(저장과 같은 확인). 적고 한참 뒤에 창을 닫거나 끄거나 알림으로 떠나며 온 저장은, 받아 둔 그 글이고 그것만 바뀔 때만 받아요(serviceBots/typedPurpose.mjs).
handle('svcBots:holdPurpose', (e, botId, text) => { needUser(); needSvcBotInput(e.sender); return svcIpc.holdPurpose(e.sender, botId, text); }, { sender: true });
handle('svcBots:saveSettings', (e, botId, settings, baseRev, fields) => {
  needUser();
  let late = false;
  try { needSvcBotInput(e.sender); } catch { late = true; }
  return svcIpc.saveSettings(botId, settings, baseRev, fields, { from: e.sender, late });
}, { sender: true });
handle('svcBots:triggers', (botId) => { needUser(); return svcIpc.triggers(botId); });
handle('svcBots:saveTrigger', (e, botId, triggerId, fields, o) => {
  needUser();
  if (o?.replyConfirm === false) needSvcBotInput(e.sender);
  return svcIpc.saveTrigger(botId, triggerId, fields, o);
}, { sender: true });
handle('svcBots:saveTriggerText', (e, botId, triggerId, text, baseRev, o) => {
  needUser();
  if (o?.replyConfirm === false) needSvcBotInput(e.sender);
  return svcIpc.saveTriggerText(botId, triggerId, text, baseRev, { replyConfirm: o?.replyConfirm !== false });
}, { sender: true });
handle('svcBots:commands', (botId) => { needUser(); return svcIpc.commands(botId); });
handle('svcBots:runs', (botId, page) => { needUser(); return svcIpc.runs(botId, page); });
handle('svcBots:runLog', (botId, runId) => { needUser(); return svcIpc.runLog(botId, runId); });
handle('svcBots:revertUpkeep', (e, botId, runId, o) => { needUser(); needSvcBotInput(e.sender); return svcIpc.revertUpkeep(botId, runId, o); }, { sender: true });
handle('svcBots:inbox', (botId) => { needUser(); return svcIpc.inbox(botId); });
// 내 메모(홈 대시보드, core/memos.mjs): 글은 내 열쇠로 잠가 서버(/api/me/memos)에 두고 Mac·폰이 함께 써요. 화면에는 푼 글만 넘겨요.
// 고치기는 화면이 본 판(rev)으로 보내 다른 기기가 먼저 고쳤으면 code 'stale' 오류(화면이 새로 읽음).
const memoKeys = () => { const me = svcKeys(); if (!me) throw Object.assign(localError(t('main.app.youveBeenSignedOut')), { code: 'locked' }); return me; };
// 메모 되돌리기 막기(core/memos.mjs memoRevGuard): 계정마다 본 가장 큰 판을 이 Mac 설정(memoRevs)에 남겨요.
const memoGuard = () => {
  const key = `${store.scopeBase()}|${orchestrator.me?.id || 0}`;
  return memoRevGuard({ who: vault.me, read: () => store.get('memoRevs')?.[key] || null, write: (v) => store.set('memoRevs', { ...(store.get('memoRevs') || {}), [key]: v }) });
};
const memoId = (id) => { if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(id)) throw Object.assign(localError(t('main.app.memoNumberIsntValid')), { code: 'bad_request' }); return id; };
handle('memo:list', async () => { needUser(); const me = memoKeys(); const r = await secureConn.api('GET', '/api/me/memos'); return sortMemos(memoGuard().openAll(me, r?.memos || [])); });
// id: 화면이 적기 시작할 때 정한 번호(답을 받지 못해 다시 보내도 메모가 둘이 되지 않게)
handle('memo:add', async (text, pinned, day, id) => { needUser(); const me = memoKeys(); return memoGuard().open(me, (await secureConn.api('POST', '/api/me/memos', memoAddBody(me, text, { pinned: pinned === true, day, ...(id ? { id: memoId(id) } : {}) }))).memo); });
handle('memo:edit', async (id, rev, text, day) => { needUser(); const me = memoKeys(); if (!Number.isSafeInteger(rev) || rev < 1) throw Object.assign(localError(t('main.app.versionNumberIsntValid')), { code: 'bad_request' }); return memoGuard().open(me, (await secureConn.api('PATCH', `/api/me/memos/${memoId(id)}`, memoEditBody(me, { id, rev }, text, day))).memo); });
handle('memo:pin', async (id, on) => { needUser(); const me = memoKeys(); return memoGuard().open(me, (await secureConn.api('PATCH', `/api/me/memos/${memoId(id)}`, { pinned: on === true })).memo); });
handle('memo:remove', async (id) => { needUser(); await secureConn.api('DELETE', `/api/me/memos/${memoId(id)}`); return true; });
handle('svcBots:retry', (inboxId) => { needUser(); return svcIpc.retry(inboxId); });
handle('svcBots:retryRun', (e, botId, runId) => { needUser(); needSvcBotInput(e.sender); return svcIpc.retryRun(botId, runId); }, { sender: true });
handle('svcBots:active', () => { needUser(); return svcIpc.active(); });
handle('svcBots:asks', () => { needUser(); return svcIpc.asks(); });
// 자동 실행의 보내기 허용: 물어야 하는 것과, 창에서 답한 것(보내지 않기면 그 자동 실행을 꺼요)
handle('svcBots:autoAsks', () => { needUser(); autoConsent.poke(); return autoConsent.asks(); });
handle('svcBots:autoAnswer', (e, grant, ok) => { needUser(); needSvcBotInput(e.sender); if (ok !== true) return autoConsent.decline(grant); sendConsent.refresh(); autoConsent.poke(); return true; }, { sender: true });
handle('svcBots:cancel', (runId) => { needUser(); return svcIpc.cancel(runId); });
handle('svcBots:files', (botId) => { needUser(); return svcIpc.files(botId); });
handle('svcBots:writeSoul', (e, botId, text, base) => { needUser(); needSvcBotInput(e.sender); return svcIpc.writeSoul(botId, text, base); }, { sender: true });
handle('svcBots:writeMemory', (e, botId, text, base) => { needUser(); needSvcBotInput(e.sender); return svcIpc.writeMemory(botId, text, base); }, { sender: true });
handle('svcBots:revertMemory', (e, botId) => { needUser(); needSvcBotInput(e.sender); return svcIpc.revertMemory(botId); }, { sender: true });
handle('svcBots:memoryOk', (e, botId, mark, lost) => { needUser(); needSvcBotInput(e.sender); return svcIpc.memoryOk(botId, mark, lost); }, { sender: true });
handle('svcBots:revealFile', (e, botId, name) => { needUser(); needSvcBotInput(e.sender); shell.showItemInFolder(svcIpc.filePath(botId, name)); return true; }, { sender: true });
// 봇 대화·둘러보기 제안 [시키기]: 주인 방식(설정한 권한 방식 그대로)으로 이 Mac 에서 돌아요. 다른 설정처럼 주 창의 직접 누름만 받아요(렌더러 XSS 로 일을 시키지 못하게).
handle('svcBots:ask', (e, botId, o) => { needUser(); needSvcBotInput(e.sender); return svcIpc.ask(botId, o); }, { sender: true });
handle('svcBots:prepare', (botId) => { needUser(); return svcIpc.prepare(botId); });
handle('svcBots:runNow', (botId, o) => { needUser(); return svcIpc.runNow(botId, o); });
handle('svcBots:extAsks', () => { needUser(); return svcIpc.extAsks(); });
handle('svcRun:pending', () => { const id = pendingSvcRun; pendingSvcRun = 0; return id; });
handle('svcBots:extAct', (e, askId, action, mark) => {
  needUser();
  if (action === 'always') needSvcBotInput(e.sender);
  return svcIpc.extAct(askId, action, mark);
}, { sender: true });
handle('svcBots:extUnallow', (e, botId, entry) => { needUser(); return svcIpc.extUnallow(botId, entry); }, { sender: true });
handle('svcBots:resendReply', (e, botId, runId) => { needUser(); needSvcBotInput(e.sender); return svcIpc.resendReply(botId, runId); }, { sender: true });
handle('svcBots:maxRuns', () => svcIpc.maxRuns());
handle('svcBots:setMaxRuns', (n) => svcIpc.setMaxRuns(n));
// Google 연결(이 Mac 만): 상태·클라이언트·로그인·끊기·라벨·캘린더·미리 보기·마법사의 gcloud 도움
handle('svcGoogle:status', () => { needUser(); return svcIpc.googleStatus(); });
handle('svcGoogle:saveClient', (o) => { needUser(); return svcIpc.googleSaveClient(o); });
handle('svcGoogle:clientJson', (text, o) => { needUser(); return svcIpc.googleClientJson(text, o); });
handle('svcGoogle:setTesting', (on) => { needUser(); return svcIpc.googleSetTesting(on); });
handle('svcGoogle:login', (o) => { needUser(); return svcIpc.googleLogin(o); });
handle('svcGoogle:cancelLogin', () => { needUser(); return svcIpc.googleCancelLogin(); });
handle('svcGoogle:switch', (email) => { needUser(); return svcIpc.googleSwitch(email); });
handle('svcGoogle:disconnect', (o) => { needUser(); return svcIpc.googleDisconnect(o); });
handle('svcGoogle:labels', () => { needUser(); return svcIpc.googleLabels(); });
handle('svcGoogle:calendars', () => { needUser(); return svcIpc.googleCalendars(); });
handle('svcGoogle:preview', (q) => { needUser(); return svcIpc.googlePreview(q); });
handle('svcGoogle:checkNow', () => { needUser(); return svcIpc.googleCheckNow(); });
handle('svcGoogle:gcloud', (step, o) => { needUser(); return svcIpc.googleGcloud(step, o); });
// 확인 필요에 답하기: 승인 창과 같이 주 창에서 사람이 방금 실제로 눌렀을 때만 허용을 받아요(거절은 늘 받음).
handle('svcBots:approve', (e, askId, answer) => {
  needUser();
  if (e.sender !== win?.webContents) throw localError(t('main.app.chooseWhetherApproveMain'));
  if (answer !== 'deny') needSvcBotInput(e.sender);
  return svcIpc.approve(askId, answer);
}, { sender: true });
handle('search:thread', (roomId, rootId) => {
  needUser();
  return searchFill.prepareThread(roomNo(roomId), idNo(rootId, 'messageNo'));
});
// 찾기 창(⌘K)의 채널·1:1 대화 이름 찾기(설계 H4c): 화면은 방 목록을 쪽으로 받아 아직 받지 않은 방이 있어요. 이 Mac 의 검색 색인이 아는 방
// (내가 참여한 모든 방, searchFill.mjs 가 받아 둠) 가운데 이름이 맞는 방 번호를 최대 100개 줘요. 화면이 그 방 줄을 ids= 로 받아 보여 줘요.
handle('search:rooms', (query) => {
  needUser();
  const q = cleanText(query, 200, 'searchText').trim();
  if (!q) return [];
  const hits = [...search.rooms].filter(([, r]) => matchesQuery(r.title, q));
  return bestFirst(hits, q, ([, r]) => r.title).slice(0, 100).map(([id]) => id); // 이름이 똑같은 방이 100개 밖으로 밀리지 않게
});
// 열어 둔 탭의 이름: 화면이 방 목록을 받지 못했을 때(끊긴 채 다시 불러옴) 이 Mac 이 이미 아는 방만 알려 줘요(notifyRules.mjs knownRooms, lib/useKnownRooms.js).
handle('room:names', async (ids) => {
  needUser();
  const epoch = orchestrator.epoch;
  await search.ready;
  return epoch === orchestrator.epoch ? knownRooms(ids, roomStates, search) : [];
});
// 찾기 창의 안내에 쓰는 상태: 지난 글을 아직 받는 중인지, 찾을 수 있는 글이 몇 건인지, 이 Mac 에 잠가 두고 있는지
handle('search:status', () => ({ filling: searchFill.filling, messages: search.count, saved: search.persistent }));
// 채널 정보의 파일·링크: 검색과 같은 범위(이 Mac 의 검색 색인에 든, 내가 참여한 채널의 메시지)에서 첨부와 링크를 모읍니다(roomShelf.mjs).
// 모은 첨부의 주인 글을 내용 계층에 알려 두어, 이번 실행에서 아직 풀지 않은 글의 첨부도 미리보기·저장할 수 있게 합니다.
handle('room:shelf', (rawRoom) => {
  const roomId = roomNo(rawRoom);
  const { rows, more, owners } = shelf(search.entries(roomId), (id) => chats.get(roomId, id));
  content.fileHints(roomId, owners);
  return { rows, more, filling: searchFill.filling };
});
// "열쇠를 기다리는 중"인 방에서 누구를 기다리는지: 열쇠를 가진 다른 구성원의 이름(열쇠는 넘기지 않습니다).
// review: 그 구성원이 화면에서 확인(승인)해야 받는지(비밀번호 재설정으로 열쇠가 바뀐 뒤, 처음 받는 열쇠)
// 메시지 보기 요청(사람이 승인해야 건네는 것)의 목록과, 한 사람의 확인 창 열기. 답은 메인 프로세스의 확인 창에서만 받습니다
// (화면에서 스크립트가 돌아도 대신 승인할 수 없게, 화면에는 "열기"만 줍니다).
handle('keys:asks', () => viewAsks.list());
handle('keys:askOpen', (rawUser) => viewAsks.show(idNo(rawUser, 'number')));
handle('keys:held', () => !!vault.syncHeld);
handle('keys:resync', () => (vault.me ? vault.sync() : null));
handle('keys:replacementRequests', async () => {
  needUser();
  const list = await deviceApproval.view();
  await deviceAsk.sync(list); // 다른 기기에서 답했거나 시간이 지난 요청을 묻고 있었으면 창을 거둬요
  return list;
});
// 화면은 물음을 열고(어느 요청인지만) 답을 보내요. 무엇을 묻는지는 메인이 서버에서 읽은 값으로 정하고, 승인은 주 창에서 그 물음을 본 뒤 사람이 방금 누른 것만 받아요.
handle('keys:replacementShow', async ({ sender }, rawId = '', auto = false) => {
  needUser();
  if (sender !== win?.webContents) throw localError(t('main.app.pressButtonDirectlyMain'));
  return deviceAsk.show(cleanText(rawId, 43, 'signInRequest'), { auto: auto === true });
}, { sender: true });
/** 화면 읽기 프로그램으로 누른 승인을 화면이 손댈 수 없는 macOS 창으로 한 번 더 물어요. 처음 초점은 [취소] */
const askDeviceAgain = createAskAgain({ current: () => deviceAsk.ask, close: (id) => deviceAsk.answer(id, 'close'), show: async ({ state, said, device }) => {
  const [message, detail] = state === 'partial' ? [said, ''] : [t('settings.newDevice.ask'), `${device || t('settings.newDevice.unknown')}\n${t('settings.newDevice.effect')}`];
  const { response } = await dialog.showMessageBox(win, { type: 'none', message, detail, buttons: [t('ui.approve'), t('common.cancel')], defaultId: 1, cancelId: 1, noLink: true });
  return response === 0;
} });
handle('keys:replacementAnswer', async ({ sender }, reply) => {
  needUser();
  if (sender !== win?.webContents) throw localError(t('main.app.pressButtonDirectlyMain'));
  const action = String(reply?.action || '');
  if (action === 'approve' || action === 'anyway') {
    const may = await mayApprove({
      pressedAt: devicePress.get(sender) || 0, shownAt: deviceAsk.shownAt, now: Date.now(), windowMs: INPUT_WINDOW_MS,
      reader: app.isAccessibilitySupportEnabled(), askAgain: askDeviceAgain, restUntil: askDeviceAgain.restUntil(deviceAsk.ask?.requestId),
    });
    if (may === 'no') throw localError(t('main.app.pressApproveButtonYourself'));
    if (may === 'cancel') return false;
  }
  return deviceAsk.answer(String(reply?.id || ''), action, cleanText(reply?.password, 1000, 'password'));
}, { sender: true });
// 내 열쇠 지문: 다른 구성원의 확인 창에 뜨는 값과 전화·대면으로 견줄 수 있게 설정 화면에 보여 줍니다.
handle('keys:waiting', async (rawRoom) => {
  const w = await vault.waitingFor(roomNo(rawRoom));
  return { scope: w.scope, making: w.making, review: !!w.review, later: !!w.later, unopenedAt: w.unopenedAt || 0, restore: w.restore || null, byMail: conn.health?.accountRecovery === true, names: w.names.slice(0, 20).map((n) => String(n).slice(0, 200)) };
});

// ---------- "내 AI" 창에서 붙이는 파일(이 Mac 에만 둠)
handle('aiFile:add', (rawRoom, file) => {
  const roomId = roomNo(rawRoom);
  if (!file || typeof file !== 'object' || !(file.bytes instanceof ArrayBuffer || ArrayBuffer.isView(file.bytes))) throw localError(t('main.app.fileAttachIsntValid'));
  return stageAsked(aiFiles, roomId, roomId, { name: fileLabel(file.name), bytes: file.bytes });
});
function postedContext(roomId) {
  needUser();
  return {
    roomId, files: aiFiles, label: fileLabel, current: postedGuard(orchestrator, roomId),
    async checkMember() {
      const { me, room } = await conn.api('GET', `/api/rooms/${roomId}?limit=1`);
      return me?.userId === orchestrator.me?.id && room?.id === roomId && !room.archived && !room.dm;
    },
    read: path => secureConn.api('GET', path),
    download: (id, file) => content.downloadFile(id, file), checkPlace: askWhenAttaching,
  };
}
handle('aiFile:posted', async (room, messageId, fileId) => keepStaged(roomNo(room), await stagePostedFile(postedContext(roomNo(room)), {
  messageId: idNo(messageId, 'messageNo'), fileId: fileNo(fileId),
})));
// 화면이 가리키는 파일: 붙여 둔 것은 { id }, 보낸 것은 { batch, file }. 글자 값만 받습니다(나머지 확인은 aiFiles.resolve 가 합니다).
const fileRef = (ref) => {
  if (!ref || typeof ref !== 'object') throw localError(t('main.app.fileNotFound'));
  const out = {};
  for (const k of ['id', 'batch', 'file']) if (ref[k] !== undefined && ref[k] !== null) out[k] = cleanText(ref[k], 300, 'fileName');
  return out;
};
handle('aiFile:discard', (id) => { fileKeep.drop([uuid(id, 'fileNo')]); return aiFiles.discard(id); });
// 보냈던 말을 고쳐 보내거나 되감아 다시 보낼 때: 그 말에 붙였던 파일을 새로 붙여요(보관해 둔 사본에서).
handle('aiFile:again', (rawRoom, batch, files) => attachAgain(aiFiles, roomNo(rawRoom), roomNo(rawRoom), batch, files));
async function attachAgain(files, slot, where, batch, raw, resolve) {
  const id = uuid(batch, 'fileNo');
  const still = holdSession();
  const sent = (isSolo(where) ? orchestrator.solo.sentRow(where, id) : orchestrator.logOf(where).readLog(where).find((e) => e.batch === id))?.files || []; // 찍은 위치를 두겠다고 한 것인지는 화면이 아니라 이 Mac 의 기록이 정해요
  const refs = (Array.isArray(raw) ? raw : []).slice(0, AI_FILES_PER_MESSAGE).map((f) => ({ name: fileLabel(f?.name), file: cleanText(f?.file, 300, 'fileName') }));
  const done = await files.again(slot, id, refs.map((f) => ({ ...f, placeOk: sent.find((x) => x.file === f.file)?.placeOk })), askWhenAttaching, resolve);
  try { still(); for (const rec of done) await keepStaged(where, rec, still); } catch (e) {
    for (const f of done) files.discard(f.id);
    fileKeep.drop(done.map((f) => f.id));
    throw e;
  }
  return done;
}
handle('aiFile:preview', async (roomId, ref) => {
  if (ref?.id) await aiFiles.ready([ref.id]);
  const { path, name } = aiFiles.resolve(roomNo(roomId), fileRef(ref));
  return buildPreview({ name, mime: '', bytes: readFileSync(path) }, previewTmp);
});
handle('aiFile:look', async (roomId, ref) => {
  if (ref?.id) await aiFiles.ready([ref.id]);
  return agentLook(aiFiles.resolve(roomNo(roomId), fileRef(ref)));
});
handle('aiFile:video', async (roomId, ref) => {
  if (ref?.id) await aiFiles.ready([ref.id]);
  return agentVideo(aiFiles.resolve(roomNo(roomId), fileRef(ref)));
});
// 내가 내 AI 에 붙였던 파일을 다시 꺼내 저장합니다(내가 고른 파일이라 격리 표시는 붙이지 않습니다).
handle('aiFile:save', async (roomId, ref, name) => {
  if (ref?.id) await aiFiles.ready([ref.id]);
  const { path } = aiFiles.resolve(roomNo(roomId), fileRef(ref));
  const target = await askSavePath(name);
  if (!target) return null;
  await writePicked(() => copyFileSync(path, target));
  shell.showItemInFolder(target);
  return target;
});
// "조사한 곳"·"참고 자료"의 파일 칩: 이 방에 고른 폴더 안의 같은 경로 파일을 미리 봅니다(다른 사람의 답이면 내 폴더의 같은 파일).
// 폴더 밖의 파일과 비밀값이 들 수 있는 파일은 열지 않습니다(folderFile.mjs).
const roomFileFolder = (roomId) => {
  const local = store.room(roomId);
  const folder = local.folder;
  if (!folder) throw localError(t('main.app.couldntFindWorkingFolder'));
  return folder;
};
// 폴더 안 파일은 folderFile 의 판정으로, 폴더 밖 전체 경로는 이 작업의 도구가 다룬 파일일 때만(touchedFiles.mjs) 엽니다.
const outsideProtect = () => { try { return orchestrator.solo.protectDirs(); } catch { return []; } };
function scopedFile(scope, folderOf, raw) {
  const text = cleanText(raw, 2000, 'filePath');
  try { return folderOf(text); } catch (e) {
    if (!text.startsWith('/')) throw e;
    try { return touchedFile(text, (p, real) => touched.has(scope, p, real), { protect: outsideProtect() }); } catch (e2) { throw e2.notTouched ? e : e2; }
  }
}
function roomFolderFile(rawRoom, raw) {
  const roomId = roomNo(rawRoom);
  return scopedFile(roomId, (text) => folderFile(roomFileFolder(roomId), text), raw);
}
// 답 글의 맨 경로를 링크로 보일지 정하려고, 열 수 있는 파일인지 한 번에 봅니다. 100개까지. 내용은 읽지 않고, 그림으로 그릴 경로(pics)만 머리에서 크기를 읽어요(imageHead.mjs).
const pathList = (list) => (Array.isArray(list) ? list.slice(0, 100) : []).map((x) => (typeof x === 'string' ? x.slice(0, 2000) : ''));
// 링크로 보일지 확인만 할 때는 허용을 묻는 폴더·네트워크 마운트의 작업 폴더 밖 경로를 디스크를 건드리지 않고 없는 것으로 봐요(quietMiss, 실제 확인은 누를 때).
handle('folder:exists', (rawRoom, list, pics) => {
  const roomId = roomNo(rawRoom);
  const folder = store.room(roomId).folder || '';
  return filesThere(pathList(list), pathList(pics), (p) => !quietMiss(p, folder) && roomFolderFile(roomId, p));
});
handle('folder:preview', async (rawRoom, raw) => {
  const f = roomFolderFile(rawRoom, raw);
  const name = basename(f.abs);
  return { ...(await buildPreview({ name, mime: '', bytes: readFileSync(f.abs) }, previewTmp)), name, path: f.rel, line: f.line, end: f.end };
});
// 다른 이름으로 저장: 내 폴더의 파일을 고른 곳에 복사합니다(원본은 그대로).
handle('folder:saveAs', async (rawRoom, raw) => {
  const f = roomFolderFile(rawRoom, raw);
  const target = await askSavePath(basename(f.abs));
  if (!target) return null;
  await writePicked(() => copyFileSync(f.abs, target));
  shell.showItemInFolder(target);
  return target;
});
// 공유 상자에서 고른, 내 AI 가 만들거나 고친 파일을 방에 올립니다. 폴더 판정(folderFile) 뒤에 첨부와 같은 제한(실행 파일, 20MB)을 봅니다.
function folderAttach(rawRoom, raw) {
  const roomId = roomNo(rawRoom);
  const f = folderFile(roomFileFolder(roomId), cleanText(raw, 2000, 'filePath'));
  const name = fileLabel(basename(f.abs));
  const blocked = blockedAttachNotice(name);
  if (blocked) throw new Error(blocked);
  if (f.size > FILE_MAX) throw localError(t('main.app.file20MbLarger', { name }));
  return { roomId, f, name };
}
// 올리기 전 확인: 올릴 수 있는지와, 글자 파일이면 비밀값처럼 보이는 내용이 있는지(값은 보내지 않고 종류만).
handle('folder:check', async (rawRoom, raw) => {
  const { f, name } = folderAttach(rawRoom, raw);
  const head = readFileSync(f.abs).subarray(0, 512 * 1024);
  const found = head.includes(0) ? null : explainSensitive(head.toString('utf8'));
  return { name, size: f.size, warn: found ? t('main.app.fileLooksSecret', { kind: found.kind }) : '' };
});
handle('folder:upload', async (rawRoom, raw, uploadId) => {
  const { roomId, f, name } = folderAttach(rawRoom, raw);
  return content.uploadFile(roomId, readFileSync(f.abs), { name, uploadId: uploadId === undefined ? '' : uuid(uploadId, 'uploadNo'), mime: MIME[extname(f.abs).toLowerCase()] || 'application/octet-stream' });
});
handle('folder:reveal', async (rawRoom, raw) => {
  shell.showItemInFolder(roomFolderFile(rawRoom, raw).abs);
  return true;
});
// 내 AI 가 만들거나 고친 파일을 이 Mac 의 기본 앱으로 엽니다(Claude·Codex 앱에서 파일을 눌러 여는 것과 같게).
// 실행되거나 설치가 시작되는 종류(.app·.command·.sh 등)와 실행 권한이 있는 파일은 열지 않습니다(AI 가 만든 파일이 눌러서 실행되지 않게).
// 기본 앱에서 바로 여는 종류(허용 목록): 문서·이미지·오피스·글·흔한 코드 파일. 그 밖(실행·설치·스크립트·브라우저에서 스크립트가 도는 HTML 등)은 열지 않습니다.
const OPEN_IN_APP_EXT = new Set(['md', 'markdown', 'txt', 'rtf', 'pdf', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'bmp', 'tif', 'tiff', 'csv', 'tsv', 'json', 'jsonl', 'yaml', 'yml', 'toml', 'log', 'ini', 'conf', 'cfg',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'pages', 'numbers', 'key', 'hwp', 'hwpx', 'odt', 'ods', 'odp', 'mp3', 'wav', 'm4a', 'mp4', 'mov',
  'ts', 'tsx', 'jsx', 'java', 'kt', 'go', 'rs', 'swift', 'c', 'h', 'cpp', 'hpp', 'cs', 'css', 'scss', 'sql', 'proto', 'gradle', 'vue', 'svelte', 'tf']);
async function openInDefaultApp(abs) {
  let st;
  try { st = statSync(abs); } catch { throw localError(t('main.app.couldntFindFileMay')); }
  const ext = (/\.([A-Za-z0-9]{1,10})$/.exec(String(abs).normalize('NFKC').trim()) || [])[1]?.toLowerCase() || '';
  if (executableKind(abs) || !st.isFile() || (st.mode & 0o111) || !OPEN_IN_APP_EXT.has(ext)) throw localError(t('main.app.typeFileIsntOpened'));
  const r = await shell.openPath(abs);
  if (r) throw localError(t('main.app.couldntOpenDefaultApp'));
  return true;
}
handle('folder:open', async (rawRoom, raw) => openInDefaultApp(roomFolderFile(rawRoom, raw).abs));

// ---------- 방의 내 AI 세션(방마다 실행부별 하나): 이름 보기·바꾸기, 새 세션으로 시작
// 세션 번호는 화면에 넘기지 않고, 이름과 할 수 있는지만 넘깁니다.
handle('ai:session', async (rawRoom, rawAi) => {
  const { has, name, custom, busy } = await orchestrator.sessionInfo(roomNo(rawRoom), optionAi(rawAi));
  return { has, name, custom, busy };
});
handle('ai:renameSession', async (rawRoom, rawAi, raw) => {
  const roomId = roomNo(rawRoom);
  const { has, name, custom, busy, savedToAi } = await orchestrator.renameSession(roomId, optionAi(rawAi), cleanText(raw, 200, 'taskName'));
  return { has, name, custom, busy, savedToAi };
});
// ---------- 작업 공간(docs/features.md "작업 공간"): 보기·열기(이어 가기)·닫기. 경로는 화면이 보내지 않아요(방의 참고 폴더만 씀).
handle('ws:info', (rawRoom) => { needUser(); return orchestrator.workspaceInfo(roomNo(rawRoom)); });
handle('ws:noticeClose', (rawRoom) => { needUser(); return orchestrator.closeSharedNotice(roomNo(rawRoom)); }); // 남의 글이 든 세션 알림 닫기(3a-2)
handle('ws:memoryOk', (rawRoom, mark) => { needUser(); return orchestrator.confirmMemory(roomNo(rawRoom), mark); }); // 남의 글 차례에서 바뀐 작업 기억을 확인함(3a-2 2차)
handle('ws:memoryReveal', (rawRoom) => { needUser(); const file = orchestrator.openMemory(roomNo(rawRoom)); if (file) shell.showItemInFolder(file); return !!file; }); // 작업 기억 위치를 Finder 에서
// [채널 내용 먼저 살펴보기](묻고 시작, 열기만으로는 요청이 나가지 않음)·⋯ 메뉴의 "현재 작업에서 채널 자료로 이어가기"가 함께 써요(orchestrator.continueChannelWork)
handle('ws:continueChannelWork', async rawRoom => {
  needUser();
  const id = roomNo(rawRoom);
  await orchestrator.continueChannelWork(id, { confirmRepeats: confirmStops(workspaces.get(id)?.collaborationStart === 'offered' ? 'look' : 'materials') });
  return orchestrator.workspaceInfo(id);
});
handle('ws:open', async (rawRoom, carry, skipFirst, rawPlatform) => {
  needUser();
  const roomId = roomNo(rawRoom);
  // 다른 Mac 에 열려 있으면 메인 확인 창으로 넘겨받기를 물어요(이 길에서만, 화면이 보내는 값으로는 건너뛸 수 없음).
  const rec = await orchestrator.openChannelWorkspace(roomId, { carry: carry === true, skipFirst: skipFirst === true, openingPlatform: rawPlatform == null ? undefined : chatAi(rawPlatform), confirmTakeover: async (other) => (await confirmBox(workspaceTakeoverText(other))).ok });
  orchestrator.reportStatus(roomId);
  return { ...orchestrator.workspaceInfo(roomId), ...(rec ? {} : { cancelled: true }) };
});
// 봇 → 작업 공간 넘기기(3b, docs/ACP.md "봇 → 작업 공간 넘기기"): 카드의 [넘기기]·[작업 공간 열기]·[아니요], 넘긴 차례 결과의 [방에 올리기]·[다시 하기],
// 옛 맡긴 일의 [작업 공간에서 이어 하기]. 화면은 번호만 보내고 메인이 카드·글·기록을 다시 읽어 판단해요. 넘겨받기 확인 창은 이 길에서만 떠요.
const wsTakeover = async (other) => (await confirmBox(workspaceTakeoverText(other))).ok;
handle('ws:handoff', async (rawRoom, rawMessage, carry) => { needUser(); const id = roomNo(rawRoom); const r = await orchestrator.acceptHandoff(id, idNo(rawMessage, 'messageNo'), { carry: flowCarry(carry), confirmTakeover: wsTakeover, confirmRepeats: confirmStops('handoff') }); orchestrator.reportStatus(id); return r; });
// 작업 공간 플랫폼 바꾸기(4단계, 3.4): 봇 플랫폼과 따로. 도는 중·카드 중이면 ws_busy, 준비 안 된 플랫폼이면 not_ready.
// told: 화면의 비교 창이 이미 말한 백그라운드 작업·되풀이 수(askedRepeats)
handle('ws:platform', async (rawRoom, rawAi, told) => { needUser(); const id = roomNo(rawRoom); const to = typeof rawAi === 'string' && CHAT_PLATFORM_IDS.includes(rawAi) ? rawAi : ''; const r = await orchestrator.wsSetPlatform(id, to, { confirmRepeats: askedRepeats(told, confirmStops('platform', { name: platformName(to) })) }); orchestrator.reportStatus(id); return r; });
handle('ws:handoffDecline', async (rawRoom, rawMessage) => { needUser(); return orchestrator.declineHandoff(roomNo(rawRoom), idNo(rawMessage, 'messageNo')); });
handle('ws:handoffRetry', async (rawRoom, rawEntry) => { needUser(); const id = roomNo(rawRoom); const r = await orchestrator.retryHandoff(id, uuid(rawEntry, 'entryNo'), { confirmTakeover: wsTakeover, confirmRepeats: confirmStops('retry') }); orchestrator.reportStatus(id); return r; });
// 답 아래 할 일 상태 줄의 [바꾸기]·[되돌리기](core/taskChange.mjs)
handle('ws:taskChange', async (rawRoom, rawEntry, action) => { needUser(); return orchestrator.taskChangeAct(roomNo(rawRoom), uuid(rawEntry, 'entryNo'), action === 'undo' ? 'undo' : 'apply'); });
handle('ws:handoffPost', async (rawRoom, rawEntry, text) => { needUser(); return orchestrator.postHandoffResult(roomNo(rawRoom), uuid(rawEntry, 'entryNo'), cleanText(text, 20000, 'postBody')); });
handle('ws:taskCarry', async (rawRoom, rawEntry, carry) => { needUser(); const id = roomNo(rawRoom); const r = await orchestrator.carryTask(id, taskEntryId(rawEntry), { carry: flowCarry(carry), confirmTakeover: wsTakeover, confirmRepeats: confirmStops('carry') }); orchestrator.reportStatus(id); return r; });
// 닫기: 늘 메인의 확인 창([작업 공간 닫기]·[취소])으로 물어요. 창에는 지워지는 것(작업 폴더·커밋하지 않은 변경·git 이 무시하는 파일·작업 기억·일지)과
// 남는 것(커밋 있는 브랜치·direct 모드의 사용자 폴더)을 적어요(dialogText.mjs workspaceCloseText). 확인하는 동안 그 방의 차례는 시작되지 않아요.
handle('ws:close', async (rawRoom) => {
  needUser();
  const roomId = roomNo(rawRoom);
  const r = await orchestrator.closeWorkspace(roomId, { confirm: async (check) => (await confirmBox(workspaceCloseText(check))).ok });
  orchestrator.reportStatus(roomId);
  const { closed, keptBranch, cancelled } = r;
  return { closed: !!closed, keptBranch: keptBranch || '', ...(cancelled ? { cancelled: true } : {}) };
});
// 채널·워크스페이스를 나가거나 삭제하면, 또는 그 채널에서 새 작업을 시작하거나 플랫폼을 바꾸면 끊기는 백그라운드 작업과 되풀이의 수(확인 창이 말함). ai: 그 플랫폼의 것만. leave: 나가거나 삭제함(답하던 차례도 끊김)
handle('ai:roomStops', async (rooms, rawAi, leave) => {
  needUser();
  const ai = rawAi ? optionAi(rawAi) : '', list = (Array.isArray(rooms) ? rooms : [rooms]).slice(0, 2000).map(roomNo);
  return leave === true ? orchestrator.leaveStops(list) : orchestrator.stopsIn(list.map((x) => [x, ai]));
});
handle('ai:spaceStops', async (id) => { needUser(); return orchestrator.spaceStops(idNo(id, 'workspaceNo'), (roomId) => roomStates.get(roomId)); });
// 보내는 자료를 모두 철회하면 멈추는 것의 수(Mac 과 폰의 확인 창이 말함): 답하는 중인 작업·서비스 봇의 일, 백그라운드 작업, 되풀이
async function consentStops() {
  let now;
  const cut = await orchestrator.consentStops(async (rooms) => (now = await sendConsent.afterClear(rooms)));
  return { ...cut, work: cut.work + svcRunner.hitBy(now.grants, now.off).length };
}
handle('ai:consentStops', () => { needUser(); return consentStops(); });
// 설정 › 작업 공간 › 남은 작업 폴더: 대화를 나가거나 지웠지만 커밋하지 않은 변경이 남은 작업 폴더(와 정보를 읽지 못하는 작업 공간 폴더). 경로는 폴더 이름만 화면에 줘요.
handle('ws:leftovers', () => {
  needUser();
  return Promise.all(workspaces.leftovers().map(async (x) => ({ roomId: x.roomId, kind: x.kind, ...(x.why ? { why: x.why } : {}), ...(await workspaces.leftoverSize(x.roomId)), folderLabel: String(x.folder || '').replace(/\/+$/, '').split('/').pop(), branch: x.branch, mode: x.mode, at: x.at, title: x.title || search.rooms.get(x.roomId)?.title || '' })));
});
// 남은 작업 폴더 모두 지우기(2개 이상일 때 화면에 단추): 개수와 "되돌릴 수 없어요"를 확인 창으로 물어요.
handle('ws:leftoverDiscardAll', async () => {
  needUser();
  const confirm = async (n) => (await confirmBox(leftoversDiscardAllText(n))).ok;
  // 일부가 실패해도 나머지는 지우고, 실패한 개수·이름·까닭을 돌려줘요(화면이 "N개 지웠어요 · M개는 지우지 못했어요"로 알림, 3a-2 C3).
  const r = await workspaces.discardAll({ confirm, beforeRemove: (rec) => workspaceMemory.remove(rec), nameOf: (x) => x.title || search.rooms.get(x.roomId)?.title || '', warn: (e) => appLog.warn('workspace', '남은 작업 폴더를 지우지 못했어요', e) }); // hangul-ok: log
  send('ws:leftovers');
  return r;
});
handle('ws:leftoverReveal', (rawRoom) => {
  needUser();
  const path = workspaces.leftoverPath(roomNo(rawRoom));
  if (!path) throw localError(t('main.app.couldntFindWorkingFolder'));
  shell.showItemInFolder(path);
  return true;
});
handle('ws:leftoverDiscard', async (rawRoom) => {
  needUser();
  const roomId = roomNo(rawRoom);
  const r = await workspaces.discard(roomId, { confirm: async (check) => (await confirmBox(workspaceDiscardText(check))).ok, beforeRemove: (rec) => workspaceMemory.remove(rec) });
  send('ws:leftovers');
  return { closed: !!r.closed, keptBranch: r.keptBranch || '', ...(r.cancelled ? { cancelled: true } : {}) };
});
// told: 화면의 확인 창이 이미 말한 백그라운드 작업·되풀이 수. → 시작했는지(그사이 늘어 다시 물었을 때 취소하면 false)
handle('ai:newSession', (rawRoom, rawAi, told) => orchestrator.startNewSession(roomNo(rawRoom), optionAi(rawAi), askedRepeats(told, confirmStops('fresh'))));
// 홈에서 쓰던 세션을 이 채널의 내 AI 로 이어 쓰기(#6): 고를 수 있는 홈 세션 목록과, 고른 세션 옮기기.
// 이 채널에 다른 작업 폴더가 있으면 그 폴더로 바꾸는 것을 먼저 확인받습니다(폴더 고르기와 같은 판정). 폴더가 없던 채널이면 묻지 않고 그 폴더를 써요.
// 지금 작업 공간에서 이어 갈 수 없는 폴더의 작업이면 작업 공간을 끝낼지 한 번 묻고(사라지는 것·남는 것과 함께) 이어서 가져와요.
handle('ai:homeSessions', async (rawRoom, rawAi, cached) => { needUser(); roomNo(rawRoom); return orchestrator.solo.adoptable(adoptAi(rawAi), { cached: cached === true }); });
handle('ai:adoptSession', async (rawRoom, rawAi, rawKey, open, skipFirst) => {
  needUser();
  const roomId = roomNo(rawRoom);
  const ai = adoptAi(rawAi);
  const key = soloNo(rawKey);
  const busy = orchestrator.sessionBusyReason(roomId);
  if (busy) throw new Error(busy);
  const current = orchestrator.roomGuard(roomId);
  let c = await orchestrator.solo.adoptCheck(key, ai, orchestrator.roomDm(roomId));
  if (!current()) throw localError(t('main.app.taskWasntImported'));
  const closing = orchestrator.adoptEnds(roomId, c.cwd); // 지금 작업 공간을 끝내야 가져올 수 있음
  const needsOpen = closing || (open === true && !workspaces.has(roomId));
  const refusal = needsOpen ? '' : orchestrator.adoptRefusal(roomId, c.cwd);
  if (refusal) throw new Error(refusal);
  const before = store.room(roomId);
  // 옮겨 오면 그 작업에 남은 되풀이도, 이 채널이 쓰던 Claude 작업의 되풀이도 멈춰요: 더한 수로 한 번만 물어요(폴더 확인 창이 뜨면 그 창이 함께 말함).
  // ACP 는 그 작업의 세션을 닫고 채널에서 다시 열어 그 작업이 뒤에서 돌리던 것도 끊겨요.
  const ends = [...new Set([ai === 'claude' ? orchestrator.claudeLive.holder(c.sessionId) : isAcpPlatform(ai) ? key : undefined, ai === 'claude' || closing || (!workspaces.has(roomId) && before.folder !== c.cwd) ? roomId : undefined].filter((x) => x !== undefined))];
  let told, also = null; // also: 끝내기 확인 창에 함께 적을 것
  const here = !needsOpen && workspaces.has(roomId); // 열려 있는 작업 공간으로 그대로 옮김(같은 폴더): 옮길지와, 옮기면 끊기는 것만 물어요
  if (needsOpen || here || before.folder !== c.cwd) {
    const risk = folderRiskReal(c.cwd);
    if (risk.level === 'block') throw localError(risk.reason);
    const base = c.cwd.replace(/\/+$/, '').split('/').pop() || c.cwd;
    const repeats = orchestrator.repeatsIn(ends);
    const [stops, cuts] = await Promise.all([
      orchestrator.moveStops(roomId, key), // 채널의 방식이 더 좁아 멈추는 명령의 수
      closing ? { jobs: 0, repeats: 0 } : orchestrator.moveCuts(roomId, ai, key, { folder: c.cwd, sessionId: c.sessionId }), // 끝내는 창은 스스로 세어 말해요(closeWorkspace)
    ]);
    const has = here ? {} : folderMcpServers(c.cwd), servers = Object.keys(has); // 창에 보인 때의 내용으로 승인을 적어요
    const change = !here && !!before.folder && before.folder !== c.cwd;
    const warn = !here && risk.level === 'warn' && before.folder !== c.cwd ? folderWarnText(risk) : '';
    const place = { where: thisRoom(roomStates.get(roomId), '의', t), kind: roomKind(roomStates.get(roomId)), folder: base.length > 40 ? `${base.slice(0, 38)}…` : base, reason: warn || t('desktop.dialog.confirm.adoptOut') }; // hangul-ok: Korean-only josa argument of a dictionary sentence
    const notes = [folderServersText(servers)].filter(Boolean);
    if (closing) {
      told = repeats;
      also = { name: c.name || t('workspace.panel.unnamedTask'), note: [change ? t('desktop.dialog.confirm.adoptFolderNext', { folder: place.folder, reason: warn }) : warn, ...notes].filter(Boolean).join(' '), ...stops, done: () => orchestrator.solo.markServers(c.cwd, servers, true, has) };
    } else if (here || change || warn || notes.length || stops.jobs || stops.unsure || cuts.jobs || cuts.repeats) { // 알릴 것이 없으면 묻지 않음
      told = repeats;
      const ask = change ? t('desktop.dialog.confirm.adoptFolder', place) : [t('workspace.panel.askContinue', { name: c.name || t('workspace.panel.unnamedTask'), of: place.where }), warn].filter(Boolean).join(' ');
      const answer = await confirmBox({ message: [ask, ...notes, stopsLine({ ...stops, jobs: cuts.jobs + stops.jobs, repeats: cuts.repeats + told })].filter(Boolean).join(' '), ...(change ? {} : { approve: t('workspace.panel.move') }) });
      if (!answer.ok) throw Object.assign(localError(t('main.app.taskWasntImported')), { code: 'cancelled' });
      orchestrator.solo.markServers(c.cwd, servers, true, has);
    }
    const checked = await orchestrator.solo.adoptCheck(key, ai, orchestrator.roomDm(roomId));
    if (!current() || checked.cwd !== c.cwd || checked.sessionId !== c.sessionId) throw localError(t('main.app.taskWasntImported'));
    c = checked;
  }
  // 지난 대화를 읽는 동안 이 세션을 "정리 중"으로 잠가 홈의 보내기·일괄 정리가 끼어들지 못하게 하고,
  // 다 읽은 뒤 조정부가 마지막 확인과 폴더 바꾸기·세션 붙이기를 한 번에 합니다(중간에 실패해도 폴더만 바뀌어 남지 않게).
  const stopRepeats = await orchestrator.askAllRepeats(ends, askedRepeats(told, confirmStops('move')));
  if (!stopRepeats || !current()) throw Object.assign(localError(t('main.app.taskWasntImported')), { code: 'cancelled' });
  const sid = `${ai}:${c.sessionId}`;
  orchestrator.managing ||= new Set();
  if (orchestrator.managing.has(sid)) throw localError(t('main.app.agentScreenTidyingTask'));
  orchestrator.managing.add(sid);
  try {
    const [entries, own] = await Promise.all([orchestrator.solo.adoptHistory(key), orchestrator.ownModeOf(ai, c.cwd)]);
    if (!current()) throw localError(t('main.app.taskWasntImported'));
    let created = null, checked = null;
    // 지난 대화를 다 읽은 뒤, 새로 열기 바로 앞에서 끝내요. 취소하면 아무것도 바뀌지 않아요.
    if (closing) {
      // 새로 열 수 없는 때(오프라인·보관한 채널·그사이 가져올 작업이 일하기 시작함)면 끝내지 않아요. 창을 띄우기 전과, 답을 받은 뒤 지우기 바로 앞에서 봐요.
      const ready = async () => {
        const [snap, now] = await Promise.all([conn.api('GET', `/api/rooms/${roomId}?limit=1`), orchestrator.solo.adoptCheck(key, ai, orchestrator.roomDm(roomId), { held: true })]);
        if (!snap?.me || snap.room?.archived || !current() || now.cwd !== c.cwd || now.sessionId !== c.sessionId) throw localError(t('main.app.taskWasntImported'));
        checked = { ...checked, snap };
      };
      await ready();
      const asked = await orchestrator.askTakeover(roomId, wsTakeover); // 다른 Mac 에 열려 있을 수 있으면 끝내기 전에 물어요
      if (!asked.ok) throw Object.assign(localError(t('main.app.taskWasntImported')), { code: 'cancelled' });
      checked = { ...checked, takeover: asked.takeover };
      const r = await orchestrator.closeWorkspace(roomId, { scopes: ends, ready, confirm: async (check) => (await confirmBox(workspaceCloseText(check, { adopt: also }))).ok });
      if (!r.closed) throw Object.assign(localError(t('main.app.taskWasntImported')), { code: 'cancelled' });
      also.done();
    }
    if (needsOpen) {
      if (workspaces.has(roomId)) throw localError(t('main.app.taskWasntImported'));
      created = await orchestrator.openChannelWorkspace(roomId, { adopt: { folder: c.cwd, ai, ...checked }, confirmTakeover: wsTakeover });
      if (!created || !current() || workspaces.get(roomId)?.id !== created.id) throw Object.assign(localError(t('main.app.taskWasntImported')), { code: 'cancelled' });
    }
    orchestrator.adoptSession(roomId, { ai, sessionId: c.sessionId, name: c.name, entries, folder: c.cwd, held: true, stopRepeats, own });
    send('ai:options', { ai, roomId }); // 이어 쓰는 방식이 달라졌을 수 있어 칩을 다시 읽게
    if (skipFirst !== true) orchestrator.continueFirstWork(roomId, created);
  } finally {
    orchestrator.managing.delete(sid);
  }
  orchestrator.reportStatus(roomId);
  orchestrator.sync().catch(() => {});
  return roomLocal(roomId);
});
// 채팅방 작업 공간 세션을 다른 곳에서 이어 열던 ai:resume 은 5단계에서 지웠어요: 화면 진입(작업 공간 ⋯ 메뉴)이 #22 디자인 정리에서 빠져
// 부르는 곳이 없었고, 화면이 넘긴 플랫폼으로 세션을 열어 작업 공간 플랫폼(4단계)과 어긋날 수 있었어요. 채팅방 작업 공간 세션은 터미널 화면의
// "이어 열기"(terminal:open, mode 'resume', 작업 공간 플랫폼)로 열어요.
// 세션을 다른 곳(터미널·Claude 앱)에서 이어 엽니다. 홈의 세션이 써요.
// info: 홈 대화 쪽(solo:resume)이 만든 { ok, ai, reason, sessionId, cwd, command }, busy: ohabout이 지금 그 세션을 쓰는 중이면 그 까닭, tag: 임시 파일 이름
async function resumeElsewhere(ai, info, busy, action, tag) {
  // 화면에는 "이어 갈 수 있는지"와 안 되는 이유만 돌려줍니다. AI 세션 번호와 명령 글은 화면에 필요하지 않습니다(복사는 메인이 직접 합니다).
  // busy: ohabout이 지금 이 세션을 쓰는 중이면 그 까닭(그동안 다른 곳에서 열면 두 곳이 한 세션에 함께 씀).
  // 차례가 끝났어도 그 세션에 백그라운드 작업·승인 대기·받아 갈 차례가 남아 있으면 일하는 중으로 봅니다(메뉴가 미리 막고 까닭을 보임).
  // 되풀이만 남았으면 막지 않고 넘길 때 물어요.
  const liveBusy = info.sessionId && orchestrator.liveOf(ai)?.busySession(info.sessionId) ? t('main.app.backgroundRunProgress') : '';
  const shown = { ok: !!info.ok, reason: info.reason || '', busy: busy || liveBusy };
  if (action === 'info') return shown;
  if (!info.ok) throw new Error(info.reason);
  if (action === 'desktop') {
    // Claude 앱에서 이어 열기: claude --desktop --resume <세션>. ohabout이 그 세션을 쓰는 동안은 열지 않습니다.
    if (ai !== 'claude') throw localError(t('main.app.onlyClaudeTasksOpened'));
    if (shown.busy) throw new Error(`${shown.busy}`);
    const bin = await locate('claude');
    if (!bin) throw localError(t('main.app.couldntFindClaudeCode'));
    // ohabout이 그 세션으로 일하는 중이면(차례·백그라운드 작업·차례 사이 승인 대기·받아 갈 차례, 다른 범위가 쓰는 중, 정리 중) 넘기지 않습니다.
    // 넘기려면 ohabout이 연 Claude 를 닫아야 하는데, 그러면 하던 일이 멈추기 때문입니다.
    const sid = `claude:${info.sessionId}`;
    orchestrator.managing ||= new Set();
    const checkFree = () => {
      if (orchestrator.claudeLive.busySession(info.sessionId)) throw localError(t('main.app.backgroundRunProgressTry'));
      if (orchestrator.inUse?.has(sid) || orchestrator.managing.has(sid)) throw localError(t('main.app.workAreaUsingTask'));
    };
    checkFree();
    const stopRepeats = await askSessionRepeats(info.sessionId, 'claudeApp');
    if (!stopRepeats) throw Object.assign(localError(t('main.app.couldntOpenClaudeApp')), { code: 'cancelled' });
    checkFree(); // 묻는 사이 일을 시작했으면 되풀이를 멈추지 않아요
    stopRepeats();
    if (devEnv('ROOM_RESUME_DRY')) return shown; // 확인용(개발 실행): 실제로 띄우지 않음
    // 넘기는 동안 이 세션을 "정리 중"으로 잠가 홈·채널에서 다시 열지 못하게 합니다(두 곳이 한 세션에 함께 쓰지 않게, 두 번 눌러도 하나만).
    orchestrator.managing.add(sid);
    try {
      // ohabout이 그 세션을 열어 두기만 했으면(쉬는 중) 닫고 끝날 때까지 기다립니다. 열린 채로 두면 Claude Code 가
      // "다른 터미널에서 열려 있어요"로 거절합니다(실측).
      let closed = false;
      await Promise.race([orchestrator.claudeLive.closeAndWait({ sessionId: info.sessionId }, 'desktop').then(() => { closed = true; }, () => { closed = true; }), new Promise((r) => setTimeout(r, 10e3))]);
      // 입력은 /dev/null 로 줍니다(script 는 입력이 파이프·소켓이면 "tcgetattr/ioctl: Operation not supported"로 끝남, 실측). 출력은 1MB 까지만 모읍니다.
      // Finder 에서 띄운 앱에는 TERM 이 없을 수 있어 기본값을 둡니다.
      const env = { TERM: 'xterm-256color', ...childEnv() };
      const once = () => new Promise((done) => {
        let out = '';
        let c;
        try { c = spawn(PTY_BIN, desktopPtyArgs(bin, info.sessionId), { cwd: info.cwd, env, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { done({ r: desktopResult(''), e }); return; }
        const keep = (d) => { if (out.length < 1024 * 1024) out += String(d); };
        c.stdout.on('data', keep);
        c.stderr.on('data', keep);
        const timer = setTimeout(() => { try { c.kill(); } catch {} }, 30e3);
        c.on('error', (e) => { clearTimeout(timer); done({ r: desktopResult(out), e }); });
        c.on('close', () => { clearTimeout(timer); done({ r: desktopResult(out), e: null }); });
      });
      let { r, e } = await once();
      // 닫은 프로세스가 막 끝나는 중이면 한 번 더(잠깐 기다린 뒤)
      if (!r.ok && r.busyElsewhere) { await new Promise((ok) => setTimeout(ok, 1500)); ({ r, e } = await once()); }
      if (r.ok) return shown;
      // ohabout이 연 Claude 가 아직 끝나지 않았으면 그 까닭을, 아니면 다른 터미널을 알립니다.
      if (r.busyElsewhere) throw new Error(closed ? t('main.app.taskOpenAnotherTerminal') : t('main.app.agentTaskClosingTry'));
      // CLI 가 낸 원문(영문 오류·명령 출력)은 기록에만 남기고, 화면에는 할 일만 보입니다.
      const raw = r.reason || String(e?.message || '').split('\n').pop();
      if (raw) appLog.error('ai', `Claude 앱에서 열기 실패: ${raw.slice(0, 300)}`); // hangul-ok: log
      throw localError(t('main.app.couldntOpenClaudeApp'));
    } finally {
      orchestrator.managing.delete(sid);
    }
  }
  if (action === 'copy') {
    clipboard.writeText(info.command);
    return shown;
  }
  const bin = await locate(ai === 'codex' ? 'codex' : 'claude');
  await openTerminal(resumeCommand({ ai, sessionId: info.sessionId, cwd: info.cwd, bin: bin || '' }), tag);
  return shown;
}
// 터미널 앱이 실행할 파일(.command)을 앱 전용 폴더에 만들고 엽니다. 터미널은 그 파일을 로그인 셸에서 실행합니다.
async function openTerminal(command, tag, note) {
  const dir = join(app.getPath('userData'), 'resume');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const file = join(dir, `${tag}.command`);
  writeFileSync(file, resumeScript(command, note), { mode: 0o700 });
  chmodSync(file, 0o700);
  // 확인용(개발 실행에서만): ROOM_RESUME_DRY=1 이면 파일만 만들고 터미널은 띄우지 않습니다.
  if (!devEnv('ROOM_RESUME_DRY')) {
    await new Promise((done, fail) => execFile('/usr/bin/open', ['-a', 'Terminal', file], (e) => (e ? fail(localError(t('main.app.couldntOpenTerminalPaste'))) : done())));
    // 터미널이 파일을 읽어 실행한 뒤에는 남겨 두지 않습니다.
    setTimeout(() => { try { rmSync(file, { force: true }); } catch {} }, 60e3).unref?.();
  }
  return file;
}

// ---------- 세션 정보 칸의 커넥터(MCP 서버 다시 연결·켜고 끄기·로그인)와 컨텍스트 분류(Claude)
// 폴더는 화면이 보내지 않고 메인이 그 채널·세션의 폴더로만 정합니다. 개발 실행의 가짜 AI 가 mcp·context 를 주면 그것을 씁니다.
const MCP_ACTIONS = new Set(['list', 'reconnect', 'toggle']);
async function mcpControl(ai, cwd, scope, action, rawName, enabled) {
  if (!MCP_ACTIONS.has(action)) throw localError(t('main.app.couldntProcessRequestPlease'));
  const name = action === 'list' ? '' : cleanText(rawName, 200, 'mcpServerName');
  cliProvider(ai, 'mcp');
  if (fakeAi?.mcp) return fakeAi.mcp(ai, action, name, enabled === true);
  if (!cwd || !existsSync(cwd)) throw localError(t('agents.claude.noFolder'), { code: 'no_folder' });
  const live = orchestrator.steers.get(scope)?.control || null;
  return ai === 'codex' ? codexMcp({ action, name, enabled: enabled === true }).finally(() => { if (action !== 'list') codexToolList.forget(); }) : claudeMcp(cwd, { action, name, enabled: enabled === true, live });
}
// 로그인은 터미널에서 끝나 앱이 그때를 몰라요: 창을 열 때와 앱으로 돌아올 때 기억한 도구 목록을 버려요(로그인이 키체인에만 남으면 파일 시각은 그대로).
function loginOpened(ai) {
  if (ai !== 'codex') return;
  codexToolList.forget();
  app.once('browser-window-focus', () => codexToolList.forget());
}
async function mcpLogin(ai, cwd, rawName, tag) {
  cliProvider(ai, 'mcpSignIn');
  const name = cleanText(rawName, 200, 'mcpServerName');
  const bin = await locate(ai === 'codex' ? 'codex' : 'claude');
  await openTerminal(mcpLoginCommand({ ai, cwd, name, bin: bin || '' }), tag);
  loginOpened(ai);
  return true;
}
// Claude·Codex 로그인: 터미널 앱에서 로그인 명령을 엽니다(ohabout은 계정 정보를 받지 않음). 끝나고 돌아오면 화면이 다시 확인합니다.
// 로그인: 대화로 쓰는 모든 에이전트(Claude·Codex·ACP)가 같은 길로 터미널에서 그 CLI 의 로그인 명령을 엽니다(resume.mjs aiLoginCommand).
handle('ai:login', async (rawAi) => {
  needUser();
  const ai = optionAi(rawAi);
  forgetLocations();
  const bin = isAcpPlatform(ai) ? [...(await locateMany(platformCommands(ai))).values()].find(Boolean) || '' : await locate(ai === 'codex' ? 'codex' : 'claude');
  if (!bin) throw localError(t('main.app.couldntFindInstallFirst', { platformName: platformName(ai) }));
  await openTerminal(aiLoginCommand({ ai, bin }), `login-${ai}`, t('main.app.whenFinishSigningClose'));
  loginOpened(ai);
  return true;
});
async function contextUsage(ai, cwd, scope, sessionId) {
  if (ai !== 'claude') return null; // Codex 는 분류를 알려 주지 않아 비율만 보입니다.
  if (fakeAi?.context) return fakeAi.context(ai);
  const live = orchestrator.steers.get(scope)?.control || null;
  return cwd ? claudeContext(cwd, { sessionId, live }) : null;
}
const roomCwd = (roomId) => (orchestrator.me ? orchestrator.chatCwd(roomId) : '');
handle('ai:mcp', (rawRoom, rawAi, action, name, enabled) => { const roomId = roomNo(rawRoom); return mcpControl(aiName(rawAi), roomCwd(roomId), roomId, action, name, enabled); });
handle('ai:mcpLogin', (rawRoom, rawAi, name) => { const roomId = roomNo(rawRoom); const cwd = roomCwd(roomId); if (!cwd) throw localError(t('main.app.setReferenceFolderFirst')); return mcpLogin(aiName(rawAi), cwd, name, `mcp-room-${roomId}`); });
handle('ai:context', (rawRoom, rawAi) => { const roomId = roomNo(rawRoom); const ai = aiName(rawAi); return contextUsage(ai, roomCwd(roomId), roomId, orchestrator.chatLocal(roomId)[sessionSlot(ai)] || ''); });
// 홈 작업의 폴더(실행과 같은 판정, soloRunner.fileContext). 열 수 없는 까닭이 정해진 것(보내기 전·다른 곳에서 쓰는 중·폴더 없음)은 우리 글이라 화면이 그대로 보여요.
const soloFolder = (key) => orchestrator.solo.fileContext(key).catch((e) => { throw e?.friendly ? Object.assign(e, { local: true }) : e; });
// 그 까닭이면 폴더 없이(null), 읽다 실패한 것은 그대로 던져요.
const knownFolderNo = (e) => { if (e?.friendly) return null; throw e; };
const soloFolderOrNull = (key) => orchestrator.solo.fileContext(key).catch(knownFolderNo);
handle('solo:mcp', async (rawKey, action, name, enabled) => {
  needUser();
  const key = soloNo(rawKey);
  const c = await soloFolder(key);
  return mcpControl(c.ai, c.cwd, key, action, name, enabled);
});
handle('solo:mcpLogin', async (rawKey, name) => {
  needUser();
  const key = soloNo(rawKey);
  const c = await orchestrator.solo.fileContext(key);
  return mcpLogin(c.ai, c.cwd, name, `mcp-solo-${parseSolo(key).id.replace(/[^\w-]/g, '').slice(0, 60)}`);
});
handle('solo:context', async (rawKey) => {
  needUser();
  const key = soloNo(rawKey);
  const c = await soloFolder(key);
  return contextUsage(c.ai, c.cwd, key, c.sessionId);
});

// ---------- 홈의 세션(채널 없이 혼자 쓰는 내 AI). 채널의 ai:* 통로와 따로 두고, 범위는 soloNo() 로만 받습니다(방 번호 검사 roomNo 는 숫자만 받는 그대로).
// 세션의 폴더는 화면이 보내지 않습니다: 새 세션은 메인 프로세스의 고르기 창에서 고른 폴더(또는 전에 그렇게 써서 최근 목록에 남은 폴더)만,
// 이어 가는 세션은 그 플랫폼의 세션 저장소가 알려 준 폴더만 씁니다. 위험 폴더 판정·확인은 soloRunner.mjs 의 prepare·create 가 합니다.
const needUser = () => { if (!orchestrator.me) throw localError(t('main.app.signUse')); };
// home: 폴더 경로를 ~ 로 줄여 보이는 데 씁니다.
// 도구 화면(window.room.tools*). 입력은 tools/ipc.mjs 가 확인해요
handle('tools:catalog', (o) => { needUser(); return tools.catalog(o); });
handle('tools:search', (o) => { needUser(); return tools.search(o); });
handle('tools:logos', (keys) => { needUser(); return tools.logos(keys); });
handle('tools:detail', (key) => { needUser(); return tools.detail(key); });
handle('tools:add', (o) => { needUser(); return tools.add(o); });
handle('tools:addDirect', (o) => { needUser(); return tools.addDirect(o); });
handle('tools:mine', () => { needUser(); return tools.mine(); });
handle('tools:setOn', (id, on) => { needUser(); return tools.setOn(id, on); });
handle('tools:remove', (id) => { needUser(); return tools.remove(id); });
handle('tools:update', (id) => { needUser(); return tools.update(id); });
handle('tools:retry', (id) => { needUser(); return tools.retry(id); });
handle('tools:setFields', (id, values) => { needUser(); return tools.setFields(id, values); });
handle('tools:login', (id) => { needUser(); return tools.login(id); });
handle('tools:loginCancel', (id) => { needUser(); return tools.loginCancel(id); });
handle('tools:logout', (id) => { needUser(); return tools.logout(id); });
handle('tools:found', () => { needUser(); return tools.found(); });
handle('tools:import', (ids) => { needUser(); return tools.importFound(ids); });
handle('tools:foundHide', (ids) => { needUser(); return tools.foundHide(ids); });
handle('tools:marketAdd', (url) => { needUser(); return tools.marketAdd(url); });
handle('tools:marketRemove', (id) => { needUser(); return tools.marketRemove(id); });
handle('tools:share', (which, on) => { needUser(); return tools.share(which, on); });
handle('tools:companyMarket', async (url) => {
  needUser();
  const userId = orchestrator.me.id;
  const r = await conn.api('PATCH', '/api/org/settings', { toolMarket: tools.companyUrl(url) });
  if (orchestrator.me?.id !== userId) throw localError(t('main.app.accountChangedSoPrevious'), { code: 'session_changed' });
  adoptMe({ ...orchestrator.me, toolMarket: r?.settings?.toolMarket || '' });
  return tools.companyMarket();
});
handle('solo:unread', () => { needUser(); return orchestrator.solo.unreadRows(); });
handle('solo:failed', () => { needUser(); return orchestrator.solo.failedRows(); });
handle('solo:list', async (force, cached) => { needUser(); return { ...(await orchestrator.solo.list({ force: force === true, cached: cached === true && force !== true })), home: orchestrator.solo.home || app.getPath('home'), noImport: acpCatalog.noList() }; });
// 빈 문자열은 해당 계정의 기본 폴더를 뜻합니다.
function homeSessionFolder(requested) {
  if (requested === '') {
    const folder = defaultWorkFolderNow();
    if (!folder) throw localError(t('main.app.couldntFindDefaultWorking'));
    if (store.scopedPrefs().defaultFolderApproval?.real === folder) soloStore.markFolderOk(folder);
    return folder;
  }
  if (typeof requested !== 'string' || !(pickedFolders().has(requested) || soloStore.recentFolders().includes(requested))) throw localError(t('main.app.folderCantUsedSelect'));
  return requested;
}
async function chosenSoloModel(ai, requested) {
  if (!localAgentAllowed(ai)) throw localError(t('main.app.connectAgentFirstThen3'));
  if (requested === undefined || requested === '') return '';
  const epoch = orchestrator.epoch;
  const patch = aiOptionsPatch(ai, { model: requested });
  const models = isAcpPlatform(ai) ? acpModels(acpCatalog.get(ai).settings) : await modelCatalog.models(ai);
  if (epoch !== orchestrator.epoch) throw localError(t('main.app.accountChangedPleaseSelect'));
  const selected = normalizeAiOptions(ai, patch, models).model;
  if (!selected || selected !== requested) {
    throw localError(t('main.app.modelIsntAvailableMac'));
  }
  return selected;
}
handle('solo:new', async (rawAi, requested = '', model) => {
  needUser();
  const ai = homeAiNo(rawAi);
  const chosen = await chosenSoloModel(ai, model);
  return orchestrator.solo.create(ai, homeSessionFolder(requested), { model: chosen });
});
// 새 세션 메뉴의 최근 쓴 폴더에서 하나 빼기: 목록에 있는 경로만 받고, 남은 목록(지금 있는 폴더만)을 돌려줍니다. 폴더·세션은 그대로 둡니다.
handle('solo:forgetFolder', (folder) => {
  needUser();
  if (typeof folder !== 'string' || !soloStore.recentFolders().includes(folder)) throw localError(t('main.app.folderIsntRecentFolders'));
  soloStore.forgetFolder(folder);
  return soloStore.recentFolders().filter((f) => existsQuietly(f, existsSync)); // 문서 폴더 등은 미리 읽지 않음(허용 창)
});
// 세션 내용 찾기(홈 목록의 검색칸): 이 Mac 메모리의 색인에서만 찾습니다(서버로 보내지 않음). 처음에는 뒤에서 읽는 중이라 busy·done·total 을 함께 돌려줍니다.
// 다른 곳에서 시작한 ACP 대화 가져오기(설정한 에이전트가 session/list 를 낼 때만). 세션 번호만 받고, 폴더·이름은 에이전트 목록에서 다시 찾습니다.
handle('solo:importList', async (rawAi) => { needUser(); return orchestrator.solo.acpImportable(homeAiNo(rawAi)); });
handle('solo:import', async (rawAi, rawId) => {
  needUser();
  if (typeof rawId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,200}$/.test(rawId)) throw localError(t('main.app.taskNumberIsntValid'));
  return orchestrator.solo.acpImport(homeAiNo(rawAi), rawId);
});
handle('solo:contentSearch', (query) => { needUser(); return orchestrator.solo.contentSearch(cleanText(query, 200, 'searchText')); });
handle('solo:info', async (rawKey) => { needUser(); const key = soloNo(rawKey); return { ...(await orchestrator.solo.info(key)), routine: soloRoutineView(key) }; });
// 다시 켠 창의 탭 이름(목록을 읽기 전에). 연결을 끊은 플랫폼의 탭은 빼요
handle('solo:names', (rawKeys) => {
  needUser();
  return Object.fromEntries((Array.isArray(rawKeys) ? rawKeys.slice(0, SOLO_MANAGE_MAX) : []).filter((k) => localAgentAllowed(parseSolo(k)?.ai)).map((k) => [k, soloSessionTitle(soloNo(k))]));
});
// id(고정·이름 바꾸기·갈래·예약·내보내기·다른 앱에서 열기)·ids(보관·삭제): 그 줄이 보여 준 세션 번호. 지금 그 이름의 세션과 다르면 하지 않아요(SoloRunner.sure)
const shownId = (id) => (typeof id === 'string' ? id.slice(0, 200) : '');
// 예약 작업 두기·바꾸기(raw: { repeat, day, time, text, on })·삭제(null). 채널의 내 AI 가 쓰는 대화에는 두지 않습니다.
handle('solo:routine', async (rawKey, raw, id) => {
  needUser();
  const key = soloNo(rawKey);
  orchestrator.solo.sure(key, shownId(id));
  const scope = soloStore.file;
  const c = await orchestrator.solo.context(key);
  if (soloStore.file !== scope) throw localError(t('main.app.accountChangedPleaseTry'));
  if (raw === null) {
    if (soloStore.get(key)?.routine) soloStore.put(key, { routine: undefined });
  } else {
    const ch = c.sessionId ? orchestrator.solo.channels().get(`${c.ai}:${c.sessionId}`) : null;
    if (ch) throw localError(t('main.app.routineWorkAreaBusy', { where: channelOf(ch, t), title: String(ch?.title || ''), kind: roomKind(ch?.dm) }));
    const routine = cleanRoutine(raw, soloStore.get(key)?.routine);
    // 이 Mac 에 정보가 없던 대화는 보낼 때(prepare)와 같은 칸으로 정보를 만들어 둡니다(세션 번호를 잃지 않게).
    const seed = soloStore.get(key) ? {} : { ai: c.ai, sessionId: c.sessionId, cwd: c.cwd, ...(c.name ? { name: c.name } : {}), at: Date.now() };
    soloStore.put(key, { ...seed, routine });
  }
  planRoutines();
  orchestrator.emit('session', key);
  orchestrator.emit('soloList', { cached: true });
  return soloRoutineView(key);
});
handle('solo:pin', async (rawKey, pinned, id) => { needUser(); return orchestrator.solo.pin(soloNo(rawKey), pinned, shownId(id)); });
// 홈 폴더 전체에서 쓰던 세션을 누름: 메인 프로세스의 확인 창(질문은 여기서 정함)을 거쳐 그 세션에 기억합니다.
handle('solo:allowHome', (key) => { needUser(); return orchestrator.solo.allowHome(soloNo(key)); });
// 세션 보관·보관 해제·삭제(하나 또는 여럿). 화면이 보낸 세션 이름을 하나하나 soloNo 로 다시 확인하고, 한 번에 SOLO_MANAGE_MAX 개까지.
// 한 번에 하나의 작업만 돌고, 진행은 solo:manage 알림으로, 멈춤은 solo:manageStop 으로 받습니다. 삭제는 soloRunner.manage 가 메인 프로세스의 확인 창(confirmBox)을 띄워
// 사람이 승인했을 때만 지웁니다(개수는 이 키 목록에서 직접 셈). 보관·보관 해제는 되돌릴 수 있어 화면 확인만 거칩니다.
let soloManaging = null;
// 진행 알림은 0.1초에 한 번(끝은 늘)만 보냅니다(수천 개를 처리할 때 화면이 알림마다 다시 그리지 않게).
// 홈을 떠났다 돌아오거나 다른 화면에 있어도 같은 진행을 보이게 모든 창에 { action, done, total, stopping } 을, 끝나면 { end: true, closed: 보관·삭제한 작업, gone: 삭제했음, back: 보관을 해제한 작업, undo: [되돌리기]로 해제함 } 을 보냅니다.
const manageProgress = () => {
  let last = 0;
  return (p) => { const now = Date.now(); if (p.done >= p.total || now - last >= 100) { last = now; send('solo:manage', { ...p, stopping: !!orchestrator.solo.job?.stopping }); } };
};
async function runManage(job, { undo = false } = {}) {
  if (soloManaging) throw localError(t('main.app.taskBeingTidiedTry'));
  const ac = new AbortController();
  soloManaging = ac;
  let moved = null; // 치웠거나 되돌린 작업: 화면이 그 탭을 닫고 다시 열어요(useManagedTabs)
  try {
    const out = await job({ signal: ac.signal, onProgress: manageProgress() });
    if (out?.action === 'delete') fileKeep.drop(phoneRows().filter((r) => out.keys?.includes(r.key)).map((r) => r.id)); // 지운 작업에서 폰이 돌려받아 둔 파일
    if (out?.keys?.length) moved = out.action === 'unarchive' ? { back: out.keys, undo } : { closed: out.keys, gone: out.action === 'delete' };
    return out;
  } finally {
    soloManaging = null;
    send('solo:manage', { end: true, ...moved });
  }
}
// told: 화면의 보관 확인 창이 이미 말한 되풀이 수(askedRepeats)
// undo: 보관 알림의 [되돌리기](닫힌 탭도 다시 엶)
handle('solo:manage', async (action, rawKeys, told, ids, undo) => {
  needUser();
  if (!MANAGE_ACTIONS.includes(action)) throw localError(t('main.app.couldntProcessRequestPlease'));
  if (!Array.isArray(rawKeys) || !rawKeys.length) throw localError(t('main.app.noTaskSelected'));
  if (rawKeys.length > SOLO_MANAGE_MAX) throw localError(t('main.app.tasksAtOnce', { max: SOLO_MANAGE_MAX }));
  const keys = [...new Set(rawKeys.map((k) => soloNo(k)))];
  return runManage((opts) => orchestrator.solo.manage(action, keys, { ...opts, sessions: Object.fromEntries(Object.entries(ids && typeof ids === 'object' ? ids : {}).slice(0, SOLO_MANAGE_MAX).map(([k, id]) => [k, shownId(id)])), confirmRepeats: askedRepeats(told, confirmStops('archive')) }), { undo: undo === true });
});
// 범위로 보관·보관 해제·삭제(전체 선택·폴더 묶음·탭 전체): 화면은 범위만 보내고, 메인이 그때의 전체 목록에서 세션을 다시 계산해 개수 제한 없이 처리합니다.
// 뺄 키(except)는 하나하나 soloNo 로 다시 확인합니다. 삭제는 메인이 센 개수로 확인 창을 띄웁니다.
handle('solo:manageScope', async (action, rawScope, told) => {
  needUser();
  if (!MANAGE_ACTIONS.includes(action)) throw localError(t('main.app.couldntProcessRequestPlease'));
  const scope = cleanScope(rawScope);
  if (!scope) throw localError(t('main.app.couldntProcessRequestPlease'));
  scope.except = scope.except.map((k) => soloNo(k));
  return runManage((opts) => orchestrator.solo.manageScope(action, scope, { ...opts, confirmRepeats: askedRepeats(told, confirmStops('archive')) }));
});
handle('solo:scopeRepeats', (action, rawScope) => {
  needUser();
  const scope = MANAGE_ACTIONS.includes(action) ? cleanScope(rawScope) : null;
  return scope ? orchestrator.solo.scopeRepeats(action, { ...scope, except: scope.except.map((k) => soloNo(k)) }) : 0;
});
handle('solo:manageStop', () => { needUser(); soloManaging?.abort(); if (orchestrator.solo.stopJob()) send('solo:manage', orchestrator.solo.jobState()); return true; });
// 도는 일괄 보관·삭제(화면을 다시 열었을 때 진행 표시를 이어 보임): { action, done, total, stopping } 또는 null
handle('solo:manageState', () => (orchestrator.me ? orchestrator.solo.jobState() : null));

// 지난 대화 한 쪽(그 플랫폼의 세션 저장소에서 읽음). cursor: 앞쪽을 이어 읽을 자리(앞의 응답이 준 값 그대로).
handle('solo:history', async (key, cursor) => { needUser(); const page = await orchestrator.solo.history(soloNo(key), cursor === null || cursor === undefined ? null : cleanText(cursor, 2000, 'readPosition')); return withTouched(soloNo(key), page, page?.entries); });
handle('solo:readReply', (e, rawKey, rawId) => {
  needUser();
  const owner = BrowserWindow.fromWebContents(e.sender);
  if (!owner || owner.isMinimized() || !owner.isVisible()) return false;
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && focused !== owner) return false;
  // 네이티브 키 창이 아직 정해지지 않은 전환 순간에는 두 보이는 창 가운데 가장 최근 입력을 받은 창만 확인합니다.
  const inputAt = windowInput.get(e.sender) || 0;
  if (!focused && appWindows().some(w => w !== owner && w.isVisible() && (windowInput.get(w.webContents) || 0) > inputAt)) return false;
  const key = soloNo(rawKey);
  const id = cleanText(rawId, 200, 'answerNo');
  const changed = soloStore.readReply(key, id);
  if (changed) { orchestrator.emit('soloList', { cached: true }); agentPush.seen(key); }
  return changed;
}, { sender: true });
// 개발 실행의 확인용: 잠자기·잠금·입력 없음 사건을 흉내 내 접속 표시가 바뀌는지 봐요(설치본에는 없음). name: presenceWatch.mjs trigger 의 이름
// 화면이 자리 비움인지 묻기(잠금·잠자기·입력 없음 동안은 보이는 작업도 읽음으로 치지 않음, components/ReadReply.jsx). 바뀌면 presence:away 로 알려요.
handle('presence:away', () => !!presence?.state().away);
if (!app.isPackaged) handle('dev:presence', (name, idle) => { presence?.trigger(cleanText(name, 40, 'incident'), idle === undefined ? undefined : cleanText(idle, 10, 'status')); return presence?.state() || null; });
// 이번 실행에서 ohabout으로 주고받은 줄(메모리)과 지금 쓰는 중인 진행·대기 중인 요청
handle('solo:log', async (key) => { if (!orchestrator.me) return []; const log = await orchestrator.shellAttachmentLog(soloNo(key)); return withTouched(soloNo(key), log, log); });
handle('solo:live', (key) => { needUser(); return withTouched(soloNo(key), orchestrator.live.snapshot(soloNo(key))); });
handle('solo:activity', () => Object.fromEntries([...orchestrator.running.keys()].filter(isSolo).map((k) => [k, orchestrator.activity(k)])));
// 개발 실행에서 가짜 AI 가 commands 를 주면 그것을 씁니다(화면 확인에서 실제 Claude Code·Codex 를 띄우지 않게).
// ACP 에이전트는 에이전트가 알린 명령(available_commands_update)을 씁니다: 그 대화의 열린 세션, 없으면 그 에이전트에서 이번 실행에 마지막으로 받은 목록.
const soloSlash = (ai, cwd, force = false, key = '') => (isAcpPlatform(ai) ? Promise.resolve(withToolItems(ai, acpSlashItems(acpPool.commands(key, ai)), { own: acpPool.ownTools(ai, cwd) })) : fakeAi?.commands ? Promise.resolve(withToolItems(ai, fakeAi.commands(ai))) : cwd && existsSync(cwd) ? (ai === 'codex' ? codexCommands(cwd, { force }) : claudeCommands(cwd, { force })).then((items) => withToolItems(ai, items)).catch(() => null) : Promise.resolve(null));
// "/" 목록: 그 폴더에서 Claude Code·Codex 를 띄워 읽으므로, 실행과 같은 판정을 통과하고 이 앱에서 확인받은 폴더에서만 읽습니다(soloRunner.fileContext).
handle('solo:commands', async (rawKey, force) => {
  needUser();
  const c = await orchestrator.solo.fileContext(soloNo(rawKey)).catch(() => null);
  if (!c) return null;
  return shownSlashItems(await soloSlash(c.ai, c.cwd, force === true, soloNo(rawKey)));
});
// @파일 멘션: 그 세션의 폴더 안(실행과 같은 판정을 통과하고 이 앱에서 확인받은 폴더만, soloRunner.fileContext). 못 쓰면 빈 목록.
async function soloMentions(rawKey, query) {
  const q = mentionQuery(query);
  const c = await orchestrator.solo.fileContext(soloNo(rawKey)).catch(() => null);
  if (!c) return { items: [], partial: false };
  // 홈 폴더 세션: 로그인 정보·키·앱 데이터 폴더는 후보로 내지 않습니다.
  return mentions.search([{ ...mentionRoot(c.cwd), ...(c.protect ? { skip: homeMentionSkip() } : {}) }], q);
}
handle('solo:mentions', (key, query) => { needUser(); return soloMentions(key, query); });
// /memory: 그 세션의 AI 가 읽는 지침 파일. 폴더는 실행과 같은 판정을 통과하고 확인받은 것만(못 쓰면 사용자 설정 파일만).
handle('solo:memory', async (rawKey) => {
  needUser();
  const key = soloNo(rawKey);
  const c = await soloFolderOrNull(key);
  return memoryList(c?.ai || parseSolo(key).ai, c?.cwd || '');
});
handle('solo:memoryOpen', async (rawKey, id) => {
  needUser();
  const key = soloNo(rawKey);
  const c = await orchestrator.solo.fileContext(key).catch(() => null);
  const r = await shell.openPath(memoryPath(c?.ai || parseSolo(key).ai, c?.cwd || '', countNo(id)));
  if (r) throw localError(t('main.app.couldntOpenEditor'));
  return true;
});
// /clear·/new: 같은 폴더·같은 AI 의 새 세션(지금 세션은 그대로 남음)
handle('solo:newHere', async (rawKey) => { needUser(); return orchestrator.solo.newHere(soloNo(rawKey)); });
// 보내기: 보내기 전 확인(채널에 묶인 세션·폴더 위험·다른 앱에서 열림)을 거친 뒤 줄을 세웁니다. 명령 이름은 그 세션의 폴더에서 읽은 실제 목록에서 다시 찾습니다.
handle('solo:chat', async (rawKey, text, fileIds, opts) => {
  needUser();
  const key = soloNo(rawKey);
  const body = cleanText(text, 100000, 'sendBody');
  const still = holdSession();
  // 확인받지 않은 폴더에서는 화면이 "/" 목록을 읽지 못해요. 입력칸에 직접 쓴 "/이름 …"만 'check' 로 오고, 폴더를 확인받은 뒤 여기서 명령인지 가려요(목록에 없으면 보통 글).
  const check = slashCheck(body, opts);
  const late = check && await orchestrator.solo.fileContext(key).then(() => false, (e) => e.code === 'unconfirmed') ? check : null;
  const c = await orchestrator.solo.prepare(key);
  const want = slashRequest(body, opts) || late;
  let command = null;
  if (want) {
    const item = want.ai === c.ai ? findRunnable(await soloSlash(c.ai, c.cwd), want.name) : null;
    if (item) command = { ai: c.ai, item };
    else if (!late) throw localError(t('main.app.couldntFindCommandSelect', { name: want.name }));
  } else if (isAcpPlatform(c.ai)) ({ command } = await soloTyped(key, c, body, false)); // ACP 는 화면이 "/이름 …"을 글로 보내요
  const op = opRequest(opts);
  if (op && (command || c.ai !== 'codex')) throw localError(t('main.app.commandOnlyAvailableCodex', { op }));
  const target = reviewTargetInput(opts);
  if (target && op !== 'review') throw localError(t('main.app.commandFormatIsntValid'));
  const ids = aiFileIds(fileIds);
  await soloFiles.ready(ids);
  still();
  const attach = ids.length ? soloFiles.commit(soloSlot(key), ids) : null;
  // now: 일하는 중 [지금 보내기]로 파일을 붙인 말(줄에 세운 뒤 곧바로 이어 넣음)
  try { orchestrator.solo.chat(c, body, attach, command, op, target, { now: opts?.now === true }); } catch (e) { returnFiles(key, attach); throw e; }
  return true;
});
handle('solo:shell', async (rawKey, text) => {
  needUser();
  needTypedCommand();
  return soloShellRun(soloNo(rawKey), cleanText(text, 4000, 'commandToRun'));
});
// 홈 대화의 ! 셸 명령(Mac 입력칸과 폰의 turn.shell 이 같이 씀)
async function soloShellRun(key, command) {
  const still = holdSession();
  await orchestrator.solo.prepare(key, { servers: false });
  still();
  orchestrator.shell(key, command, async () => {
    const c = await orchestrator.solo.fileContext(key);
    return { ai: c.ai, cwd: c.cwd, threadId: c.ai === 'codex' ? c.sessionId || '' : '' };
  });
  return true;
}
handle('solo:side', async (rawKey, text, ask) => {
  needUser();
  const key = soloNo(rawKey);
  const question = cleanText(text, 20000, 'questionBody');
  return orchestrator.side(key, question, async () => {
    await orchestrator.solo.prepare(key);
    const c = await orchestrator.solo.fileContext(key);
    return { ai: c.ai, cwd: c.cwd, sessionId: c.sessionId || '', options: c.meta?.options };
  }, uuid(ask));
});
handle('solo:sideStop', (rawKey, ask) => { needUser(); return orchestrator.stopSide(soloNo(rawKey), uuid(ask)); });
handle('solo:steer', (key, text) => { needUser(); return orchestrator.solo.steer(soloNo(key), cleanText(text, 100000, 'sendBody')); });
handle('solo:stopTask', (key, rawTask) => { needUser(); return orchestrator.stopTask(soloNo(key), taskNo(rawTask)); });
handle('solo:agentLog', (key, ref) => { needUser(); return orchestrator.agentLog(soloNo(key), agentRef(ref)); });
handle('solo:limitAction', (key, rawAction) => { needUser(); return orchestrator.limitAction(soloNo(key), limitActionArg(rawAction)); });
handle('solo:background', (key) => { needUser(); return orchestrator.backgroundNow(soloNo(key)); });
handle('solo:terminals', (key) => { needUser(); return orchestrator.terminals(soloNo(key)); });
handle('solo:goal', (key, rawAction) => { needUser(); return orchestrator.goal(soloNo(key), goalAction(rawAction)); });
handle('solo:stopTerminals', (key) => { needUser(); return orchestrator.stopTerminals(soloNo(key)); });
// 세션 정보 칸의 환경·변경 사항: 그 세션의 폴더(실행과 같은 판정을 통과하고 이 앱에서 확인받은 폴더만, soloRunner.fileContext). 못 쓰면 빈 목록.
handle('solo:gitInfo', async (rawKey) => {
  needUser();
  const c = await orchestrator.solo.fileContext(soloNo(rawKey)).catch(knownFolderNo);
  if (!c?.cwd) return [];
  void rememberGitDir(c.cwd, reviewGitDirs); // 변경 사항 창이 쓸 git 폴더를 처음 보는 때 기억
  return [{ name: basename(c.cwd), path: c.cwd, ...(await readGitInfo(c.cwd)) }];
});
// Codex /review 의 대상 고르기: 그 세션의 폴더에서 브랜치와 최근 커밋(읽기 전용 git). 저장소가 아니면 null.
handle('solo:gitRefs', async (rawKey) => {
  needUser();
  const c = await soloFolder(soloNo(rawKey));
  return c.cwd ? gitRefs(c.cwd) : null;
});
// 변경 사항 창: 그 세션의 폴더 하나(solo:gitInfo 와 같은 판정, soloRunner.fileContext). 못 쓰면 폴더 없음.
// 목록에는 까닭이 정해진 것(보내기 전·다른 곳에서 쓰는 중 등)을 note 로 함께 줘요: 머리 줄에 폴더가 보이는데 "폴더가 없어요"라고 하지 않게.
const reviewSoloDirs = async (rawKey) => { needUser(); const c = await orchestrator.solo.fileContext(soloNo(rawKey)).catch(() => null); return c?.cwd ? [c.cwd] : []; };
handle('solo:reviewList', async (rawKey, raw) => {
  const req = reviewInput(raw);
  needUser();
  let note = '';
  const c = await orchestrator.solo.fileContext(soloNo(rawKey)).catch((e) => { if (e?.friendly) note = e.message; return null; });
  const res = await reviewListIn(c?.cwd ? [c.cwd] : [], req, { known: reviewGitDirs });
  return res.none && note ? { ...res, note } : res;
});
handle('solo:reviewDiff', async (rawKey, raw) => { const req = reviewInput(raw); return reviewDiffIn(await reviewSoloDirs(rawKey), req, { known: reviewGitDirs }); });
handle('solo:reviewAct', async (rawKey, raw) => { const req = reviewInput(raw, { act: true }); return reviewActIn(await reviewSoloDirs(rawKey), req, reviewWrite); });
handle('solo:stop', (key) => { needUser(); return orchestrator.cancel(soloNo(key)); });
handle('solo:queue', async (rawKey, id, action) => {
  needUser();
  const key = soloNo(rawKey);
  const mode = action === 'steer' ? 'steer' : action === 'send' ? 'send' : 'cancel';
  const out = await orchestrator.queueAction(key, uuid(id, 'requestNo'), mode);
  return mode === 'steer' ? out : out ? { text: out.text, files: returnFiles(key, out), ...(out.quotes ? { quotes: out.quotes } : {}) } : true;
});
handle('solo:undo', (key, entryId) => { needUser(); return orchestrator.solo.undo(soloNo(key), uuid(entryId, 'entryNo')); });
handle('solo:undoCopy', (key, entryId) => saveUndoCopy(soloNo(key), uuid(entryId, 'entryNo')));
handle('solo:rewind', (key, entryId, files) => { needUser(); return orchestrator.rewind(soloNo(key), uuid(entryId, 'entryNo'), { files: files === true }); });
handle('solo:fork', (key, id) => { needUser(); return orchestrator.solo.fork(soloNo(key), { id: shownId(id) }); });
handle('solo:rename', (key, raw, id) => { needUser(); return orchestrator.solo.rename(soloNo(key), cleanText(raw, 200, 'taskName'), shownId(id)); });
// 다른 곳(터미널·Claude 앱)에서 이 세션 열기(resumeElsewhere).
handle('solo:resume', async (rawKey, action, id) => {
  needUser();
  const key = soloNo(rawKey);
  orchestrator.solo.sure(key, shownId(id));
  if (!['info', 'copy', 'open', 'desktop'].includes(action)) throw localError(t('main.app.couldntProcessRequestPlease'));
  const c = await orchestrator.solo.context(key);
  const base = { ok: false, ai: c.ai, reason: '', sessionId: '', cwd: '', command: '' };
  const channel = c.sessionId ? orchestrator.solo.channels().get(`${c.ai}:${c.sessionId}`) : null;
  let info;
  if (!c.sessionId || !validSessionId(c.sessionId)) info = { ...base, reason: t('main.app.openElsewhereAfterSending') };
  else if (!c.cwd || !existsSync(c.cwd)) info = { ...base, reason: t('main.app.couldntFindTasksFolder') };
  else {
    try { info = { ...base, ok: true, sessionId: c.sessionId, cwd: c.cwd, command: resumeCommand({ ai: c.ai, sessionId: c.sessionId, cwd: c.cwd }) }; } catch (e) { info = { ...base, reason: e.message }; }
  }
  return resumeElsewhere(c.ai, info, orchestrator.sessionBusyReason(channel ? channel.roomId : key), action, // 채널 작업 공간의 작업이면 그 작업 공간이 일하는 중인지
     `solo-${parseSolo(key).id.replace(/[^\w-]/g, '').slice(0, 60)}`);
});
// 홈 세션에 붙이는 파일(이 Mac 의 앱 전용 폴더에만, 이번 실행 동안)
handle('soloFile:add', (rawKey, file) => {
  needUser();
  const key = soloNo(rawKey);
  if (!file || typeof file !== 'object' || !(file.bytes instanceof ArrayBuffer || ArrayBuffer.isView(file.bytes))) throw localError(t('main.app.fileAttachIsntValid'));
  return stageAsked(soloFiles, soloSlot(key), key, { name: fileLabel(file.name), bytes: file.bytes });
});
// 새 작업에서 플랫폼·폴더를 바꿀 때: 붙여 둔 첨부를 새 대화 자리로(파일은 그대로)
handle('soloFile:move', (rawFrom, rawTo, ids) => {
  needUser();
  const from = soloSlot(soloNo(rawFrom));
  const list = (Array.isArray(ids) ? ids : []).slice(0, AI_STAGED_MAX).map((id) => uuid(id, 'fileNo'));
  const out = soloFiles.move(from, soloSlot(soloNo(rawTo)), list);
  for (const id of out) if (fileKeep.get(id)) fileKeep.note(id, { key: rawTo });
  return out;
});
handle('soloFile:discard', (id) => { needUser(); fileKeep.drop([uuid(id, 'fileNo')]); return soloFiles.discard(id); });
handle('soloFile:again', (rawKey, batch, files) => { needUser(); const key = soloNo(rawKey); return attachAgain(soloFiles, soloSlot(key), key, batch, files, (ref) => soloFileAt(key, ref)); });
handle('soloFile:preview', async (rawKey, ref) => {
  needUser();
  if (ref?.id) await soloFiles.ready([ref.id]);
  const { path, name } = soloFileAt(soloNo(rawKey), fileRef(ref));
  return buildPreview({ name, mime: '', bytes: readFileSync(path) }, previewTmp);
});
handle('soloFile:look', async (rawKey, ref) => {
  needUser();
  if (ref?.id) await soloFiles.ready([ref.id]);
  return agentLook(soloFileAt(soloNo(rawKey), fileRef(ref)));
});
handle('soloFile:video', async (rawKey, ref) => {
  needUser();
  if (ref?.id) await soloFiles.ready([ref.id]);
  return agentVideo(soloFileAt(soloNo(rawKey), fileRef(ref)));
});
handle('soloFile:save', async (rawKey, ref, name) => {
  needUser();
  if (ref?.id) await soloFiles.ready([ref.id]);
  const { path } = soloFileAt(soloNo(rawKey), fileRef(ref));
  const target = await askSavePath(name);
  if (!target) return null;
  await writePicked(() => copyFileSync(path, target));
  shell.showItemInFolder(target);
  return target;
});
// 내 AI 가 고치거나 만든 파일 열어 보기: 그 세션의 폴더 안의 파일만(folderFile.mjs 의 판정 그대로: 폴더 밖·비밀값이 들 수 있는 파일은 열지 않음).
// 폴더 자체도 실행과 같은 판정(홈 전체·디스크 전체·시스템·~/Library 등은 막음)을 거치고, 이 앱에서 확인받은 폴더여야 합니다(soloRunner.fileContext).
// 홈 폴더 세션이면 로그인 정보·키·앱 데이터 폴더 안의 파일도 열지 않습니다(homeFolderFile).
// 폴더 밖 전체 경로는 이 작업의 도구가 다룬 파일일 때만(scopedFile).
// 세션 폴더를 열 수 없는 상태(확인 전·채널에서 쓰는 중 등)면 폴더 밖 파일도 열지 않습니다(fileContext 의 오류 그대로).
const soloFolderFile = async (rawKey, raw) => {
  const key = soloNo(rawKey);
  const c = await orchestrator.solo.fileContext(key);
  return scopedFile(key, (text) => homeFolderFile(c, text), raw);
};
handle('solo:folderExists', async (rawKey, list, pics) => {
  needUser();
  const key = soloNo(rawKey);
  const paths = pathList(list);
  let c;
  try { c = await orchestrator.solo.fileContext(key); } catch { return paths.map(() => false); }
  return filesThere(paths, pathList(pics), (p) => !quietMiss(p, c.cwd) && scopedFile(key, (text) => homeFolderFile(c, text), p));
});
// 도구 결과 이미지(ai/aiStore.mjs 에 보관한 것): 참조(내용 해시 이름)로만 받고 그 폴더 밖은 읽지 않습니다.
handle('ai:image', (ref) => readImage(cleanText(ref, 80, 'imageRef')));
handle('ai:imageSave', async (ref, name) => {
  const clean = cleanText(ref, 80, 'imageRef');
  imageBytes(clean); // 저장할 곳을 묻기 전에 있는지 봅니다.
  const target = await askSavePath(fileLabel(cleanText(name || clean, 200, 'fileName')));
  if (!target) return null;
  const { bytes } = imageBytes(clean);
  await writePicked(() => writeFileSync(target, bytes));
  shell.showItemInFolder(target);
  return target;
});
// 잘린 도구 출력의 전체(전체 보기)
handle('ai:output', (ref) => readText(cleanText(ref, 80, 'outputRef')));
handle('solo:folderPreview', async (rawKey, raw) => {
  needUser();
  const f = await soloFolderFile(rawKey, raw);
  const name = basename(f.abs);
  return { ...(await buildPreview({ name, mime: '', bytes: readFileSync(f.abs) }, previewTmp)), name, path: f.rel, line: f.line, end: f.end };
});
handle('solo:folderSaveAs', async (rawKey, raw) => {
  needUser();
  const f = await soloFolderFile(rawKey, raw);
  const target = await askSavePath(basename(f.abs));
  if (!target) return null;
  await writePicked(() => copyFileSync(f.abs, target));
  shell.showItemInFolder(target);
  return target;
});
handle('solo:folderReveal', async (rawKey, raw) => {
  needUser();
  shell.showItemInFolder((await soloFolderFile(rawKey, raw)).abs);
  return true;
});
handle('solo:folderOpen', async (rawKey, raw) => { needUser(); return openInDefaultApp((await soloFolderFile(rawKey, raw)).abs); });
// 지난 Claude 대화의 문서 첨부 → { bytes, mime }(없으면 null)
async function claudeDocument(rawKey, ref) {
  const messageId = uuid(ref?.messageId, 'messageNo');
  if (!Number.isSafeInteger(ref.blockIndex) || ref.blockIndex < 0) throw localError(t('main.app.attachmentLocationIsntValid'));
  const context = await orchestrator.solo.context(soloNo(rawKey));
  if (context.ai !== 'claude' || !context.sessionId) throw localError(t('main.app.onlyClaudeTaskAttachments'));
  const messages = await soloApi.claudeMessages(context.sessionId, context.cwd);
  const message = messages.find(m => m.type === 'user' && m.session_id === context.sessionId && m.uuid === messageId && !m.parent_tool_use_id && !m.parent_agent_id);
  const block = Array.isArray(message?.message?.content) ? message.message.content[ref.blockIndex] : null;
  return claudeDocumentBytes(block);
}
handle('solo:claudeDocumentPreview', async (rawKey, ref) => {
  needUser();
  const epoch = orchestrator.epoch;
  const data = await claudeDocument(rawKey, ref);
  if (!data) throw localError(t('main.app.attachmentCantPreviewed'));
  const view = await buildPreview({ name: '', mime: data.mime, bytes: data.bytes }, previewTmp);
  if (orchestrator.epoch !== epoch) throw localError(t('main.app.accountChangedSoPreview'));
  return view;
});

// 지난 대화의 말을 고쳐 보내거나 다시 보낼 때: 그 말에 붙어 있던 문서·프로젝트 파일을 새로 붙여요(그림은 화면이 들고 있어 soloFile:add 로 옴)
handle('soloFile:history', async (rawKey, file) => {
  needUser();
  const key = soloNo(rawKey);
  const bytes = file?.documentRef ? (await claudeDocument(rawKey, file.documentRef))?.bytes : readFileSync((await soloFolderFile(rawKey, file?.projectPath)).abs);
  if (!bytes) throw localError(t('main.app.fileNotFound'));
  return stageAsked(soloFiles, soloSlot(key), key, { name: fileLabel(file.name), bytes });
});

// 글을 클립보드에 복사합니다(창이 앞에 있지 않아도 되게 메인 프로세스에서 씁니다). 읽는 기능은 열어 두지 않습니다.
handle('clipboard:write', (text) => {
  clipboard.writeText(cleanText(text, 2_000_000, 'copyBody'));
  return true;
});
// 글(결정 내보내기의 Markdown 등)을 사용자가 고른 곳에 파일로 저장합니다.
handle('text:save', async (name, text) => saveMarkdown(name, cleanText(text, 5_000_000, 'saveBody')));
// 내보내는 글은 Markdown 파일로만 저장합니다(이름에 다른 확장자를 넣어 실행 파일을 만들 수 없게).
const markdownBase = (name) => fileLabel(name || t('main.app.exportMd')).replace(/[\\/:*?"<>|]/g, '_').slice(0, 120).replace(/\.[^.]*$/, '') || t('main.app.export');
async function saveMarkdown(name, body, { parent, check } = {}) {
  const base = markdownBase(name);
  let path = await askSavePath(`${base}.md`, [{ name: 'Markdown', extensions: ['md'] }], parent);
  if (!path) return null;
  check?.();
  if (!/\.md$/i.test(path)) path += '.md';
  await writePicked(() => writeFileSync(path, body, 'utf8'));
  shell.showItemInFolder(path);
  return path;
}
// 저장 대화상자가 떠 있는 동안 계정이 바뀌어도 이전 계정의 기록을 디스크에 쓰지 않습니다.
function exportOwner() {
  needUser();
  const epoch = orchestrator.epoch, userId = orchestrator.me.id;
  return () => {
    if (orchestrator.epoch !== epoch || orchestrator.me?.id !== userId) throw localError(t('main.app.accountChangedSoTask'));
  };
}

// save: 만든 글을 어디에 둘지(기본은 이 Mac 의 저장 창, 폰의 [작업 내보내기]는 글을 돌려받아 폰에서 공유·저장)
async function exportTranscript({ ai, sessionId, cwd, title, readLocal, channel = false, roomId = null, parent, check, acpRead = null, cuts = null, stops = null, save = saveMarkdown }) {
  check();
  let platform = [], unavailable = false;
  if (sessionId) {
    try {
      platform = acpRead ? acpRead() : ai === 'codex' ? codexHistory(await soloApi.codexAllTurns(sessionId), { cwd }) : claudeHistory(await orchestrator.solo.source.api.claudeMessages(sessionId, cwd || ''));
    } catch (e) {
      unavailable = true;
      appLog.warn('ai', '내보낼 세션의 공식 기록을 읽지 못했어요', e); // hangul-ok: log
    }
  }
  check();
  const local = await readLocal();
  check();
  const saved = localTranscript(local, { ai, sessionId, channel });
  const ignored = channel ? workTurnRefs(local, { ai, sessionId }) : new Set();
  platform = withStops(withCuts(platform.filter(row => !ignored.has(row.turnRef)), cuts, { ai }), stops);
  const entries = exportEntries(platform, saved, { channel });
  if (!entries.some(e => e.type === 'me' || e.type === 'ai' || e.type === 'error')) {
    throw new Error(unavailable ? t('main.app.couldntReadTaskHistory') : t('main.app.theresNothingExportTask'));
  }
  const localOnly = !!sessionId && !platform.some(e => e.type === 'me' || e.type === 'ai');
  const at = new Date();
  const people = roomId ? await quotePeople(entries, roomId, botAliases) : null;
  return save(exportFileName(title, at), chatMarkdown(entries, { title, ai, cwd, exportedAt: at.toISOString(), localOnly, people }), { parent, check });
}
// sid: 에이전트 목록에서 내보내면 그 줄의 세션. 작업 공간이 지금 다른 플랫폼을 써도 내보내요
async function exportRoomTask(event, roomId, ai, sid = '', save = saveMarkdown) {
  const owner = exportOwner();
  const slot = sessionSlot(ai), local = orchestrator.chatLocal(roomId), sessionId = local[slot] || '';
  const check = () => {
    owner();
    const now = orchestrator.chatLocal(roomId);
    const selected = orchestrator.workspaceAi(roomId); // 작업 공간 플랫폼(4단계)
    if (orchestrator.gone.has(roomId) || (!sid && selected && selected !== ai) || (now[slot] || '') !== sessionId || now.folder !== local.folder) throw localError(t('main.app.exportTaskChanged', { where: roomWord(roomStates.get(roomId), '의', t), kind: roomKind(roomStates.get(roomId)) })); // hangul-ok: Korean-only josa argument of a dictionary sentence
  };
  const session = await orchestrator.sessionInfo(roomId, ai).catch(() => ({}));
  return exportTranscript({ ai, sessionId, cwd: local.folder || '', title: session.name || orchestrator.titles.get(roomId) || '',
    readLocal: () => readLog(roomId), channel: true, roomId, stops: sessionId ? channelTraces(readLog(roomId), ai, normSessionId(sessionId)).stops : null, parent: event ? BrowserWindow.fromWebContents(event.sender) : null, check, save });
}
handle('ai:export', (event, rawRoom, rawAi) => { needUser(); return exportRoomTask(event, roomNo(rawRoom), aiName(rawAi)); }, { sender: true });

handle('solo:export', async (event, rawKey, id) => {
  const owner = exportOwner(), key = soloNo(rawKey);
  orchestrator.solo.sure(key, shownId(id));
  const c = await orchestrator.solo.context(key);
  // 채널 작업 공간의 작업: 작업 공간의 내보내기와 같은 파일
  const ch = c.sessionId ? orchestrator.solo.channels().get(`${c.ai}:${c.sessionId}`) : null;
  if (ch && normSessionId(orchestrator.chatLocal(ch.roomId)[sessionSlot(c.ai)] || '') === c.sessionId) return exportRoomTask(event, ch.roomId, c.ai, c.sessionId);
  const check = () => {
    owner();
    const meta = orchestrator.solo.store.get(key);
    if ((c.meta || meta) && (!meta || normSessionId(meta.sessionId || '') !== c.sessionId)) throw localError(t('main.app.taskChangedSelectAgain'));
  };
  // ACP 대화: 원본은 ohabout 기록(agentChats)이라, 이번 실행에서 주고받은 줄(readLocal)과 겹치지 않게 처음 돌린 때 앞의 것만 씁니다.
  const cut = orchestrator.solo.cuts.get(key) || 0;
  const acpRead = isAcpPlatform(c.ai) ? () => agentChats.read(chatKey(c.ai, c.sessionId)).filter((e) => !cut || !(Date.parse(e.at) >= cut)) : null;
  return exportTranscript({ ai: c.ai, sessionId: c.sessionId, cwd: c.cwd, title: c.name, readLocal: () => orchestrator.solo.exportLog(key),
    parent: BrowserWindow.fromWebContents(event.sender), check, acpRead, cuts: orchestrator.solo.store.get(key)?.cuts, stops: orchestrator.solo.store.get(key)?.stops?.filter((x) => !cut || x.at < cut) });
}, { sender: true });

const prefsNow = () => {
  const saved = withoutRetiredPrefs(store.get('prefs') || {}); // 없앤 키(옛 "남의 글 다루기" 스위치)는 읽고 버려요(3a-2)
  const personal = store.scopedPrefs();
  const preferredAi = defaultAiOf(personal);
  // defaultAi: 기본 AI(대화용 에이전트 id·'none'). 아직 고르지 않았으면 빈 글자(처음 연결할 때 ai:connectLocal 이 정함), 고른 것의 연결이 없으면 'none'으로 보여요.
  // 예전 실험실 키(labBookmarks·labPopout·labRewrite)는 정식 기능이 되어 더 읽지 않습니다(저장소에 남아 있어도 무시).
  // 대화 간격 줄이기는 취향 설정(compactChat)으로 남기고, 따로 정하지 않았으면 옛 값(labCompact)을 이어받습니다.
  const { labBookmarks, labCompact, labPopout, labRewrite, ...kept } = saved;
  // aiAutoResume: 한도가 풀리면 자동으로 이어서 하기(소유자 결정 2: 기본 켬) · aiTaskSummaries: 보조 에이전트 진행 요약(소유자 결정 1: 기본 켬)
  return { reviewBeforeShare: false, notifications: true, dnd: false, dockBadge: true, dockBounce: true, linkPreview: true, aiAutoResume: true, aiTaskSummaries: true, investigateWithMySettings: false, remoteAi: true, remoteApprovals: true, askAi: true, aiAutoAnswer: false, flowAutoJoin: true, ...kept, askAiNoticed: personal.askAiNoticed || '', compactChat: compactChatOf(saved), appIcon: cleanAppIcon(saved.appIcon), notifyHours: notifyHoursOf(saved.notifyHours), notifyKeywords: keywordList(saved.notifyKeywords), defaultAi: !preferredAi || localAgentAllowed(preferredAi) ? preferredAi : 'none', defaultFolder: typeof personal.defaultFolder === 'string' ? personal.defaultFolder : '', favoritePeople: favoritePeopleOf(personal.favoritePeople), chatGroups: cleanChatGroups(personal.chatGroups), theme: cleanTheme(personal.theme), language: cleanLanguage(personal.language), gameReferee: cleanSetting('gameReferee', personal.gameReferee && typeof personal.gameReferee === 'object' ? personal.gameReferee : {}).value, bot: personal.bot && typeof personal.bot === 'object' ? cleanSetting('bot', personal.bot).value : null, onboarding: personal.onboarding && typeof personal.onboarding === 'object' ? cleanSetting('onboarding', personal.onboarding).value : null, chatGroupSel: typeof personal.chatGroupSel === 'string' ? personal.chatGroupSel : '전체', dmGroupSel: typeof personal.dmGroupSel === 'string' ? personal.dmGroupSel : '전체', limits: normalizeLimits(saved.limits), limitDefaults: DEFAULT_LIMITS, usageWarnAt: usageWarnAt(saved.usageWarnAt), ...vibrancyState() }; // hangul-ok: stable ids of the personal chat groups
};
handle('prefs:get', () => prefsNow());
// 메인이 정한 실제 언어(auto 는 여기서 풀어 줌). 화면은 첫 그리기 전에 이걸 받고, 바뀌면 locale:changed 로 받아요.
handle('locale:get', () => getLocale());
// 설정 › 알림 › 시험 알림: 알림이 이 Mac 에서 어떻게 보이는지 바로 띄워 봅니다. 받는 시간·방해 금지와 상관없이 띄우고, 알림 읽기 권한은 macOS 가 정해요(앱이 읽을 수 없음).
// 설정 › 알림의 폰 알림 칸(내 에이전트 세션의 끝남·나를 기다림, 내 서비스 봇): 서버의 폰 알림 설정(사람마다 하나, 폰 설정 › 폰 알림과 같은 값)을 읽고 써요.
// 서비스 봇 칸은 그 기능을 켠 계정에만, 옛 서버(svcBots 를 모름)에서는 없어요.
const phonePushOf = (prefs) => ({ agentDone: prefs?.agentDone !== false, agentNeedsYou: prefs?.agentNeedsYou !== false, enabled: prefs?.enabled !== false,
  ...(orchestrator.me?.features?.serviceBots === true && typeof prefs?.svcBots === 'boolean' ? { svcBots: prefs.svcBots } : {}) });
handle('push:agentPrefs', async () => {
  needUser();
  const { prefs } = await conn.api('GET', '/api/me/push-prefs');
  return phonePushOf(prefs);
});
handle('push:setAgentPrefs', async (raw) => {
  needUser();
  const patch = {};
  for (const k of ['agentDone', 'agentNeedsYou', 'svcBots']) if (typeof raw?.[k] === 'boolean') patch[k] = raw[k];
  if (!Object.keys(patch).length) throw localError(t('main.app.couldntProcessRequestPlease'));
  const { prefs } = await conn.api('PATCH', '/api/me/push-prefs', patch);
  return phonePushOf(prefs);
});
let notifyTestAt = 0; // 시험 알림은 2초에 한 번만(연타해도 알림이 쌓이지 않게)
handle('notify:test', () => {
  if (!notifySupported()) return { shown: false };
  if (Date.now() - notifyTestAt < 2000) return { shown: false, throttled: true };
  notifyTestAt = Date.now();
  new Notification({ title: t('desktop.notify.testTitle'), body: t('desktop.notify.testBody') }).show();
  return { shown: true };
});
// 설정 › 화면 › 글자 크기: 메뉴의 보기·⌘− ⌘+ ⌘0 과 같은 값(chatFontSize)을 읽고 바꿔요. 바꾸면 모든 창에 알려요(ui:chatFontSize).
handle('chatFont:get', () => chatFontSize(store.get('chatFontSize')));
handle('chatFont:step', (command) => {
  if (!['chatFontUp', 'chatFontDown', 'chatFontReset'].includes(command)) throw localError(t('main.app.unknownTextSizeAction'));
  changeChatFont(command, null);
  return chatFontSize(store.get('chatFontSize'));
});
// 처음 설정(docs/features.md "처음 설정"): 이 Mac 에서 할 것(에이전트·알림)의 진행은 계정별로 이 Mac 에만 적어요(서버 설정 onboarding 은 계정 단위, 둘의 판단은 core/onboarding.mjs).
// setup:read → 이 Mac 기록 또는 null(이 Mac 에서 아직 시작하지 않음), setup:write 는 받은 값을 정리해 합쳐 저장합니다.
handle('setup:read', () => {
  needUser();
  const saved = store.scopedPrefs().setupMac;
  return saved && typeof saved === 'object' ? cleanSetupMac(saved) : null;
});
handle('setup:write', (patch) => {
  needUser();
  const merged = cleanSetupMac({ ...(store.scopedPrefs().setupMac || {}), ...(patch && typeof patch === 'object' && !Array.isArray(patch) ? patch : {}) });
  store.setScopedPrefs({ setupMac: merged });
  return merged;
});
// 시험 알림: 이 Mac 에 알림을 띄워 macOS 가 허용을 묻게 합니다(처음이면 시스템 창). 허용 여부를 읽을 수 있는 방법이 없어, 띄우지 못했는지만 알려 줘요.
handle('setup:testNotify', () => new Promise((resolve) => {
  needUser();
  if (!notifySupported()) return resolve({ shown: false, reason: 'unsupported' });
  const n = new Notification({ title: BRAND_NAME, body: t('desktop.notify.setupBody') });
  const finish = (value) => { clearTimeout(timer); resolve(value); };
  const timer = setTimeout(() => finish({ shown: true, reason: '' }), 1500);
  n.once('show', () => finish({ shown: true, reason: '' }));
  n.once('failed', () => finish({ shown: false, reason: 'failed' }));
  n.show();
}));
handle('setup:openNotifySettings', async () => {
  await shell.openExternal('x-apple.systempreferences:com.apple.Notifications-Settings.extension');
  return true;
});
handle('prefs:defaultWorkFolder', () => { needUser(); return defaultWorkFolderNow(); });
// 링크 미리보기: 설정에서 꺼 두었으면 가져오지 않습니다. 실패하면 null(카드 없이 둠).
handle('link:preview', (url) => ((store.get('prefs') || {}).linkPreview === false ? null : cachedPreview(cleanText(url, 2000, 'address'))));
// 설정 바꾸기: 아는 키만, 정해진 종류의 값만 저장합니다.
// 지키는 힘을 낮추는 변경("내 설정도 쓰기" 켜기, "먼저 확인" 끄기, 한도 올리기)은 메인 프로세스의 확인 창을 거칩니다. 높이는 쪽은 바로 적용합니다.
async function setPrefsNow(patch) {
  const prefsEpoch = orchestrator.epoch;
  const prefsUserId = orchestrator.me?.id;
  const clean = cleanPrefs(patch);
  const lowered = loweredSecurity(prefsNow(), clean);
  if (lowered.length) {
    const answer = await confirmBox(loweredAsk(clean, lowered));
    if (!answer.ok) return prefsNow(); // 바꾸지 않고 지금 설정을 돌려줍니다(화면의 스위치가 원래대로 돌아갑니다).
  }
  if (orchestrator.epoch !== prefsEpoch || orchestrator.me?.id !== prefsUserId) throw localError(t('main.app.accountChangedSoSaving'));
  const autoBefore = prefsNow().aiAutoAnswer === true;
  const wsDefaultBefore = prefsNow().defaultAi;
  const personal = {};
  for (const key of ['defaultAi', 'defaultFolder', 'favoritePeople', 'chatGroups', 'chatGroupSel', 'dmGroupSel', 'theme', 'gameReferee', 'bot', 'onboarding', 'language', 'askAiNoticed']) if (key in clean) personal[key] = clean[key];
  const common = Object.fromEntries(Object.entries(clean).filter(([key]) => !(key in personal)));
  let folderDeclined = false; // 폴더 확인을 거절함: 폴더만 빼고 나머지(기본 AI 등)는 저장한 뒤 알립니다
  if (Object.keys(personal).length) {
    if (!orchestrator.me) throw localError(t('main.app.signSavePersonalDefaults'));
    if ('defaultFolder' in personal && personal.defaultFolder) {
      const previous = store.scopedPrefs().defaultFolder;
      if (personal.defaultFolder !== previous && !pickedFolders().has(personal.defaultFolder)) throw localError(t('main.app.onlyFoldersChoseSelect2'));
      const details = defaultFolderDetails(personal.defaultFolder);
      if (!details) throw localError(t('main.app.onlyUsableFoldersSaved'));
      const savedApproval = store.scopedPrefs().defaultFolderApproval;
      if (details.risk.level === 'warn' && savedApproval?.real !== details.real) {
        const has = folderMcpServers(details.real), servers = Object.keys(has); // 창에 보인 때의 내용으로 승인을 적어요
        const message = [t('desktop.dialog.confirm.defaultFolder', { path: details.real, reason: folderWarnText(details.risk) }), folderServersText(servers)].filter(Boolean).join(' ');
        const answer = await confirmBox({ message });
        if (orchestrator.epoch !== prefsEpoch || orchestrator.me?.id !== prefsUserId) throw localError(t('main.app.accountChangedSoSaving'));
        if (answer.ok) { personal.defaultFolderApproval = { real: details.real }; orchestrator.solo.markServers(details.real, servers, true, has); }
        else folderDeclined = true;
      }
      if (folderDeclined) delete personal.defaultFolder;
      else personal.defaultFolder = details.real;
    } else if ('defaultFolder' in personal) {
      personal.defaultFolderApproval = null;
    }
    if (orchestrator.epoch !== prefsEpoch || orchestrator.me?.id !== prefsUserId) throw localError(t('main.app.accountChangedSoSaving'));
    store.setScopedPrefs(personal);
    if ('theme' in personal) { applyThemeMode(); repaintWindows(); }
    if ('language' in personal) applyLocaleNow();
    if ('defaultFolder' in personal) orchestrator.emit('soloList', { cached: true });
  }
  if (orchestrator.epoch !== prefsEpoch || orchestrator.me?.id !== prefsUserId) throw localError(t('main.app.accountChangedSoSaving'));
  if (Object.keys(common).length) store.set('prefs', { ...(store.get('prefs') || {}), ...common });
  const next = prefsNow();
  if ('dockBadge' in clean) showBadge();
  if ('windowVibrancy' in clean) applyVibrancy();
  if ('appIcon' in clean) updateDockIcon();
  // 남의 질문에 내 AI 바로 쓰기의 기본값이 바뀌면: 상대에게 보이는 상태를 다시 알립니다. 꺼짐에서 켜짐으로 바뀌었으면 기본값을 따르는 모든 방의
  // 기준을 다시 잡아(다시 훑을 때 방마다 마지막 글 번호를 적음), 켠 뒤에 온 질문만 스스로 맡습니다.
  if ('aiAutoAnswer' in clean) {
    if (switchedOn(autoBefore, clean.aiAutoAnswer)) store.set('autoAnswerPending', true);
    orchestrator.refreshStatus();
    if (clean.aiAutoAnswer) orchestrator.sync().catch(() => {});
  }
  // 기본 플랫폼이 바뀌면: 작업 공간 플랫폼을 따로 정하지 않은 방의 에이전트가 바뀌어요(R2). 화면의 방 상태·흐름 준비 상태를 다시 알리고 서버의 agent 칸을 맞춰요.
  if ('defaultAi' in personal && next.defaultAi !== wsDefaultBefore) void orchestrator.defaultAgentChanged().catch(() => {});
  send('prefs:changed', next);
  if ('aiAutoResume' in clean) orchestrator.limitWait?.settingsChanged();
  if ('aiTaskSummaries' in clean) setLiveSummaries(next.aiTaskSummaries !== false);
  if ('remoteAi' in clean || 'remoteApprovals' in clean) remoteAi.settingsChanged();
  else if ('aiAutoResume' in clean) remoteAi.settingsChanged(); // 폰의 규칙 보기(읽기 전용)에도 알림
  if (['remoteAi', 'usageWarnAt', 'defaultAi'].some((key) => key in clean)) usageUpload.settingsChanged();
  if (clean.askAi === false) abortAsks(); // AI에게 묻기를 끄면 돌고 있던 묻기(화면·폰)를 멈춰요
  // 거절은 실패와 다르게 알립니다(code: folder_declined). 나머지는 이미 저장했고, 화면은 prefs:changed 로 새 설정을 받습니다.
  if (folderDeclined) throw Object.assign(localError(t('main.app.folderCheckDeclinedSo')), { code: 'folder_declined' });
  return next;
}
handle('prefs:set', setPrefsNow);
// 홈/채널에서 명시적으로 요청한 경우에만, 참여 중인 Claude·Codex 방의 빈 폴더를
// 현재 계정 기본 폴더에 한 번 연결합니다. 서버 최신 상태를 읽는 동안 계정·참여·로컬 폴더가
// 바뀌면 저장하지 않아 로그아웃/초대 변경 레이스가 다른 계정에 쓰이지 않게 합니다.
handle('room:applyDefaultFolder', async (rawRoom) => {
  needUser();
  const roomId = roomNo(rawRoom);
  const epoch = orchestrator.epoch;
  const userId = orchestrator.me.id;
  const folder = defaultWorkFolderNow();
  if (!folder) return roomLocal(roomId);
  const before = store.room(roomId);
  if (before.folder || before.claudeSessionId || before.codexThreadId || orchestrator.workRoomIds().has(roomId) || orchestrator.roomUnavailable(roomId)) return roomLocal(roomId);
  const snap = await conn.api('GET', `/api/rooms/${roomId}?limit=1`);
  if (!snap?.me || snap.room?.archived || !isChatPlatform(snap.me.ai)) return roomLocal(roomId);
  if (orchestrator.epoch !== epoch || orchestrator.me?.id !== userId || orchestrator.roomUnavailable(roomId)) return roomLocal(roomId);
  const current = store.room(roomId);
  if (current.folder || current.claudeSessionId || current.codexThreadId || orchestrator.workRoomIds().has(roomId)) return roomLocal(roomId);
  if (defaultWorkFolderNow() !== folder) return roomLocal(roomId);
  store.setRoom(roomId, { folder });
  orchestrator.reportStatus(roomId);
  return roomLocal(roomId);
});
handle('room:typing', (roomId, stop) => {
  conn.send({ type: 'typing', roomId: roomNo(roomId), stop: !!stop });
  return true;
});
handle('ui:currentRoom', (e, roomId) => {
  const id = roomId ? roomNo(roomId) : null;
  viewedRooms.set(e.sender.id, id);
  // 앞에 있는 창이 보는 방을 서버에 알립니다. 앞에 있는 창이 하나도 없으면(다른 앱을 쓰는 중) 이 창이 보는 방을 알려,
  // 옆에 띄워만 둔 창에도 입력 중·AI 진행 표시가 계속 오게 합니다.
  // 뒤에 있는 창이 방을 바꿔도 열린 창들의 방 목록(roomIds)은 다시 알립니다.
  if (e.sender.isFocused() || !BrowserWindow.getFocusedWindow()) currentRoom = id;
  sendView();
  return true;
}, { sender: true });
handle('ui:badge', (count) => {
  badgeBase = Math.min(99999, countNo(Number(count) || 0)); // 화면이 다시 세어 알려 주면 그 값이 기준입니다.
  badgeExtra = 0;
  showBadge();
  return true;
});
// 화면이 알려 주는 일반 새 글(멘션·질문·스레드는 서버 알림이 따로 옴). 배너와 Dock 튀기기는 notify 가 규칙대로 정합니다.
handle('ui:newMessage', (e, info) => {
  // 주 창의 화면만 알립니다(별도 창도 같은 글을 받으므로). 주 창이 없을 때는 메인이 직접 판단합니다(watchRoomEvent).
  if (e.sender !== win?.webContents) return true;
  const i = info && typeof info === 'object' ? info : {};
  // 이름·방 이름·글은 비어 있어도 됩니다(첨부만 있는 글, 못 푼 글, 1:1 대화). 길면 오류로 거절하지 않고 잘라 알립니다.
  const clip = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
  // 키워드는 지금 설정의 키워드 목록에 있는 것만 받습니다(알림을 끈 방도 알리게 하는 값이라, 화면이 아무 값이나 붙여 보내지 못하게).
  const keyword = keywordList((store.get('prefs') || {}).notifyKeywords).find((k) => k === i.keyword) || '';
  notify({ kind: 'chat', roomId: roomNo(i.roomId), from: clip(i.from, 100), roomTitle: clip(i.roomTitle, 200), body: clip(i.body, 400), muted: !!i.muted, ...(i.muteOff === true ? { muteOff: true } : {}), mine: !!i.mine, ...(keyword ? { keyword } : {}) });
  return true;
}, { sender: true });
// 승인 창의 답. "허용"은 사람이 방금 마우스나 키보드를 실제로 눌렀을 때만 받습니다.
// 화면 안의 스크립트가 만든 가짜 누르기는 메인 프로세스의 입력 기록에 남지 않으므로, 스크립트가 스스로 허용할 수 없습니다.
const INPUT_WINDOW_MS = 4000;
const windowInput = new WeakMap();
const devicePress = new WeakMap(); // 새 기기 로그인의 승인으로 셀 누름만(devicePress.mjs)
let lastRealInput = 0;
/** 입력 요청이 열어 달라고 한 주소(ai/elicit.mjs 가 http/https 만 남긴 것): 사람이 [열기]를 누른 뒤 브라우저가 열려야 열었다고 답해요. */
async function openAskedUrl(pending) {
  await shell.openExternal(pending.item.url).catch((err) => { throw localError(t('main.oauth.couldntOpenBrowser', { e: err.message })); });
  pending.finish({ action: 'accept', content: {} });
  return true;
}
handle('approval:respond', (e, rawId, answer) => {
  const id = idNo(rawId, 'requestNo');
  const pending = pendingApprovals.get(id);
  if (!pending) return false; // 폰이나 다른 창에서 먼저 답했거나 끝난 요청: 화면이 "이미 답한 요청이에요"로 알려요
  // 따로 뗀 창은 그 창에 내용 전체를 보낸 요청에만 답할 수 있어요(windowApproval)
  if (!windowMayAnswer(pending.item, { main: e.sender === win?.webContents, roomId: windowRoom(e.sender) })) throw localError(t('main.app.chooseWhetherApproveMain'));
  const pressed = Date.now() - (windowInput.get(e.sender) || 0) <= INPUT_WINDOW_MS; // 답을 보낸 바로 그 창에서 사람이 방금 눌렀는지(다른 창의 입력은 세지 않음)
  if (pending.item.form) {
    // 입력 폼의 답: 보내기는 사람이 방금 실제로 눌렀을 때만(스크립트가 몰래 값을 채워 보내지 못하게), 값은 스키마로 다시 확인합니다.
    if (!answer || typeof answer !== 'object' || answer.action !== 'accept') { pending.finish(null); return true; }
    if (!pressed) throw localError(t('main.app.sendingNeedsDirectButton'));
    if (pending.item.url) return openAskedUrl(pending);
    const checked = elicitContent(pending.item.fields, answer.content);
    if (checked.error) throw new Error(checked.error);
    pending.finish({ action: 'accept', content: checked.content });
    return true;
  }
  if (pending.item.choice) {
    // 되묻는 선택지의 답: 물어본 질문의 id 에 대한 글자만 받습니다.
    const asked = new Map(pending.item.questions.map((q) => [q.id, q]));
    const picked = answer && typeof answer === 'object' ? Object.entries(answer).filter(([k, v]) => asked.has(k) && typeof v === 'string' && v.trim()).map(([k, v]) => [k, answerText(asked.get(k), stripBidi(v))]) : [];
    pending.here = true; // 이 Mac 에서 답함: 다른 창이 앞에 쓰던 글을 입력칸에 되돌리지 않게
    pending.finish(picked.length ? Object.fromEntries(picked) : null);
    return true;
  }
  // 계획 승인 카드: 카드에 보인 승인 방식만 받아요(planAnswer).
  // "다시 묻지 않기": 'rule:<저장 위치>' 는 그 요청에 규칙 제안이 있고 위치가 고를 수 있는 것일 때만 받습니다.
  const dest = pending.item.kind === 'plan' || pending.item.kind === 'flowForeign' ? null : parseRuleAnswer(answer, pending.item.rule);
  const want = pending.item.kind === 'flowForeign' ? (['once', 'ask', 'deny'].includes(answer) ? answer : 'deny') // 남의 글 확인 카드: [묻지 않고 실행]·[묻고 실행]·[취소]
    : pending.item.kind === 'plan'
    ? planAnswer(pending.item, answer)
    : dest !== null ? 'rule' : ['once', 'room', 'deny'].includes(answer) ? answer : 'deny';
  if (!want) { sendApproval(pending.item, true); throw localError(t('main.app.planChanged')); } // 카드가 바뀌는 순간 누름: 카드는 그대로 두고 새 카드를 보여요
  if (want !== 'deny' && !pressed) throw localError(t('main.app.approvingNeedsDirectButton'));
  pending.finish(want, 'user', dest || '');
  return true;
}, { sender: true });
// 확인 모달의 준비·답. 주 창의 우리 화면이 보낸 것만 받습니다(trustedSender 가 보낸 곳과 주소를 확인하고, confirmGate 가 주 창인지·번호가 맞는지 확인).
// "승인"은 승인 창과 같이 사람이 방금 실제로 눌렀을 때만 받습니다(스크립트가 만든 가짜 누르기로는 승인할 수 없음).
handle('ui:confirmReady', (e) => {
  const ready = confirmGate.markReady(e.sender);
  // 앱을 켠 직후에는 확인 모달보다 방 훑기가 먼저 끝나, 넘기기·참여 물음을 띄우지 못했을 수 있습니다. 모달이 준비되면 그 방들을 다시 봅니다.
  if (ready) orchestrator.flowConfirmReady();
  return ready;
}, { sender: true });
handle('ui:confirmAnswer', (e, payload) => {
  if (payload?.ok === true && Date.now() - lastRealInput > INPUT_WINDOW_MS) throw localError(t('main.app.confirmingNeedsDirectButton'));
  return confirmGate.answer(e.sender, payload);
}, { sender: true });
handle('approval:list', (e) => windowRequests(pendingApprovals.values(), { main: e.sender === win?.webContents, roomId: windowRoom(e.sender) }), { sender: true });
// 질문·입력 요청에 쓰던 답: 창을 닫았다 열거나 화면을 다시 읽어도 남게 요청 옆(메모리)에만 둬요. 비밀값일 수 있어 디스크에 쓰지 않고, 요청이 끝나면 함께 사라져요
handle('approval:draft', (e, rawId, draft) => {
  const pending = pendingApprovals.get(idNo(rawId, 'requestNo'));
  if (!pending || !windowMayAnswer(pending.item, { main: e.sender === win?.webContents, roomId: windowRoom(e.sender) })) return false;
  pending.draft = draft && typeof draft === 'object' ? draft : null;
  pending.writer = e.sender;
  // 같은 요청을 연 다른 창에도 같은 글이 보이게(마지막에 쓴 창의 글만 남으므로 따로 두면 하나를 잃어요)
  for (const { webContents: to } of appWindows()) if (to !== e.sender && windowMayAnswer(pending.item, { main: to === win?.webContents, roomId: windowRoom(to) })) to.send('approval:draft', { id: pending.item.id, draft: pending.draft });
  return true;
}, { sender: true });
// 너무 긴 요청의 내용 전체를 기본 앱으로(보기만): 그 요청의 내용을 받은 창에서만
handle('approval:openFile', async (e, rawId) => {
  const id = idNo(rawId, 'requestNo');
  const pending = pendingApprovals.get(id);
  if (!pending || !windowMayAnswer(pending.item, { main: e.sender === win?.webContents, roomId: windowRoom(e.sender) })) throw localError(t('main.app.requestAlreadyHandledCant'));
  try { return await approvalFiles.open(id); } catch (err) { appLog.warn('approval', '승인 내용을 파일로 열지 못했어요', err); throw localError(t('main.app.couldntOpenDefaultApp')); } // hangul-ok: log
}, { sender: true });
// [항상 승인]의 [되돌리기]: 허락을 좁히기만 해서 어느 창에서든 받아요. 지우지 못하면 까닭을 그대로 알려요.
handle('approval:undos', () => orchestrator.approvalUndo.view());
handle('approval:undo', (token) => orchestrator.approvalUndo.undo(String(token ?? '').slice(0, 64)));
handle('approval:open', (e, rawId) => {
  const pending = pendingApprovals.get(idNo(rawId, 'requestNo'));
  if (!pending || !windowApproval(pending.item, windowRoom(e.sender))) throw localError(t('main.app.requestAlreadyHandledCant'));
  if (Date.now() - (windowInput.get(e.sender) || 0) > INPUT_WINDOW_MS) throw localError(t('main.app.pressViewYourselfMain'));
  openApprovalRequest(pending.item);
  return true;
}, { sender: true });
// ---------- 업데이트: 방 서버에 올라온 버전이 더 새것이면 알려 주고, 앱 안에서 바로 바꿉니다.
// 바꾸기 전에 배포자 서명을 확인합니다(update.mjs). 방 서버나 통신 구간에서 파일을 바꿔도 서명이 맞지 않으면 받지 않습니다.
let updateVersion = null;
// 이 앱이 있는 자리에서 스스로 바꿔 넣을 수 있는지(appPlace.mjs): canInstall 이면 바로, moveNeeded 면 응용 프로그램 폴더로 옮긴 뒤,
// 둘 다 아니면 설치 명령 복사(개발 실행, 쓸 수 없는 응용 프로그램 폴더).
// Electron 이 이미 응용 프로그램 폴더라고 보면(이름이 Applications 인 폴더 어디든) 옮기기는 아무것도 하지 않으므로 묻지 않습니다.
const electronInApps = () => { try { return process.platform === 'darwin' && app.isInApplicationsFolder(); } catch { return false; } };
const ownPlace = (bundle) => appPlace(bundle, homedir(), { electronInApps: electronInApps() });
function installPlan() {
  const bundle = bundleOf(process.execPath);
  let parentWritable = false;
  try { accessSync(dirname(bundle), FS.W_OK); parentWritable = true; } catch {}
  return updatePlan({ packaged: app.isPackaged && process.platform === 'darwin', place: ownPlace(bundle), parentWritable });
}
// 서버가 이 판의 앱을 더 받지 않음(426 update_required): 로그인 화면·연결 화면 대신 업데이트 화면(UpdateNeed)을 보여요.
// 0 이면 받음, 아니면 거절당한 횟수: 그 화면에서 [계정 바꾸기]·[로그아웃]으로 나간 뒤 또 거절당하면 화면이 다시 보여 줘요. 로그인해 있는 동안은 처음 한 번만 알려요.
let outdated = 0;
const setOutdated = (on) => {
  if (on ? outdated && orchestrator.me : !outdated) return;
  const first = !outdated;
  outdated = on ? outdated + 1 : 0;
  send('update:available', updateInfo());
  if (on && first) void checkUpdate(); // 새 버전 번호를 바로 읽어 [업데이트]를 켜요(/api/health 는 옛 앱에도 답해요)
};
conn.on('outdated', () => setOutdated(true));
const updateInfo = () => ({ required: outdated, version: updateVersion, current: app.getVersion(), ...installPlan(), command: installCommand(store.get('serverUrl'), getLocale()), insecure: plainHttp(store.get('serverUrl')) });
// ---------- 응용 프로그램 폴더로 옮기기: 다운로드 폴더나 macOS 임시 위치(App Translocation)에서 열린 앱은 스스로 업데이트할 수 없습니다.
// 켤 때 한 번 묻고([나중에]는 기억), 업데이트 단추를 누르면 다시 묻습니다. 응용 프로그램 폴더에 이미 같거나 더 새 사본이 있으면
// 옮기지 않고 그 사본을 열지 묻습니다(다운로드에 남은 옛 사본이 계속 업데이트를 권하지 않게).
const appCopy = (path) => {
  const read = (key) => {
    try { return String(execFileSync('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', join(path, 'Contents', 'Info.plist')], { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] })).trim(); } catch { return ''; }
  };
  return existsSync(path) ? { path, id: read('CFBundleIdentifier'), version: read('CFBundleShortVersionString') } : null;
};
// 이 앱 자신은 읽지 않습니다(평소처럼 응용 프로그램 폴더에서 열었으면 plutil 을 부르지 않음).
const installedCopy = (bundle) => pickInstalled(['/Applications', join(homedir(), 'Applications')].map((dir) => join(dir, basename(bundle))).filter((path) => path !== bundle).map(appCopy).filter(Boolean), bundle);
const placeDialog = (opts) => (win && !win.isDestroyed() && win.isVisible() ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts));
let placeAsking = false;
/** why: 'launch'(켤 때, 첫 창 전) | 'update'(업데이트 단추). → 'moving' | 'opening' (앱이 곧 꺼짐) | 'stay' */
async function placeAsk(why) {
  if (placeAsking || !app.isPackaged || process.platform !== 'darwin') return 'stay';
  placeAsking = true;
  try {
    const bundle = bundleOf(process.execPath);
    const place = ownPlace(bundle);
    const installed = installedCopy(bundle);
    const declined = why === 'launch' ? (store.get('placeDeclined') || {}) : {};
    const plan = placePlan({ packaged: true, place, current: app.getVersion(), installed, declined });
    const remember = (patch) => { if (why === 'launch') store.set('placeDeclined', { ...declined, ...patch }); };
    if (plan.ask === 'openInstalled') {
      const r = await placeDialog({ type: 'question', message: t('main.move.openTitle'), detail: t('main.move.openBody', { version: plan.installed.version }), buttons: [t('main.move.open'), t('main.move.notNow')], defaultId: 0, cancelId: 1, noLink: true });
      if (r.response !== 0) { remember({ open: openKey(plan.installed) }); return 'stay'; }
      appLog.info('app', `응용 프로그램 폴더의 ${plan.installed.version} 을 열고 이 사본(${app.getVersion()})은 꺼요`); // hangul-ok: log
      spawn('/bin/sh', openInstalledArgs({ pid: process.pid, path: plan.installed.path }), { detached: true, stdio: 'ignore' }).unref();
      setTimeout(() => app.quit(), 100);
      return 'opening';
    }
    if (plan.ask !== 'askMove') return 'stay';
    const r = await placeDialog({ type: 'question', message: t('main.move.title'), detail: t(moveBodyKey(place, why)), buttons: [t('main.move.move'), t('main.move.notNow')], defaultId: 0, cancelId: 1, noLink: true });
    if (r.response !== 0) { remember({ move: true }); return 'stay'; }
    const failed = async () => {
      await placeDialog({ type: 'warning', message: t('main.move.failed'), buttons: [t('common.ok')], noLink: true });
      if (why === 'update') setUpdateState({ stage: 'failed', code: 'move_failed', reason: t('main.move.failed') });
      return 'stay';
    };
    // 옮길 자리에 다른 앱이나 읽지 못한 앱이 있으면 옮기지 않고 Finder 로 옮기도록 알립니다. 관리자 권한이 필요한 길에서는 Electron 이
    // conflictHandler 를 묻지 않고 그 자리를 지우고(rm -rf) 넣기 때문에, 미리 막습니다.
    const existing = appCopy(join('/Applications', basename(bundle)));
    if (existing && !moveConflict('exists', existing, app.getVersion())) return failed();
    // 업데이트 단추로 옮기면 앱이 꺼졌다 다시 열리므로, 평소 업데이트처럼 내 AI 가 일하는 중인지 먼저 묻습니다(옮긴 뒤 끄기에서 취소하는 일이 없게).
    if (why === 'update') {
      if ((await askBusy('update')) === 'cancel') return 'stay';
      quitDecided = true;
    }
    try {
      // 옮기고 나면 Electron 이 이 앱을 끄고 옮긴 자리에서 다시 엽니다. 관리자 권한이 필요하면 macOS 가 따로 묻습니다(취소하면 false).
      // Electron 이 이미 응용 프로그램 폴더라고 보면 옮기지 않고 true 를 돌려주니, 그때는 그대로 둡니다.
      if (!electronInApps() && app.moveToApplicationsFolder({ conflictHandler: (type) => moveConflict(type, existing, app.getVersion()) })) return 'moving';
      if (why === 'update') { quitDecided = false; orchestrator.resumeAfterQuit(); }
      return 'stay';
    } catch (e) {
      appLog.warn('app', '응용 프로그램 폴더로 옮기지 못했어요', e); // hangul-ok: log
      if (why === 'update') { quitDecided = false; orchestrator.resumeAfterQuit(); }
      return failed();
    }
  } catch (e) {
    appLog.warn('app', '앱 위치를 확인하지 못했어요', e); // hangul-ok: log
    return 'stay';
  } finally {
    placeAsking = false;
  }
}
handle('app:reopen', () => { reopen.want(); quitAgain(); }); // 키체인을 거절했을 때 다시 묻는 길
handle('app:moveToApplications', () => placeAsk('update'));
async function checkUpdate({ strict = false } = {}) {
  try {
    const h = await conn.api('GET', '/api/health', undefined, { timeout: 8000 });
    updateVersion = typeof h.appVersion === 'string' && /^\d+\.\d+\.\d+$/.test(h.appVersion) && newerVersion(h.appVersion, app.getVersion()) ? h.appVersion : null;
    send('update:available', updateInfo());
  } catch (e) {
    if (conn.connected) appLog.info('update', '새 버전을 확인하지 못했어요', e); // hangul-ok: log
    if (strict) throw localError(t('main.app.couldntReachServerCheck'));
  }
}
// 새 버전 확인: 앱을 켤 때·다시 연결될 때 말고도 5분마다, 그리고 창을 앞으로 가져올 때(1분에 한 번까지) 확인합니다.
// 방 서버에 새 앱 파일을 올리면 켜 둔 앱에도 몇 분 안에 업데이트 단추가 보입니다.
setInterval(checkUpdate, 5 * 60e3).unref?.();
setInterval(() => { if (conn.connected && orchestrator.roomAi.size) checkAi().catch(() => {}); }, 5 * 60e3).unref?.();
// 작업 흐름의 안전망: 이벤트를 놓쳤어도 멈춰 있지 않게, 1분마다 내 차례·넘길 차례인 방을 다시 확인합니다("내 차례" 요청 한 번).
setInterval(() => { if (vault.unlocked && conn.connected) orchestrator.flowSweep().catch(() => {}); }, 60e3).unref?.();
let updateFocusAt = 0;
app.on('browser-window-focus', () => {
  lookEnds();
  if (Date.now() - updateFocusAt < 60e3) return;
  updateFocusAt = Date.now();
  checkUpdate();
});
// 설정 › 앱 정보 › 오픈소스 고지: 빌드 때 만든 licenses/third-party.json(scripts/genLicenses.mjs)을 읽어 줍니다.
handle('licenses:list', () => {
  try { return JSON.parse(readFileSync(join(app.getAppPath(), 'licenses', 'third-party.json'), 'utf8')); } catch { throw localError(t('main.app.couldntReadOpenSource')); }
});
handle('update:info', () => updateInfo());
// 설정 › 앱 정보 › 업데이트 확인: 지금 한 번 서버에 새 버전이 있는지 물어요.
let updateCheckAt = 0; // 업데이트 확인 단추 연타는 5초에 한 번만 서버에 물어요
handle('update:check', async (look) => {
  if (Date.now() - updateCheckAt >= 5000) { updateCheckAt = Date.now(); try { await checkUpdate({ strict: true }); } catch (e) { updateCheckAt = 0; throw e; } }
  // 로그인 전 [다시 확인]: 새 버전이 없으면 로그인 화면으로 돌려보내 다시 해 보게(저장된 로그인이 있으면 auth:restore 가 다시 봐요)
  // 업데이트 화면이 1분마다 스스로 물을 때(look)는 버전만 읽어요: 누르지 않았는데 로그인 화면으로 바뀌면 안 돼요.
  if (!look && !store.get('token') && !updateVersion) setOutdated(false);
  return updateInfo();
});
// 설정 › 앱 정보 › 기록 폴더: 문제를 알릴 때 보낼 기록이 있는 폴더를 Finder 로 엽니다.
handle('logs:open', async () => {
  const f = appLog.logFile();
  if (!f) throw localError(t('main.app.couldntFindLogFolder'));
  if (existsSync(f)) shell.showItemInFolder(f); // 기록 파일이 아직 없으면 폴더를 엽니다
  else { const err = await shell.openPath(dirname(f)); if (err) throw localError(t('main.app.couldntOpenLogFolder')); }
  return true;
});

// 내려받기 폴더의 파일 하나를 받습니다. 없으면(404) null. 다른 주소로 넘기는 응답은 따르지 않습니다.
// idleMs: 데이터가 이만큼 오지 않으면 끊습니다(전체 시간은 묶지 않음, update.mjs fetchCapped). onChunk: 받은 양(누적)을 알려 받습니다(새 버전 파일의 진행 줄).
const fetchDownload = (name, maxBytes, idleMs, onChunk = null) =>
  fetchCapped(`${store.get('serverUrl')}/download/${encodeURIComponent(name)}`, { maxBytes, idleMs, onChunk, headers: { 'X-Ohabout-Update': '1' } }); // 서버가 새 설치(다운로드 수)로 세지 않게
const execFileAsync = (file, args, opts = {}) => new Promise((ok, fail) => execFile(file, args, opts, (e, out) => (e ? fail(e) : ok(out))));
// 업데이트 진행 상황: 단추를 누른 때부터 다시 시작하기 전까지를 사이드바의 진행 줄로 보입니다(update:progress).
//   stage: prepare(서버에 연결) → download(받는 중: received·total·bytesPerSec) → verify(서명·크기·sha256) → install(풀기·앱 확인)
//          → restart(seconds 뒤 다시 시작) / failed(reason). 같은 실행 동안은 기억해 창을 닫았다 열어도 그대로 보입니다.
let updateState = null;
function setUpdateState(p) {
  updateState = p;
  send('update:progress', p);
}
const updateRunning = () => !!updateState && !['failed'].includes(updateState.stage);
handle('update:progress', () => updateState);
// 화면의 남은 것(창마다 덮어씀). 창이 없어지면 잊습니다.
handle('ui:dirty', (e, raw) => {
  const contents = e.sender;
  if (!dirtyBy.has(contents)) contents.once('destroyed', () => dirtyBy.delete(contents));
  dirtyBy.set(contents, cleanLeftovers(raw));
  return true;
}, { sender: true });
handle('app:leftSaved', (e, turn, left) => leftSaves.answered(e.sender, turn, left), { sender: true });
// "끝나면 종료·업데이트" 기다림: 지금 상태와, 알림 줄의 [지금 …]('now')·[취소]('cancel').
handle('app:quitWait', () => (quitWait ? { action: quitWait.action, text: quitWait.text } : null));
handle('app:quitWaitAct', (act) => {
  if (!quitWait || !quitNow || !['now', 'cancel'].includes(act)) return false;
  quitNow(act);
  return true;
});
handle('update:install', async (confirmFirst) => {
  const info = updateInfo();
  if (!app.isPackaged) throw localError(t('main.app.appIsntReplacedDevelopment', { command: info.command }));
  if (updateRunning() || updateAsking) return updateState; // 받는 중에 다시 눌러도 두 번 시작하지 않습니다.
  // 다운로드 폴더·macOS 임시 위치에서 열린 앱: 권한 오류나 터미널 명령 대신 응용 프로그램 폴더로 옮길지 묻습니다.
  if (info.moveNeeded) {
    if (updateState?.stage === 'failed') setUpdateState(null); // 지난 실패 줄은 걷고 다시 묻습니다(옮기지 못하면 placeAsk 가 다시 남김)
    await placeAsk('update');
    return updateState;
  }
  const bundle = resolve(process.execPath, '..', '..', '..'); // …/ohabout.app
  try {
    if (!info.canInstall) throw new Error('not writable');
    accessSync(dirname(bundle), FS.W_OK);
  } catch {
    // 쓸 수 없는 응용 프로그램 폴더: 진행 줄에 실패와 이유를 남기고, [다시 시도]는 설치 명령 복사 창을 엽니다(App.jsx).
    setUpdateState({ stage: 'failed', code: 'no_write', reason: t('main.app.noPermissionChangeApps', { command: info.command }) });
    return updateState;
  }
  // 내 AI 가 일하는 중이면 먼저 묻습니다(끝나면 업데이트 · 멈추고 업데이트 · 취소).
  updateAsking = true;
  try {
    // 미룬 것은 사용자가 방금 고른 일이라 오류로 던지지 않고 조용히 돌려줍니다.
    if ((await askBusy('update', { plainConfirm: confirmFirst === true ? t('main.app.updateVersion', { version: info.version }) : '' })) === 'cancel') return { postponed: true };
  } finally {
    updateAsking = false;
  }
  setUpdateState({ stage: 'prepare' });
  runUpdate(bundle).catch((e) => {
    orchestrator.resumeAfterQuit(); // "멈추고 업데이트"로 멈춰 두었으면 다시 일을 받습니다
    appLog.warn('update', '새 버전을 설치하지 못했어요', e); // hangul-ok: log
    setUpdateState({ stage: 'failed', code: e.code || '', reason: friendlyUpdateError(e) });
  });
  return updateState;
});
// 업데이트로 바꿔 넣은 뒤의 표시(update-pending.json): 옛 앱(<앱>.old)을 남겨 두었다는 뜻입니다.
// 새 판이 정상으로 켜져 화면을 띄우면(아래 confirmUpdateStarted) .old 를 지우고, 켜지지 않으면 새 판의 시작 단계(boot.cjs)가 되돌릴지 묻습니다.
const updateMark = () => join(app.getPath('userData'), 'update-pending.json');
function confirmUpdateStarted() {
  let mark = null;
  try { mark = JSON.parse(readFileSync(updateMark(), 'utf8')); } catch { return; }
  try { rmSync(updateMark(), { force: true }); } catch {}
  if (!app.isPackaged || !mark || typeof mark.bundle !== 'string') return;
  const bundle = resolve(process.execPath, '..', '..', '..');
  if (mark.to === app.getVersion()) {
    appLog.info('update', `새 버전 ${mark.to} 이 켜졌어요. 이전 앱을 지워요.`); // hangul-ok: log
    if (resolve(mark.bundle) === bundle) { try { rmSync(`${bundle}.old`, { recursive: true, force: true }); } catch {} }
  } else {
    // 새 판이 켜지지 않아 이전 판으로 되돌렸거나 바꿔 넣기부터 실패해 옛 판이 다시 열린 뒤: 켜지지 않던 새 앱(.failed)을 치우고,
    // 사이드바 진행 줄에 실패와 이유를 보입니다([다시 시도]).
    const failedStart = resolve(mark.bundle) === bundle && existsSync(`${bundle}.failed`);
    appLog.warn('update', `새 버전 ${mark.to || '?'} 이 켜지지 않아 ${app.getVersion()} 으로 되돌렸어요.`); // hangul-ok: log
    if (resolve(mark.bundle) === bundle) { try { rmSync(`${bundle}.failed`, { recursive: true, force: true }); } catch {} }
    if (!updateRunning()) setUpdateState({ stage: 'failed', code: 'rolled_back', reason: rollbackReason(mark, app.getVersion(), failedStart) });
  }
}
async function runUpdate(bundle) {
  // 1) 버전 정보와 서명을 받아, 앱에 넣어 둔 공개 키로 확인합니다. 서명이 없거나 틀리면, 버전이 지금보다 높지 않으면 여기서 멈춥니다.
  const jsonBytes = await fetchDownload('version.json', 64 * 1024, 10000);
  if (!jsonBytes) throw localError(t('main.app.serverHasNoNew'));
  const sig = await fetchDownload('version.json.sig', 16 * 1024, 10000);
  const rel = verifyRelease({ jsonBytes, signature: sig ? sig.toString('utf8') : null, publicKeys: RELEASE_PUBLIC_KEYS, currentVersion: app.getVersion() });
  // 2) 서명된 정보에 적힌 파일만 받아(받는 양과 속도를 진행 줄에 보임), 크기와 sha256 이 같은지 봅니다.
  const buf = await downloadWithProgress(rel.size, onChunk =>
    fetchDownload(rel.file, Math.min(MAX_ZIP_BYTES, rel.size), IDLE_TIMEOUT_MS, onChunk), setUpdateState);
  if (!buf) throw localError(t('main.app.newVersionFileIsnt'));
  setUpdateState({ stage: 'verify' });
  checkZip(buf, rel);
  setUpdateState({ stage: 'install' });
  const dir = mkdtempSync(join(tmpdir(), 'ohabout-update-'));
  chmodSync(dir, 0o700);
  try {
    writeFileSync(join(dir, 'app.zip'), buf, { mode: 0o600 });
    // 풀기와 앱 확인은 따로 돌려 화면이 멈추지 않게 합니다.
    await execFileAsync('ditto', ['-x', '-k', join(dir, 'app.zip'), join(dir, 'app')]);
    rmSync(join(dir, 'app.zip'), { force: true });
    // 3) 묶음 안의 앱을 찾아(이름을 정해 두지 않음), 이 앱이 맞는지(번들 식별자)와 버전이 서명된 정보와 같은지 봅니다.
    const fresh = findBundle(join(dir, 'app'));
    const plist = async (key) => String(await execFileAsync('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', join(fresh.path, 'Contents', 'Info.plist')], { encoding: 'utf8' })).trim();
    checkBundle({
      bundleId: await plist('CFBundleIdentifier'),
      version: await plist('CFBundleShortVersionString'),
      minimumSystemVersion: await plist('LSMinimumSystemVersion').catch(() => ''),
      currentMacos: process.getSystemVersion(),
    }, rel);
    // 4) 3초를 세어 알린 뒤 앱을 끄고, 기존 앱을 복구 사본으로 옮긴 다음 새 앱으로 바꿔 넣습니다.
    await restartCountdown(seconds => setUpdateState({ stage: 'restart', seconds }));
    const target = join(dirname(bundle), fresh.name);
    // 첫 실행과 복귀는 새 번들이 있는 경로 옆의 .old와 .failed를 사용합니다.
    writeFileSync(updateMark(), JSON.stringify({ from: app.getVersion(), to: rel.version, bundle: target, at: new Date().toISOString() }), { mode: 0o600 });
    appLog.info('update', `${app.getVersion()} → ${rel.version} 으로 바꿔 넣고 다시 열어요`); // hangul-ok: log
    spawn('/bin/bash', swapArgs({ pid: process.pid, bundle, fresh: fresh.path, dir, target }), { detached: true, stdio: 'ignore' }).unref();
  } catch (e) {
    try { rmSync(dir, { recursive: true, force: true }); } catch {}
    throw e;
  }
  quitDecided = true; // 업데이트하겠다고 이미 답했으니 끌 때 다시 묻지 않습니다(그 사이 시작한 일은 멈추고 기록에 남김).
  setTimeout(() => app.quit(), 200);
  // 앱 끄기가 취소되면(창이 닫기를 막는 등) 바꿔 넣는 스크립트는 60초 뒤 그만둡니다. 진행 줄도 실패로 돌려 다시 할 수 있게 합니다.
  setTimeout(() => {
    try { rmSync(updateMark(), { force: true }); } catch {}
    quitDecided = false;
    orchestrator.resumeAfterQuit();
    appLog.warn('update', '앱이 꺼지지 않아 업데이트를 멈췄어요'); // hangul-ok: log
    setUpdateState({ stage: 'failed', code: 'not_quit', reason: t('main.app.couldntQuitAppSo') });
  }, 70e3).unref?.();
}
handle('shell:open', (url) => {
  const target = cleanText(url, 100000, 'address'); // 그림·코드 공유 주소는 수천 글자예요. 링크로 보이는 것은 모두 열려야 해요
  if (/^https?:\/\//i.test(target) || MAILTO_RE.test(target)) shell.openExternal(target);
  return true;
});

// 마지막 창 크기와 위치를 기억합니다. 지금 모니터 안에 최소 크기를 지켜 되살리고, 그 모니터가 없어졌으면 크기만 살립니다(electron/windowFit.mjs).
function savedBounds() {
  const first = screen.getPrimaryDisplay();
  return restoredBounds(store.get('window'), [first, ...screen.getAllDisplays().filter((d) => d.id !== first.id)].map((d) => d.workArea), WINDOW_MIN);
}
// 창마다의 최소 크기 지킴이: 화면이 연 칸에 맞춰 필요한 크기를 알려 주면(ui:windowNeed) 최소 크기를 걸고, 모자라면 창을 넓혀요.
const windowFits = new WeakMap();
handle('ui:windowNeed', (e, size) => windowFits.get(e.sender)?.need(size) || null, { sender: true });

// 화면 밝기: 계정의 테마(시스템 따르기·밝게·어둡게)를 앱 전체에 씁니다. 화면 CSS 는 prefers-color-scheme 를 그대로 따르므로 여기만 바꾸면 됩니다.
// 로그인 전(앱을 막 켰을 때·로그아웃 뒤)에는 이 Mac 에서 마지막으로 쓴 밝기를 씁니다(켤 때 반대 색이 번쩍이지 않게). 강조색은 화면(App.jsx)이 data-accent 로 바꿉니다.
function applyThemeMode() {
  let mode = THEME_MODES.includes(store.get('lastThemeMode')) ? store.get('lastThemeMode') : 'system';
  if (orchestrator?.me) {
    mode = cleanTheme(store.scopedPrefs().theme).mode;
    if (store.get('lastThemeMode') !== mode) store.set('lastThemeMode', mode);
  }
  if (nativeTheme.themeSource !== mode) nativeTheme.themeSource = mode;
}

// 앱 언어: 계정의 language 설정(auto 또는 등록된 언어 팩 코드)을 실제 언어로 풀어 번역기·메뉴·열린 창에 씁니다(electron/locale.mjs).
// 로그인 전(앱을 막 켰을 때·로그아웃 뒤)에는 이 Mac 에서 마지막으로 쓴 설정을 씁니다(켤 때 다른 언어가 번쩍이지 않게).
function applyLocaleNow() {
  let setting = cleanLanguage(store.get('lastLanguage'));
  if (orchestrator?.me) {
    setting = cleanLanguage(store.scopedPrefs().language);
    if (store.get('lastLanguage') !== setting) store.set('lastLanguage', setting);
  }
  return applyLocale({ setting, app, systemLang: simHooks.systemLang, windows: appWindows, onChange: () => { buildMenu(); remoteLimitsRead.reset(); } });
}

const WINDOW_BG_LIGHT = '#eceff3'; // --tray 밝게
const WINDOW_BG_DARK = '#14110f'; // --tray 어둡게

// 창 뒤 비침(설정 › 화면, 이 Mac 에만 저장, 기본 끔): 켜면 창에 vibrancy 를 걸고 창 바탕을 투명하게 둬서 화면(<html data-vibrancy="on">)이 칠한 반투명 바탕 뒤로 바탕화면이 비칩니다.
// macOS 손쉬운 사용 "투명도 줄이기"(nativeTheme.prefersReducedTransparency)가 켜져 있으면 켜 둬도 쓰지 않습니다. 실행 중에도 setVibrancy 로 바로 바뀝니다.
const vibrancyOn = () => process.platform === 'darwin' && (store.get('prefs') || {}).windowVibrancy === true && !nativeTheme.prefersReducedTransparency;
const windowBackground = () => (vibrancyOn() ? '#00000000' : nativeTheme.shouldUseDarkColors ? WINDOW_BG_DARK : WINDOW_BG_LIGHT);
const vibrancyState = () => ({ windowVibrancy: (store.get('prefs') || {}).windowVibrancy === true, windowVibrancyBlocked: nativeTheme.prefersReducedTransparency === true });
// 창마다 지금 건 비침·바탕색을 기억해 달라질 때만 다시 겁니다. 밝기를 바꿀 때마다 setVibrancy 를 다시 걸면 창 뒤 흐림 층을 새로 만들면서
// 화면 일부가 비거나(왼쪽 막대·목록이 사라짐) 반쪽이 옛 색으로 남았어요(2026-12-16 소유자 화면). 흐림 층은 앱 밝기를 스스로 따라가므로 다시 걸 필요가 없어요.
const windowLook = new WeakMap();
function applyVibrancy({ repaint = false } = {}) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.isDestroyed()) continue;
    const want = { vibrancy: vibrancyOn(), background: windowBackground() };
    const had = windowLook.get(w);
    if (process.platform === 'darwin' && had?.vibrancy !== want.vibrancy) w.setVibrancy(want.vibrancy ? 'sidebar' : null);
    if (had?.background !== want.background) w.setBackgroundColor(want.background);
    windowLook.set(w, want);
    if (repaint && !w.webContents.isDestroyed()) w.webContents.invalidate(); // 밝기가 바뀐 뒤 창 전체를 한 번 새로 그림(남은 옛 조각이 없게)
  }
}
// 투명도 줄이기는 실행 중에도 바뀝니다: 창을 다시 맞추고 화면에는 비침 관련 두 값만 알립니다(다른 설정은 건드리지 않음).
// 테마(밝기·강조색)를 저장한 뒤 화면이 새 색을 칠할 틈을 두고 모든 창을 한 번 새로 그립니다. 창 뒤 비침을 켠 창에서 일부 조각(말풍선·막대)이
// 옛 색으로 남던 것을 막아요(2026-12-16 소유자: 강조색을 바꿔도 말풍선이 다 바뀌지 않음).
function repaintWindows(after = 150) {
  setTimeout(() => { for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed() && !w.webContents.isDestroyed()) w.webContents.invalidate(); }, after);
}
function vibrancyChanged() { applyVibrancy({ repaint: true }); send('ui:vibrancy', vibrancyState()); }

function createWindow(popoutRoomId = null) {
  applyThemeMode();
  const window = new BrowserWindow({
    ...(popoutRoomId ? POPOUT_FIRST : savedBounds()),
    title: BRAND_NAME,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: trafficLights(process.getSystemVersion?.()).position, // 신호등을 탭 줄 가운데(y=29)에 맞춤. 크기는 OS 버전마다 달라요(trafficLights.mjs, src/shell.css)
    ...(vibrancyOn() ? { vibrancy: 'sidebar' } : {}),
    backgroundColor: windowBackground(), // 창 바탕은 화면이 칠합니다(theme/tokens.css 의 --tray). 처음 그릴 때 번쩍이지 않게 같은 색을 미리 깔고, 창 뒤 비침을 켠 때만 투명(vibrancy)
    show: false,
    webPreferences: {
      preload: join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      additionalArguments: [trafficLightsArg(process.getSystemVersion?.())], // 신호등 끝 자리를 처음 그리기 전에 넣게 preload 에 넘김(trafficLights.mjs)
    },
  });
  windowLook.set(window, { vibrancy: vibrancyOn(), background: windowBackground() }); // 만들 때 건 모양(applyVibrancy 가 같은 값을 다시 걸지 않게)
  const contents = window.webContents;
  const contentsId = contents.id;
  windowFits.set(contents, watchWindowFit(window, {
    base: popoutRoomId ? POPOUT_MIN : WINDOW_MIN, screen,
    send: (room) => { if (!contents.isDestroyed()) contents.send('ui:windowRoom', room); },
    calm: () => systemPreferences.getAnimationSettings().prefersReducedMotion,
    zoom: () => (contents.isDestroyed() ? 1 : contents.getZoomFactor()),
  }));
  contents.on('did-finish-load', () => contents.send('ui:chatFontSize', chatFontSize(store.get('chatFontSize'))));
  // 신호등이 어디서 끝나는지 화면에 알려 줍니다(--lights-end). 화면을 다시 불러와도 남게 불러올 때마다 넣어요.
  contents.on('dom-ready', () => { contents.insertCSS(trafficLightsCss(process.getSystemVersion?.())).catch(() => {}); });
  // 입력칸·고른 글 오른쪽 클릭: 오려두기·복사하기·붙여넣기(MA2-04)
  contents.on('context-menu', (_e, params) => {
    const items = editMenuTemplate({ t, params });
    if (items && !window.isDestroyed()) Menu.buildFromTemplate(items).popup({ window });
  });
  const closeOwnedTerminals = () => {
    terminalWindowGeneration.set(contents, (terminalWindowGeneration.get(contents) || 0) + 1);
    for (const entry of terminals.values()) if (entry.owner === contents) closeTerminal(entry, { notify: false });
  };
  contents.on('destroyed', closeOwnedTerminals);
  contents.on('render-process-gone', closeOwnedTerminals);
  contents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) { closeOwnedTerminals(); svcIpc.dropTyped(contents); }
  });
  for (const name of ['destroyed', 'render-process-gone']) contents.on(name, () => svcIpc.dropTyped(contents));
  if (popoutRoomId) roomWindows.set(popoutRoomId, window);
  else {
    win = window;
    primaryNavigation.bind(window.webContents);
    window.webContents.on('did-start-loading', () => primaryNavigation.suspend(window.webContents));
    confirmGate.bind(window.webContents);
    window.webContents.on('did-start-loading', () => { confirmGate.suspend(window.webContents); deviceAsk.clear(); }); // 다시 그리는 화면은 떠 있던 물음을 몰라요. 요청은 띠와 설정에 남아요
  }
  window.once('ready-to-show', () => {
    if (!hideTestWindows) return window.show();
    window.setOpacity(0);
    window.setIgnoreMouseEvents(true);
    window.showInactive();
  });
  watchRenderer(window, popoutRoomId);
  // 업데이트 뒤 처음 켠 것이면: 화면을 띄우고 10초 동안 멀쩡하면 "켜짐"으로 보고 이전 앱(.old)을 지웁니다.
  if (!popoutRoomId) window.webContents.once('did-finish-load', () => setTimeout(confirmUpdateStarted, 10e3).unref?.());
  // 사람이 실제로 누른 마우스·키보드 입력의 시각을 적어 둡니다(승인 창의 "허용"이 진짜 누르기인지 보는 데 씁니다).
  window.webContents.on('input-event', (_e, input) => {
    if (['mouseDown', 'mouseUp', 'keyDown', 'rawKeyDown', 'keyUp', 'char', 'touchStart', 'touchEnd', 'gestureTap'].includes(input?.type)) { lastRealInput = Date.now(); windowInput.set(contents, lastRealInput); }
    if (isPress(input)) devicePress.set(contents, Date.now());
  });
  let boundsTimer = null;
  const rememberBounds = () => {
    clearTimeout(boundsTimer);
    boundsTimer = setTimeout(() => { if (!popoutRoomId && !window.isDestroyed() && !window.isFullScreen() && !window.isMinimized()) store.set('window', window.getNormalBounds()); }, 400);
  };
  window.on('resize', rememberBounds);
  window.on('move', rememberBounds);
  window.on('close', () => { clearTimeout(boundsTimer); if (!popoutRoomId && !window.isFullScreen() && !window.isMinimized()) store.set('window', window.getNormalBounds()); });
  // 창을 닫으면 그 창의 터미널이 끝나고 쓰다 만 대화상자 글이 사라집니다. 남은 것이 있으면 먼저 묻습니다
  // (⌘⇧W·빨간 닫기 단추·⌘W 모두 여기로 옴). 앱을 끄는 중이면 끄기 전 확인에서 이미 물었으므로 묻지 않습니다.
  let closeAllowed = false;
  let closeAsking = false;
  let closeFailed = 0; // 닫다가 저장하지 못해 까닭을 보인 때
  // 적던 값을 저장하고 붙이는 중인 파일을 남긴 뒤 닫아요. agreed: 사라진다고 물었고 [창 닫기]를 고름
  const closeSaved = async (agreed = false) => {
    closingWindows.add(window);
    const saved = await keepsDone(3000, [window]);
    if (window.isDestroyed()) return void closingWindows.delete(window);
    if (agreed || saved === 'saved' || quitReady || quitDecided) {
      closeAllowed = true;
      window.once('closed', () => closingWindows.delete(window)); // 정말 사라질 때까지는 닫히는 창이에요
      return void window.close();
    }
    closingWindows.delete(window);
    // 저장하지 못했으면 닫지 않아요: 까닭은 그 칸이 보여요(앱 안의 [닫기]와 같음). 까닭을 보고도 1분 안에 또 닫거나, 답이 늦어 저장됐는지 모르면 물어요
    if (saved === 'failed' && Date.now() - closeFailed > 60_000) { closeFailed = Date.now(); return; }
    askClose({ dialogs: 1 });
  };
  const askClose = (left) => {
    closeAsking = true;
    const text = closeWindowText(left);
    dialog.showMessageBox(window, { type: 'warning', message: text.message, detail: text.detail, buttons: text.buttons, defaultId: 1, cancelId: 1, noLink: true })
      .then(({ response }) => (response === 0 && !window.isDestroyed() ? closeSaved(true) : undefined))
      .catch(() => {})
      .finally(() => { closeAsking = false; });
  };
  window.on('close', (event) => {
    if (closeAllowed || closingByApp.has(window) || quitReady || quitDecided || devEnv('ROOM_SNAPSHOT')) return;
    event.preventDefault();
    const left = leftovers(contents);
    if (closeAsking || closingWindows.has(window)) return;
    if (!hasLeftovers(left)) return void closeSaved();
    askClose(left);
  });
  // 창이 다시 앞에 오면 끊긴 연결을 기다리지 않고 바로 다시 붙어 봅니다.
  window.on('focus', () => {
    currentRoom = viewedRooms.get(window.webContents.id) || popoutRoomId || null;
    sendView();
    conn.reconnectNow({ front: true });
  });
  // 메뉴 단축키와 키 입력이 겹쳐 글자 크기 조절이나 탭 닫기가 두 번 실행되는 것을 막습니다.
  contents.on('before-input-event', (event, input) => {
    const fontCommand = chatFontShortcut(input, process.platform);
    if (fontCommand) {
      event.preventDefault();
      changeChatFont(fontCommand, window);
      return;
    }
    if (process.platform !== 'darwin' || input.type !== 'keyDown' || input.code !== 'KeyW' ||
        !input.meta || input.alt || input.control || input.shift || input.isComposing) return;
    event.preventDefault();
    if (input.isAutoRepeat) return;
    // 어느 창이든 화면이 정합니다(세션 탭·열린 확인 창을 아는 것은 화면): 탭이 있으면 탭을, 없으면 창을 닫습니다.
    contents.send('menu:command', 'closeSessionTab');
  });
  window.on('closed', () => {
    viewedRooms.delete(contentsId);
    if (popoutRoomId) {
      roomWindows.delete(popoutRoomId);
      // 별도 창에 쓰던 글·보내지 못한 글은 주 창이 그 채널의 입력칸으로 옮깁니다(로그인 중일 때만. 주 창이 없으면 다음에 켤 때 옮김).
      if (orchestrator.me && win && !win.isDestroyed()) win.webContents.send('ui:popoutClosed', { roomId: popoutRoomId });
      sendView(); // 이 창이 보던 방은 더 보지 않습니다.
    }
    else { primaryNavigation.detach(contents); confirmGate.detach(contents); win = null; if (orchestrator.me) refreshRoomStates(0); } // 창 없이 알릴 방 상태를 최신으로
  });
  bindWindowNavigation(contents, { indexUrl: INDEX_URL, devUrl: devEnv('VITE_DEV_URL') }, (url) => {
    shell.openExternal(url).catch(() => {});
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  if (devEnv('VITE_DEV_URL')) window.loadURL(devEnv('VITE_DEV_URL'));
  else window.loadFile(INDEX_FILE);

  // 화면 확인용: ROOM_SNAPSHOT=<png> 이면 지정한 시간 뒤 화면을 저장하고 끝냅니다.
  if (devEnv('ROOM_SNAPSHOT')) {
    // ROOM_SNAPSHOT_DELAY 에 "5000,60000" 처럼 여러 시각을 주면 <이름>-1.png, <이름>-2.png … 로 남깁니다.
    window.webContents.once('did-finish-load', () => {
      const delays = String(devEnv('ROOM_SNAPSHOT_DELAY') || '4000').split(',').map(Number);
      delays.forEach((ms, i) => {
        setTimeout(async () => {
          const img = await window.webContents.capturePage();
          const path = delays.length > 1 ? devEnv('ROOM_SNAPSHOT').replace(/\.png$/, `-${i + 1}.png`) : devEnv('ROOM_SNAPSHOT');
          writeFileSync(path, img.toPNG());
          if (i === delays.length - 1 && !devEnv('ROOM_SNAPSHOT_KEEP')) app.quit();
        }, ms);
      });
    });
  }
}


// 화면 프로세스가 죽거나(메모리 부족 등) 오래 멈추면 흰 창으로 두지 않습니다: 기록을 남기고 다시 불러옵니다.
// 1분 안에 세 번 넘게 되풀이되면 저절로 더 불러오지 않고 [다시 열기]를 묻습니다(계속 죽는 화면을 끝없이 다시 띄우지 않게).
const RELOAD_WINDOW_MS = 60e3;
const RELOAD_MAX = 3;
const HANG_RELOAD_MS = 20e3;
function watchRenderer(window, popoutRoomId) {
  const contents = window.webContents;
  let reloads = [];
  let hangTimer = null;
  const label = popoutRoomId ? `room-window:${popoutRoomId}` : 'window';
  const reload = (why) => {
    if (window.isDestroyed()) return;
    const now = Date.now();
    reloads = reloads.filter((t) => now - t < RELOAD_WINDOW_MS);
    if (reloads.length >= RELOAD_MAX) {
      appLog.error(label, `화면이 되풀이해 멈춰 다시 불러오지 않아요 (${why})`); // hangul-ok: log
      dialog.showMessageBox(window, { type: 'warning', message: t('desktop.dialog.screenFail.message'), buttons: [t('desktop.dialog.screenFail.again'), t('common.cancel')], defaultId: 0, cancelId: 1, noLink: true })
        .then(({ response }) => { if (response === 0) { reloads = []; reload('사용자가 다시 열기'); } }).catch(() => {}); // hangul-ok: log
      return;
    }
    reloads.push(now);
    appLog.warn(label, `화면을 다시 불러와요 (${why})`); // hangul-ok: log
    try { contents.reload(); } catch (e) { appLog.error(label, '다시 불러오지 못했어요', e); } // hangul-ok: log
  };
  contents.on('render-process-gone', (_e, d) => {
    clearTimeout(hangTimer);
    appLog.error(label, `화면 프로세스가 끝났어요: ${d?.reason || ''} (종료 코드 ${d?.exitCode ?? ''})`); // hangul-ok: log
    if (d?.reason === 'clean-exit') return;
    reload(`화면 프로세스 ${d?.reason || '끝남'}`); // hangul-ok: log (reload reason)
  });
  contents.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    if (isMainFrame) appLog.error(label, `화면을 불러오지 못했어요: ${code} ${desc}`); // hangul-ok: log
  });
  contents.on('preload-error', (_e, _path, err) => appLog.error(label, '화면 준비 코드 오류', err)); // hangul-ok: log
  // 응답 없음: 잠깐 바쁜 것일 수 있어 바로 끊지 않고, 20초 넘게 이어지면 그 화면 프로세스를 끝내고 다시 불러옵니다(위의 render-process-gone 이 이어 받음).
  window.on('unresponsive', () => {
    appLog.warn(label, '화면이 응답하지 않아요'); // hangul-ok: log
    clearTimeout(hangTimer);
    hangTimer = setTimeout(() => {
      if (window.isDestroyed()) return;
      appLog.error(label, `화면이 ${HANG_RELOAD_MS / 1000}초 넘게 응답하지 않아 다시 띄워요`); // hangul-ok: log
      try { contents.forcefullyCrashRenderer(); } catch { reload('응답 없음'); } // hangul-ok: log (reload reason)
    }, HANG_RELOAD_MS);
  });
  window.on('responsive', () => {
    if (hangTimer) appLog.info(label, '화면이 다시 응답해요'); // hangul-ok: log
    clearTimeout(hangTimer);
    hangTimer = null;
  });
  window.on('closed', () => clearTimeout(hangTimer));
}
// 화면 말고 다른 보조 프로세스(GPU 등)가 비정상으로 끝나면 기록만 남깁니다.
app.on('child-process-gone', (_e, d) => {
  if (d?.reason !== 'clean-exit') appLog.warn('process', `보조 프로세스가 끝났어요: ${d?.type || ''}${d?.name ? ` ${d.name}` : ''} ${d?.reason || ''} (종료 코드 ${d?.exitCode ?? ''})`); // hangul-ok: log
});

function changeChatFont(command, source = BrowserWindow.getFocusedWindow()) {
  const previous = chatFontSize(store.get('chatFontSize'));
  const size = nextChatFont(previous, command);
  if (size !== previous) {
    store.set('chatFontSize', size);
    send('ui:chatFontSize', size);
  }
  // 모든 창의 글자 크기는 동기화하되, 배율 안내는 조작한 창에만 보입니다.
  if (appWindows().includes(source)) source.webContents.send('ui:chatFontFeedback', chatFontPercent(size));
}

// Finder와 꺼져 있을 때의 Dock은 기본 아이콘을, 실행 중인 Dock은 설정 › 화면에서 고른 아이콘을 macOS 밝기에 맞춰 표시합니다.
function updateDockIcon() {
  if (process.platform !== 'darwin' || !app.dock?.setIcon) return;
  const asset = join('icons', `${cleanAppIcon(store.get('prefs')?.appIcon)}${nativeTheme.shouldUseDarkColors ? '-dark' : ''}.png`);
  const path = app.isPackaged ? join(process.resourcesPath, asset) : join(here, '..', 'build', asset);
  if (existsSync(path)) app.dock.setIcon(nativeImage.createFromPath(path));
}

// macOS 메뉴 막대: 새 방(⌘N) 과 기본 편집·창 메뉴. 글은 지금 언어로 만들고, 언어가 바뀌면 applyLocaleNow 가 다시 부릅니다(menuTemplate.mjs).
let menuBuilt = false;
function buildMenu() {
  menuBuilt = true;
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate({ t, appName: APP_NAME, isPackaged: app.isPackaged, send, changeChatFont, appWindows })));
}

conn.configure({ serverUrl: store.get('serverUrl') });
app.whenReady().then(async () => {
  try { setLiveSummaries(prefsNow().aiTaskSummaries !== false); } catch {} // 보조 에이전트 진행 요약(설정 › 규칙, 기본 켬)
  app.setAboutPanelOptions({ applicationName: BRAND_NAME });
  if (hideTestWindows) app.dock?.hide(); // 시험 창: Dock 에도 나타나지 않게
  updateDockIcon();
  nativeTheme.on('updated', updateDockIcon);
  nativeTheme.on('updated', vibrancyChanged);
  if (process.platform === 'darwin') systemPreferences.subscribeWorkspaceNotification('NSWorkspaceAccessibilityDisplayOptionsDidChangeNotification', vibrancyChanged); // 실행 중 밝기가 바뀌어도 창 바탕색(창 크기를 줄일 때 잠깐 보임)을 맞춤
  // 설정 파일의 로그인 토큰은 키체인으로 잠가 둡니다(store.mjs·configSecrets.mjs, 보안 검토 4). 창을 열기 전에 풀어 두고,
  // 예전 판이 평문으로 둔 토큰은 이때 잠가 다시 씁니다. 풀지 못하면(키체인 접근 거절 등) 로그인하지 않은 것으로 보여요.
  // 키체인이 물어보는 동안에도 창은 열려요(openKeysAtStart).
  try { seats.sweep(); } catch (e) { appLog.warn('account', '앞사람의 자료를 마저 지우지 못했어요', e); } // hangul-ok: log
  finishWipes();
  try { sweepLeftChats(app.getPath('userData'), chatKey); } catch (e) { appLog.warn('account', '삭제된 계정의 남은 대화 기록을 지우지 못했어요', e); } // hangul-ok: log
  sweepTrials();
  void relinkLeft();
  await openKeysAtStart();
  // 앱 화면은 카메라·마이크·위치·알림 같은 권한을 쓰지 않습니다. 화면이 요청해도 모두 거절합니다.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  applyLocaleNow(); // 메뉴를 만들고 첫 창을 열기 전에 언어를 정함(화면이 첫 그리기 전에 getLocale 로 받음)
  if (!menuBuilt) buildMenu(); // 언어가 바뀌어 applyLocaleNow 가 이미 만들었으면 다시 만들지 않음
  // 응용 프로그램 폴더 밖에서 열렸으면 창을 열기 전에 옮길지 묻습니다. 옮기거나 다른 사본을 열면 이 앱은 곧 꺼지니 창을 만들지 않습니다.
  // 꺼지지 않았으면(끄기를 취소하는 등) 20초 뒤 평소처럼 엽니다(창 없이 남지 않게).
  if ((await placeAsk('launch')) === 'stay') startMain();
  else setTimeout(() => { if (!quitReady) startMain(); }, 20e3);
});
// 첫 창과 앱의 바탕 일(접속 표시·깨어남·업데이트 확인·모델 목록)을 한 번만 시작합니다.
// 켤 때 묻는 창이 떠 있는 사이에 Dock·다시 열기·초대 링크로 창이 이미 생겼으면 새로 만들지 않고 그 창을 앞으로 가져옵니다(주 창이 둘 생기지 않게).
let mainStarted = false;
function startMain() {
  if (mainStarted) return;
  mainStarted = true;
  if (!win || win.isDestroyed()) createWindow(); else showPrimaryWindow();
  // 접속 표시: 잠자기·잠금·한동안 입력 없음이면 자리 비움으로 알려요(presenceWatch.mjs). 개발 실행은 ROOM_TEST_IDLE_SEC 로 입력 없음 기준을 줄일 수 있어요.
  presence = watchPresence({ powerMonitor, setAway: (away) => { conn.setAway(away); send('presence:away', { away }); }, idleSec: Number(devEnv('ROOM_TEST_IDLE_SEC')) || IDLE_AWAY_SEC });
  // 한도 기다림: 잠든 시각을 기억해 30분 넘게 잠든 사이 풀렸으면 확인을 받고, 깨면 다시 계획해요(limitWait.mjs).
  powerMonitor.on('suspend', () => orchestrator.limitWait?.suspend());
  powerMonitor.on('resume', () => orchestrator.limitWait?.resume());
  powerMonitor.on('suspend', () => { void usageUpload.flush(); }); // 잠든 사이에도 폰이 지금 값을 보게
  store.onLeft(() => void finishLeft().catch((e) => appLog.warn('account', '설정을 읽지 못한 채 로그아웃한 로그인을 다 정리하지 못했어요', e))); // hangul-ok: log
  void leftLogins.flush();
  powerMonitor.on('resume', () => { conn.restart(); void leftLogins.flush(); lookEnds(); void store.sealAgain().catch(() => {}); scheduleReminders(); planScheduled(); planRoutines(); }); // 잠자기에서 깨면 옛 소켓을 믿지 않고 새로 연결하고, 지난 다시 알림을 바로 알림(예약 메시지는 다시 연결되면 보냄)
  setTimeout(checkUpdate, 2500);
  // 모델 목록은 앱을 연 뒤 뒤에서 한 번 새로 읽어 둡니다(화면을 막지 않음. Claude Code·Codex 가 업데이트됐으면 새 모델이 보이게).
  if (!fakeAi) setTimeout(() => { for (const ai of LOCAL_AGENTS.filter(localAgentAllowed)) modelCatalog.refresh(ai).catch(() => {}); }, 20000).unref?.();
}
app.on('activate', () => showPrimaryWindow());
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
// ⌘Q(메뉴의 "ohabout 종료")로 끌 때 한 번만 묻습니다: 내 AI 가 일하는 중이면 "그래도 끝낼까요?"(끝내기·취소), 아니면 묻지 않습니다(quitPlan.mjs).
// 남은 것(실행 중인 터미널 등)은 따로 묻지 않고, 물을 때만 함께 보입니다. → 끝낼지(true) 말지(false)
async function confirmQuit() {
  const busy = quitDecided ? [] : aiBusy(await orchestrator.busyNow());
  if (quitPlan({ busy, decided: quitDecided }) === 'quit') return true;
  if (devEnv('ROOM_TEST_QUIT')) return devEnv('ROOM_TEST_QUIT') !== 'cancel'; // 개발 실행의 확인용: cancel 이면 취소, 그 밖이면 끝내기
  const text = quitAskText(busy, leftovers());
  busyAsk = new AbortController();
  if (app.isHidden?.()) app.show(); // 가려 둔 앱(⌘H)을 Dock 에서 끌 때도 창이 보이게
  // 창이 숨었거나 내려가 있으면 창에 붙이지 않고 앱 확인 창으로 띄웁니다(보이지 않는 창에 붙어 답할 수 없는 일이 없게).
  // 저장하고 곧 닫히는 창에도 붙이지 않아요: 창과 함께 사라져 끄지도 취소하지도 못해요
  const parent = askWindow()?.isVisible() && !win.isMinimized() ? win : null;
  const opts = { type: 'warning', message: text.message, detail: text.detail, buttons: text.buttons, defaultId: 0, cancelId: 1, noLink: true, signal: busyAsk.signal };
  try {
    return (parent ? await dialog.showMessageBox(parent, opts) : await dialog.showMessageBox(opts)).response === 0;
  } finally {
    busyAsk = null;
  }
}
// 끄기로 정한 뒤의 마지막 보장: QUIT_EXIT_MS 안에 꺼지지 않으면(정리가 늦거나 창이 닫히지 않는 등) 정리를 마치고 프로세스를 바로 끝냅니다.
let quitDeadline = null;
function armQuitDeadline() {
  if (quitDeadline) return;
  quitDeadline = setTimeout(() => {
    appLog.warn('app', `끄기로 하고 ${Math.round(QUIT_EXIT_MS / 1000)}초 안에 끝나지 않아 바로 끝내요`); // hangul-ok: log
    try { finishQuit(); } catch {}
    reopen.relaunch(); // app.exit 은 will-quit 을 거치지 않아요
    app.exit(0);
  }, QUIT_EXIT_MS);
}
// 꺼지기 직전의 정리(한 번만): 쓰지 않은 기록을 쓰고, 연결·AI 작업·터미널·자식 프로세스를 모두 끝냅니다.
let quitFinished = false;
function finishQuit() {
  if (quitFinished) return;
  quitFinished = true;
  // 로그인 유지를 끈 계정(지금 계정·세워 둔 계정 모두)은 다음에 열 때 비밀번호를 다시 묻도록 이 Mac 의 로그인을 지웁니다. 로그인 유지를 켠 계정은 건드리지 않습니다.
  try { keepPurge.dropLocal(); } catch (e) { appLog.warn('app', '로그인 유지를 끈 로그인을 지우지 못했어요', e); } // hangul-ok: log
  searchFill.stop();
  search.close(); // 아직 쓰지 않은 찾기 색인의 변경을 잠가서 씁니다.
  chats.close(); // 아직 쓰지 않은 대화 내용을 잠가서 씁니다.
  flushLogs(); // 모아 둔 내 AI 기록을 씁니다.
  queueKeep.hold(); // 줄 서 있던 내 지시를 남깁니다.
  conn.disconnect();
  orchestrator.stop(); // 도는 AI 작업을 멈춥니다.
  closeTerminals({ notify: false });
  clearTempFiles(); // 풀어 둔 첨부·미리보기 임시 파일을 남기지 않습니다.
  stopCodex();
  killAll(); // 남은 AI 자식 프로세스(claude, codex app-server)를 묶음째 끝냅니다.
  kept.flush(); // 디스크가 가득 차 적지 못한 것이 있으면 마지막으로 한 번 더 적어 봅니다.
}
// 정리를 마친 뒤 다시 끄기: 실제 ⌘Q 는 macOS 가 앱에 끝내도 되는지 묻는 중(applicationShouldTerminate)에 before-quit 을 부르고,
// 그 호출이 돌아가기 전에 약속(Promise) 처리가 이어서 돕니다. 일하는 중이 아니면 묻지도 기다리지도 않아 그 안에서 바로 app.quit() 을 다시 부르게 되는데,
// 그러면 끄기가 겹쳐 무시되고 macOS 에는 "취소"로 돌아가 앱이 꺼지지 않았어요(⌘Q 를 눌러도 남던 까닭). 그 호출이 끝난 다음 차례에 다시 끕니다.
function quitAgain() {
  setTimeout(() => app.quit(), 0);
}
app.on('before-quit', (event) => {
  // 끄기 전에 한 번: 내 AI 가 일하는 중이면 묻고, 끄기로 하면 하던 일은 기록과 되돌리기 보관분을 남기고 멈춘 뒤 다시 끕니다.
  if (!quitReady) {
    event.preventDefault();
    if (quitChecking) return; // 묻는 중이거나 이미 끄는 중: ⌘Q 를 또 눌러도 두 번 묻지 않습니다(신호면 onQuitSignal 이 창을 닫고 이어 감)

    quitChecking = true;
    updateAsk?.stop.abort(); // 업데이트를 묻던 창은 취소로 닫고, 닫힌 뒤 끄기로 이어 가요(창은 하나만)
    Promise.race([quitDecided || updateAsk?.done, updateAsk && new Promise((r) => { setTimeout(r, 1000); })]).then(() => confirmQuit())
      .then(async (go) => {
        if (!go && !quitDecided) return reopen.cancel(); // 취소. 창이 떠 있는 사이에 신호·업데이트로 끄기가 정해졌으면 그대로 끕니다
        quitDecided = true;
        quitNow?.('cancel'); // "끝나면 업데이트"로 기다리던 것이 있으면 그만둡니다(앱을 끄므로)
        armQuitDeadline();
        await Promise.all([usageUpload.flush(), orchestrator.stopForQuit(), keepsDone()]);
        await keepPurge.logoutAll().catch(() => {}); // 로그인 유지를 끈 계정의 서버 로그인도 짧게 끝내 봅니다(지우는 건 finishQuit)
        quitReady = true;
        quitAgain();
      })
      .catch((e) => { appLog.warn('app', '끄기 전 정리를 하지 못했어요', e); quitDecided = true; armQuitDeadline(); quitReady = true; quitAgain(); }) // hangul-ok: log
      .finally(() => { quitChecking = false; });
    return;
  }
  finishQuit();
});
// 메인 프로세스가 다른 길로 끝날 때(신호 등)에도 자식 프로세스를 남기지 않습니다.
// 신호로 끌 때: 묻지 않기로 정하고(quitDecided), 떠 있는 확인 창을 닫고 기다림을 풀어 stopForQuit 을 거쳐 끕니다.
// 그래도 끝나지 않으면(창이 끄기를 막는 등) 마지막 보장으로 SIGNAL_EXIT_MS 뒤 app.exit(0). ⌘Q 는 confirmQuit(일하는 중일 때만 끝내기·취소)을 거칩니다.
const SIGNAL_EXIT_MS = 10e3;
// 자식 프로세스는 stopForQuit 이 먼저 멈춰요(멈춘 백그라운드 작업을 기록에 남기고, Codex 의 명령은 Codex 가 살아 있어야 끝남). 이 시간까지 꺼지지 않았으면 바로 끝냅니다.
const SIGNAL_KILL_MS = 1000;
let signalExit = null;
function onQuitSignal({ abortAsk = () => busyAsk?.abort(), release = () => quitNow?.(), quit = () => app.quit(), exit = (code) => app.exit(code), kill = killAll, killMs = SIGNAL_KILL_MS, waitMs = SIGNAL_EXIT_MS } = {}) {
  appLog.info('app', '신호를 받아 끝내요'); // hangul-ok: log
  quitDecided = true;
  const end = () => { try { kill(); } catch {} };
  if (signalExit) end(); else setTimeout(end, killMs); // 신호를 또 받으면 기다리지 않아요
  try { abortAsk(); } catch {}
  try { release(); } catch {}
  quit();
  if (!signalExit) {
    signalExit = setTimeout(() => { appLog.warn('app', `신호를 받고 ${Math.round(waitMs / 1000)}초 안에 끝나지 않아 바로 끝내요`); exit(0); }, waitMs); // hangul-ok: log
  }
  return signalExit;
}
const QUIT_SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'];
const listenQuitSignals = () => { for (const sig of QUIT_SIGNALS) { process.removeAllListeners(sig); process.on(sig, () => onQuitSignal()); } };
listenQuitSignals();
// Chromium 이 시작하며 자기 신호 처리기(끄기를 화면의 ⌘Q 와 같은 길로 보냄)를 덮어 놓아, 준비된 뒤 한 번 더 걸어 우리 처리기가 받게 합니다
// (그러지 않으면 일하는 중에 신호가 오면 "끝나면·멈추고·취소" 창이 떠 앱이 남음. 실제 개발판에서 확인).
app.whenReady().then(() => setTimeout(listenQuitSignals, 0));
process.on('exit', () => { try { killAll(); } catch {} });
