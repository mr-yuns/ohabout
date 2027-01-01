// 폰의 도구(마켓플레이스): 왼쪽 목록의 [도구] → 둘러보기·내 도구, 도구 하나의 상세. 확정 시안 market2/4-iPhone(2026-12-31).
// 자료와 일은 내 Mac 이 해요(tools.js). 로그인은 Mac 의 브라우저에서 열려요. Mac 이 꺼져 있으면 받아 둔 것을 보여 주고 누르는 것만 막아요.
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { CATEGORIES, filterItems, givenFields, groupMine, keptNeed, toolActs, toolBad, toolLine, useLogos, useToolState } from '@app/lib/tools.js';
import { useGrow, useRemoteSearch } from '@app/lib/toolsHooks.js';
import { useStage } from '@app/lib/stageTrack.js';
import { AddMark, StageAdd, StageDots, ToolAgents, ToolLogo, ToolScene } from '@app/components/ToolsParts.jsx';
import { PAIRS, PICKS, STAGE, pickScene, pickText } from '@core/toolPicks.mjs';
import { SlideGroup } from '@app/ui/slide.jsx';
import { MacBanner, useMacs } from './AiParts.jsx';
import { HeadMenu } from './TabUsage.jsx';
import { aiDraft } from './aiDraft.js';
import { Busy, ConfirmSheet, ErrorState, FailRow, Header, Icon, LiquidSeg, MoreRow, Sheet, errorText, haptic, usePull } from './parts.jsx';
import { SearchField } from './tabParts.jsx';
import { toolsOf } from './tools.js';
import './tools.css';

const PICKS_PHONE = 6;
const STAY_MS = 15 * 60e3; // Mac 은 마지막으로 물은 뒤 30분 동안만 바뀐 소식을 보내요
const PART_ICON = { mcp: 'Link', skill: 'Doc', command: 'Terminal', agent: 'Bot' };
const isOld = (e) => e?.code === 'bad_op';

/** 지금 Mac 의 저장소와 자료, 누르는 일(doer) */
function useTools(c, active) {
  const { t } = useT();
  const { room, toast } = c;
  const macs = useMacs(room.remote);
  const offline = !macs.mac || macs.off;
  const store = toolsOf(room, macs.mac?.sid || '');
  const state = useToolState(store);
  const [sheet, setSheet] = useState(null); // { type: 'login'|'fields'|'remove'|'pair', tool?, id? }
  const [open, setOpen] = useState(false);
  const shown = useRef(false); // 보고 있는 시트는 바꾸지 않아요(다른 도구의 추가가 뒤에 끝나도)
  shown.current = open;
  const front = useRef(null); // 지금 열린 시트(늦게 끝난 일이 그사이 연 다른 시트를 닫지 않게)
  const load = useCallback(({ force = false } = {}) => Promise.all([store.loadCatalog({ force }), store.loadMine(), store.loadFound()]), [store]);
  useEffect(() => { if (active && !offline) void load(); }, [active, offline, load, macs.gen]);
  useEffect(() => {
    if (!active || offline) return undefined;
    const timer = setInterval(() => { void store.loadMine(); }, STAY_MS);
    return () => clearInterval(timer);
  }, [active, offline, store]);
  const doer = useMemo(() => {
    const show = (next) => { front.current = next; setSheet(next); setOpen(true); };
    const close = () => { front.current = null; setOpen(false); };
    const fail = (e) => { if (e?.code === 'cancelled') return; haptic('bad'); toast(isOld(e) ? t('mobile.mac.needsUpdate') : errorText(e), 'bad'); };
    const can = () => { if (offline) { haptic('bad'); toast(t('mobile.bridge.macOffline'), 'bad'); } return !offline; };
    const run = async (what, tool, ...args) => { if (!can()) return null; try { const r = await store.run(what, tool.id, ...args); if (r) haptic('ok'); return r; } catch (e) { fail(e); return null; } };
    const next = (what, tool) => { if (!shown.current && tool && (what === 'login' || what === 'fields')) show({ type: what, tool }); };
    return {
      show, fail, can, run, next,
      close, isFront: (x) => front.current === x,
      async add(item, { quiet = false } = {}) {
        if (!can()) return;
        haptic('tap');
        try { const r = await store.add(item.key); if (r) { haptic('ok'); if (!quiet) next(r.next, r.tool); } } catch (e) { fail(e); }
      },
      act(tool, act) { if (!can()) return; if (act === 'login' || act === 'fields') show({ type: act, tool }); else void run(act, tool); },
      setOn: (tool, on) => { if (can()) { haptic('select'); store.run('setOn', tool.id, on).catch(fail); } },
      async login(tool) { close(); toast(t('tools.connect.phone'), 'info'); try { await store.run('login', tool.id); } catch (e) { fail(e); } },
    };
  }, [store, offline, toast, t]);
  const isMine = (key) => !!state.mine?.tools.some((x) => x.key === key);
  return { store, state, doer, macs, offline, isMine, load, sheet: <Sheets kit={{ store, state, doer, isMine }} sheet={sheet} open={open} /> };
}

