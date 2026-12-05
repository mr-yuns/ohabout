import React, { useCallback, useEffect, useState } from 'react';
import { BusyButton, Icon, IconButton, Modal, Select } from '../ui.jsx';
import { useBusy } from './ServiceBotParts.jsx';
import { copyText } from '../lib/copy.js';
import { agoText, shortWhen } from '../lib/serviceBots.js';
import { connStatusOf } from '../../core/serviceBotText.mjs';

// GitLab 연결 화면(서비스 봇 설계안 4.3 GitLab·7.3.2·7.9, 목업 07·40, 9절 PR 10). 서버는 server/src/connectors/gitlab.js 예요.
//   GitlabMineRows   설정 › 연결 › 내 연결: GitLab 연결(주소·토큰 종류·웹훅 수·만료)·[토큰 바꾸기]·[끊기]·[GitLab 계정 잇기]·[GitLab 연결 더하기]
//   GitlabConnect    아직 켜지 않은 봇의 [GitLab 연결] 흐름(연결 고르기 → 프로젝트 고르기 → 서버가 웹훅을 만듦, 권한이 없으면 손으로 만들기 안내)
//   GitlabBotBody    봇 연결 탭 GitLab 카드 안: 프로젝트마다 웹훅 상태·[빼기]·[프로젝트 더하기]·손으로 만들기 안내
//   ManualHook       손으로 웹훅을 만들 때의 주소·비밀값·켤 이벤트(Jira 도 씀)
// 토큰은 서버에 잠가 두고 화면에는 다시 보이지 않아요.


/** 설정 › 연결·봇 화면이 함께 쓰는 GitLab 자료(GET /api/svc-connect/gitlab) */
export function useGitlab(enabled) {
  const [data, setData] = useState(null);
  const load = useCallback(async () => {
    if (!enabled) return;
    try { setData(await window.room.api('GET', '/api/svc-connect/gitlab')); } catch { setData(null); }
  }, [enabled]);
  useEffect(() => {
    void load();
    if (!enabled) return undefined;
    return window.room.onEvent?.((msg) => { if (msg?.type === 'svc.connections') void load(); });
  }, [enabled, load]);
  return { data, load };
}
/** 봇의 공급자 자료(GET /api/svc-bots/:id/<gitlab|jira>): 내 연결·이 봇의 웹훅 상태·손으로 만들기 안내 */
export function useProviderBot(provider, bot, on = true) {
  const [data, setData] = useState(null);
  const load = useCallback(async () => {
    if (!on) return;
    try { setData(await window.room.api('GET', `/api/svc-bots/${bot.id}/${provider}`)); } catch { setData(null); }
  }, [bot.id, on, provider]);
  useEffect(() => {
    void load();
    if (!on) return undefined;
    return window.room.onEvent?.((msg) => { if (msg?.type === 'svc.connections' || (msg?.type === 'svc.changed' && msg.botId === bot.id)) void load(); });
  }, [bot.id, on, load]);
  return { data, load };
}

function CopyLine({ label, value, secret = false, onToast }) {
  const [shown, setShown] = useState(!secret);
  return (
    <div className="ext-copy">
      <span className="svc-mut">{label}</span>
      <code>{shown ? value : '•'.repeat(Math.min(24, value.length))}</code>
      {secret && <button type="button" className="btn sm text" onClick={() => setShown(!shown)}>{shown ? '가리기' : '보기'}</button>}
      <IconButton label={`${label} 복사`} className="xs" onClick={async () => { await copyText(value); onToast?.(`${label}을(를) 복사했어요.`); }}><Icon.Copy size={12} /></IconButton>
    </div>
  );
}

