import React, { useCallback, useEffect, useState } from 'react';
import { BusyButton, Icon, Modal, Seg, Select, Toggle } from '../ui.jsx';
import { useBusy } from './ServiceBotParts.jsx';
import { agoText } from '../lib/serviceBots.js';
import { connStatusOf } from '../../core/serviceBotText.mjs';
import { JIRA_GROUPS } from '../../core/hookPresets/jira.mjs';
import { ManualHook } from './ServiceBotGitlab.jsx';

// Jira 연결 화면(서비스 봇 설계안 4.3 Jira·7.3.2·7.3.3·7.9, 목업 07·40, 9절 PR 10). 서버는 server/src/connectors/jira.js 예요.
//   JiraMineRows    설정 › 연결 › 내 연결: Jira 사이트(Cloud·Data Center)·답 계정·부르는 접두어·웹훅 상태·[토큰 바꾸기]·[끊기]·[Jira 연결 더하기]
//   JiraConnect     아직 켜지 않은 봇의 [Jira 연결] 흐름(사이트 → 프로젝트 → 웹훅, 관리자가 아니면 손으로 만들기 안내)
//   JiraBotBody     봇 연결 탭 Jira 카드 안: 프로젝트·[빼기]·[프로젝트 더하기]·웹훅 상태·받은 호출 목록·비밀값 바꾸기
//   JiraRuleFields  트리거 탭 규칙 시트의 Jira 칸(묶음 6개·프로젝트·바뀐 상태·내 행동 빼기)

/** 설정 › 연결의 Jira 자료(GET /api/svc-connect/jira) */
export function useJira(enabled) {
  const [data, setData] = useState(null);
  const load = useCallback(async () => {
    if (!enabled) return;
    try { setData(await window.room.api('GET', '/api/svc-connect/jira')); } catch { setData(null); }
  }, [enabled]);
  useEffect(() => {
    void load();
    if (!enabled) return undefined;
    return window.room.onEvent?.((msg) => { if (msg?.type === 'svc.connections') void load(); });
  }, [enabled, load]);
  return { data, load };
}

const cloudOf = (site) => { try { return /\.atlassian\.net$/i.test(new URL(site).hostname); } catch { return true; } };