// ---------- 시트: 연결 · 정보 입력 · 삭제 · 함께 쓰는 도구

function Sheets({ kit, sheet, open }) {
  const { t } = useT();
  const { store, doer } = kit;
  const { type = '', tool = null } = sheet || {};
  return (
    <>
      <Sheet open={open && type === 'login'} onClose={doer.close} title={type === 'login' ? t('tools.connect.title', { name: tool.title }) : ''}>{type === 'login' ? <Connect kit={kit} tool={tool} /> : null}</Sheet>
      <Sheet open={open && type === 'fields'} onClose={doer.close} title={type === 'fields' ? t('tools.values.title', { name: tool.title }) : ''}>{type === 'fields' ? <Fields key={tool.id} kit={kit} tool={tool} sheet={sheet} /> : null}</Sheet>
      <Sheet open={open && type === 'pair'} onClose={doer.close} title={type === 'pair' ? t(`tools.pairs.${sheet.id}`) : ''}>{type === 'pair' ? <Pair kit={kit} id={sheet.id} /> : null}</Sheet>
      <ConfirmSheet open={open && type === 'remove'} onClose={doer.close} title={type === 'remove' ? t('tools.remove.ask', { name: tool.title }) : ''} note={t('tools.remove.sub')} danger confirm={t('tools.menu.remove')}
        onConfirm={async () => { if (!doer.can() || !await store.run('remove', tool.id)) return; haptic('ok'); if (doer.isFront(sheet)) doer.close(); }} onError={doer.fail} />
    </>
  );
}

function Connect({ kit, tool }) {
  const { t } = useT();
  const logos = useLogos(kit.store, tool.hasLogo ? [tool.key] : []);
  return (
    <div className="pt-connect tools-ui">
      <ToolLogo item={tool} src={tool.hasLogo ? logos[tool.key] : ''} size={64} />
      <p>{t('tools.connect.sub')}</p>
      <ToolAgents size={20} />
      <button type="button" className="btn primary lg" onClick={() => { haptic('tap'); void kit.doer.login(tool); }}>{t('tools.login')}</button>
    </div>
  );
}

function Fields({ kit, tool, sheet }) {
  const { t } = useT();
  const needs = tool.needs || [];
  const [values, setValues] = useState(() => Object.fromEntries(needs.map((n) => [n.key, n.secret ? '' : n.value || ''])));
  const has = (n) => !!(n.value || n.filled);
  const missing = needs.some((n) => n.required && !has(n) && !values[n.key].trim());
  const save = async () => {
    const mine = await kit.store.run('setFields', tool.id, givenFields(needs, values));
    if (!mine) return;
    haptic('ok');
    if (!kit.doer.isFront(sheet)) return;
    kit.doer.close();
    const now = mine.tools?.find((x) => x.id === tool.id);
    if (now?.state === 'login') kit.doer.show({ type: 'login', tool: now });
  };
  return (
    <div className="pt-fields">
      {needs.map((n) => { const same = { value: values[n.key], placeholder: keptNeed(n) ? '••••••••' : '', autoCapitalize: 'none', autoCorrect: 'off', autoComplete: 'off', spellCheck: false, onChange: (e) => setValues({ ...values, [n.key]: e.target.value }) }; return (
        <label key={n.key} className="field">
          <span className="field-label">{n.label || n.key}{n.required ? null : <small> {t('tools.values.optional')}</small>}</span>
          {!n.secret && /\n/.test(n.value || '') ? <textarea {...same} rows={4} /> : <input {...same} type={n.secret ? 'password' : 'text'} />}
          {n.hint || keptNeed(n) ? <small className="field-hint">{n.hint || t('tools.values.keep')}</small> : null}
        </label>
      ); })}
      <div className="sheet-actions"><Busy className="btn primary lg" disabled={missing} onClick={save} onError={kit.doer.fail}>{t('common.save')}</Busy></div>
    </div>
  );
}