/** Jira 웹훅 이벤트의 Jira 화면 이름 */
const JIRA_EVENT_NAME = { 'jira:issue_created': '이슈 생성됨(issue created)', 'jira:issue_updated': '이슈 업데이트됨(issue updated)', comment_created: '답글 생성됨(comment created)' };
/** 손으로 웹훅 만들기 안내: GitLab 은 프로젝트 설정 › 웹훅, Jira 는 관리자 웹훅 또는 자동화 "웹 요청 보내기" */
export function ManualHook({ provider, manual: given, onToast, onRetry = null }) {
  // 받기 비밀값은 처음 보여 줄 때부터 10분만 서버가 보여 줘요(secretHidden). 다시 보려면 새로 만들어요(서버 보안 검토 14번).
  const [fresh, setFresh] = useState(null);
  if (!given) return null;
  const manual = fresh || given;
  const jira = provider === 'jira';
  const regenerate = async () => {
    try {
      const r = await window.room.api('POST', `/api/svc-connect/${jira ? 'jira' : 'gitlab'}/${given.connectionId}/secret`, {});
      const next = jira ? r.manual : (r.secret ? { ...given, secret: r.secret, secretHidden: false } : null);
      if (next) setFresh(next);
      onToast?.(next ? '비밀값을 새로 만들었어요. 웹훅에 새 값을 넣어 주세요(옛 값은 10분 더 받아요).' : '비밀값을 새로 만들어 웹훅에도 넣었어요.');
    } catch (e) { onToast?.(e.message, null, 'error'); }
  };
  return (
    <div className="ext-manual" role="note">
      <div className="ext-manual-h"><Icon.Info size={13} /><b>{jira ? '웹훅을 손으로 만들어 주세요' : '이 토큰으로는 웹훅을 만들 수 없어요 · 손으로 만들어 주세요'}</b></div>
      <p className="svc-mut">{jira
        ? 'Jira 관리자가 아니라 서버가 웹훅을 만들지 못했어요. Jira 관리자에게 아래 안내를 보내거나, 프로젝트 관리자라면 Jira 자동화 “웹 요청 보내기”로 같은 주소를 부르게 해 주세요(헤더에 비밀값).'
        : 'GitLab 프로젝트의 설정 › 웹훅에서 아래 주소와 비밀 토큰으로 웹훅을 만들고 이벤트를 켜 주세요. Maintainer 토큰으로 바꾸면 서버가 대신 만들어요.'}</p>
      <CopyLine label="주소" value={manual.url} onToast={onToast} />
      {manual.secretHidden
        ? <div className="gh-line"><small className="svc-mut">{jira ? '비밀값' : '비밀 토큰'}은 처음 한 번만 보여 줘요. 다시 보려면 새로 만들어 웹훅에 넣어 주세요.</small><span className="grow" />{given.connectionId && <BusyButton className="btn sm" onClick={regenerate}>새로 만들기</BusyButton>}</div>
        : <>
          <CopyLine label={jira ? '비밀값' : '비밀 토큰'} value={manual.secret} secret onToast={onToast} />
          {jira && <CopyLine label="자동화 헤더" value={`${manual.header}: ${manual.secret}`} secret onToast={onToast} />}
        </>}
      {jira && manual.jql && <CopyLine label="JQL" value={manual.jql} onToast={onToast} />}
      <div className="ext-events"><span className="svc-mut">켤 이벤트</span>{(manual.events || []).map((e) => <span key={e} className="svc-chip">{JIRA_EVENT_NAME[e] || e}</span>)}</div>
      <div className="gh-line">
        {jira && <BusyButton className="btn sm" onClick={async () => { await copyText(manual.adminText); onToast?.('Jira 관리자에게 보낼 안내를 복사했어요.'); }}><Icon.Copy size={12} />관리자에게 보낼 안내 복사</BusyButton>}
        <span className="grow" />
        {onRetry && <BusyButton className="btn sm" onClick={onRetry}>다시 만들어 보기</BusyButton>}
        <small className="svc-mut">첫 전달이 오면 저절로 연결됨으로 바뀌어요.</small>
      </div>
    </div>
  );
}

