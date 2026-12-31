// 도구 화면의 창(Mac): 연결(로그인) · 정보 입력 · 링크/명령으로 추가 · 마켓플레이스 추가 · 우리 회사 마켓 · 쓰던 도구 가져오기 · 함께 쓰는 도구 추가.
// 실패는 창 안에 한 줄로 두고 쓴 글은 그대로예요. 창 모양은 ui.jsx 의 Modal(bare), 치수는 tools.css.
import React, { useEffect, useId, useRef, useState } from 'react';
import { BusyButton, Icon, IconButton, LoadFail, Modal, PickBox } from '../ui.jsx';
import { AppMark } from '../ui/AppMark.jsx';
import { useT } from '../lib/i18n.jsx';
import { givenFields, keptNeed, useLogos, useToolState } from '../lib/tools.js';
import { PAIRS } from '../../core/toolPicks.mjs';
import { agentIconOf, agentNameOf } from '../lib/agentCatalog.js';
import AgentIcon from './AgentIcon.jsx';
import { AddMark, ToolAgents, ToolLogo } from './ToolsParts.jsx';

/** 이 창이 아직 열려 있는지. 닫은 뒤에 온 답이 그사이 연 다른 창을 닫거나 화면을 옮기지 않게 봐요 */
function useOpen() {
  const open = useRef(true);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  return open;
}

/** 제목 · 칸들 · 단추 줄이 있는 창. onSubmit 이 던지면 그 글을 창 안에 보이고, 되면 그 답으로 onDone(창을 닫았으면 부르지 않음). onLate: 닫은 뒤에 안 된 까닭. extra: 왼쪽 단추, 함수면 같은 길로 하는 손(act)을 받아요 */
function FormModal({ title, submit, why = '', busy = false, onSubmit, onDone, onLate = null, onClose, extra = null, children }) {
  const { t } = useT();
  const [error, setError] = useState('');
  const open = useOpen();
  const act = async (work) => {
    setError('');
    try { const r = await work(); if (open.current) onDone(r); } catch (e) { if (open.current) setError(e?.message || t('common.loadFail')); else onLate?.(e); }
  };
  const go = () => act(onSubmit);
  const btn = useRef(null);
  return (
    <Modal bare size="sm tools-dlg tools-ui" title={title} onClose={onClose}>
      <form className="tools-form" onSubmit={(e) => { e.preventDefault(); btn.current?.querySelector('.btn.primary')?.click(); }}>
        <h1>{title}</h1>
        <div className="tools-form-body">{children}</div>
        {error && <p className="tools-err" role="alert">{error}</p>}
        <div className="tools-foot" ref={btn}>
          {typeof extra === 'function' ? extra(act) : extra}
          <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
          <BusyButton className="btn primary" busy={busy} why={why} disabled={!!why} onClick={go}>{submit}</BusyButton>
        </div>
      </form>
    </Modal>
  );
}

/** 칸 하나. name: 보이는 이름(label)이 없는 칸을 화면 읽기가 부를 이름. 여러 줄이 든 값은 줄이 보이는 칸으로 */
function Line({ label, name, hint, value, onChange, placeholder, optional, secret = false, autoFocus = false, mono = false }) {
  const { t } = useT();
  const id = useId();
  const [shown, setShown] = useState(false);
  const [lines] = useState(() => !secret && /\n/.test(value));
  const same = { id, value, placeholder, autoFocus, spellCheck: false, autoComplete: 'off', autoCapitalize: 'off', onChange: (e) => onChange(e.target.value), 'aria-label': label ? undefined : name, 'aria-describedby': hint ? `${id}-h` : undefined };
  const input = lines ? <textarea {...same} className="input area mono" rows={4} /> : <input {...same} className={`input${mono ? ' mono' : ''}`} type={secret && !shown ? 'password' : 'text'} />;
  return (
    <div className="tools-field">
      {label && <label htmlFor={id}>{label}{optional && <small>{t('tools.values.optional')}</small>}</label>}
      {secret ? <span className="tools-secret">{input}<IconButton label={t(shown ? 'tools.values.hide' : 'tools.values.show')} onClick={() => setShown(!shown)}>{shown ? <Icon.EyeOff size={16} /> : <Icon.Eye size={16} />}</IconButton></span> : input}
      {hint && <span id={`${id}-h`} className="tools-hint">{hint}</span>}
    </div>
  );
}