function Pair({ kit, id }) {
  const { t } = useT();
  const { store, state, doer, isMine } = kit;
  const { keys } = PAIRS.find((p) => p.id === id);
  const logos = useLogos(store, keys);
  const left = keys.filter((k) => !isMine(k));
  const all = async () => { for (const k of left) await doer.add(store.item(k), { quiet: true }); };
  return (
    <div className="pt-pair tools-ui">
      {keys.map((k) => { const item = store.item(k); return <Row key={k} item={item} src={logos[k]} end={<AddMark name={item.title} busy={state.busy[k] === 'add'} added={isMine(k)} onAdd={() => doer.add(item)} />} />; })}
      <div className="sheet-actions">{left.length ? <Busy className="btn primary lg" onClick={all}>{t('tools.pairs.addAll')}</Busy> : <button type="button" className="btn primary lg" onClick={doer.close}>{t('tools.pairs.done')}</button>}</div>
    </div>
  );
}

// ---------- 줄

/** 한 줄: 누르면 상세, 오른쪽(end)은 그 자리에서 하는 일 */
function Row({ item, src, line, bad = false, off = false, end = null, onOpen = null }) {
  const { t } = useT();
  const name = item.title || item.name;
  return (
    <div className={`pt-row${off ? ' off' : ''}`}>
      {onOpen ? <button type="button" className="pt-open" aria-label={t('tools.openName', { name })} onClick={() => { haptic('tap'); onOpen(item.key); }} /> : null}
      <ToolLogo item={item} src={item.hasLogo ? src : ''} size={52} />
      <span className="pt-tx"><b>{name}</b><span className={bad ? 'bad' : ''}>{line ?? (pickText(t, item.key)?.short || item.desc)}</span></span>
      {end}
    </div>
  );
}

/** 불러오는 중: 줄과 같은 자리(로고·이름·설명) */
function Waiting({ rows }) {
  const { t } = useT();
  return <div role="status" aria-label={t('common.loading')}>{Array.from({ length: rows }, (_, i) => <div key={i} className="pt-row pt-wait" style={{ '--sk-i': i }} aria-hidden="true"><i className="sk" /><span className="pt-tx"><i className="sk" /><i className="sk" /></span></div>)}</div>;
}

function AddRows({ items, kit, logos, onOpen }) {
  const { state, isMine, doer } = kit;
  return items.map((i) => <Row key={i.key} item={i} src={logos[i.key]} onOpen={onOpen} end={<AddMark name={i.title || i.name} busy={state.busy[i.key] === 'add'} added={isMine(i.key)} onAdd={() => doer.add(i)} />} />);
}

function List({ items, kit, onOpen }) {
  const { rows, end, left } = useGrow(items.length);
  const shown = items.slice(0, rows);
  const logos = useLogos(kit.store, shown.filter((i) => i.hasLogo).map((i) => i.key));
  return <><AddRows items={shown} kit={kit} logos={logos} onOpen={onOpen} />{left ? <div ref={end} aria-hidden="true" /> : null}</>;
}

// ---------- 무대

