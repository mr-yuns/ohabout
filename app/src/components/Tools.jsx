// 도구(마켓플레이스) 화면(Mac): 막대의 [도구] → 둘째 칸(둘러보기 · 내 도구 · 분류 · 마켓플레이스)과 본문. 확정 시안 market2(2026-12-31).
// 보는 곳(view)은 App 이 쥐고 있어 다른 화면에 다녀와도 그대로예요. 굴린 자리와 그려 둔 줄 수는 memory 가 기억해요. 자료는 lib/tools.js.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Confirm, FailRow, Icon, IconButton, LiquidSeg, LoadFail, Menu, MenuItem, MoreRow, Toggle } from '../ui.jsx';
import ListHead from './ListHead.jsx';
import AgentIcon from './AgentIcon.jsx';
import { AddMark, StageAdd, StageDots, ToolAgents, ToolLogo, ToolScene, ToolSkeleton } from './ToolsParts.jsx';
import { CommandDialog, CompanyDialog, ConnectDialog, FieldsDialog, FoundDialog, LinkDialog, MarketDialog, PairDialog } from './ToolsDialogs.jsx';
import { CATEGORIES, FOLDER, KINDS, TOOLS_HOME, filterItems, groupMine, macTools, shareBusy, toolActs, toolBad, toolLine, useLogos, useToolState } from '../lib/tools.js';
import { useStage } from '../lib/stageTrack.js';
import { useGrow, useRemoteSearch } from '../lib/toolsHooks.js';
import { PAIRS, PICKS, PICKS_HOME, STAGE, pickScene, pickText } from '../../core/toolPicks.mjs';
import { useT } from '../lib/i18n.jsx';
import { useBusyHold } from '../lib/busyBar.js';

const placeOf = (v) => JSON.stringify([v.page, v.category, v.market, v.kind, v.q, v.all, v.key]);
const memory = new Map(); // 자리 → { top: 굴린 자리, rows: 그려 둔 줄 수 }
const CATEGORY_ICON = { dev: 'Code', design: 'Pen', productivity: 'Calendar', chat: 'Chat', data: 'Database', security: 'Lock' };

const marketName = (m, t) => (m.kind === 'company' ? t('tools.company') : m.name || m.url);
const MarketMark = ({ market }) => (market.kind === 'claude' ? <AgentIcon icon="claude" size={17} /> : market.kind === 'openai' ? <AgentIcon icon="openai" size={17} /> : market.kind === 'company' ? <Icon.People size={17} sw={1.5} /> : market.kind === 'registry' ? <Icon.Link size={17} sw={1.5} /> : <Icon.Branch size={17} sw={1.5} />);

/** 추가하고 그 상태에 맞는 일을 하는 손 하나(둘러보기·상세·내 도구·창이 함께 써요) */
function useDoer(store, toast) {
  const { t } = useT();
  const [dialog, setDialog] = useState(null); // { type, tool? … }
  const doer = useMemo(() => {
    const fail = (e) => { if (e?.code !== 'cancelled') toast(e?.message || t('tools.failed'), null, 'error'); };
    const next = (what, tool) => { if (tool && (what === 'login' || what === 'fields')) setDialog((now) => now || { type: what, tool }); }; // 보고 있던 창은 바꾸지 않아요
    const run = (what, id, ...args) => store.run(what, id, ...args).catch(fail);
    return {
      open: setDialog,
      next,
      async add(item, { market = '', quiet = false } = {}) {
        try {
          const r = await store.add(item.key, market);
          if (r && !quiet) next(r.next, r.tool);
        } catch (e) { fail(e); }
      },
      act(tool, act) {
        if (act === 'login' || act === 'fields') setDialog({ type: act, tool });
        else if (act === 'update' || act === 'retry') void run(act, tool.id);
      },
      setOn: (tool, on) => run('setOn', tool.id, on),
      remove: (tool) => setDialog({ type: 'remove', tool }),
      logout: (tool) => run('logout', tool.id),
      async folder() { try { const r = await store.addDirect({ how: 'folder' }); if (r) next(r.next, r.tools?.[0]); return r; } catch (e) { fail(e); return null; } },
      fail,
    };
  }, [store, toast, t]);
  return { doer, dialog, setDialog };
}