/** 두 로고를 잇는 연결 창. 누르면 브라우저가 열리고, 끝나면 저절로 닫혀요 */
export function ConnectDialog({ store, tool, onClose, onDone }) {
  const { t } = useT();
  const logos = useLogos(store, tool.hasLogo ? [tool.key] : []);
  const { busy } = useToolState(store);
  const waiting = busy[tool.id] === 'login';
  const [error, setError] = useState('');
  const open = useOpen();
  const login = async () => {
    setError('');
    try {
      const mine = await store.run('login', tool.id);
      if (open.current && mine) onDone(mine.tools?.find((x) => x.id === tool.id));
    } catch (e) { if (open.current && e?.code !== 'cancelled') setError(e?.message || t('tools.failed')); }
  };
  const close = () => { if (waiting) void Promise.resolve(store.cancelLogin(tool.id)).catch(() => {}); onClose(); };
  return (
    <Modal bare size="sm tools-dlg narrow tools-ui" title={t('tools.connect.title', { name: tool.title })} onClose={close}>
      <div className="tools-connect">
        <div className="tool-chain"><AppMark size={60} /><s /><ToolLogo item={tool} src={tool.hasLogo ? logos[tool.key] : ''} size={60} /></div>
        <h1>{t('tools.connect.title', { name: tool.title })}</h1>
        <p aria-live="polite">{waiting ? t('tools.connect.waiting') : t('tools.connect.sub')}</p>
        <ToolAgents size={20} />
        <button type="button" className={`btn primary${waiting ? ' busy' : ''}`} data-autofocus="" aria-busy={waiting || undefined} aria-disabled={waiting || undefined} onClick={waiting ? undefined : login}>{waiting ? <i className="spin" aria-label={t('tools.connect.waiting')} /> : t('tools.login')}</button>
        {error && <p className="tools-err" role="alert">{error}</p>}
        <button type="button" className="later" onClick={close}>{waiting ? t('common.cancel') : t('tools.connect.later')}</button>
      </div>
    </Modal>
  );
}

export function FieldsDialog({ store, tool, onClose, onDone }) {
  const { t } = useT();
  const needs = tool.needs || [];
  const [values, setValues] = useState(() => Object.fromEntries(needs.map((n) => [n.key, n.secret ? '' : n.value || ''])));
  const missing = needs.find((n) => n.required && !n.value && !n.filled && !String(values[n.key] || '').trim());
  return (
    <FormModal title={t('tools.values.title', { name: tool.title })} submit={t('common.save')} why={missing ? missing.label || missing.key : ''} onClose={onClose} onDone={(mine) => { if (mine) onDone(mine.tools?.find((x) => x.id === tool.id)); }} onSubmit={() => store.run('setFields', tool.id, givenFields(needs, values))}>
      {needs.map((n, i) => <Line key={n.key} label={n.label || n.key} hint={n.hint || (keptNeed(n) ? t('tools.values.keep') : '')} secret={n.secret} optional={!n.required} autoFocus={i === 0} value={values[n.key]} placeholder={keptNeed(n) ? '••••••••' : ''} onChange={(v) => setValues({ ...values, [n.key]: v })} />)}
    </FormModal>
  );
}

export function LinkDialog({ store, onClose, onAdded }) {
  const { t } = useT();
  const [url, setUrl] = useState('');
  return (
    <FormModal title={t('tools.link.title')} submit={t('tools.add')} why={url.trim() ? '' : t('tools.link.label')} onClose={onClose} onDone={onAdded} onSubmit={() => store.addDirect({ how: 'link', url: url.trim() })}>
      <Line name={t('tools.link.label')} hint={t('tools.link.hint')} placeholder="github.com/acme/agent-tools" value={url} onChange={setUrl} autoFocus />
    </FormModal>
  );
}