/** Jira 연결 더하기·토큰 바꾸기 창 */
export function JiraTokenDialog({ conn = null, onClose, onToast, onSaved }) {
  const [site, setSite] = useState(conn?.site || '');
  const [flavor, setFlavor] = useState(conn?.flavor || 'cloud');
  const [touched, setTouched] = useState(!!conn);
  const [email, setEmail] = useState(conn?.email || '');
  const [token, setToken] = useState('');
  const [prefix, setPrefix] = useState(conn?.prefix || '/ohabout');
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const f = touched ? flavor : cloudOf(site) ? 'cloud' : 'dc';
  const save = () => run('save', async () => {
    setError('');
    try {
      const r = await window.room.api('POST', '/api/svc-connect/jira', { ...(conn ? { id: conn.id } : {}), site: site.trim(), flavor: f, email: f === 'cloud' ? email.trim() : '', token: token.trim(), prefix: prefix.trim() });
      onToast(conn ? 'Jira 토큰을 바꿨어요.' : `Jira ${r.connection.host} 를 이었어요 · 답 계정 ${r.connection.account}`);
      onSaved?.(r.connection);
      onClose();
    } catch (e) { setError(e.message); }
  });
  const ok = site.trim() && token.trim().length >= 16 && (f !== 'cloud' || email.includes('@')) && prefix.trim();
  return (
    <Modal title={conn ? 'Jira 토큰 바꾸기' : 'Jira 연결 더하기'} desc="설정 › 연결 · 내 연결" icon={<Icon.Ticket size={18} />} onClose={onClose} lockOutside={!!busy}
      foot={<><button type="button" className="btn text" onClick={onClose}>취소</button><BusyButton className="btn primary" busy={busy === 'save'} busyText="확인하는 중" disabled={!ok || !!busy} onClick={save}>확인하고 잇기</BusyButton></>}>
      <div className="gh-create">
        <label className="svc-lab" htmlFor="jr-site">Jira 사이트 주소</label>
        <input id="jr-site" className="input" value={site} disabled={!!conn} placeholder="https://acme.atlassian.net" onChange={(e) => setSite(e.target.value)} />
        <div className="svc-lab">종류</div>
        <Seg value={f} onChange={(v) => { setFlavor(v); setTouched(true); }} options={[{ value: 'cloud', label: 'Jira Cloud' }, { value: 'dc', label: 'Data Center' }]} aria-label="Jira 종류" />
        {f === 'cloud' && <><label className="svc-lab" htmlFor="jr-mail">Atlassian 계정 이메일</label><input id="jr-mail" className="input" value={email} placeholder="kim@example.com" onChange={(e) => setEmail(e.target.value)} /></>}
        <label className="svc-lab" htmlFor="jr-token">{f === 'cloud' ? 'API 토큰' : '개인 액세스 토큰(PAT)'}</label>
        <input id="jr-token" className="input mono" type="password" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" />
        <small className="svc-mut">{f === 'cloud' ? 'id.atlassian.com › 보안 › API 토큰에서 만들어요.' : 'Jira 프로필 › 개인 액세스 토큰에서 만들어요.'} 답은 내 이름 + “🤖 ‘봇 이름’ · ohabout 서비스 봇” 머리말로 올라가요. 토큰은 내 권한 그대로라 좁힐 수 없어서, 봇의 이슈 전환·지우기는 늘 내 승인을 받아요.</small>
        <label className="svc-lab" htmlFor="jr-prefix">부르는 접두어 <small>Jira 멘션은 사람 계정이라, 답글의 이 낱말로 봇을 불러요</small></label>
        <input id="jr-prefix" className="input mono" value={prefix} maxLength={20} onChange={(e) => setPrefix(e.target.value)} />
        <small className="svc-mut">예: <code>{prefix || '/ohabout'} ci-guard 이 이슈 원인 봐 줘</code> · <code>@ci-guard</code> 꼴도 받아요</small>
        <small className="svc-mut"><Icon.Lock size={11} />토큰은 서버에 잠가 두고 다시 보이지 않아요.</small>
        {error && <p className="svc-setup-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

const HOOK = { ok: '웹훅 받는 중', manual: '웹훅을 손으로 만들어야 해요', failed: '웹훅을 만들지 못했어요' };
/** 설정 › 연결 › 내 연결의 Jira 줄들 */
export function JiraMineRows({ jr, onToast, onDrop }) {
  const d = jr.data;
  const [dialog, setDialog] = useState(null);
  const [sure, setSure] = useState(null);
  if (!d) return null;
  return (
    <>
      {d.connections.map((c) => {
        const chip = connStatusOf(c.status);
        return (
          <div key={c.id} className={`conn-row${c.status === 'relogin' ? ` ${chip.tone}` : ''}`} data-conn={c.id}>
            <span className="conn-icon" aria-hidden="true"><Icon.Ticket size={17} /></span>
            <div className="conn-text">
              <b>Jira · {c.host}</b>
              <small>답 계정 {c.account} · {c.flavor === 'cloud' ? 'Cloud' : 'Data Center'} · 부르는 말 <code>{c.prefix}</code>{c.projects.length ? ` · ${c.projects.join(', ')}` : ''}{c.hook ? ` · ${HOOK[c.hook.state] || c.hook.state}` : ''}{c.lastDeliveryAt ? ` · 마지막 호출 ${agoText(c.lastDeliveryAt)}` : ''}</small>
              {c.lastError && c.status === 'relogin' && <small className="conn-bad">{c.lastError}</small>}
            </div>
            <span className={`svc-st ${chip.tone}`}>{chip.tone === 'ok' ? <Icon.Check size={11} /> : <Icon.Clock size={11} />}{chip.label}</span>
            <button type="button" className="btn sm" onClick={() => setDialog({ edit: c })}>토큰 바꾸기</button>
            {sure === c.id
              ? <><button type="button" className="btn sm text" onClick={() => setSure(null)}>그대로 두기</button><BusyButton className="btn sm danger" onClick={async () => { await onDrop(c); onToast('Jira 연결을 끊었어요. API 토큰은 Atlassian 계정 설정에서 지워 주세요.'); setSure(null); }}>끊기</BusyButton></>
              : <button type="button" className="btn sm" onClick={() => setSure(c.id)} title="끊으면 서버가 만든 웹훅을 지우고 이 연결을 쓰는 트리거가 멈춰요">끊기</button>}
          </div>
        );
      })}
      <div className="conn-row">
        <span className="conn-icon gray" aria-hidden="true"><Icon.Ticket size={16} /></span>
        <div className="conn-text"><b>Jira</b><small>{d.connections.length ? '다른 Jira 사이트를 더 이을 수 있어요.' : 'Jira Cloud(이메일 + API 토큰) 또는 Data Center(개인 토큰)를 이어요. 봇의 답은 내 이름 + 머리말로 올라가요.'}</small></div>
        <button type="button" className="btn sm primary" disabled={!d.usable} title={d.usable ? undefined : '서버 공개 주소를 먼저 고쳐야 해요'} onClick={() => setDialog({ add: true })}><Icon.Plus size={12} />Jira 연결 더하기</button>
      </div>
      {dialog?.add && <JiraTokenDialog onClose={() => setDialog(null)} onToast={onToast} onSaved={jr.load} />}
      {dialog?.edit && <JiraTokenDialog conn={dialog.edit} onClose={() => setDialog(null)} onToast={onToast} onSaved={jr.load} />}
    </>
  );
}

function KeyPicker({ connId, chosen, onChange, exclude = [] }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!connId) return undefined;
    let live = true;
    window.room.api('GET', `/api/svc-connect/jira/${connId}/projects`).then((r) => { if (live) setList(r.projects || []); }, (e) => { if (live) { setList([]); setError(e.message); } });
    return () => { live = false; };
  }, [connId]);
  const shown = (list || []).filter((p) => !exclude.includes(p.key));
  if (list === null) return <p className="svc-mut">프로젝트를 불러오는 중</p>;
  return (
    <>
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
      {!shown.length && !error && <p className="svc-mut gh-empty">이 토큰으로 보이는 프로젝트가 없어요.</p>}
      {shown.length > 0 && (
        <div className="gh-repos" role="group" aria-label="Jira 프로젝트">
          {shown.map((p) => (
            <label key={p.key} className={`gh-repo${chosen.includes(p.key) ? ' on' : ''}`}>
              <input type="checkbox" checked={chosen.includes(p.key)} onChange={(e) => onChange(e.target.checked ? [...chosen, p.key] : chosen.filter((x) => x !== p.key))} />
              <Icon.Ticket size={13} /><code>{p.key}</code><span className="svc-mut">{p.name}</span>
            </label>
          ))}
        </div>
      )}
    </>
  );
}

