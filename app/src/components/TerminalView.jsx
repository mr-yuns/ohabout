import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import TerminalFind from './TerminalFind.jsx';
import { Icon } from '../ui.jsx';
import { t as tCore } from '../../core/i18n/index.mjs';
import { useT } from '../lib/i18n.jsx';

// onExited: 쓰는 중에 프로세스가 끝나면 알림(탭 이름에 '종료됨') · onReopen: 끝난 뒤 같은 자리에서 같은 폴더로 새 터미널을 엽니다(이 탭을 새 터미널로 바꾸므로 앞 출력은 남지 않음)
export default function TerminalView({ tab, shown, focused, findRequest, onExited, onReopen }) {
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
    };
    const resize = () => {
      if (!host.current?.clientWidth || !host.current?.clientHeight) return;
      fit.fit();
      if (ready && !exited) api.terminalResize(id, { cols: term.cols, rows: term.rows }).catch(failed);
    };
    controls.current = { term, resize, focus: () => term.focus() };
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
  return <div className="terminal-view" id={`native-session-${tab.id}`} hidden={!shown} onKeyDownCapture={scrollKey}>
    {openFind && controls.current && <TerminalFind term={controls.current.term} active={shown && focused} request={openFind} query={query} onQuery={setQuery}
      caseSensitive={caseSensitive} onCase={setCaseSensitive} onClose={closeFind} />}
    <div ref={host} className="terminal-surface" aria-label={t('session.term.surface', { label: tab.label })} />
    {aboveBottom && <button type="button" className="terminal-bottom" title={t('session.term.toLatestTitle')} onClick={() => {
      controls.current?.term.scrollToBottom(); controls.current?.focus();
    }}><Icon.Down size={13} />{t('session.term.latest')}</button>}
    {status && <div className="terminal-state" role="status">{status.raw ?? t(status.key, status.params)}
      {ended && onReopen && <button type="button" className="btn sm terminal-reopen" data-terminal-reopen onClick={onReopen}>{tab.mode === 'resume' ? t('session.term.resume', { label: tab.label }) : t('session.term.reopen', { label: tab.label })}</button>}
    </div>}
  </div>;
}
