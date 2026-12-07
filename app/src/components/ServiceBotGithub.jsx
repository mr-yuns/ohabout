import React, { useCallback, useEffect, useState } from 'react';
import { BusyButton, Icon, Menu, MenuItem, Modal, Toggle } from '../ui.jsx';
import { useBusy } from './ServiceBotParts.jsx';
import { agoText } from '../lib/serviceBots.js';
import { GH_GROUPS, GH_PERMISSION_CHIPS, ghRuleSentence } from '../../core/hookPresets/github.mjs';
import { GL_GROUPS } from '../../core/hookPresets/gitlab.mjs';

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
  try { const r = await window.room.api('POST', '/api/svc-connect/github/install', botId ? { botId } : {}); open(r.url); onToast('브라우저에서 앱을 설치하고 저장소를 선택해 주세요.'); } catch (e) { onToast(e.message, null, 'error'); }
}
async function startLink(onToast) {
  try { const r = await window.room.api('POST', '/api/svc-connect/github/link', {}); open(r.url); onToast('브라우저에서 GitHub 로그인을 마쳐 주세요.'); } catch (e) { onToast(e.message, null, 'error'); }
}

/** 저장소 선택 상자 */
function RepoPicker({ repos, chosen, onChange }) {
  if (!repos.length) return <p className="svc-mut gh-empty">아직 고를 저장소가 없어요. GitHub 에서 앱을 설치하면 여기에 보여요.</p>;
  return (
    <div className="gh-repos" role="group" aria-label="저장소">
      {repos.map((r) => (
        <label key={r.name} className={`gh-repo${chosen.includes(r.name) ? ' on' : ''}`}>
          <input type="checkbox" checked={chosen.includes(r.name)} onChange={(e) => onChange(e.target.checked ? [...chosen, r.name] : chosen.filter((x) => x !== r.name))} />
          <Icon.Branch size={13} /><code>{r.name}</code>{!r.private && <span className="svc-chip">공개</span>}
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
  const d = gh.data;
  const [chosen, setChosen] = useState(preset);
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  useEffect(() => { if (d?.repos?.length && !chosen.length && preset.length) setChosen(preset.filter((p) => d.repos.some((r) => r.name === p))); }, [d?.repos?.length]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return <p className="svc-mut">GitHub 연결을 확인하는 중</p>;
  if (!d.app) {
    return (
      <div className="gh-flow">
        <p className="svc-mut"><Icon.Info size={13} />이 서버에 GitHub 앱이 없어요. 관리자에게 요청하세요 · 앱 없이 받기만 하려면 트리거 탭의 GitHub 웹훅(손 웹훅)을 써요.</p>
      </div>
    );
  }
  const step = !d.repos.length ? (d.pending ? 1 : 0) : 2;
  const connect = () => run('on', async () => {
    setError('');
    try {
      await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/github`, { connectionId: d.app.id, scopes: chosen });
      onToast(`GitHub 를 켰어요 · 저장소 ${chosen.length}개`);
      onDone?.();
    } catch (e) { setError(e.message); }
  });
  return (
    <div className={`gh-flow${compact ? ' compact' : ''}`}>
      <ol className="gh-steps" aria-label="연결 단계">
        {['앱 설치', '조직 승인', '저장소 선택'].map((t, i) => <li key={t} className={i < step ? 'done' : i === step ? 'now' : ''}><i aria-hidden="true">{i < step ? <Icon.Check size={10} /> : i + 1}</i>{t}</li>)}
      </ol>
      <div className="gh-how"><span className="svc-mut">부르는 법</span><code>@{d.app.slug} {bot.handle} 할 말</code><span className="svc-mut">또는</span><code>라벨 ohabout:{bot.handle}</code></div>
      {step === 0 && (
        <div className="gh-line"><span>{d.app.slug} 앱을 저장소나 조직에 설치해요. 조직은 소유자 승인이 필요할 수 있어요.</span>
          <BusyButton className="btn sm primary" onClick={() => startInstall(bot.id, onToast)}>GitHub 에서 설치</BusyButton></div>
      )}
      {step === 1 && (
        <div className="svc-conn-band warn"><Icon.Clock size={13} /><span>조직 소유자 승인을 기다려요. 승인되면 저장소가 여기에 보여요.</span><button type="button" className="btn sm" onClick={() => startInstall(bot.id, onToast)}>다시 설치</button></div>
      )}
      {step === 2 && (
        <>
          <RepoPicker repos={d.repos} chosen={chosen} onChange={setChosen} />
          <div className="gh-line">
            <button type="button" className="link-btn" onClick={() => startInstall(bot.id, onToast)}>다른 저장소 설치하기</button>
            <span className="grow" />
            <BusyButton className="btn sm primary" busy={busy === 'on'} busyText="켜는 중" disabled={!chosen.length || !!busy} onClick={connect}>연결</BusyButton>
          </div>
        </>
      )}
      {!d.linked && <div className="svc-conn-band warn"><Icon.Info size={13} /><span>GitHub 계정을 이어야 내 행동을 거를 수 있어요.</span><button type="button" className="btn sm" onClick={() => startLink(onToast)}>잇기</button></div>}
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
    </div>
  );
}

/** 봇 연결 탭 GitHub 카드 안(켠 뒤): 고른 저장소·빼기·더하기 */
export function GithubBotBody({ bot, k, gh, onToast, onReload }) {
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
          {missing.includes(s) ? <span className="svc-mut bad">앱이 이 저장소에서 빠졌어요</span> : k.lastEventAt ? <span className="svc-mut">마지막 이벤트 {agoText(k.lastEventAt)}</span> : null}
          <span className="grow" />
          <button type="button" className="btn sm text" disabled={!!busy || scopes.length < 2} title={scopes.length < 2 ? '저장소가 하나뿐이면 [이 봇에서 빼기]로 연결을 빼요' : undefined}
            onClick={() => save(scopes.filter((x) => x !== s), `${s} 를 이 봇에서 뺐어요.`)}>빼기</button>
        </div>
      ))}
      {!adding && (
        <div className="svc-conn-row">
          <button type="button" className="btn sm" onClick={() => setAdding(true)}><Icon.Plus size={12} />저장소 더하기</button>
          <small className="svc-mut">GitHub 설치 화면에서 선택하고 돌아와요</small>
        </div>
      )}
      {adding && (
        <div className="gh-add">
          <RepoPicker repos={more} chosen={chosen} onChange={setChosen} />
          <div className="gh-line">
            <button type="button" className="link-btn" onClick={() => startInstall(bot.id, onToast)}>GitHub 에서 저장소 더 설치하기</button>
            <span className="grow" />
            <button type="button" className="btn sm text" onClick={() => setAdding(false)}>취소</button>
            <BusyButton className="btn sm primary" disabled={!chosen.length || !!busy} onClick={() => save([...scopes, ...chosen], `저장소 ${chosen.length}개를 더했어요.`)}>더하기</BusyButton>
          </div>
        </div>
      )}
      {d && !d.linked && <div className="svc-conn-band warn"><Icon.Info size={13} /><span>GitHub 계정을 이어야 내 행동을 거를 수 있어요.</span><button type="button" className="btn sm" onClick={() => startLink(onToast)}>잇기</button></div>}
      {d?.pending > 0 && <div className="svc-conn-band warn"><Icon.Clock size={13} /><span>조직 소유자 승인을 기다리는 설치가 있어요. 승인되면 저장소를 더할 수 있어요.</span></div>}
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
  const set = (patch) => setRule({ ...rule, ...patch });
  const gl = provider === 'gitlab';
  const groups = gl ? GL_GROUPS : GH_GROUPS;
  const pr = gl ? 'MR' : 'PR';
  return (
    <>
      <div className="svc-form-row">
        <span className="svc-form-k">출처</span>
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
          <small className="svc-mut">{rule.repos.length ? `선택한 ${gl ? '프로젝트' : '저장소'}만` : `연결 탭에서 선택한 ${gl ? '프로젝트' : '저장소'} 모두`}</small>
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">무엇<small>이벤트 묶음 {groups.length}</small></span>
        <div className="svc-form-v">
          <div className="svc-events gh-groups">
            {groups.map((g) => (
              <label key={g.id} className={`svc-event${rule.groups.includes(g.id) ? ' on' : ''}`}>
                <Toggle checked={rule.groups.includes(g.id)} label={g.label} onChange={(on) => set({ groups: on ? [...rule.groups, g.id] : rule.groups.filter((x) => x !== g.id) })} />
                <span>{g.label}</span>
              </label>
            ))}
          </div>
          {rule.groups.includes('label') && <div className="svc-form-line"><span className="svc-mut">라벨 이름</span><input className="input sm" value={rule.labels.join(', ')} placeholder="bug, help wanted (비우면 모두)" onChange={(e) => set({ labels: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} aria-label="라벨 이름" /></div>}
        </div>
      </div>
      <div className="svc-form-row">
        <span className="svc-form-k">거르기</span>
        <div className="svc-form-v gh-filters">
          <div className="svc-form-line"><span className="svc-mut gh-fk">브랜치</span><input className="input sm" value={rule.branches.join(', ')} placeholder="main, release/* (비우면 모두)" onChange={(e) => set({ branches: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} aria-label="브랜치 거르기" /></div>
          <label className="svc-form-line"><span className="svc-mut gh-fk">초안 {pr} 빼기</span><Toggle checked={rule.excludeDrafts} label={`초안 ${pr} 빼기`} onChange={(v) => set({ excludeDrafts: v })} /></label>
          <label className="svc-form-line"><span className="svc-mut gh-fk">내 행동 빼기</span><Toggle checked={rule.skipOwn} label="내 행동 빼기" onChange={(v) => set({ skipOwn: v })} /><span className="svc-mut">기본 켬</span></label>
          {rule.groups.includes('new') && <label className="svc-form-line"><span className="svc-mut gh-fk">내가 연 {pr}만</span><Toggle checked={rule.mine} label={`내가 연 ${pr}만`} onChange={(v) => set({ mine: v })} /><span className="svc-mut">리뷰 받기용 · 내 행동이어도 깨요</span></label>}
          {rule.groups.includes('review_requested') && <label className="svc-form-line"><span className="svc-mut gh-fk">나에게 온 요청만</span><Toggle checked={rule.reviewMine} label="나에게 온 리뷰 요청만" onChange={(v) => set({ reviewMine: v })} /></label>}
          <label className="svc-form-line"><span className="svc-mut gh-fk">공개 {gl ? '프로젝트' : '저장소'}</span><Toggle checked={rule.anyone} label={`공개 ${gl ? '프로젝트' : '저장소'}에서 누구 글이든`} onChange={(v) => set({ anyone: v })} /><span className="svc-mut">{rule.anyone ? '누구 글이든 깨워요' : '부를 수 있는 사람이 쓴 것만(기본)'}</span></label>
          {rule.skipOwn
            ? <div className="svc-note gh-own"><Icon.Info size={14} /><span><b>내 행동은 봇을 깨우지 않아요.</b> 내 push·{gl ? '답글·승인' : '답글·리뷰'}으로는 시작하지 않아요. 다만 {gl ? '파이프라인' : 'CI'} 결과·병합 충돌·병합·배포·보안 알림은 내가 일으켰어도 깨워요. 직접 부르기{gl ? `(/ohabout ${handle})` : slug ? `(@${slug} ${handle})` : ''}와 ‘내가 연 {pr}’ 규칙도 깨워요.</span></div>
            : <div className="svc-note warn gh-own"><Icon.Info size={14} /><span>내 글로도 깨어나요 · 고리 한도(같은 곳 10분 3번·하루 20번)만 막아요.</span></div>}
        </div>
      </div>
    </>
  );
}
export const ghSentence = (rule, opts) => ghRuleSentence(rule, opts);

// ---------- 홈 탭 기다리는 중

const WAIT_LABEL = { ci: 'CI 기다림', ci_failed: 'CI 실패 · 고치길 기다림', review: '리뷰 기다림', changes: '변경 요청 받음', conflict: '병합 충돌' };
/** 홈 탭 기다리는 PR·MR(GitHub·GitLab: w.provider 'gitlab' 이면 !번호) */
export function GithubWaiting({ waiting = [], now }) {
  return waiting.map((w) => (
    <div key={`${w.provider || 'github'}:${w.repo}#${w.number}`} className="svc-line">
      <span className="svc-line-icon gray"><Icon.Branch size={14} /></span>
      <div className="svc-line-text">
        <b><button type="button" className="link-btn" onClick={() => open(w.url)}>{w.repo}{w.provider === 'gitlab' ? '!' : '#'}{w.number}</button> {w.title}</b>
        <small>{w.provider === 'gitlab' ? 'GitLab' : 'GitHub'} · {(WAIT_LABEL[w.reason] || w.reason).replace('CI', w.provider === 'gitlab' ? '파이프라인' : 'CI')}{w.since ? ` · ${agoText(w.since, now)}부터` : ''}</small>
      </div>
      <span className={`svc-chip${w.reason === 'conflict' || w.reason === 'ci_failed' ? ' bad' : ''}`}>{(WAIT_LABEL[w.reason] || w.reason).replace('CI', w.provider === 'gitlab' ? '파이프라인' : 'CI')}</span>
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
  const [name, setName] = useState(`ohabout · ${serverName || '서버'}`);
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
      onToast('GitHub 에서 [Create GitHub App]을 눌러 주세요.');
      onClose();
    } catch (e) { setError(e.message); }
  });
  return (
    <Modal title={ghes ? 'GitHub Enterprise에 GitHub 앱 만들기' : 'github.com에 GitHub 앱 만들기'} desc="설정 › 연결 · 이 서버" icon={<Icon.Branch size={18} />} onClose={onClose}
      foot={<><button type="button" className="btn text" onClick={onClose}>취소</button><BusyButton className="btn primary" busy={busy === 'go'} busyText="여는 중" disabled={!name.trim() || (ghes && !baseUrl.trim()) || !!busy} onClick={go}>GitHub로 가기</BusyButton></>}>
      <div className="gh-create">
        <p>GitHub의 앱 매니페스트 화면으로 가서 한 번 누르면 만들어져요. 돌아오면 서버가 개인 키와 웹훅 비밀값을 잠가 둬요.</p>
        {ghes && <><label className="svc-lab" htmlFor="gh-base">GitHub Enterprise 주소</label><input id="gh-base" className="input" value={baseUrl} placeholder="https://github.example.com" onChange={(e) => setBaseUrl(e.target.value)} /></>}
        <label className="svc-lab" htmlFor="gh-name">앱 이름</label>
        <input id="gh-name" className="input" value={name} maxLength={34} onChange={(e) => setName(e.target.value)} />
        <small className="svc-mut">부르는 말: <code>@{slug} ci-guard 할 말</code> (슬러그 <code>{slug}</code>)</small>
        <div className="svc-lab">누가 설치할 수 있나</div>
        <div className="gh-who" role="radiogroup" aria-label="누가 설치할 수 있나">
          <button type="button" role="radio" aria-checked={who === 'org'} className={`gh-who-opt${who === 'org' ? ' on' : ''}`} onClick={() => setWho('org')}><b>이 조직만</b><small>비공개 앱 · 조직 계정에 만들어요</small></button>
          <button type="button" role="radio" aria-checked={who === 'public'} className={`gh-who-opt${who === 'public' ? ' on' : ''}`} onClick={() => setWho('public')}><b>여러 조직</b><small>공개 앱 · 다른 조직도 설치</small></button>
        </div>
        {who === 'org' && <input className="input sm" value={org} placeholder="조직 이름(비우면 내 개인 계정에 만들어요)" onChange={(e) => setOrg(e.target.value)} aria-label="조직 이름" />}
        <div className="svc-lab">청하는 권한</div>
        <div className="gh-perms">{GH_PERMISSION_CHIPS.map((p) => <span key={p} className="svc-chip">{p}</span>)}<span className="svc-chip bad"><Icon.Close size={10} />Contents 없음</span></div>
        <small className="svc-mut">코드 push·PR 만들기는 각자 Mac의 gh 로그인으로 해요.</small>
        {error && <p className="svc-setup-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

function ManualAppDialog({ onClose, onToast, onSaved }) {
  const [f, setF] = useState({ baseUrl: '', appId: '', privateKey: '', webhookSecret: '', clientId: '', clientSecret: '' });
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = () => run('save', async () => {
    setError('');
    try { await window.room.api('POST', '/api/svc-connect/github/app', { ...f, appId: f.appId.trim() }); onToast('GitHub 앱을 확인하고 잠가 두었어요.'); onSaved(); onClose(); } catch (e) { setError(e.message); }
  });
  return (
    <Modal title="GitHub 앱 직접 입력" desc="이미 만든 앱의 값을 넣어요" icon={<Icon.Branch size={18} />} onClose={onClose} lockOutside={!!busy}
      foot={<><button type="button" className="btn text" onClick={onClose}>취소</button><BusyButton className="btn primary" busy={busy === 'save'} busyText="확인하는 중" disabled={!f.appId || !f.privateKey || !f.webhookSecret || !!busy} onClick={save}>확인하고 저장</BusyButton></>}>
      <div className="gh-create">
        <label className="svc-lab" htmlFor="gm-base">GitHub 주소 <small>github.com 이면 비워요</small></label><input id="gm-base" className="input" value={f.baseUrl} placeholder="https://github.example.com" onChange={set('baseUrl')} />
        <label className="svc-lab" htmlFor="gm-id">앱 번호(App ID)</label><input id="gm-id" className="input mono" value={f.appId} onChange={set('appId')} />
        <label className="svc-lab" htmlFor="gm-key">개인 키(.pem 내용)</label><textarea id="gm-key" className="input mono gh-pem" value={f.privateKey} placeholder="-----BEGIN RSA PRIVATE KEY-----" onChange={set('privateKey')} />
        <label className="svc-lab" htmlFor="gm-hook">웹훅 비밀값</label><input id="gm-hook" className="input mono" type="password" value={f.webhookSecret} onChange={set('webhookSecret')} />
        <label className="svc-lab" htmlFor="gm-cid">Client ID · Client secret <small>계정 잇기(사용자 인증)에 써요</small></label>
        <div className="gh-two"><input id="gm-cid" className="input mono" value={f.clientId} placeholder="Iv1.…" onChange={set('clientId')} /><input className="input mono" type="password" value={f.clientSecret} placeholder="client secret" onChange={set('clientSecret')} aria-label="Client secret" /></div>
        <small className="svc-mut">앱 설정의 웹훅 주소는 <code>&lt;서버 공개 주소&gt;/hooks/github-app</code>, 돌아올 주소(Callback URL)는 <code>&lt;서버 공개 주소&gt;/o/github/callback</code> 으로, “Request user authorization (OAuth) during installation” 을 켜 주세요.</small>
        {error && <p className="svc-setup-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

function KeyDialog({ onClose, onToast }) {
  const [pem, setPem] = useState('');
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const save = () => run('save', async () => {
    try { await window.room.api('POST', '/api/svc-connect/github/app/key', { privateKey: pem }); onToast('개인 키를 바꿨어요. GitHub 에서 옛 키를 지워 주세요.'); onClose(); } catch (e) { setError(e.message); }
  });
  return (
    <Modal title="개인 키 바꾸기" desc="GitHub 앱 설정 › Private keys 에서 새로 만든 키" icon={<Icon.Lock size={18} />} onClose={onClose}
      foot={<><button type="button" className="btn text" onClick={onClose}>취소</button><BusyButton className="btn primary" disabled={!pem || !!busy} onClick={save}>확인하고 바꾸기</BusyButton></>}>
      <div className="gh-create">
        <textarea className="input mono gh-pem" value={pem} placeholder="-----BEGIN RSA PRIVATE KEY-----" onChange={(e) => setPem(e.target.value)} aria-label="새 개인 키" />
        {error && <p className="svc-setup-error" role="alert">{error}</p>}
      </div>
    </Modal>
  );
}

/** 설정 › 연결 › 이 서버의 GitHub 앱 줄(관리자) */
export function GithubServerRow({ gh, serverName, usable, onToast, onDrop }) {
  const app = gh.data?.app;
  const [menu, setMenu] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [deliveries, setDeliveries] = useState(null);
  const [sure, setSure] = useState(false);
  const rotate = async () => {
    try { await window.room.api('POST', '/api/svc-connect/github/app/webhook-secret', {}); onToast('웹훅 비밀값을 바꾸고 GitHub 앱 설정에도 넣었어요.'); } catch (e) { onToast(e.message, null, 'error'); }
  };
  const showDeliveries = async () => {
    try { setDeliveries((await window.room.api('GET', '/api/svc-connect/github/deliveries')).deliveries); } catch (e) { onToast(e.message, null, 'error'); }
  };
  if (!app) {
    return (
      <div className="conn-row warn gh-none">
        <span className="conn-icon" aria-hidden="true"><Icon.Branch size={16} /></span>
        <div className="conn-text"><b>GitHub 앱이 없어요</b><small>서버마다 하나 만들어 두면 모든 사람의 봇이 이 앱 이름으로 답해요.{!usable ? ' 먼저 서버 공개 주소를 고쳐 주세요.' : ''}</small></div>
        <button type="button" className="link-btn" disabled={!usable} onClick={() => setDialog('manual')}>직접 입력</button>
        <button type="button" className="btn sm" disabled={!usable} onClick={() => setDialog('ghes')}>GitHub Enterprise에 만들기…</button>
        <button type="button" className="btn sm primary" disabled={!usable} onClick={() => setDialog('create')}>github.com에 만들기</button>
        {(dialog === 'create' || dialog === 'ghes') && <CreateAppDialog ghes={dialog === 'ghes'} serverName={serverName} onClose={() => setDialog(null)} onToast={onToast} />}
        {dialog === 'manual' && <ManualAppDialog onClose={() => setDialog(null)} onToast={onToast} onSaved={gh.load} />}
      </div>
    );
  }
  const last = app.lastDeliveryAt ? `마지막 전달 ${agoText(app.lastDeliveryAt)}${app.lastDeliveryStatus && app.lastDeliveryStatus >= 400 ? ` (${app.lastDeliveryStatus})` : ''}` : '아직 받은 전달이 없어요';
  return (
    <>
      <div className="conn-row" data-conn={app.id}>
        <span className="conn-icon" aria-hidden="true"><Icon.Branch size={16} /></span>
        <div className="conn-text"><b>GitHub 앱 · {app.slug}</b><small>{app.baseUrl.replace(/^https?:\/\//, '')} · 앱 번호 {app.appId} · 설치 {app.installs}곳 · {last}</small>{!app.hasOauth && <small className="conn-bad">Client ID·secret 이 없어 계정 잇기를 못 해요. [직접 입력]으로 다시 넣어 주세요.</small>}</div>
        <span className="svc-st ok"><Icon.Check size={11} />연결됨</span>
        <button type="button" className="btn sm" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}>관리<Icon.Down size={12} /></button>
        {menu && (
          <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={240} label="GitHub 앱 관리">
            <MenuItem icon={<Icon.Out size={14} />} onClick={() => { setMenu(null); open(`${app.baseUrl}/settings/apps/${app.slug}`); }}>GitHub 에서 앱 설정 열기</MenuItem>
            <MenuItem icon={<Icon.Lock size={14} />} onClick={() => { setMenu(null); setDialog('key'); }}>개인 키 바꾸기</MenuItem>
            <MenuItem icon={<Icon.Refresh size={14} />} onClick={() => { setMenu(null); void rotate(); }}>웹훅 비밀값 바꾸기</MenuItem>
            <MenuItem icon={<Icon.Clock size={14} />} onClick={() => { setMenu(null); void showDeliveries(); }}>최근 전달 20개</MenuItem>
            <MenuItem icon={<Icon.Trash size={14} />} danger onClick={() => { setMenu(null); setSure(true); }}>이 서버에서 앱 끊기</MenuItem>
          </Menu>
        )}
        {dialog === 'key' && <KeyDialog onClose={() => setDialog(null)} onToast={onToast} />}
      </div>
      {sure && (
        <div className="conn-row bad">
          <div className="conn-text"><b>앱을 끊을까요?</b><small>서버가 잠가 둔 개인 키·웹훅 비밀값을 지우고 모든 봇의 GitHub 트리거가 멈춰요. GitHub 쪽 앱 지우기는 GitHub 앱 설정에서 해요.</small></div>
          <button type="button" className="btn sm text" onClick={() => setSure(false)}>그대로 두기</button>
          <BusyButton className="btn sm danger" onClick={onDrop}>끊기</BusyButton>
        </div>
      )}
      {deliveries && (
        <div className="conn-row gh-deliveries">
          <div className="conn-text"><b>최근 전달 {deliveries.length}개</b>
            {deliveries.map((d) => <small key={d.id} className="gh-delivery"><span>{agoText(d.at)}</span><code>{d.event}</code><span className={`svc-code${d.status >= 400 ? ' bad' : ' ok'}`}>{d.status}</span><span className="svc-mut">{d.result}</span></small>)}
            {!deliveries.length && <small>받은 전달이 없어요.</small>}
          </div>
          <button type="button" className="btn sm text" onClick={() => setDeliveries(null)}>접기</button>
        </div>
      )}
    </>
  );
}

/** 설정 › 연결 › 내 연결의 GitHub 줄들 */
export function GithubMineRows({ gh, onToast }) {
  const d = gh.data;
  const [busy, run] = useBusy();
  if (!d?.app) return null;
  const forget = (i) => run(`f:${i.installationId}`, async () => {
    try { await window.room.api('DELETE', `/api/svc-connect/github/installs/${i.installationId}`); onToast(`${i.account} 설치를 ohabout 에서 잊었어요.`); await gh.load(); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const linked = d.linked?.[0];
  return (
    <>
      {d.installs.map((i) => (
        <div key={i.installationId} className={`conn-row${i.suspended ? ' warn' : ''}`}>
          <span className="conn-icon" aria-hidden="true"><Icon.Branch size={17} /></span>
          <div className="conn-text"><b>GitHub · {i.account}</b><small>{i.accountType === 'Organization' ? '조직' : '개인'} · 저장소 {i.repos.length}개{linked ? ` · 내 계정 ${linked.label}` : ''}{i.suspended ? ' · 설치가 멈춰 있어요' : ''}</small></div>
          <span className={`svc-st ${i.suspended ? 'warn' : 'ok'}`}>{i.suspended ? <Icon.Pause size={11} /> : <Icon.Check size={11} />}{i.suspended ? '멈춤' : '연결됨'}</span>
          <button type="button" className="btn sm" onClick={() => startInstall(null, onToast)}>저장소 바꾸기</button>
          <button type="button" className="btn sm" disabled={!!busy} onClick={() => forget(i)}>잊기</button>
        </div>
      ))}
      {d.pending > 0 && (
        <div className="conn-row warn">
          <span className="conn-icon" aria-hidden="true"><Icon.Branch size={17} /></span>
          <div className="conn-text"><b>GitHub · 조직 승인 대기</b><small>설치를 요청했어요. 조직 소유자가 승인하면 저장소가 보여요.</small></div>
          <span className="svc-st warn"><Icon.Clock size={11} />관리자 승인 대기</span>
        </div>
      )}
      <div className="conn-row">
        <span className="conn-icon gray" aria-hidden="true"><Icon.Branch size={16} /></span>
        <div className="conn-text"><b>GitHub</b><small>{d.app.slug} 앱 · {linked ? `내 계정 ${linked.label}` : 'GitHub 계정을 이으면 다른 사람의 봇이 나를 알아보고, 내 봇이 내 행동을 걸러요'}</small></div>
        {!linked && <button type="button" className="btn sm" onClick={() => startLink(onToast)}>GitHub 계정 잇기</button>}
        <button type="button" className="btn sm primary" onClick={() => startInstall(null, onToast)}><Icon.Plus size={12} />설치 더하기</button>
      </div>
    </>
  );
}
