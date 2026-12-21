// 사람 고르기 화면 두 개(Mac 의 "다이렉트 메시지 보내기"·"그룹 대화 만들기"와 같은 말·같은 순서):
//   DmPick    사람을 누르면 바로 그 다이렉트 메시지가 열립니다(두 번 누르기가 없어 한 번 누르기로 엽니다). 아바타를 누르면 프로필.
//   GroupPick 고른 사람 칩(×)·"N명 선택"·검색·체크 목록·대화 이름(비우면 이름을 이어 씀)·설정 더 보기·[만들기].
// 사람은 GET /api/users?limit=PEOPLE_LIST_MAX 로 받고(즐겨찾기 먼저·가나다·나는 뺌, 상한까지 찼으면 검색어로 서버에서 더 찾아 합침), 줄은 content-visibility 로 보이는 것만 그립니다.
// 두 화면은 새 탭이 아니라 화면 위에 쌓이고, 프로필은 그 위에 쌓였다가 뒤로 가면 고르던 자리로 돌아옵니다.
import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { t as tCore } from '@core/i18n/index.mjs'; // 화면 밖에서 부르는 createGroup 이 지금 언어로 풀어요
import { Avatar, Busy, Empty, ErrorState, Header, Icon, LoadingLine, Skeleton, SlideGroup, errorText, haptic, usePull } from './parts.jsx';
import { SearchField } from './tabParts.jsx';
import { PEOPLE_LIST_MAX, filterPeople, groupDefaultName, peopleSub, splitFavorites } from '@app/lib/people.js';
import { BUILTIN_PRESETS, guideToUpload, linkFieldShown, mineKey, nextGuide, presetCardDesc, presetFill } from '@app/lib/presets.js';
import { GuideField } from './RoomSettings.jsx';
import { roleLabel, roleText, sameStages, spaceStages, stageLabelOf, stageRoles, stagesPayload, stagesProblem } from '@app/lib/stages.js';
import { ROLE_PRESETS } from '@app/lib/format.js';
import { cleanLinks } from '@app/lib/roomLink.js';
import { GUIDE_MAX } from '@app/lib/guideFile.js';
import { pickerSpaceId } from './workspace.js';
import './peoplePickFinal.css';

const NAME_MAX = 80;

export function exactEmail(query) {
  const value = query.trim().toLowerCase();
  return value.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : '';
}

export async function lookupEmailPeople(room, spaceId, query) {
  const email = exactEmail(query);
  if (!email) return [];
  const result = await room.api('GET', `/api/users?q=${encodeURIComponent(email)}&limit=20${spaceId ? `&spaceId=${spaceId}` : ''}`);
  return (result.users || []).filter(user => user.email?.toLowerCase() === email);
}

// 받은 목록이 상한(PEOPLE_LIST_MAX)까지 찼을 때: 검색어로 서버에서 다시 찾아요(받지 못한 사람까지).
async function searchPeople(room, spaceId, query) {
  const result = await room.api('GET', `/api/users?q=${encodeURIComponent(query)}&limit=50${spaceId ? `&spaceId=${spaceId}` : ''}`);
  return result.users || [];
}

export function mergePeople(users, matches) {
  const byId = new Map(users.map(user => [user.id, user]));
  for (const user of matches) byId.set(user.id, user);
  return [...byId.values()];
}


/**
 * 모든 사람과 접속 중인 사람. 늘 공간 번호를 넘깁니다(전체 워크스페이스 포함): 번호가 없으면 서버가 같은 메일 도메인의 사람만 주어,
 * gmail·naver 같은 공개 메일 사용자는 빈 목록을 받습니다(Mac 도 spaceId 를 늘 넘김).
 */
