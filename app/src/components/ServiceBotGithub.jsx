import { BRAND_NAME } from '../../core/brand.mjs';
import React, { useEffect, useState } from 'react';
import { BusyButton, Confirm, ErrorLine, FailRow, Icon, IconButton, Menu, MenuItem, Modal, ModalCancel, Seg, SlideGroup } from '../ui.jsx';
import { CheckLine, EventChecks, ListInput, PickChips, useBusy } from './ServiceBotParts.jsx';
import { GH_GROUPS, GL_GROUPS, eventText, ghPermissionChips } from '../lib/svcText.js';
import { onBot, useSvcRead } from '../lib/svcRead.js';
import { t as tNow } from '../../core/i18n/index.mjs';
import { useT } from '../lib/i18n.jsx';
import { CopyRow } from './ServiceBotHook.jsx';
import { ServiceLogo } from './SvcServices.jsx';
import { agoText } from '../lib/format.js';

// GitHub 앱 연결 화면(서비스 봇 설계안 4.3 GitHub·7.3.2·7.3.3·7.9, 9절 PR 9). 서버는 server/src/connectors/github.js 예요.
//   GithubServerRow   설정 › 서버의 GitHub 줄(관리자): 앱이 없으면 [시작하기] 하나 → 만들기 창, 있으면 [관리]
//   GithubRuleFields  자동 실행 폼의 GitHub·GitLab 칸(이벤트 묶음·저장소·거르기)
//   GithubWaiting     홈 탭 "기다리는 중"의 PR(CI·리뷰·충돌)
// 봇에서 연결하고 저장소를 고르는 일은 SvcConnect.jsx 창이, 연결한 뒤의 화면은 SvcConnList.jsx 가 그려요.
// 브라우저 왕복(앱 만들기·설치·계정 잇기)은 시스템 브라우저로 열고, 돌아오면 서버가 svc.connections 를 보내 화면이 스스로 다음 걸음으로 가요.

const open = (url) => window.room.openExternal(url);

/** 봇의 GitHub 자료(GET /api/svc-bots/:id/github): 고를 수 있는 저장소·승인 대기·계정 이음·기다리는 PR */
export function useGithubBot(bot, on = true) {
  return useSvcRead(`github:${bot.id}`, () => window.room.api('GET', `/api/svc-bots/${bot.id}/github`), { on, watch: onBot(bot.id) });
}

export async function startInstall(botId, onToast) {
  try { const r = await window.room.api('POST', '/api/svc-connect/github/install', botId ? { botId } : {}); open(r.url); } catch (e) { onToast(e.message, null, 'error'); }
}
export async function startLink(onToast) {
  try { const r = await window.room.api('POST', '/api/svc-connect/github/link', {}); open(r.url); } catch (e) { onToast(e.message, null, 'error'); }
}

// ---------- 자동 실행 규칙 칸

export const GH_RULE_DEFAULT = { groups: [], repos: [], branches: [], labels: [], excludeDrafts: true, skipOwn: true, anyone: false, reviewMine: false, mine: false };
export const ghRuleOf = (events) => ({ ...GH_RULE_DEFAULT, ...(events || {}) });
/** 서버에 보낼 모양(빈 목록·기본값도 그대로, cleanGhRule 이 맞춤) */
export const ghRuleOut = (r) => ({ groups: r.groups, repos: r.repos, branches: r.branches, labels: r.labels, excludeDrafts: r.excludeDrafts, skipOwn: r.skipOwn, anyone: r.anyone, reviewMine: r.reviewMine, mine: r.mine, ...(r.newOnly ? { newOnly: r.newOnly } : {}) });
/** 묶음 'new' 를 화면에서는 새 이슈·새 PR 두 줄로: 고른 줄 ↔ { groups, newOnly } */
export const ghPicks = (rule) => rule.groups.flatMap((g) => (g !== 'new' ? [g] : rule.newOnly ? [`new_${rule.newOnly}`] : ['new_issue', 'new_pr']));
export function ghPicked(next) {
  const fresh = next.filter((id) => id.startsWith('new_'));
  return { groups: [...(fresh.length ? ['new'] : []), ...next.filter((id) => !id.startsWith('new_'))], newOnly: fresh.length === 1 ? fresh[0].slice(4) : '' };
}

