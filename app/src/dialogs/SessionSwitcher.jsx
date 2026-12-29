import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FailRow, Icon, IconButton, LoadFail, LoadingText, Modal } from '../ui.jsx';
import { useReread } from '../lib/useReread.js';
import { useT } from '../lib/i18n.jsx';
import { folderName } from '../lib/soloList.js';
import { PlatformIcon } from '../components/AgentIcon.jsx';
import { matchSessions, sessionChoices, switchDestination } from '../lib/sessionSwitcher.js';
import { layout, scrollFor, sliceRows, visibleRange } from '../lib/virtualList.js';

const ROW_HEIGHT = 60;
const EMPTY = { rows: [], errors: {}, home: '' };

export default function SessionSwitcher({ tabs, active, anchor, lastRefresh, onChoose, onClose }) {
  const { t } = useT();
  const [data, setData] = useState(EMPTY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const again = useReread();
  const [query, setQuery] = useState('');
  const [pointed, setPointed] = useState(null);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(360);
  const list = useRef(null);
  const listId = useId();

  useEffect(() => {
    let alive = true;
    async function read(cached) {
      const snapshot = await window.room.soloList(false, cached);
      if (!alive) return; // 겹쳐 읽어도 메인은 답할 때의 목록을 주므로 나중에 온 것이 새것
      setData(snapshot);
      setError(Object.values(snapshot.errors || {}).filter(Boolean).join(' · '));
      return snapshot;
    }
    const fail = e => { if (alive) setError(e.message); };
    const off = window.room.onSoloList(() => read(true).catch(fail));
    (async () => {
      const snapshot = await read(true);
      if (!alive) return;
      if (again.tick || !snapshot?.rows.length || Date.now() - lastRefresh.current > 60000) {
        setLoading(true);
        const fresh = await read(false);
        if (alive && fresh && !Object.values(fresh.errors || {}).some(Boolean)) lastRefresh.current = Date.now();
      }
    })().catch(fail).finally(() => { if (alive) { setLoading(false); again.done(); } });
    return () => { alive = false; off(); };
  }, [again.tick, lastRefresh]);

  const choices = useMemo(() => sessionChoices(tabs, data.rows), [tabs, data.rows]);
  const hits = useMemo(() => matchSessions(choices, query), [choices, query]);
  // 이름이 같은 폴더(이름 → 서로 다른 경로)
  const folders = useMemo(() => {
    const map = new Map();
    for (const { cwd } of choices) if (cwd) { const { name } = folderName(cwd); map.set(name, (map.get(name) || new Set()).add(cwd.replace(/\/+$/, ''))); }
    return map;
  }, [choices]);
  const selected = Math.max(0, hits.findIndex(c => c.id === pointed));
  const canSplit = !!anchor && !!hits.length && hits[selected].id !== anchor;
  const { offsets, total } = useMemo(() => layout(hits, () => ROW_HEIGHT), [hits]);
  const range = visibleRange(offsets, { top, height, overscan: ROW_HEIGHT * 2 });
  const { rows } = sliceRows(offsets, range, [selected]);
  useLayoutEffect(() => {
    const el = list.current;
    const measure = () => setHeight(el.clientHeight);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = list.current;
    el.scrollTop = scrollFor(offsets, selected, { top: el.scrollTop, height: el.clientHeight });
  }, [offsets, selected]);

  function keyDown(e) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.metaKey && !e.altKey && !e.ctrlKey && !e.shiftKey && e.code === 'KeyP') {
      e.preventDefault(); e.stopPropagation(); onClose(); return;
    }
    const destination = switchDestination(e.nativeEvent);
    if (destination) {
      e.preventDefault(); e.stopPropagation();
      if (!e.repeat && hits.length && (destination === 'current' || canSplit)) onChoose(hits[selected], destination);
      return;
    }
    if (e.metaKey || e.altKey || e.ctrlKey || !hits.length) return;
    const page = Math.max(1, Math.floor(height / ROW_HEIGHT));
    const delta = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page }[e.key];
    if (!delta) return;
    e.preventDefault();
    e.stopPropagation();
    const next = Math.abs(delta) === 1 ? (selected + delta + hits.length) % hits.length : Math.max(0, Math.min(hits.length - 1, selected + delta));
    setPointed(hits[next].id);
  }
  return <Modal bare containFocus title={t('settings.switcher.title')} size="session-switcher" onClose={onClose}>
    <div className="palette-input">
      <Icon.Search size={17} />
      <input data-autofocus role="combobox" aria-label={t('settings.switcher.title')} aria-expanded="true" aria-autocomplete="list" aria-controls={listId}
        aria-activedescendant={hits.length ? `${listId}-${selected}` : undefined} placeholder={t('settings.switcher.placeholder')}
        value={query} onChange={e => { setQuery(e.target.value); setPointed(null); }} onKeyDown={keyDown} />
      <IconButton label={t('common.close')} shortcut="Esc" onClick={onClose}><Icon.Close size={16} /></IconButton>
    </div>
    <div ref={list} id={listId} role="listbox" aria-label={t('settings.switcher.results')} className="switch-results" onScroll={e => setTop(e.currentTarget.scrollTop)}>
      <div className="switch-items" style={{ height: total }}>
        {rows.map(({ i }) => {
          const c = hits[i];
          const folder = folderName(c.cwd, data.home);
          // 줄에는 폴더 이름만, 같은 이름의 폴더가 또 있을 때만 전체 경로로 갈라요(그냥 연 터미널은 이름이 곧 폴더). 전체 경로는 말풍선에
          const detail = [c.engine, c.terminal && c.type !== c.engine && c.type, folders.get(folder.name)?.size > 1 ? folder.path : !(c.terminal && c.type === c.engine) && folder.name].filter(Boolean).join(' · ');
          const full = [c.engine, c.type !== c.engine && c.type, folder.path].filter(Boolean).join(' · ');
          return <button type="button" role="option" id={`${listId}-${i}`} key={c.id} aria-selected={i === selected} aria-setsize={hits.length} aria-posinset={i + 1}
            tabIndex={-1} className={`palette-item switch-item${i === selected ? ' on' : ''}`} style={{ top: offsets[i], height: ROW_HEIGHT }}
            onMouseDown={e => e.preventDefault()} onClick={() => onChoose(c)}>
            {c.terminal ? <Icon.Terminal size={16} /> : c.tab?.kind === 'new' ? <Icon.Plus size={16} /> : c.ai ? <PlatformIcon id={c.ai} label={c.engine} size={16} /> : <Icon.Chat size={16} />}
            <span className="palette-main"><span className="switch-title" title={c.title}>{c.title}</span><span className="palette-snippet" title={full}>{detail}</span></span>
            {c.row?.pinned && <span className="switch-pin" aria-label={t('settings.switcher.pinned')}><Icon.Pin size={13} /></span>}
            {c.index >= 0 && <span className="palette-meta">{c.id === active ? t('settings.switcher.currentTab') : t('settings.switcher.openTab')} {c.index + 1}</span>}
          </button>;
        })}
      </div>
    </div>
    {/* 목록이 아예 없으면 가운데 한 번만, 받은 작업이 있으면 그 아래 한 줄. 누르는 동안에도 찾기 칸이 초점을 지켜요. */}
    {!hits.length && !(error && !choices.length) && <div className="palette-empty" role="status">{loading ? <LoadingText text={t('settings.switcher.loading')} /> : query.trim() ? t('settings.switcher.noMatch', { query: query.trim() }) : t('settings.switcher.none')}</div>}
    {error && <div className="palette-fail" onMouseDown={e => e.preventDefault()}>{choices.length ? <FailRow local text={t('settings.switcher.someFailed')} onRetry={again.reread} /> : <LoadFail local onRetry={again.reread} />}</div>}
    <div className="palette-foot switch-foot">
      <button type="button" disabled={!canSplit} onClick={() => onChoose(hits[selected], 'right')}><kbd>⌘↵</kbd> {t('settings.switcher.openRight')}</button>
      <button type="button" disabled={!canSplit} onClick={() => onChoose(hits[selected], 'bottom')}><kbd>⌘⇧↵</kbd> {t('settings.switcher.openBelow')}</button>
    </div>
  </Modal>;
}