export function usePeople(room, spaceId, query = '') {
  const [users, setUsers] = useState(null);
  const [online, setOnline] = useState(() => new Set());
  const [problem, setProblem] = useState('');
  const [lookup, setLookup] = useState(null);
  const [retry, setRetry] = useState(0);
  const email = exactEmail(query);
  const full = (users?.length || 0) >= PEOPLE_LIST_MAX;
  const term = email || (full ? query.trim() : '');
  const matchingLookup = lookup?.email === term && lookup.spaceId === spaceId && lookup.room === room ? lookup : null;
  useEffect(() => {
    if (!term) return undefined;
    let active = true;
    const timer = setTimeout(() => {
      (email ? lookupEmailPeople(room, spaceId, email) : searchPeople(room, spaceId, term)).then(matches => {
        if (active) setLookup({ room, spaceId, email: term, matches });
      }).catch(error => {
        if (active) setLookup({ room, spaceId, email: term, problem: errorText(error) });
      });
    }, 280);
    return () => { active = false; clearTimeout(timer); };
  }, [term, email, room, spaceId, retry]);

  const load = useCallback(async () => {
    setProblem('');
    try {
      const r = await room.api('GET', `/api/users?q=&limit=${PEOPLE_LIST_MAX}${spaceId ? `&spaceId=${spaceId}` : ''}`);
      setUsers(r.users || []);
    } catch (e) { setProblem(errorText(e)); }
    room.api('GET', `/api/online${spaceId ? `?spaceId=${spaceId}` : ''}`).then((r) => setOnline(new Set((r.users || []).map((u) => u.id)))).catch(() => {});
  }, [room, spaceId]);
  useEffect(() => { setUsers(null); load(); }, [load]);
  // 당겨서 다시 읽기(U-095): 보이던 목록은 그대로 두고 실패는 던져요(앱 맨 위 안내 띠)
  const reload = useCallback(async () => {
    const r = await room.api('GET', `/api/users?q=&limit=${PEOPLE_LIST_MAX}${spaceId ? `&spaceId=${spaceId}` : ''}`);
    setUsers(r.users || []);
    setProblem('');
    room.api('GET', `/api/online${spaceId ? `?spaceId=${spaceId}` : ''}`).then((o) => setOnline(new Set((o.users || []).map((u) => u.id)))).catch(() => {});
  }, [room, spaceId]);
  useEffect(() => {
    const onEvent = (m) => {
      if (m?.type !== 'presence' || !m.userId) return;
      setOnline((cur) => { const next = new Set(cur); if (m.online) next.add(m.userId); else next.delete(m.userId); return next; });
    };
    room.on('event', onEvent);
    return () => room.off('event', onEvent);
  }, [room]);
  const matched = matchingLookup?.matches;
  return {
    users: matched?.length ? mergePeople(users || [], matched) : users,
    online, problem, load, reload,
    lookupPending: !!email && !matchingLookup,
    lookupProblem: email ? matchingLookup?.problem : undefined,
    retryLookup: () => { setLookup(null); setRetry(n => n + 1); },
  };
}

/** 사람 한 줄: 왼쪽 아바타는 따로 누르는 단추(프로필 보기), 나머지를 누르면 고르기·열기. */
const PickRow = memo(function PickRow({ u, isOnline, checked = null, onPick, onProfile, subOf = peopleSub, off = false }) {
  const { t } = useT();
  return (
    <li className="pick-li">
      <button type="button" className="pick-avatar" aria-label={t('nav.people.viewProfileOf', { name: u.name })} onClick={() => { haptic('tap'); onProfile(u); }}>
        <span className="person-avatar">
          <Avatar id={u.id} name={u.name} tone={u.tone} photoV={u.photoV} size="lg" />
          {isOnline ? <span className="presence" aria-hidden="true" /> : null}
        </span>
      </button>
      <button type="button" className="pick-body" disabled={off || undefined} role={checked === null ? undefined : 'checkbox'} aria-checked={checked === null ? undefined : checked}
        aria-label={[u.name, isOnline ? t('room.presence.online') : '', subOf(u, isOnline)].filter(Boolean).join(', ')} onClick={() => { haptic('select'); onPick(u); }}>
        <span className="person-main" aria-hidden="true">
          <span className="person-name">{u.name}</span>
          <span className="person-sub">{subOf(u, isOnline)}</span>
        </span>
        {checked === null ? null : <span className={`check${checked ? ' on' : ''}`} aria-hidden="true">{checked ? <Icon.Check size={14} sw={2.6} /> : null}</span>}
      </button>
    </li>
  );
});

