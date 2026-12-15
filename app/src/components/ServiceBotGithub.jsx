import { BRAND_NAME } from '../../core/brand.mjs';
import React, { useCallback, useEffect, useState } from 'react';
import { BusyButton, Icon, Menu, MenuItem, Modal, SlideGroup, Toggle } from '../ui.jsx';
import { useBusy } from './ServiceBotParts.jsx';
import { agoText } from '../lib/serviceBots.js';
import { GH_GROUPS, GL_GROUPS, ghPermissionChips, ghRuleSentence } from '../lib/svcText.js';
import { tSlots } from '../lib/tSlots.jsx';
import { t as tNow } from '../../core/i18n/index.mjs';
import { useT } from '../lib/i18n.jsx';

// GitHub 앱 연결 화면(서비스 봇 설계안 4.3 GitHub·7.3.2·7.3.3·7.9, 목업 07·10·41, 9절 PR 9). 서버는 server/src/connectors/github.js 예요.
//   GithubServerRow   설정 › 연결 › 이 서버(관리자): 앱 줄([관리 ▾]: GitHub 에서 앱 설정 열기·개인 키 바꾸기·웹훅 비밀값 바꾸기·최근 전달 20개·끊기)
//                     앱이 없으면 [github.com에 만들기]·[GitHub Enterprise에 만들기…]·[직접 입력] → 만들기 창(목업 41)
//   GithubMineRows    설정 › 연결 › 내 연결: 내 설치(계정·저장소 수)·조직 승인 대기·[GitHub 계정 잇기]·[설치 더하기]
//   GithubBotBody     봇 연결 탭 GitHub 카드 안: 저장소 목록([빼기])·[저장소 더하기](고르기 + GitHub 설치 화면)·계정 안 이어짐 주황 줄
//   GithubConnect     아직 켜지 않은 봇의 [GitHub 연결] 흐름(연결 탭 흐린 줄·대화 [연결] 카드가 함께 씀)
//   GithubRuleFields  트리거 탭 규칙 시트의 GitHub 칸(목업 10: 이벤트 묶음 13개·거르기·내 행동 빼기 안내)
//   GithubWaiting     홈 탭 "기다리는 중"의 PR(CI·리뷰·충돌)
// 브라우저 왕복(앱 만들기·설치·계정 잇기)은 시스템 브라우저로 열고, 돌아오면 서버가 svc.connections 를 보내 화면이 스스로 다음 걸음으로 가요.

const open = (url) => window.room.openExternal(url);

/** 봇의 GitHub 자료(GET /api/svc-bots/:id/github): 고를 수 있는 저장소·승인 대기·계정 이음·기다리는 PR */
export function useGithubBot(bot, on = true) {
  const [data, setData] = useState(null);
  const load = useCallback(async () => {
    if (!on) return;
    try { setData(await window.room.api('GET', `/api/svc-bots/${bot.id}/github`)); } catch { setData({ app: null, repos: [], pending: 0, linked: false, waiting: [] }); }
  }, [bot.id, on]);
  useEffect(() => {
    void load();
    if (!on) return undefined;
    return window.room.onEvent?.((msg) => { if (msg?.type === 'svc.connections' || (msg?.type === 'svc.changed' && msg.botId === bot.id)) void load(); });
  }, [bot.id, on, load]);
  return { data, load };
}

async function startInstall(botId, onToast) {
  try { const r = await window.room.api('POST', '/api/svc-connect/github/install', botId ? { botId } : {}); open(r.url); onToast(tNow('bots.svcGh.installToast')); } catch (e) { onToast(e.message, null, 'error'); }
}
async function startLink(onToast) {
  try { const r = await window.room.api('POST', '/api/svc-connect/github/link', {}); open(r.url); onToast(tNow('bots.svcGh.linkToast')); } catch (e) { onToast(e.message, null, 'error'); }
}

/** 저장소 선택 상자 */
function RepoPicker({ repos, chosen, onChange }) {
  const { t } = useT();
  if (!repos.length) return <p className="svc-mut gh-empty">{t('bots.svcGh.noRepos')}</p>;
  return (
    <div className="gh-repos" role="group" aria-label={t('bots.svcGh.repos')}>
      {repos.map((r) => (
        <label key={r.name} className={`gh-repo${chosen.includes(r.name) ? ' on' : ''}`}>
          <input type="checkbox" checked={chosen.includes(r.name)} onChange={(e) => onChange(e.target.checked ? [...chosen, r.name] : chosen.filter((x) => x !== r.name))} />
          <Icon.Branch size={13} /><code>{r.name}</code>{!r.private && <span className="svc-chip">{t('bots.svcGh.public')}</span>}
        </label>
      ))}
    </div>
  );
}