export function CommandDialog({ store, onClose, onAdded }) {
  const { t } = useT();
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const [env, setEnv] = useState([]);
  const put = (i, patch) => setEnv(env.map((x, n) => (n === i ? { ...x, ...patch } : x)));
  return (
    <FormModal title={t('tools.command.title')} submit={t('tools.add')} why={!name.trim() ? t('tools.command.name') : !command.trim() ? t('tools.command.command') : ''} onClose={onClose} onDone={onAdded}
      onSubmit={() => store.addDirect({ how: 'command', name: name.trim(), command: command.trim(), env: env.filter((x) => x.key.trim()).map((x) => ({ key: x.key.trim(), value: x.value })) })}>
      <Line label={t('tools.command.name')} placeholder={t('tools.command.namePh')} value={name} onChange={setName} autoFocus />
      <Line label={t('tools.command.command')} placeholder="npx -y @acme/orders-mcp" value={command} onChange={setCommand} mono />
      {env.length > 0 && <div className="tools-field"><label>{t('tools.command.env')}</label>
        {env.map((x, i) => (
          <div className="tools-env" key={i}>
            <input className="input mono" aria-label={t('tools.command.envKey')} placeholder={t('tools.command.envKey')} spellCheck={false} autoFocus value={x.key} onChange={(e) => put(i, { key: e.target.value })} />
            <input className="input mono" aria-label={t('tools.command.envValue')} placeholder={t('tools.command.envValue')} spellCheck={false} value={x.value} onChange={(e) => put(i, { value: e.target.value })} />
            <IconButton label={t('tools.command.envRemove')} onClick={() => setEnv(env.filter((_, n) => n !== i))}><Icon.Close size={14} /></IconButton>
          </div>
        ))}</div>}
      <button type="button" className="btn text sm tools-env-add" onClick={() => setEnv([...env, { key: '', value: '' }])}><Icon.Plus size={14} />{t('tools.command.envAdd')}</button>
    </FormModal>
  );
}

export function MarketDialog({ store, onClose, onAdded }) {
  const { t } = useT();
  const [url, setUrl] = useState('');
  return (
    <FormModal title={t('tools.marketAdd.title')} submit={t('tools.add')} why={url.trim() ? '' : t('tools.marketAdd.label')} onClose={onClose} onDone={onAdded} onSubmit={() => store.marketAdd(url.trim())}>
      <Line name={t('tools.marketAdd.label')} hint={t('tools.marketAdd.hint')} placeholder="acme/agent-tools" value={url} onChange={setUrl} autoFocus />
    </FormModal>
  );
}

/** 회사 관리자가 정하는 우리 회사 마켓의 주소 */
export function CompanyDialog({ store, market, onClose, onAdded }) {
  const { t } = useT();
  const [url, setUrl] = useState(market?.url || '');
  return (
    <FormModal title={t('tools.companyMarket.title')} submit={t('common.save')} why={url.trim() ? '' : t('tools.marketAdd.label')} onClose={onClose} onDone={onAdded} onSubmit={() => store.company(url.trim())}
      extra={market?.url ? (act) => <BusyButton className="btn text start" onClick={() => act(() => store.company(''))}>{t('tools.companyMarket.off')}</BusyButton> : null}>
      <Line name={t('tools.marketAdd.label')} hint={t('tools.marketAdd.hint')} placeholder="acme/agent-tools" value={url} onChange={setUrl} autoFocus />
    </FormModal>
  );
}