let stageAt = 0; // 마지막으로 보던 무대의 도구
function Stage({ kit, logos, onOpen }) {
  const { t } = useT();
  const { store, state, isMine, doer } = kit;
  const items = STAGE.map((k) => store.item(k));
  const stage = useStage(items.length, { start: stageAt, onAt: (i) => { stageAt = i; } });
  const slide = (item, i, copy = false) => (
    <div className="tool-slide" key={copy ? 'copy' : item.key} inert={copy || i !== stage.at || undefined} aria-hidden={copy || i !== stage.at || undefined}>
      <button type="button" className="tool-stage-open" aria-label={t('tools.openName', { name: item.title })} onClick={() => { haptic('tap'); onOpen(item.key); }} />
      <div className="pt-stage-top">
        <ToolLogo item={item} src={logos[item.key]} size={56} />
        <span><h2>{item.title}</h2><p>{pickText(t, item.key).short}</p></span>
        <StageAdd name={item.title} added={isMine(item.key)} busy={state.busy[item.key] === 'add'} onAdd={() => doer.add(item)} />
      </div>
      <ToolScene item={item} src={logos[item.key]} small />
    </div>
  );
  return (
    <>
      <section className="tool-stage" role="group" aria-roledescription="carousel" aria-label={t('tools.stage.label')} {...stage.box}>
        <div className="tool-track" data-hscroll="" ref={stage.track} onScroll={stage.onScroll} tabIndex={-1}>
          {items.map((item, i) => slide(item, i))}
          {slide(items[0], items.length, true)}
        </div>
      </section>
      <StageDots stage={stage} names={items.map((i) => i.title)} />
    </>
  );
}

function Found({ kit }) {
  const { t } = useT();
  const { store, state, doer } = kit;
  const rows = (state.found || []).filter((x) => !x.hidden && !x.blocked);
  if (!rows.length) return null;
  return (
    <div className="pt-found">
      <b>{t('tools.found.title', { n: rows.length })}</b>
      <Busy className="pt-pill" pending={state.importing} onClick={async () => { if (doer.can() && await store.importTools(rows.map((x) => x.id))) haptic('ok'); }} onError={doer.fail}>{t(rows.length > 1 ? 'tools.found.all' : 'tools.add')}</Busy>
      <button type="button" className="pt-x" aria-label={t('tools.found.hide')} onClick={() => { haptic('tap'); void store.hideFound(rows.map((x) => x.id)); }}><Icon.Close size={16} /></button>
    </div>
  );
}

// ---------- 둘러보기 · 내 도구

function Browse({ kit, q, setQ, category, onOpen, onAll }) {
  const { t } = useT();
  const { store, state } = kit;
  const { catalog, catalogError } = state;
  const word = q.trim();
  const home = !word && category === null;
  const registry = catalog?.markets.find((m) => m.kind === 'registry');
  const remote = useRemoteSearch(store, registry?.id || '', q, !!registry && word.length > 1 && !kit.offline && !category);
  const textOf = useCallback((i) => pickText(t, i.key)?.short || i.desc, [t]);
  const items = useMemo(() => (home || !catalog ? [] : filterItems(catalog.items, { q: word, category: category || '' }, textOf)), [home, catalog, word, category, textOf]);
  const beyond = remote.items.filter((i) => remote.fresh && !items.some((x) => x.key === i.key));
  const picks = PICKS.slice(0, PICKS_PHONE).map((k) => store.item(k));
  const logos = useLogos(store, home ? [...new Set([...STAGE, ...PICKS.slice(0, PICKS_PHONE), ...PAIRS.flatMap((p) => p.keys)])] : beyond.filter((i) => i.hasLogo).map((i) => i.key));
  return (
    <>
      <SearchField value={q} onChange={setQ} label={t('tools.find')} placeholder={t('tools.find')} />
      {home ? (
        <>
          <Stage kit={kit} logos={logos} onOpen={onOpen} />
          <Found kit={kit} />
          <h2 className="pt-h"><span>{t('tools.picks.head')}</span><button type="button" onClick={() => { haptic('tap'); onAll(); }}>{t('tools.picks.all')}</button></h2>
          <AddRows items={picks} kit={kit} logos={logos} onOpen={onOpen} />
          <h2 className="pt-h"><span>{t('tools.pairs.head')}</span></h2>
          {PAIRS.map((p) => (
            <button key={p.id} type="button" className="pt-flow" onClick={() => { haptic('tap'); kit.doer.show({ type: 'pair', id: p.id }); }}>
              <span className="tool-chain">{p.keys.map((k, i) => <React.Fragment key={k}>{i > 0 ? <s /> : null}<ToolLogo item={store.item(k)} src={logos[k]} size={46} /></React.Fragment>)}</span>
              <b>{t(`tools.pairs.${p.id}`)}</b><span>{t(`tools.pairs.${p.id}Sub`)}</span>
            </button>
          ))}
        </>
      ) : (
        <>
          {!catalog && !catalogError && !kit.offline ? <Waiting rows={7} /> : null}
          {!catalog && catalogError && !kit.offline ? (isOld(catalogError) ? <p className="sec-empty" role="status">{t('mobile.mac.needsUpdate')}</p> : <ErrorState error={catalogError} onRetry={() => store.loadCatalog({ force: true })} />) : null}
          <List key={`${word}|${category}`} items={items} kit={kit} onOpen={onOpen} />
          {beyond.length ? <h2 className="pt-h"><span>{registry.name}</span></h2> : null}
          <AddRows items={beyond} kit={kit} logos={logos} onOpen={onOpen} />
          {remote.cursor || remote.loading || remote.error ? <MoreRow loading={remote.loading || remote.more} failed={!!remote.error} error={remote.error} text={t('tools.list.more')} onMore={remote.error ? remote.retry : () => remote.loadMore().catch(kit.doer.fail)} /> : null}
          {catalog && !items.length && !beyond.length && !remote.loading && !remote.error ? <p className="sec-empty" role="status">{t(word ? 'tools.list.none' : 'tools.list.empty')}</p> : null}
        </>
      )}
    </>
  );
}

