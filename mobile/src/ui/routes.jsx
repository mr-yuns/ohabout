// 화면 이름 → 화면. 화면 사이 이동(go('이름', 값))이 이 이름을 씁니다. home 은 아래 탭 셋(채팅 · 에이전트 · 설정, ListRoot.jsx)입니다.
// notifications 는 알림 화면(예전 활동 탭)입니다.
// 홈 대화(homeAi.chat)·채널 AI(channelAi.room)는 내 Mac의 AI를 쓰는 화면입니다(room.remote, docs/remote-ai.md).
//   p: 화면에 넘긴 값(방 번호 등) · c: MobileApp 이 넘기는 공용 값(room·user·목록·내 차례·이동 함수 등)
import React from 'react';
import ListRoot from './ListRoot.jsx';
import Search from './Search.jsx';
import { HomeDone } from './Home.jsx';
import MemoScreen from './HomeMemo.jsx';
import Profile from './Profile.jsx';
import { DmPick, GroupPick } from './PeoplePick.jsx';
import { GroupEdit } from './ChatGroups.jsx';
import RoomScreen from './RoomScreen.jsx';
import { lazyScreen } from '@app/lib/lazyScreen.jsx';
// 관리자 화면은 따로 받아요(첫 그리기 뒤 한가할 때 미리 받음, @app/lib/lazyScreen.jsx).
const FeedbackAdminPage = lazyScreen(() => import('./OrgAdmin.jsx'), { pick: (m) => m.FeedbackAdminPage, where: 'feedbackAdmin' });
const FeedbackItemPage = lazyScreen(() => import('./OrgAdmin.jsx'), { pick: (m) => m.FeedbackItemPage, where: 'feedbackAdmin' });
const UsersAdminPage = lazyScreen(() => import('./OrgAdmin.jsx'), { pick: (m) => m.UsersAdminPage, where: 'usersAdmin' });
// 닫힌 채널의 [본인 확인하기]는 로그인 화면 묶음과 함께 받아요
const IdentityScreen = lazyScreen(() => import('./Auth.jsx'), { pick: (m) => m.IdentityScreen, where: 'identity' });
// 설정 안쪽 화면·채널 설정·채널 둘러보기·묻기도 눌러야 열려서 따로 받아요. 받는 동안은 바탕만 그려 앞 화면이 비치지 않아요. 모양 파일은 처음에 받아요(settingsCss.js).
const later = (load, name) => lazyScreen(load, { pick: (m) => m[name], where: name === 'default' ? 'page' : name, fallback: <div className="screen" aria-busy="true" /> });
const me = (name) => later(() => import('./Me.jsx'), name);
const [AboutPage, AccountDeletionPage, AccountPage, AiPermissionsPage, BlocksPage, BotAliasPage, BotPage, DevicesPage, DisplayPage, LanguagePage, ModerationPage, OrgPage, PasswordPage, PushPage, ReportsPage, RulesPage] = ['AboutPage', 'AccountDeletionPage', 'AccountPage', 'AiPermissionsPage', 'BlocksPage', 'BotAliasPage', 'BotPage', 'DevicesPage', 'DisplayPage', 'LanguagePage', 'ModerationPage', 'OrgPage', 'PasswordPage', 'PushPage', 'ReportsPage', 'RulesPage'].map(me);
const Settings = later(() => import('./Me.jsx'), 'default');
const RoomSettings = later(() => import('./RoomSettings.jsx'), 'default');
const BrowseChannels = later(() => import('./BrowseChannels.jsx'), 'default');
const Tools = later(() => import('./Tools.jsx'), 'default');
const ToolDetail = later(() => import('./Tools.jsx'), 'ToolDetail');
const Ask = later(() => import('./Ask.jsx'), 'default');
const [BotMemoryPage, BotMemoryRoomsPage] = ['BotMemoryPage', 'BotMemoryRoomsPage'].map((name) => later(() => import('./BotMemory.jsx'), name));
const AgentConnectionsPage = later(() => import('./AgentConnections.jsx'), 'AgentConnectionsPage');
const MyStylePage = later(() => import('./MyStyle.jsx'), 'MyStylePage');
const [MacGuidePage, MacHowPage] = ['default', 'MacHowPage'].map((name) => later(() => import('./SetupMac.jsx'), name));
import { FeedbackPage, WhatsNewPage } from './SettingsApp.jsx';
import { SoloChat } from './HomeAi.jsx';
import { SvcBotChat } from './SvcBots.jsx';
import './ask.css';
import Activity from './Activity.jsx';
import { BookmarkList, TurnList } from './Notices.jsx';
import { WorkspaceScreen } from './WorkspaceScreen.jsx';
import { ApprovalsScreen } from './Approvals.jsx';
import './botMemory.css';
import SettingSpot from './SettingSpot.jsx';
import ThreadsScreen from './Threads.jsx';
import { taskPlace } from './aiState.js';

