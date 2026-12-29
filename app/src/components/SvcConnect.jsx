import React, { useEffect, useRef, useState } from 'react';
import { BusyButton, ErrorLine, Icon, LoadFail, LoadingText, Seg, Select } from '../ui.jsx';
import { copyLabel, useCopy } from '../lib/copy.js';
import { dropKept, keepValue, useKept } from '../lib/keptDraft.js';
import { botDataOf, connName, connsOf, hookPut, isGoogle, unitOf, usableConn } from '../lib/svcConn.js';
import { googleCan } from '../../core/hookPresets/google.mjs';
import { useReread } from '../lib/useReread.js';
import { useSvcRead } from '../lib/svcRead.js';
import { useT } from '../lib/i18n.jsx';
import { useBusy } from './ServiceBotParts.jsx';
import { ManualHook } from './ServiceBotHook.jsx';
import GoogleSetup from './SvcGoogleSetup.jsx';
import { GithubAppSetup } from './ServiceBotGithub.jsx';
import Wiz, { How, Waiting } from './SvcWiz.jsx';
import { useGoogleLogin } from './SvcGoogleLogin.jsx';
import { SERVICE_DOES, ServiceLogo, serviceName } from './SvcServices.jsx';
import SvcPicker from './SvcPicker.jsx';
import '../svcConnect.css';

// 서비스 연결 창: 어느 서비스든 창 하나로 처음부터 끝까지. ① 로그인·허락 ② 볼 곳 고르기. 끝나면 창이 닫히고 그 연결의 화면이 열려요(onOpen).
//   앞서 연결한 것이 있으면 ② 부터, 다시 연결할 때는 ① 만 열려요(고른 곳과 자동 실행은 그대로).
//   Google 은 한 화면이에요: 어디까지 맡길지 먼저 고르고 로그인해요. 고른 만큼만 Google 에 청하고, 이미 허락받은 일이면 로그인 없이 바로 켜요.
//   바깥 화면에서 허락하면(서버 알림 svc.connections) 저절로 다음으로 가요. 부르는 말과 자동 실행은 연결의 화면에 있어요.
//   웹훅을 저절로 만들지 못한 GitLab·Jira 는 "이 두 가지를 넣어 주세요" 화면이 하나 더 있어요. 닫아도 목록의 [이어서 하기]로 다시 열려요.
// 토큰은 서버(Google 은 이 Mac)에 잠가 두고 화면에는 다시 보이지 않아요. 적다 만 토큰은 남기지 않아요.