const ACT_TEXT = { login: 'tools.login', fields: 'tools.fields', retry: 'tools.reconnect', update: 'tools.update' };
const OnOff = ({ tool, doer, t }) => <input type="checkbox" role="switch" className="switch" aria-label={t('tools.onOff', { name: tool.title })} checked={!!tool.on} onChange={(e) => doer.setOn(tool, e.target.checked)} />;

function MineEnd({ tool, kit }) {
  const { t } = useT();
  const { act, toggle } = toolActs(tool);
  const doing = kit.state.busy[tool.id];
  const busy = !!doing && doing !== 'setOn';
  return (
    <span className="pt-end">
      {act === 'checking' || (busy && !act) ? <i className="spin" role="status" aria-label={t(act ? 'tools.checking' : 'ui.busy')} /> : null}
      {act && act !== 'checking' ? <button type="button" className="pt-pill" aria-label={`${tool.title} ${t(ACT_TEXT[act])}`} aria-busy={busy || undefined} onClick={busy ? undefined : () => { haptic('tap'); kit.doer.act(tool, act); }}><span className={busy ? 'in-busy' : ''}>{t(ACT_TEXT[act])}</span>{busy ? <i className="spin" /> : null}</button> : null}
      {toggle ? <label className="pt-sw"><OnOff tool={tool} doer={kit.doer} t={t} /></label> : null}
    </span>
  );
}

function Mine({ kit, onOpen, onBrowse }) {
  const { t } = useT();
  const { store, state } = kit;
  const { mine, mineError } = state;
  const tools = mine?.tools || [];
  const empty = !!mine && !tools.length;
  const logos = useLogos(store, [...tools.filter((x) => x.hasLogo).map((x) => x.key), ...(empty ? PICKS.slice(0, 3) : [])]);
  return (
    <>
      <Found kit={kit} />
      {!mine && !mineError && !kit.offline ? <Waiting rows={6} /> : null}
      {!mine && mineError && !kit.offline ? (isOld(mineError) ? <p className="sec-empty" role="status">{t('mobile.mac.needsUpdate')}</p> : <ErrorState error={mineError} onRetry={() => store.loadMine()} />) : null}
      {empty ? (
        <div className="pt-empty">
          <span className="tool-chain">{PICKS.slice(0, 3).map((k, i) => <React.Fragment key={k}>{i > 0 ? <s /> : null}<ToolLogo item={store.item(k)} src={logos[k]} size={52} /></React.Fragment>)}</span>
          <b>{t('tools.emptyMine.title')}</b>
          <button type="button" className="btn" onClick={() => { haptic('tap'); onBrowse(); }}>{t('tools.emptyMine.go')}</button>
        </div>
      ) : null}
      {groupMine(tools).map((g) => (
        <section key={g.kind}>
          <h2 className="pt-h"><span>{t(`tools.kinds.${g.kind}`)}</span></h2>
          {g.tools.map((x) => <Row key={x.id} item={x} src={logos[x.key]} line={toolLine(x, t)} bad={toolBad(x)} off={!x.on && toolActs(x).toggle} onOpen={onOpen} end={<MineEnd tool={x} kit={kit} />} />)}
        </section>
      ))}
    </>
  );
}