/** 둘째 칸 */
function Side({ view, go, catalog, mineCount, onAddMarket, onRemoveMarket, hidden, float, resize }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const rows = [...(catalog?.markets || [])].sort((a, b) => (b.kind === 'company') - (a.kind === 'company'));
  const item = (on, icon, label, to, more = {}) => (
    <button type="button" className={`tools-nv${on ? ' on' : ''}`} aria-current={on ? 'page' : undefined} onClick={() => go(to)} {...more.props}>{icon}<span title={label}>{label}</span>{more.n > 0 && <em>{more.n}</em>}</button>
  );
  const browsing = view.page === 'browse' && !view.category && !view.market;
  return (
    <aside className="sidebar tools-side" data-list={hidden ? 'closed' : 'open'} data-float={float || undefined} hidden={hidden || undefined} aria-label={t('tools.title')}>
      <ListHead title={t('tools.title')} label={t('tools.title')} />
      <nav className="tools-nav" aria-label={t('tools.title')}>
        {item(browsing, <Icon.Shop size={17} sw={1.5} />, t('tools.browse'), { page: 'browse' })}
        {item(view.page === 'mine', <Icon.Box size={17} sw={1.5} />, t('tools.mine'), { page: 'mine' }, { n: mineCount })}
        <h3>{t('tools.category')}</h3>
        {CATEGORIES.map((c) => { const Glyph = Icon[CATEGORY_ICON[c]]; return <React.Fragment key={c}>{item(view.page === 'browse' && view.category === c, <Glyph size={17} sw={1.5} />, t(`tools.categories.${c}`), { page: 'browse', category: c })}</React.Fragment>; })}
        <h3>{t('tools.market')}<IconButton label={t('tools.marketAdd.title')} onClick={onAddMarket}><Icon.Plus size={14} /></IconButton></h3>
        {rows.map((m) => {
          const open = (el) => m.own && setMenu({ anchor: el, market: m });
          return <React.Fragment key={m.id}>{item(view.page === 'browse' && view.market === m.id, <MarketMark market={m} />, marketName(m, t), { page: 'browse', market: m.id }, { props: {
            onContextMenu: (e) => { e.preventDefault(); open(e.currentTarget); },
            onKeyDown: (e) => { if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); open(e.currentTarget); } },
          } })}</React.Fragment>;
        })}
      </nav>
      {resize}
      {menu && <Menu anchor={menu.anchor} width={200} label={marketName(menu.market, t)} onClose={() => setMenu(null)}><MenuItem danger icon={<Icon.Trash size={14} />} onClick={() => { setMenu(null); onRemoveMarket(menu.market); }}>{t('tools.marketAdd.remove')}</MenuItem></Menu>}
    </aside>
  );
}

function Find({ value, onChange, placeholder }) {
  const { t } = useT();
  const input = useRef(null);
  return (
    <label className="tools-find">
      <Icon.Search size={16} />
      <input ref={input} type="search" data-scratch="" value={value} placeholder={placeholder} aria-label={placeholder} spellCheck={false} onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape' && value && !e.nativeEvent.isComposing) { e.preventDefault(); e.stopPropagation(); onChange(''); } }} />
      {value && <IconButton label={t('tools.clear')} onClick={() => { onChange(''); input.current?.focus(); }}><Icon.Close size={14} /></IconButton>}
    </label>
  );
}

/** 찾은 줄 하나: 줄을 누르면 상세, 오른쪽은 추가 */
function ToolRow({ item, logos, busy, added, onOpen, onAdd }) {
  const { t } = useT();
  const name = item.title || item.name;
  return (
    <div className="tool-row">
      <button type="button" className="tool-open" data-tool={item.key} aria-label={t('tools.openName', { name })} onClick={() => onOpen(item.key)} />
      <ToolLogo item={item} src={item.hasLogo ? logos[item.key] : ''} size={52} />
      <span className="tool-tx"><b title={name}>{name}</b><span>{pickText(t, item.key)?.short || item.desc}</span></span>
      <AddMark name={name} busy={busy} added={added} onAdd={() => onAdd(item)} />
    </div>
  );
}

let stageAt = 0; // 마지막으로 보던 무대의 도구
function Stage({ store, items, logos, busy, isMine, doer, onOpen }) {
  const { t } = useT();
  const stage = useStage(items.length, { start: stageAt, onAt: (i) => { stageAt = i; } });
  const slide = (item, i, copy = false) => (
    <div className="tool-slide" key={copy ? 'copy' : item.key} inert={copy || i !== stage.at || undefined} aria-hidden={copy || i !== stage.at || undefined}>
      <button type="button" className="tool-stage-open" data-tool={copy ? undefined : item.key} aria-label={t('tools.openName', { name: item.title })} onClick={() => onOpen(item.key)} />
      <div className="tool-stage-l">
        <ToolLogo item={item} src={logos[item.key]} size={60} />
        <h2>{item.title}</h2>
        <p>{pickText(t, item.key).long}</p>
        <div className="tool-stage-b"><StageAdd name={item.title} added={isMine(item.key)} busy={busy[item.key] === 'add'} onAdd={() => doer.add(item)} /><ToolAgents size={18} /></div>
      </div>
      <ToolScene item={item} src={logos[item.key]} />
    </div>
  );
  return (
    <>
      <section className="tool-stage wide" role="group" aria-roledescription="carousel" aria-label={t('tools.stage.label')} {...stage.box}>
        <div className="tool-track" ref={stage.track} onScroll={stage.onScroll} tabIndex={-1}>
          {items.map((item, i) => slide(item, i))}
          {items.length > 1 && slide(items[0], items.length, true)}
        </div>
      </section>
      <StageDots stage={stage} names={items.map((i) => i.title)} />
    </>
  );
}

