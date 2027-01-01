import { BRAND_NAME } from '../../core/brand.mjs';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';
import { tSlots } from '../lib/tSlots.jsx';
import AgentIcon from './AgentIcon.jsx';
import { WorkspaceConsentButton } from './BotConsentSettings.jsx';
import { Mark } from './authParts.jsx';
import { Avatar, BusyButton, Menu, MenuItem, RefreshButton, RetryButton, Select, SlideGroup, Toggle, useCountsAsDialog, useEscape } from '../ui.jsx';
import PhotoCrop from '../dialogs/PhotoCrop.jsx';
import { cropPhoto, loadPhoto, usePhoto } from '../lib/profiles.js';
import { cardName, ownName, ownTitle, profileBody, profileChanges, profileFields, useFollowProfile, useProfilePrivacy } from '../lib/profileEdit.js';
import { chatAgents, localAgentOf, terminalAgents } from '../lib/agentCatalog.js';
import { ACCENT_PRESETS } from '../../core/accent.mjs';
import { AccentPicker } from './ThemePicker.jsx';
import { MAC_FLOWS } from '../../core/onboarding.mjs';
import { seenName } from '../../core/nameRule.mjs';
import { botPlatformOk } from '../../core/settings.mjs';
import { BOT_ALIAS_MAX, cleanAlias, aliasProblem } from '../../core/botName.mjs';
import { NOTIFY_HOURS_DEFAULT } from '../../electron/notifyRules.mjs';
import { timeOptions } from '../lib/timeOptions.js';
import '../onboarding.css';
import { num } from '../lib/format.js';

// 처음 설정(Mac): 환영 → 프로필 → 화면 → 에이전트 → 내 봇 → 알림 → 준비 끝. 새 Mac 에서는 에이전트·알림·준비 끝만(flow 'device').
// 왼쪽은 고르는 곳, 오른쪽은 고른 것이 바로 보이는 미리보기예요. 고른 것은 그 자리에서 저장하고(화면·에이전트·봇·알림), 이름·직함·사진은 [계속]을 누를 때 저장해요.
// 판단은 core/onboarding.mjs, 진행 기록은 App.jsx 가 서버 설정(onboarding)과 이 Mac 기록(setup:write)에 적어요. 이 파일의 상태는 모두 st 하나에 둡니다.
// 단계 글: 키는 onboarding.steps.<단계>.title|sub|label. 제목만으로 알 수 있는 단계(프로필·준비 끝)에는 설명(sub)이 없어요.
const WITH_SUB = ['welcome', 'look', 'agents', 'bot', 'notify'];
const stepOf = (t, k) => ({ t: t(`onboarding.steps.${k}.title`), s: WITH_SUB.includes(k) ? t(`onboarding.steps.${k}.sub`) : '', label: t(`onboarding.steps.${k}.label`) });
const MODES = ['system', 'light', 'dark']; // 이름표: onboarding.look.mode.<값>
const HOURS = ['off', 'weekdays', 'daily']; // 이름표: onboarding.notify.hours.<값>, 요약: onboarding.notify.hoursText.<값>
const accName = (t, v) => (v === 'custom' ? t('onboarding.look.customColor') : t(`settings.accent.${ACCENT_PRESETS.some((a) => a.value === v) ? v : 'blue'}`));
// 에이전트 줄 설명: onboarding.agents.desc.<상태>
const LINK_WAIT_MS = 2_000; // 연결한 에이전트를 읽는 데 이보다 오래 걸리면 못 읽은 것과 같게 보여요(늦게 와도 받아요)
const LOOK_GAP_MS = 5_000; // 창으로 돌아올 때 찾지 못한 에이전트를 다시 살피는 가장 짧은 사이
const TONE_AUTO = (id) => ((Number(id) || 0) % 6);

/** 처음 설정이 열릴 때의 상태. user: 내 계정, prefs: 이 Mac 설정, replay: 다시 보기(지금 쓰는 값에서 시작) */
export function initialState({ flow = 'full', step = '', user, prefs, resumed = false, replay = false }) {
  const list = MAC_FLOWS[flow] || MAC_FLOWS.full;
  const theme = prefs?.theme || {};
  const hours = prefs?.notifyHours || NOTIFY_HOURS_DEFAULT;
  return {
    flow, i: Math.max(0, list.indexOf(step)), dir: 'next', resumed,
    name: ownName(user), title: ownTitle(user), tone: Number.isInteger(user?.tone) ? user.tone : null, hasPhoto: (user?.photoV || 0) > 0, photo: undefined, err: '', saving: {},
    mode: theme.mode || 'system', accent: theme.accent || 'blue', custom: theme.custom || '', dense: prefs?.compactChat === true,
    scan: 'idle', scanN: 0, found: 0, check: null, scanFail: false, q: '', open: {}, busy: {}, ready: {}, note: {}, away: {},
    alias: '', aliasSaved: null, aliasSeen: false, aliasFail: false, plat: null, linked: null, linkFail: false, // aliasSaved·linked: 저장된 별칭·연결한 에이전트(null 이면 아직 모름). aliasSeen: 저장된 별칭을 칸에 보였는지
    notify: replay && prefs?.notifications !== false, perm: '', banner: 0, hours: hours.mode || 'off', start: hours.start || '09:00', end: hours.end || '18:00', dock: prefs?.dockBadge !== false,
    how: null, platMenu: null,
  };
}

