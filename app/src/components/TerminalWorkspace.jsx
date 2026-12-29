import { createContext, lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import '../terminal.css';
import { Confirm, LoadingText, Modal } from '../ui.jsx';
import { sessionKey, SESSION_SHORTCUTS } from '../lib/sessionKeys.js';
import { toggleReviewPane } from '../lib/review.js';
import { closeKeyAction } from '../lib/closeKey.js';
import { adjacentPane, deskCompact, deskFits, deskGeometry, splitThatFits } from '../lib/sessionGeometry.js';
import { sessionDesk } from '../lib/sessionDesk.js';
import { applyTerminalStatus, pruneTerminals, seeTerminals } from '../lib/terminalStatus.js';
import { roomKind, roomPlace } from '../../core/roomTerms.mjs';
import { terminalMode } from '../lib/homeAi.js';
import { useT } from '../lib/i18n.jsx';

const SessionSwitcher = lazy(() => import('../dialogs/SessionSwitcher.jsx'));

export function focusDeskInput() {
  requestAnimationFrame(() => {
    if (document.querySelector('[aria-modal="true"], [role="menu"]')) return;
    const view = document.querySelector('.desk-view[data-current="true"]:not([hidden]), .desk-empty[data-current="true"]');
    const target = view?.querySelector('.terminal-find-input') || view?.querySelector('.xterm-helper-textarea, textarea.composer-input:not(:disabled), .desk-choices button, .desk-pick-row, [data-terminal-reopen]');
    (target || view)?.focus({ preventScroll: true });
  });
}

/** 터미널 탭 닫기(×·⌘W): 명령이나 에이전트가 일하는 중이면 먼저 묻고, 쉬는 셸·끝난 것은 바로 닫아요(macOS 터미널과 같음). 일하는지 알 수 없으면 물어요.
 * closing: 내가 닫는 중인 터미널 · removed(id): 메인이 이미 닫은 터미널의 물음을 거둠 · ask: 그릴 확인 창 */
export function useCloseTerminal({ onToast }) {
  const { t } = useT();
  const closing = useRef(new Set());
  const checking = useRef(new Set());
  const [asking, setAsking] = useState(null);
  const end = async id => {
    if (closing.current.has(id)) return;
    closing.current.add(id);
    try { await window.room.terminalClose(id); }
    catch (e) { closing.current.delete(id); onToast(e.message, null, 'error'); }
  };
  const close = async id => {
    if (closing.current.has(id) || checking.current.has(id)) return;
    checking.current.add(id);
    const busy = await window.room.terminalBusy(id).catch(() => true);
    checking.current.delete(id);
    if (busy) setAsking(id);
    else await end(id);
  };
  const removed = useCallback(id => setAsking(cur => (cur === id ? null : cur)), []);
  const done = () => { setAsking(null); focusDeskInput(); };
  const ask = asking && <Confirm danger title={t('session.term.endAsk')} confirmLabel={t('session.term.end')} onClose={done} onConfirm={async () => { await end(asking); done(); }} />;
  return { closing, close, removed, ask };
}

export const TerminalContext = createContext(null);

// 터미널로 연 에이전트의 상태(OSC 7501, 메인이 터미널 출력에서 읽어 보냄): { 탭 id: 항목 } (lib/terminalStatus.js).
// App 이 들고(레일 배지도 셈) 작업 공간에 넘깁니다. 화면을 다시 불러오면 메인에 남은 상태를 한 번 읽습니다.
export function useTerminalStatus() {
  const [map, setMap] = useState({});
  useEffect(() => {
    let alive = true;
    const off = window.room.onTerminalStatus?.((p) => setMap((cur) => applyTerminalStatus(cur, p)));
    window.room.terminalStatuses?.().then((list) => {
      if (alive && Array.isArray(list)) setMap((cur) => list.reduce((acc, p) => (acc[p?.id] ? acc : applyTerminalStatus(acc, p)), cur));
    }).catch(() => {});
    return () => { alive = false; off?.(); };
  }, []);
  return [map, setMap];
}

// onChatCommand: 작업 화면이 보이지 않을 때(대화 보기) 같은 단축키를 대화 화면의 탭·분할에 넘깁니다. 처리했으면 true 를 돌려줍니다.
// termStatus·onTermStatus: 터미널 탭의 상태와 그 setter(useTerminalStatus). 보는 탭의 끝남 표시를 지우고 닫힌 탭의 상태를 버립니다.
// 한 작업 공간(lib/workspace.js): visible 은 에이전트 책상에 포커스가 있는지(단축키를 받음), shown 은 에이전트 책상이 화면에 보이는지
// (채팅 책상과 나란히 놓이면 포커스 없이도 보임, 기본값 visible). onActivate: 에이전트 책상의 칸을 누르면 포커스를 이쪽으로.
// 책상(Context)의 visible 은 보임(shown), active 는 포커스(visible)예요.
export default function TerminalWorkspace({ state, closed = [], dispatch, scope, visible, shown = visible, onActivate = null, onCollapse = null, onHome, onNextRequest, onNextUnread, onOpenAi, onToast, onChatCommand, covered = false, closeBlocked = false, termStatus = {}, onTermStatus = null, children }) {
  const { t } = useT();
  const [switching, setSwitching] = useState(false);
  const lastSwitchRefresh = useRef(0);
  const [help, setHelp] = useState(false);
  const [zoomedLayout, setZoomedLayout] = useState(null);
  const actions = useRef(null);
  const newTab = () => {
    const from = state.tabs.find(t => t.id === state.panes[state.activePane]);
    dispatch({ type: 'open', tab: { id: 'pick:' + crypto.randomUUID(), kind: 'new',
      scope: from?.kind === 'chat' ? from.id : from?.scope, fromTab: from?.kind === 'terminal' ? from.id : from?.fromTab } });
  };
  // how.preview: 목록에서 그냥 누름 → 미리보기 탭(U-060, lib/sessionDesk.js). pin(id): 미리보기 탭을 고정 탭으로.
  const openChat = (key, how = null) => dispatch({ type: 'open', tab: { id: key, kind: 'chat' }, ...(how?.preview ? { preview: true } : {}) });
  const pin = id => dispatch({ type: 'pin', id });
  const available = useRef(true);
  // 칸마다 최소 너비를 돌려주는 함수(SessionDesk 가 그릴 때 적음): ⌘⌥[·] 와 칸 옮기기가 화면에 그린 것과 같은 칸 크기로 계산하게 해요.
  const geometryOpts = useRef(null);
  const mostOf = useRef(null); // 창을 넓히거나 목록을 접으면 책상이 가질 수 있는 가장 큰 크기(SessionDesk 가 채움). 없으면(별도 창) 지금 크기
  const switchOpener = useRef(null);
  // replaceKey: 새 작업 시작 화면의 [기존 작업 열기] 카드로 열면 고른 작업이 그 시작 탭을 바꿔 끼워요([최근 작업 이어서] 카드와 같음). ⌘P·[작업으로 이동] 메뉴는 그대로 새 탭.
  const switchReplace = useRef(null);
  const showSwitcher = (how) => { switchOpener.current = document.activeElement; switchReplace.current = how?.replaceKey || null; setSwitching(true); };
  // 고르지 않고 닫으면 바꿔 끼울 시작 탭을 잊어요(다음에 고른 작업이 엉뚱하게 시작 탭을 닫지 않게).
  const closeSwitcher = () => { switchReplace.current = null; setSwitching(false); };
  useEffect(() => { available.current = true; return () => { available.current = false; }; }, []);
  const current = useRef(state);
  current.current = state;
  // agent: 터미널로 여는 에이전트의 { agent, folder }(Claude·Codex 는 mode 가 그 이름, 나머지는 'agent'). folder 가 없으면 메인이 앞 터미널의 폴더를 이어받거나 폴더 고르기 창을 띄웁니다.
  const open = useCallback(async (target, mode, fromTab, pane = state.activePane, ended = null, agent = null) => {
    const anchor = state.panes[pane];
    const replaceBlank = state.tabs.some(t => t.kind === 'new' && t.id === state.panes[pane]) ? state.panes[pane] : null;
    try {
      const folderTab = state.tabs.some(t => t.id === fromTab && t.kind === 'terminal') ? fromTab : undefined;
      const how = { ...(mode === 'agent' ? { agent: agent?.agent || ended?.agent } : {}), ...(typeof agent?.folder === 'string' ? { folder: agent.folder } : {}) };
      const tab = await window.room.terminalOpen({ scope: target ?? null, mode, fromTab: folderTab, expectedResumeKey: ended?.resumeKey, ...how });
      if (!tab?.id) return;
      const replacedId = ended?.id || replaceBlank;
      if (!available.current || (replacedId && !current.current.tabs.some(t => t.id === replacedId))) {
        if (!current.current.tabs.some(t => t.kind === 'terminal' && t.id === tab.id)) await window.room.terminalClose(tab.id);
        return;
      }
      const liveTab = { ...tab, kind: 'terminal' };
      if (replacedId) {
        dispatch({ type: 'replace', id: replacedId, tab: liveTab });
        // 끝난 터미널을 새 터미널로 바꿨으면 메인에 남은 앞 터미널의 기록을 정리합니다(이미 끝난 프로세스라 닫기만 함).
        if (ended?.kind === 'terminal') window.room.terminalClose(ended.id).catch(() => {});
      } else {
        // 폴더 선택 중 다른 칸이 닫히면 같은 탭이 있는 새 칸 번호를 사용합니다.
        const same = anchor ? current.current.panes.indexOf(anchor) : -1;
        const destination = same >= 0 ? same : !current.current.panes[pane] && pane < current.current.panes.length ? pane : current.current.activePane;
        dispatch({ type: 'open', tab: liveTab, pane: destination, replaceBlank });
      }
      onHome();
    } catch (err) {
      if (err.code !== 'cancelled') onToast(err.message, null, 'error');
    }
  }, [dispatch, onHome, onToast, state]);
  const { closing, close: closeTerminal, removed: terminalGone, ask: closeAsk } = useCloseTerminal({ onToast });
  const close = async id => {
    if (state.tabs.find(t => t.id === id)?.kind === 'terminal') return closeTerminal(id);
    dispatch({ type: 'close', id, remember: true });
  };
  useEffect(() => window.room.onTerminalRemoved(({ id, reason, roomName, dm = null }) => {
    terminalGone(id);
    // 채널이 삭제됐거나 나갔거나 접근을 잃어 메인이 닫은 터미널: 탭을 지우지 않고 끝난 탭으로 남기고 까닭을 알립니다.
    // (내가 닫던 탭이면 그대로 닫습니다.)
    if (reason === 'room_access' && !closing.current.has(id)) {
      const text = t('session.term.roomGone', { where: roomPlace(dm, roomName, '에'), title: roomName, kind: roomKind(dm) }); // hangul-ok: josa arg of the core helper
      dispatch({ type: 'end', id, note: text });
      onToast(text, null, 'note');
      return;
    }
    dispatch({ type: 'close', id, remember: closing.current.delete(id) });
  }), [dispatch, onToast, t, closing, terminalGone]);
  const latestClosed = useRef(closed);
  latestClosed.current = closed;
  const presses = useRef(0); // 아직 열지 않은 ⌘⇧T: 여는 동안 더 누른 것도 버리지 않고 이어서 하나씩 열어요
  const reopenClosed = async () => {
    presses.current += 1;
    if (presses.current > 1) return;
    const skip = new Set(); // 이번에 이미 열었거나 건너뛴 것(다시 읽지 않아요)
    try {
      for (; presses.current > 0; presses.current -= 1) if (!await reopenOne(skip)) break;
    } catch (e) {
      if (e.code !== 'cancelled') onToast(e.message, null, 'error');
    } finally { presses.current = 0; }
  };
  // → 더 열어 봐도 되는지
  const reopenOne = async (skip) => {
    let record = null, info = null, failed = null;
    for (const last of [...latestClosed.current].reverse()) {
      if (skip.has(last)) continue;
      let got = null, bad = null;
      try { got = last.tab.kind === 'chat' ? await window.room.soloInfo(last.tab.id) : null; } catch (e) { bad = e; }
      if (!available.current) return false;
      if (!latestClosed.current.includes(last)) continue; // 읽는 사이 다른 길로 열렸거나 지워짐
      skip.add(last);
      // 보관한 작업·정보를 읽지 못하는 작업은 건너뛰고 그 앞에 닫은 탭을 열어요. 기록은 남겨, 보관을 해제하면 다시 열 수 있어요
      if (bad) { failed ||= bad; continue; }
      if (got?.archived) continue;
      record = last; info = got;
      break;
    }
    if (!record) { if (failed) throw failed; onToast(t('session.term.noReopen'), null, 'note'); return false; }
    if (info) {
      // 폴더 문제(info.blocked)는 목록에서 누를 때처럼 그대로 열고, 대화 화면이 잠금 안내를 보입니다.
      // 채널 내 AI가 쓰는 대화: 목록에서 누를 때와 같이 그 채널의 내 AI 창으로 갑니다.
      if (info.channel && !info.channel.workspace) { dispatch({ type: 'close', id: record.tab.id, forget: true }); onOpenAi?.(info.channel.roomId); return false; }
      if (info.home && !info.homeOk) await window.room.soloAllowHome(record.tab.id);
    }
    if (!available.current) return false;
    if (!latestClosed.current.includes(record)) return true;
    dispatch({ type: 'restoreClosed', record });
    onHome();
    focusDeskInput();
    return true;
  };
  const active = state.panes[state.activePane];
  // 터미널 상태: 닫힌 탭의 것은 버리고, 지금 보이는 탭(또는 이어 열기 터미널의 세션을 대화 탭으로 보고 있으면 그 터미널)의 끝남 표시는 지웁니다(대화의 새 답변처럼).
  useEffect(() => { onTermStatus?.((cur) => pruneTerminals(cur, state.tabs.filter((t) => t.kind === 'terminal').map((t) => t.id))); }, [state.tabs, onTermStatus]);
  useEffect(() => {
    if (!shown || !onTermStatus) return;
    const onScreen = new Set(state.panes.filter(Boolean));
    const ids = state.tabs.filter((t) => t.kind === 'terminal' && (onScreen.has(t.id) || (t.resumeKey && onScreen.has(t.resumeKey)))).map((t) => t.id);
    onTermStatus((cur) => seeTerminals(cur, ids));
  }, [shown, state.panes, state.tabs, termStatus, onTermStatus]);
  // 메인의 알림(터미널 에이전트가 내 차례·끝남·멈춤)을 누르면 그 터미널 탭을 앞으로 가져옵니다.
  useEffect(() => window.room.onOpenTerminal?.(({ id } = {}) => {
    if (!current.current.tabs.some((t) => t.id === id)) return;
    dispatch({ type: 'select', id });
    onHome();
    focusDeskInput();
  }), [dispatch, onHome]);
  // 선택이나 배치가 바뀌면 확대를 끝냅니다. 키보드, 목록, 다른 창의 변경에 같은 기준을 적용합니다.
  const zoomedId = shown && zoomedLayout === state ? active : null;
  const exitZoom = () => setZoomedLayout(null);
  useEffect(() => { if (!shown || zoomedLayout !== state) setZoomedLayout(null); }, [shown, state, zoomedLayout]);
  const toggleZoom = () => {
    if (!visible || !active || state.panes.length < 2) return false;
    setZoomedLayout(zoomedId ? null : state);
    focusDeskInput();
    return true;
  };
  const run = command => {
    if (!command || document.querySelector('[aria-modal="true"], [role="menu"]')) return false;
    // ⌘⌥B: 지금 보이는 작업(에이전트 탭이면 고른 작업 탭, 대화 화면이면 그 채널의 작업 공간)의 변경 사항 창을 열고 닫아요(lib/review.js).
    if (command === 'review') { if (scope === null || scope === undefined || scope === '') return false; toggleReviewPane(scope); return true; }
    // 홈·서비스 봇 화면이 책상을 가렸으면 ⌘W 는 닫을 탭이 없는 화면과 같아요(가려진 탭을 말없이 닫거나 책상을 접지 않음)
    if (command === 'close' && covered) { if (!closeBlocked) void window.room.closeWindow(); return true; }
    // 대화 보기에서는 대화 탭·분할이 먼저 받습니다(⌘⇧T 도 닫은 대화 탭을 다시 엶).
    if (!visible && onChatCommand?.(command)) return true;
    if (command === 'reopen') { void reopenClosed(); return true; }
    if (command === 'switch') { showSwitcher(); return true; }
    if (command === 'next-unread') { void onNextUnread(); return true; }
    // 에이전트 화면이 아닌 화면(대화 등): 대화 화면(App 의 runChat)이 받지 않았으면 지금 보이는 화면에 닫을 탭이 없는 것이라
    // ⌘W 가 macOS 앱처럼 창을 닫습니다(떠 있는 창이 있으면 runChat·closeBlocked 가 막음, lib/closeKey.js). 에이전트 화면의 탭은 보이지 않으므로 따지지 않습니다.
    // 창을 닫으면 탭 배치만 저장돼 다시 열 때 돌아오고, 이 창이 연 터미널 프로세스는 끝납니다(electron/main.mjs closeOwnedTerminals).
    // 일하는 중인 터미널·쓰던 글은 빨간 닫기 단추와 같은 창 닫기 확인(window 'close')이 먼저 묻고, 쉬는 터미널은 묻지 않고 끝납니다.
    if (!visible) {
      if (command === 'close') { if (closeKeyAction({ overlay: closeBlocked }) === 'window') void window.room.closeWindow(); return true; }
      return false;
    }
    if (command === 'zoom') return toggleZoom();
    const { tabs, panes, activePane } = state;
    const index = tabs.findIndex(tab => tab.id === active);
    if (command === 'new') { newTab(); focusDeskInput(); }
    else if (command === 'close') {
      // 채팅 책상과 나란히 보이는 중(onCollapse)이면 닫을 탭이 없을 때 창 대신 이 책상을 접어요.
      const target = closeKeyAction({ overlay: closeBlocked, desk: state, work: !!onCollapse });
      if (target === 'collapse') onCollapse();
      else if (target === 'window') void window.room.closeWindow();
      else if (target === 'tab') void close(active).then(focusDeskInput);
      else if (panes.length > 1) { dispatch({ type: 'closePane' }); focusDeskInput(); }
    } else if (command === 'shell') {
      const tab = tabs[index];
      void open(tab?.kind === 'chat' ? tab.id : tab?.scope, 'shell', tab?.kind === 'terminal' ? tab.id : tab?.fromTab);
    } else if (command === 'next-request') onNextRequest();
    else if (command === 'help') setHelp(true);
    else if (command === 'rows' || command === 'columns') {
      if (splitDesk(command)) focusDeskInput();
    } else if (command === 'shrink' || command === 'grow' || command === 'equalize') {
      if (panes.length === 1) return false;
      const viewport = document.querySelector('[data-session-drop-zone]');
      if (!viewport) return false;
      const geometry = deskGeometry(state, viewport.clientWidth, viewport.clientHeight, geometryOpts.current?.(state));
      const leaf = geometry.panes[activePane].path;
      const path = leaf.slice(0, -1);
      const divider = geometry.dividers.find(d => d.path === path);
      const delta = command === 'grow' ? 0.04 : -0.04;
      const ratio = command === 'equalize' ? 0.5 : divider.ratio + (leaf.endsWith('0') ? delta : -delta);
      dispatch({ type: 'resize', path, ratio });
    } else if (command === 'unsplit') {
      dispatch({ type: 'unsplit' });
      focusDeskInput();
    } else if (command.startsWith('swap-') || ['left','right','up','down'].includes(command)) {
      const swap = command.startsWith('swap-');
      const direction = swap ? command.slice(5) : command;
      const viewport = document.querySelector('[data-session-drop-zone]');
      if (panes.length > 1 && viewport) {
        const geometry = deskGeometry(state, viewport.clientWidth, viewport.clientHeight, geometryOpts.current?.(state));
        const pane = adjacentPane(geometry.panes, activePane, direction);
        if (pane !== activePane && (!swap || active)) {
          if (swap) dispatch({ type: 'drop', id: active, source: 'tab', target: { pane, zone: 'center' } });
          else dispatch({ type: 'focus', pane });
          focusDeskInput();
        }
      }
    } else if (command === 'move-prev' || command === 'move-next') {
      const to = index + (command === 'move-prev' ? -1 : 1);
      if (index >= 0 && to >= 0 && to < tabs.length) {
        dispatch({ type: 'reorder', id: active, to });
        focusDeskInput();
      }
    } else {
      let next;
      if (command === 'next') next = (index + 1) % tabs.length;
      else if (command === 'previous') next = (index < 0 ? tabs.length - 1 : index + tabs.length - 1) % tabs.length;
      else if (/^tab[1-9]$/.test(command)) next = Number(command.slice(3)) - 1;
      if (tabs[next]) { dispatch({ type: 'select', id: tabs[next].id }); focusDeskInput(); }
    }
    return true;
  };
  actions.current = { run, summon: () => {
    if (document.querySelector('[aria-modal="true"], [role="menu"]')) return;
    const terminal = state.tabs.find(t => t.id === active && t.kind === 'terminal') || [...state.tabs].reverse().find(t => t.kind === 'terminal');
    if (terminal) { dispatch({ type: 'select', id: terminal.id }); onHome(); focusDeskInput(); }
    else void open(scope, 'shell');
  } };
  useEffect(() => {
    const key = e => {
      if (e.defaultPrevented || e.isComposing) return;
      const command = sessionKey(e);
      if (command) {
        if (e.repeat && !['next','previous','shrink','grow'].includes(command)) return;
        if (!actions.current.run(command)) return;
      } else if (e.ctrlKey && e.code === 'Backquote' && !e.altKey && !e.shiftKey && !e.metaKey && !e.repeat) actions.current.summon();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', key, true);
    const off = window.room.onMenu(cmd => { if (cmd === 'closeSessionTab') actions.current.run('close'); });
    return () => { window.removeEventListener('keydown', key, true); off(); };
  }, []);
  const roomFor = box => mostOf.current?.(box.clientWidth, box.clientHeight) || { width: box.clientWidth, height: box.clientHeight };
  // 이 동작 뒤에도 모든 칸이 책상 안에 들어가는지(칸마다 최소 너비 SessionDesk minsOf, 최소 높이). 창을 넓히거나 목록을 접으면 들어가는 것도 돼요
  // (놓은 뒤 창이 그만큼 넓어짐, App 의 fit). 책상이 아직 그려지지 않았으면 막지 않아요.
  function deskActionFits(from, action) {
    const box = document.querySelector('[data-session-drop-zone]');
    if (!box?.clientWidth || !box.clientHeight) return true;
    const next = sessionDesk(from, action);
    const { width, height } = roomFor(box);
    return deskFits(deskGeometry(next, width, height, geometryOpts.current?.(next)), width, height);
  }
  // 나누기(⌘D·⌘⇧D·메뉴): 좁은 칸이거나 좌우로 놓을 자리가 없으면 위아래로, 그것도 안 되면 나누지 않고 까닭을 알려요(칸이 화면 밖으로 밀리지 않게).
  function splitDesk(asked) {
    const box = document.querySelector('[data-session-drop-zone]');
    const direction = splitThatFits(asked === 'columns' && box && deskCompact(roomFor(box).width) ? 'rows' : asked, d => deskActionFits(state, { type: 'split', direction: d }));
    if (!direction) { onToast(t('misc.drag.full'), null, 'warning'); return false; }
    dispatch({ type: 'split', direction });
    return true;
  }
  async function chooseSession(choice, destination = 'current') {
    const original = current.current;
    const target = original.panes[original.activePane];
    const replace = switchReplace.current;
    switchReplace.current = null;
    setSwitching(false);
    let moved = false;
    try {
      if (!choice.tab && choice.row?.home && !choice.row.homeOk) await window.room.soloAllowHome(choice.id);
      if (!available.current) return;
      const state = current.current;
      const open = state.tabs.some(tab => tab.id === choice.id);
      if (!open && choice.tab) { onToast(t('session.term.tabClosed'), null, 'note'); return; }
      const pane = target ? state.panes.indexOf(target) : -1;
      const drop = { type: 'drop', id: choice.id, source: open ? 'tab' : 'list', target: { pane, zone: destination } };
      // 옆에 나눠 열 자리가 없으면 지금 칸에 여는 것과 같아요.
      const dropped = destination !== 'current' && pane >= 0 && target !== choice.id && deskActionFits(state, drop);
      if (dropped) {
        dispatch(drop);
      } else if (open) {
        dispatch({ type: 'select', id: choice.id });
      } else openChat(choice.id);
      // 카드로 연 창: 열거나 이미 열린 탭으로 옮긴 뒤 시작 탭을 닫아요(Home.jsx 시작 화면 onOpenKey 와 같은 순서). 칸 나누기(⌘↵)로 고르면 시작 탭은 그 칸에 남아요.
      if (!dropped && replace && replace !== choice.id && state.tabs.some(tab => tab.id === replace)) dispatch({ type: 'close', id: replace, forget: true });
      moved = true;
      onHome();
      focusDeskInput();
    } catch (e) {
      if (e.code !== 'cancelled') onToast(e.message, null, 'error');
    } finally {
      if (!moved && available.current && switchOpener.current?.isConnected) switchOpener.current.focus({ preventScroll: true });
    }
  }
  return <TerminalContext.Provider value={{
    nextUnread: onNextUnread, canReopen: closed.length > 0, reopenClosed,
    ...state, visible: shown, active: visible, activate: () => onActivate?.(), open, openChat, pin, close, newTab, termStatus, geometryOpts, mostOf,
    openNew: ai => dispatch({ type: 'platformStart', ai, id: 'pick:' + crypto.randomUUID() }),
    // 에이전트를 새 터미널 탭으로: folder 는 ''(기본 작업 폴더)·최근 폴더 경로·undefined(메인이 고르기 창을 띄움)
    openAgent: (agent, folder) => open(null, terminalMode(agent), null, state.activePane, null, { agent, folder }),
    resize: (ratio, path) => dispatch({ type: 'resize', ratio, path }),
    // 쓰는 중에 끝난 터미널이면 같은 폴더로 엽니다(fromTab). 다시 켠 뒤의 끝난 탭(ended)은 메인에 기록이 없어 채널·대화의 폴더를 따릅니다.
    // 에이전트 터미널은 같은 에이전트로 엽니다. 쓰는 중에 끝난 탭은 앞 터미널의 폴더를, 다시 켠 뒤의 탭은 폴더를 저장하지 않으므로 폴더 고르기 창을 거칩니다.
    reopen: tab => open(tab.scope, tab.mode, tab.kind === 'terminal' ? tab.id : null, state.panes.indexOf(tab.id), tab, tab.mode === 'agent' ? { agent: tab.agent } : null),
    showKeys: () => setHelp(true), showSwitcher, onToast,
    select: id => dispatch({ type: 'select', id }),
    focusPane: pane => dispatch({ type: 'focus', pane }),
    drop: (id, source, target) => {
      dispatch({ type: 'drop', id, source, target });
      focusDeskInput();
    },
    split: splitDesk,
    orient: direction => dispatch({ type: 'orient', direction }),
    unsplit: () => dispatch({ type: 'unsplit' }),
    zoomedId, toggleZoom, exitZoom,
    closeChat: id => dispatch({ type: 'close', id, forget: true }),
    renameChat: (id, name) => dispatch({ type: 'renameChat', id, name }),
    nameChat: (id, name) => dispatch({ type: 'nameChat', id, name }),
    reorder: (id, to) => dispatch({ type: 'reorder', id, to }),
    replaceChat: (id, key) => dispatch({ type: 'replace', id, tab: { id: key, kind: 'chat' } }),
  }}>{children}
    {closeAsk}
    {switching && <Suspense fallback={<Modal bare containFocus title={t('session.goTo')} onClose={closeSwitcher}><div className="palette-empty" role="status"><LoadingText text={t('session.loadingTasks')} /></div></Modal>}><SessionSwitcher tabs={state.tabs} active={visible ? active : null} anchor={active} lastRefresh={lastSwitchRefresh} onChoose={chooseSession} onClose={closeSwitcher} /></Suspense>}
    {help && visible && <Modal title={t('session.shortcutsTitle')} onClose={() => setHelp(false)}>
      <dl className="desk-key-list">{SESSION_SHORTCUTS.map(([keys,label]) => <div key={keys}><dt>{label}</dt><dd><kbd>{keys}</kbd></dd></div>)}</dl>
    </Modal>}
  </TerminalContext.Provider>;
}