/** 왼쪽 목록의 [도구]. all: 추천 도구의 [모두 보기](분류로 좁혀 보는 전체 목록) */
export default function Tools({ c, active = true, all = false }) {
  const { t } = useT();
  const kit = useTools(c, active);
  const [page, setPage] = useState('browse');
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const { store, load, offline, macs } = kit;
  const pull = usePull(() => load({ force: true }).then(() => { const e = store.get().catalogError; if (e) throw e; }));
  const box = useRef(null);
  const tops = useRef({}); // 둘러보기와 내 도구를 오가도 보던 자리 그대로
  const go = (next) => { if (box.current) tops.current[page] = box.current.scrollTop; setPage(next); };
  useLayoutEffect(() => { if (box.current) box.current.scrollTop = tops.current[page] || 0; }, [page]);
  const open = (key) => c.go('tool', { key });
  return (
    <div className="screen pt-screen tools-ui">
      <Header title={t('tools.title')} onBack={c.back} />
      <MacBanner remote={c.room.remote} macs={macs.macs} mac={macs.mac} off={macs.off} />
      <div className="scroll list-scroll" {...pull.bind} ref={box}>
        {pull.indicator}
        <div className="pt-in">
          {all ? null : <LiquidSeg size="lg" block className="pt-seg" aria-label={t('tools.title')} value={page} onChange={(v) => { haptic('select'); go(v); }} options={[{ value: 'browse', label: t('tools.browse') }, { value: 'mine', label: t('tools.mine') }]} />}
          {all ? <Chips value={category} onChange={(v) => { setCategory(v); if (box.current) box.current.scrollTop = 0; }} /> : null}
          {page === 'browse' ? <Browse kit={kit} q={q} setQ={setQ} category={all ? category : null} onOpen={open} onAll={() => c.go('toolsAll')} /> : <Mine kit={kit} onOpen={open} onBrowse={() => go('browse')} />}
        </div>
      </div>
      {offline ? null : kit.sheet}
    </div>
  );
}

function Chips({ value, onChange }) {
  const { t } = useT();
  return (
    <SlideGroup className="pt-chips" data-hscroll="" role="radiogroup" aria-label={t('tools.category')}>
      {['', ...CATEGORIES].map((v) => <button key={v} type="button" role="radio" aria-checked={v === value} className={v === value ? 'on' : ''} onClick={() => { haptic('select'); onChange(v); }}>{t(v ? `tools.categories.${v}` : 'tools.kinds.all')}</button>)}
    </SlideGroup>
  );
}

// ---------- 도구 하나