const openUrl = (url) => window.room.openExternal(url);
const TOKEN_MIN = 16;
const SLACK_TOKEN = /^xoxe-[0-9]-[A-Za-z0-9-]{20,400}$/;
const MAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** 적은 주소: https:// 를 빼고 적어도 되고, 끝의 / 는 없애요 */
export const siteUrl = (v) => { const s = String(v || '').trim().replace(/\/+$/, ''); return !s || /^https?:\/\//i.test(s) ? s : `https://${s}`; };
const isUrl = (v) => /^https?:\/\/[^\s/]+/i.test(v);
const isAtlassian = (v) => /^https?:\/\/[^/]+\.atlassian\.net(\/|$)/i.test(v);

// Google 에 어디까지 맡길지: [고른 값, 글, 청하는 일(core/hookPresets/google.mjs GOOGLE_USES), 봇 연결에 저장하는 표시]
const LEVELS = {
  gmail: [['read', 'mailRead', 'mail', []], ['draft', 'mailDraft', 'draft', ['draft']], ['write', 'mailSend', 'send', ['send']]],
  calendar: [['read', 'calRead', 'calendar', []], ['write', 'calWrite', 'calendarWrite', ['write']]],
};
/** 고를 수 있는 것. old: 답장 초안을 따로 저장하지 못하는 옛 서버(표시가 없는 연결이 초안까지예요) */
const levelsOf = (id, old) => (old && id === 'gmail' ? LEVELS.gmail.slice(1).map((x) => (x[0] === 'draft' ? [...x.slice(0, 3), []] : x)) : LEVELS[id]);
/** 이 봇에 맡긴 만큼 → LEVELS 의 한 줄. drafts: 답장 초안을 쓰는 자동 실행이 있는지(표시가 없어도 초안까지 맡긴 것이에요) */
export function levelOf(id, scopes = [], { drafts = false, old = false } = {}) {
  const list = levelsOf(id, old);
  const saved = scopes.includes('send') || scopes.includes('write') ? 'write' : id === 'gmail' && (drafts || scopes.includes('draft')) ? 'draft' : 'read';
  return list.find((x) => x[0] === saved) || list[0];
}

/** 복사할 말 한 줄. 줄 어디를 눌러도 복사돼요 */
export function CopyLine({ text, value = text }) {
  const { t } = useT();
  const [state, copy] = useCopy(1800);
  return (
    <button type="button" className="svc-say" aria-label={`${t('bots.hk.copy')}: ${text}`} onClick={() => copy(value)}>
      <code>{text}</code><span className={state === 'fail' ? 'bad' : undefined} role="status">{copyLabel(state, t('bots.hk.copy'))}</span>
    </button>
  );
}

/** 이 봇을 부르는 말. 아직 알 수 없으면 '' */
export function callText(id, bot, src, t, connId = null) {
  const say = `${bot.handle} ${t('bots.svcWiz.say')}`;
  if (id === 'github') { const slug = src.gh?.data?.app?.slug; return slug ? `@${slug} ${say}` : ''; }
  if (id === 'slack') return `@${say}`;
  const jira = id === 'jira' ? connsOf('jira', src) : [];
  return `${(jira.find((c) => c.id === connId) || jira[0])?.prefix || '/ohabout'} ${say}`;
}

/** 서비스 자료를 다시 읽기(연결을 바꾼 뒤) */
const reload = (id, src) => Promise.all((id === 'github' ? [src.gh] : id === 'gitlab' ? [src.gl, src.glBot] : id === 'jira' ? [src.jr, src.jrBot] : id === 'slack' ? [src.sl, src.slBot] : [src.gg]).map((x) => x?.load?.()));
/** 연결 도중에 닫은 것을 남겨 두는 자리(목록의 [이어서 하기]) */
export const connKeep = (scope, botId, id) => `conn:${scope}:${botId}:${id}`;

/**
 * provider: 연결할 서비스
 * mode: 'connect' 처음부터 · 'again' 다시 연결·연장(① 만) · 'places' 볼 곳이나 맡긴 일 고치기(② 만) · 'hook' 웹훅 넣기 마저 하기
 *       'account' 설정 › 연결한 서비스에서 내 연결만(봇 없음, ① 만) · 'link' 내 계정 알려 주기(GitLab·Jira, 토큰은 확인만 하고 버려요)
 * bot: 봇(account·link 는 없음) · k: 이미 켠 봇 연결 · conn: 다시 연결할 내 연결(account·link)
 * src: { gh, gl, glBot, jr, jrBot, sl, slBot, gg }(각 서비스가 읽어 둔 자료) · server: 서버 공개 주소의 상태 · keep: 도중에 닫으면 남길 자리
 * uses: 청할 일을 정해 둠(하던 일 도중에 더 허락받기) · noApp: 로그인에 쓸 Google 앱이 없는 것을 알고 엶(부탁하기나 만들기부터)
 * drafts: 이 봇의 자동 실행 가운데 답장 초안을 쓰는 것(Gmail)
 * onDone(결과): 봇에서 켰거나 내 연결이 바뀜 · onOpen(id): 다 끝나 그 연결의 화면으로 · onAskAdmin(글, 받을 사람들의 번호) · onServer(): 관리자의 설정 › 서버
 */
export default function SvcConnect({ provider: id, mode = 'connect', bot = null, k = null, conn: given = null, preset = null, src, server = null, admin = false, email = '', keep = '', drafts = [], uses = null, noApp = false, onClose, onToast, onDone = null, onOpen = null, onAskAdmin = null, onServer = null }) {
  const { t } = useT();
  const name = serviceName(id);
  const google = isGoogle(id);
  const signName = google || id === 'google' ? 'Google' : name;
  const [moved, setMoved] = useState(false); // 다른 Google 계정으로 바꿔 이 봇의 연결도 끊겼음: 로그인만 하려던 창도 이 봇을 새 계정에 연결하는 걸음으로 이어 가요
  const only = !moved && (mode === 'again' || mode === 'account' || mode === 'link'); // 로그인 걸음만
  const lost = useRef(!!k?.gone); // 내 연결이 지워진 봇: 처음부터 이어 가되 고른 곳은 그대로 채워 둬요
  const [kept, setKept] = useKept(keep || 'conn:-', undefined);
  const saved = keep && mode === 'connect' ? kept : null;
  const [busy, run] = useBusy();
  const [error, setError] = useState('');
  const [went, setWent] = useState(false); // 바깥 화면을 열고 돌아오길 기다리는 중
  const [chosen, setChosen] = useState(saved?.chosen || preset || k?.scopes || []);
  const [connId, setConnId] = useState((k?.connection && k.connectionId) || given?.id || saved?.connId || null);
  const [level, setLevel] = useState(saved?.level || (k && google ? levelOf(id, k.scopes, { drafts: drafts.length > 0 })[0] : 'read'));
  const [items, setItems] = useState(null); // GitLab·Jira 는 서버에서 찾아요: { list, more }
  const [query, setQuery] = useState('');
  const listAgain = useReread();
  const [found, setFound] = useState('');
  const [manual, setManual] = useState(mode === 'hook' ? botDataOf(id, src)?.data?.manual || null : null);
  const [making, setMaking] = useState(false); // GitHub 앱을 만드는 창(관리자가 처음 연결할 때)
  const [app, setApp] = useState(false); // Google 앱을 만드는 창
  const [blocked, setBlocked] = useState(false); // 회사의 Google 이 이 앱을 막아 둠. Google 은 대개 자기 화면에만 알려서 사람이 [Google에서 막혔나요?]로 와요
  const [gone, setGone] = useState(noApp); // 로그인하려니 쓸 Google 앱이 없음(회사가 거둠)
  const [other, setOther] = useState(false); // ② 에서 [다른 계정으로]. GitHub 는 끊은 계정이 있을 때 [찾는 저장소가 없나요?]
  const passed = useRef(!!saved); // 이 창에서 ① 을 지났는지(지났으면 닫아도 이어서 할 수 있게 남겨요)
  const ended = useRef(false);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const conns = connsOf(id, src);
  const again = given || conns.find((c) => c.id === k?.connectionId) || null; // 다시 연결할 내 연결
  const can = id === 'slack' ? (c) => c.hasToken : usableConn;
  const conn = conns.find((c) => c.id === connId) || conns.find(can) || null;
  const gh = src.gh?.data || null;
  const slackApp = src.slBot?.data?.app || null;
  const g = src.gg?.st || null;
  const g0 = google || id === 'google';
  const all = useSvcRead('connect', () => window.room.api('GET', '/api/svc-connect'), { on: g0 });
  const co = all.data?.google || null; // 회사의 Google: { org, set, testing, clientHint, canSet }. 옛 서버에는 없어요
  const org = useSvcRead('org', () => window.room.api('GET', '/api/org'), { on: g0 && !co?.canSet && (blocked || !!co?.org) }); // 부탁할 회사 관리자
  const base = g0 ? { data: src.gg?.st, error: src.gg?.error } : id === 'github' ? src.gh : id === 'gitlab' ? src.gl : id === 'jira' ? src.jr : id === 'slack' ? src.sl : null;
  const last = again?.baseUrl || k?.lastUrl || ''; // 내 연결을 끊어 자료가 없어도 쓰던 주소는 채워 줘요
  const [f, setF] = useState(() => ({ own: !!last && last !== 'https://gitlab.com', url: last, site: again?.site || last, seen: again?.site || last, email: again?.email || email, token: '', dc: again?.flavor ? again.flavor === 'dc' : null }));
  const [left, setLeft] = useState({}); // 떠난 칸(적는 동안에는 틀렸다고 하지 않아요)
  const set = (x) => { setF((v) => ({ ...v, ...x })); setError(''); };
  const leave = (key) => () => setLeft((v) => ({ ...v, [key]: true }));
  const typed = f.token.trim().length > 0 || (!again && (f.url.trim().length > 0 || f.site.trim().length > 0));

  // 지금 걸음: 서버가 준 자료로 정해요. 바깥에서 허락하면 자료가 바뀌어 저절로 넘어가요
  const levels = google ? levelsOf(id, !!all.data && !co) : null;
  const picked = levels ? levels.find((x) => x[0] === level) || levels[0] : null;
  const want = uses || (google && bot && !only ? { [picked[2]]: true } : google ? { [id === 'gmail' ? 'mail' : 'calendar']: true } : {}); // Google 에는 고른 것만 청해요. 계정만 연결하면 메일·일정 읽기(service.mjs login)
  const allowed = g0 && !!g?.connected && !g.relogin && googleCan(g.scopes, want); // 이미 허락받은 일이면 Google 화면을 열지 않아요
  const ready = id === 'github' ? !!gh?.repos?.length : g0 ? google && !only : id === 'slack' ? conns.some((c) => c.hasToken) || !!slackApp : !!conn && usableConn(conn);
  const slackAgain = mode === 'again' && id === 'slack' && !!slackApp && !slackApp.installed && again?.hasToken !== false && again?.status !== 'relogin';
  const screen = manual ? 'hook' : (mode === 'places' && !other) || slackAgain ? 'place' : only || other || !ready ? 'sign' : 'place';
  useEffect(() => { setWent(false); setError(''); }, [screen, id === 'github' && !!gh?.app]); // 앱이 생기면 기다리던 표시를 거두고 저장소를 고르는 걸음으로

  const go = (key, fn) => () => run(key, async () => { setError(''); try { await fn(); } catch (e) { if (e?.code !== 'cancelled' && live.current) setError(e.message); } });

  // ---------- GitHub: 설치·허락은 GitHub 화면에서. 볼 수 있는 저장소가 바뀌면 끝난 것이에요
  const seen = id === 'github' ? JSON.stringify([(gh?.repos || []).map((r) => r.name), (gh?.installs || []).map((i) => [i.installationId, i.repos?.length]), gh?.pending || 0]) : '';
  const seenAt = useRef('');
  const install = go('open', async () => {
    const r = await window.room.api('POST', '/api/svc-connect/github/install', bot ? { botId: bot.id } : {});
    picking.current = null; seenAt.current = seen; passed.current = true; openUrl(r.url); setWent(true);
  });
  const settled = (now) => {
    if (!only) { setOther(false); setWent(false); return; }
    const miss = (k?.scopes || []).filter((x) => !(now?.repos || []).some((r) => r.name === x));
    if (!miss.length) { void onDone?.(); onClose(); return; }
    setWent(false); setError(t('bots.svcWiz.stillMissing', { list: miss.slice(0, 3).join(', ') }));
  };
  useEffect(() => {
    if (!went || id !== 'github' || seen === seenAt.current || gh?.pending) return;
    settled(gh);
  }, [seen]); // eslint-disable-line react-hooks/exhaustive-deps
  // 끊었지만 GitHub 에 아직 설치된 계정: 고르면 바로 연결돼요. 서버가 내 것인지 확인하지 못하면 GitHub 로그인을 열어요
  const lefts = useSvcRead('github:left', () => window.room.api('GET', '/api/svc-connect/github/left'), { on: id === 'github' && gh?.left > 0 });
  const picking = useRef(null); // GitHub 로그인으로 확인하는 중인 그 계정
  const rejoin = (a) => go(`left:${a.installationId}`, async () => {
    let r;
    try { r = await window.room.api('POST', `/api/svc-connect/github/installs/${a.installationId}/again`, {}); } catch (e) { void lefts.load(); throw e; }
    passed.current = true;
    if (r.url) { picking.current = a; seenAt.current = seen; openUrl(r.url); setWent(true); return; }
    const now = await src.gh.load();
    if (live.current) settled(now);
  });
  useEffect(() => (id === 'github' ? window.room.onEvent?.((msg) => { // 로그인했지만 그 계정이 내 것이 아니거나 그사이 내가 끊음(cut): 목록으로 돌아와요
    const a = picking.current;
    if (msg?.type !== 'svc.connections' || !a || msg.denied !== a.installationId) return;
    picking.current = null; setWent(false); setError(msg.cut ? '' : t('bots.svcWiz.denied', { name: a.account }));
  }) : undefined), [id, t]);

  // ---------- Google: 로그인은 이 Mac 의 브라우저에서. 기다리는 동안 다시 열거나 그만둘 수 있어요(MA6b-23)
  const gl = useGoogleLogin();
  const turn = useRef(0);
  const waiting = useRef(false);
  const login = async (uses) => {
    const n = ++turn.current;
    setError(''); setWent(true); waiting.current = true;
    try {
      const r = await gl.login(uses);
      if (n !== turn.current) return null;
      passed.current = true;
      await src.gg.load();
      return r || {};
    } catch (e) {
      if (n === turn.current && live.current && e?.code === 'company_blocked') { await src.gg.load(); setBlocked(true); }
      else if (n === turn.current && live.current && e?.code === 'no_client') setGone(true);
      else if (n === turn.current && live.current && e?.code !== 'cancelled') setError(e.message);
      return null;
    } finally { if (n === turn.current) { waiting.current = false; if (live.current) setWent(false); } }
  };
  const stopLogin = () => { turn.current += 1; waiting.current = false; setWent(false); gl.cancel(); };
  useEffect(() => () => { if (waiting.current) gl.cancel(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const signGoogle = async () => {
    const r = await login(want);
    if (!r) return;
    if (bot && r.switched) { lost.current = true; setMoved(true); return; }
    await onDone?.(r.switched ? { switched: true } : undefined); onClose();
  };
  const finish = () => { ended.current = true; setKept(undefined); onClose(); onOpen?.(id); };
  /** 고른 만큼 허락받고(필요할 때만) 봇에서 켜요 */
  const turnOnGoogle = async (r0 = null) => {
    const at = { connectionId: r0?.connId ?? src.gg.here?.id ?? g.connId };
    const path = `/api/svc-bots/${bot.id}/connectors/${id}`;
    const r = await window.room.api('PUT', path, { ...at, scopes: picked[3] });
    // 보기만으로 줄이면 답장 초안을 쓰던 자동 실행도 초안을 그만 써요(맡기지 않은 일을 하지 않게)
    if (level === 'read') for (const x of drafts) await window.room.svcBotSaveTrigger(bot.id, x.id, { replySource: false, ...(x.configVersion ? { configVersion: x.configVersion } : {}) }, null);
    await onDone?.(r);
    if (live.current) { if (mode === 'places') onClose(); else finish(); }
  };
  const googleOn = go('on', () => turnOnGoogle());
  const googleSignOn = async () => {
    const r = await login(want);
    if (r && live.current) await go('on', () => turnOnGoogle(r))();
  };

  // ---------- GitLab·Jira·Slack: 토큰을 한 번 붙여 넣어 확인해요
  const site = siteUrl(f.site);
  const dc = id === 'jira' && (f.dc ?? (!!f.seen.trim() && !isAtlassian(siteUrl(f.seen)))); // 칸을 떠난 뒤에 정해요(적는 동안 바뀌지 않게)
  const glBase = again ? again.baseUrl : f.own ? siteUrl(f.url) : 'https://gitlab.com';
  const saveToken = go('token', async () => {
    const token = f.token.trim();
    if (mode === 'link') {
      await window.room.api('POST', `/api/svc-connect/${id}/link`, id === 'gitlab' ? { baseUrl: glBase, token } : { site, flavor: dc ? 'dc' : 'cloud', email: dc ? '' : f.email.trim(), token });
      if (!live.current) return;
      await onDone?.(); onClose();
      return;
    }
    const had = new Set(conns.map((c) => c.id));
    const body = id === 'gitlab' ? { baseUrl: glBase, token } : id === 'jira' ? { site, flavor: dc ? 'dc' : 'cloud', email: dc ? '' : f.email.trim(), token, prefix: again?.prefix || '/ohabout' } : { token };
    // 다시 연결: 확인만 먼저 하고 저장은 그 뒤에 해요. 확인하는 동안 닫으면 쓰던 토큰이 그대로예요. Slack 은 확인하는 순간 토큰이 새것으로 바뀌어 나눌 수 없어요
    const renew = again && id !== 'slack';
    const post = (x) => window.room.api('POST', `/api/svc-connect/${id}`, x);
    let r = await post(renew ? { ...body, id: again.id, check: true } : body);
    if (r.checked) { if (!live.current) return; r = await post({ ...body, id: again.id }); } // 옛 서버는 check 를 몰라 바로 저장한 답을 줘요
    if (!live.current) {
      // 확인하는 동안 창을 닫았으면 방금 새로 생긴 연결은 되돌려요. 있던 연결은 그대로 둬요(MA6b-16)
      if (!had.has(r.connection.id)) await window.room.api('DELETE', `/api/svc-connect/connections/${r.connection.id}`).catch(() => {});
      return;
    }
    passed.current = true;
    setConnId(r.connection.id); setFound(r.connection.user?.name || r.connection.account || r.connection.teamName || ''); set({ token: '' }); setLeft({});
    await reload(id, src);
    if (only) { await onDone?.(); onClose(); return; }
    if (lost.current && r.resumed?.includes(bot.name)) { await onDone?.(); onClose(); return; } // 같은 곳에 다시 연결해 이어졌어요
    if (r.connection.id !== conn?.id) { setChosen(preset || (lost.current ? k?.scopes || [] : [])); setItems(null); }
    setOther(false);
  });

  // ---------- 봇에서 켜기
  useEffect(() => {
    if (screen !== 'place' || !['gitlab', 'jira'].includes(id) || !conn) return undefined;
    let on = true;
    const tm = setTimeout(() => {
      window.room.api('GET', `/api/svc-connect/${id}/${conn.id}/projects${query ? `?q=${encodeURIComponent(query)}` : ''}`)
        .then((r) => { if (on) { setItems({ list: (r.projects || []).map((p) => (id === 'jira' ? { id: p.key, name: p.name, key: p.key } : { id: p.path, open: p.visibility === 'public' })), more: !!r.more || (id === 'gitlab' && (r.projects || []).length >= 50) }); setError(''); } }, (e) => { if (on) setError(e.message); }).finally(() => { if (on) listAgain.done(); });
    }, items ? 250 : 0);
    return () => { on = false; clearTimeout(tm); };
  }, [screen, id, conn?.id, query, listAgain.tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const connect = go('on', async () => {
    const body = { connectionId: id === 'github' ? gh.app.id : conn.id, scopes: chosen };
    const r = await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/${id}`, body);
    await reload(id, src);
    await onDone?.(r);
    if (!live.current) return;
    if (r.setup?.manual) { dropKept(hookPut(id, body.connectionId)); setManual(r.setup.manual); return; }
    if (mode === 'places') onClose(); else finish();
  });
  const slackInstall = go('open', async () => {
    let url = '';
    if (!slackApp) {
      const r = await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/slack`, { connectionId: conn?.id });
      await Promise.all([src.slBot.load(), onDone?.(r)]);
      if (r.setup?.error) throw new Error(r.setup.error);
      url = r.setup?.installUrl || '';
    }
    if (!url) url = (await window.room.api('POST', `/api/svc-bots/${bot.id}/slack/install`, {})).url;
    openUrl(url); setWent(true);
  });
  useEffect(() => {
    if (id !== 'slack' || !slackApp?.installed || ended.current || !bot) return;
    if (mode === 'connect') { void onDone?.(); finish(); } else if (slackAgain || went) { void onDone?.(); onClose(); }
  }, [slackApp?.installed]); // eslint-disable-line react-hooks/exhaustive-deps

  // 도중에 닫아도 이어서 할 수 있게: ① 을 지났거나 고른 것이 있을 때만 남겨요
  useEffect(() => {
    if (!keep || mode !== 'connect' || ended.current) return;
    if (manual) setKept(undefined);
    else if (passed.current || (chosen.length && !preset)) setKept({ connId: conn?.id || null, chosen, level });
  }, [screen, chosen, conn?.id, level, went, !!manual]); // eslint-disable-line react-hooks/exhaustive-deps

  const head = mode === 'link' ? t('bots.svcWiz.titleLink', { name }) : mode === 'again' || given || lost.current ? t('bots.svcWiz.titleAgain', { name: mode === 'account' ? signName : name }) : mode === 'places' && google ? name : mode === 'places' ? t(`bots.svcList.see.${unitOf(id)}`) : t('bots.svcWiz.title', { name });
  const common = { id, head, onClose, busy: !!busy, dirty: screen === 'sign' ? typed : mode === 'places' && !google ? !manual && JSON.stringify(chosen) !== JSON.stringify(k?.scopes || []) : false };
  const fail = error ? <ErrorLine text={error} /> : null;
  // 걸음마다 새 단추로: 앞 걸음의 처리 중 표시가 다음 걸음의 단추에 잠깐 남지 않게
  const next = (label, onClick, { key = '', disabled = false, why = '', busyText = '' } = {}) => <BusyButton key={`${screen}:${key}`} className="btn primary" busy={!!key && busy === key} busyText={busyText} disabled={disabled || (!!busy && busy !== key)} why={busy ? '' : why} onClick={onClick}>{label}</BusyButton>;
  const text = (label, onClick) => <button type="button" className="btn text" disabled={!!busy} onClick={onClick}>{label}</button>;
  const closeBtn = <button type="button" className="btn primary" onClick={onClose}>{t('common.close')}</button>;

  // 이 봇이 일하는 Mac 이 여기가 아니면 Google 은 그 Mac 에서 연결해요(로그인이 그 Mac 에만 남아요, MA6b-26)
  if (google && bot && (bot.thisMac === false || (g && bot.hostDevice && bot.hostDevice !== g.device))) return <Wiz {...common} dirty={false} title={t('bots.svcWiz.farTitle', { mac: bot.hostName || '' })} desc={t('bots.svcWiz.farDesc')} next={closeBtn} />;

  // 자료를 아직 못 읽음: 없다고 하지 않아요
  const late = !base?.data ? base : g0 && !all.data ? all : null;
  if (late) return <Wiz {...common} dirty={false} title={t('bots.svcWiz.reading')}>{late?.error ? <LoadFail text={late.error} onRetry={() => (late === all ? all.load() : reload(id, src))} /> : <p className="svc-wiz-kind" role="status"><LoadingText text={t('common.loading')} /></p>}</Wiz>;

  // ① 서버에서 먼저 켜야 하는데 아직이면: 관리자는 여기서 바로 가고, 직원은 관리자에게 보낼 글이 채워진 메시지로(MA6b-11·35)
  const noUrl = !g0 && ['connect', 'account'].includes(mode) && server?.usable === false;
  if (screen === 'sign' && (noUrl || (id === 'github' && !gh?.app))) {
    const key = noUrl ? 'url' : 'app';
    if (making) return <GithubAppSetup publicUrl={server?.publicUrl || ''} onClose={() => setMaking(false)} onToast={onToast} onOpened={() => { setMaking(false); setWent(true); }} onSaved={() => src.gh.load()} />;
    if (admin && !noUrl) return <Wiz {...common} dirty={false} title={t('bots.svcWiz.adminTitle', { name })} desc={went ? '' : t('bots.svcWiz.adminDesc')} next={went ? null : next(t('bots.svcWiz.adminGo'), () => setMaking(true))}>{went ? <Waiting text={t('bots.svcGh.createAppToast')} onAgain={() => setMaking(true)} /> : null}</Wiz>;
    return admin
      ? <Wiz {...common} dirty={false} title={t('bots.svcWiz.urlTitle', { name })} desc={t('bots.svcWiz.urlDesc', { name })} next={onServer ? next(t('bots.svcWiz.urlGo'), () => { onClose(); onServer(); }) : closeBtn} />
      : <Wiz {...common} dirty={false} title={t(noUrl ? 'bots.svcWiz.staffUrlTitle' : 'bots.svcWiz.staffTitle', { name })} next={onAskAdmin ? next(t('bots.svcWiz.staffGo'), () => { onClose(); onAskAdmin(t(`bots.svcWiz.askText.${key}`, { name })); }) : closeBtn} />;
  }

  if (screen === 'sign' && id === 'github') {
    if (gh.left > 0 && !lefts.data && !lefts.error) return <Wiz {...common} title={t('bots.svcWiz.reading')}><p className="svc-wiz-kind" role="status"><LoadingText text={t('common.loading')} /></p></Wiz>;
    const org = gh.pending > 0;
    const list = went ? [] : lefts.data?.left || [];
    const plain = !org && list.length > 0; // 고를 계정이 있으면 새로 설치하는 설명은 보이지 않아요
    return (
      <Wiz {...common} title={plain ? '' : t(org ? 'bots.svcWiz.orgTitle' : 'bots.svcWiz.ghTitle')} desc={plain ? '' : t(org ? 'bots.svcWiz.orgDesc' : 'bots.svcWiz.ghDesc')}
        back={org ? text(t('bots.svcWiz.askAgain'), install) : other && !went ? text(t('bots.svcWiz.back'), () => { setOther(false); setError(''); }) : null}
        next={org ? closeBtn : went ? null : next(t(plain ? 'bots.svcAcc.more' : 'bots.svcWiz.open', { name }), install, { key: 'open' })}>
        {list.length ? (
          <ul className="svc-conns-list">
            {list.map((a) => (
              <li key={a.installationId} className="svc-crow">
                <span className="svc-crow-main"><ServiceLogo id="github" /><span><b>{a.account}</b></span></span>
                <BusyButton className="btn sm" busy={busy === `left:${a.installationId}`} busyText={t('bots.svcWiz.connecting')} disabled={!!busy} aria-label={`${a.account} ${t('bots.svcWiz.connect')}`} onClick={rejoin(a)}>{t('bots.svcWiz.connect')}</BusyButton>
              </li>
            ))}
          </ul>
        ) : null}
        {went && !org ? <Waiting text={t('bots.svcWiz.waitAllow', { name })} onAgain={picking.current ? rejoin(picking.current) : install} /> : null}{fail}
      </Wiz>
    );
  }

  // 회사 관리자에게 부탁하기: 글이 채워진 메시지를 열어요(보내는 것은 사람이). 앱에 회사 관리자가 없거나 찾지 못하면 글을 복사해 다른 곳으로 보내요
  const askCompany = (title, note, back) => {
    const to = (org.data?.admins || []).map((a) => a.id);
    const finding = !co?.canSet && !org.data && !org.error;
    const byDm = to.length > 0 && !!onAskAdmin;
    return (
      <Wiz {...common} title={title} back={back} next={finding ? next(t('bots.svcWiz.staffGo'), null, { disabled: true }) : byDm ? next(t('bots.svcWiz.staffGo'), () => { onClose(); onAskAdmin(note, to); }) : <CopyButton text={note} />}>
        {finding || byDm ? null : <CopyNote text={note} button={false} />}
      </Wiz>
    );
  };
  if (blocked) return askCompany(t('bots.svcWiz.blockedTitle'), [t('bots.svcWiz.askText.blocked'), g.clientId ? `Client ID: ${g.clientId}` : ''].filter(Boolean).join('\n'), text(t('bots.svcWiz.back'), () => setBlocked(false)));

  // Google: 로그인에 쓸 Google 앱이 없으면 회사 관리자는 한 번 만들고, 직원은 관리자에게 부탁하거나 직접 만들어요. 회사가 없으면 바로 만들어요
  if (g0) {
    const own = !co?.org; // 개인 메일이거나 옛 서버
    const has = !gone && (g.hasClient || (co ? co.set : g.company) || (g.connected && !g.relogin));
    if (!g.keychain) return <Wiz {...common} title={t('bots.svcWiz.keyTitle')} desc={t('bots.svcGg.noKeychain')} next={closeBtn} />;
    if (app || (!has && own)) {
      const company = !own && co.canSet;
      return <GoogleSetup g={src.gg} company={company ? co : null} onClose={own ? onClose : () => setApp(false)} onDone={async () => { await Promise.all([all.load(), src.gg.load()]); if (live.current) { setApp(false); setGone(false); } }} />;
    }
    if (!has) {
      return co.canSet
        ? <Wiz {...common} title={t('bots.svcWiz.adminTitle', { name: 'Google' })} desc={t('bots.svcWiz.adminDesc')} next={next(t('bots.svcWiz.adminGo'), () => setApp(true))} />
        : askCompany(t('bots.svcWiz.staffTitle', { name: 'Google' }), t('bots.svcWiz.askText.google'), text(t('bots.svcWiz.selfMake'), () => setApp(true)));
    }
  }

  const blockedLink = went && !gl.box && co?.org ? <p className="svc-wiz-kind"><button type="button" className="link-btn" onClick={() => setBlocked(true)}>{t('bots.svcWiz.blockedAsk')}</button></p> : null; // Google 은 막힌 것을 앱에 알려 주지 않아요
  if (screen === 'sign' && g0) {
    return (
      <Wiz {...common} desc={SERVICE_DOES[id] || t('bots.svcAcc.google')}
        next={went ? null : <GoogleButton disabled={!!busy} onClick={signGoogle} />}>
        {went ? gl.box || <Waiting text={t('bots.svcWiz.waitLogin')} onAgain={signGoogle} onStop={stopLogin} /> : null}
        {blockedLink}
        {fail}
        {googleCan(g.scopes, { draft: true }) ? <p className="svc-wiz-kind">{t('bots.svcWiz.ggWhy')}</p> : null}
      </Wiz>
    );
  }

  if (screen === 'sign') {
    const gl = id === 'gitlab';
    const sl = id === 'slack';
    const key = gl ? 'gl' : sl ? 'sl' : 'jr';
    const where = gl ? `${glBase}/-/user_settings/personal_access_tokens?name=Oh+About&scopes=${mode === 'link' ? 'read_user' : 'api'}`
      : sl ? src.sl?.data?.appsUrl || 'https://api.slack.com/apps' : dc ? `${site}/secure/ViewProfile.jspa?selectedTab=com.atlassian.pats.pats-plugin:jira-user-personal-access-tokens` : 'https://id.atlassian.com/manage-profile/security/api-tokens';
    const okBase = gl ? isUrl(glBase) : sl || isUrl(site);
    const token = f.token.trim();
    const okMail = id !== 'jira' || dc || MAIL.test(f.email.trim());
    const badSlack = sl && !!token && !SLACK_TOKEN.test(token);
    const short = !sl && !!token && token.length < TOKEN_MIN;
    const tokenBad = badSlack ? t('bots.svcSl.badToken') : short && left.token ? t('bots.svcWiz.short') : '';
    const label = id === 'jira' ? (dc ? 'bots.svcWiz.accessToken' : 'bots.svcWiz.apiToken') : sl ? 'bots.svcWiz.slToken' : 'bots.svcWiz.accessToken';
    return (
      <Wiz {...common} title={t(mode === 'link' ? 'bots.svcWiz.linkTitle' : gl && !again ? 'bots.svcWiz.glTitle' : again ? 'bots.svcWiz.tokenTitle' : `bots.svcWiz.${key}Title`, { name })} desc={mode === 'link' ? t('bots.svcWiz.linkDesc', { name }) : ''}
        back={other ? text(t('bots.svcWiz.back'), () => { setOther(false); set({ token: '' }); }) : null}
        next={next(t(only ? (mode === 'link' ? 'bots.svcWiz.confirm' : again ? 'bots.svcList.again' : 'bots.svcWiz.connect') : 'bots.svcWiz.next'), saveToken, { key: 'token', busyText: t('bots.svcWiz.checking'), disabled: !okBase || !okMail || !token || badSlack || short, why: tokenBad || (short ? t('bots.svcWiz.short') : t('common.need.fill')) })}>
        {again && !sl ? <p className="svc-wiz-who">{again.host || again.baseUrl?.replace(/^https?:\/\//, '')}</p> : null}
        {gl && !again ? <Seg value={f.own ? 'own' : 'com'} onChange={(v) => set({ own: v === 'own' })} options={[{ value: 'com', label: 'gitlab.com' }, { value: 'own', label: t('bots.svcWiz.glOwn') }]} aria-label={t('bots.svcWiz.glAddr')} /> : null}
        {gl && !again && f.own ? <label className="svc-wiz-f"><span>{t('bots.svcWiz.glAddr')}</span><input className="input" autoFocus value={f.url} placeholder="https://gitlab.example.com" onChange={(e) => set({ url: e.target.value })} /></label> : null}
        {id === 'jira' ? (
          <>
            {!again ? <label className="svc-wiz-f"><span>{t('bots.svcWiz.jrAddr')}</span><input className="input" autoFocus value={f.site} placeholder="https://acme.atlassian.net" onChange={(e) => set({ site: e.target.value, dc: null })} onBlur={() => setF((v) => ({ ...v, seen: v.site }))} /></label> : null}
            {!again && f.seen.trim() && (dc || f.dc === false) ? <p className="svc-wiz-kind">{t(dc ? 'bots.svcWiz.jrDc' : 'bots.svcWiz.jrCloud')} <button type="button" className="link-btn" onClick={() => set({ dc: !dc })}>{t('bots.svcWiz.jrChange')}</button></p> : null}
            {!dc ? <label className="svc-wiz-f"><span>{t('bots.svcWiz.jrMail')}</span><input className={`input${left.mail && !okMail ? ' bad' : ''}`} type="email" value={f.email} placeholder="kim@example.com" onChange={(e) => set({ email: e.target.value })} onBlur={leave('mail')} aria-invalid={(left.mail && !okMail) || undefined} /></label> : null}
            {left.mail && !okMail ? <ErrorLine text={t('bots.svcWiz.badMail')} /> : null}
          </>
        ) : null}
        <div className="svc-wiz-make">
          <How items={[t(`bots.svcWiz.${dc ? 'jrDc' : key}How1`), t(`bots.svcWiz.${key}How2`)]} />
          <button type="button" className="btn" disabled={!okBase} onClick={() => openUrl(where)}>{t('bots.svcWiz.open', { name: id === 'jira' && !dc ? 'Atlassian' : name })}</button>
        </div>
        <label className="svc-wiz-f"><span>{t(label)}</span>
          <input className={`input mono${tokenBad ? ' bad' : ''}`} type="password" value={f.token} placeholder={t('bots.svcWiz.paste')} autoComplete="off" aria-invalid={!!tokenBad || undefined} onChange={(e) => set({ token: e.target.value })} onBlur={leave('token')} /></label>
        {tokenBad ? <ErrorLine text={tokenBad} /> : fail}
      </Wiz>
    );
  }

  // ② 연결이 둘 이상이면 어느 것을 쓸지 여기서 골라요. 바꾸면 고른 곳은 비워요(다른 연결의 저장소가 남지 않게, MA6b-09)
  const usable = conns.filter((c) => can(c) || c.id === conn?.id);
  const who = !google && id !== 'github' && conn && mode !== 'places' && !slackApp ? (
    <div className="svc-wiz-who">
      {found ? <span className="svc-wiz-ok"><Icon.Check size={13} />{t(id === 'slack' ? 'bots.svcWiz.foundTeam' : 'bots.svcWiz.found', { name: found })}</span>
        : usable.length > 1 ? <Select size="sm" value={String(conn.id)} aria-label={t('bots.svcWiz.which', { name })} onChange={(v) => { setConnId(Number(v)); setChosen([]); setItems(null); setQuery(''); }} options={usable.map((c) => ({ value: String(c.id), label: connName(c) }))} /> : <span>{connName(conn)}</span>}
      <button type="button" className="link-btn" onClick={() => setOther(true)}>{t('bots.svcWiz.otherAcct')}</button>
    </div>
  ) : null;

  if (screen === 'place' && id === 'slack') {
    const wait = !!slackApp?.pendingAdmin;
    const note = wait ? t('bots.svcSl.adminText', { name: bot.name, handle: slackApp.handle || bot.handle, url: slackApp.appUrl || '' }) : '';
    const setWait = (pending) => go('admin', async () => { await window.room.api('POST', `/api/svc-bots/${bot.id}/slack/admin`, { pending }); await src.slBot.load(); })();
    return (
      <Wiz {...common} title={t(wait ? 'bots.svcWiz.slOrgTitle' : slackApp?.revoked ? 'bots.svcWiz.slBackTitle' : 'bots.svcWiz.slPutTitle')} desc={t(wait ? 'bots.svcWiz.slOrgDesc' : 'bots.svcWiz.slPutDesc')}
        back={wait ? text(t('bots.svcWiz.back'), () => setWait(false)) : slackApp ? text(t('bots.svcWiz.slNeedAdmin'), () => setWait(true)) : null}
        next={wait ? <CopyButton text={note} /> : went ? null : next(t('bots.svcWiz.slPut'), slackInstall, { key: 'open' })}>
        {who}
        {wait ? <CopyNote text={note} button={false} /> : null}
        {went && !wait ? <Waiting text={t('bots.svcWiz.waitAllow', { name })} onAgain={slackInstall} /> : null}{fail}
      </Wiz>
    );
  }

  if (screen === 'place' && google) {
    const stops = level === 'read' ? drafts.length : 0;
    return (
      <Wiz {...common} title={t('bots.svcWiz.levelTitle')} back={mode === 'places' && !went ? text(t('common.cancel'), onClose) : null}
        next={went ? null : allowed ? next(t(mode === 'places' ? 'common.save' : 'bots.svcWiz.connect'), googleOn, { key: 'on', busyText: t(mode === 'places' ? 'bots.mem.saving' : 'bots.svcWiz.connecting') }) : <GoogleButton disabled={!!busy} onClick={googleSignOn} />}>
        <div className="svc-wiz-opts" role="radiogroup" aria-label={t('bots.svcWiz.levelTitle')}>
          {levels.map(([v, key]) => (
            <label key={v} className={`svc-wiz-opt${picked[0] === v ? ' on' : ''}`}><input type="radio" name="svc-level" checked={picked[0] === v} disabled={!!busy || went} onChange={() => setLevel(v)} /><span><b>{t(`bots.svcWiz.${key}`)}</b><small>{t(`bots.svcWiz.${key}Sub`)}</small></span></label>
          ))}
        </div>
        {stops ? <p className="svc-wiz-kind">{t('bots.svcWiz.draftsStop', { n: stops })}</p> : null}
        {went ? gl.box || <Waiting text={t('bots.svcWiz.waitLogin')} onAgain={googleSignOn} onStop={stopLogin} /> : null}
        {blockedLink}{fail}
      </Wiz>
    );
  }

  if (screen === 'place') {
    const unit = unitOf(id);
    const list = id === 'github' ? (gh.repos || []).map((r) => ({ id: r.name, open: !r.private })) : items?.list || null;
    const more = id === 'github' ? <button type="button" className="link-btn" onClick={gh.left > 0 ? () => setOther(true) : install}>{t('bots.svcWiz.ghMore')}</button> : null;
    return (
      <Wiz {...common} title={t(mode === 'places' ? `bots.svcWiz.pickAgain.${unit}` : `bots.svcWiz.pick.${unit}`)} note={chosen.length ? t('bots.svcWiz.picked', { n: chosen.length }) : ''}
        back={mode === 'places' ? text(t('common.cancel'), onClose) : null}
        next={next(t(mode === 'places' ? 'common.save' : 'bots.svcWiz.connect'), connect, { key: 'on', busyText: t(mode === 'places' ? 'bots.mem.saving' : 'bots.svcWiz.connecting'), disabled: !chosen.length, why: t('common.need.pick') })}>
        {who}
        <SvcPicker key={conn?.id || id} items={list} chosen={chosen} onChange={(v) => { setChosen(v); if (list) setError(''); }} unit={unit} error={!list ? error : ''} onRetry={listAgain.reread} onQuery={id === 'github' ? null : setQuery} more={!!items?.more} empty={more} />
        {list && error ? fail : null}
        {list?.length && more ? <p className="svc-wiz-kind">{more}</p> : null}
      </Wiz>
    );
  }

  if (screen === 'hook') {
    const over = () => { keepValue(hookPut(id, conn?.id || k?.connectionId), true); if (mode === 'connect') finish(); else onClose(); };
    return (
      <Wiz {...common} title={t('bots.svcWiz.hookTitle', { name })} next={next(t('bots.svcWiz.hookDone'), over)}>
        <ManualHook provider={id} manual={manual} onToast={onToast} />
      </Wiz>
    );
  }

  return null;
}

/** Google 이 정한 모양의 로그인 단추(흰 바탕에 G) */
function GoogleButton({ disabled, onClick }) {
  const { t } = useT();
  return <button type="button" className="svc-google" disabled={disabled} onClick={onClick}><ServiceLogo id="google" size={18} />{t('bots.svcWiz.ggGo')}</button>;
}

/** 보낼 글을 복사하는 단추 */
function CopyButton({ text, main = true }) {
  const { t } = useT();
  const [state, copy] = useCopy(1800);
  return <button type="button" className={`btn${main ? ' primary' : state === 'fail' ? ' danger-text' : ''}`} onClick={() => copy(text)}>{copyLabel(state, t('bots.svcWiz.copyNote'))}</button>;
}

/** 다른 사람에게 보낼 글: 글을 그대로 보여 주고 복사해요 */
export function CopyNote({ text, button = true }) {
  return (
    <div className="svc-wiz-letter">
      <p className="selectable">{text}</p>
      {button ? <CopyButton text={text} main={false} /> : null}
    </div>
  );
}
