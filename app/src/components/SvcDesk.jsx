import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import '../chatDesk.css';
import { Icon, IconButton, Menu, MenuItem } from '../ui.jsx';
import { ErrorBoundary } from '../ErrorBoundary.jsx';
import { SvcAvatar, SvcGlyph } from './ServiceBotParts.jsx';
import { SVC_MAX_PANES, svcDropPreview, svcDropZone, svcGeometry, svcLeaves } from '../lib/svcDesk.js';
import { splitRatio } from '../lib/sessionTree.js';
import { deskBox, deskCompact } from '../lib/sessionGeometry.js';
import { useSessionDrag } from '../lib/useSessionDrag.js';
import { useArrivals } from '../lib/arrivals.js';
import { useFlip } from '../lib/listMotion.js';
import { useSlideThumb } from '../lib/slideThumb.js';
import { watchEdgeFade } from '../lib/edgeFade.js';
import { useT } from '../lib/i18n.jsx';

// 서비스 봇 화면의 탭 책상: 봇 하나가 탭 하나, 칸은 최대 3개. 왼쪽 목록의 줄이나 탭을 끌어 탭 줄·가장자리·가운데에 놓습니다
// (채널 책상 ChatDesk 와 같은 훅·미리보기·놓을 자리 표시를 씁니다). 칸마다 그 봇의 자세히 화면(renderBot)이 실제로 그려져요.
const svcDrag = (source) => source.dataset.dragKind === 'svcbot';