/** 이 Mac 의 다른 에이전트에 이미 연결된 도구가 있을 때만 뜨는 한 줄 */
function FoundStrip({ store, doer }) {
  const { t } = useT();
  const { found, importing: busy } = useToolState(store);
  const rows = (found || []).filter((x) => !x.hidden && !x.blocked);
  const logos = useLogos(store, rows.slice(0, 6).filter((x) => x.hasLogo).map((x) => x.key));
  if (!rows.length) return null;
  const all = async () => { if (busy) return; try { await store.importTools(rows.map((x) => x.id)); } catch (e) { doer.fail(e); } };
  return (
    <div className="tool-found">
      <b>{t('tools.found.title', { n: rows.length })}</b>
      <span className="tool-found-logos" aria-hidden="true">{[...rows].sort((a, b) => !!b.hasLogo - !!a.hasLogo).slice(0, 6).map((x) => <ToolLogo key={x.id} item={x} src={x.hasLogo ? logos[x.key] : ''} size={28} />)}</span>
      {rows.length > 1 && <button type="button" className="btn text" onClick={() => doer.open({ type: 'found' })}>{t('tools.found.pick')}</button>}
      <button type="button" className="tool-pill" aria-busy={busy || undefined} onClick={all}><span className={busy ? 'in-busy' : ''}>{rows.length > 1 ? t('tools.found.all') : t('tools.add')}</span>{busy && <i className="spin" />}</button>
      <IconButton label={t('tools.found.hide')} onClick={() => void store.hideFound(rows.map((x) => x.id))}><Icon.Close size={14} /></IconButton>
    </div>
  );
}

function Rows({ items, ctx }) {
  return <div className="tool-grid">{items.map((i) => <ToolRow key={i.key} item={i} logos={ctx.logos} busy={ctx.busy[i.key] === 'add'} added={ctx.isMine(i.key)} onOpen={ctx.onOpen} onAdd={ctx.doer.add} />)}</div>;
}

/** 목록: 보이는 만큼씩 이어 그려요 */
function ListPart({ store, items, ctx, place, head }) {
  const { t } = useT();
  const { rows, end, left } = useGrow(items.length, memory.get(place)?.rows);
  const shown = items.slice(0, rows);
  const logos = useLogos(store, shown.filter((i) => i.hasLogo).map((i) => i.key));
  useEffect(() => { memory.set(place, { ...memory.get(place), rows }); }, [place, rows]);
  return <section>{head && <h2 className="tools-h"><span>{head}</span><small>{t('tools.list.n', { n: items.length })}</small></h2>}<Rows items={shown} ctx={{ ...ctx, logos }} />{left && <div ref={end} aria-hidden="true" />}</section>;
}