/** 다른 에이전트에 이미 연결해 둔 도구 골라 추가. 처음에는 그만 본 것과 지운 것(hidden)을 빼고 모두 고름 */
export function FoundDialog({ store, onClose, onDone, onLate }) {
  const { t } = useT();
  const { found, foundError, importing } = useToolState(store);
  const rows = (found || []).filter((x) => !x.blocked);
  const [flips, setFlips] = useState(() => new Set()); // 처음과 다르게 고른 것
  const logos = useLogos(store, rows.filter((x) => x.hasLogo).map((x) => x.key));
  useEffect(() => { void store.loadFound(); }, [store]);
  const on = (x) => flips.has(x.id) === !!x.hidden;
  const ids = rows.filter(on).map((x) => x.id);
  const all = ids.length === rows.length;
  const flip = (id) => { const next = new Set(flips); if (!next.delete(id)) next.add(id); setFlips(next); };
  if (foundError && !rows.length) return <Modal bare size="sm tools-dlg tools-ui" title={t('tools.found.dialog')} onClose={onClose}><div className="tools-form"><h1>{t('tools.found.dialog')}</h1><LoadFail local error={foundError} onRetry={() => store.loadFound()} /></div></Modal>;
  if (found && !rows.length) return <Modal bare size="sm tools-dlg tools-ui" title={t('tools.found.dialog')} onClose={onClose}><div className="tools-form"><h1>{t('tools.found.dialog')}</h1><p className="tools-hint">{t('tools.found.none')}</p><div className="tools-foot"><button type="button" className="btn primary" onClick={onClose}>{t('common.ok')}</button></div></div></Modal>;
  return (
    <FormModal title={t('tools.found.dialog')} submit={ids.length ? t('tools.found.selected', { n: ids.length }) : t('tools.add')} why={ids.length ? '' : t('tools.found.pick')} busy={importing} onClose={onClose} onLate={onLate} onDone={(mine) => { if (mine) onDone(); }} onSubmit={() => store.importTools(ids)}
      extra={rows.length > 1 ? <button type="button" className="tools-pick-all start" role="checkbox" aria-checked={all ? true : ids.length ? 'mixed' : false} onClick={() => setFlips(new Set(rows.filter((x) => !!x.hidden !== all).map((x) => x.id)))}><PickBox state={all ? 'on' : ids.length ? 'mixed' : 'off'} />{t('tools.found.selectAll')}</button> : null}>
      <div className="tools-pick">
        {rows.map((x) => {
          const from = [].concat(x.from || []);
          return (
            <button key={x.id} type="button" className="tools-pick-row" role="checkbox" aria-checked={on(x)} aria-label={`${x.title}, ${from.map(agentNameOf).join(', ')}`} onClick={() => flip(x.id)}>
              <PickBox state={on(x) ? 'on' : 'off'} />
              <ToolLogo item={x} src={x.hasLogo ? logos[x.key] : ''} size={36} />
              <span className="tool-tx"><b>{x.title}</b><span>{[t(`tools.kinds.${x.kind}`), x.desc].filter(Boolean).join(' · ')}</span></span>
              <span className="tool-agents" style={{ '--ag': '16px' }} title={from.map(agentNameOf).join(', ')}>{from.slice(0, 4).map((id) => <i key={id}><AgentIcon icon={agentIconOf(id)} label={agentNameOf(id)} size={13} /></i>)}</span>
            </button>
          );
        })}
      </div>
    </FormModal>
  );
}

/** 함께 쓰면 좋은 도구를 한 번에. 하나씩 차례로 더하고, 로그인이 필요한 것은 그 줄에서 */
export function PairDialog({ store, id, doer, onClose }) {
  const { t } = useT();
  const { keys } = PAIRS.find((p) => p.id === id);
  const { busy, mine } = useToolState(store);
  const logos = useLogos(store, keys);
  const [running, setRunning] = useState(false);
  const left = keys.filter((k) => !store.mineOf(k));
  const addAll = async () => {
    setRunning(true);
    try { for (const k of left) await doer.add(store.item(k), { quiet: true }); } finally { setRunning(false); }
  };
  return (
    <Modal bare size="sm tools-dlg tools-ui" title={t(`tools.pairs.${id}`)} onClose={onClose}>
      <div className="tools-form">
        <h1>{t(`tools.pairs.${id}`)}</h1>
        <div className="tools-pick">
          {keys.map((k) => {
            const item = store.item(k);
            const own = mine?.tools.find((x) => x.key === k);
            const need = own?.state === 'login' || own?.state === 'fields' ? own.state : '';
            return (
              <div key={k} className="tools-pick-row">
                <ToolLogo item={item} src={logos[k]} size={44} />
                <span className="tool-tx"><b>{item.title}</b><span>{t(`tools.picks.${k}.short`)}</span></span>
                {need ? <button type="button" className="tool-pill" onClick={() => doer.act(own, need)}>{t(need === 'login' ? 'tools.login' : 'tools.fields')}</button>
                  : <AddMark name={item.title} busy={busy[k] === 'add'} added={!!own} onAdd={() => doer.add(item, { quiet: true })} />}
              </div>
            );
          })}
        </div>
        <div className="tools-foot">
          {left.length || running
            ? <><button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button><BusyButton className="btn primary" busy={running} onClick={addAll}>{t('tools.pairs.addAll')}</BusyButton></>
            : <button type="button" className="btn primary" onClick={onClose}>{t('tools.pairs.done')}</button>}
        </div>
      </div>
    </Modal>
  );
}