/** GitHub·GitLab 규칙 칸(GitLab 은 같은 칸에 MR·프로젝트 낱말, provider='gitlab') */
export function GithubRuleFields({ rule, setRule, scopes = [], provider = 'github' }) {
  const { t } = useT();
  const set = (patch) => setRule({ ...rule, ...patch });
  const gl = provider === 'gitlab';
  const groups = gl ? GL_GROUPS : GH_GROUPS;
  const pr = gl ? 'MR' : 'PR';
  const first = ['review_requested', 'ci_failed'];
  const ordered = [...['issue', 'pr'].map((x) => ({ id: `new_${x}`, label: t(`bots.group.${gl ? 'gl' : 'gh'}.new_${x}`) })), ...first.map((id) => groups.find((g) => g.id === id)), ...groups.filter((g) => g.id !== 'new' && !first.includes(g.id))];
  const [more, setMore] = useState(false);
  return (
    <>
      {scopes.length > 0 && <PickChips title={t(gl ? 'bots.autos.projects' : 'bots.svcGh.repos')} hint={t(gl ? 'bots.autos.projectsAll' : 'bots.svcGh.reposAll')} items={[...new Set([...scopes, ...rule.repos])].map((id) => ({ id, name: id }))} value={rule.repos} onChange={(repos) => set({ repos })} />}
      <div className="svc-q-f"><b>{t('bots.autos.whichEvents')}</b>
        <EventChecks options={ordered} value={ghPicks(rule)} onChange={(next) => set(ghPicked(next))} first={4} />
        {rule.groups.includes('label') && <ListInput label={t('bots.svcGh.labelName')} value={rule.labels} placeholder="bug, good first issue" note={t('bots.autos.emptyAll')} onChange={(labels) => set({ labels })} />}
      </div>
      <button type="button" className="svc-more-btn" aria-expanded={more} onClick={() => setMore(!more)}><Icon.Right size={13} />{t('bots.svcGh.exceptN')}</button>
      {more && (
        <div className="svc-checks one">
          <CheckLine checked={rule.excludeDrafts} onChange={(v) => set({ excludeDrafts: v })}>{t('bots.svcGh.draft', { pr })}</CheckLine>
          <CheckLine checked={rule.skipOwn} onChange={(v) => set({ skipOwn: v })}>{t('bots.svcGh.skipOwn')}</CheckLine>
          {rule.groups.includes('new') && rule.newOnly !== 'issue' && <CheckLine checked={rule.mine} onChange={(v) => set({ mine: v })}>{t('bots.svcGh.mine', { pr })}</CheckLine>}
          {rule.groups.includes('review_requested') && <CheckLine checked={rule.reviewMine} onChange={(v) => set({ reviewMine: v })}>{t('bots.svcGh.reviewMine')}</CheckLine>}
          <CheckLine checked={rule.anyone} onChange={(v) => set({ anyone: v })}>{t(gl ? 'bots.autos.anyoneGl' : 'bots.svcGh.anyoneIn')}</CheckLine>
          <ListInput label={t('bots.svcGh.branch')} value={rule.branches} placeholder="main, release/*" note={t('bots.autos.emptyAll')} onChange={(branches) => set({ branches })} />
        </div>
      )}
    </>
  );
}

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
        <small>{w.provider === 'gitlab' ? 'GitLab' : 'GitHub'}{w.since ? ` · ${t('bots.svcGh.since', { ago: agoText(w.since, now) })}` : ''}</small>
      </div>
      <span className={`svc-chip${w.reason === 'conflict' || w.reason === 'ci_failed' ? ' bad' : ''}`}>{waitLabel(t, w)}</span>
    </div>
  ));
}

