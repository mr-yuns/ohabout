// 화면 이름 → 화면. 화면 사이 이동(go('이름', 값))이 이 이름을 씁니다. home 은 아래 탭(홈 · 채널 · DM · 에이전트 · 설정, Tabs.jsx)입니다.
// notifications 는 탭 머리줄의 알림 단추로 여는 알림 화면(예전 활동 탭)입니다.
// 홈 대화(homeAi.chat)·채널 AI(channelAi.room)는 내 Mac의 AI를 쓰는 화면입니다(room.remote, docs/remote-ai.md).
//   p: 화면에 넘긴 값(방 번호 등) · c: MobileApp 이 넘기는 공용 값(room·user·목록·내 차례·이동 함수 등)
import React from 'react';
import Tabs, { TabBar } from './Tabs.jsx';
import { HomeDone, HomeUnread } from './Home.jsx';
import MemoScreen from './HomeMemo.jsx';
import Profile from './Profile.jsx';
import { DmPick, GroupPick } from './PeoplePick.jsx';
import { GroupEdit } from './ChatGroups.jsx';
import BrowseChannels from './BrowseChannels.jsx';
import RoomScreen from './RoomScreen.jsx';
import RoomSettings from './RoomSettings.jsx';
import { AboutPage, AccountDeletionPage, AccountPage, AiPermissionsPage, BlocksPage, BotAliasPage, BotPage, DevicesPage, DisplayPage, LanguagePage, ModerationPage, OrgPage, PasswordPage, PushPage, ReportsPage, RulesPage } from './Me.jsx';
import { lazyScreen } from '@app/lib/lazyScreen.jsx';
// 관리자 화면은 따로 받아요(첫 그리기 뒤 한가할 때 미리 받음, @app/lib/lazyScreen.jsx).
const FeedbackAdminPage = lazyScreen(() => import('./OrgAdmin.jsx'), { pick: (m) => m.FeedbackAdminPage, where: 'feedbackAdmin' });
const UsersAdminPage = lazyScreen(() => import('./OrgAdmin.jsx'), { pick: (m) => m.UsersAdminPage, where: 'usersAdmin' });
import { FeedbackPage, WhatsNewPage } from './SettingsApp.jsx';
import { SoloChat } from './HomeAi.jsx';
import AgentDetail from './AgentDetail.jsx';
import Ask from './Ask.jsx';
import Activity from './Activity.jsx';
import { BookmarkList, TurnList } from './Notices.jsx';
import { WorkspaceScreen } from './WorkspaceScreen.jsx';
import { ApprovalsScreen } from './Approvals.jsx';
import { BotMemoryPage, BotMemoryRoomsPage } from './BotMemory.jsx';
import { AgentConnectionsPage } from './AgentConnections.jsx';
import MacGuidePage, { MacHowPage } from './SetupMac.jsx';

// 새로 만든 대화로 넘어갈 때는 고르던 화면(프로필·새 대화) 자리에 끼웁니다(뒤로 가면 탭으로).
// 목록이 알려 주는 방 종류(모르면 null)
// 방 화면 뒤로 단추 옆 수: 지금 방을 뺀 다른 방의 안 읽은 글(알림을 끈 방 제외)
const otherUnread = (c, id) => (c.rooms || []).reduce((n, r) => (r.id !== id && r.joined && !r.muted && !r.archived ? n + (r.unread || 0) : n), 0);
const roomDm = (c, id) => { const r = c.rooms.find((x) => x.id === id); return r ? !!r.dm : null; };
const roomTitle = (c, id) => c.rooms.find((x) => x.id === id)?.title || ''; // 방을 아직 못 읽었거나 끊긴 동안의 머리 이름(U-102)

const toRoom = (c) => (roomId) => { c.refreshAll(); c.go('room', { roomId }, { replace: true }); };