// 새로 만든 대화로 넘어갈 때는 고르던 화면(프로필·새 대화) 자리에 끼웁니다(뒤로 가면 탭으로).
// 목록이 알려 주는 방 종류(모르면 null)
const roomDm = (c, id) => { const r = c.rooms.find((x) => x.id === id); return r ? !!r.dm : null; };
const roomTitle = (c, id) => c.rooms.find((x) => x.id === id)?.title || ''; // 방을 아직 못 읽었거나 끊긴 동안의 머리 이름(U-102)

const toRoom = (c) => (roomId) => { c.refreshAll(); c.go('room', { roomId }, { replace: true }); };

export const ROUTES = {
  home: (p, c) => <ListRoot c={c} active={p.active} />,
  settings: (p, c) => <Settings active={p.active} room={c.room} push={c.push} user={c.user} org={c.org} onGo={c.go} onBack={c.back} toast={c.toast} theme={c.shared?.theme} language={c.shared?.language} onReplaySetup={c.replaySetup} connLost={!!c.conn?.notice} />, // 왼쪽 목록의 톱니
  search: (p, c) => <div className="screen"><Search c={c} onClose={c.back} /></div>,
  // 오늘 끝난 작업만 모은 목록(DP-05)
  homeDone: (p, c) => <HomeDone c={c} onOpenTask={(r) => c.go(...taskPlace(r))} />,
  identity: (p, c) => <IdentityScreen room={c.room} email={c.user.email} onBack={c.back} />, // 닫힌 채널의 띠 [본인 확인하기]
  calendar: (p, c) => <MemoScreen c={c} calendar />, // 왼쪽 목록의 '달력'
  memos: (p, c) => <MemoScreen c={c} />, // 왼쪽 목록의 '메모'
  profile: (p, c) => <Profile c={c} person={p.person} fromPicker={!!p.fromPicker} fromRoom={p.fromRoom ?? null} />, // fromRoom: 연 방(그 사람과의 DM 이면 [메시지] 없음)
  dmPick: (p, c) => <DmPick c={c} />,
  groupPick: (p, c) => <GroupPick c={c} />,
  browseChannels: (p, c) => <BrowseChannels c={c} />, // 왼쪽 목록의 '채널 둘러보기': 공개 채널 찾아 참여
  tools: (p, c) => <Tools c={c} active={p.active} />, // 왼쪽 목록의 '도구'(Mac 의 도구 화면과 같은 것)
  toolsAll: (p, c) => <Tools c={c} active={p.active} all />, // 추천 도구의 [모두 보기]
  tool: (p, c) => <ToolDetail c={c} itemKey={p.key} active={p.active} />,
  roomSettings: (p, c) => <RoomSettings c={c} roomId={p.roomId} start={p.page || ''} />, // 채널 설정(채널 정보·줄 시트의 [채널 설정], Mac 채널 설정 창과 같은 칸)
  chatGroup: (p, c) => <GroupEdit c={c} fields={p.fields} groupId={p.groupId} kind={p.kind} />,
  approvals: (p, c) => <ApprovalsScreen rooms={c.rooms} onBack={c.back} />,
  notifications: (p, c) => <Activity c={c} active={p.active} onBack={c.back} />,
  // 알림 화면의 "목록으로 보기": 판정·나에게 온 질문 전체 목록
  decisions: (p, c) => <TurnList c={c} kind="decision" />,
  questions: (p, c) => <TurnList c={c} kind="question" />,
  bookmarks: (p, c) => <BookmarkList c={c} roomId={p.roomId ?? null} />, // roomId: 채널 정보 시트의 '이 채널의 북마크'(그 방만). fromRoom: 대화의 알림 줄 [보기]로 연 전체 북마크. 
  threads: (p, c) => <ThreadsScreen c={c} active={p.active} />, // 내가 낀 스레드 모두(Mac 왼쪽 [스레드]와 같음)
  room: (p, c) => (
    <RoomScreen
      room={c.room} roomId={p.roomId} dmHint={roomDm(c, p.roomId)} focusId={p.focusId} openStage={!!p.stage} openInvite={!!p.invite} me={c.me} turn={c.turn} toast={c.toast} active={p.active} offline={!!c.conn?.notice}
      onBack={c.back} onTurnChanged={c.loadTurn} onThread={(threadId, o = {}) => c.go('thread', { roomId: p.roomId, threadId, focusId: o.focusId, answering: !!o.answering })}
      onAskAi={(decisionId) => c.go('channelAi.room', { roomId: p.roomId, ...(decisionId ? { decisionId } : {}) })} onProfile={(person) => c.go('profile', { userId: person.id, person, fromRoom: p.roomId })} onSvcBot={(b) => c.go('svcBot.chat', { botId: b.id, name: b.name })}
      botPlatform={c.shared?.bot?.platform || ''} onMemory={c.user?.features?.sealed === true ? () => c.go('botMemory.room', { roomId: p.roomId }) : null}
      onBookmarks={(id) => c.go('bookmarks', id != null ? { roomId: id } : { fromRoom: p.roomId })} onLeft={() => c.closeRoom(p.roomId)}
      app={c} titleHint={roomTitle(c, p.roomId)}
      onSettings={(page) => c.go('roomSettings', { roomId: p.roomId, ...(typeof page === 'string' ? { page } : {}) })}
    />
  ),
  thread: (p, c) => (
    <RoomScreen
      room={c.room} roomId={p.roomId} dmHint={roomDm(c, p.roomId)} titleHint={roomTitle(c, p.roomId)} threadId={p.threadId} focusId={p.focusId} answering={!!p.answering} me={c.me} turn={c.turn} toast={c.toast} active={p.active} offline={!!c.conn?.notice}
      onAskAi={(decisionId) => c.go('channelAi.room', { roomId: p.roomId, ...(decisionId ? { decisionId } : {}) })}
      onBack={c.back} onTurnChanged={c.loadTurn} onThread={() => {}} onProfile={(person) => c.go('profile', { userId: person.id, person, fromRoom: p.roomId })} onSvcBot={(b) => c.go('svcBot.chat', { botId: b.id, name: b.name })} onBookmarks={(id) => c.go('bookmarks', id != null ? { roomId: id } : { fromRoom: p.roomId })}
      onShowRoom={p.alone ? () => c.openRoom(p.roomId, { focusId: p.threadId }) : null} // 스레드 목록에서 열었으면 뒤에 대화가 없어 ⋯ 에서 가요
      onOpenRequest={(requestId) => c.openRoom(p.roomId, { focusId: requestId })} // 스레드 입력칸 위 '판정하러 가기': 채널의 판정 카드로
    />
  ),
  ask: (p, c) => <Ask key={p.question} c={c} active={p.active} question={p.question} spaceId={p.spaceId ?? null} status={p.status} />,
  org: (p, c) => <OrgPage room={c.room} user={c.user} toast={c.toast} onBack={c.back} />,
  'settings.rules': (p, c) => <RulesPage room={c.room} admin={c.user?.isAdmin === true} toast={c.toast} onBack={c.back} />,
  // Mac 연결 안내(흐름 2.9): 설정 › 봇과 에이전트 · 에이전트 탭의 'Mac 없음' 빈 화면에서 들어와요
  'settings.mac': (p, c) => <MacGuidePage room={c.room} onBack={c.back} onHow={() => c.go('settings.mac.how')} />,
  'settings.mac.how': (p, c) => <MacHowPage user={c.user} onBack={c.back} />,
  'settings.account': (p, c) => <AccountPage room={c.room} user={c.user} onUser={c.setUser} toast={c.toast} onBack={c.back} onDelete={() => c.go('settings.account.delete')} />,
  'settings.account.delete': (p, c) => <AccountDeletionPage active={p.active} room={c.room} onBack={c.back} onGo={c.go} />,
  'settings.password': (p, c) => <PasswordPage room={c.room} toast={c.toast} onBack={c.back} />,
  'settings.push': (p, c) => <PushPage room={c.room} push={c.push} toast={c.toast} onBack={c.back} />,
  'settings.aiPermissions': (p, c) => <AiPermissionsPage room={c.room} user={c.user} rooms={c.rooms} more={c.roomsMore} spaces={c.spaces} spaceId={c.space?.id} toast={c.toast} onBack={c.back} onMacGuide={() => c.go('settings.mac')} />,
  'settings.bot': (p, c) => <BotPage room={c.room} user={c.user} toast={c.toast} onBack={c.back} onMemory={() => c.go('settings.botMemory')} onMyStyle={() => c.go('settings.myStyle')} onAlias={() => c.go('settings.botAlias')} active={p.active} />,
  // 내 방식(Mac 설정 › 봇 › 내 방식과 같은 값, app/core/myStyleStore.mjs)
  'settings.myStyle': (p, c) => <MyStylePage room={c.room} toast={c.toast} onBack={c.back} />,
  'settings.botAlias': (p, c) => <BotAliasPage room={c.room} user={c.user} toast={c.toast} onBack={c.back} />,
  // 봇 기억(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): 기억이 있는 채널·다이렉트 메시지 목록 → 한 곳의 기억(정보 화면에서도 바로 들어옴)
  'settings.botMemory': (p, c) => <BotMemoryRoomsPage room={c.room} rooms={c.rooms} onBack={c.back} onOpen={(roomId) => c.go('settings.botMemory.room', { roomId })} />,
  'botMemory.room': (p, c) => <BotMemoryPage room={c.room} roomId={p.roomId} title={c.rooms.find((r) => r.id === p.roomId)?.title || ''} place={c.rooms.find((r) => r.id === p.roomId) || null} toast={c.toast} onBack={c.back} />,
  'settings.botMemory.room': (p, c) => ROUTES['botMemory.room'](p, c), // 설정에서 들어온 같은 화면(아래 탭 막대가 남아요, PA7-24)
  'settings.display': (p, c) => <DisplayPage theme={c.shared?.theme} onTheme={(t) => c.setShared('theme', t)} toast={c.toast} onBack={c.back} />,
  'settings.language': (p, c) => <LanguagePage language={c.shared?.language} onLanguage={(l) => c.setShared('language', l)} onBack={c.back} />,
  'settings.devices': (p, c) => <DevicesPage room={c.room} toast={c.toast} onBack={c.back} />,
  'settings.about': (p, c) => <AboutPage prefs={c.room.prefs} onBack={c.back} onWhatsNew={() => c.go('settings.whatsNew')} />,
  'settings.whatsNew': (p, c) => <WhatsNewPage prefs={c.room.prefs} onBack={c.back} />,
  'settings.feedback': (p, c) => <FeedbackPage room={c.room} toast={c.toast} onBack={c.back} />,
  // 앱 관리자 화면(Mac 설정 › 관리 묶음): 사용자 관리 · 개선 요청 · 신고 관리. 관리자가 아니면 서버가 거절하고, 줄도 보이지 않아요.
  'settings.users': (p, c) => <UsersAdminPage room={c.room} me={c.user} toast={c.toast} onBack={c.back} onProfile={(person) => c.go('profile', { userId: person.id, person })} />,
  'settings.feedbackAdmin': (p, c) => <FeedbackAdminPage room={c.room} toast={c.toast} onBack={c.back} onOpen={(item) => c.go('settings.feedbackAdmin.item', { item })} />,
  'settings.feedbackAdmin.item': (p, c) => <FeedbackItemPage room={c.room} first={p.item} toast={c.toast} onBack={c.back} />,
  'settings.moderation': (p, c) => <ModerationPage room={c.room} me={c.user} onBack={c.back} toast={c.toast} />,
  'settings.reports': (p, c) => <ReportsPage room={c.room} onBack={c.back} />,
  'settings.blocked': (p, c) => <BlocksPage room={c.room} onBack={c.back} toast={c.toast} />,
  // 설정 › 에이전트 연결: 내 Mac 에서 연결한 에이전트(보기만).
  'settings.agents': (p, c) => <AgentConnectionsPage room={c.room} user={c.user} shared={c.shared} toast={c.toast} onBack={c.back} onConsent={() => c.go('settings.aiPermissions')} />,
  'homeAi.chat': (p, c) => <SoloChat room={c.room} active={p.active} sKey={p.key} ai={p.ai} name={p.name} cwd={p.cwd} mac={p.mac} fromPush={!!p.push} tasks={c.alertTasks} me={c.me} rooms={c.rooms} spaces={c.spaces} toast={c.toast} onBack={c.back} onOpen={(r) => c.go(...taskPlace(r))} onTasks={() => c.showTab('ai')} />,
  // 서비스 봇 하나(에이전트 탭의 서비스 봇 쪽·알림에서): 대화·실행 기록·승인(D-38). 만들기와 설정은 Mac 에서
  'svcBot.chat': (p, c) => <SvcBotChat key={p.botId} room={c.room} botId={p.botId} name={p.name} from={p.push} active={p.active} me={c.me} rooms={c.rooms} toast={c.toast} onBack={c.back} onOpenRoom={c.openRoom} />,
  'channelAi.room': (p, c) => (
    <WorkspaceScreen room={c.room} roomId={p.roomId} decisionId={p.decisionId} active={p.active} onViewMessage={(id, threadId = null) => c.openRoom(p.roomId, threadId ? { threadId, focusId: id } : { focusId: id })} onFlowOpen={() => c.openRoom(p.roomId, { stage: true })} onMemory={c.user?.features?.sealed === true ? () => c.go('botMemory.room', { roomId: p.roomId }) : null} roomTitle={c.rooms.find((r) => r.id === p.roomId)?.title || ''} place={c.rooms.find((r) => r.id === p.roomId) || null} me={c.user} toast={c.toast} onBack={c.back} />
  ),
};

// 설정에서 들어간 안쪽 화면(계정·테마·폰 알림·봇·비밀번호·기기·회사·차단·내 신고·앱 정보 등)은 설정 위에 쌓여요.
for (const name of Object.keys(ROUTES)) {
  if (name !== 'org' && !name.startsWith('settings.')) continue;
  const render = ROUTES[name];
  // at: 설정 검색에서 고른 줄(settingsFind.js). 그 줄이 보이는 자리까지 가요
  ROUTES[name] = (p, c) => <>{render(p, c)}{p.at ? <SettingSpot at={p.at} /> : null}</>;
}