/**
 * 아직 이 봇에서 GitHub 를 켜지 않았을 때의 연결 흐름: 앱 → 설치(조직 승인) → 저장소 고르기 → [연결].
 * 단계 점은 서버 자료로 정해요(설치가 있으면 다음 걸음).
 */
export function GithubConnect({ bot, gh, preset = [], onToast, onDone, compact = false }) {
  const { t } = useT();
  const d = gh.data;
  const [chosen, setChosen] = useState(preset);
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  useEffect(() => { if (d?.repos?.length && !chosen.length && preset.length) setChosen(preset.filter((p) => d.repos.some((r) => r.name === p))); }, [d?.repos?.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return <p className="svc-mut">{t('bots.svcGh.checking')}</p>;
  if (!d.app) {
    return (
      <div className="gh-flow">
        <p className="svc-mut"><Icon.Info size={13} />{t('bots.svcGh.noApp')}</p>
      </div>
    );
  }
  const step = !d.repos.length ? (d.pending ? 1 : 0) : 2;
  const connect = () => run('on', async () => {
    setError('');
    try {
      await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/github`, { connectionId: d.app.id, scopes: chosen });
      onToast(t('bots.svcGh.on', { n: chosen.length }));
      onDone?.();
    } catch (e) { setError(e.message); }
  });
  return (
    <div className={`gh-flow${compact ? ' compact' : ''}`}>
      <ol className="gh-steps" aria-label={t('bots.svcGh.stepsAria')}>
        {[t('bots.svcGh.step1'), t('bots.svcGh.step2'), t('bots.svcGh.step3')].map((lb, i) => <li key={i} className={i < step ? 'done' : i === step ? 'now' : ''}><i aria-hidden="true">{i < step ? <Icon.Check size={10} /> : i + 1}</i>{lb}</li>)}
      </ol>
      <div className="gh-how"><span className="svc-mut">{t('bots.svcGh.howCall')}</span><code>@{d.app.slug} {bot.handle} {t('bots.svcGh.sayWhat')}</code><span className="svc-mut">{t('bots.svcGh.or')}</span><code>{t('bots.svcGh.labelCode', { handle: bot.handle })}</code></div>
      {step === 0 && (
        <div className="gh-line"><span>{t('bots.svcGh.installLine', { slug: d.app.slug })}</span>
          <BusyButton className="btn sm primary" onClick={() => startInstall(bot.id, onToast)}>{t('bots.svcGh.installBtn')}</BusyButton></div>
      )}
      {step === 1 && (
        <div className="svc-conn-band warn"><Icon.Clock size={13} /><span>{t('bots.svcGh.waitOrg')}</span><button type="button" className="btn sm" onClick={() => startInstall(bot.id, onToast)}>{t('bots.svcGh.reinstall')}</button></div>
      )}
      {step === 2 && (
        <>
          <RepoPicker repos={d.repos} chosen={chosen} onChange={setChosen} />
          <div className="gh-line">
            <button type="button" className="link-btn" onClick={() => startInstall(bot.id, onToast)}>{t('bots.svcGh.installOther')}</button>
            <span className="grow" />
            <BusyButton className="btn sm primary" busy={busy === 'on'} busyText={t('bots.svcGh.turningOn')} disabled={!chosen.length || !!busy} onClick={connect}>{t('bots.svcGh.connect')}</BusyButton>
          </div>
        </>
      )}
      {!d.linked && <div className="svc-conn-band warn"><Icon.Info size={13} /><span>{t('bots.svcGh.linkNote')}</span><button type="button" className="btn sm" onClick={() => startLink(onToast)}>{t('bots.svcGh.linkBtn')}</button></div>}
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
    </div>
  );
}

/** 봇 연결 탭 GitHub 카드 안(켠 뒤): 고른 저장소·빼기·더하기 */
export function GithubBotBody({ bot, k, gh, onToast, onReload }) {
  const { t } = useT();
  const d = gh.data;
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState([]);
  const [busy, run] = useBusy();
  const scopes = k.scopes || [];
  const save = (next, msg) => run('save', async () => {
    try { await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/github`, { scopes: next }); await onReload(); await gh.load(); onToast(msg); setAdding(false); setChosen([]); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const more = (d?.repos || []).filter((r) => !scopes.includes(r.name));
  const missing = d ? scopes.filter((s) => !d.repos.some((r) => r.name === s)) : [];
  return (
    <div className="svc-conn-list">
      {scopes.map((s) => (
        <div key={s} className="svc-conn-row">
          <Icon.Branch size={13} /><code className="svc-scope">{s}</code>
          {missing.includes(s) ? <span className="svc-mut bad">{t('bots.svcGh.gone')}</span> : k.lastEventAt ? <span className="svc-mut">{t('bots.svcGh.lastEvent', { ago: agoText(k.lastEventAt) })}</span> : null}
          <span className="grow" />
          <button type="button" className="btn sm text" disabled={!!busy || scopes.length < 2} title={scopes.length < 2 ? t('bots.svcGh.oneRepoOnly') : undefined}
            onClick={() => save(scopes.filter((x) => x !== s), t('bots.svcGh.removedRepo', { repo: s }))}>{t('bots.svcGh.remove')}</button>
        </div>
      ))}
      {!adding && (
        <div className="svc-conn-row">
          <button type="button" className="btn sm" onClick={() => setAdding(true)}><Icon.Plus size={12} />{t('bots.svcGh.addRepo')}</button>
          <small className="svc-mut">{t('bots.svcGh.addHint')}</small>
        </div>
      )}
      {adding && (
        <div className="gh-add">
          <RepoPicker repos={more} chosen={chosen} onChange={setChosen} />
          <div className="gh-line">
            <button type="button" className="link-btn" onClick={() => startInstall(bot.id, onToast)}>{t('bots.svcGh.installMore')}</button>
            <span className="grow" />
            <button type="button" className="btn sm text" onClick={() => setAdding(false)}>{t('bots.svcGh.cancel')}</button>
            <BusyButton className="btn sm primary" disabled={!chosen.length || !!busy} onClick={() => save([...scopes, ...chosen], t('bots.svcGh.addedRepos', { n: chosen.length }))}>{t('bots.svcGh.add')}</BusyButton>
          </div>
        </div>
      )}
      {d && !d.linked && <div className="svc-conn-band warn"><Icon.Info size={13} /><span>{t('bots.svcGh.linkNote')}</span><button type="button" className="btn sm" onClick={() => startLink(onToast)}>{t('bots.svcGh.linkBtn')}</button></div>}
      {d?.pending > 0 && <div className="svc-conn-band warn"><Icon.Clock size={13} /><span>{t('bots.svcGh.pending')}</span></div>}
    </div>
  );
}

// ---------- 트리거 탭 규칙 칸(목업 10)

export const GH_RULE_DEFAULT = { groups: [], repos: [], branches: [], labels: [], excludeDrafts: true, skipOwn: true, anyone: false, reviewMine: false, mine: false };
export const ghRuleOf = (events) => ({ ...GH_RULE_DEFAULT, ...(events || {}) });
/** 서버에 보낼 모양(빈 목록·기본값도 그대로, cleanGhRule 이 맞춤) */
export const ghRuleOut = (r) => ({ groups: r.groups, repos: r.repos, branches: r.branches, labels: r.labels, excludeDrafts: r.excludeDrafts, skipOwn: r.skipOwn, anyone: r.anyone, reviewMine: r.reviewMine, mine: r.mine });

/** GitHub·GitLab 규칙 칸(GitLab 은 같은 칸에 MR·프로젝트 낱말, provider='gitlab') */
export function GithubRuleFields({ rule, setRule, scopes = [], slug = '', handle = '', provider = 'github' }) {
  const { t } = useT();
  const set = (patch) => setRule({ ...rule, ...patch });
  const gl = provider === 'gitlab';
  const groups = gl ? GL_GROUPS : GH_GROUPS;
  const pr = gl ? 'MR' : 'PR';
  return (
    <>
      <div className="svc-form-row">
        <span className="svc-form-k">{t('bots.svcGh.source')}</span>
        <div className="svc-form-v">
          <div className="gh-src"><Icon.Branch size={14} /><b>{gl ? 'GitLab' : 'GitHub'}</b>
            <div className="gh-repo-chips">
              {scopes.map((s) => (
                <label key={s} className={`gh-repo sm${rule.repos.includes(s) ? ' on' : ''}`}>
                  <input type="checkbox" checked={rule.repos.includes(s)} onChange={(e) => set({ repos: e.target.checked ? [...rule.repos, s] : rule.repos.filter((x) => x !== s) })} /><code>{s}</code>
                </label>
              ))}
            </div>
          </div>
          <small className="svc-mut">{t(rule.repos.length ? (gl ? 'bots.svcGh.scopeSomeGl' : 'bots.svcGh.scopeSome') : (gl ? 'bots.svcGh.scopeAllGl' : 'bots.svcGh.scopeAll'))}</small>
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">{t('bots.svcGh.what')}<small>{t('bots.svcGh.eventGroups', { n: groups.length })}</small></span>
        <div className="svc-form-v">
          <div className="svc-events gh-groups">
            {groups.map((g) => (
              <label key={g.id} className={`svc-event${rule.groups.includes(g.id) ? ' on' : ''}`}>
                <Toggle checked={rule.groups.includes(g.id)} label={g.label} onChange={(on) => set({ groups: on ? [...rule.groups, g.id] : rule.groups.filter((x) => x !== g.id) })} />
                <span>{g.label}</span>
              </label>
            ))}
          </div>
          {rule.groups.includes('label') && <div className="svc-form-line"><span className="svc-mut">{t('bots.svcGh.labelName')}</span><input className="input sm" value={rule.labels.join(', ')} placeholder={t('bots.svcGh.labelPh')} onChange={(e) => set({ labels: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} aria-label={t('bots.svcGh.labelName')} /></div>}
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">{t('bots.svcGh.filter')}</span>
        <div className="svc-form-v gh-filters">
          <div className="svc-form-line"><span className="svc-mut gh-fk">{t('bots.svcGh.branch')}</span><input className="input sm" value={rule.branches.join(', ')} placeholder={t('bots.svcGh.branchPh')} onChange={(e) => set({ branches: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} aria-label={t('bots.svcGh.branchAria')} /></div>
          <label className="svc-form-line"><span className="svc-mut gh-fk">{t('bots.svcGh.draft', { pr })}</span><Toggle checked={rule.excludeDrafts} label={t('bots.svcGh.draft', { pr })} onChange={(v) => set({ excludeDrafts: v })} /></label>
          <label className="svc-form-line"><span className="svc-mut gh-fk">{t('bots.svcGh.skipOwn')}</span><Toggle checked={rule.skipOwn} label={t('bots.svcGh.skipOwn')} onChange={(v) => set({ skipOwn: v })} /><span className="svc-mut">{t('bots.svcGh.defOn')}</span></label>
          {rule.groups.includes('new') && <label className="svc-form-line"><span className="svc-mut gh-fk">{t('bots.svcGh.mine', { pr })}</span><Toggle checked={rule.mine} label={t('bots.svcGh.mine', { pr })} onChange={(v) => set({ mine: v })} /><span className="svc-mut">{t('bots.svcGh.mineNote')}</span></label>}
          {rule.groups.includes('review_requested') && <label className="svc-form-line"><span className="svc-mut gh-fk">{t('bots.svcGh.reviewMine')}</span><Toggle checked={rule.reviewMine} label={t('bots.svcGh.reviewMineAria')} onChange={(v) => set({ reviewMine: v })} /></label>}
          <label className="svc-form-line"><span className="svc-mut gh-fk">{t(gl ? 'bots.svcGh.pubGl' : 'bots.svcGh.pub')}</span><Toggle checked={rule.anyone} label={t(gl ? 'bots.svcGh.pubAriaGl' : 'bots.svcGh.pubAria')} onChange={(v) => set({ anyone: v })} /><span className="svc-mut">{rule.anyone ? t('bots.svcGh.anyoneOn') : t('bots.svcGh.anyoneOff')}</span></label>
          {rule.skipOwn
            ? <div className="svc-note gh-own"><Icon.Info size={14} /><span><b>{t('bots.svcGh.ownHead')}</b> {t(gl ? 'bots.svcGh.ownBodyGl' : 'bots.svcGh.ownBody', { pr, direct: gl ? `(/ohabout ${handle})` : slug ? `(@${slug} ${handle})` : '' })}</span></div>
            : <div className="svc-note warn gh-own"><Icon.Info size={14} /><span>{t('bots.svcGh.ownWake')}</span></div>}
        </div>
      </div>
    </>
  );
}
export const ghSentence = (rule, opts) => ghRuleSentence(rule, opts);

// ---------- 홈 탭 기다리는 중

const WAIT_REASONS = ['ci', 'ci_failed', 'review', 'changes', 'conflict'];
const waitLabel = (t, w) => (WAIT_REASONS.includes(w.reason) ? t(`bots.svcGh.wait.${w.reason}${w.provider === 'gitlab' && w.reason.startsWith('ci') ? 'Gl' : ''}`) : w.reason);
/** 홈 탭 기다리는 PR·MR(GitHub·GitLab: w.provider 'gitlab' 이면 !번호) */
export function GithubWaiting({ waiting = [], now }) {
  const { t } = useT();
  return waiting.map((w) => (
    <div key={`${w.provider || 'github'}:${w.repo}#${w.number}`} className="svc-line">
      <span className="svc-line-icon gray"><Icon.Branch size={14} /></span>
      <div className="svc-line-text">
        <b><button type="button" className="link-btn" onClick={() => open(w.url)}>{w.repo}{w.provider === 'gitlab' ? '!' : '#'}{w.number}</button> {w.title}</b>
        <small>{w.provider === 'gitlab' ? 'GitLab' : 'GitHub'} · {waitLabel(t, w)}{w.since ? ` · ${t('bots.svcGh.since', { ago: agoText(w.since, now) })}` : ''}</small>
      </div>
      <span className={`svc-chip${w.reason === 'conflict' || w.reason === 'ci_failed' ? ' bad' : ''}`}>{waitLabel(t, w)}</span>
    </div>
  ));
}

// ---------- 설정 › 연결

/** 설정 › 연결의 GitHub 자료(GET /api/svc-connect/github) */
export function useGithubConnect(enabled) {
  const [data, setData] = useState(null);
  const load = useCallback(async () => {
    if (!enabled) return;
    try { setData(await window.room.api('GET', '/api/svc-connect/github')); } catch { setData(null); }
  }, [enabled]);
  useEffect(() => {
    void load();
    if (!enabled) return undefined;
    return window.room.onEvent?.((msg) => { if (msg?.type === 'svc.connections') void load(); });
  }, [enabled, load]);
  return { data, load };
}

function CreateAppDialog({ ghes, serverName, onClose, onToast }) {
  const { t } = useT();
  const [name, setName] = useState(`${BRAND_NAME} · ${serverName || tNow('bots.svcGh.serverFallback')}`);
  const [who, setWho] = useState('org');
  const [org, setOrg] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'ohabout';
  const go = () => run('go', async () => {
    setError('');
    try {
      const r = await window.room.api('POST', '/api/svc-connect/github/manifest', { name: name.trim(), public: who === 'public', org: who === 'org' ? org.trim() : '', ...(ghes ? { baseUrl: baseUrl.trim() } : {}) });
      open(r.url);
      onToast(t('bots.svcGh.createAppToast'));
      onClose();
    } catch (e) { setError(e.message); }
  });
  return (
    <Modal title={ghes ? t('bots.svcGh.createTitleGhes') : t('bots.svcGh.createTitle')} desc={t('bots.svcGh.createDesc')} icon={<Icon.Branch size={18} />} onClose={onClose}
      foot={<><button type="button" className="btn text" onClick={onClose}>{t('bots.svcGh.cancel')}</button><BusyButton className="btn primary" busy={busy === 'go'} busyText={t('bots.svcGh.opening')} disabled={!name.trim() || (ghes && !baseUrl.trim()) || !!busy} onClick={go}>{t('bots.svcGh.goGh')}</BusyButton></>}>
      <div className="gh-create">
        <p>{t('bots.svcGh.createBody')}</p>
        {ghes && <><label className="svc-lab" htmlFor="gh-base">{t('bots.svcGh.ghesUrl')}</label><input id="gh-base" className="input" value={baseUrl} placeholder="https://github.example.com" onChange={(e) => setBaseUrl(e.target.value)} /></>}
        <label className="svc-lab" htmlFor="gh-name">{t('bots.svcGh.appName')}</label>
        <input id="gh-name" className="input" value={name} maxLength={34} onChange={(e) => setName(e.target.value)} />
        <small className="svc-mut">{tSlots(t, 'bots.svcGh.callLine', { code: <code>@{slug} ci-guard {t('bots.svcGh.sayWhat')}</code>, slug: <code>{slug}</code> })}</small>
        <div className="svc-lab">{t('bots.svcGh.whoInstall')}</div>
        <SlideGroup className="gh-who" variant="ring" role="radiogroup" aria-label={t('bots.svcGh.whoInstall')}>
          <button type="button" role="radio" aria-checked={who === 'org'} className={`gh-who-opt${who === 'org' ? ' on' : ''}`} onClick={() => setWho('org')}><b>{t('bots.svcGh.whoOrg')}</b><small>{t('bots.svcGh.whoOrgSub')}</small></button>
          <button type="button" role="radio" aria-checked={who === 'public'} className={`gh-who-opt${who === 'public' ? ' on' : ''}`} onClick={() => setWho('public')}><b>{t('bots.svcGh.whoPub')}</b><small>{t('bots.svcGh.whoPubSub')}</small></button>
        </SlideGroup>
        {who === 'org' && <input className="input sm" value={org} placeholder={t('bots.svcGh.orgPh')} onChange={(e) => setOrg(e.target.value)} aria-label={t('bots.svcGh.orgAria')} />}
        <div className="svc-lab">{t('bots.svcGh.permAsk')}</div>
        <div className="gh-perms">{ghPermissionChips().map((p) => <span key={p} className="svc-chip">{p}</span>)}<span className="svc-chip bad"><Icon.Close size={10} />{t('bots.svcGh.noContents')}</span></div>
        <small className="svc-mut">{t('bots.svcGh.pushNote')}</small>
        {error && <p className="svc-setup-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

function ManualAppDialog({ onClose, onToast, onSaved }) {
  const { t } = useT();
  const [f, setF] = useState({ baseUrl: '', appId: '', privateKey: '', webhookSecret: '', clientId: '', clientSecret: '' });
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = () => run('save', async () => {
    setError('');
    try { await window.room.api('POST', '/api/svc-connect/github/app', { ...f, appId: f.appId.trim() }); onToast(t('bots.svcGh.savedToast')); onSaved(); onClose(); } catch (e) { setError(e.message); }
  });
  return (
    <Modal title={t('bots.svcGh.manualTitle')} desc={t('bots.svcGh.manualDesc')} icon={<Icon.Branch size={18} />} onClose={onClose} lockOutside={!!busy}
      foot={<><button type="button" className="btn text" onClick={onClose}>{t('bots.svcGh.cancel')}</button><BusyButton className="btn primary" busy={busy === 'save'} busyText={t('bots.svcGh.checking2')} disabled={!f.appId || !f.privateKey || !f.webhookSecret || !!busy} onClick={save}>{t('bots.svcGh.checkSave')}</BusyButton></>}>
      <div className="gh-create">
        <label className="svc-lab" htmlFor="gm-base">{t('bots.svcGh.ghUrl')} <small>{t('bots.svcGh.ghUrlHint')}</small></label><input id="gm-base" className="input" value={f.baseUrl} placeholder="https://github.example.com" onChange={set('baseUrl')} />
        <label className="svc-lab" htmlFor="gm-id">{t('bots.svcGh.appId')}</label><input id="gm-id" className="input mono" value={f.appId} onChange={set('appId')} />
        <label className="svc-lab" htmlFor="gm-key">{t('bots.svcGh.pemLabel')}</label><textarea id="gm-key" className="input mono gh-pem" value={f.privateKey} placeholder="-----BEGIN RSA PRIVATE KEY-----" onChange={set('privateKey')} />
        <label className="svc-lab" htmlFor="gm-hook">{t('bots.svcGh.hookSecret')}</label><input id="gm-hook" className="input mono" type="password" value={f.webhookSecret} onChange={set('webhookSecret')} />
        <label className="svc-lab" htmlFor="gm-cid">Client ID · Client secret <small>{t('bots.svcGh.oauthHint')}</small></label>
        <div className="gh-two"><input id="gm-cid" className="input mono" value={f.clientId} placeholder="Iv1.…" onChange={set('clientId')} /><input className="input mono" type="password" value={f.clientSecret} placeholder="client secret" onChange={set('clientSecret')} aria-label="Client secret" /></div>
        <small className="svc-mut">{tSlots(t, 'bots.svcGh.hookUrlNote', { hook: <code>&lt;{t('bots.svcGh.pubUrl')}&gt;/hooks/github-app</code>, cb: <code>&lt;{t('bots.svcGh.pubUrl')}&gt;/o/github/callback</code> })}</small>
        {error && <p className="svc-setup-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

function KeyDialog({ onClose, onToast }) {
  const { t } = useT();
  const [pem, setPem] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const save = () => run('save', async () => {
    try { await window.room.api('POST', '/api/svc-connect/github/app/key', { privateKey: pem }); onToast(t('bots.svcGh.keyChanged')); onClose(); } catch (e) { setError(e.message); }
  });
  return (
    <Modal title={t('bots.svcGh.keyTitle')} desc={t('bots.svcGh.keyDesc')} icon={<Icon.Lock size={18} />} onClose={onClose}
      foot={<><button type="button" className="btn text" onClick={onClose}>{t('bots.svcGh.cancel')}</button><BusyButton className="btn primary" disabled={!pem || !!busy} onClick={save}>{t('bots.svcGh.checkChange')}</BusyButton></>}>
      <div className="gh-create">
        <textarea className="input mono gh-pem" value={pem} placeholder="-----BEGIN RSA PRIVATE KEY-----" onChange={(e) => setPem(e.target.value)} aria-label={t('bots.svcGh.newKeyAria')} />
        {error && <p className="svc-setup-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

/** 설정 › 연결 › 이 서버의 GitHub 앱 줄(관리자) */
export function GithubServerRow({ gh, serverName, usable, onToast, onDrop }) {
  const { t } = useT();
  const app = gh.data?.app;
  const [menu, setMenu] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [deliveries, setDeliveries] = useState(null);
  const [sure, setSure] = useState(false);
  const rotate = async () => {
    try { await window.room.api('POST', '/api/svc-connect/github/app/webhook-secret', {}); onToast(t('bots.svcGh.hookRotated')); } catch (e) { onToast(e.message, null, 'error'); }
  };
  const showDeliveries = async () => {
    try { setDeliveries((await window.room.api('GET', '/api/svc-connect/github/deliveries')).deliveries); } catch (e) { onToast(e.message, null, 'error'); }
  };
  if (!app) {
    return (
      <div className="conn-row warn gh-none">
        <span className="conn-icon" aria-hidden="true"><Icon.Branch size={16} /></span>
        <div className="conn-text"><b>{t('bots.svcGh.noGhApp')}</b><small>{t('bots.svcGh.noGhAppSub')}{!usable ? t('bots.svcGh.fixUrl') : ''}</small></div>
        <button type="button" className="link-btn" disabled={!usable} onClick={() => setDialog('manual')}>{t('bots.svcGh.manual')}</button>
        <button type="button" className="btn sm" disabled={!usable} onClick={() => setDialog('ghes')}>{t('bots.svcGh.mkGhes')}</button>
        <button type="button" className="btn sm primary" disabled={!usable} onClick={() => setDialog('create')}>{t('bots.svcGh.mkGh')}</button>
        {(dialog === 'create' || dialog === 'ghes') && <CreateAppDialog ghes={dialog === 'ghes'} serverName={serverName} onClose={() => setDialog(null)} onToast={onToast} />}
        {dialog === 'manual' && <ManualAppDialog onClose={() => setDialog(null)} onToast={onToast} onSaved={gh.load} />}
      </div>
    );
  }
  const last = app.lastDeliveryAt ? t('bots.svcGh.lastDelivery', { ago: agoText(app.lastDeliveryAt), st: app.lastDeliveryStatus && app.lastDeliveryStatus >= 400 ? app.lastDeliveryStatus : '' }) : t('bots.svcGh.noDelivery');
  return (
    <>
      <div className="conn-row" data-conn={app.id}>
        <span className="conn-icon" aria-hidden="true"><Icon.Branch size={16} /></span>
        <div className="conn-text"><b>{t('bots.svcGh.appTitle', { slug: app.slug })}</b><small>{t('bots.svcGh.appLine', { host: app.baseUrl.replace(/^https?:\/\//, ''), id: app.appId, n: app.installs, last })}</small>{!app.hasOauth && <small className="conn-bad">{t('bots.svcGh.noOauth')}</small>}</div>
        <span className="svc-st ok"><Icon.Check size={11} />{t('bots.svcGh.connected')}</span>
        <button type="button" className="btn sm" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}>{t('bots.svcGh.manage')}<Icon.Down size={12} /></button>
        {menu && (
          <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={240} label={t('bots.svcGh.manageMenu')}>
            <MenuItem icon={<Icon.Out size={14} />} onClick={() => { setMenu(null); open(`${app.baseUrl}/settings/apps/${app.slug}`); }}>{t('bots.svcGh.openAppSettings')}</MenuItem>
            <MenuItem icon={<Icon.Lock size={14} />} onClick={() => { setMenu(null); setDialog('key'); }}>{t('bots.svcGh.keyTitle')}</MenuItem>
            <MenuItem icon={<Icon.Refresh size={14} />} onClick={() => { setMenu(null); void rotate(); }}>{t('bots.svcGh.rotate')}</MenuItem>
            <MenuItem icon={<Icon.Clock size={14} />} onClick={() => { setMenu(null); void showDeliveries(); }}>{t('bots.svcGh.recent20')}</MenuItem>
            <MenuItem icon={<Icon.Trash size={14} />} danger onClick={() => { setMenu(null); setSure(true); }}>{t('bots.svcGh.dropApp')}</MenuItem>
          </Menu>
        )}
        {dialog === 'key' && <KeyDialog onClose={() => setDialog(null)} onToast={onToast} />}
      </div>
      {sure && (
        <div className="conn-row bad">
          <div className="conn-text"><b>{t('bots.svcGh.dropAsk')}</b><small>{t('bots.svcGh.dropBody')}</small></div>
          <button type="button" className="btn sm text" onClick={() => setSure(false)}>{t('bots.svcGh.keep')}</button>
          <BusyButton className="btn sm danger" onClick={onDrop}>{t('bots.svcGh.drop')}</BusyButton>
        </div>
      )}
      {deliveries && (
        <div className="conn-row gh-deliveries">
          <div className="conn-text"><b>{t('bots.svcGh.deliveriesTitle', { n: deliveries.length })}</b>
            {deliveries.map((d) => <small key={d.id} className="gh-delivery"><span>{agoText(d.at)}</span><code>{d.event}</code><span className={`svc-code${d.status >= 400 ? ' bad' : ' ok'}`}>{d.status}</span><span className="svc-mut">{d.result}</span></small>)}
            {!deliveries.length && <small>{t('bots.svcGh.noDeliveries')}</small>}
          </div>
          <button type="button" className="btn sm text" onClick={() => setDeliveries(null)}>{t('bots.svcGh.collapse')}</button>
        </div>
      )}
    </>
  );
}

/** 설정 › 연결 › 내 연결의 GitHub 줄들 */
export function GithubMineRows({ gh, onToast }) {
  const { t } = useT();
  const d = gh.data;
  const [busy, run] = useBusy();
  if (!d?.app) return null;
  const forget = (i) => run(`f:${i.installationId}`, async () => {
    try { await window.room.api('DELETE', `/api/svc-connect/github/installs/${i.installationId}`); onToast(t('bots.svcGh.forgot', { account: i.account })); await gh.load(); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const linked = d.linked?.[0];
  return (
    <>
      {d.installs.map((i) => (
        <div key={i.installationId} className={`conn-row${i.suspended ? ' warn' : ''}`}>
          <span className="conn-icon" aria-hidden="true"><Icon.Branch size={17} /></span>
          <div className="conn-text"><b>GitHub · {i.account}</b><small>{[t(i.accountType === 'Organization' ? 'bots.svcGh.acctOrg' : 'bots.svcGh.acctMe'), t('bots.svcGh.repoCount', { n: i.repos.length }), linked ? t('bots.svcGh.myAcct', { label: linked.label }) : '', i.suspended ? t('bots.svcGh.suspended') : ''].filter(Boolean).join(' · ')}</small></div>
          <span className={`svc-st ${i.suspended ? 'warn' : 'ok'}`}>{i.suspended ? <Icon.Pause size={11} /> : <Icon.Check size={11} />}{i.suspended ? t('bots.svcGh.paused') : t('bots.svcGh.connected')}</span>
          <button type="button" className="btn sm" onClick={() => startInstall(null, onToast)}>{t('bots.svcGh.changeRepos')}</button>
          <button type="button" className="btn sm" disabled={!!busy} onClick={() => forget(i)}>{t('bots.svcGh.forget')}</button>
        </div>
      ))}
      {d.pending > 0 && (
        <div className="conn-row warn">
          <span className="conn-icon" aria-hidden="true"><Icon.Branch size={17} /></span>
          <div className="conn-text"><b>{t('bots.svcGh.orgWait')}</b><small>{t('bots.svcGh.orgWaitSub')}</small></div>
          <span className="svc-st warn"><Icon.Clock size={11} />{t('bots.svcGh.adminWait')}</span>
        </div>
      )}
      <div className="conn-row">
        <span className="conn-icon gray" aria-hidden="true"><Icon.Branch size={16} /></span>
        <div className="conn-text"><b>GitHub</b><small>{t('bots.svcGh.appOf', { slug: d.app.slug })}{linked ? t('bots.svcGh.myAcct', { label: linked.label }) : t('bots.svcGh.linkHint')}</small></div>
        {!linked && <button type="button" className="btn sm" onClick={() => startLink(onToast)}>{t('bots.svcGh.linkAcct')}</button>}
        <button type="button" className="btn sm primary" onClick={() => startInstall(null, onToast)}><Icon.Plus size={12} />{t('bots.svcGh.addInstall')}</button>
      </div>
    </>
  );
}