export function ToolDetail({ c, itemKey, active = true }) {
  const { t } = useT();
  const kit = useTools(c, active);
  const { store, state, doer, offline, macs } = kit;
  const own = state.mine?.tools.find((x) => x.key === itemKey) || null;
  const known = store.item(itemKey) || own || { key: itemKey, title: itemKey, desc: '', kind: 'plugin', hasLogo: false };
  const [got, setGot] = useState({ detail: null, error: null });
  const read = useCallback(() => store.detail(itemKey).then((detail) => setGot({ detail, error: null }), (error) => setGot((g) => ({ ...g, error }))), [store, itemKey]);
  useEffect(() => { if (!offline) void read(); }, [read, offline, own?.version]);
  const { detail, error } = got;
  const item = { ...known, ...(detail || {}) };
  const logos = useLogos(store, item.hasLogo ? [itemKey] : []);
  const src = item.hasLogo ? logos[itemKey] : '';
  const text = pickText(t, itemKey);
  const asks = text?.asks || detail?.prompts?.slice(0, 4) || [];
  const scene = !!pickScene(t, itemKey);
  const [past, setPast] = useState(false); // 머리의 이름은 큰 이름이 지나간 뒤에
  const doing = own ? state.busy[own.id] : state.busy[itemKey];
  const { act, toggle } = toolActs(own);
  const cta = own ? (act && act !== 'checking' ? act : '') : 'add';
  const ask = (words) => {
    haptic('tap');
    aiDraft(c.room, c.room.user?.id, 'new').set('text', (now) => (now?.trim() ? `${now.trimEnd()}\n\n${words}` : words));
    c.newTask();
  };
  const press = () => { if (doing) return; if (own) { haptic('tap'); doer.act(own, act); } else void doer.add(item); };
  const name = item.title || item.name;
  return (
    <div className={`screen pt-screen pt-detail tools-ui${past ? ' past' : ''}${scene ? '' : ' plain'}`}>
      <Header title={past ? name : ''} onBack={c.back} right={own ? <HeadMenu title={name} items={[
        own.needs?.length && act !== 'fields' ? { id: 'values', icon: 'Edit', label: 'tools.menu.values', run: () => doer.can() && doer.show({ type: 'fields', tool: own }) } : null,
        own.account ? { id: 'logout', icon: 'Exit', label: 'tools.menu.logout', run: () => { void doer.run('logout', own); } } : null,
        { id: 'remove', icon: 'Trash', label: 'tools.menu.remove', danger: true, run: () => doer.can() && doer.show({ type: 'remove', tool: own }) },
      ]} /> : null} />
      <MacBanner remote={c.room.remote} macs={macs.macs} mac={macs.mac} off={macs.off} />
      <div className={`scroll list-scroll${cta ? ' has-cta' : ''}`} onScroll={(e) => { const on = e.currentTarget.scrollTop > 130; if (on !== past) setPast(on); }}>
        <div className="pt-hero">
          <ToolLogo item={item} src={src} size={76} />
          <h2>{name}</h2>
          <p>{text?.short || detail?.long || item.desc}</p>
          {scene ? <ToolScene item={item} src={src} small /> : null}
        </div>
        <div className="pt-body">
          {own && toggle ? <label className="pt-use"><span>{t('tools.detail.use')}</span>{act === 'checking' || (doing && doing !== 'setOn' && !act) ? <i className="spin" role="status" aria-label={t(act ? 'tools.checking' : 'ui.busy')} /> : null}<OnOff tool={own} doer={doer} t={t} /></label> : null}
          {own && toolBad(own) && own.error ? <p className="pt-why">{own.error}</p> : null}
          {asks.length ? <section><h2 className="pt-h"><span>{t('tools.detail.try')}</span></h2>{asks.map((a) => <button key={a} type="button" className="pt-try" onClick={() => ask(a)}><span>{a}</span><Icon.Go size={17} /></button>)}</section> : null}
          {detail?.parts?.length || (!offline && !detail) ? (
            <section>
              <h2 className="pt-h"><span>{t('tools.detail.parts')}</span></h2>
              {!detail && !error ? <Waiting rows={3} /> : null}
              {!detail && error ? <FailRow text={errorText(error)} onRetry={read} /> : null}
              {detail?.parts?.map((p, i) => { const Glyph = Icon[PART_ICON[p.kind] || 'Doc']; return (
                <div className="pt-row part" key={`${p.kind}:${p.name}:${i}`}><span className="tool-lg tile" style={{ '--lg': '44px' }} aria-hidden="true"><Glyph size={20} sw={1.5} /></span><span className="pt-tx"><b>{p.name}</b><span>{[t(`tools.part.${p.kind}`), p.kind === 'mcp' ? [p.host, p.command].filter(Boolean).join(' · ') : p.desc].filter(Boolean).join(' · ')}</span></span></div>
              ); })}
            </section>
          ) : null}
          <dl className="pt-kv">
            <div><dt>{t('tools.detail.agents')}</dt><dd><ToolAgents size={18} /></dd></div>
            {own?.version || detail?.version ? <div><dt>{t('tools.detail.version')}</dt><dd>{own?.version || detail.version}</dd></div> : null}
            {detail?.license ? <div><dt>{t('tools.detail.license')}</dt><dd>{detail.license}</dd></div> : null}
          </dl>
        </div>
      </div>
      {cta ? <div className="pt-cta"><button type="button" className={doing ? 'busy' : ''} aria-busy={!!doing || undefined} disabled={offline} onClick={press}><span className={doing ? 'in-busy' : ''}>{t(cta === 'add' ? 'tools.add' : ACT_TEXT[cta])}</span>{doing ? <i className="spin" aria-label={t('tools.adding')} /> : null}</button></div> : null}
      {offline ? null : kit.sheet}
    </div>
  );
}