/** 검색 + 즐겨찾기 먼저 + 나머지 가나다 목록 */
// offOf(u): 잠시 고를 수 없는 줄(초대: 이미 채널에 있는지 묻는 중)
export function PickList({ people, query, onQuery, favorites, user, mode, picked = [], onPick, onProfile, boxed = false, subOf = peopleSub, offOf = null }) {
  const { t } = useT();
  const { users, online, problem, load, lookupPending, lookupProblem, retryLookup } = people;
  const { favorites: favRows, others } = useMemo(() => splitFavorites(filterPeople(users, query), favorites, user.id), [users, query, favorites, user.id]);
  const has = new Set(picked.map((p) => p.id));
  const single = mode === 'single'; // 다이렉트 메시지 보내기: 한 사람을 누르면 바로 열리는 목록은 카드 한 장으로 묶어요
  const row = (u) => <PickRow key={u.id} u={u} isOnline={online.has(u.id)} checked={mode === 'multi' ? has.has(u.id) : null} onPick={onPick} onProfile={onProfile} subOf={subOf} off={!!offOf?.(u)} />;
  return (
    <>
      <SearchField value={query} onChange={onQuery} placeholder={t('room.dlg.peoplePh')} autoFocus={mode === 'single'} />
      {/* 그룹 대화 만들기에서는 목록을 상자 안에서만 스크롤해, 아래의 대화 이름·진행 방식·역할이 멀리 밀려나지 않게 합니다(Mac 과 같은 순서). */}
      <div className={boxed ? 'pick-box' : undefined}>
        {problem && !users ? <ErrorState text={problem} onRetry={load} /> : null}
        {!users && !problem ? <Skeleton rows={7} /> : null}
        {users && !favRows.length && !others.length ? (
          lookupPending ? <p className="hint loading-line" role="status"><LoadingLine active text={t('mobile.people.findingEmail')} /></p>
            : lookupProblem ? <ErrorState text={lookupProblem} onRetry={retryLookup} />
              : <Empty icon="People" title={query.trim() ? t('mobile.people.noMatchTitle') : t('mobile.people.noPeopleTitle')}>{query.trim() ? t('mobile.people.noMatchText', { q: query.trim() }) : t('mobile.people.membersOnly')}</Empty>
        ) : null}
        {favRows.length ? <h2 className="list-head fav-head"><Icon.Star size={13} filled /> <span>{t('nav.people.favorites')}</span><b>{favRows.length}</b></h2> : null}
        {favRows.length ? <ul className="rows pick-rows">{favRows.map(row)}</ul> : null}
        {favRows.length && others.length ? <h2 className="list-head"><span>{t('nav.people.everyone')}</span><b>{others.length}</b></h2> : null}
        {others.length && single && !favRows.length ? (
          <div className="pick-card"><h2 className="pick-card-head"><span>{t('mobile.people.canAdd')}</span><b>{others.length}</b></h2><ul className="rows pick-rows">{others.map(row)}</ul></div>
        ) : others.length ? <ul className="rows pick-rows">{others.map(row)}</ul> : null}
        {single && others.length && !favRows.length ? <p className="pick-card-note">{t('mobile.people.membersOnly')}</p> : null}
      </div>
    </>
  );
}

// 다이렉트 메시지 보내기의 두 번째 줄: 직함 · 이메일(없으면 접속 상태)
const dmSub = (u, isOnline) => [u.title, u.email].filter(Boolean).join(' · ') || peopleSub(u, isOnline);

/** 사람을 누르면: 그 사람과의 다이렉트 메시지를 열고(없으면 만들고) 고르던 화면들을 걷어 그 대화로 갑니다. */
export async function startDm(c, u) {
  const s = await c.room.api('POST', '/api/dm', { userId: u.id });
  await c.refreshAll();
  c.openRoom(s.room.id, { fresh: true });
}

/** 고를 담당 역할: 이 방식의 단계에 적힌 역할을 먼저, 그다음 자주 쓰는 역할(Mac 새 그룹 대화 창의 roleOptions 와 같음). */
export const roleOptions = (stages) => [...new Set([...stages.flatMap(stageRoles), ...ROLE_PRESETS])];