export default function SvcDesk({ desk, act, appRef, botOf, renderBot, emptyBody }) {
  const { t } = useT();
  const leaves = svcLeaves(desk);
  const split = leaves.length > 1;
  const content = useRef(null);
  const [size, setSize] = useState({ width: 1, height: 1 });
  const [dragResize, setDragResize] = useState(null);
  const [menu, setMenu] = useState(null); // { anchor, pid }
  useLayoutEffect(() => {
    const el = content.current;
    if (!el) return undefined;
    const measure = (entries) => { // 소수 px 칸에서 캔버스가 넘쳐 스크롤 막대가 깜빡이지 않게(lib/sessionGeometry.js deskBox)
      const { width, height } = deskBox(el, entries?.[entries.length - 1]);
      if (width && height) setSize((cur) => (cur.width === width && cur.height === height ? cur : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const compact = deskCompact(size.width);
  const geometry = useMemo(() => svcGeometry(desk, size.width, size.height, { compact, resize: dragResize }), [desk, size, compact, dragResize]);
  const focusIndex = leaves.indexOf(desk.focus);
  const parentPath = geometry.panes[focusIndex]?.path.slice(0, -1);
  const parent = geometry.dividers.find((d) => d.path === parentPath);
  const tabArrival = useArrivals(leaves.flatMap((pid) => desk.panes[pid].tabs.map((id) => `${pid}:${id}`)), true);
  useFlip(content, '.desk-tab-group[data-flip]', 'data-flip', undefined, true);
  useSlideThumb(content, { box: '.chat-tabs', item: '.desk-tab-group.current', variant: 'pill' });
  // 칸마다 보이는 탭이 탭 줄 밖에 있으면 그 줄만 가로로 굴려 보이게 합니다.
  useLayoutEffect(() => {
    for (const bar of content.current?.querySelectorAll('.chat-tabs') || []) {
      const group = bar.querySelector('[role="tab"][aria-selected="true"]')?.closest('.desk-tab-group');
      if (!group) continue;
      const pad = 16;
      if (group.offsetLeft - pad < bar.scrollLeft) bar.scrollLeft = Math.max(0, group.offsetLeft - pad);
      else if (group.offsetLeft + group.offsetWidth + pad > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = group.offsetLeft + group.offsetWidth + pad - bar.clientWidth;
    }
  }, [desk, size.width]);

  const dragDesk = useMemo(() => ({ ...desk, visible: true, zoomedId: null, exitZoom: () => {} }), [desk]);
  useSessionDrag({
    rootRef: appRef, desk: dragDesk, zone: '[data-svc-drop-zone]', geometry: svcGeometry, accepts: svcDrag, anyTabBar: true, zoneOf: svcDropZone,
    preview: (state, id, type, target, width, height) => svcDropPreview(state, Number(id), target, width, height),
    onDrop: (id, source, target) => act({ type: 'drop', room: Number(id), target }),
    onReorder: (id, to, bar) => act({ type: 'drop', room: Number(id), target: { pane: Number(bar?.dataset.pane), zone: 'center', index: to } }),
  });

  const pointerRatio = (e, divider) => {
    const box = e.currentTarget.parentElement.getBoundingClientRect();
    const horizontal = divider.direction === 'columns';
    const distance = horizontal ? e.clientX - box.left - divider.bounds.x : e.clientY - box.top - divider.bounds.y;
    const gap = horizontal ? divider.width : divider.height;
    const span = horizontal ? divider.bounds.width : divider.bounds.height;
    return splitRatio((distance - gap / 2) / Math.max(1, span - gap));
  };
  const tabKey = (e, pid, i) => {
    const tabs = desk.panes[pid].tabs;
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      act({ type: 'close', room: tabs[i] });
      return;
    }
    const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const id = tabs[(next + tabs.length) % tabs.length];
    act({ type: 'select', pane: pid, room: id });
    requestAnimationFrame(() => document.getElementById(`svc-tab-${id}`)?.focus());
  };
  const full = leaves.length >= SVC_MAX_PANES;

  return (
    <section className="svc-desk" aria-label={t('misc.svc.aria')}>
      <div className="desk-content chat-desk-content" ref={content} data-svc-drop-zone>
        <div className="desk-canvas" data-desk-canvas style={{ width: geometry.width, height: geometry.height }}>
          {leaves.map((pid, index) => {
            const rect = geometry.panes[index];
            if (!rect) return null;
            const pane = desk.panes[pid];
            const focused = pid === desk.focus;
            return (
              <div key={pid} className={`chat-pane svc-pane${focused && split ? ' focused' : ''}`} data-chat-pane={index} data-current={focused}
                data-top={rect.y === 0 || undefined} data-corner={(rect.x === 0 && rect.y === 0) || undefined}
                style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
                onPointerDownCapture={(e) => { if (pid !== desk.focus && !e.target.closest?.('[data-pane-keep]')) act({ type: 'focus', pane: pid }); }}>
                <div className="chat-pane-main">
                  <div className="chat-tabbar">
                    <div ref={watchEdgeFade} className="chat-tabs" role="tablist" aria-label={split ? t('chat.desk.tabsOf', { n: index + 1 }) : t('chat.desk.tabs')} data-tab-drop-zone data-pane={index}>
                      {pane.tabs.map((id, i) => {
                        const bot = botOf(id);
                        const name = bot?.name || t('misc.svc.bot');
                        const shown = pane.active === id;
                        return (
                          <div key={id} role="presentation" className={`desk-tab-group chat-tab${shown && focused ? ' current' : shown ? ' displayed' : ''}${pane.preview === id ? ' preview' : ''}${tabArrival(`${pid}:${id}`) ? ' tab-enter' : ''}`} data-flip={`${pid}:${id}`}>
                            <button type="button" role="tab" id={`svc-tab-${id}`} aria-selected={shown} data-drag-source="tab" data-drag-kind="svcbot" data-drag-id={id} data-drag-label={name} title={name}
                              tabIndex={shown || (pane.active == null && i === 0) ? 0 : -1}
                              onClick={() => act({ type: 'select', pane: pid, room: id })} onDoubleClick={pane.preview === id ? () => act({ type: 'pin', room: id }) : undefined} onKeyDown={(e) => tabKey(e, pid, i)}>
                              {bot ? <SvcAvatar bot={bot} size={16} /> : <SvcGlyph size={16} />}
                              <span className="desk-tab-name">{name}</span>
                            </button>
                            <IconButton label={t('chat.desk.closeTab', { name })} tabIndex={-1} onClick={() => act({ type: 'close', room: id })}><Icon.Close size={12} /></IconButton>
                          </div>
                        );
                      })}
                    </div>
                    <IconButton label={split ? t('chat.desk.changeSplit') : t('chat.desk.split')} aria-haspopup="menu" aria-expanded={menu?.pid === pid} onClick={(e) => setMenu({ anchor: e.currentTarget, pid })}><Icon.Split size={16} /></IconButton>
                  </div>
                  <div className="chat-pane-body">
                    <ErrorBoundary where="svc-pane" resetKey={`${pid}:${pane.active}`}>
                      {pane.active == null
                        ? (split ? <div className="desk-empty chat-blank"><h2>{t('misc.svc.blank')}</h2><p className="hint">{t('misc.svc.blankHint')}</p></div> : emptyBody)
                        : renderBot(pane.active, pid, focused)}
                    </ErrorBoundary>
                  </div>
                </div>
              </div>
            );
          })}
          {geometry.dividers.map((divider) => (
            <div key={`divider-${divider.path}`} data-desk-branch={divider.path} className={`desk-divider ${divider.direction === 'columns' ? 'cols' : 'rows'}`} role="separator" tabIndex={0}
              style={{ left: divider.x, top: divider.y, width: divider.width, height: divider.height }}
              aria-label={t('chat.desk.resize')} aria-orientation={divider.direction === 'columns' ? 'vertical' : 'horizontal'}
              aria-valuemin={Math.round(divider.minRatio * 100)} aria-valuemax={Math.round(divider.maxRatio * 100)} aria-valuenow={Math.round(divider.ratio * 100)}
              onDoubleClick={() => act({ type: 'resize', ratio: 0.5, path: divider.path })} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault(); }}
              onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) setDragResize({ path: divider.path, ratio: pointerRatio(e, divider) }); }}
              onPointerUp={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) { act({ type: 'resize', ratio: pointerRatio(e, divider), path: divider.path }); e.currentTarget.releasePointerCapture(e.pointerId); } setDragResize(null); }}
              onPointerCancel={() => setDragResize(null)} onLostPointerCapture={() => setDragResize(null)}
              onKeyDown={(e) => {
                const delta = { ArrowLeft: -0.04, ArrowRight: 0.04, ArrowUp: -0.04, ArrowDown: 0.04 }[e.key];
                if (!delta || (divider.direction === 'columns' ? !['ArrowLeft', 'ArrowRight'].includes(e.key) : !['ArrowUp', 'ArrowDown'].includes(e.key))) return;
                e.preventDefault();
                act({ type: 'resize', ratio: divider.ratio + delta, path: divider.path });
              }} />
          ))}
        </div>
      </div>
      {menu && (
        <Menu anchor={menu.anchor} align="right" width={210} onClose={() => setMenu(null)}>
          <MenuItem disabled={compact || full} onClick={() => { setMenu(null); act({ type: 'split', direction: 'columns', pane: menu.pid }); }}>{t('chat.desk.splitCols')}</MenuItem>
          <MenuItem disabled={full} onClick={() => { setMenu(null); act({ type: 'split', direction: 'rows', pane: menu.pid }); }}>{t('chat.desk.splitRows')}</MenuItem>
          {parent && !compact && menu.pid === desk.focus && (
            <MenuItem onClick={() => { setMenu(null); act({ type: 'orient', direction: parent.direction === 'rows' ? 'columns' : 'rows' }); }}>
              {parent.direction === 'rows' ? t('chat.desk.toCols') : t('chat.desk.toRows')}
            </MenuItem>
          )}
          {split && <MenuItem onClick={() => { setMenu(null); if (parent) act({ type: 'resize', ratio: 0.5, path: parent.path }); }}>{t('chat.desk.equal')}</MenuItem>}
          {split && <MenuItem onClick={() => { setMenu(null); act({ type: 'unsplit', pane: menu.pid }); }}>{t('chat.desk.unsplit')}</MenuItem>}
        </Menu>
      )}
    </section>
  );
}