// ---------- 설정 › 연결

/** 설정 › 연결의 GitHub 자료(GET /api/svc-connect/github) */
export function useGithubConnect(enabled) {
  return useSvcRead('github', () => window.room.api('GET', '/api/svc-connect/github'), { on: enabled });
}

/** 회사 GitHub(GitHub Enterprise)의 주소: https:// 를 빼고 적어도 돼요 */
const siteOf = (v) => { const u = v.trim().replace(/\/+$/, ''); return !u || /^https?:\/\//i.test(u) ? u : `https://${u}`; };

/** 서버 이름(앱 이름의 바탕): 공개 주소의 첫 토막, www 는 건너뛰어요. https://www.ohabout.com → ohabout */
export const serverNameOf = (url) => { try { const parts = new URL(url).hostname.split('.'); return (parts[0] === 'www' && parts.length > 2 ? parts[1] : parts[0]) || ''; } catch { return ''; } };

/** 꺼진 단추의 말풍선 한 줄: 아직 비어 있는 칸의 이름. fields: [[이름, 채웠는지], …] */
const emptyFields = (t, fields) => { const left = fields.filter(([, ok]) => !ok).map(([name]) => name); return left.length ? t('bots.svcGh.empty', { fields: left.join(', ') }) : undefined; };

/** 앱 만들기: GitHub 화면에서 초록 단추를 한 번 누르면 끝나요. onManual: 이미 만든 앱의 값을 직접 넣기 */
function CreateAppDialog({ serverName, onClose, onToast, onManual, onOpened = null }) {
  const { t } = useT();
  const [own, setOwn] = useState(false); // github.com 이 아닌 회사 GitHub
  const [name, setName] = useState(`${BRAND_NAME} · ${serverName || tNow('bots.svcGh.serverFallback')}`);
  const [who, setWho] = useState('org');
  const [org, setOrg] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [error, setError] = useState('');
  const [more, setMore] = useState(false);
  const [busy, run] = useBusy();
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'ohabout';
  const go = () => run('go', async () => {
    setError('');
    try {
      const r = await window.room.api('POST', '/api/svc-connect/github/manifest', { name: name.trim(), public: who === 'public', org: who === 'org' ? org.trim() : '', ...(own ? { baseUrl: siteOf(baseUrl) } : {}) });
      open(r.url);
      if (onOpened) onOpened(); else onClose(); // onOpened: 연결하던 창이 이어서 기다려요
    } catch (e) { setError(e.message); }
  });
  const problem = emptyFields(t, [[t('bots.svcGh.ghesUrl'), !own || !!baseUrl.trim()], [t('bots.svcGh.appName'), !!name.trim()]]);
  return (
    <Modal title={t('bots.svcGh.createTitle')} icon={<ServiceLogo id="github" size={22} />} onClose={onClose}
      foot={<><ModalCancel>{t('bots.svcGh.cancel')}</ModalCancel><BusyButton className="btn primary" busy={busy === 'go'} busyText={t('bots.svcGh.opening')} disabled={!!problem || !!busy} why={problem} onClick={go}>{t('bots.svcGh.goGh')}<Icon.Out size={13} /></BusyButton></>}>
      <div className="gh-create">
        <p>{t('bots.svcGh.createBody')}</p>
        <div className="svc-lab">{t('bots.svcGh.where')}</div>
        <Seg value={own ? 'own' : 'com'} onChange={(v) => { setOwn(v === 'own'); setError(''); }} options={[{ value: 'com', label: 'github.com' }, { value: 'own', label: t('bots.svcGh.whereOwn') }]} aria-label={t('bots.svcGh.where')} />
        {own && <><label className="svc-lab" htmlFor="gh-base">{t('bots.svcGh.ghesUrl')}</label><input id="gh-base" className="input" autoFocus value={baseUrl} placeholder="https://github.example.com" onChange={(e) => { setBaseUrl(e.target.value); setError(''); }} /></>}
        <label className="svc-lab" htmlFor="gh-name">{t('bots.svcGh.appName')}</label>
        <input id="gh-name" className="input" value={name} maxLength={34} onChange={(e) => setName(e.target.value)} />
        <small className="svc-mut">{t('bots.svcGh.callLine', { code: `@${slug}` })}</small>
        <div className="svc-lab">{t('bots.svcGh.whoInstall')}</div>
        <SlideGroup className="gh-who" variant="ring" role="radiogroup" aria-label={t('bots.svcGh.whoInstall')}>
          <button type="button" role="radio" aria-checked={who === 'org'} className={`gh-who-opt${who === 'org' ? ' on' : ''}`} onClick={() => setWho('org')}><b>{t('bots.svcGh.whoOrg')}</b><small>{t('bots.svcGh.whoOrgSub')}</small></button>
          <button type="button" role="radio" aria-checked={who === 'public'} className={`gh-who-opt${who === 'public' ? ' on' : ''}`} onClick={() => setWho('public')}><b>{t('bots.svcGh.whoPub')}</b><small>{t('bots.svcGh.whoPubSub')}</small></button>
        </SlideGroup>
        {who === 'org' && <input className="input sm" value={org} placeholder={t('bots.svcGh.orgPh')} onChange={(e) => setOrg(e.target.value)} aria-label={t('bots.svcGh.orgAria')} />}
        <div className="svc-lab">{t('bots.svcGh.permAsk')}</div>
        <ul className="gh-can">
          {['issues', 'checks', 'alerts'].map((k) => <li key={k}><Icon.Check size={13} />{t(`bots.svcGh.can.${k}`)}</li>)}
          <li className="no"><Icon.Lock size={13} />{t('bots.svcGh.noContents')}</li>
        </ul>
        <button type="button" className="svc-one-more" aria-expanded={more} onClick={() => setMore(!more)}><Icon.Right size={12} />{t('bots.svcGh.permMore')}</button>
        {more && <div className="gh-perms">{ghPermissionChips().map((p) => <span key={p} className="svc-chip">{p}</span>)}</div>}
        {error && <ErrorLine text={error} />}
        <button type="button" className="svc-one-more" onClick={onManual}><Icon.Right size={12} />{t('bots.svcGh.haveApp')}</button>
      </div>
    </Modal>
  );
}

/** 연결하던 창 안에서 앱 만들기: 설정 › 서버로 보내지 않고 그 자리에서 만들고 이어 가요. onOpened: GitHub 화면을 열었어요 */
export function GithubAppSetup({ publicUrl, onClose, onToast, onOpened, onSaved }) {
  const [manual, setManual] = useState(false);
  return manual ? <ManualAppDialog publicUrl={publicUrl} onClose={onClose} onToast={onToast} onSaved={onSaved} />
    : <CreateAppDialog serverName={serverNameOf(publicUrl)} onClose={onClose} onToast={onToast} onOpened={onOpened} onManual={() => setManual(true)} />;
}

/** 이미 만든 앱의 값 넣기. app 을 주면 다시 넣기(계정 연결 값이 빠졌을 때, MA6b-29): 앱 번호와 주소는 채워 둬요 */
function ManualAppDialog({ app = null, publicUrl, onClose, onToast, onSaved }) {
  const { t } = useT();
  const [f, setF] = useState({ baseUrl: app && !/^https?:\/\/github\.com$/.test(app.baseUrl || '') ? app.baseUrl : '', appId: app ? String(app.appId || '') : '', privateKey: '', webhookSecret: '', clientId: '', clientSecret: '' });
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setError(''); };
  const [cid, csec] = [!!f.clientId.trim(), !!f.clientSecret.trim()]; // 둘 중 하나만 넣으면 계정 연결을 못 해요
  const problem = emptyFields(t, [[t('bots.svcGh.appId'), !!f.appId.trim()], [t('bots.svcGh.pemLabel'), !!f.privateKey], [t('bots.svcGh.hookSecret'), !!f.webhookSecret], ['Client ID', cid || !csec], ['Client secret', csec || !cid]]);
  const save = () => run('save', async () => {
    setError('');
    try { await window.room.api('POST', '/api/svc-connect/github/app', { ...f, baseUrl: siteOf(f.baseUrl), appId: f.appId.trim() }); onSaved(); onClose(); } catch (e) { setError(e.message); }
  });
  const base = String(publicUrl || '').replace(/\/+$/, '');
  return (
    <Modal title={t('bots.svcGh.manualTitle')} desc={t('bots.svcGh.manualDesc')} icon={<ServiceLogo id="github" size={22} />} onClose={onClose} lockOutside={!!busy}
      foot={<><ModalCancel>{t('bots.svcGh.cancel')}</ModalCancel><BusyButton className="btn primary" busy={busy === 'save'} busyText={t('bots.svcGh.checking2')} disabled={!!problem || !!busy} why={problem} onClick={save}>{t('bots.svcGh.checkSave')}</BusyButton></>}>
      <div className="gh-create">
        <label className="svc-lab" htmlFor="gm-base">{t('bots.svcGh.ghUrl')} <small>{t('bots.svcGh.ghUrlHint')}</small></label><input id="gm-base" className="input" value={f.baseUrl} placeholder="https://github.example.com" onChange={set('baseUrl')} />
        <label className="svc-lab" htmlFor="gm-id">{t('bots.svcGh.appId')}</label><input id="gm-id" className="input mono" value={f.appId} inputMode="numeric" onChange={set('appId')} />
        <PemField id="gm-key" value={f.privateKey} onChange={(v) => { setF((x) => ({ ...x, privateKey: v })); setError(''); }} />
        <label className="svc-lab" htmlFor="gm-hook">{t('bots.svcGh.hookSecret')}</label><input id="gm-hook" className="input mono" type="password" autoComplete="off" value={f.webhookSecret} onChange={set('webhookSecret')} />
        <label className="svc-lab" htmlFor="gm-cid">Client ID · Client secret <small>{t('bots.svcGh.oauthHint')}</small></label>
        <div className="gh-two"><input id="gm-cid" className="input mono" value={f.clientId} placeholder="Iv1.…" onChange={set('clientId')} /><input className="input mono" type="password" autoComplete="off" value={f.clientSecret} placeholder="client secret" onChange={set('clientSecret')} aria-label="Client secret" /></div>
        <p className="svc-q-note">{t('bots.svcGh.hookUrlNote')}</p>
        <CopyRow label={t('bots.svcGh.hookUrl')} value={`${base}/hooks/github-app`} />
        <CopyRow label="Callback URL" value={`${base}/o/github/callback`} />
        {error && <ErrorLine text={error} />}
      </div>
    </Modal>
  );
}