/** 내 방식(서버에 저장한 진행 방식) 목록. 읽기 전·실패 때는 null 이고, 내 방식을 모르는 예전 서버(not_found)만 빈 목록으로 둡니다(Mac useMyPresets 와 같음). */
export function useMyPresets(room) {
  const [mine, setMine] = useState(null);
  useEffect(() => {
    let alive = true;
    room.api('GET', '/api/me/stage-presets').then((r) => alive && setMine(Array.isArray(r?.presets) ? r.presets : [])).catch((e) => { if (alive && e?.code === 'not_found') setMine([]); });
    return () => { alive = false; };
  }, [room]);
  return mine;
}

/**
 * [만들기]: 고른 사람 전원을 구성원으로 그룹 대화를 만듭니다(한 명이어도 다이렉트 메시지로 바꾸지 않음). 이름을 비우면 고른 사람 이름을 이어 씁니다.
 * 진행 방식·담당 역할·링크·AI 지침은 Mac 의 새 그룹 대화 창과 같은 요청으로 보냅니다(만든 뒤 지침·링크는 PATCH 로 한 번에 올림).
 * 지침·링크를 올리지 못하면 대화는 그대로 열고 알림 글을 돌려줍니다.
 */
export async function createGroup(c, { picked, title = '', spaceId = null, space = null, description = '', preset = 'discussion', mine = null, link = '', myRole = '', roles = {}, visibility = 'private', aiGuide = null }) {
  const name = (title.trim() || groupDefaultName(picked.map((p) => p.name), 40)).slice(0, NAME_MAX);
  const fill = presetFill(preset, { space, mine }) || presetFill('discussion', { space });
  const feature = fill.kind === 'feature';
  const linkValue = linkFieldShown(preset) ? cleanLinks(link).value : '';
  // 지침: 화면에서 쓴 지침(Mac 새 채널 창의 '목표와 기준 자료'), 없으면 고른 방식의 서식. 내용을 채우지 않은 제목은 빼고 올려요.
  const guide = feature ? guideToUpload(aiGuide ?? fill.guide) : '';
  const s = await c.room.api('POST', '/api/rooms', {
    title: name, description: description.trim(), kind: fill.kind, visibility: visibility === 'public' ? 'public' : 'private', ...(spaceId ? { spaceId } : {}),
    role: roleText(myRole), chosen: false,
    invite: picked.map((p) => ({ userId: p.id, role: roleText(roles[p.id]) })),
    // 공간 기본값과 다를 때만 단계를 실어 보냅니다. flow 는 Mac 처럼 늘 끈 채로 만듭니다(AI·폴더를 고르기 전에 AI가 일을 시작하지 않게).
    ...(feature && !sameStages(fill.stages, spaceStages(space)) ? { stages: stagesPayload(fill.stages) } : {}),
    ...(feature ? { flow: false } : {}),
  });
  let notice = '';
  if (guide || linkValue) {
    try {
      const r = await c.room.api('PATCH', `/api/rooms/${s.room.id}`, { ...(guide ? { aiGuide: guide } : {}), ...(linkValue ? { link: linkValue } : {}) });
      if (linkValue && r?.room?.link === undefined) notice = tCore('nav.app.linkUnsupported');
    } catch { notice = tCore('mobile.people.createPartial'); }
  }
  await c.refreshAll();
  c.openRoom(s.room.id, { fresh: true });
  return notice;
}

const openProfile = (c, u, fromPicker = true) => c.go('profile', { userId: u.id, person: u, fromPicker });

/** 다이렉트 메시지 보내기: 사람을 누르면 바로 열립니다. */
export function DmPick({ c }) {
  const { t } = useT();
  const { room, user, toast } = c;
  const [query, setQuery] = useState('');
  const people = usePeople(room, pickerSpaceId(c.space, c.spaces), query);
  const [busy, setBusy] = useState(false);
  const pull = usePull(people.reload);
  const open = async (u) => {
    if (busy) return;
    setBusy(true);
    try { await startDm(c, u); } catch (e) { toast(errorText(e), 'bad'); setBusy(false); }
  };
  return (
    <div className="screen">
      <Header title={t('nav.search.act.dm')} onBack={c.back} />
      {/* dm-pick: 알림 줄(실패 알림)이 맨 위 찾기 칸을 덮지 않게 그 아래에 띄워요(mobile.css --toast-top) */}
      <div className="scroll list-scroll new-chat dm-pick" aria-busy={busy} {...pull.bind}>
        {pull.indicator}
        <PickList people={people} query={query} onQuery={setQuery} favorites={c.shared.favoritePeople} user={user} mode="single" subOf={dmSub} onPick={open} onProfile={(u) => openProfile(c, u)} />
      </div>
    </div>
  );
}