/** GitLab 연결 더하기·토큰 바꾸기 창 */
export function GitlabTokenDialog({ conn = null, onClose, onToast, onSaved }) {
  const [baseUrl, setBaseUrl] = useState(conn?.baseUrl || 'https://gitlab.com');
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const save = () => run('save', async () => {
    setError('');
    try {
      const r = await window.room.api('POST', '/api/svc-connect/gitlab', { ...(conn ? { id: conn.id } : {}), baseUrl: baseUrl.trim(), token: token.trim() });
      onToast(conn ? 'GitLab 토큰을 바꿨어요.' : `GitLab ${r.connection.host} 를 이었어요${r.linked ? ' · 내 GitLab 계정도 이었어요' : ''}.`);
      onSaved?.(r.connection);
      onClose();
    } catch (e) { setError(e.message); }
  });
  return (
    <Modal title={conn ? 'GitLab 토큰 바꾸기' : 'GitLab 연결 더하기'} desc="설정 › 연결 · 내 연결" icon={<Icon.Branch size={18} />} onClose={onClose} lockOutside={!!busy}
      foot={<><button type="button" className="btn text" onClick={onClose}>취소</button><BusyButton className="btn primary" busy={busy === 'save'} busyText="확인하는 중" disabled={!baseUrl.trim() || token.trim().length < 16 || !!busy} onClick={save}>확인하고 잇기</BusyButton></>}>
      <div className="gh-create">
        <label className="svc-lab" htmlFor="gl-base">GitLab 주소 <small>gitlab.com 또는 회사 GitLab</small></label>
        <input id="gl-base" className="input" value={baseUrl} disabled={!!conn} placeholder="https://gitlab.example.com" onChange={(e) => setBaseUrl(e.target.value)} />
        <label className="svc-lab" htmlFor="gl-token">액세스 토큰</label>
        <input id="gl-token" className="input mono" type="password" value={token} placeholder="glpat-…" onChange={(e) => setToken(e.target.value)} autoComplete="off" />
        <div className="gl-kinds">
          <div><b>프로젝트·그룹 액세스 토큰(권해요)</b><small>역할 Maintainer · 범위 api. 답은 GitLab 이 만든 봇 사용자 이름으로 올라가고, 서버가 프로젝트 웹훅을 만들어요.</small></div>
          <div><b>개인 액세스 토큰</b><small>무료 등급처럼 프로젝트 토큰이 없을 때. 답은 내 이름 + “🤖 ‘봇 이름’ · ohabout 서비스 봇” 머리말로 올라가요.</small></div>
        </div>
        <small className="svc-mut"><Icon.Lock size={11} />토큰은 서버에 잠가 두고 다시 보이지 않아요. 에이전트에게는 건네지 않아요.</small>
        {error && <p className="svc-setup-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

function LinkDialog({ baseUrl, onClose, onToast, onSaved }) {
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const save = () => run('save', async () => {
    try { const r = await window.room.api('POST', '/api/svc-connect/gitlab/link', { baseUrl, token: token.trim() }); onToast(`GitLab ${r.identity.label} 계정을 이었어요.`); onSaved?.(); onClose(); } catch (e) { setError(e.message); }
  });
  return (
    <Modal title="GitLab 계정 잇기" desc={baseUrl.replace(/^https?:\/\//, '')} icon={<Icon.People size={18} />} onClose={onClose}
      foot={<><button type="button" className="btn text" onClick={onClose}>취소</button><BusyButton className="btn primary" disabled={token.trim().length < 16 || !!busy} onClick={save}>확인하고 잇기</BusyButton></>}>
      <div className="gh-create">
        <p>내 개인 액세스 토큰(범위 read_user)을 한 번 넣으면 서버가 내 GitLab 계정을 확인하고 토큰은 바로 버려요. 이으면 내 답글·MR 은 내 봇을 깨우지 않고, 다른 사람의 봇이 나를 알아봐요.</p>
        <input className="input mono" type="password" value={token} placeholder="glpat-…" onChange={(e) => setToken(e.target.value)} aria-label="개인 액세스 토큰" autoComplete="off" />
        {error && <p className="svc-setup-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

const kindText = (c) => (c.tokenKind === 'personal' ? `@${c.user?.username || c.account} · 개인 토큰(내 이름 + 머리말)` : `봇 사용자 ${c.user?.name || c.account} · ${c.tokenKind === 'group' ? '그룹' : '프로젝트'} 토큰`);

/** 설정 › 연결 › 내 연결의 GitLab 줄들 */
export function GitlabMineRows({ gl, onToast, onDrop }) {
  const d = gl.data;
  const [dialog, setDialog] = useState(null);
  const [sure, setSure] = useState(null);
  if (!d) return null;
  const linked = d.linked || [];
  return (
    <>
      {d.connections.map((c) => {
        const chip = connStatusOf(c.status);
        const hooks = c.hooks || [];
        const needs = hooks.filter((h) => h.state !== 'ok').length;
        return (
          <div key={c.id} className={`conn-row${['relogin', 'expiring'].includes(c.status) ? ` ${chip.tone}` : ''}`} data-conn={c.id}>
            <span className="conn-icon" aria-hidden="true"><Icon.Branch size={17} /></span>
            <div className="conn-text">
              <b>GitLab · {c.host}</b>
              <small>{kindText(c)} · 웹훅 {hooks.length}개{needs ? ` (손볼 것 ${needs})` : ''}{c.expiresAt ? ` · 토큰 ${shortWhen(c.expiresAt)}까지` : ''}{c.lastDeliveryAt ? ` · 마지막 전달 ${agoText(c.lastDeliveryAt)}` : ''}</small>
              {c.lastError && c.status === 'relogin' && <small className="conn-bad">{c.lastError}</small>}
              {c.tokenKind !== 'personal' && !linked.some((l) => l.extId.startsWith(`${c.host}/`)) && <small className="conn-warn">GitLab 계정을 이어야 내 행동을 거를 수 있어요.</small>}
            </div>
            <span className={`svc-st ${chip.tone}`}>{chip.tone === 'ok' ? <Icon.Check size={11} /> : <Icon.Clock size={11} />}{chip.label}</span>
            {c.tokenKind !== 'personal' && !linked.some((l) => l.extId.startsWith(`${c.host}/`)) && <button type="button" className="btn sm" onClick={() => setDialog({ link: c })}>계정 잇기</button>}
            <button type="button" className="btn sm" onClick={() => setDialog({ edit: c })}>토큰 바꾸기</button>
            {sure === c.id
              ? <><button type="button" className="btn sm text" onClick={() => setSure(null)}>그대로 두기</button><BusyButton className="btn sm danger" onClick={async () => { await onDrop(c); onToast('GitLab 웹훅을 지웠어요. 토큰은 GitLab 설정 › 액세스 토큰에서 지워 주세요.'); setSure(null); }}>끊기</BusyButton></>
              : <button type="button" className="btn sm" onClick={() => setSure(c.id)} title="끊으면 서버가 만든 웹훅을 지우고 이 연결을 쓰는 트리거가 멈춰요">끊기</button>}
          </div>
        );
      })}
      <div className="conn-row">
        <span className="conn-icon gray" aria-hidden="true"><Icon.Branch size={16} /></span>
        <div className="conn-text"><b>GitLab</b><small>{d.connections.length ? '다른 GitLab 주소나 다른 토큰을 더 이을 수 있어요.' : 'gitlab.com 또는 회사 GitLab 을 토큰으로 이어요. 봇에서 프로젝트를 선택하면 서버가 웹훅을 만들어요.'}</small></div>
        <button type="button" className="btn sm primary" disabled={!d.usable} title={d.usable ? undefined : '서버 공개 주소를 먼저 고쳐야 해요'} onClick={() => setDialog({ add: true })}><Icon.Plus size={12} />GitLab 연결 더하기</button>
      </div>
      {dialog?.add && <GitlabTokenDialog onClose={() => setDialog(null)} onToast={onToast} onSaved={gl.load} />}
      {dialog?.edit && <GitlabTokenDialog conn={dialog.edit} onClose={() => setDialog(null)} onToast={onToast} onSaved={gl.load} />}
      {dialog?.link && <LinkDialog baseUrl={dialog.link.baseUrl} onClose={() => setDialog(null)} onToast={onToast} onSaved={gl.load} />}
    </>
  );
}

/** 프로젝트 고르기(그 연결의 토큰으로 닿는 것, 찾기) */
function ProjectPicker({ connId, chosen, onChange, exclude = [] }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!connId) return undefined;
    let live = true;
    const t = setTimeout(() => {
      window.room.api('GET', `/api/svc-connect/gitlab/${connId}/projects${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`)
        .then((r) => { if (live) { setList(r.projects || []); setError(''); } }, (e) => { if (live) { setList([]); setError(e.message); } });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [connId, q]);
  const shown = (list || []).filter((p) => !exclude.includes(p.path));
  return (
    <div className="gl-picker">
      <input className="input sm" value={q} placeholder="프로젝트 찾기" onChange={(e) => setQ(e.target.value)} aria-label="프로젝트 찾기" />
      {list === null && <p className="svc-mut">프로젝트를 불러오는 중</p>}
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
      {list && !shown.length && !error && <p className="svc-mut gh-empty">이 토큰으로 닿는 프로젝트가 없어요.</p>}
      {shown.length > 0 && (
        <div className="gh-repos" role="group" aria-label="프로젝트">
          {shown.map((p) => (
            <label key={p.path} className={`gh-repo${chosen.includes(p.path) ? ' on' : ''}`}>
              <input type="checkbox" checked={chosen.includes(p.path)} onChange={(e) => onChange(e.target.checked ? [...chosen, p.path] : chosen.filter((x) => x !== p.path))} />
              <Icon.Branch size={13} /><code>{p.path}</code>{p.visibility === 'public' && <span className="svc-chip">공개</span>}
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

/** 아직 켜지 않은 봇의 GitLab 연결 흐름: 연결 고르기 → 프로젝트 → [연결] → (권한이 없으면) 손으로 만들기 */
export function GitlabConnect({ bot, gl, preset = [], onToast, onDone, compact = false }) {
  const conns = gl.data?.connections || [];
  const [connId, setConnId] = useState(null);
  const [chosen, setChosen] = useState(preset);
  const [manual, setManual] = useState(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const cid = connId ?? conns.find((c) => ['ok', 'expiring'].includes(c.status))?.id ?? null;
  if (!gl.data) return <p className="svc-mut">GitLab 연결을 확인하는 중</p>;
  const connect = () => run('on', async () => {
    setError('');
    try {
      const r = await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/gitlab`, { connectionId: cid, scopes: chosen });
      onToast(`GitLab 를 켰어요 · 프로젝트 ${chosen.length}개`);
      if (r.setup?.manual) setManual(r.setup.manual);
      else onDone?.();
    } catch (e) { setError(e.message); }
  });
  const step = !conns.length ? 0 : manual ? 2 : 1;
  return (
    <div className={`gh-flow${compact ? ' compact' : ''}`}>
      <ol className="gh-steps" aria-label="연결 단계">
        {['내 GitLab 연결', '프로젝트 선택', '웹훅'].map((t, i) => <li key={t} className={i < step ? 'done' : i === step ? 'now' : ''}><i aria-hidden="true">{i < step ? <Icon.Check size={10} /> : i + 1}</i>{t}</li>)}
      </ol>
      <div className="gh-how"><span className="svc-mut">부르는 법</span><code>/ohabout {bot.handle} 할 말</code><span className="svc-mut">또는</span><code>@{bot.handle}</code><span className="svc-mut">또는</span><code>라벨 ohabout:{bot.handle}</code></div>
      {step === 0 && (
        <div className="gh-line"><span>먼저 GitLab 주소와 토큰을 이어요. 한 번 이으면 다음 봇부터는 프로젝트만 선택해요.</span>
          <button type="button" className="btn sm primary" disabled={!gl.data.usable} onClick={() => setAdding(true)}>GitLab 연결 더하기</button></div>
      )}
      {step === 1 && (
        <>
          {conns.length > 1 && <Select size="sm" value={String(cid ?? '')} onChange={(v) => setConnId(Number(v))} aria-label="GitLab 연결" options={conns.map((c) => ({ value: String(c.id), label: `${c.host} · ${c.tokenKind === 'personal' ? `@${c.user?.username}` : c.user?.name}` }))} />}
          <ProjectPicker connId={cid} chosen={chosen} onChange={setChosen} />
          <div className="gh-line">
            <button type="button" className="link-btn" onClick={() => setAdding(true)}>다른 GitLab 연결 더하기</button>
            <span className="grow" />
            <BusyButton className="btn sm primary" busy={busy === 'on'} busyText="웹훅 만드는 중" disabled={!chosen.length || !cid || !!busy} onClick={connect}>연결</BusyButton>
          </div>
        </>
      )}
      {step === 2 && (
        <>
          <ManualHook provider="gitlab" manual={manual} onToast={onToast} />
          <div className="gh-line"><span className="grow" /><button type="button" className="btn sm primary" onClick={() => onDone?.()}>다 했어요</button></div>
        </>
      )}
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
      {adding && <GitlabTokenDialog onClose={() => setAdding(false)} onToast={onToast} onSaved={gl.load} />}
    </div>
  );
}

const HOOK_LABEL = { ok: '웹훅 받는 중', manual: '손으로 웹훅 만들기 필요', failed: '웹훅을 만들지 못했어요', none: '웹훅 없음' };
/** 봇 연결 탭 GitLab 카드 안: 프로젝트·웹훅 상태·빼기·더하기 */
export function GitlabBotBody({ bot, k, glBot, onToast, onReload }) {
  const d = glBot.data;
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState([]);
  const [manual, setManual] = useState(null);
  const [busy, run] = useBusy();
  const scopes = k.scopes || [];
  const save = (next, msg) => run('save', async () => {
    try {
      const r = await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/gitlab`, { scopes: next });
      if (r.setup?.manual) setManual(r.setup.manual);
      await onReload(); await glBot.load(); onToast(msg); setAdding(false); setChosen([]);
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const retry = (project) => run(`r:${project}`, async () => {
    try { const r = await window.room.api('POST', `/api/svc-connect/gitlab/${k.connectionId}/hooks`, { project }); if (r.manual) setManual(r.manual); await glBot.load(); onToast(r.hook?.state === 'ok' ? `${project} 웹훅을 만들었어요.` : `${project} 웹훅을 아직 만들 수 없어요.`); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const hooks = d?.hooks || [];
  const showManual = manual || d?.manual || null;
  return (
    <div className="svc-conn-list">
      {scopes.map((s) => {
        const h = hooks.find((x) => x.project === s) || { state: 'none' };
        return (
          <div key={s} className="svc-conn-row">
            <Icon.Branch size={13} /><code className="svc-scope">{s}</code>
            <span className={`svc-mut${h.state === 'failed' ? ' bad' : h.state === 'manual' ? ' warn' : ''}`}>{HOOK_LABEL[h.state] || h.state}{h.state === 'ok' && h.lastEventAt ? ` · 마지막 이벤트 ${agoText(h.lastEventAt)}` : ''}</span>
            <span className="grow" />
            {['failed', 'manual'].includes(h.state) && <button type="button" className="btn sm text" disabled={!!busy} onClick={() => retry(s)}>다시</button>}
            <button type="button" className="btn sm text" disabled={!!busy || scopes.length < 2} title={scopes.length < 2 ? '프로젝트가 하나뿐이면 [이 봇에서 빼기]로 연결을 빼요' : undefined}
              onClick={() => save(scopes.filter((x) => x !== s), `${s} 를 이 봇에서 뺐어요. 다른 봇이 안 쓰면 웹훅도 지워요.`)}>빼기</button>
          </div>
        );
      })}
      {!adding && (
        <div className="svc-conn-row">
          <button type="button" className="btn sm" onClick={() => setAdding(true)}><Icon.Plus size={12} />프로젝트 더하기</button>
          <small className="svc-mut">선택하면 서버가 그 프로젝트에 웹훅을 만들어요</small>
        </div>
      )}
      {adding && (
        <div className="gh-add">
          <ProjectPicker connId={k.connectionId} chosen={chosen} onChange={setChosen} exclude={scopes} />
          <div className="gh-line">
            <span className="grow" />
            <button type="button" className="btn sm text" onClick={() => setAdding(false)}>취소</button>
            <BusyButton className="btn sm primary" disabled={!chosen.length || !!busy} onClick={() => save([...scopes, ...chosen], `프로젝트 ${chosen.length}개를 더했어요.`)}>더하기</BusyButton>
          </div>
        </div>
      )}
      <ManualHook provider="gitlab" manual={showManual} onToast={onToast} />
      {d && !d.linked && (d.connections || []).find((c) => c.id === k.connectionId)?.tokenKind !== 'personal' && <div className="svc-conn-band warn"><Icon.Info size={13} /><span>GitLab 계정을 이어야 내 답글·MR 을 거를 수 있어요. 설정 › 연결에서 [계정 잇기]를 눌러 주세요.</span></div>}
    </div>
  );
}

/** GitLab 카드 요약 줄(목업 07): "gitlab.example.com · 프로젝트 2 · 봇 사용자 ohabout · CI 지킴이" */
export function gitlabSub(k, d) {
  const c = (d?.connections || []).find((x) => x.id === k.connectionId);
  return [c?.host || k.connection?.label, `프로젝트 ${(k.scopes || []).length}`, c ? (c.tokenKind === 'personal' ? `내 이름 @${c.user?.username}` : `봇 사용자 ${c.user?.name}`) : '', c?.expiresAt ? `토큰 ${shortWhen(c.expiresAt)}까지` : ''].filter(Boolean).join(' · ');
}