/** 개인 키 넣기: 파일을 고르거나 붙여 넣어요. 넣은 키는 화면에 보이지 않아요(MA6b-34) */
function PemField({ id, value, onChange }) {
  const { t } = useT();
  const pick = async (file) => { if (file && file.size < 20000) onChange(await file.text().catch(() => '')); };
  return (
    <>
      <label className="svc-lab" htmlFor={id}>{t('bots.svcGh.pemLabel')}</label>
      <div className="gh-pem">
        <textarea id={id} className="input mono" rows={1} spellCheck={false} autoComplete="off" value={value} placeholder={t('bots.svcGh.pemPh')} onChange={(e) => onChange(e.target.value)} />
        <label className="btn"><Icon.File size={13} />{t('bots.gsetup.file')}<input type="file" accept=".pem" className="sr-only" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ''; }} /></label>
      </div>
    </>
  );
}

function KeyDialog({ onClose, onToast }) {
  const { t } = useT();
  const [pem, setPem] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const save = () => run('save', async () => {
    setError('');
    try { await window.room.api('POST', '/api/svc-connect/github/app/key', { privateKey: pem }); onToast(t('bots.svcGh.keyChanged')); onClose(); } catch (e) { setError(e.message); }
  });
  return (
    <Modal title={t('bots.svcGh.keyTitle')} desc={t('bots.svcGh.keyDesc')} icon={<Icon.Lock size={18} />} onClose={onClose} lockOutside={!!busy}
      foot={<><ModalCancel>{t('bots.svcGh.cancel')}</ModalCancel><BusyButton className="btn primary" busy={busy === 'save'} busyText={t('bots.svcGh.checking2')} disabled={!pem.trim() || !!busy} why={t('common.need.text')} onClick={save}>{t('bots.svcGh.checkChange')}</BusyButton></>}>
      <div className="gh-create">
        <PemField id="gk-pem" value={pem} onChange={(v) => { setPem(v); setError(''); }} />
        {error && <ErrorLine text={error} />}
      </div>
    </Modal>
  );
}