/** 그룹 대화 만들기: 한 명만 골라도 그룹으로 만듭니다(다이렉트 메시지로 바꾸지 않음). */
export function GroupPick({ c, start = 'people' }) { // start: 처음 단계('people' | 'details', 시험이 ② 단계를 그릴 때)
  const { t } = useT();
  const { room, user, spaces, toast } = c;
  const defaultSpace = spaces.find((s) => s.isDefault) || spaces[0] || null;
  // 처음 워크스페이스는 홈에서 고른 것(전체 워크스페이스면 기본 공간). 워크스페이스가 여럿이면 ① 단계 맨 위에서 바꿀 수 있어요.
  const [spaceId, setSpaceId] = useState(pickerSpaceId(c.space, spaces));
  const [query, setQuery] = useState('');
  const people = usePeople(room, spaceId, query);
  const pull = usePull(people.reload);
  const [picked, setPicked] = useState([]);
  // 두 단계(B4): ① 함께할 사람 고르기 → [다음] ② 채널 이름 + 접힌 '설정 더 보기'(공개 범위·방식·역할·워크스페이스·설명) → [만들기]
  const [step, setStep] = useState(start);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  const mine = useMyPresets(room);
  const [preset, setPreset] = useState('discussion');
  const [link, setLink] = useState('');
  const [myRole, setMyRole] = useState('');
  const [roles, setRoles] = useState({}); // 함께할 사람 번호 → 담당 역할
  const [visibility, setVisibility] = useState('private'); // 공개 범위(기본 비공개: 위에서 고른 사람만 들어와요. Mac 새 채널 창과 같음)
  const space = spaces.find((x) => x.id === spaceId) || defaultSpace;
  const fill = presetFill(preset, { space, mine }) || presetFill('discussion', { space });
  // 목표와 기준 자료(Mac 새 채널 창과 같은 규칙 nextGuide): 방식을 고르면 그 서식으로 채우고, 사람이 고친 지침은 그대로 둬요.
  const [guide, setGuide] = useState({ value: fill.guide ?? '', filled: fill.guide, kept: false });
  const feature = fill.kind === 'feature';
  const options = useMemo(() => roleOptions(fill.stages), [fill.stages]);
  const linkCheck = linkFieldShown(preset) ? cleanLinks(link, t) : { value: '', problem: '' };
  const guideText = guideToUpload(guide.value);
  const guideOver = feature && guideText.length > GUIDE_MAX;
  const guideHint = guide.kept ? t('room.dlg.guideKept') : guide.value.trim() && guideText !== guide.value.trim() ? t('room.dlg.guideTrim') : '';
  const blockReason = linkCheck.problem || (feature && stagesProblem(fill.stages)) || (guideOver ? t('mobile.people.guideTooLong', { max: GUIDE_MAX }) : '');
  const pickPreset = (key) => {
    if (key === preset) return;
    haptic('select');
    setPreset(key);
    const next = presetFill(key, { space, mine });
    if (next) setGuide((g) => { const r = nextGuide({ current: g.value, filled: g.filled, template: next.guide }); return { value: r.guide, filled: r.filled, kept: r.kept }; });
  };
  const toggle = useCallback((u) => setPicked((list) => (list.some((p) => p.id === u.id) ? list.filter((p) => p.id !== u.id) : [...list, u])), []);
  const autoTitle = groupDefaultName(picked.map((p) => p.name), 40);
  const create = async () => {
    setError('');
    try {
      const notice = await createGroup(c, { picked, title, spaceId, space, description, preset, mine, link, myRole, roles, visibility, aiGuide: guide.value });
      if (notice) toast(notice, 'bad');
    } catch (e) { setError(errorText(e)); toast(errorText(e), 'bad'); throw e; }
  };
  if (step === 'people') {
    return (
      <div className="screen">
        <Header title={t('nav.newChannel')} onBack={c.back} />
        <div className="scroll list-scroll new-chat" {...pull.bind}>
          {pull.indicator}
          {/* 워크스페이스는 고를 사람 목록을 정해서 ① 단계 맨 위(바꾸면 고른 사람을 비워요) */}
          {spaces.length > 1 ? (
            <label className="field">
              <span className="field-label">{t('room.dlg.workspace')}</span>
              <select value={spaceId ?? ''} onChange={(e) => { setPicked([]); setSpaceId(Number(e.target.value)); }}>
                {spaces.map((s) => <option key={s.id} value={s.id}>{s.isDefault ? t('nav.allWorkspaces') : s.name}</option>)}
              </select>
            </label>
          ) : null}
          <p className="pick-count" aria-live="polite">{t('mobile.people.picked', { n: picked.length })}</p>
          {picked.length ? (
            <ul className="picked" aria-label={t('room.dlg.pickedPeople')}>
              {picked.map((p) => (
                <li key={p.id}>
                  <button type="button" className="picked-chip" onClick={() => { haptic('select'); toggle(p); }} aria-label={t('room.dlg.removeName', { name: p.name })}>
                    <Avatar id={p.id} name={p.name} tone={p.tone} photoV={p.photoV} size="xs" />
                    <span>{p.name}</span>
                    <Icon.Close size={12} />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <PickList people={people} query={query} onQuery={setQuery} favorites={c.shared.favoritePeople} user={user} mode="multi" picked={picked} onPick={toggle} onProfile={(u) => openProfile(c, u)} boxed />
        </div>
        <div className="dock-action">
          <button type="button" className="btn primary lg wide" onClick={() => { haptic('tap'); setStep('details'); }}>{t('onboarding.next')}</button>
        </div>
      </div>
    );
  }
  return (
    // data-step-back: Android 뒤로 단추도 이 화면의 뒤로(① 사람 고르기로) 가요(MobileApp.jsx backButton)
    <div className="screen" data-step-back>
      <Header title={t('nav.newChannel')} onBack={() => setStep('people')} />
      <div className="scroll list-scroll new-chat">
        <p className="pick-count">{t('mobile.people.picked', { n: picked.length })}</p>
        <label className="field new-chat-title">
          <span className="field-label">{t('room.dlg.channelName')} <small>{t('ui.optional')}</small></span>
          <input value={title} maxLength={NAME_MAX} onChange={(e) => setTitle(e.target.value)} placeholder={autoTitle || t('mobile.people.titleAuto')} />
        </label>
        <details className="more-settings">
          <summary><Icon.Right size={14} />{t('room.dlg.moreSettings')}</summary>
          <div className="more-settings-body">
            <section className="group-opts" aria-label={t('room.dlg.visibility')}>
              <h2 className="field-label">{t('room.dlg.visibility')}</h2>
              <SlideGroup variant="ring" className="preset-cards" role="radiogroup" aria-label={t('room.dlg.visibility')}>
                {['private', 'public'].map((v) => (
                  <button key={v} type="button" role="radio" aria-checked={visibility === v} className={`preset-card${visibility === v ? ' on' : ''}`} onClick={() => { if (v !== visibility) { haptic('select'); setVisibility(v); } }}>
                    <b>{t(v === 'public' ? 'room.dlg.visPublic' : 'room.dlg.visPrivate')}</b>
                    <small>{t(v === 'public' ? 'room.dlg.visPublicDesc' : 'room.dlg.visPrivateDesc')}</small>
                  </button>
                ))}
              </SlideGroup>
            </section>
            <section className="group-opts" aria-label={t('room.dlg.how')}>
              <h2 className="field-label">{t('room.dlg.how')}</h2>
              <SlideGroup variant="ring" className="preset-cards" role="radiogroup" aria-label={t('room.dlg.how')}>
                {[...BUILTIN_PRESETS, ...(mine || []).map((p) => ({ key: mineKey(p.id), name: p.name }))].map((p) => (
                  <button key={p.key} type="button" role="radio" aria-checked={preset === p.key} className={`preset-card${preset === p.key ? ' on' : ''}`} onClick={() => pickPreset(p.key)}>
                    <b>{p.name}</b>
                    <small>{presetCardDesc(p.key, { space, mine })}</small>
                  </button>
                ))}
              </SlideGroup>
              {linkFieldShown(preset) ? (
                <label className="field">
                  <span className="field-label">{t('room.dlg.link')} <small>{t('ui.optional')}</small></span>
                  <input type="url" inputMode="url" autoCapitalize="none" autoCorrect="off" value={link} onChange={(e) => setLink(e.target.value)} placeholder={t('chat.roomLink.placeholder')} />
                  <span className={`field-hint${linkCheck.problem ? ' warn' : ''}`}>{linkCheck.problem || t('chat.roomLink.hint')}</span>
                </label>
              ) : null}
              {feature ? (
                <div className="stage-box">
                  <div className="stage-head">
                    <h2 className="field-label">{t('room.dlg.stages')}</h2>
                  </div>
                  <ol className="stage-list">
                    {fill.stages.map((s, i) => (
                      <li key={`${i}-${s.label}`}><span className="stage-no">{i + 1}</span><span className="stage-name">{stageLabelOf(s, t)}</span>{stageRoles(s).length ? <small>{stageRoles(s).map((r) => roleLabel(r, t)).join(' · ')}</small> : null}</li>
                    ))}
                  </ol>
                  {/* 작업 흐름은 AI·폴더를 고르는 Mac 시작 창에서만 켤 수 있어 폰에는 스위치를 두지 않습니다. */}
                  <p className="field-hint">{t('mobile.people.flowNote')}</p>
                </div>
              ) : null}
              {feature ? (
                <div className="field">
                  <span className="field-label">{t('room.dlg.goalAndMaterials')} <small>{t('ui.optional')}</small></span>
                  <GuideField label="room.dlg.goalAndMaterials" value={guide.value} onChange={(value) => setGuide((g) => ({ ...g, value, kept: false }))} placeholder={t(`room.dlg.guideEx.${['feature', 'issue', 'collaboration'].includes(preset) ? preset : 'feature'}`)} />
                  {guideHint ? <span className="field-hint">{guideHint}</span> : null}
                </div>
              ) : null}
              <div className="field">
                <span className="field-label" id="my-role-label">{t('room.dlg.myRole')} <small>{t('ui.optional')}</small></span>
                <SlideGroup variant="ring" className="role-chips" role="group" aria-labelledby="my-role-label">
                  {options.map((r) => <button key={r} type="button" className={`role-chip${myRole === r ? ' on' : ''}`} aria-pressed={myRole === r} onClick={() => { haptic('select'); setMyRole(myRole === r ? '' : r); }}>{roleLabel(r, t)}</button>)}
                </SlideGroup>
              </div>
              {picked.length ? (
                <div className="field">
                  <span className="field-label">{t('room.dlg.othersRole')} <small>{t('ui.optional')}</small></span>
                  <ul className="role-people">
                    {picked.map((p) => (
                      <li key={p.id}>
                        <Avatar id={p.id} name={p.name} tone={p.tone} photoV={p.photoV} size="xs" />
                        <span className="role-person">{p.name}</span>
                        <select aria-label={t('room.dlg.roleOf', { name: p.name })} value={roles[p.id] || ''} onChange={(e) => setRoles((m) => ({ ...m, [p.id]: e.target.value }))}>
                          <option value="">{t('room.info.notSet')}</option>
                          {options.map((r) => <option key={r} value={r}>{roleLabel(r, t)}</option>)}
                        </select>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </section>
            {spaces.length > 1 ? null : <p className="field-hint">{t('mobile.people.createdIn', { name: defaultSpace?.isDefault ? t('nav.allWorkspaces') : defaultSpace?.name || '' })}</p>}
            <label className="field">
              <span className="field-label">{t('room.dlg.description')} <small>{t('ui.optional')}</small></span>
              <input value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
            </label>
          </div>
        </details>
      </div>
      <div className="dock-action">
        {error ? <p className="inline-error" role="alert">{error}</p> : blockReason ? <p className="inline-error" role="alert">{blockReason}</p> : <p className="dock-hint">{picked.length ? t('mobile.people.dockMany', { n: picked.length }) : title.trim() ? t('mobile.people.dockSolo') : t('mobile.people.dockNone')}</p>}
        <Busy className="btn primary lg wide" disabled={(!picked.length && !title.trim()) || !!blockReason} onClick={create}>{t('room.dlg.create')}</Busy>
      </div>
    </div>
  );
}