function Browse({ store, view, go, set, state, doer, isMine, onOpen }) {
  const { t } = useT();
  const { catalog, catalogError, busy } = state;
  const q = view.q.trim();
  const market = (catalog?.markets || []).find((m) => m.id === view.market) || null;
  const registry = (catalog?.markets || []).find((m) => m.kind === 'registry');
  const home = !q && !view.kind && !view.category && !view.market && !view.all;
  const inRegistry = market?.kind === 'registry';
  const remoteOn = inRegistry ? !view.kind || view.kind === 'mcp' : !!registry && q.length > 1 && !view.category && !view.market && (!view.kind || view.kind === 'mcp');
  const remote = useRemoteSearch(store, inRegistry ? market.id : registry?.id || '', view.q, remoteOn);
  const textOf = useCallback((i) => pickText(t, i.key)?.short || i.desc, [t]);
  const items = useMemo(() => {
    if (home || inRegistry || !catalog) return [];
    if (view.all && !q) return PICKS.map((k) => store.item(k)).filter((i) => i && (!view.kind || i.kind === view.kind));
    return filterItems(catalog.items, { q, kind: view.kind, category: view.category, market: view.market }, textOf);
  }, [home, inRegistry, catalog, view.all, view.kind, view.category, view.market, q, textOf, store]);
  const beyond = remoteOn ? remote.items.filter((i) => inRegistry || !items.some((x) => x.key === i.key)) : [];
  const picks = PICKS.slice(0, PICKS_HOME).map((k) => store.item(k));
  const logos = useLogos(store, home ? [...new Set([...STAGE, ...PICKS.slice(0, PICKS_HOME), ...PAIRS.flatMap((p) => p.keys)])] : beyond.filter((i) => i.hasLogo).map((i) => i.key));
  const ctx = { logos, busy, isMine, doer, onOpen };
  const place = placeOf(view);
  const head = q ? t('tools.list.results') : view.market ? (market ? marketName(market, t) : t('tools.company')) : view.category ? t(`tools.categories.${view.category}`) : view.all ? t('tools.picks.head') : view.kind ? t(`tools.kinds.${view.kind}`) : '';
  const company = !!view.market && (market?.kind === 'company' || view.market === 'company');
  const canSet = !!market?.canSet; // 회사 마켓의 주소를 정할 수 있는 사람(회사 대표 관리자)
  const waiting = !home && !inRegistry && !catalog && !catalogError;
  useBusyHold(waiting);
  const moreRow = remote.cursor && !remote.error ? <button type="button" className="btn tool-more" aria-busy={remote.more || undefined} disabled={remote.more} onClick={() => remote.loadMore().catch(doer.fail)}>{remote.more && <i className="spin sm" />}{t('tools.list.more')}</button> : null;
  return (
    <>
      <div className="tools-top">
        <Find value={view.q} placeholder={t('tools.find')} onChange={(v) => set({ q: v })} />
        <LiquidSeg aria-label={t('tools.find')} value={view.kind} onChange={(kind) => set({ kind })} options={[{ value: '', label: t('tools.kinds.all') }, ...KINDS.map((k) => ({ value: k, label: t(`tools.kinds.${k}`) }))]} />
      </div>
      {home && (
        <>
          <Stage store={store} items={STAGE.map((k) => store.item(k))} logos={logos} busy={busy} isMine={isMine} doer={doer} onOpen={onOpen} />
          <FoundStrip store={store} doer={doer} />
          <section className="tool-sec"><h2 className="tools-h"><span>{t('tools.picks.head')}</span><button type="button" onClick={() => go({ page: 'browse', all: true })}>{t('tools.picks.all')}</button></h2><Rows items={picks} ctx={ctx} /></section>
          <section className="tool-sec"><h2 className="tools-h"><span>{t('tools.pairs.head')}</span></h2>
            <div className="tool-flows">{PAIRS.map((p) => (
              <button key={p.id} type="button" className="tool-flow" onClick={() => doer.open({ type: 'pair', id: p.id })}>
                <span className="tool-chain">{p.keys.map((k, i) => <React.Fragment key={k}>{i > 0 && <s />}<ToolLogo item={store.item(k)} src={logos[k]} size={48} /></React.Fragment>)}</span>
                <b>{t(`tools.pairs.${p.id}`)}</b><span>{t(`tools.pairs.${p.id}Sub`)}</span>
              </button>
            ))}</div>
          </section>
        </>
      )}
      {!home && company && canSet && (
        <h2 className="tools-h"><span>{t('tools.company')}</span>{market?.url && <button type="button" onClick={() => doer.open({ type: 'company', market })}>{t('tools.companyMarket.change')}</button>}</h2>
      )}
      {!home && company && !market?.url && !items.length && (
        <div className="tool-empty"><b>{t('tools.companyMarket.empty')}</b>{canSet && <button type="button" className="btn primary" onClick={() => doer.open({ type: 'company', market })}>{t('tools.companyMarket.set')}</button>}</div>
      )}
      {waiting && <ToolSkeleton rows={10} />}
      {!home && !catalog && catalogError && !inRegistry && <LoadFail error={catalogError} onRetry={() => store.loadCatalog({ force: true })} />}
      {!home && market?.error && !items.length && !inRegistry && <LoadFail text={typeof market.error === 'string' && market.error !== 'true' ? market.error : undefined} onRetry={() => store.loadCatalog({ force: true })} />}
      {items.length > 0 && <ListPart key={place} store={store} items={items} ctx={ctx} place={place} head={company && canSet ? '' : head} />}
      {items.length > 0 && market?.error && <FailRow later onRetry={() => store.loadCatalog({ force: true })} />}
      {inRegistry && <h2 className="tools-h"><span>{q ? t('tools.list.results') : head}</span></h2>}
      {remoteOn && !inRegistry && (beyond.length > 0 || remote.loading) && <h2 className="tools-h" style={{ marginTop: items.length ? 30 : 0 }}><span>{marketName(registry, t)}</span></h2>}
      {remoteOn && remote.loading && !beyond.length && <ToolSkeleton rows={inRegistry ? 10 : 4} />}
      {beyond.length > 0 && <Rows items={beyond} ctx={ctx} />}
      {remote.error && (inRegistry ? <LoadFail error={remote.error} onRetry={remote.retry} /> : <MoreRow failed error={remote.error} onMore={remote.retry} />)}
      {remoteOn && moreRow}
      {!home && !waiting && !items.length && !beyond.length && !(remoteOn && remote.loading) && !remote.error && !catalogError && !market?.error && !(company && !market?.url) && <div className="tool-none" role="status">{t(q || view.kind ? 'tools.list.none' : 'tools.list.empty')}</div>}
    </>
  );
}