export const ROUTES = {
  home: (p, c) => <Tabs c={c} active={p.active} />,
  homeUnread: (p, c) => <HomeUnread c={c} active={p.active} />,
  // 홈 '오늘 끝난 작업' 카드: 오늘 끝난 작업만 모은 목록(U-100)
  homeDone: (p, c) => <HomeDone c={c} onOpenTask={(r) => c.go('homeAi.chat', { key: r.key, ai: r.ai, name: r.name, cwd: r.cwd })} />,
  memos: (p, c) => <MemoScreen c={c} />, // 홈 맨 아래 '내 메모' 줄(D3)
  profile: (p, c) => <Profile c={c} person={p.person} fromPicker={!!p.fromPicker} fromRoom={p.fromRoom ?? null} />, // fromRoom: 연 방(그 사람과의 DM 이면 [메시지] 없음)
  dmPick: (p, c) => <DmPick c={c} />,
  groupPick: (p, c) => <GroupPick c={c} />,
  browseChannels: (p, c) => <BrowseChannels c={c} />, // 채널 탭의 '채널 둘러보기': 공개 채널 찾아 참여
  roomSettings: (p, c) => <RoomSettings c={c} roomId={p.roomId} />, // 채널 설정(채널 정보·줄 시트의 [채널 설정], Mac 채널 설정 창과 같은 칸)
  chatGroup: (p, c) => <GroupEdit c={c} fields={p.fields} groupId={p.groupId} kind={p.kind} />,
  approvals: (p, c) => <ApprovalsScreen rooms={c.rooms} onBack={c.back} />,
  notifications: (p, c) => <Activity c={c} active={p.active} onBack={c.back} />,
  // 알림 화면의 "목록으로 보기": 판정·나에게 온 질문 전체 목록
  // 판정·질문 목록은 홈 탭에서 온 화면이라 아래 탭 막대(홈 선택)를 남겨요. 알림 화면은 탭 막대 없이 둬요.
  decisions: (p, c) => <><TurnList c={c} kind="decision" /><TabBar tab="home" counts={c.counts} onTab={c.showTab} /></>,
  questions: (p, c) => <><TurnList c={c} kind="question" /><TabBar tab="home" counts={c.counts} onTab={c.showTab} /></>,
  bookmarks: (p, c) => <BookmarkList c={c} roomId={p.roomId ?? null} />, // roomId: 채널 정보 시트의 '이 채널의 북마크'(그 방만)
  room: (p, c) => (
    <RoomScreen
      room={c.room} roomId={p.roomId} backBadge={otherUnread(c, p.roomId)} dmHint={roomDm(c, p.roomId)} focusId={p.focusId} openStage={!!p.stage} me={c.me} turn={c.turn} toast={c.toast} active={p.active} offline={!!c.conn?.notice}
      onBack={c.back} onTurnChanged={c.loadTurn} onThread={(threadId, o = {}) => c.go('thread', { roomId: p.roomId, threadId, focusId: o.focusId, answering: !!o.answering })}
      onAskAi={(decisionId) => c.go('channelAi.room', { roomId: p.roomId, ...(decisionId ? { decisionId } : {}) })} onProfile={(person) => c.go('profile', { userId: person.id, person, fromRoom: p.roomId })}
      botPlatform={c.shared?.bot?.platform || ''} onMemory={c.user?.features?.sealed === true ? () => c.go('botMemory.room', { roomId: p.roomId }) : null}
      onBookmarks={(id) => c.go('bookmarks', id != null ? { roomId: id } : {})} onLeft={() => { c.back(); void c.refreshAll(); }}
      app={c} titleHint={roomTitle(c, p.roomId)}
      onSettings={() => c.go('roomSettings', { roomId: p.roomId })}
    />
  ),
  thread: (p, c) => (
    <RoomScreen
      room={c.room} roomId={p.roomId} dmHint={roomDm(c, p.roomId)} threadId={p.threadId} focusId={p.focusId} answering={!!p.answering} me={c.me} turn={c.turn} toast={c.toast} active={p.active} offline={!!c.conn?.notice}
      onAskAi={(decisionId) => c.go('channelAi.room', { roomId: p.roomId, ...(decisionId ? { decisionId } : {}) })}
      onBack={c.back} onTurnChanged={c.loadTurn} onThread={() => {}} onProfile={(person) => c.go('profile', { userId: person.id, person, fromRoom: p.roomId })} onBookmarks={(id) => c.go('bookmarks', id != null ? { roomId: id } : {})}
      onOpenRequest={(requestId) => c.openRoom(p.roomId, { focusId: requestId })} // 스레드 입력칸 위 '판정하러 가기': 채널의 판정 카드로
    />
  ),
  ask: (p, c) => <Ask key={p.question} c={c} question={p.question} spaceId={p.spaceId ?? null} status={p.status} />,
  org: (p, c) => <OrgPage room={c.room} user={c.user} toast={c.toast} onBack={c.back} />,
  'settings.rules': (p, c) => <RulesPage room={c.room} admin={c.user?.isAdmin === true} toast={c.toast} onBack={c.back} />,
  // Mac 연결 안내(흐름 2.9): 설정 › 봇과 에이전트 · 에이전트 탭의 'Mac 없음' 빈 화면에서 들어와요
  'settings.mac': (p, c) => <MacGuidePage room={c.room} onBack={c.back} onHow={() => c.go('settings.mac.how')} />,
  'settings.mac.how': (p, c) => <MacHowPage user={c.user} onBack={c.back} />,
  'settings.account': (p, c) => <AccountPage room={c.room} user={c.user} onUser={c.setUser} toast={c.toast} onBack={c.back} onDelete={() => c.go('settings.account.delete')} />,
  'settings.account.delete': (p, c) => <AccountDeletionPage room={c.room} onBack={c.back} onGo={c.go} />,
  'settings.password': (p, c) => <PasswordPage room={c.room} toast={c.toast} onBack={c.back} />,
  'settings.push': (p, c) => <PushPage room={c.room} push={c.push} toast={c.toast} onBack={c.back} />,
  'settings.aiPermissions': (p, c) => <AiPermissionsPage room={c.room} user={c.user} rooms={c.rooms} spaces={c.spaces} spaceId={c.space?.id} onBack={c.back} />,
  'settings.bot': (p, c) => <BotPage room={c.room} user={c.user} shared={c.shared} toast={c.toast} onBack={c.back} onMemory={() => c.go('settings.botMemory')} onAlias={() => c.go('settings.botAlias')} active={p.active} />,
  'settings.botAlias': (p, c) => <BotAliasPage room={c.room} user={c.user} toast={c.toast} onBack={c.back} />,
  // 봇 기억(docs/e2ee-design.md "나만 읽는 값(방 기억·작업 공간)"): 기억이 있는 채널·다이렉트 메시지 목록 → 한 곳의 기억(정보 화면에서도 바로 들어옴)
  'settings.botMemory': (p, c) => <BotMemoryRoomsPage room={c.room} rooms={c.rooms} onBack={c.back} onOpen={(roomId) => c.go('botMemory.room', { roomId })} />,
  'botMemory.room': (p, c) => <BotMemoryPage room={c.room} roomId={p.roomId} title={c.rooms.find((r) => r.id === p.roomId)?.title || ''} place={c.rooms.find((r) => r.id === p.roomId) || null} toast={c.toast} onBack={c.back} />,
  'settings.display': (p, c) => <DisplayPage theme={c.shared?.theme} onTheme={(t) => c.setShared('theme', t)} onBack={c.back} />,
  'settings.language': (p, c) => <LanguagePage language={c.shared?.language} onLanguage={(l) => c.setShared('language', l)} onBack={c.back} />,
  'settings.devices': (p, c) => <DevicesPage room={c.room} toast={c.toast} onBack={c.back} />,
  'settings.about': (p, c) => <AboutPage onBack={c.back} onWhatsNew={() => c.go('settings.whatsNew')} />,
  'settings.whatsNew': (p, c) => <WhatsNewPage onBack={c.back} />,
  'settings.feedback': (p, c) => <FeedbackPage room={c.room} toast={c.toast} onBack={c.back} />,
  // 앱 관리자 화면(Mac 설정 › 관리 묶음): 사용자 관리 · 개선 요청 · 신고 관리. 관리자가 아니면 서버가 거절하고, 줄도 보이지 않아요.
  'settings.users': (p, c) => <UsersAdminPage room={c.room} me={c.user} toast={c.toast} onBack={c.back} focus={p.focus || ''} onProfile={(person) => c.go('profile', { userId: person.id, person })} />,
  'settings.feedbackAdmin': (p, c) => <FeedbackAdminPage room={c.room} toast={c.toast} onBack={c.back} />,
  'settings.moderation': (p, c) => <ModerationPage room={c.room} onBack={c.back} />,
  'settings.reports': (p, c) => <ReportsPage room={c.room} onBack={c.back} />,
  'settings.blocked': (p, c) => <BlocksPage room={c.room} onBack={c.back} toast={c.toast} />,
  // 설정 › 에이전트 연결: 내 Mac 에서 연결한 에이전트(보기만). 폰에는 서비스 봇 화면이 없어요(결정 D2).
  'settings.agents': (p, c) => <AgentConnectionsPage room={c.room} onBack={c.back} onConsent={() => c.go('settings.aiPermissions')} />,
  'homeAi.chat': (p, c) => <SoloChat room={c.room} active={p.active} sKey={p.key} ai={p.ai} name={p.name} cwd={p.cwd} fromPush={!!p.push} me={c.me} toast={c.toast} onBack={c.back} onOpen={(r) => c.go('homeAi.chat', { key: r.key, ai: r.ai, name: r.name, cwd: r.cwd })} onAgent={(ref, scope) => c.go('agentDetail', { scope, ref })} />,
  // 보조 에이전트 상세(설계 agent-activity P4·D1): 대화 위로 밀어 들어가는 화면. scope: 그 대화 범위 · ref: 여는 값(@app/lib/agentPane.js)
  agentDetail: (p, c) => <AgentDetail room={c.room} scope={p.scope} agentRef={p.ref || {}} active={p.active} me={c.me} toast={c.toast} onBack={c.back} />,
  'channelAi.room': (p, c) => (
    <WorkspaceScreen room={c.room} roomId={p.roomId} decisionId={p.decisionId} active={p.active} onViewMessage={(id) => c.openRoom(p.roomId, { focusId: id })} roomTitle={c.rooms.find((r) => r.id === p.roomId)?.title || ''} place={c.rooms.find((r) => r.id === p.roomId) || null} me={c.user} toast={c.toast} onBack={c.back} onAgent={(ref, scope) => c.go('agentDetail', { scope, ref })} />
  ),
};

// 설정에서 들어간 안쪽 화면(계정·테마·폰 알림·봇·비밀번호·기기·회사·차단·내 신고·앱 정보 등)에도 아래 탭 막대를 남겨요(설정 탭이 선택된 채).
for (const name of Object.keys(ROUTES)) {
  if (name !== 'org' && !name.startsWith('settings.')) continue;
  const render = ROUTES[name];
  ROUTES[name] = (p, c) => <>{render(p, c)}<TabBar tab="settings" counts={c.counts} onTab={c.showTab} /></>;
}
