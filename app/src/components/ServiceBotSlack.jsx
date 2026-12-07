import React, { useCallback, useEffect, useState } from 'react';
import { BusyButton, Icon, Modal, Select, Toggle } from '../ui.jsx';
import { useBusy } from './ServiceBotParts.jsx';
import { copyText } from '../lib/copy.js';
import { agoText } from '../lib/serviceBots.js';
import { connStatusOf } from '../../core/serviceBotText.mjs';

// Slack 연결 화면(서비스 봇 설계안 4.3 Slack·7.3.2·7.9, 목업 07·42, 9절 PR 11). 서버는 server/src/connectors/slack.js 예요.
//   useSlack          설정 › 연결·봇 화면이 함께 쓰는 내 Slack 워크스페이스 자료(GET /api/svc-connect/slack)
//   SlackTokenDialog  구성 토큰 붙여 넣기 창(목업 42: ① api.slack.com/apps 열기 ② Refresh Token 복사 ③ 붙여 넣기 → 서버가 바로 갱신해 확인)
//   SlackMineRows     설정 › 연결 › 내 연결: 워크스페이스(구성 토큰 보관 중·봇 앱 n개)·[다른 워크스페이스 더하기]·[토큰 잊기]·[토큰 붙여 넣기]·[끊기], [Slack 계정 잇기]
//   SlackConnect      아직 켜지 않은 봇의 [Slack 연결] 흐름(워크스페이스 → 봇 앱 만들기 → Slack에서 설치 → 채널에 초대, 단계 점)
//   SlackBotBody      봇 연결 탭 Slack 카드 안: 설치·관리자 승인·토큰 취소 띠, 들어간 채널(/invite 안내), DM 받기, [Slack에서 앱 열기]
//   SlackRuleFields   트리거 규칙 시트의 Slack 칸(채널 새 글: 채널·낱말·스레드 답·내 글 빼기)
// 토큰은 서버에 잠가 두고 화면에는 다시 보이지 않아요. 에이전트에게도 건네지 않아요.

const open = (url) => window.room.openExternal(url);
const CONFIG_RE = /^xoxe-[0-9]-[A-Za-z0-9-]{20,400}$/;

/** 설정 › 연결·봇 화면이 함께 쓰는 Slack 자료 */
export function useSlack(enabled) {
  const [data, setData] = useState(null);
  const load = useCallback(async () => {
    if (!enabled) return;
    try { setData(await window.room.api('GET', '/api/svc-connect/slack')); } catch { setData(null); }
  }, [enabled]);
  useEffect(() => {
    void load();
    if (!enabled) return undefined;
    return window.room.onEvent?.((msg) => { if (msg?.type === 'svc.connections') void load(); });
  }, [enabled, load]);
  return { data, load };
}