/** ⋯ 메뉴(내 도구 줄·상세) */
function MineMenu({ tool, anchor, onClose, doer, onOpen = null }) {
  const { t } = useT();
  const go = (f) => () => { onClose(); f(); };
  return (
    <Menu anchor={anchor} align="right" width={180} label={t('tools.menu.label', { name: tool.title })} onClose={onClose}>
      {onOpen && <MenuItem icon={<Icon.Info size={14} />} onClick={go(() => onOpen(tool.key))}>{t('tools.menu.detail')}</MenuItem>}
      {tool.needs?.length > 0 && <MenuItem icon={<Icon.Edit size={14} />} onClick={go(() => doer.open({ type: 'fields', tool }))}>{t('tools.menu.values')}</MenuItem>}
      {tool.account && <MenuItem icon={<Icon.Exit size={14} />} onClick={go(() => doer.logout(tool))}>{t('tools.menu.logout')}</MenuItem>}
      {(onOpen || tool.needs?.length > 0 || tool.account) && <hr />}
      <MenuItem danger icon={<Icon.Trash size={14} />} onClick={go(() => doer.remove(tool))}>{t('tools.menu.remove')}</MenuItem>
    </Menu>
  );
}

const ACT_TEXT = { login: 'tools.login', fields: 'tools.fields', retry: 'tools.reconnect', update: 'tools.update' };
/** 상태에 맞는 단추: 로그인 · 정보 입력 · 다시 연결 · 업데이트 · 켜고 끄기 · ⋯ */
function MineCtl({ tool, busy, doer, onOpen = null, stage = false }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const { act, toggle } = toolActs(tool);
  const doing = !!busy && busy !== 'setOn';
  const label = act && act !== 'checking' ? t(ACT_TEXT[act]) : '';
  const cls = stage && act !== 'update' ? 'tool-stage-cta' : 'tool-pill';
  return (
    <>
      {!label && (act === 'checking' || doing) && <i className="spin sm" role="status" aria-label={t(act === 'checking' ? 'tools.checking' : 'ui.busy')} />}
      {label && <button type="button" className={cls} aria-busy={doing || undefined} title={act === 'update' ? t('tools.updateTo', { version: tool.update }) : undefined} aria-label={`${tool.title} ${label}`} onClick={doing ? undefined : () => doer.act(tool, act)}><span className={doing ? 'in-busy' : ''}>{label}</span>{doing && <i className="spin" />}</button>}
      {toggle && (stage
        ? <span className="tool-use"><Toggle checked={tool.on} label={t('tools.onOff', { name: tool.title })} onChange={(on) => doer.setOn(tool, on)} /><span aria-hidden="true">{t('tools.detail.use')}</span></span>
        : <Toggle checked={tool.on} label={t('tools.onOff', { name: tool.title })} onChange={(on) => doer.setOn(tool, on)} />)}
      <IconButton label={t('tools.menu.label', { name: tool.title })} aria-haspopup="menu" aria-expanded={!!menu} active={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.More size={16} /></IconButton>
      {menu && <MineMenu tool={tool} anchor={menu} onClose={() => setMenu(null)} doer={doer} onOpen={onOpen} />}
    </>
  );
}

function Mine({ store, view, go, set, state, doer, onOpen }) {
  const { t } = useT();
  const { mine, mineError, busy } = state;
  const [menu, setMenu] = useState(null);
  const tools = mine?.tools || [];
  const groups = groupMine(tools, view.mineQ);
  const logos = useLogos(store, [...tools.filter((x) => x.hasLogo).map((x) => x.key), ...(mine && !tools.length ? PICKS.slice(0, 3) : [])]);
  const share = (mine?.share || []).filter((s) => s.able);
  useBusyHold(!mine && !mineError);
  const add = <button type="button" className="btn primary" aria-haspopup="menu" aria-expanded={!!menu} aria-busy={!!busy[FOLDER] || undefined} onClick={(e) => setMenu(menu ? null : e.currentTarget)}>{busy[FOLDER] ? <i className="spin sm" aria-hidden="true" /> : <Icon.Plus size={15} />}{t('tools.add')}</button>;
  const pick = (f) => () => { setMenu(null); f(); };
  return (
    <>
      {(tools.length > 0 || !mine) && <div className="tools-top"><Find value={view.mineQ} placeholder={t('tools.findMine')} onChange={(mineQ) => set({ mineQ })} />{add}</div>}
      <FoundStrip store={store} doer={doer} />
      {!mine && !mineError && <ToolSkeleton rows={6} />}
      {!mine && mineError && <LoadFail local error={mineError} onRetry={() => store.loadMine()} />}
      {mine && !tools.length && (
        <div className="tool-empty">
          <span className="tool-chain">{PICKS.slice(0, 3).map((k, i) => <React.Fragment key={k}>{i > 0 && <s />}<ToolLogo item={store.item(k)} src={logos[k]} size={48} /></React.Fragment>)}</span>
          <b>{t('tools.emptyMine.title')}</b>
          <div><button type="button" className="btn" onClick={() => go({ page: 'browse' })}>{t('tools.emptyMine.go')}</button>{add}</div>
        </div>
      )}
      {tools.length > 0 && !groups.length && <div className="tool-none" role="status">{t('tools.list.none')}</div>}
      {groups.map((g) => (
        <section className="tool-group" key={g.kind}>
          <h2>{t(`tools.kinds.${g.kind}`)}</h2>
          <div>{g.tools.map((x) => (
            <div key={x.id} className={`tool-mine${x.on || !toolActs(x).toggle ? '' : ' off'}`}>
              <button type="button" className="tool-open" data-tool={x.key} aria-label={t('tools.openName', { name: x.title })} onClick={() => onOpen(x.key)} />
              <ToolLogo item={x} src={x.hasLogo ? logos[x.key] : ''} size={44} />
              <span className="tool-tx"><b title={x.title}>{x.title}</b><span className={toolBad(x) ? 'bad' : ''} title={toolLine(x, t)}>{toolLine(x, t)}</span></span>
              <span className="tool-ctl"><MineCtl tool={x} busy={busy[x.id]} doer={doer} onOpen={onOpen} /></span>
            </div>
          ))}</div>
        </section>
      ))}
      {tools.length > 0 && !view.mineQ && share.length > 0 && (
        <section className="tool-group">
          <h2>{t('tools.share.head')}</h2>
          <div>{share.map((s) => (
            <div key={s.app} className="tool-mine">
              <span className="tool-lg tile" style={{ '--lg': '44px' }}><AgentIcon icon={s.app === 'codex' ? 'openai' : s.app} size={22} /></span>
              <span className="tool-tx"><b>{s.app === 'codex' ? 'Codex' : 'Claude Code'}</b></span>
              <span className="tool-ctl"><Toggle checked={busy[shareBusy(s.app)] ? busy[shareBusy(s.app)] === 'on' : s.on} disabled={!!busy[shareBusy(s.app)]} label={t('tools.onOff', { name: s.app === 'codex' ? 'Codex' : 'Claude Code' })} onChange={(on) => store.share(s.app, on).catch(doer.fail)} /><span className="tool-wait">{busy[shareBusy(s.app)] && <i className="spin sm" role="status" aria-label={t('ui.busy')} />}</span></span>
            </div>
          ))}</div>
        </section>
      )}
      {menu && (
        <Menu anchor={menu} align="right" width={220} label={t('tools.add')} onClose={() => setMenu(null)}>
          <MenuItem icon={<Icon.Link size={15} />} onClick={pick(() => doer.open({ type: 'link' }))}>{t('tools.addMenu.link')}</MenuItem>
          <MenuItem icon={<Icon.Folder size={15} />} disabled={!!busy[FOLDER]} onClick={pick(() => doer.folder())}>{t('tools.addMenu.folder')}</MenuItem>
          <MenuItem icon={<Icon.Terminal size={15} />} onClick={pick(() => doer.open({ type: 'command' }))}>{t('tools.addMenu.command')}</MenuItem>
          {store.canImport() && <hr />}
          {store.canImport() && <MenuItem icon={<Icon.Download size={15} />} onClick={pick(() => doer.open({ type: 'found' }))}>{t('tools.addMenu.import')}</MenuItem>}
        </Menu>
      )}
    </>
  );
}

const PART_ICON = { mcp: 'Link', skill: 'Doc', command: 'Terminal', agent: 'Bot' };
function Detail({ store, itemKey, back, state, doer, onBack, onTry }) {
  const { t } = useT();
  const { catalog, mine, busy } = state;
  const own = mine?.tools.find((x) => x.key === itemKey) || null;
  const known = store.item(itemKey) || own || { key: itemKey, name: itemKey, title: itemKey, desc: '', kind: 'plugin', hasLogo: false, markets: [] };
  const [got, setGot] = useState({ key: '', detail: null, error: null });
  const live = useRef(itemKey);
  live.current = itemKey;
  const read = useCallback(() => store.detail(itemKey).then((detail) => { if (live.current === itemKey) setGot({ key: itemKey, detail, error: null }); }, (error) => { if (live.current === itemKey) setGot({ key: itemKey, detail: null, error }); }), [store, itemKey]);
  useEffect(() => { void read(); }, [read, own?.version]);
  const detail = got.key === itemKey ? got.detail : null;
  const item = { ...known, ...(detail || {}) };
  const logos = useLogos(store, item.hasLogo ? [itemKey] : []);
  const src = item.hasLogo ? logos[itemKey] : '';
  const text = pickText(t, itemKey);
  const asks = text?.asks || detail?.prompts?.slice(0, 4) || [];
  const scene = !!pickScene(t, itemKey);
  const markets = (item.markets || []).map((id) => catalog?.markets.find((m) => m.id === id)).filter(Boolean).map((m) => marketName(m, t));
  const loading = !detail && !got.error;
  useBusyHold(loading);
  const facts = [
    ['agents', <ToolAgents size={20} count />, 'ag'],
    item.category && item.category !== 'other' && ['category', t(`tools.categories.${item.category}`)],
    markets.length > 0 && ['market', markets.join(', ')],
    (own?.version || detail?.version) && ['version', own?.version || detail.version],
    detail?.license && ['license', detail.license],
    detail?.author && ['author', detail.author],
    detail?.website && ['links', <button type="button" onClick={() => window.room.openExternal(detail.website)}>{t('tools.detail.website')}</button>],
  ].filter(Boolean);
  const partLine = (p) => [t(`tools.part.${p.kind}`), p.kind === 'mcp' ? [p.host, p.command].filter(Boolean).join(' · ') : p.desc].filter(Boolean).join(' · ');
  return (
    <>
      <button type="button" className="tools-back" onClick={onBack}><Icon.Left size={14} />{back}</button>
      <section className={`tool-stage light ${scene ? 'wide' : 'plain'}`}>
        <div className="tool-slide">
          {!scene && src && <span className="tool-glow" aria-hidden="true"><img src={src} alt="" /></span>}
          <div className="tool-stage-l">
            <ToolLogo item={item} src={src} size={60} />
            <h1>{item.title || item.name}</h1>
            <p>{text?.long || detail?.long || item.desc}</p>
            <div className="tool-stage-b">{own ? <MineCtl stage tool={own} busy={busy[own.id]} doer={doer} /> : <StageAdd name={item.title || item.name} busy={busy[itemKey] === 'add'} onAdd={() => doer.add(item)} />}</div>
          </div>
          <ToolScene item={item} src={src} />
        </div>
      </section>
      <div className="tool-cols">
        <div>
          {asks.length > 0 && <section><h2 className="tools-h"><span>{t('tools.detail.try')}</span></h2><div className="tool-list">{asks.map((a) => <button key={a} type="button" className="tool-try" onClick={() => onTry(a)}>{a}<Icon.Go size={16} /></button>)}</div></section>}
          {(loading || got.error || detail?.parts?.length > 0) && (
            <section><h2 className="tools-h"><span>{t('tools.detail.parts')}</span></h2>
              <div className="tool-list">
                {loading && [0, 1, 2].map((i) => <div key={i} className="tool-part sk-row" style={{ '--sk-i': i }}><i className="sk" /><span><b className="sk" /><small className="sk" /></span></div>)}
                {got.error && <FailRow error={got.error} onRetry={read} />}
                {detail?.parts?.map((p, i) => { const Glyph = Icon[PART_ICON[p.kind] || 'Doc']; const line = partLine(p); return (
                  <div className="tool-part" key={`${p.kind}:${p.name}:${i}`}><span className="tool-lg tile" style={{ '--lg': '40px' }} aria-hidden="true"><Glyph size={18} sw={1.5} /></span><span className="tool-tx"><b>{p.name}</b><span title={line}>{line}</span></span></div>
                ); })}
              </div>
            </section>
          )}
        </div>
        <dl className="tool-kv">{facts.map(([k, v, cls]) => <div key={k}><dt>{t(`tools.detail.${k}`)}</dt><dd className={cls}>{v}</dd></div>)}</dl>
      </div>
    </>
  );
}

/**
 * @param {object} p
 * @param {typeof TOOLS_HOME} p.view 지금 보는 곳 @param {(v:object) => void} p.onView
 * @param {(text:string) => void} p.onTry 부탁 글을 새 에이전트 작업의 입력칸으로
 */
export default function Tools({ view, onView, onTry, onToast, strips = null, listHidden = false, listFloat = false, onListFloat = null, listResize = null, store = macTools }) {
  const { t } = useT();
  const toast = onToast || (() => {});
  const state = useToolState(store);
  const { doer, dialog, setDialog } = useDoer(store, toast);
  const box = useRef(null);
  const place = placeOf(view);
  useEffect(() => { void store.loadCatalog(); void store.loadMine(); void store.loadFound(); }, [store]);
  const go = (to) => { onListFloat?.(false); const next = { ...TOOLS_HOME, ...to }; memory.delete(placeOf(next)); onView(next); if (box.current) box.current.scrollTop = 0; };
  const set = (patch) => { if (box.current && ('q' in patch || 'kind' in patch)) box.current.scrollTop = 0; onView({ ...view, ...patch }); };
  const open = (key) => onView({ ...view, key });
  const last = useRef('');
  const back = () => { last.current = view.key; onView({ ...view, key: '' }); };
  // 굴린 자리: 나갔다 돌아오거나 상세에서 뒤로 오면 보던 자리 그대로. 돌아온 줄에 초점도 돌려줘요
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.scrollTop = memory.get(place)?.top || 0;
    if (view.key) el.focus({ preventScroll: true });
    else if (last.current) { el.querySelector(`[data-tool="${CSS.escape(last.current)}"]`)?.focus({ preventScroll: true }); last.current = ''; }
  }, [place]); // eslint-disable-line react-hooks/exhaustive-deps
  const backName = view.page === 'mine' ? t('tools.mine') : view.q ? t('tools.list.results') : view.category ? t(`tools.categories.${view.category}`) : view.market ? marketName(state.catalog?.markets.find((m) => m.id === view.market) || { kind: 'company' }, t) : t('tools.browse');
  const isMine = (key) => !!state.mine?.tools.some((x) => x.key === key);
  const close = () => setDialog(null);
  const shared = { store, state, doer, isMine, onOpen: open };
  const added = (r) => { close(); if (!r) return; if (r.market?.id && !r.tools?.length) { go({ page: 'browse', market: r.market.id }); return; } go({ page: 'mine' }); doer.next(r.next, r.tools?.[0]); };
  const tool = dialog?.tool;
  const label = view.key ? (store.item(view.key)?.title || store.mineOf(view.key)?.title || t('tools.title')) : view.page === 'mine' ? t('tools.mine') : t('tools.title');
  return (
    <>
      <Side view={view} go={go} catalog={state.catalog} mineCount={state.mine?.tools.length || 0} onAddMarket={() => setDialog({ type: 'market' })} onRemoveMarket={(m) => setDialog({ type: 'marketRemove', market: m })} hidden={listHidden} float={listFloat} resize={listResize} />
      <main className="svc-main tools-ui tools-main" inert={listFloat || undefined} aria-label={label}>
        <div className="svc-main-top drag" />
        {strips && <div className="shell-strips">{strips}</div>}
        <div className="tools-scroll" ref={box} tabIndex={-1} onScroll={(e) => memory.set(place, { ...memory.get(place), top: e.currentTarget.scrollTop })}>
          <div className="tools-in" key={view.key || view.page}>
            {view.key ? <Detail {...shared} itemKey={view.key} back={backName} onBack={back} onTry={onTry} />
              : view.page === 'mine' ? <Mine {...shared} view={view} go={go} set={set} />
                : <Browse {...shared} view={view} go={go} set={set} />}
          </div>
        </div>
      </main>
      {dialog?.type === 'login' && <ConnectDialog key={tool.id} store={store} tool={tool} onClose={close} onDone={(x) => { close(); if (x?.state === 'fields') doer.next('fields', x); }} />}
      {dialog?.type === 'fields' && <FieldsDialog key={tool.id} store={store} tool={tool} onClose={close} onDone={(x) => { close(); if (x?.state === 'login') doer.next('login', x); }} />}
      {dialog?.type === 'link' && <LinkDialog store={store} onClose={close} onAdded={added} />}
      {dialog?.type === 'command' && <CommandDialog store={store} onClose={close} onAdded={added} />}
      {dialog?.type === 'found' && <FoundDialog store={store} onClose={close} onLate={doer.fail} onDone={() => go2mine(close, go)} />}
      {dialog?.type === 'pair' && <PairDialog store={store} id={dialog.id} doer={doer} onClose={close} />}
      {dialog?.type === 'market' && <MarketDialog store={store} onClose={close} onAdded={(m) => { close(); if (m?.id) go({ page: 'browse', market: m.id }); }} />}
      {dialog?.type === 'company' && <CompanyDialog store={store} market={dialog.market} onClose={close} onAdded={(m) => { close(); go(m?.id ? { page: 'browse', market: m.id } : { page: 'browse' }); }} />}
      {dialog?.type === 'marketRemove' && <Confirm title={t('tools.marketAdd.removeAsk', { name: marketName(dialog.market, t) })} danger onClose={close} onConfirm={async () => { try { await store.marketRemove(dialog.market.id); if (view.market === dialog.market.id) go({ page: 'browse' }); close(); } catch (e) { doer.fail(e); } }}><p className="confirm-sub">{t('tools.marketAdd.removeSub')}</p></Confirm>}
      {dialog?.type === 'remove' && <Confirm title={t('tools.remove.ask', { name: tool.title })} danger onClose={close} onConfirm={async () => { try { await store.run('remove', tool.id); close(); if (view.key === tool.key && !store.item(tool.key)) back(); } catch (e) { doer.fail(e); } }}><p className="confirm-sub">{t('tools.remove.sub')}</p></Confirm>}
    </>
  );
}
const go2mine = (close, go) => { close(); go({ page: 'mine' }); };