/** 아직 켜지 않은 봇의 Jira 연결 흐름 */
export function JiraConnect({ bot, jr, preset = [], onToast, onDone, compact = false }) {
  const conns = jr.data?.connections || [];
  const [connId, setConnId] = useState(null);
  const [chosen, setChosen] = useState(preset);
  const [manual, setManual] = useState(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  if (!jr.data) return <p className="svc-mut">Jira 연결을 확인하는 중</p>;
  const cid = connId ?? conns.find((c) => c.status === 'ok')?.id ?? null;
  const conn = conns.find((c) => c.id === cid);
  const connect = () => run('on', async () => {
    setError('');
    try {
      const r = await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/jira`, { connectionId: cid, scopes: chosen });
      onToast(`Jira 를 켰어요 · 프로젝트 ${chosen.join(', ')}`);
      if (r.setup?.manual) setManual(r.setup.manual);
      else onDone?.();
    } catch (e) { setError(e.message); }
  });
  const step = !conns.length ? 0 : manual ? 2 : 1;
  return (
    <div className={`gh-flow${compact ? ' compact' : ''}`}>
      <ol className="gh-steps" aria-label="연결 단계">
        {['내 Jira 연결', '프로젝트 선택', '웹훅'].map((t, i) => <li key={t} className={i < step ? 'done' : i === step ? 'now' : ''}><i aria-hidden="true">{i < step ? <Icon.Check size={10} /> : i + 1}</i>{t}</li>)}
      </ol>
      <div className="gh-how"><span className="svc-mut">부르는 법</span><code>{conn?.prefix || '/ohabout'} {bot.handle} 할 말</code><span className="svc-mut">또는</span><code>@{bot.handle}</code><span className="svc-mut">또는</span><code>라벨 ohabout:{bot.handle}</code></div>
      {step === 0 && (
        <div className="gh-line"><span>먼저 Jira 사이트와 토큰을 이어요. 한 번 이으면 다음 봇부터는 프로젝트만 선택해요.</span>
          <button type="button" className="btn sm primary" disabled={!jr.data.usable} onClick={() => setAdding(true)}>Jira 연결 더하기</button></div>
      )}
      {step === 1 && (
        <>
          {conns.length > 1 && <Select size="sm" value={String(cid ?? '')} onChange={(v) => setConnId(Number(v))} aria-label="Jira 연결" options={conns.map((c) => ({ value: String(c.id), label: `${c.host} · ${c.account}` }))} />}
          <KeyPicker connId={cid} chosen={chosen} onChange={setChosen} />
          <div className="gh-line">
            <button type="button" className="link-btn" onClick={() => setAdding(true)}>다른 Jira 사이트 더하기</button>
            <span className="grow" />
            <BusyButton className="btn sm primary" busy={busy === 'on'} busyText="웹훅 만드는 중" disabled={!chosen.length || !cid || !!busy} onClick={connect}>연결</BusyButton>
          </div>
        </>
      )}
      {step === 2 && (
        <>
          <ManualHook provider="jira" manual={manual} onToast={onToast} />
          <div className="gh-line"><span className="grow" /><button type="button" className="btn sm primary" onClick={() => onDone?.()}>다 했어요</button></div>
        </>
      )}
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
      {adding && <JiraTokenDialog onClose={() => setAdding(false)} onToast={onToast} onSaved={jr.load} />}
    </div>
  );
}

/** 봇 연결 탭 Jira 카드 안 */
export function JiraBotBody({ bot, k, jrBot, onToast, onReload }) {
  const d = jrBot.data;
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState([]);
  const [calls, setCalls] = useState(false);
  const [busy, run] = useBusy();
  const scopes = k.scopes || [];
  const save = (next, msg) => run('save', async () => {
    try { await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/jira`, { scopes: next }); await onReload(); await jrBot.load(); onToast(msg); setAdding(false); setChosen([]); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const retry = async () => {
    try { const r = await window.room.api('POST', `/api/svc-connect/jira/${k.connectionId}/hook`, {}); await jrBot.load(); onToast(r.hook?.state === 'ok' ? 'Jira 웹훅을 만들었어요.' : '아직 웹훅을 만들 수 없어요. 관리자 안내를 보내 주세요.'); } catch (e) { onToast(e.message, null, 'error'); }
  };
  const rotate = () => run('rotate', async () => {
    try { const r = await window.room.api('POST', `/api/svc-connect/jira/${k.connectionId}/secret`, {}); await jrBot.load(); onToast(r.updated ? '비밀값을 바꾸고 Jira 웹훅에도 넣었어요.' : '비밀값을 바꿨어요. 손으로 만든 웹훅에 새 값을 넣어 주세요(옛 값은 10분 더 받아요).'); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const hook = d?.hook;
  return (
    <div className="svc-conn-list">
      {scopes.map((s) => (
        <div key={s} className="svc-conn-row">
          <Icon.Ticket size={13} /><code className="svc-scope">{s}</code>
          <span className="grow" />
          <button type="button" className="btn sm text" disabled={!!busy || scopes.length < 2} title={scopes.length < 2 ? '프로젝트가 하나뿐이면 [이 봇에서 빼기]로 연결을 빼요' : undefined}
            onClick={() => save(scopes.filter((x) => x !== s), `${s} 를 이 봇에서 뺐어요.`)}>빼기</button>
        </div>
      ))}
      {!adding && (
        <div className="svc-conn-row">
          <button type="button" className="btn sm" onClick={() => setAdding(true)}><Icon.Plus size={12} />프로젝트 더하기</button>
          <span className={`svc-mut${hook?.state === 'failed' ? ' bad' : hook?.state === 'manual' ? ' warn' : ''}`}>{hook ? `${HOOK[hook.state] || hook.state}${hook.lastEventAt ? ` · 마지막 호출 ${agoText(hook.lastEventAt)}` : ''}` : ''}</span>
          <span className="grow" />
          <button type="button" className="btn sm text" onClick={() => setCalls(!calls)}>받은 호출 {(d?.deliveries || []).length}</button>
          <BusyButton className="btn sm text" onClick={rotate}>비밀값 바꾸기</BusyButton>
        </div>
      )}
      {adding && (
        <div className="gh-add">
          <KeyPicker connId={k.connectionId} chosen={chosen} onChange={setChosen} exclude={scopes} />
          <div className="gh-line">
            <span className="grow" />
            <button type="button" className="btn sm text" onClick={() => setAdding(false)}>취소</button>
            <BusyButton className="btn sm primary" disabled={!chosen.length || !!busy} onClick={() => save([...scopes, ...chosen], `프로젝트 ${chosen.join(', ')} 를 더했어요.`)}>더하기</BusyButton>
          </div>
        </div>
      )}
      {calls && (
        <div className="gh-deliveries">
          {(d?.deliveries || []).map((x) => <small key={x.id} className="gh-delivery"><span>{agoText(x.at)}</span><code>{x.event || '-'}</code><span className={`svc-code${x.status >= 400 ? ' bad' : ' ok'}`}>{x.status}</span><span className="svc-mut">{x.result}</span></small>)}
          {!(d?.deliveries || []).length && <small className="svc-mut">아직 받은 호출이 없어요.</small>}
        </div>
      )}
      {d?.manual && <ManualHook provider="jira" manual={d.manual} onToast={onToast} onRetry={retry} />}
      {d && !d.linked && <div className="svc-conn-band warn"><Icon.Info size={13} /><span>Jira 계정을 이어야 내 답글·바꾸기를 거를 수 있어요.</span></div>}
    </div>
  );
}

/** Jira 카드 요약 줄(목업 07): "acme.atlassian.net · SHOP, PPP · 답 계정 나주인" */
export function jiraSub(k, d) {
  const c = (d?.connections || []).find((x) => x.id === k.connectionId);
  return [c?.host || k.connection?.label, (k.scopes || []).join(', '), c ? `답 계정 ${c.account}` : ''].filter(Boolean).join(' · ');
}

// ---------- 트리거 탭 규칙 칸

export const JIRA_RULE_DEFAULT = { groups: [], projects: [], statuses: [], issueTypes: [], labels: [], skipOwn: true };
export const jiraRuleOf = (events) => ({ ...JIRA_RULE_DEFAULT, ...(events || {}) });
export const jiraRuleOut = (r) => ({ groups: r.groups, projects: r.projects, statuses: r.statuses, issueTypes: r.issueTypes, labels: r.labels, skipOwn: r.skipOwn });
const list = (v) => v.split(',').map((x) => x.trim()).filter(Boolean);

export function JiraRuleFields({ rule, setRule, scopes = [], prefix = '/ohabout', handle = '' }) {
  const set = (patch) => setRule({ ...rule, ...patch });
  return (
    <>
      <div className="svc-form-row">
        <span className="svc-form-k">출처</span>
        <div className="svc-form-v">
          <div className="gh-src"><Icon.Ticket size={14} /><b>Jira</b>
            <div className="gh-repo-chips">
              {scopes.map((s) => (
                <label key={s} className={`gh-repo sm${rule.projects.includes(s) ? ' on' : ''}`}>
                  <input type="checkbox" checked={rule.projects.includes(s)} onChange={(e) => set({ projects: e.target.checked ? [...rule.projects, s] : rule.projects.filter((x) => x !== s) })} /><code>{s}</code>
                </label>
              ))}
            </div>
          </div>
          <small className="svc-mut">{rule.projects.length ? '선택한 프로젝트만' : '연결 탭에서 선택한 프로젝트 모두'}</small>
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">무엇<small>이벤트 묶음 {JIRA_GROUPS.length}</small></span>
        <div className="svc-form-v">
          <div className="svc-events gh-groups">
            {JIRA_GROUPS.map((g) => (
              <label key={g.id} className={`svc-event${rule.groups.includes(g.id) ? ' on' : ''}`}>
                <Toggle checked={rule.groups.includes(g.id)} label={g.label} onChange={(on) => set({ groups: on ? [...rule.groups, g.id] : rule.groups.filter((x) => x !== g.id) })} />
                <span>{g.label}</span>
              </label>
            ))}
          </div>
          {rule.groups.includes('status') && <div className="svc-form-line"><span className="svc-mut">바뀐 뒤 상태</span><input className="input sm" value={rule.statuses.join(', ')} placeholder="완료, 검토 중 (비우면 모든 전환)" onChange={(e) => set({ statuses: list(e.target.value) })} aria-label="바뀐 뒤 상태" /></div>}
          {rule.groups.includes('label') && <div className="svc-form-line"><span className="svc-mut">라벨 이름</span><input className="input sm" value={rule.labels.join(', ')} placeholder="bug, urgent (비우면 모두)" onChange={(e) => set({ labels: list(e.target.value) })} aria-label="라벨 이름" /></div>}
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">거르기</span>
        <div className="svc-form-v gh-filters">
          <div className="svc-form-line"><span className="svc-mut gh-fk">이슈 유형</span><input className="input sm" value={rule.issueTypes.join(', ')} placeholder="버그, 작업 (비우면 모두)" onChange={(e) => set({ issueTypes: list(e.target.value) })} aria-label="이슈 유형" /></div>
          <label className="svc-form-line"><span className="svc-mut gh-fk">내 행동 빼기</span><Toggle checked={rule.skipOwn} label="내 행동 빼기" onChange={(v) => set({ skipOwn: v })} /><span className="svc-mut">기본 켬</span></label>
          {rule.skipOwn
            ? <div className="svc-note gh-own"><Icon.Info size={14} /><span><b>내 행동은 봇을 깨우지 않아요.</b> 내가 만들거나 바꾼 이슈, 내 답글로는 시작하지 않아요. 직접 부르기(<code>{prefix} {handle}</code>)는 깨워요.</span></div>
            : <div className="svc-note warn gh-own"><Icon.Info size={14} /><span>내 글로도 깨어나요 · 고리 한도(같은 이슈 10분 3번·하루 20번)만 막아요.</span></div>}
        </div>
      </div>
    </>
  );
}
