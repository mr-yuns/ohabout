import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import TerminalFind from './TerminalFind.jsx';
import FilePreview from './FilePreview.jsx';
import { Icon, Menu, MenuItem } from '../ui.jsx';
import { t as tCore } from '../../core/i18n/index.mjs';
import { copyText } from '../lib/copy.js';
import { useT } from '../lib/i18n.jsx';
import { reopenLabel, shownLabel } from '../lib/sessionSwitcher.js';
import { terminalFiles } from '../lib/fileSource.js';
import { filesOf, findLinks, linkAt, linkRange, realLinks, wholeLine } from '../lib/terminalLinks.js';

// onExited: 쓰는 중에 프로세스가 끝나면 알림(탭 이름에 '종료됨') · onReopen: 끝난 뒤 같은 자리에서 같은 폴더로 새 터미널을 엽니다(이 탭을 새 터미널로 바꾸므로 앞 출력은 남지 않음)
export default function TerminalView({ tab, shown, focused, findRequest, onExited, onReopen, onToast }) {
  const { t } = useT();
  const host = useRef(null);
  const controls = useRef(null);
  const shouldFocus = useRef(false);
  shouldFocus.current = shown && focused;
  // 상태 글은 열쇠로 들고 있다가 그릴 때 번역해요(언어를 바꾸면 바로 따라감). raw: 메인이 준 글 그대로.
  const [status, setStatus] = useState({ key: 'session.term.opening' });
  const [ended, setEnded] = useState(false);
  const exitedRef = useRef(onExited);
  exitedRef.current = onExited;
  const [aboveBottom, setAboveBottom] = useState(false);
  const [openFind, setOpenFind] = useState(null);
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const lastRequest = useRef(null);
  // 오른쪽 클릭 메뉴({ x, y, sel, link, canClear })와 그 자리(메뉴의 기준점), 눌러 연 파일
  const [menu, setMenu] = useState(null);
  const [menuAt, setMenuAt] = useState(null);
  const [viewing, setViewing] = useState(null);
  const files = useMemo(() => terminalFiles(tab.id), [tab.id]);
  const openLink = useRef(null);
  openLink.current = ({ kind, target }) => {
    if (kind === 'url') window.room.openExternal(target);
    else setViewing({ id: target, name: target.replace(/:\d+$/, '').split('/').pop() });
  };
  const closeFind = useCallback(() => {
    const term = controls.current?.term;
    setOpenFind(null);
    if (shouldFocus.current) term?.focus();
  }, []);
  useLayoutEffect(() => {
    if (!findRequest || lastRequest.current === findRequest || !shown || !focused) return;
    lastRequest.current = findRequest;
    if (!openFind) {
      const selected = controls.current?.term.getSelection();
      if (selected && selected.length <= 256 && !/[\r\n]/.test(selected)) setQuery(selected);
    }
    setOpenFind(findRequest);
  }, [findRequest, shown, focused, openFind]);
  useEffect(() => {
    const id = tab.id;
    const api = window.room;
    Terminal.strings.promptLabel = tCore('session.term.prompt');
    Terminal.strings.tooMuchOutput = tCore('session.term.tooMuch');
    const term = new Terminal({
      cursorBlink: true, disableStdin: true, screenReaderMode: true, scrollback: 10000,
      fontFamily: 'SFMono-Regular, Menlo, monospace', fontSize: 13,
      theme: { background: '#15171a', foreground: '#ededed', cursor: '#fff', selectionBackground: '#365a80' },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current);
    let alive = true;
    let ready = false;
    let exited = false;
    let consumed = 0;
    const failed = err => {
      if (!alive) return;
      term.options.disableStdin = true;
      // 터미널 프로그램이 낸 영문 원문(posix_spawnp failed 등)은 그대로 보이지 않습니다.
      setStatus(err?.local === true || /[가-힣]/.test(err?.message || '') ? { raw: err.message } : { key: 'session.term.openFailed' }); // hangul-ok: legacy fallback (older Korean message; the local flag is checked first)
      setEnded(true); // 탭을 닫고 다시 열게 하지 않고 바로 [다시 열기]를 보여요
    };
    const resize = () => {
      if (!host.current?.clientWidth || !host.current?.clientHeight) return;
      fit.fit();
      if (ready && !exited) api.terminalResize(id, { cols: term.cols, rows: term.rows }).catch(failed);
    };
    // 주소·파일은 macOS 터미널·VS Code 처럼 ⌘ 를 누른 채 클릭하면 열려요. ⌘ 를 누른 동안만 밑줄과 손 모양을 보여요.
    let link = null; // 지금 가리키는 것
    const real = new Set(); // 폴더 안에 있다고 확인한 파일
    let command = false;
    const paint = () => { if (link?.decorations) { link.decorations.underline = command; link.decorations.pointerCursor = command; } };
    const watch = e => { if (command !== !!e.metaKey) { command = !!e.metaKey; paint(); } };
    const surface = host.current;
    const linkEvents = [[window, 'keydown'], [window, 'keyup'], [window, 'blur'], [surface, 'mousemove']];
    for (const [el, type] of linkEvents) el.addEventListener(type, watch, true);
    const links = term.registerLinkProvider({ provideLinks(row, done) {
      const { text, cells } = wholeLine(term.buffer.active, row - 1);
      const found = findLinks(text);
      const paths = filesOf(found);
      const give = ok => {
        paths.forEach((path, i) => (ok[i] ? real.add(path) : real.delete(path)));
        const list = realLinks(found, path => real.has(path)).map(f => ({
          range: linkRange(cells, f), text: f.target, kind: f.kind, target: f.target, decorations: { underline: false, pointerCursor: false },
          activate: e => { if (e.metaKey && e.button === 0) openLink.current(f); },
          hover() { link = this; queueMicrotask(paint); }, // xterm 은 hover 를 부른 뒤에 decorations 를 살아 있는 값으로 바꿔요
          leave() { if (link === this) link = null; },
        }));
        done(alive && list.length ? list : undefined);
      };
      if (!paths.length) give([]);
      else api.terminalFiles(id, paths).then(give, () => give([]));
    } });
    // 프로그램이 글에 단 링크(OSC 8): 보이는 글과 주소가 다를 수 있어 가리키면 주소를 보여요
    term.options.linkHandler = {
      activate: (e, uri) => { if (e.metaKey && e.button === 0 && /^https?:\/\//i.test(uri)) openLink.current({ kind: 'url', target: uri }); },
      hover: (_e, uri) => { surface.title = uri; link = /^https?:\/\//i.test(uri) ? { kind: 'url', target: uri } : null; },
      leave: () => { surface.removeAttribute('title'); link = null; },
    };
    controls.current = { term, resize, focus: () => term.focus(), link: e => {
      if (link) return link;
      // xterm 은 마우스가 다른 칸으로 옮겨 가야 링크를 다시 알려 줘요(메뉴를 닫고 그 자리를 또 누르거나 창 크기가 바뀐 뒤)
      const box = term.element?.querySelector('.xterm-screen')?.getBoundingClientRect();
      if (!box?.width || !box.height) return null;
      const buffer = term.buffer.active;
      return linkAt(buffer, buffer.viewportY + Math.floor((e.clientY - box.top) / (box.height / term.rows)), Math.floor((e.clientX - box.left) / (box.width / term.cols)) + 1, path => real.has(path));
    } };
    const offData = api.onTerminalData(event => {
      if (event.id !== id) return;
      term.write(event.data, () => {
        consumed += event.data.length;
        if (alive && consumed >= 32768) {
          api.terminalConsumed(id, consumed).catch(failed);
          consumed = 0;
        }
      });
    });
    const offExit = api.onTerminalExit(event => {
      if (event.id !== id) return;
      exited = true;
      term.options.disableStdin = true;
      setStatus(event.signal ? { key: 'session.term.signalExit', params: { signal: event.signal } } : { key: 'session.term.exited', params: { code: event.code } });
      setEnded(true);
      exitedRef.current?.(id);
    });
    const input = term.onData(text => {
      for (let i = 0; i < text.length;) {
        let end = Math.min(i + 65536, text.length);
        if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
        api.terminalWrite(id, text.slice(i, end)).catch(failed);
        i = end;
      }
    });
    let scrolled = false;
    const updateScroll = () => {
      const buffer = term.buffer.active;
      const above = buffer.type === 'normal' && buffer.viewportY < buffer.baseY;
      if (above !== scrolled) { scrolled = above; setAboveBottom(above); }
    };
    const scrollEvents = [term.onScroll(updateScroll), term.onResize(updateScroll), term.buffer.onBufferChange(updateScroll)];
    const observer = new ResizeObserver(resize);
    observer.observe(host.current);
    // 개발 환경의 effect 재마운트에서 첫 구독이 사라지기 전에 PTY를 열지 않습니다.
    queueMicrotask(async () => {
      if (!alive) return;
      try {
        resize();
        await api.terminalReady(id, { cols: term.cols, rows: term.rows });
        if (!alive || exited) return;
        ready = true;
        term.options.disableStdin = false;
        setStatus(null);
        resize();
        if (host.current?.clientWidth && shouldFocus.current && !document.querySelector('[role="dialog"], [role="menu"]') && !host.current.parentElement.querySelector('.terminal-find')) term.focus();
      } catch (e) { failed(e); }
    });
    return () => {
      alive = false;
      controls.current = null;
      observer.disconnect();
      links.dispose();
      for (const [el, type] of linkEvents) el.removeEventListener(type, watch, true);
      scrollEvents.forEach(subscription => subscription.dispose());
      input.dispose(); offData(); offExit(); term.dispose();
    };
  }, [tab.id]);
  useLayoutEffect(() => {
    if (shown) controls.current?.resize();
  }, [shown]);
  useLayoutEffect(() => {
    if (shown && focused && !document.activeElement?.closest('[role=tablist], [role=menu], [role=dialog], .session-desk-toolbar, .terminal-find')) controls.current?.focus();
  }, [shown, focused]);
  function scrollKey(e) {
    const term = controls.current?.term;
    if (!term || !focused || e.nativeEvent.isComposing || e.keyCode === 229 || !e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    if (!term.element?.contains(e.target) || term.buffer.active.type !== 'normal') return;
    if (e.code === 'ArrowUp' || e.code === 'Home') term.scrollToTop();
    else if (e.code === 'ArrowDown' || e.code === 'End') term.scrollToBottom();
    else return;
    e.preventDefault(); e.stopPropagation();
  }
  // 오른쪽 클릭: macOS 터미널과 같은 복사·붙여넣기·비우기(주소·파일 위면 열기도). xterm 이 먼저 가리킨 낱말을 골라 둬요
  function openMenu(e) {
    const { term, link } = controls.current || {};
    if (!term) return;
    e.preventDefault();
    const at = link(e);
    document.activeElement?.blur?.(); // 메뉴가 열린 동안 누른 글쇠(Esc·↑↓)가 셸로 가지 않게
    setMenu({ x: e.clientX, y: e.clientY, sel: term.getSelection(), link: at && { kind: at.kind, target: at.target }, canClear: term.buffer.active.type === 'normal' });
  }
  const closeMenu = useCallback(() => { setMenu(null); setMenuAt(null); controls.current?.focus(); }, []);
  const pick = fn => {
    closeMenu();
    fn();
  };
  return <div className="terminal-view" id={`native-session-${tab.id}`} hidden={!shown} onKeyDownCapture={scrollKey}>
    {openFind && controls.current && <TerminalFind term={controls.current.term} active={shown && focused} request={openFind} query={query} onQuery={setQuery}
      caseSensitive={caseSensitive} onCase={setCaseSensitive} onClose={closeFind} />}
    <div ref={host} className="terminal-surface" aria-label={t('session.term.surface', { label: shownLabel(tab) })} onContextMenu={openMenu} />
    {menu && createPortal(<span ref={setMenuAt} className="ctx-anchor" aria-hidden="true" style={{ position: 'fixed', left: menu.x, top: menu.y, width: 0, height: 0 }} />, document.body)}
    {menu && menuAt && shown && <Menu anchor={menuAt} width={190} label={t('session.term.menu')} onClose={closeMenu}>
      {menu.link && <><MenuItem onClick={() => pick(() => openLink.current(menu.link))}>{t(menu.link.kind === 'url' ? 'session.term.openLink' : 'session.term.openFile')}</MenuItem><div className="menu-sep" role="separator" /></>}
      <MenuItem hint="⌘C" disabled={!menu.sel} onClick={() => pick(() => copyText(menu.sel).then((ok) => { if (!ok) onToast?.(t('ai.task.copyFailed'), null, 'error'); }))}>{t('session.term.copy')}</MenuItem>
      <MenuItem hint="⌘V" disabled={!!status} onClick={() => pick(() => window.room.terminalPaste(tab.id))}>{t('session.term.paste')}</MenuItem>
      <div className="menu-sep" role="separator" />
      <MenuItem disabled={!menu.canClear} onClick={() => pick(() => controls.current?.term.clear())}>{t('session.term.clear')}</MenuItem>
    </Menu>}
    {viewing && <FilePreview file={viewing} source={files} onClose={() => setViewing(null)} onToast={onToast} />}
    {aboveBottom && <button type="button" className="terminal-bottom" title={t('session.term.toLatestTitle')} onClick={() => {
      controls.current?.term.scrollToBottom(); controls.current?.focus();
    }}><Icon.Down size={13} />{t('session.term.latest')}</button>}
    {status && <div className="terminal-state" role="status">{status.raw ?? t(status.key, status.params)}
      {ended && onReopen && <button type="button" className="btn sm terminal-reopen" data-terminal-reopen onClick={onReopen}>{reopenLabel(tab)}</button>}
    </div>}
  </div>;
}