export default function Onboarding({ flow, step, user, prefs, resumed, replay, onPrefs, onUser, onProgress, onFinish, onQuit, onToast }) {
  const { t } = useT();
  useCountsAsDialog();
  const [st, setSt] = useState(() => initialState({ flow, step, user, prefs, resumed, replay }));
  const now = useRef(st); // 지금 값: 저장을 기다리는 사이 이어 쓴 글도 볼 수 있게(st 는 누른 순간의 값)
  const patch = useCallback((p) => { now.current = { ...now.current, ...(typeof p === 'function' ? p(now.current) : p) }; setSt(now.current); }, []);
  // 열어 둔 사이 폰에서 이름·직무·색을 바꾸면 손대지 않은 칸은 새 값으로(그대로 두면 [계속]이 옛 값으로 되돌려요)
  const setField = (k) => (f) => patch((c) => ({ [k]: f(c[k]) }));
  const followProfile = useFollowProfile(user, { name: setField('name'), title: setField('title'), tone: setField('tone') });
  const typedProfile = profileChanges({ name: seenName(st.name) || ownName(user), title: st.title, tone: st.tone }, user);
  const privacy = useProfilePrivacy(user, { patch: (body) => { patch({ err: '' }); return window.room.api('PATCH', '/api/me', body); }, onUser: (u) => onUser?.(u), onError: (e) => patch({ err: e.message || t('onboarding.err.profile') }), edit: { changes: typedProfile, take: followProfile } });
  useLayoutEffect(() => { patch((c) => (c.photo === undefined ? { hasPhoto: (user?.photoV || 0) > 0 } : {})); }, [user?.photoV, patch]);
  const [cropping, setCropping] = useState(null);
  const [tick, setTick] = useState(0); // 미리보기 말풍선을 처음부터 다시 흘리는 신호
  const sheet = useRef(null);
  const scanRun = useRef(0);
  const F = MAC_FLOWS[st.flow] || MAC_FLOWS.full;
  const key = F[st.i] || F[0];
  const pills = F.filter((x) => x !== 'welcome' && x !== 'done');
  const pi = pills.indexOf(key);
  // 프로필 단계 밖(미리 보기·봇 이름·완료 요약)에서는 저장된 값으로: 이름을 비우거나 고치다 [나중에]로 넘어온 글은 저장되지 않았어요
  // 비공개면 어디서나 임시 이름이고 직함과 사진은 비어요
  const hidden = privacy?.on === true;
  const typed = key === 'profile' ? st : { ...st, ...profileFields(user), photo: undefined, hasPhoto: (user?.photoV || 0) > 0 };
  const seen = hidden ? { ...typed, name: cardName(user), title: '', photo: undefined, hasPhoto: false, hidden } : typed;
  const name = seenName(seen.name) || cardName(user) || t('onboarding.me');
  // 별칭을 읽기 전에는 기본 이름을 보이지 않아요(잠깐 보였다 바뀌지 않게 자리만 둬요). 못 읽었으면 "내 봇"으로 불러요.
  const unread = st.aliasSaved === null;
  const alias = key === 'bot' ? cleanAlias(st.alias) || (st.aliasSeen ? '' : st.aliasSaved) : st.aliasSaved;
  const botName = alias || (st.aliasFail && unread ? stepOf(t, 'bot').label : t('onboarding.botName', { name }));
  const waitBot = !alias && unread && !st.aliasFail;
  // 저장된 별칭과 연결한 에이전트는 열자마자 읽고, 못 읽었으면 단계를 넘길 때 다시 읽어요.
  const reading = useRef(new Set());
  useEffect(() => {
    const read = async (what, get, done, failed) => {
      if (now.current[what] !== null || reading.current.has(what)) return;
      reading.current.add(what);
      try { const v = await get(); patch((c) => (c[what] === null ? done(c, v) : {})); } catch (e) { console.error(`[setup] ${what} failed`, e?.message || e); patch(failed); }
      reading.current.delete(what);
    };
    // 빈 칸(띄어쓰기만 있는 것도)에만 채워요: 읽는 사이 적은 글은 그대로 두고, 그사이 저장했으면 늦게 온 옛 값은 버려요. 저장하는 사이에 비운 칸도 옛 값으로 채우지 않아요
    read('aliasSaved', async () => (await window.room.api('GET', '/api/me/bot')).bot.alias || '', (c, aliasSaved) => (cleanAlias(c.alias) || c.saving.bot ? { aliasSaved } : { aliasSaved, alias: aliasSaved, aliasSeen: true }), { aliasFail: true });
    read('linked', () => window.room.checkAi(), (c, linked) => ({ linked }), { linkFail: true });
  }, [key, patch]);
  useEffect(() => { const timer = setTimeout(() => patch({ linkFail: true }), LINK_WAIT_MS); return () => clearTimeout(timer); }, [patch]);

  useEffect(() => { const timer = setTimeout(() => sheet.current?.focus({ preventScroll: true }), 60); return () => clearTimeout(timer); }, []);
  // 연결하기 전이라 checkAi(연결한 것만 사용 가능) 대신, 연결하지 않은 것도 설치·로그인을 살피는 detectLocalAgents 를 써요.
  // [모두 연결]처럼 여러 번 겹쳐 부르면 늦게 끝난 옛 결과가 새 결과를 덮지 않게 마지막 요청의 결과만 화면에 둬요.
  const checkSeq = useRef(0);
  // ids: 그 에이전트만 조용히 다시 살펴요(연결한 것을 다시 확인하지 않음). asked: 사용자가 찾기를 눌렀는지.
  const refreshCheck = useCallback(async ({ ids, asked = false } = {}) => {
    const seq = ++checkSeq.current;
    let c = null;
    try { c = (await window.room.detectLocalAgents(ids)) || {}; } catch (e) { console.error('[setup] agent check failed', e?.message || e); }
    // 못 살펴봤으면 '설치 필요'로 바꾸지 않아요: 보이던 결과를 그대로 둬요(MA7-19). 못 했다는 말은 사용자가 찾기를 눌렀을 때만 해요.
    if (seq === checkSeq.current) patch((s) => (c ? { check: ids ? { ...s.check, ...c } : c, scanFail: false } : asked ? { scanFail: true } : {}));
    return c;
  }, [patch]);

  // ---- 단계 오가기
  // 저장을 기다리는 사이 [나중에]·[이전]·닫기로 떠났는지: 떠났으면 누른 순간의 것까지만 저장하고, 그 뒤에 적은 글은 저장하지 않아요.
  const visit = useRef(0);
  const staying = () => { const at = visit.current; return () => visit.current === at; };
  useEffect(() => () => { visit.current += 1; }, []);
  const go = (i, { done = '' } = {}) => {
    if (i < 0 || i >= F.length) return;
    visit.current += 1;
    scanRun.current += 1;
    patch((c) => ({ dir: i < c.i ? 'back' : 'next', i, err: '', scan: c.scan === 'run' ? 'idle' : c.scan, resumed: false }));
    onProgress?.({ step: F[i], done });
  };
  async function next() {
    if (key === 'done') return onFinish?.(false);
    const save = { profile: saveProfile, bot: saveAlias }[key];
    if (save) {
      if (now.current.saving[key]) return; // 저장하는 사이 ⌘↵ 를 더 눌러도 한 번만 보내요
      const here = staying();
      const saving = (on) => patch((c) => ({ saving: { ...c.saving, [key]: on } }));
      saving(true);
      let ok = false;
      try { ok = await save(here); } finally { saving(false); }
      if (!ok || !here()) return; // 그사이 다른 단계로 갔으면 끌고 오지 않아요
    }
    go(st.i + 1, { done: key });
  }
  const skip = () => (key === 'welcome' ? onFinish?.(true) : go(st.i + 1));

  // 떠난 뒤에 실패하면 다른 단계의 오류처럼 보이지 않게 알림으로
  const saveFailed = (here, err) => (here() ? patch({ err }) : onToast?.(err, null, 'error'));

  // ---- 프로필: [계속]에서 저장. 저장하는 사이 이 단계에 남아 이어 쓴 것이 있으면 그것까지 저장하고 넘어가요. 비운 이름은 저장된 이름으로 되채워요.
  async function saveProfile(here) {
    for (let saved = user; ;) {
      const { name: typed, title, tone, photo } = now.current;
      const changes = profileChanges({ name: seenName(typed) || ownName(saved), title, tone }, saved); // 바꾼 칸만(다른 기기에서 고친 값을 되돌리지 않게)
      if (!Object.keys(changes).length && photo === undefined) { if (!seenName(typed)) patch({ name: ownName(saved) }); return true; }
      patch({ err: '' });
      try {
        saved = (await window.room.api('PATCH', '/api/me', profileBody(saved, changes, photo))).user;
      } catch (e) { saveFailed(here, e.message || t('onboarding.err.profile')); return false; }
      followProfile(saved, changes); // 서버가 정리해 저장한 값으로
      onUser?.(saved);
      patch((c) => (c.photo === photo ? { photo: undefined, hasPhoto: (saved.photoV || 0) > 0 } : {}));
      if (!here()) return false;
    }
  }
  async function pickPhoto(file) {
    if (!file) return;
    patch({ err: '' });
    try { setCropping(await loadPhoto(file)); } catch (e) { patch({ err: e.message }); }
  }

  // ---- 화면: 고르는 즉시 저장해 뒤의 앱까지 바뀝니다.
  // 저장하지 못했으면 고른 표시도 마지막으로 저장된 값으로 되돌려요(같은 것을 다시 고를 수 있게). 그사이 다른 것을 골랐으면 그 결과를 따라요
  const look = useRef({ run: 0, saved: null });
  const setLook = (p) => {
    const l = look.current;
    l.saved ||= { mode: st.mode, accent: st.accent, custom: st.custom };
    patch(p);
    if ('dense' in p) onPrefs?.({ compactChat: p.dense });
    if (!('mode' in p || 'accent' in p)) return undefined;
    const run = ++l.run;
    const saving = onPrefs?.({ theme: { ...(prefs?.theme || {}), ...(p.mode ? { mode: p.mode } : {}), ...(p.accent ? { accent: p.accent } : {}), ...(p.custom ? { custom: p.custom } : {}) } });
    return Promise.resolve(saving).then((ok) => {
      if (ok !== false) l.saved = { ...l.saved, ...p };
      else if (run === l.run) patch(l.saved);
      return ok;
    });
  };

  // ---- 에이전트: 찾기와 연결
  const catalog = useMemo(() => chatAgents(), []);
  const terms = useMemo(() => terminalAgents(), []);
  const statusOf = (a) => {
    if (a.connect === 'terminal') return 'term';
    const info = st.check?.[a.id];
    if (!info) return st.check || !st.scanFail ? 'none' : 'unknown';
    if (info.connected) return 'on';
    if (!info.available) return 'none';
    // 연결 전인데 로그인을 확인하지 못했으면('unknown') [연결]이 실패하니 로그인 안내로 보여요.
    const needLogin = info.login === 'needed' || (!info.connected && info.login === 'unknown');
    return needLogin && !st.ready[a.id] ? 'login' : 'off';
  };
  const startScan = useCallback(async () => {
    const run = ++scanRun.current;
    patch({ scan: 'run', scanN: 0, found: 0 });
    const result = await refreshCheck({ asked: true });
    if (!result) { if (run === scanRun.current) patch({ scan: 'done' }); return; }
    const all = [...chatAgents(), ...terminalAgents()];
    for (let n = 1; n <= all.length; n += 1) {
      await new Promise((r) => setTimeout(r, n < 3 ? 160 : 50));
      if (run !== scanRun.current) return;
      const a = all[n - 1];
      const info = result[a.id];
      patch((c) => ({ scanN: n, found: c.found + (info && (info.available || info.connected) && a.connect !== 'terminal' ? 1 : 0) }));
    }
    await new Promise((r) => setTimeout(r, 360));
    if (run === scanRun.current) patch({ scan: 'done' });
  }, [patch, refreshCheck]);
  useEffect(() => { if (key === 'agents' && st.scan === 'idle') startScan(); }, [key, st.scan, startScan]);
  const connect = async (id) => {
    patch((c) => ({ busy: { ...c.busy, [id]: true }, note: { ...c.note, [id]: '' } }));
    try {
      const { connected } = await window.room.connectLocalAgents(id);
      // 연결되는 대로 그 줄부터 연결됨이에요: 전체를 다시 살피는 것은 느리고, 이어서 연결하면 앞의 결과를 버려서 기다리면 마지막에 한꺼번에 바뀌어요
      if (connected.length) {
        patch((c) => ({ busy: { ...c.busy, [id]: false }, check: { ...c.check, ...Object.fromEntries(connected.map((x) => [x, { ...c.check?.[x], connected: true, available: true }])) } }));
        await refreshCheck();
        return; // 살피는 사이 끊거나 다시 연결했으면 그 표시를 건드리지 않아요
      }
      const found = await refreshCheck();
      const missing = !!found?.[id] && !found[id].available;
      patch((c) => ({ note: { ...c.note, [id]: t(missing ? 'onboarding.agents.noInstall' : 'onboarding.agents.noLogin', { label: localAgentOf(id)?.label || id }) }, away: { ...c.away, [id]: true }, ...(missing ? { open: { ...c.open, none: true } } : {}) }));
    } catch (e) { patch((c) => ({ note: { ...c.note, [id]: e.message || t('onboarding.agents.connectFailed') } })); }
    patch((c) => ({ busy: { ...c.busy, [id]: false } }));
  };
  const disconnect = async (id) => {
    patch((c) => ({ busy: { ...c.busy, [id]: 'cut' } }));
    let cut = null; // true: 끊음 · false: 물었고 취소함 · null: 오류라 모름(다시 살펴봐요)
    try { cut = await window.room.disconnectLocalAgent(id) !== false; } catch (e) { onToast?.(e.message, null, 'error'); }
    // 끊은 것도 그 줄부터 바꿔요(다른 것을 연결하는 중이면 이 뒤의 결과를 버릴 수 있어서)
    patch((c) => ({ busy: { ...c.busy, [id]: false }, ...(cut ? { check: { ...c.check, [id]: { ...c.check?.[id], connected: false } } } : {}) }));
    if (cut !== false) await refreshCheck();
  };
  const login = async (id) => {
    patch((c) => ({ busy: { ...c.busy, [id]: 'login' } }));
    try { await window.room.aiLogin(id); } catch (e) { onToast?.(e.message || t('onboarding.agents.terminalFailed'), null, 'error'); }
    const back = async () => {
      window.removeEventListener('focus', back);
      const found = await refreshCheck();
      // 돌아왔어도 아직 로그인하지 않은 것이 확인되면 로그인했다고 하지 않아요
      patch((c) => ({ busy: { ...c.busy, [id]: false }, ready: { ...c.ready, [id]: found?.[id]?.login !== 'needed' } }));
    };
    window.addEventListener('focus', back, { once: true });
  };
  // 찾지 못한 것만: 설치하거나 로그인하고 이 창으로 돌아오면 조용히 다시 살펴요(찾는 표시·로그인 창 없이).
  // 하나도 찾지 못했으면 모두, 아니면 설치 방법을 열었거나 연결하지 못한 것(away)만 봐요. 다 찾았으면 돌아올 때마다 살피지 않아요.
  const lookedAt = useRef(0);
  const missing = (a) => ['none', 'login', 'unknown'].includes(statusOf(a));
  const lookFor = key !== 'agents' || st.scan !== 'done' ? '' : catalog.filter((a) => missing(a) && st.busy[a.id] !== 'login' && (st.away[a.id] || catalog.every(missing))).map((a) => a.id).join(',');
  useEffect(() => {
    if (!lookFor) return undefined;
    const ids = lookFor.split(',');
    let timer = 0;
    const look = async () => {
      timer = 0;
      lookedAt.current = Date.now();
      const found = await refreshCheck({ ids });
      const now = ids.filter((id) => found?.[id]?.available);
      if (now.length) patch((c) => ({ note: { ...c.note, ...Object.fromEntries(now.map((id) => [id, ''])) }, how: now.includes(c.how?.id) ? null : c.how }));
    };
    // 창을 자주 오가도 5초에 한 번까지만: 그 사이에 돌아온 것은 5초가 되면 한 번 봐요
    const back = () => {
      const wait = lookedAt.current + LOOK_GAP_MS - Date.now();
      if (wait <= 0 || wait > LOOK_GAP_MS) return look();
      timer ||= setTimeout(look, wait);
      return undefined;
    };
    window.addEventListener('focus', back);
    return () => { window.removeEventListener('focus', back); clearTimeout(timer); };
  }, [lookFor, patch, refreshCheck]);
  const canAll = catalog.filter((a) => ['off'].includes(statusOf(a)));
  const connectAll = () => {
    const ids = canAll.filter((a) => st.busy[a.id] !== true).map((a) => a.id);
    patch((c) => ({ busy: { ...c.busy, ...Object.fromEntries(ids.map((id) => [id, true])) } })); // 차례를 기다리는 줄도 연결하는 중으로
    ids.forEach((id, i) => setTimeout(() => connect(id), i * 140));
  };
  // 에이전트 단계를 거치지 않고 봇·준비 끝에 와도, 찾기가 일부만 답해도(처음 찾기가 실패한 뒤 등) 연결한 것이 보이게
  const links = st.check || st.linked ? { ...st.linked, ...st.check } : null;
  // 다 읽기 전에 아는 것은 이 Mac 의 기본 AI 뿐이에요(메인이 연결이 없는 기본 AI 는 'none' 으로 줘요). 못 읽었으면 그것만 연결된 것으로 보여요.
  const known = !!links || st.linkFail;
  // 여기서 다른 플랫폼을 고르거나 나중으로 미루면 그 값도 바뀌니, 열 때의 것을 들고 있어 다시 고를 수 있게 해요.
  const [atOpen] = useState({ ai: prefs?.defaultAi, plat: prefs?.bot?.platform });
  const mine = catalog.filter((a) => [prefs?.defaultAi, atOpen.ai].includes(a.id));
  const connected = links ? catalog.filter((a) => links[a.id]?.connected) : known ? mine : [];
  // 봇 플랫폼으로 고를 수 있는 것: 연결한 것과, 연결을 확인하지 못한 저장된 봇 플랫폼(모르는 것을 '나중에 선택하기'로 보이지 않게)
  const unsure = (a) => known && !st.linked && !links?.[a.id] && (!st.check || st.scanFail);
  const plats = catalog.filter((a) => connected.includes(a) || (unsure(a) && [prefs?.bot?.platform, atOpen.plat].includes(a.id)));

  // ---- 봇: 별칭은 [계속]에서, 플랫폼은 고르는 즉시. 칸을 비우고 [계속]을 누르면 별칭을 지우지만, 저장된 별칭을 읽지 못했거나 칸에 보인 적이 없으면 빈 칸을 보내지 않아요.
  async function saveAlias(here) {
    for (let sent = null; ;) {
      const typed = now.current.alias;
      const next = cleanAlias(typed);
      const problem = aliasProblem(next, t);
      if (problem) { patch({ err: problem }); return false; }
      if (!next && !now.current.aliasSeen) { patch((c) => ({ alias: c.aliasSaved || '', aliasSeen: c.aliasSaved !== null })); return true; }
      if (next === (now.current.aliasSaved ?? '') || next === sent) { if (next) patch({ aliasSeen: true }); return true; }
      try {
        const aliasSaved = (await window.room.api('PUT', '/api/me/bot', { alias: next }))?.bot?.alias ?? next;
        sent = next;
        patch((c) => ({ aliasSaved, aliasSeen: true, alias: c.alias === typed ? aliasSaved : c.alias })); // 서버가 정리해 저장한 값으로
      } catch (e) { saveFailed(here, e.message || t('onboarding.err.alias')); return false; }
      if (!here()) return false;
    }
  }
  const setPlat = async (id) => {
    const was = now.current.plat;
    patch({ plat: id, platMenu: null }); setTick((n) => n + 1);
    // '나중에 선택하기'도 저장해요: 앞서 고른 플랫폼이 서버에 남으면 화면은 '나중에'인데 봇은 그 플랫폼으로 답해요. 빈 값은 '아직 정하지 않음'이라
    // 나중에 첫 에이전트를 연결하면 그것이 정해져요(설정 › 에이전트의 '사용 안 함'은 'none' 이고, 그때는 저절로 정하지 않아요).
    try { if (botPlatformOk(id)) await window.room.api('PUT', '/api/me/bot', { platform: id }); onPrefs?.({ defaultAi: id }); } catch (e) { patch((c) => (c.plat === id ? { plat: was } : {})); onToast?.(e.message || t('onboarding.err.platform'), null, 'error'); }
  };
  // 고르지 않았으면(null) 이 Mac 의 기본 플랫폼을 보여요: 처음 연결한 에이전트가 기본 플랫폼으로 정해지기 때문입니다(감사 기록의 "첫 연결 때 기본 플랫폼").
  const platId = st.plat === null ? (prefs?.bot?.platform || prefs?.defaultAi || '') : st.plat;
  const platNow = (known ? plats : mine).find((a) => a.id === platId) || null;

  // ---- 알림: 켜면 시험 알림을 띄워 macOS 가 허용을 묻게 합니다.
  const sendTest = async () => {
    try { const r = await window.room.setupTestNotify(); patch(r.shown ? { perm: 'granted' } : { perm: 'denied', notify: false }); if (r.shown) patch((c) => ({ banner: c.banner + 1 })); } catch { patch({ perm: 'denied', notify: false }); }
  };
  const toggleNotify = async (on) => {
    if (!on) { patch({ notify: false, perm: '' }); onPrefs?.({ notifications: false }); return; }
    patch({ notify: true, perm: 'ask' }); onPrefs?.({ notifications: true });
    await sendTest();
  };
  const setHours = (mode, p = {}) => { patch({ hours: mode, ...p }); onPrefs?.({ notifyHours: { mode, start: p.start || st.start, end: p.end || st.end } }); };

  // ---- 닫기: 묻지 않아요. 고르는 즉시 저장하는 것은 고른 그대로고, 이름·사진·별칭은 [계속]을 누른 것만 저장돼 있어요
  // (남에게 보이는 것이 말없이 바뀌지 않게). 남은 단계는 홈의 카드로 이어서 해요.
  const leave = () => { visit.current += 1; return key === 'done' ? onFinish?.(false) : onQuit?.(key); };
  // Esc 는 앱의 다른 창과 같은 차례로 받아요(ui.jsx useEscape): 열린 메뉴가 있으면 그것만 닫히고, 없을 때만 이 창이 닫혀요(MA1-14·16).
  useEscape(() => { if (document.activeElement?.dataset?.o === 'q' && st.q) patch({ q: '' }); else leave(); });
  const onKey = (e) => {
    if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey)) return;
    if (!e.currentTarget.contains(e.target)) return;
    e.preventDefault(); next();
  };

  const stepTxt = stepOf(t, key);
  const eyebrow = key === 'welcome' ? t('onboarding.eyebrow.welcome', { name }) : st.flow === 'device' && st.i === 0 ? t('onboarding.eyebrow.device') : st.resumed ? t('onboarding.eyebrow.resumed') : '';
  const sub = st.flow === 'device' && key === 'agents' ? t('onboarding.sub.deviceAgents')
    : st.flow === 'full' && key === 'done' ? t('onboarding.sub.fullDone') : stepTxt.s;
  const toneNow = seen.tone ?? TONE_AUTO(user?.id);

  return (
    <div className="ob" data-step={key} data-wait={waitBot ? 'bot' : undefined} onKeyDown={onKey}>
      <div className="ob-sheet" ref={sheet} tabIndex={-1} role="dialog" aria-label={t('onboarding.dialogLabel')}>
        <div className="ob-left">
          <div className="ob-top">
            {key === 'welcome' ? <><Mark size={22} /><b>{BRAND_NAME}</b><span className="grow" /></>
              : <div className="ob-prog">{pills.map((p, j) => <button key={p} type="button" className={j === pi ? 'on' : (j < pi || key === 'done') ? 'done' : ''} title={`${j + 1}. ${stepOf(t, p).label}`} aria-label={t('onboarding.stepN', { n: j + 1, label: stepOf(t, p).label })} onClick={() => go(F.indexOf(p))}><i /></button>)}<span>{key === 'done' ? t('onboarding.allDone') : `${pi + 1} / ${pills.length}`}</span></div>}
            <button type="button" className="icon-btn ob-x" title={t('onboarding.closeSetup')} aria-label={t('onboarding.closeSetup')} onClick={leave}><Icon.Close size={16} /></button>
          </div>
          <div className="ob-head">
            {eyebrow && <div className="ob-eyebrow">{eyebrow}</div>}
            <div className={`ob-title${key === 'welcome' ? ' big' : ''}`}>{stepTxt.t}</div>
            {sub ? <div className="ob-sub">{sub}</div> : null}
          </div>
          <div className="ob-body">
            <div className={`ob-step k-${key}`} data-dir={st.dir} key={`${key}-${st.dir}-${st.i}`}>
              {key === 'welcome' && <Welcome />}
              {key === 'profile' && <ProfileStep st={st} patch={patch} name={name} onPhoto={pickPhoto} user={user} toneNow={toneNow} privacy={privacy} />}
              {key === 'look' && <LookStep st={st} setLook={setLook} />}
              {key === 'agents' && <AgentsStep st={st} patch={patch} catalog={catalog} terms={terms} statusOf={statusOf} canAll={canAll} connect={connect} disconnect={disconnect} login={login} connectAll={connectAll} onRescan={() => { patch({ scan: 'idle', q: '' }); }} onRecheck={refreshCheck} />}
              {/* 동의 단추는 무엇을 정하는지 한 줄 설명과 함께, 내용 폭만큼(창 폭을 채우면 [이전]·[계속] 같은 다음 단계 단추처럼 보였어요) */}
              {key === 'agents' && <div className="ob-consent"><p className="hint">{t('onboarding.agents.consentHint')}</p><WorkspaceConsentButton /></div>}
              {key === 'bot' && <BotStep st={st} patch={patch} known={known} plats={plats} platNow={platNow} name={name} onGoAgents={() => go(F.indexOf('agents'))} hasAgents={F.includes('agents')} onReplay={() => setTick((n) => n + 1)} />}
              {key === 'notify' && <NotifyStep st={st} patch={patch} toggle={toggleNotify} test={sendTest} setHours={setHours} onDock={(v) => { patch({ dock: v }); onPrefs?.({ dockBadge: v }); }} />}
              {key === 'done' && <DoneStep st={seen} F={F} go={go} known={known} connected={connected} platNow={platNow} botName={st.aliasFail && unread ? '' : botName} />}
            </div>
            {st.err && <div className="ob-err" role="alert">{st.err}</div>}
          </div>
          <div className="ob-foot">
            {key !== 'done' && <button type="button" className="btn text" onClick={skip}>{key === 'welcome' ? t('onboarding.skipAll') : t('onboarding.later')}</button>}
            <span className="grow" />
            {st.i > 0 && <button type="button" className="btn" onClick={() => go(st.i - 1)}>{t('onboarding.prev')}</button>}
            <button type="button" className="btn primary" disabled={!!st.saving[key]} onClick={next}>{key === 'welcome' ? t('onboarding.start') : key === 'done' ? t('onboarding.startApp') : t('onboarding.continue')}<span className="kbds"><span className="kbd">⌘</span><span className="kbd">↵</span></span></button>
          </div>
        </div>
        <div className="ob-right">
          <div className="pvwrap"><Preview k={key} st={seen} name={name} botName={botName} toneNow={toneNow} user={user} connected={connected} platNow={platNow} replay={tick} /></div>
        </div>
      </div>
      <div className={`ob-banner glass${st.banner ? ' show' : ''}`} key={`b${st.banner}`} role="status"><span className="ob-app"><Mark size="100%" /></span><div><b>{t('onboarding.pv.coworker')}</b><span>{t('onboarding.pv.bannerText')}</span></div><small>{t('onboarding.pv.now')}</small></div>
      {cropping && <PhotoCrop img={cropping} onClose={() => setCropping(null)} onApply={(area) => { patch({ photo: cropPhoto(cropping, area), hasPhoto: true, err: '' }); setCropping(null); }} />}
      {st.platMenu && (
        <Menu anchor={st.platMenu} align="left" onClose={() => patch({ platMenu: null })} width={Math.max(240, st.platMenu.offsetWidth || 240)}>
          {plats.map((a) => <MenuItem key={a.id} icon={<AgentIcon icon={a.icon} label={a.label} size={16} />} checked={platNow?.id === a.id} hint={a.cmd} onClick={() => setPlat(a.id)}>{a.label}</MenuItem>)}
          <div className="menu-sep" role="separator" />
          <MenuItem icon={<Icon.Clock size={15} />} checked={!platNow} onClick={() => setPlat('')}>{t('onboarding.bot.later')}</MenuItem>
        </Menu>
      )}
    </div>
  );
}