/** 설정 › 서버의 GitHub 앱 줄(관리자). onAddress: 서버 공개 주소가 아직이면 그 줄로. onDrop(앱 이름과 GitHub 에서 앱을 지우는 쪽) */
export function GithubServerRow({ gh, serverName, publicUrl = '', usable, onToast, onDrop, onAddress = null }) {
  const { t } = useT();
  const app = gh.data?.app;
  const [menu, setMenu] = useState(null);
  const [dialog, setDialog] = useState(null); // 'create' · 'manual' · 'key'
  const [deliveries, setDeliveries] = useState(null);
  const [ask, setAsk] = useState(''); // 'drop' 앱 끊기 · 'rotate' 웹훅 비밀값 바꾸기
  const [, redraw] = useState(0);
  useEffect(() => { const timer = setInterval(() => redraw((n) => n + 1), 30e3); return () => clearInterval(timer); }, []); // "3분 전"이 멈춰 있지 않게(봇 화면과 같은 30초)
  useEffect(() => { setAsk(''); setDeliveries(null); setMenu(null); }, [app?.id, app?.appId]); // 앞 앱에 하던 물음이 새 앱에 남지 않게(MA6b-30)
  const rotate = async () => {
    try { await window.room.api('POST', '/api/svc-connect/github/app/webhook-secret', {}); onToast(t('bots.svcGh.hookRotated')); } catch (e) { onToast(e.message, null, 'error'); } finally { setAsk(''); }
  };
  const showDeliveries = async () => {
    try { setDeliveries((await window.room.api('GET', '/api/svc-connect/github/deliveries')).deliveries); } catch (e) { onToast(e.message, null, 'error'); }
  };
  const manual = dialog === 'manual' ? <ManualAppDialog app={app} publicUrl={publicUrl} onClose={() => setDialog(null)} onToast={onToast} onSaved={gh.load} /> : null;
  if (!app) {
    const failed = !gh.data && gh.error;
    return (
      <div className="conn-row">
        <span className="conn-icon gray" aria-hidden="true"><ServiceLogo id="github" size={18} /></span>
        <div className="conn-text"><b>GitHub</b>{failed ? <FailRow onRetry={gh.load} /> : <small>{t(usable ? 'settings.connections.githubOff' : 'settings.connections.githubUrl')}</small>}</div>
        {failed ? null : usable ? <button type="button" className="btn sm" disabled={!gh.data} onClick={() => setDialog('create')}>{t('settings.connections.googleStart')}</button>
            : onAddress ? <button type="button" className="btn sm" onClick={onAddress}>{t('settings.connections.urlFirst')}</button> : null}
        {dialog === 'create' && <CreateAppDialog serverName={serverName} onClose={() => setDialog(null)} onToast={onToast} onManual={() => setDialog('manual')} />}
        {manual}
      </div>
    );
  }
  const last = app.lastDeliveryAt ? t('bots.svcGh.lastDelivery', { ago: agoText(app.lastDeliveryAt), st: app.lastDeliveryStatus && app.lastDeliveryStatus >= 400 ? app.lastDeliveryStatus : '' }) : t('bots.svcGh.noDelivery');
  const act = (fn) => () => { setMenu(null); fn(); };
  const settings = app.settingsUrl || `${app.baseUrl}/settings/apps/${app.slug}`; // 옛 서버는 주소를 주지 않아요
  return (
    <>
      <div className={`conn-row${app.hasOauth ? '' : ' warn'}`} data-conn={app.id}>
        <span className="conn-icon gray" aria-hidden="true"><ServiceLogo id="github" size={18} /></span>
        <div className="conn-text"><b>GitHub</b><small>{t('bots.svcGh.appLine', { slug: app.slug, host: app.baseUrl.replace(/^https?:\/\//, ''), n: app.installs, last })}</small>{!app.hasOauth && <small className="conn-bad">{t('bots.svcGh.noOauth')}</small>}</div>
        {!app.hasOauth && <button type="button" className="btn sm" onClick={() => setDialog('manual')}>{t('bots.svcGh.manual')}</button>}
        <IconButton label={t('bots.svcGh.manageMenu')} active={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.More size={16} /></IconButton>
        {menu && (
          <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={240} label={t('bots.svcGh.manageMenu')}>
            <MenuItem icon={<Icon.Out size={14} />} onClick={act(() => open(settings))}>{t('bots.svcGh.openAppSettings')}</MenuItem>
            <MenuItem icon={<Icon.Edit size={14} />} onClick={act(() => setDialog('manual'))}>{t('bots.svcGh.manual')}</MenuItem>
            <MenuItem icon={<Icon.Lock size={14} />} onClick={act(() => setDialog('key'))}>{t('bots.svcGh.keyTitle')}</MenuItem>
            <MenuItem icon={<Icon.Bolt size={14} />} onClick={act(() => setAsk('rotate'))}>{t('bots.svcGh.rotate')}</MenuItem>
            <MenuItem icon={<Icon.Clock size={14} />} onClick={act(() => void showDeliveries())}>{t('bots.svcGh.recent20')}</MenuItem>
            <MenuItem icon={<Icon.Trash size={14} />} danger onClick={act(() => setAsk('drop'))}>{t('bots.svcGh.dropApp')}</MenuItem>
          </Menu>
        )}
        {dialog === 'key' && <KeyDialog onClose={() => setDialog(null)} onToast={onToast} />}
        {manual}
      </div>
      {ask === 'drop' && <Confirm title={t('bots.svcGh.dropAsk')} danger confirmLabel={t('bots.svcGh.drop')} onClose={() => setAsk('')} onConfirm={async () => { await onDrop({ name: app.name || app.slug, url: `${settings}/advanced` }); setAsk(''); }}>{t('bots.svcGh.dropBody')}</Confirm>}
      {ask === 'rotate' && <Confirm title={t('bots.svcGh.rotateAsk')} danger confirmLabel={t('bots.svcList.change')} onClose={() => setAsk('')} onConfirm={rotate} />}
      {deliveries && (
        <div className="conn-row gh-deliveries">
          <div className="conn-text"><b>{t('bots.svcGh.deliveriesTitle', { n: deliveries.length })}</b>
            {deliveries.map((d) => <small key={d.id} className="gh-delivery"><span>{agoText(d.at)}</span><span className={d.status >= 400 ? 'bad' : undefined}>{t(d.status >= 400 ? 'bots.hk.reject' : 'bots.hk.accepted')}</span><span>{eventText(d.event)}</span></small>)}
            {!deliveries.length && <small>{t('bots.svcGh.noDeliveries')}</small>}
          </div>
          <button type="button" className="btn sm text" onClick={() => setDeliveries(null)}>{t('bots.svcGh.collapse')}</button>
        </div>
      )}
    </>
  );
}