/** 구성 토큰 붙여 넣기 창(목업 42) */
export function SlackTokenDialog({ appsUrl = 'https://api.slack.com/apps', onClose, onToast, onSaved }) {
  const [token, setToken] = useState('');
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [busy, run] = useBusy();
  const t = token.trim();
  const bad = !!t && !CONFIG_RE.test(t);
  const save = () => run('save', async () => {
    setError('');
    try {
      const r = await window.room.api('POST', '/api/svc-connect/slack', { token: t });
      setOk(r.message);
      onToast(`${r.message}${r.linked ? ' · 내 Slack 계정도 이었어요' : ''}.`);
      onSaved?.(r.connection);
      onClose();
    } catch (e) { setError(e.message); }
  });
  const step = (n, done, title, body) => (
    <div className={`sl-step${done ? ' done' : ''}`}>
      <i aria-hidden="true">{done ? <Icon.Check size={11} /> : n}</i>
      <div><b>{title}</b>{body}</div>
    </div>
  );
  return (
    <Modal title="Slack 워크스페이스 연결" desc="처음 한 번만 · 다음 봇부터는 묻지 않아요" icon={<Icon.Hash size={18} />} onClose={onClose} lockOutside={!!busy}
      foot={<><button type="button" className="btn text" onClick={onClose}>취소</button><BusyButton className="btn primary" busy={busy === 'save'} busyText="확인하는 중" disabled={!t || bad || !!busy} onClick={save}>연결</BusyButton></>}>
      <div className="sl-token">
        {step(1, true, '구성 토큰 받기', <><small className="svc-mut">api.slack.com/apps를 열어요</small><button type="button" className="btn sm" onClick={() => open(appsUrl)}><Icon.Out size={12} />api.slack.com/apps 열기</button></>)}
        {step(2, true, 'Refresh Token 복사', <small className="svc-mut">Your App Configuration Tokens › Generate Token › 워크스페이스 선택 › <b>Refresh Token</b>(xoxe-로 시작)</small>)}
        {step(3, false, '붙여 넣기', (
          <>
            <input className={`input mono${bad ? ' bad' : ''}`} type="password" value={token} placeholder="xoxe-1-…" onChange={(e) => setToken(e.target.value)} aria-label="구성 토큰(Refresh Token)" aria-invalid={bad} autoComplete="off" />
            {bad && <small className="conn-bad">xoxe- 로 시작하는 Refresh Token 을 붙여 넣어 주세요(Access Token 이 아니에요).</small>}
            {ok && <small className="conn-ok"><Icon.Check size={11} />{ok}</small>}
          </>
        ))}
        <div className="svc-note"><Icon.Lock size={13} /><span>토큰은 서버가 잠가 두고 봇마다 Slack 앱을 만들 때만 써요. [토큰 잊기]를 해도 이미 만든 봇 앱은 그대로 돌아요.</span></div>
        {error && <p className="svc-setup-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

/** 설정 › 연결 › 내 연결의 Slack 줄들(7.9) */
export function SlackMineRows({ sl, onToast, onDrop }) {
  const d = sl.data;
  const [dialog, setDialog] = useState(false);
  const [sure, setSure] = useState(null);
  const [busy, run] = useBusy();
  if (!d) return null;
  const forget = (c) => run(`f:${c.id}`, async () => {
    try { await window.room.api('POST', `/api/svc-connect/slack/${c.id}/forget`, {}); await sl.load(); onToast('구성 토큰을 지웠어요. 이미 만든 봇 앱은 그대로 돌아요.'); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const link = (teamId) => run(`l:${teamId}`, async () => {
    try { const r = await window.room.api('POST', '/api/svc-connect/slack/link', { teamId }); open(r.url); onToast('브라우저에서 Slack 승인을 마치면 저절로 이어져요.'); } catch (e) { onToast(e.message, null, 'error'); }
  });
  return (
    <>
      {d.connections.map((c) => {
        const chip = connStatusOf(c.status);
        const warn = !c.hasToken || !!c.lastError;
        return (
          <div key={c.id} className={`conn-row${warn ? ' warn' : ''}`} data-conn={c.id}>
            <span className="conn-icon" aria-hidden="true"><Icon.Hash size={17} /></span>
            <div className="conn-text">
              <b>Slack 워크스페이스 {c.teamName}</b>
              <small>{c.hasToken ? '구성 토큰 보관 중' : '구성 토큰 없음(잊음)'} · 봇 앱 {c.apps}개{c.lastEventAt ? ` · 마지막 이벤트 ${agoText(c.lastEventAt)}` : ''}</small>
              {c.lastError && <small className="conn-warn">{c.lastError}</small>}
              {!c.hasToken && <small className="conn-warn">새 봇 앱을 만들려면 구성 토큰을 다시 붙여 넣어 주세요. 이미 만든 앱은 그대로 돌아요.</small>}
            </div>
            {!warn && <span className={`svc-st ${chip.tone}`}><Icon.Check size={11} />{chip.label}</span>}
            {(!c.hasToken || c.lastError) && <button type="button" className="btn sm" onClick={() => setDialog(true)}>토큰 붙여 넣기</button>}
            {c.hasToken && <BusyButton className="btn sm" busy={busy === `f:${c.id}`} onClick={() => forget(c)}>토큰 잊기</BusyButton>}
            {sure === c.id
              ? <><button type="button" className="btn sm text" onClick={() => setSure(null)}>그대로 두기</button><BusyButton className="btn sm danger" onClick={async () => { await onDrop(c); onToast('Slack 워크스페이스 연결을 끊고 이 연결로 만든 봇 앱을 지웠어요.'); setSure(null); }}>끊기</BusyButton></>
              : <button type="button" className="btn sm" onClick={() => setSure(c.id)} title="끊으면 이 워크스페이스에 만든 봇 앱을 Slack 에서 지우고, 이 연결을 쓰는 트리거가 멈춰요">끊기</button>}
          </div>
        );
      })}
      <div className="conn-row">
        <span className="conn-icon gray" aria-hidden="true"><Icon.Hash size={16} /></span>
        <div className="conn-text"><b>Slack</b><small>{d.connections.length ? '다른 Slack 워크스페이스를 더 이을 수 있어요.' : '워크스페이스마다 처음 한 번 구성 토큰을 붙여 넣으면, 봇마다 Slack 앱을 만들어 드려요.'}</small></div>
        <button type="button" className="btn sm primary" disabled={!d.usable} title={d.usable ? undefined : '서버 공개 주소를 먼저 고쳐야 해요'} onClick={() => setDialog(true)}><Icon.Plus size={12} />{d.connections.length ? '다른 워크스페이스 더하기' : 'Slack 워크스페이스 연결'}</button>
      </div>
      {(d.linkTeams || []).map((t) => (
        <div key={t.teamId} className="conn-row">
          <span className="conn-icon gray" aria-hidden="true"><Icon.People size={16} /></span>
          <div className="conn-text"><b>Slack 계정 잇기 · {t.teamName}</b><small>이 워크스페이스에 다른 사람의 봇이 있어요. 내 Slack 계정을 이으면 그 봇이 나를 알아봐요(토큰은 남기지 않아요).</small></div>
          <BusyButton className="btn sm" busy={busy === `l:${t.teamId}`} onClick={() => link(t.teamId)}>Slack 계정 잇기</BusyButton>
        </div>
      ))}
      {dialog && <SlackTokenDialog appsUrl={d.appsUrl} onClose={() => setDialog(false)} onToast={onToast} onSaved={sl.load} />}
    </>
  );
}

/** 관리자에게 보낼 글(Slack 관리자 승인) */
const adminText = (bot, app) => `ohabout 서비스 봇 ‘${bot.name}’의 Slack 앱(@${app?.handle || bot.handle}) 설치를 승인해 주세요.\n앱 설정: ${app?.appUrl || ''}\n쓰는 범위: 멘션·다이렉트 메시지·들어간 채널의 메시지 읽기, 메시지 쓰기, 반응 달기, 채널·사람 이름 보기`;

/** 설치·관리자 승인 단추 줄(연결 흐름과 카드가 함께 씀) */
function InstallLine({ bot, app, onToast, onReload, compact = false }) {
  const [busy, run] = useBusy();
  const install = () => run('install', async () => {
    try { const r = await window.room.api('POST', `/api/svc-bots/${bot.id}/slack/install`, {}); open(r.url); onToast('브라우저에서 Slack 설치를 마치면 저절로 연결돼요.'); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const admin = (pending) => run('admin', async () => {
    try { await window.room.api('POST', `/api/svc-bots/${bot.id}/slack/admin`, { pending }); await onReload(); } catch (e) { onToast(e.message, null, 'error'); }
  });
  if (app?.pendingAdmin) {
    return (
      <div className="svc-conn-band warn" role="status">
        <Icon.Clock size={13} /><span>Slack 관리자 승인을 기다려요. 승인되면 [Slack에서 설치]를 한 번 더 눌러 마쳐 주세요. 그다음 채널에 초대할 수 있어요.</span>
        <BusyButton className="link-btn" onClick={async () => { await copyText(adminText(bot, app)); onToast('관리자에게 보낼 안내를 복사했어요.'); }}>관리자에게 보낼 안내 복사</BusyButton>
        <BusyButton className="btn sm" busy={busy === 'install'} onClick={install}>Slack에서 설치</BusyButton>
        {!compact && <button type="button" className="btn sm text" disabled={!!busy} onClick={() => admin(false)}>취소</button>}
      </div>
    );
  }
  return (
    <div className={`svc-conn-band ${app?.revoked ? 'bad' : 'warn'}`} role="status">
      <Icon.Info size={13} /><span>{app?.revoked ? 'Slack 토큰이 취소됐거나 앱이 지워졌어요. 다시 설치해 주세요.' : 'Slack에서 설치를 마쳐 주세요. 내 계정으로 승인하면 봇이 워크스페이스에 들어와요.'}</span>
      <BusyButton className="btn sm primary" busy={busy === 'install'} onClick={install}>{app?.revoked ? '다시 설치' : 'Slack에서 설치'}</BusyButton>
      {!app?.revoked && <button type="button" className="btn sm text" disabled={!!busy} onClick={() => admin(true)}>관리자 승인을 요청했어요</button>}
    </div>
  );
}

/** 아직 켜지 않은 봇의 Slack 연결 흐름(워크스페이스 → 봇 앱 → 설치 → 채널 초대) */
export function SlackConnect({ bot, sl, slBot, onToast, onDone, compact = false }) {
  const conns = sl.data?.connections || [];
  const [connId, setConnId] = useState(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const app = slBot?.data?.app || null;
  const cid = connId ?? conns.find((c) => c.hasToken)?.id ?? conns[0]?.id ?? null;
  const installed = !!app?.installed;
  useEffect(() => { if (installed && !compact) onDone?.(); }, [installed]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!sl.data) return <p className="svc-mut">Slack 연결을 확인하는 중</p>;
  const create = () => run('create', async () => {
    setError('');
    try {
      const r = await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/slack`, { connectionId: cid });
      await slBot?.load();
      if (r.setup?.error) { setError(r.setup.error); return; }
      onToast(`Slack 앱 ‘${bot.name}’을(를) 만들었어요. Slack에서 설치를 마쳐 주세요.`);
      if (r.setup?.installUrl) open(r.setup.installUrl);
      if (!compact) onDone?.();
    } catch (e) { setError(e.message); }
  });
  const step = !conns.length ? 0 : !app ? 1 : !installed ? 2 : 3;
  return (
    <div className={`gh-flow${compact ? ' compact' : ''}`}>
      <ol className="gh-steps" aria-label="연결 단계">
        {['내 Slack 워크스페이스', '봇 앱 만들기', 'Slack에서 설치', '채널에 초대'].map((t, i) => <li key={t} className={i < step ? 'done' : i === step ? 'now' : ''}><i aria-hidden="true">{i < step ? <Icon.Check size={10} /> : i + 1}</i>{t}</li>)}
      </ol>
      <div className="gh-how"><span className="svc-mut">부르는 법</span><code>@{bot.handle} 할 말</code><span className="svc-mut">또는 봇에게 다이렉트 메시지 · 봇이 답한 스레드에서 이어 말하기</span></div>
      {step === 0 && (
        <div className="gh-line"><span>먼저 Slack 워크스페이스 구성 토큰을 붙여 넣어요. 한 번 이으면 다음 봇부터는 앱만 만들어요.</span>
          <button type="button" className="btn sm primary" disabled={!sl.data.usable} onClick={() => setAdding(true)}>Slack 워크스페이스 연결</button></div>
      )}
      {step === 1 && (
        <>
          {conns.length > 1 && <Select size="sm" value={String(cid ?? '')} onChange={(v) => setConnId(Number(v))} aria-label="Slack 워크스페이스" options={conns.map((c) => ({ value: String(c.id), label: `${c.teamName}${c.hasToken ? '' : ' · 토큰 없음'}` }))} />}
          <div className="gh-line">
            <span className="svc-mut">이 봇 이름(‘{bot.name}’)과 핸들(@{bot.handle})로 Slack 앱을 만들어요. 범위는 멘션·다이렉트 메시지·들어간 채널 읽기, 메시지 쓰기, 반응 달기, 채널·사람 이름만이에요.</span>
            <span className="grow" />
            <BusyButton className="btn sm primary" busy={busy === 'create'} busyText="앱 만드는 중" disabled={!cid || !!busy} onClick={create}>앱 만들고 설치하기</BusyButton>
          </div>
        </>
      )}
      {step === 2 && <InstallLine bot={bot} app={app} onToast={onToast} onReload={() => slBot.load()} compact={compact} />}
      {step === 3 && (
        <div className="gh-line"><Icon.Check size={13} /><span>설치했어요. 채널에서 <code>/invite @{bot.handle}</code> 로 초대하면 그 채널에서 부를 수 있어요.</span><span className="grow" />{compact && <button type="button" className="btn sm primary" onClick={() => onDone?.()}>다 했어요</button>}</div>
      )}
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
      {adding && <SlackTokenDialog appsUrl={sl.data.appsUrl} onClose={() => setAdding(false)} onToast={onToast} onSaved={sl.load} />}
    </div>
  );
}

/** 봇 연결 탭 Slack 카드 안 */
export function SlackBotBody({ bot, slBot, onToast, onReload }) {
  const d = slBot.data;
  const [busy, run] = useBusy();
  if (!d) return null;
  const app = d.app;
  const reload = async () => { await slBot.load(); await onReload(); };
  const remake = () => run('remake', async () => {
    try { const r = await window.room.api('POST', `/api/svc-bots/${bot.id}/slack/app`, {}); await reload(); onToast('Slack 앱을 다시 만들었어요. Slack에서 설치를 마쳐 주세요.'); if (r.installUrl) open(r.installUrl); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const dm = (on) => run('dm', async () => {
    try { await window.room.api('POST', `/api/svc-bots/${bot.id}/slack/dm`, { on }); await slBot.load(); onToast(on ? '다이렉트 메시지로 부르기를 켰어요.' : '다이렉트 메시지로 부르기를 껐어요.'); } catch (e) { onToast(e.message, null, 'error'); }
  });
  if (!app) {
    return (
      <div className="svc-conn-band bad" role="alert">
        <Icon.Info size={13} /><span>이 봇의 Slack 앱을 아직 만들지 못했어요. 구성 토큰이 있는지 설정 › 연결에서 확인한 뒤 다시 만들어 주세요.</span>
        <BusyButton className="btn sm" busy={busy === 'remake'} onClick={remake}>앱 다시 만들기</BusyButton>
      </div>
    );
  }
  return (
    <div className="svc-conn-list">
      {!app.installed && <InstallLine bot={bot} app={app} onToast={onToast} onReload={reload} />}
      {app.installed && (
        <>
          {d.channels.map((c) => (
            <div key={c.id} className="svc-conn-row"><Icon.Hash size={13} /><code className="svc-scope">#{c.name}</code>{c.private && <span className="svc-chip">비공개</span>}<span className="svc-mut">들어가 있어요</span></div>
          ))}
          <div className="svc-conn-row">
            <Icon.Info size={13} /><span className="svc-mut">{d.channels.length ? '다른 채널에서도 부르려면' : '아직 들어간 채널이 없어요.'} 그 채널에서 <code>/invite @{app.handle}</code> 로 초대해 주세요.</span>
          </div>
          <div className="svc-conn-row">
            <label className="svc-inline"><span>다이렉트 메시지로 부르기</span><Toggle checked={app.dm} label="다이렉트 메시지로 부르기" disabled={!!busy} onChange={dm} /></label>
            <span className="grow" />
            <button type="button" className="btn sm" onClick={() => open(app.appUrl)}><Icon.Out size={12} />Slack에서 앱 열기</button>
          </div>
        </>
      )}
      {!d.linked && <div className="svc-conn-band warn"><Icon.Info size={13} /><span>Slack 계정이 이어지지 않아 내 메시지를 거를 수 없어요. 구성 토큰을 붙여 넣거나 앱을 설치하면 저절로 이어져요.</span></div>}
    </div>
  );
}

/** Slack 카드 요약 줄(목업 07): "Acme Slack 워크스페이스 · 앱 @ci-guard · #backend, #deploy" */
export function slackSub(k, d) {
  const c = (d?.connections || []).find((x) => x.id === k.connectionId);
  const team = c?.teamName || k.connection?.label || '';
  const app = d?.app;
  const ch = (d?.channels || []).map((x) => `#${x.name}`).slice(0, 3).join(', ');
  return [team ? `${team} Slack 워크스페이스` : '', app ? `앱 @${app.handle}${app.installed ? '' : ' 만듦'}` : '', ch].filter(Boolean).join(' · ');
}

// ---------- 규칙 시트(채널 새 글)

export const SLACK_RULE_DEFAULT = { channels: [], words: [], people: [], threads: false, skipOwn: true };
export const slackRuleOf = (events) => ({ ...SLACK_RULE_DEFAULT, ...(events || {}) });
export const slackRuleOut = (r) => ({ channels: r.channels, words: r.words, people: r.people, threads: r.threads, skipOwn: r.skipOwn });
const list = (v) => v.split(',').map((x) => x.trim()).filter(Boolean);

export function SlackRuleFields({ rule, setRule, channels = [], handle = '' }) {
  const set = (patch) => setRule({ ...rule, ...patch });
  const known = new Set(channels.map((c) => c.id));
  const extra = rule.channels.filter((c) => !known.has(c));
  return (
    <>
      <div className="svc-form-row">
        <span className="svc-form-k">출처</span>
        <div className="svc-form-v">
          <div className="gh-src"><Icon.Hash size={14} /><b>Slack</b>
            <div className="gh-repo-chips">
              {[...channels, ...extra.map((id) => ({ id, name: id }))].map((c) => (
                <label key={c.id} className={`gh-repo sm${rule.channels.includes(c.id) ? ' on' : ''}`}>
                  <input type="checkbox" checked={rule.channels.includes(c.id)} onChange={(e) => set({ channels: e.target.checked ? [...rule.channels, c.id] : rule.channels.filter((x) => x !== c.id) })} /><code>#{c.name}</code>
                </label>
              ))}
            </div>
          </div>
          <small className="svc-mut">{channels.length ? '봇이 들어간 채널 가운데 선택해요' : `봇이 아직 어느 채널에도 없어요. 채널에서 /invite @${handle} 로 초대해 주세요.`}</small>
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">무엇</span>
        <div className="svc-form-v">
          <div className="svc-form-line"><span className="svc-mut">채널의 새 메시지</span></div>
          <div className="svc-form-line"><span className="svc-mut">든 낱말</span><input className="input sm" value={rule.words.join(', ')} placeholder="배포, 장애 (비우면 모든 새 메시지)" onChange={(e) => set({ words: list(e.target.value) })} aria-label="든 낱말" /></div>
          <label className="svc-form-line"><span className="svc-mut">스레드 답도</span><Toggle checked={rule.threads} label="스레드 답도" onChange={(v) => set({ threads: v })} /><span className="svc-mut">기본 끔(새 메시지만)</span></label>
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">거르기</span>
        <div className="svc-form-v gh-filters">
          <label className="svc-form-line"><span className="svc-mut gh-fk">내 메시지 빼기</span><Toggle checked={rule.skipOwn} label="내 메시지 빼기" onChange={(v) => set({ skipOwn: v })} /><span className="svc-mut">기본 켬</span></label>
          {rule.skipOwn
            ? <div className="svc-note gh-own"><Icon.Info size={14} /><span><b>내 메시지는 봇을 깨우지 않아요.</b> 직접 부르기(<code>@{handle}</code>·다이렉트 메시지)는 깨워요.</span></div>
            : <div className="svc-note warn"><Icon.Info size={14} /><span>내 메시지로도 깨어나요 · 고리 한도만 막아요.</span></div>}
        </div>
      </div>
    </>
  );
}