// ---------- 왼쪽 단계 본문
function Welcome() {
  const { t } = useT();
  const rows = [['chat', t('onboarding.welcome.channel'), t('onboarding.welcome.channelD')], ['bot', t('onboarding.welcome.bot'), t('onboarding.welcome.botD')], ['spark', t('onboarding.welcome.workArea'), t('onboarding.welcome.workAreaD')]];
  const I = { chat: Icon.Chat, bot: Icon.Bot, spark: Icon.Spark };
  return <div className="feat">{rows.map(([ic, title, d], k) => { const C = I[ic]; return <div key={ic} style={{ '--k': k }}><span className="fi"><C size={18} /></span><span><b>{title}</b><small>{d}</small></span></div>; })}</div>;
}
function ProfileStep({ st, patch, name, onPhoto, user, toneNow, privacy }) {
  const { t } = useT();
  const hidden = privacy?.on === true;
  const redraw = privacy && <button type="button" className="link-btn" disabled={privacy.busy} onClick={privacy.redraw}>{t('account.profile.redraw')}</button>;
  const photoOn = st.hasPhoto && !hidden; // 비공개인 동안에는 색만 골라요(올려 둔 사진은 그대로 남아요)
  const input = useRef(null);
  const shownPhoto = st.photo !== undefined ? st.photo : null;
  return (
    <>
      {/* [비공개 프로필](설정 › 계정과 같음, 옛 서버에는 없어요) */}
      {privacy && <div className="fld-row ob-private"><div><b>{t('account.profile.private')}</b>
        {privacy.outside ? <small className="set-alias" role="status">{t('account.profile.outsideAs', { name: privacy.alias })}{redraw}</small> : <small>{t('account.profile.privateHint')}</small>}</div>
        <Toggle checked={privacy.on} disabled={privacy.busy} onChange={privacy.turn} label={t('account.profile.private')} /></div>}
      <div className="two">
        {hidden
          ? <div className="fld"><div className="ob-openrow"><label htmlFor="obName">{t('onboarding.profile.name')}</label>{redraw}</div><input className="input" id="obName" value={privacy.alias} readOnly /></div>
          : <div className="fld"><label htmlFor="obName">{t('onboarding.profile.name')}</label><input className="input" id="obName" value={st.name} maxLength={20} placeholder={ownName(user)} data-autofocus onChange={(e) => patch({ name: e.target.value })} /></div>}
        <div className="fld"><label htmlFor="obTitle">{t('onboarding.profile.jobTitle')} <small>{t('ui.optional')}</small></label><input className="input" id="obTitle" value={hidden ? '' : st.title} disabled={hidden} maxLength={24} placeholder={hidden ? '' : t('onboarding.profile.jobPh')} onChange={(e) => patch({ title: e.target.value })} /></div>
      </div>
      <div className="fld"><span className="lbl">{t(hidden ? 'onboarding.profile.avatarColor' : 'onboarding.profile.photo')}</span>
        <div className="swatches ob-tones" role="radiogroup" aria-label={t('onboarding.profile.avatarColor')}>
          {[0, 1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={!photoOn && toneNow === n} className={`sw tone${n}${!photoOn && toneNow === n ? ' on' : ''}`} title={t('account.profile.colorN', { n: n + 1 })} aria-label={t('account.profile.colorN', { n: n + 1 })} onClick={() => patch(hidden ? { tone: n } : { tone: n, photo: st.hasPhoto ? '' : undefined, hasPhoto: false })}>{name[0]}</button>)}
          {!hidden && <><span className="ob-swsep" />
          <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => { onPhoto(e.target.files?.[0]); e.target.value = ''; }} />
          <button type="button" className={`sw ob-swphoto${st.hasPhoto ? ' on' : ''}`} title={st.hasPhoto ? t('onboarding.profile.change') : t('onboarding.profile.upload')} aria-label={t('onboarding.profile.upload')} onClick={() => input.current?.click()}>{st.hasPhoto ? <Avatar id={user?.id} name={name} tone={st.tone ?? undefined} photo={shownPhoto ?? undefined} size="md" /> : <Icon.Camera size={15} />}</button></>}
        </div>
      </div>
    </>
  );
}
function LookStep({ st, setLook }) {
  const { t } = useT();
  const Thumb = ({ m }) => <div className="hd" data-mode={m}><span className="s" /><span className="m"><i /><i /><i /></span></div>;
  return (
    <>
      <div className="fld"><span className="lbl">{t('onboarding.look.brightness')}</span>
        <SlideGroup className="ttiles" variant="ring">{MODES.map((v) => <button key={v} type="button" className={`ttile${st.mode === v ? ' on' : ''}`} onClick={() => setLook({ mode: v })}><span className="tthumb">{v === 'system' ? <><Thumb m="light" /><Thumb m="dark" /></> : <Thumb m={v} />}</span>{t(`onboarding.look.mode.${v}`)}</button>)}</SlideGroup>
      </div>
      <div className="fld"><span className="lbl">{t('settings.accent.label')} <small>{accName(t, st.accent)}</small></span>
        <AccentPicker value={st.accent} custom={st.custom} onChange={setLook} />
      </div>
      <div className="fld"><span className="lbl">{t('onboarding.look.spacing')}</span>
        <SlideGroup className="seg" variant="seat" role="radiogroup">{[[false, t('onboarding.look.roomy')], [true, t('onboarding.look.compact')]].map(([v, l]) => <button key={String(v)} type="button" role="radio" aria-checked={st.dense === v} className={`seg-item${st.dense === v ? ' on' : ''}`} onClick={() => setLook({ dense: v })}>{l}</button>)}</SlideGroup>
      </div>
    </>
  );
}
function AgentRow({ a, status, st, connect, disconnect, login, patch, k }) {
  const { t } = useT();
  const busy = st.busy[a.id];
  // 오른쪽 단추·표시로 모르는 것만 이름 옆에 적어요
  const descLine = status === 'login' ? t(busy === 'login' ? 'onboarding.agents.loggingIn' : 'onboarding.agents.desc.login') : status === 'term' ? t('onboarding.agents.desc.term') : st.ready[a.id] && status === 'off' ? t('onboarding.agents.loggedIn') : '';
  let slot;
  if (status === 'on') slot = <button type="button" className="pill ok ob-conn" title={t('onboarding.agents.disconnect')} aria-busy={busy === 'cut' || undefined} aria-disabled={busy === 'cut' || undefined} onClick={() => { if (busy !== 'cut') disconnect(a.id); }}>{busy === 'cut' ? <span className="spin" /> : <Icon.Check size={12} />}<span>{t('onboarding.agents.connected')}</span></button>; // cut: 메인이 멈추는 일을 세고 묻는 중
  else if (busy === true) slot = <span className="pill"><span className="spin" />{t('onboarding.agents.connecting')}</span>;
  else if (busy === 'login') slot = <span className="pill warn"><span className="spin" />{t('onboarding.agents.waitingLogin')}</span>;
  else if (status === 'off') slot = <button type="button" className="btn sm" onClick={() => connect(a.id)}>{t('onboarding.agents.connect')}</button>;
  else if (status === 'login') slot = <button type="button" className="btn sm" onClick={() => login(a.id)}><Icon.Terminal size={13} />{t('onboarding.agents.login')}</button>;
  else if (status === 'none') slot = <button type="button" className="btn sm text" onClick={(e) => { const at = e.currentTarget; patch((c) => ({ how: { id: a.id, at }, away: { ...c.away, [a.id]: true } })); }}>{t('onboarding.agents.howInstall')}</button>;
  else slot = <span className="pill" title={t('onboarding.agents.termTip')}><Icon.Terminal size={12} />{t('onboarding.agents.terminal')}</span>;
  return (
    <div className="agent ob-ag" data-ag={a.id} title={`${a.label} · ${a.cmd}`} style={{ '--k': k }}>
      <AgentIcon icon={a.icon} label={a.label} size={18} tile />
      <div className="grow"><span className="ob-agl"><b>{a.label}</b>{descLine && <small>{descLine}</small>}</span>{st.note[a.id] && <small className="ob-agnote warn">{st.note[a.id]}</small>}</div>
      <span className="ob-slot">{slot}</span>
    </div>
  );
}
function AgentsStep({ st, patch, catalog, terms, statusOf, canAll, connect, disconnect, login, connectAll, onRescan, onRecheck }) {
  const { t } = useT();
  const total = catalog.length + terms.length;
  if (st.scan !== 'done') {
    const found = catalog.filter((a) => st.check?.[a.id] && statusOf(a) !== 'none').slice(0, st.found);
    return (
      <>
        <div className="ob-scan"><div className="ob-scanh"><span className="spin acc" /><b>{t('onboarding.agents.scanning')}</b><small className={st.found ? 'ob-found' : ''}>{st.found ? t('onboarding.agents.foundN', { n: st.found }) : ''}</small></div>
          <div className="ob-scanbar"><i style={{ width: `${(st.scanN / total) * 100}%` }} /></div></div>
        <div className={`ob-ags scanning${found.length ? '' : ' empty'}`}>{found.map((a) => <AgentRow key={a.id} a={a} status={statusOf(a)} st={st} connect={connect} disconnect={disconnect} login={login} patch={patch} k={0} />)}</div>
      </>
    );
  }
  // 이 Mac 을 살펴보지 못함: 없는 것과 달라요. 설치를 권하지 않고 다시 확인하게 해요(MA7-19)
  if (!st.check && st.scanFail) return (
    <div className="ob-ags"><div className="ob-agemp" role="alert"><Icon.Alert size={22} /><b>{t('onboarding.agents.scanFailTitle')}</b><small>{t('onboarding.agents.scanFailHint')}</small><RetryButton onClick={onRescan}>{t('onboarding.agents.recheck')}</RetryButton></div></div>
  );
  const q = st.q.trim().toLowerCase();
  const match = (a) => !q || `${a.label} ${a.cmd}`.toLowerCase().includes(q);
  const have = catalog.filter((a) => statusOf(a) !== 'none' && match(a));
  const none = catalog.filter((a) => statusOf(a) === 'none' && match(a));
  const term = terms.filter(match);
  const haveAll = catalog.filter((a) => statusOf(a) !== 'none').length;
  const left = canAll.filter((a) => st.busy[a.id] !== true).length; // 아직 누르지 않은 것
  const allOn = haveAll > 0 && catalog.every((a) => ['on', 'none'].includes(statusOf(a))); // 로그인할 것이 남았으면 모두 연결한 것이 아니에요
  let k = 0;
  const rows = (list) => list.map((a) => <AgentRow key={a.id} a={a} status={statusOf(a)} st={st} connect={connect} disconnect={disconnect} login={login} patch={patch} k={k++} />);
  const group = (id, label, list, fold) => {
    if (!list.length) return null;
    if (!fold) return <div className="ob-agg" key={id}><div className="ob-agh"><span>{label}</span><small>{num(list.length)}</small></div>{rows(list)}</div>;
    const open = !!(q || (st.open[id] ?? (id === 'none' && !haveAll))); // 하나도 없으면 설치 방법이 바로 보이게
    return <div className={`ob-agg fold${open ? ' open' : ''}`} key={id}><button type="button" className="ob-agh" aria-expanded={open} onClick={() => patch({ open: { ...st.open, [id]: !open } })}><Icon.Chevron size={12} /><span>{label}</span><small>{num(list.length)}</small></button><div className="ob-agb"><div>{rows(list)}</div></div></div>;
  };
  // 목록에 없는 에이전트를 더하는 길(처음 설정에서는 여기뿐)
  const other = <p className="ob-own">{t('onboarding.agents.other')}</p>;
  return (
    <>
      <div className="ob-agtool">
        <label className="ob-find"><Icon.Search size={14} /><input className="input" data-o="q" value={st.q} placeholder={t('onboarding.agents.findLabel')} aria-label={t('onboarding.agents.findLabel')} spellCheck="false" onChange={(e) => patch({ q: e.target.value })} />{st.q && <button type="button" className="icon-btn" title={t('onboarding.agents.clear')} aria-label={t('onboarding.agents.clearSearch')} onClick={() => patch({ q: '' })}><Icon.Close size={12} /></button>}</label>
        {/* 하나도 없으면 아래 안내의 [다시 확인] 하나로 충분해요 */}
        {(haveAll || q) && <RefreshButton label={t('onboarding.agents.rescan')} onClick={onRescan} />}
        <button type="button" className="btn sm ob-all" disabled={!left} onClick={connectAll}>{left ? t('onboarding.agents.connectAllN', { n: left }) : canAll.length ? <><span className="spin sm" />{t('onboarding.agents.connecting')}</> : allOn ? <><Icon.Check size={13} />{t('onboarding.agents.allConnected')}</> : t('onboarding.agents.connectAll')}</button>
      </div>
      {st.scanFail && <div className="ob-note warn" role="alert"><Icon.Alert size={15} /><span>{t('onboarding.agents.rescanFail')}</span></div>}
      <div className="ob-ags">
        {!haveAll && !q && <div className="ob-agemp"><Icon.Laptop size={22} /><b>{t('onboarding.agents.notFoundTitle')}</b><RetryButton onClick={onRescan}>{t('onboarding.agents.recheck')}</RetryButton></div>}
        {q && !have.length && !none.length && !term.length ? <div className="ob-agemp"><Icon.Search size={20} /><b>{t('onboarding.agents.noMatch', { q: st.q })}</b><small>{t('onboarding.agents.other')}</small></div> : <>
          {group('have', t('onboarding.agents.groupHave'), have, false)}{group('none', t('onboarding.agents.groupNone'), none, true)}{group('term', t('onboarding.agents.groupTerm'), term, true)}{!q && other}</>}
      </div>
      {st.how && <HowPop how={st.how} onClose={() => patch({ how: null })} onRecheck={onRecheck} />}
    </>
  );
}
function HowPop({ how, onClose, onRecheck }) {
  const { t } = useT();
  const a = localAgentOf(how.id);
  const [state, setState] = useState('');
  if (!a) return null;
  // 말풍선을 연 채로 조용히 다시 살펴요(목록 전체를 다시 찾으면 말풍선이 처음 글로 돌아가 결과를 알 수 없었어요, MA1-17). 찾았으면 닫혀요: 그 줄이 위 '사용 가능' 묶음으로 옮겨 가요.
  const recheck = async () => {
    const found = await onRecheck();
    const info = found?.[a.id];
    if (info && (info.available || info.connected)) onClose();
    else setState(t(found ? 'onboarding.how.stillNot' : 'onboarding.agents.scanFailTitle'));
  };
  return (
    <Menu anchor={how.at} align="right" onClose={onClose} width={268} keyNav={false}>
      <div className="ob-how">
        <div className="ob-howh"><AgentIcon icon={a.icon} label={a.label} size={18} /><b>{a.label}</b><code>{a.cmd}</code></div>
        {state ? <p role="status">{state}</p> : null}
        <div className="ob-howact"><button type="button" className="btn sm text" onClick={() => window.room.openExternal(a.homepage)}><Icon.Out size={13} />{t('onboarding.how.open')}</button>
          <RetryButton onClick={recheck}>{t('onboarding.agents.recheck')}</RetryButton></div>
      </div>
    </Menu>
  );
}
function BotStep({ st, patch, known, plats, platNow, name, onGoAgents, hasAgents }) {
  const { t } = useT();
  return (
    <>
      <div className="fld"><label htmlFor="obAlias">{t('onboarding.bot.alias')} <small>{t('ui.optional')}</small></label>
        <div className="ob-alias"><span>@</span><input className="input" id="obAlias" value={st.alias} maxLength={BOT_ALIAS_MAX + 10} placeholder={st.aliasSaved === null ? '' : (!st.aliasSeen && st.aliasSaved) || t('onboarding.botName', { name })} onChange={(e) => patch({ alias: e.target.value, err: '' })} /></div>
        <small>{t('onboarding.bot.aliasHint')}</small></div>
      <div className="fld"><span className="lbl">{t('onboarding.bot.platform')}</span>
        {plats.length || !known
          ? <><button type="button" className="btn ob-plat" disabled={!known} onClick={(e) => patch({ platMenu: e.currentTarget })}>{platNow ? <><AgentIcon icon={platNow.icon} label={platNow.label} size={18} /><span>{platNow.label}</span></> : known && <span className="ob-platn"><Icon.Bot size={15} />{t('onboarding.bot.later')}</span>}<span className="grow" /><Icon.Down size={14} /></button></>
          : <div className="ob-nobot"><Icon.Plug size={16} /><span className="grow">{t('onboarding.bot.noAgents')}</span>{hasAgents && <button type="button" className="btn sm" onClick={onGoAgents}>{t('onboarding.bot.goConnect')}</button>}</div>}
      </div>
    </>
  );
}
const TimeSelect = ({ value, label, onChange }) => <Select size="sm" className="time-select" aria-label={label} value={value} onChange={onChange} options={timeOptions(value).map((v) => ({ value: v, label: v }))} />;
function NotifyStep({ st, patch, toggle, test, setHours, onDock }) {
  const { t } = useT();
  return (
    <>
      <div className="fld-row">{/* [시험 알림]은 설정 › 알림처럼 이름 아래 작은 단추로: 오른쪽에는 스위치 하나만(꺼진 스위치 옆 글자 단추가 켜진 것처럼 보였어요) */}<div><b>{t('onboarding.notify.receive')}</b><button type="button" className="btn sm ob-test-btn" disabled={!st.notify} onClick={test}>{t('settings.notify.test')}</button></div><Toggle checked={st.notify || st.perm === 'ask'} onChange={toggle} label={t('onboarding.notify.receive')} /></div>
      {st.perm === 'denied' && <div className="ob-note warn"><Icon.Alert size={15} /><span>{t('onboarding.notify.subDenied')}</span><BusyButton className="btn sm" onClick={() => window.room.setupOpenNotifySettings().catch(() => {})}>{t('onboarding.notify.openSettings')}</BusyButton></div>}
      <div className="fld-row"><div><b>{t('onboarding.notify.hoursTitle')}</b></div>
        <SlideGroup className="seg" variant="seat" role="radiogroup">{HOURS.map((v) => <button key={v} type="button" role="radio" aria-checked={st.hours === v} className={`seg-item${st.hours === v ? ' on' : ''}`} onClick={() => setHours(v)}>{t(`onboarding.notify.hours.${v}`)}</button>)}</SlideGroup></div>
      {st.hours !== 'off' && <div className="ob-hours"><TimeSelect value={st.start} label={t('onboarding.notify.startLabel')} onChange={(start) => setHours(st.hours, { start })} /><span>{t('onboarding.notify.from')}</span><TimeSelect value={st.end} label={t('onboarding.notify.endLabel')} onChange={(end) => setHours(st.hours, { end })} /><span>{t('onboarding.notify.until')}</span></div>}
      <div className="fld-row"><div><b>{t('onboarding.notify.dock')}</b></div><Toggle checked={st.dock} onChange={onDock} label={t('onboarding.notify.dock')} /></div>
    </>
  );
}
function DoneStep({ st, F, go, known, connected, platNow, botName }) {
  const { t } = useT();
  // 고른 것 요약: iOS 설정 줄처럼 아이콘 · 이름 · 값 · ›. 누르면 그 단계로 가요(체크상자처럼 보여 켜고 끄는 줄로 읽혔어요, DM-40).
  // icons: 줄에 나온 플랫폼·에이전트의 아이콘(D12: 플랫폼 이름 옆에는 늘 아이콘)
  const line = (step, Ic, value, icons = []) => (
    <button type="button" className="ob-sumln" data-sum={step} key={step} onClick={() => go(F.indexOf(step))}>
      <Ic size={16} /><b>{t(`onboarding.steps.${step}.label`)}</b>
      <span className="ob-sumv">{icons.length > 0 && <span className="ob-sumic" aria-hidden="true">{icons.map((a) => <AgentIcon key={a.id} icon={a.icon} label={a.label} size={14} />)}</span>}<span>{value}</span></span><Icon.Chevron size={12} />
    </button>
  );
  const list = {
    profile: () => line('profile', Icon.Person, `${st.name.trim() || t('onboarding.done.noName')}${st.title.trim() ? ` · ${st.title.trim()}` : ''}`),
    look: () => line('look', Icon.Panel, t('onboarding.done.look', { mode: t(`onboarding.look.mode.${st.mode}`), accent: accName(t, st.accent), dense: st.dense })),
    agents: () => line('agents', Icon.Plug, connected.length ? t('onboarding.done.agents', { list: connected.slice(0, 3).map((a) => a.label).join(', '), more: Math.max(0, connected.length - 3) }) : known ? t('onboarding.done.agentsLater') : '', connected.slice(0, 3)),
    bot: () => line('bot', Icon.Bot, platNow ? [botName, platNow.label].filter(Boolean).join(' · ') : !known ? botName : botName ? t('onboarding.done.botLater', { botName }) : t('onboarding.bot.later'), platNow ? [platNow] : []), // 별칭을 못 읽었으면(빈 이름) 플랫폼만
    notify: () => line('notify', Icon.Bell, st.notify ? t('onboarding.done.notifyOn', { hours: t(`onboarding.notify.hoursText.${st.hours}`), dock: st.dock }) : t('onboarding.done.notifyLater')),
  };
  return (
    <>
      <div className="sum">{F.map((k) => list[k]?.())}</div>
      <div className="ob-keyh">{t('onboarding.done.keysTitle')}</div>
      {/* 누르는 것이 아니라 앱에서 볼 그림과 하는 일(단축키 글은 두지 않아요, r7 소유자 결정). */}
      <ul className="ob-keys">{[[Icon.Search, 'keyK'], [Icon.Plus, 'keyN'], [Icon.At, 'keyAt']].map(([Ic, k]) => <li key={k}><Ic size={15} />{t(`onboarding.done.${k}`)}</li>)}</ul>
    </>
  );
}

// ---------- 오른쪽 미리보기
const Av = ({ ch, tone, size = 26, bot = false }) => (
  <span className={`ob-av ${bot ? 'bot' : `tone${tone}`}`} style={{ width: size, height: size, fontSize: Math.round(size * (bot ? 0.5 : 0.42)) }}>{bot ? <Icon.Bot size={Math.round(size * 0.5)} /> : ch}</span>
);
// 내 아바타: 새로 고른 사진 → 서버에 저장된 사진 → 이름 첫 글자와 색
function MeAv({ st, user, toneNow, name, size = 26, big = false }) {
  const fetched = usePhoto(user?.id, st.photo === undefined && st.hasPhoto ? (user?.photoV || 0) : 0);
  const src = st.photo ? st.photo : st.photo === '' ? '' : fetched;
  return <span className={`ob-av tone${toneNow}${big ? ' big' : ''}${src ? ' photo' : ''}`} style={big ? undefined : { width: size, height: size, fontSize: Math.round(size * 0.42) }}>{src ? <img src={src} alt="" /> : name[0]}</span>;
}
// 방 타일(글자 크기는 앱의 방 타일과 같게 11px 이상). dm: 다이렉트 메시지는 동그란 아바타에 접속 점.
const Tile = ({ ch, tone, size = 14, dm = false }) => <span className={`ob-tile tone${tone}${dm ? ' ob-pres' : ''}`} style={{ width: size, height: size, borderRadius: dm ? '50%' : Math.round(size * 0.3), fontSize: Math.max(11, Math.round(size * 0.52)) }}>{ch}</span>;
function Preview({ k, st, name, botName, toneNow, user, connected, platNow, replay }) {
  const { t } = useT();
  const me = <MeAv st={st} user={user} toneNow={toneNow} name={name} />;
  const bot = (s = 26) => <Av bot size={s} />;
  if (k === 'welcome') return (
    <div className="hero">
      <div className="h1" style={{ '--k': 0 }}><span className="lbl"><Icon.Chat size={13} />{t('onboarding.pv.channel')}</span><div className="pv-msg"><Av ch={t('onboarding.pv.coworkerInit')} tone={3} /><div><b>{t('onboarding.pv.coworker')}</b><p>{tSlots(t, 'onboarding.pv.msg1', { mention: <span className="mention">@{name}</span> })}</p></div></div></div>
      <div className="h2" style={{ '--k': 1 }}><span className="lbl"><Icon.Bot size={13} />{t('onboarding.pv.bot')}</span><div className="pv-msg">{bot()}<div><b className="ob-bn">{botName}</b><div className="ob-swap"><p className="ob-typing"><i /><i /><i /></p><p className="ob-lb">{t('onboarding.pv.botReply1')}</p></div></div></div></div>
      <div className="h3" style={{ '--k': 2 }}><span className="lbl"><Icon.Spark size={13} />{t('onboarding.welcome.workArea')}</span><div className="stepl done"><span className="mk"><Icon.Check size={13} /></span>{t('onboarding.pv.step1')}</div><div className="stepl ob-lc"><span className="mk"><span className="ob-lcspin"><span className="spin acc" /></span><Icon.Check size={13} /></span>{t('onboarding.pv.step2')}</div></div>
    </div>
  );
  if (k === 'profile') return (
    <div className="ob-pvp"><div className="pcard"><div className={`cover tone${toneNow}`} /><div className="in"><MeAv st={st} user={user} toneNow={toneNow} name={name} big /><b>{name}</b>{!st.hidden && <span>{st.title.trim() || t('onboarding.pv.noTitle')}</span>}<div className="st"><i />{t('onboarding.pv.online')}</div><div className="ob-pcact"><span><Icon.Chat size={13} />{t('onboarding.pv.message')}</span><span><Icon.At size={13} />{t('onboarding.pv.callBtn')}</span></div></div></div>
      <div className="ob-pvline"><small>{t('onboarding.pv.inChannel')}</small><div className="pv-msg">{me}<div><b>{name}</b><span className="meta">{st.title.trim()}</span><p>{t('onboarding.pv.myMsg')}</p></div></div></div></div>
  );
  if (k === 'agents') return (
    <div className="aglist ob-aglist">{connected.length ? <><div className="ob-aghd"><b>{t('onboarding.pv.connectedAgents')}</b><small>{t('onboarding.pv.count', { n: connected.length })}</small></div>{connected.slice(0, 5).map((a) => <div className="agcard" key={a.id}><AgentIcon icon={a.icon} label={a.label} size={18} tile /><div><b>{a.label}</b></div><Icon.Check size={15} /></div>)}{connected.length > 5 && <div className="ob-agmore">{t('onboarding.pv.more', { n: connected.length - 5 })}</div>}</> : <div className="emp"><Icon.Plug size={20} /><span>{t('onboarding.pv.emptyA')}</span></div>}</div>
  );
  if (k === 'bot') return (
    <div className="chat ob-chat" key={replay}><div className="ob-chath"><Tile ch={t('onboarding.pv.weekendInit')} tone={0} size={18} /><b>{t('onboarding.pv.weekend')}</b><small>{t('onboarding.pv.members', { n: 4, bots: 1 })}</small></div>
      <div className="pv-msg ob-m1"><Av ch={t('onboarding.pv.coworkerInit')} tone={3} /><div><b>{t('onboarding.pv.coworker')}</b><span className="meta">{t('onboarding.pv.role')}</span><p>{tSlots(t, 'onboarding.pv.question', { mention: <span className="mention ob-bn">@{botName}</span> })}</p></div></div>
      <div className="pv-msg ob-m2">{bot()}<div><b className="ob-bn">{botName}</b>{platNow && <span className="meta ob-plat-meta"><AgentIcon icon={platNow.icon} label={platNow.label} size={12} />{platNow.label}</span>}<div className="ob-swap"><p className="ob-typing"><i /><i /><i /></p><div className="ob-lb"><p>{t('onboarding.pv.answer')}</p><span className="chipx">{t('onboarding.pv.chip', { name: t('onboarding.pv.coworker') })}</span></div></div></div></div></div>
  );
  if (k === 'notify') { const on = st.notify && st.perm !== 'ask'; return ( // 허용을 묻는 동안·거절했을 때는 같은 알림을 흐리게
    <div className="desk ob-desk">
      {st.perm === 'ask' && <div className="ob-perm glass" role="alertdialog" aria-label={t('onboarding.pv.permLabel')}><span className="ob-app"><Mark size="100%" /></span><b>{t('onboarding.pv.permTitle')}</b><small>{t('onboarding.pv.permBody')}</small><div><span className="btn sm">{t('onboarding.pv.permDeny')}</span><span className="btn sm primary">{t('onboarding.pv.permAllow')}</span></div></div>}
      <div className={`mnote glass ob-pvnote${on ? '' : ' off'}`}><span className="ob-app"><Mark size="100%" /></span><div><b>{t('onboarding.pv.coworker')}</b><span>{t('onboarding.pv.bannerText')}</span></div></div>
      <div className="ob-dock glass"><span /><span className="ob-app"><Mark size="100%" />{st.dock && <span className="ob-dockbadge">3</span>}</span><span /><span /></div>
    </div>
  ); }
  // look · done
  return (
    <div className="pv"><div className="pv-side"><div className="on"><Tile ch={t('onboarding.pv.weekendInit')} tone={0} /><span>{t('onboarding.pv.weekend')}</span></div><div><Tile ch={t('onboarding.pv.lunchInit')} tone={1} /><span>{t('onboarding.pv.lunch')}</span></div><div><Tile ch={t('onboarding.pv.familyInit')} tone={2} /><span>{t('onboarding.pv.family')}</span></div><div><Tile ch={t('onboarding.pv.coworkerInit')} tone={4} dm /><span>{t('onboarding.pv.coworker')}</span></div></div>
      <div className="pv-main" style={{ '--pv-gap': `${st.dense ? 6 : 12}px` }}><div className="pv-msg"><Av ch={t('onboarding.pv.coworkerInit')} tone={3} /><div><b>{t('onboarding.pv.coworker')}</b><span className="meta">{t('onboarding.pv.role')}</span><p>{t('onboarding.pv.msgA')}</p></div></div>
        <div className="pv-msg">{me}<div><b>{name}</b><span className="meta">{st.title.trim()}</span><p>{tSlots(t, 'onboarding.pv.msgB', { mention: <span className="mention ob-bn">@{botName}</span> })}</p></div></div>
        <div className="pv-msg">{bot()}<div><b className="ob-bn">{botName}</b>{platNow && <span className="meta ob-plat-meta"><AgentIcon icon={platNow.icon} label={platNow.label} size={12} />{platNow.label}</span>}<p>{t('onboarding.pv.msgC')}</p></div></div><span className="pv-btn">{t('onboarding.pv.viewList')}</span></div></div>
  );
}

// ---------- 앱 위에 남는 카드(이어 하기, 시작 목록)는 처음 그리는 묶음에 두려고 OnboardingCards.jsx 로 옮겼어요. 이 파일(처음 설정 창)은 따로 받아요(App.jsx).
export { ResumeCard, StartList } from './OnboardingCards.jsx';
