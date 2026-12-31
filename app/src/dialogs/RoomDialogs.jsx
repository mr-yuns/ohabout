import { useRowGuard } from '../lib/rowGuard.js';
import { showError } from '../lib/modal.js';
import { roomKeys } from '../lib/roomNav.js';
import { CHAT_TAB_SHORTCUTS, SESSION_SHORTCUTS } from '../lib/sessionKeys.js';
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { modEnterHandler } from '../lib/submitKey.js';
import { useReread } from '../lib/useReread.js';
import { Avatar, BusyButton, FailRow, Field, Icon, Leave, LoadFail, LoadingText, Modal, RoomTile, SUBMIT_KEY, Seg, Select, Tip } from '../ui.jsx';
import { sentenceLines } from '../lib/lines.js';
import { ROLE_PRESETS } from '../lib/format.js';
import { GUIDE_MAX } from '../lib/guideFile.js';
import { GuideEditor } from '../components/Guide.jsx';
import { roleLabel, roleText, roomStages, sameStages, spaceStages, stageRoles, STAGE_ROLE_MAX, stagesHold, stagesPayload } from '../lib/stages.js';
import { createBlockReason } from '../lib/createBlock.js';
import StageEditor from '../components/StageEditor.jsx';
import { PresetCards, PresetSaveCard, PresetSaveForm, useMyPresets } from '../components/Presets.jsx';
import { linkHint, LinkInput } from '../components/RoomLink.jsx';
import { cleanLinks } from '../lib/roomLink.js';
import { withJoined } from '../lib/browse.js';
import { openProfile } from '../lib/profileCard.js';
import { guideToUpload, guideUntouched, linkFieldShown, mineKey, nextGuide, presetFill } from '../lib/presets.js';
import { startAi } from '../lib/roomAi.js';
import { inviteHistoryNote } from '../lib/historyText.js';
import { visibleInSpace } from '../lib/spaceGroups.js';
import PeoplePicker from '../components/PeoplePicker.jsx';
import InviteLinkForm from './InviteLinkForm.jsx';
import { PEOPLE_LIST_MAX, groupDefaultName } from '../lib/people.js';
import { addEach, inviteLeft, whyText } from '../lib/addEach.js';
import { useT } from '../lib/i18n.jsx';
import { scrollParentOf, usePullRefresh } from '../lib/usePullRefresh.js';
import PullRefresh from '../components/PullRefresh.jsx';
import { failWhy, failure } from '../lib/failure.js';
import { keepPeople } from '../lib/profiles.js';
import { t as tNow } from '../../core/i18n/index.mjs';

const artifactKinds = (t) => ['plan', 'design', 'api', 'handoff', 'other'].map((k) => t(`room.dlg.kind.${k}`));

// 칸 제목 옆 도움말(? 말풍선) 글. 늘 보이던 설명 글을 여기로 옮겼습니다(칸 아래 hint 는 입력 검사·상태처럼 바뀌는 글에만 씀).
// 고를 역할: 이 채널 단계에 적힌 역할을 먼저, 그다음 자주 쓰는 역할(내 AI 메뉴의 역할 칩과 같은 목록)
const roleOptions = (stages) => [...new Set([...stages.flatMap(stageRoles), ...ROLE_PRESETS])];
// 채널 공개 범위 고르기(만들기·설정 창이 같이 씀): 비공개(기본, 초대받은 사람만)·공개(워크스페이스 구성원이 찾아 참여)
export const visibilityOptions = (t) => [
  { value: 'private', label: t('room.dlg.visPrivate'), desc: t('room.dlg.visPrivateDesc') },
  { value: 'public', label: t('room.dlg.visPublic'), desc: t('room.dlg.visPublicDesc') },
];

/**
 * 역할 입력칸: 적으면서 앱 모양의 추천 목록에서 고릅니다(브라우저 기본 목록 대신). 방향키·Enter 로 고르고 Esc 로 목록만 닫습니다.
 * 기본 역할은 보는 사람의 언어로 보이고, 고르면 저장하는 이름(한국어)이 값이 됩니다. 직접 적은 글자는 그대로 값입니다.
 */
export function RoleField({ label, value, onChange, options, disabled = false }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const listId = useId();
  const shown = roleLabel(value, t);
  const q = shown.trim();
  const list = options.filter((o) => o !== value && (!q || o.includes(q) || roleLabel(o, t).includes(q))).slice(0, 8);
  const listShown = open && !disabled && list.length > 0;
  const pick = (o) => { onChange(o); setOpen(false); setHi(-1); };
  // 창 아래쪽의 칸은 목록이 가려지지 않게 위로 열어요
  const box = useRef(null);
  const [up, setUp] = useState(false);
  useLayoutEffect(() => {
    if (!listShown || !box.current) return;
    const at = box.current.getBoundingClientRect();
    const view = scrollParentOf(box.current)?.getBoundingClientRect();
    const need = (box.current.querySelector('.role-combo-list')?.offsetHeight || 0) + 8;
    const below = (view?.bottom ?? window.innerHeight) - at.bottom;
    setUp(below < need && at.top - (view?.top ?? 0) > below);
  }, [listShown, list.length]);
  const onKeyDown = (e) => {
    if (e.key === 'Escape' && listShown) { e.stopPropagation(); setOpen(false); return; }
    if (!list.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHi((h) => Math.min(list.length - 1, h + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
    else if (e.key === 'Enter' && listShown && hi >= 0) { e.preventDefault(); if (e.metaKey) e.stopPropagation(); pick(list[hi]); } // ⌘↵ 도 먼저 고르기만: 고른 역할이 빠진 채 초대되지 않게
  };
  return (
    <div className="role-combo" ref={box}>
      <input type="text" className="input room-role-input" aria-label={label} role="combobox" aria-autocomplete="list" aria-expanded={listShown} aria-controls={listId} disabled={disabled}
        value={shown} maxLength={STAGE_ROLE_MAX} placeholder={t('room.dlg.rolePh')}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={onKeyDown}
        onChange={(e) => { onChange(e.target.value); setOpen(true); setHi(-1); }} />
      {listShown && (
        <Leave as="ul" kind="drop" className={`role-combo-list${up ? ' up' : ''}`} id={listId} role="listbox" aria-label={label}>
          {list.map((o, i) => <li key={o} role="option" aria-selected={i === hi} className={i === hi ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); pick(o); }}>{roleLabel(o, t)}</li>)}
        </Leave>
      )}
    </div>
  );
}

// 채널 설명 칸의 도움말(관리자 열람 고지): t('room.dlg.descHelp')

// 진행 방식마다 AI 지침 칸의 예시
export const guideExample = (t, preset) => t(`room.dlg.guideEx.${['feature', 'issue', 'collaboration'].includes(preset) ? preset : 'feature'}`);

// 채널 설정 스위치를 바꿀 수 없을 때의 말풍선
// (t('room.dlg.contextLocked'))

// 미리 정해 둔 것 가운데 고르거나 직접 적는 칩 묶음
// disabled: 고칠 수 없는 자리(보관된 방의 내 역할 등). 지금 값은 그대로 보이고 누르거나 적을 수 없습니다.
// labelOf: 칩에 보일 글(값은 그대로 저장). 역할 칩은 기본 역할을 보는 사람의 언어로 보입니다(roleLabel).
export function ChipChoice({ value, onChange, presets, placeholder = tNow('room.dlg.typeOwn'), maxLength = 20, disabled = false, labelOf = (p) => p }) {
  useT();
  const custom = !!value && !presets.includes(value);
  const [typing, setTyping] = useState(custom);
  return (
    <div className="chip-choice">
      {presets.map((p) => (
        <button key={p} type="button" className={`choice${value === p ? ' on' : ''}`} aria-pressed={value === p} disabled={disabled} onClick={() => { setTyping(false); onChange(value === p ? '' : p); }}>{labelOf(p)}</button>
      ))}
      {typing
        ? <input className="choice-input on" autoFocus={!custom && !disabled} disabled={disabled} value={custom ? value : ''} maxLength={maxLength} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} onBlur={() => !custom && !value && setTyping(false)} />
        : <button type="button" className="choice dashed" disabled={disabled} onClick={() => { setTyping(true); onChange(''); }}>{placeholder}</button>}
    </div>
  );
}

// 이름·메일·직무로 사람을 찾습니다. spaceId 를 주면 그 공간 구성원 안에서만 찾습니다.
// onPick 을 주면 줄 전체가 고르는 단추예요. 여러 명을 고르는 창은 components/PeoplePicker.jsx.
export function UserSearch({ exclude = [], renderAction = () => null, onPick = null, placeholder = tNow('room.dlg.searchPh'), autoFocus, spaceId, emptyText = tNow('room.dlg.noInvitable') }) {
  const { t } = useT();
  const [q, setQ] = useState('');
  const [result, setResult] = useState(null);
  const read = useReread();
  const input = useRef(null);
  const path = `/api/users?q=${encodeURIComponent(q.trim())}${spaceId ? `&spaceId=${spaceId}` : ''}`;
  useEffect(() => {
    let alive = true;
    const timer = setTimeout(async () => {
      try {
        const r = keepPeople(await window.room.api('GET', path));
        if (alive) setResult({ path, users: r.users });
      } catch (e) {
        if (alive) setResult({ path, error: e || true });
      } finally {
        if (alive) read.done();
      }
    }, 180);
    return () => { alive = false; clearTimeout(timer); };
  }, [path, read.tick]);
  const current = result?.path === path ? result : null;
  const users = current?.users;
  const list = (users || []).filter((u) => !exclude.includes(u.id));
  const row = (u) => {
    const who = <>
      <Avatar id={u.id} name={u.name} />
      <span className="member-text"><span className="member-name">{u.name}</span>{(u.title || u.email) && <span className="member-sub">{[u.title, u.email].filter(Boolean).join(' · ')}</span>}</span>
    </>;
    return (
      <li key={u.id}>
        {onPick ? <button type="button" className="user-pick" onClick={() => onPick(u)}>{who}</button> : who}
        {renderAction(u)}
      </li>
    );
  };
  return (
    <div className="user-search">
      <label className="search-field"><Icon.Search size={16} /><input ref={input} autoFocus={autoFocus} value={q} placeholder={placeholder} onChange={(e) => setQ(e.target.value)} aria-label={t('room.dlg.searchPeople')} /></label>
      {/* 눌러서 다시 읽으면 줄이 사라지므로 검색칸으로 옮겨요(스스로 다시 읽을 때는 포커스를 건드리지 않음) */}
      {current?.error && <FailRow error={current.error} onRetry={() => { if (document.activeElement?.closest('.fail-row')) input.current?.focus(); return read.reread(); }} />}
      <ul className="user-list" aria-busy={!current}>
        {list.map(row)}
        {users && list.length === 0 && <li className="user-empty">{q.trim() ? t('nav.people.noMatch', { q: q.trim() }) : sentenceLines(emptyText)}</li>}
      </ul>
      {users?.length >= 50 && <p className="hint">{sentenceLines(t('room.dlg.tooMany', { n: 50 }))}</p>}
    </div>
  );
}

export function useSubmit(fn) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);
  async function submit(e) {
    e?.preventDefault?.();
    if (running.current) return; // Enter를 연달아 눌러도 한 번만 보냅니다.
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    } finally {
      running.current = false;
    }
  }
  return { busy, error, submit };
}

export function NewRoomDialog({ defaultAi = '', user, online = null, favorites = [], rooms = [], space: viewing, spaces = [], onClose, onCreated }) {
  const { t } = useT();
  // 만들 공간: 처음에는 지금 보는 공간(묶음의 +로 열면 그 공간)이고, 내가 속한 공간 가운데서 바꿀 수 있습니다.
  const [spaceId, setSpaceId] = useState(viewing?.id);
  const space = spaces.find((x) => x.id === spaceId) || viewing;
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [invite, setInvite] = useState([]);
  const [visibility, setVisibility] = useState('private'); // 공개 범위(기본 비공개). 비공개면 위 '함께할 사람'에서 고른 사람만 들어와요.
  const [myRole, setMyRole] = useState('');
  const [guideLoading, setGuideLoading] = useState(false);
  // 진행 방식(lib/presets.js): 고르면 진행 단계·작업 흐름·AI 지침 서식이 채워지고, 그 뒤에도 고칠 수 있습니다. 처음에는 자유 논의.
  // 이슈 처리·내 방식도 서버에는 기능 개발(kind 'feature') 방으로 만듭니다.
  const [mine, setMine, presetsLoad] = useMyPresets();
  const [preset, setPreset] = useState('discussion');
  const [saving, setSaving] = useState(false); // "내 방식으로 저장" 칸을 열었는지
  const first = presetFill('discussion', { space });
  const [base, setBase] = useState(first.stages); // 고른 방식의 단계([기본값으로]가 돌아갈 곳)
  const [stages, setStages] = useState(() => first.stages.map((s) => ({ ...s })));
  const [flow, setFlow] = useState(first.flow); // Preserve the selected template's preference if it is saved as a custom preset.
  const [aiGuide, setAiGuide] = useState(first.guide ?? ''); // 이 방의 AI 지침(기획). 방을 만든 뒤 이어서 올립니다.
  const [filled, setFilled] = useState(first.guide); // 자동으로 채운 서식(사람이 고치지 않았는지 견줌)
  // 이 방의 참고 링크: 자유 논의가 아닌 모든 진행 방식에서 진행 방식 아래에 칸이 보입니다. 방을 만든 뒤 방 열쇠로 잠가 올립니다.
  const [link, setLink] = useState('');
  const kind = preset === 'discussion' ? 'discussion' : 'feature';
  // 서버가 주지 않으면 쓰는 이 공간의 기본값. 이것과 다를 때만 단계를 실어 보냅니다(지금까지와 같음).
  const spaceDefault = spaceStages(space);
  function applyPreset(key, nextSpace = space) {
    const again = !!key && key === preset; // 이미 고른 방식을 다시 누름: 고친 단계·흐름은 그대로 두고 지침만 아래 규칙대로 채움
    setPreset(key);
    const fill = key ? presetFill(key, { space: nextSpace, mine }) : null;
    if (!fill) return;
    if (!again) {
      setBase(fill.stages);
      setStages(fill.stages.map((s) => ({ ...s })));
      setFlow(fill.flow);
    }
    const g = nextGuide({ current: aiGuide, filled, template: fill.guide });
    setAiGuide(g.guide);
    setFilled(g.filled);
  }
  function pickSpace(id) {
    setSpaceId(id);
    setInvite([]); // 초대는 그 공간 구성원만 되므로 공간을 바꾸면 비웁니다.
    // 공간 기본값을 따르는 방식(기능 개발·자유 논의)은 새 공간의 기본값으로 다시 채웁니다. 이슈 처리·내 방식의 단계는 공간과 상관없습니다.
    if (preset === 'feature' || preset === 'discussion') {
      const fill = presetFill(preset, { space: spaces.find((x) => x.id === id) });
      setBase(fill.stages);
      setStages(fill.stages.map((x) => ({ ...x })));
    }
  }
  const stagesChanged = !sameStages(stages, spaceDefault); // 이름·순서·담당 역할
  const stagesEdited = !sameStages(stages, base);
  const stagesError = kind === 'feature' ? stagesHold(stages) : '';
  // 올릴 지침: 내용을 채우지 않은 제목은 빼고, 남은 글이 없으면 올리지 않습니다(빈 틀로 AI가 할 일을 제안하지 않게).
  const guideText = guideToUpload(aiGuide);
  const guideEdited = !guideUntouched(aiGuide, filled); // 사람이 고친 지침(Esc 로 닫히지 않게)
  const linkOn = linkFieldShown(preset);
  const linkCheck = linkOn ? cleanLinks(link, t) : { value: '', problem: '' };
  // 그룹 대화 이름은 비워 두면 고른 사람 이름을 이어 씁니다.
  const autoTitle = groupDefaultName(invite.map((u) => u.name));
  const finalTitle = title.trim() || autoTitle;
  const { busy, error, submit } = useSubmit(async () => {
    const snap = await window.room.api('POST', '/api/rooms', {
      title: finalTitle, description: description.trim(), kind, visibility, spaceId: space?.id, role: roleText(myRole), ai: startAi(defaultAi), invite: invite.map((u) => ({ userId: u.id, role: roleText(u.role) })),
      ...(kind === 'feature' && stagesChanged ? { stages: stagesPayload(stages) } : {}),
      // Creating the channel records shared context. Starting a personal work area is a separate action.
      // 서버는 flow 를 주지 않으면 기능 개발 방을 켠 채로 만들므로 false 를 꼭 실어 보냅니다.
      ...(kind === 'feature' ? { flow: false } : {}),
      // 기본 AI를 아직 고르지 않았으면 방 서버에도 "정했음"을 올리지 않습니다(고른 뒤 방을 열 때 맞추게).
      ...(defaultAi ? {} : { chosen: false }),
    });
    // 새 방은 묻지 않고 기본 AI로 시작합니다. 기본 AI를 이미 골랐으면 이 방의 AI는 정한 것으로 남깁니다(아직 고르지 않았으면 고른 뒤 방을 열 때 맞춤).
    if (defaultAi) await window.room.markAiChosen?.(snap.room.id).catch(() => {});
    const notInvited = await inviteLeft(window.room.api, snap, invite.map((u) => ({ ...u, role: roleText(u.role) })));
    // 지침과 링크는 같은 방 키 버전으로 한 번에 올립니다. 둘을 나눠 보내면 중간 이벤트에서 AI가 한쪽만 보고 계획을 만들 수 있습니다.
    const guide = kind === 'feature' ? guideText : '';
    let guideFailed = '';
    let linkFailed = '';
    if (guide || linkCheck.value) {
      try {
        const patch = { ...(guide ? { aiGuide: guide } : {}), ...(linkCheck.value ? { link: linkCheck.value } : {}) };
        const r = await window.room.api('PATCH', `/api/rooms/${snap.room.id}`, patch);
        if (linkCheck.value && r?.room?.link === undefined) linkFailed = 'unsupported';
      } catch {
        guideFailed = guide;
        linkFailed = linkCheck.value ? 'failed' : '';
      }
    }
    await onCreated(snap, { guideFailed, notInvited, linkFailed, linkDraft: linkFailed === 'failed' ? linkCheck.value : '' });
  });
  // 같은 이름 경고: 지금 고른 워크스페이스에 보이는 채널과 견줍니다(rooms 는 내 모든 채널, 워크스페이스를 바꾸면 그 워크스페이스 기준).
  const same = rooms.find((r) => !r.dm && visibleInSpace(r, space) && String(r.title || '').trim().toLowerCase() === finalTitle.toLowerCase());
  const guideOver = kind === 'feature' && guideText.length > GUIDE_MAX;
  const blockReason = (guideLoading && t('room.dlg.readingDoc')) || createBlockReason({ title: finalTitle, stagesError, guideOver, guideMax: GUIDE_MAX }) || linkCheck.problem;
  // [만들기]의 ⌘↵: 이 창 안(내용 칸·아래 단추)에서 누를 때만, 만들 수 있을 때 만들어요. 위에 뜬 다른 창(내 방식 확인 등)의 ⌘↵ 는 받지 않아요(lib/submitKey.js).
  const onModEnter = modEnterHandler(() => { if (!blockReason && !busy) submit(); });
  const guidePlaceholder = guideExample(t, preset);
  // 처음 모습에서 바꾼 것이 있으면 Esc 로 닫지 않습니다. 만들 때 보내는 값(워크스페이스·내 역할·진행 방식·작업 흐름 포함)을 모두 봅니다.
  const edited = !!(title.trim() || description.trim() || guideEdited || invite.length || stagesEdited || link.trim()
    || myRole.trim() || flow !== first.flow || spaceId !== viewing?.id || preset !== 'discussion' || visibility !== 'private');

  // 꺼진 [만들기]에는 까닭 말풍선(이름을 아직 안 적었을 때도)
  const createBtn = (why) => <BusyButton className="btn primary" busy={busy} busyText={t('room.dlg.creating')} disabled={!!blockReason} aria-describedby={why} onClick={submit} {...(blockReason ? {} : SUBMIT_KEY)}>{t('room.dlg.create')}</BusyButton>;
  return (
    <Modal lockOutside lockEscape={edited} size="pick-dialog" title={t('room.dlg.newTitle')} onClose={onClose} foot={(cancel) => (
      <div className="modal-keys" onKeyDown={onModEnter}>
        {/* 만들 수 없는 이유는 마우스를 올리지 않아도 단추 바로 옆에 한 줄로 늘 보여요(MX-004·006, U-036) */}
        {blockReason && !busy && <span className={String(finalTitle || '').trim() ? 'foot-reason foot-why' : 'sr-only'} id="room-new-why" role="status">{blockReason}</span>}
        <button className="btn text" onClick={cancel}>{t('common.cancel')}</button>
        {blockReason ? <Tip text={blockReason}>{createBtn}</Tip> : createBtn()}
      </div>
    )}>
      <div className="modal-keys" onKeyDown={onModEnter}>
      {/* 이름은 사람을 고르지 않았을 때만 꼭 적어야 해요(고르면 이름을 이어 써요). 꼭 적을 때는 '(필수)' 표시(U-036, 규칙은 그대로).
          첫 칸이라 Enter 는 바로 만들지 않고 다음 칸(함께할 사람)으로 가요. 만들기는 ⌘↵ 나 [만들기]. */}
      <Field label={invite.length > 0 ? t('room.dlg.channelName') : <>{t('room.dlg.channelName')}<span className="optional">{t('room.dlg.required')}</span></>} htmlFor="room-title" optional={invite.length > 0}>
        <input id="room-title" className="input" autoFocus value={title} maxLength={80} placeholder={autoTitle || t('room.dlg.nameEx')} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) e.currentTarget.closest('.modal-keys').querySelector('.pick input')?.focus(); }} />
        {same && finalTitle && <span className="hint warn">{t('room.dlg.sameName')}</span>}
      </Field>
      <Field label={t('room.dlg.withWho')} optional aside={<span className="hint" aria-live="polite">{invite.length ? t('room.dlg.pickedCount', { n: invite.length }) : ''}</span>}>
        {/* 고른 사람 칩 줄은 목록 아래: 고를 때마다 찾기 칸·목록이 밀려 내려가지 않게(다이렉트 메시지 창과 찾기 칸 자리가 같음) */}
        <PeoplePicker compact mode="multi" user={user} spaceId={space?.id} online={online} favorites={favorites} selected={invite.map((u) => u.id)} placeholder={t('room.dlg.peoplePh')}
          onToggle={(u) => setInvite((rows) => (rows.some((row) => row.id === u.id) ? rows.filter((row) => row.id !== u.id) : [...rows, { id: u.id, name: u.name, role: '' }]))} />
        {invite.length > 0 && (
          <ul className="pick-chips" aria-label={t('room.dlg.pickedPeople')}>
            {invite.map((u) => (
              <li key={u.id} className="person-chip"><Avatar id={u.id} name={u.name} size="xs" /><span>{u.name}</span>
                <button type="button" aria-label={t('room.dlg.removeName', { name: u.name })} onClick={() => setInvite((rows) => rows.filter((row) => row.id !== u.id))}><Icon.Close size={12} /></button></li>
            ))}
          </ul>
        )}
      </Field>
      <Field label={t('room.dlg.visibility')}>
        <Seg cols={2} aria-label={t('room.dlg.visibility')} value={visibility} onChange={setVisibility} options={visibilityOptions(t)} />
      </Field>
      {/* 그룹 대화의 진행 방식·진행 단계·담당 역할은 늘 펼쳐 보여요(그룹 대화를 열 때 고르는 것). 워크스페이스·설명·AI 지침만 더 보기에 둡니다. */}
      <Field label={t('room.dlg.how')}>
        <PresetCards value={preset} onPick={(key) => applyPreset(key)} mine={mine} onMine={setMine} load={presetsLoad} space={space} current={{ stages, flow, guide: aiGuide }} canOverwrite={kind === 'feature'}
          aside={kind === 'feature' && <PresetSaveCard open={saving} mine={mine} onClick={() => setSaving((v) => !v)} />} />
        {kind === 'feature' && saving && (
          <PresetSaveForm mine={mine} stages={stages} flow={flow} guide={aiGuide} onClose={() => setSaving(false)} onSaved={(p) => { setMine([...(mine || []), p]); setPreset(mineKey(p.id)); }} />
        )}
      </Field>
      {kind === 'feature' && (
        <Field label={t('room.dlg.goalAndMaterials')} htmlFor="room-guide" optional>
          <GuideEditor id="room-guide" onLoadingChange={setGuideLoading} value={aiGuide} onChange={setAiGuide} placeholder={guidePlaceholder} />
        </Field>
      )}
      {linkOn && (
        <Field label={t('room.dlg.link')} htmlFor="room-link" optional help={linkHint()}>
          <LinkInput id="room-link" value={link} onChange={setLink} />
        </Field>
      )}
      {kind === 'feature' && (
        <details className="more-settings">
          <summary>{t('room.dlg.stages')}</summary>
          <StageEditor key={preset} value={stages} onChange={setStages} defaults={base} />
        </details>
      )}
      <Field label={t('room.dlg.myRole')} optional>
        <ChipChoice value={myRole} onChange={setMyRole} presets={roleOptions(stages)} maxLength={STAGE_ROLE_MAX} labelOf={(r) => roleLabel(r, t)} />
      </Field>
      {invite.length > 0 && (
        <Field label={t('room.dlg.othersRole')} optional>
          <ul className="room-invitees">
            {invite.map((u) => <li key={u.id}>
              <Avatar id={u.id} name={u.name} size="sm" /><span className="member-name">{u.name}</span>
              <RoleField options={roleOptions(stages)} label={t('room.dlg.roleOf', { name: u.name })} value={u.role || ''} onChange={(role) => setInvite((rows) => rows.map((row) => row.id === u.id ? { ...row, role } : row))} />
            </li>)}
          </ul>
        </Field>
      )}
      <details className="more-settings">
        <summary>{t('room.dlg.moreSettings')}</summary>
        <div className="more-settings-body">
          {spaces.length > 1 && (
            <Field label={t('room.dlg.workspace')} htmlFor="room-space">
              <Select id="room-space" value={space?.id} onChange={pickSpace} icon={<Icon.Layers size={14} />} options={spaces.map((x) => ({ value: x.id, label: x.isDefault ? t('nav.allWorkspaces') : x.name }))} />
            </Field>
          )}
          <Field label={t('room.dlg.description')} htmlFor="room-desc" optional help={t('room.dlg.descHelp')}>
            <input id="room-desc" className="input" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
          </Field>

        </div>
      </details>
      {error && <div ref={showError} className="error-text" role="alert">{sentenceLines(error)}</div>}
      </div>
    </Modal>
  );
}

export function InviteDialog({ snap, user = {}, online = null, favorites = [], owner = '', onClose }) {
  const { t } = useT();
  const [mode, setMode] = useState('people');
  const [picked, setPicked] = useState([]); // [{ id, name, role }]. 검색을 바꾸거나 [초대 링크]에 갔다 와도 남아요
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false); // Enter·⌘↵ 를 이어서 눌러도 한 번만
  const here = useRef(false); // 보내는 동안 다른 곳으로 가서 창이 사라졌으면, 그 뒤에 연 창을 닫지 않아요
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const peopleBox = useRef(null);
  // 이미 채널에 있는 사람: 핵심 구성원만 받은 방(members=lite)은 찾은 사람 가운데 모르는 사람만 ids= 로 물어요(100명씩, 한 번만).
  // 묻는 답이 오기 전에는 그 줄을 고를 수 없어요(pending, 폰 초대와 같음). 묻지 못했으면 고를 수 있게 두고(서버가 이미 구성원이면 받지 않음), 작은 방·옛 서버는 구성원 줄 그대로예요.
  const [known, setKnown] = useState(() => new Set(snap.members.map((m) => m.userId)));
  const [checked, setChecked] = useState(() => new Set());
  const asked = useRef(new Set());
  const isIn = (u) => known.has(u.id);
  const pending = (u) => !!snap.membersLite && !known.has(u.id) && !checked.has(u.id);
  const [found, setFound] = useState([]);
  const allIn = found.length > 0 && found.length < PEOPLE_LIST_MAX && found.every(isIn); // 부를 사람이 모두 이미 있으면 누를 수 없는 [사람 초대]를 두지 않아요
  const checkUsers = async (users) => {
    setFound(users);
    if (!snap.membersLite) return;
    const ask = users.map((u) => u.id).filter((id) => !known.has(id) && !asked.current.has(id));
    for (let i = 0; i < ask.length; i += 100) {
      const part = ask.slice(i, i + 100);
      part.forEach((id) => asked.current.add(id));
      try {
        const r = await window.room.api('GET', `/api/rooms/${snap.room.id}/members?ids=${part.join(',')}`);
        const inside = (r?.members || []).map((m) => m.userId);
        if (inside.length) setKnown((k) => new Set([...k, ...inside]));
      } catch { part.forEach((id) => asked.current.delete(id)); }
      setChecked((c) => new Set([...c, ...part]));
    }
  };
  const toggle = (u) => {
    if (running.current) return;
    setError('');
    setPicked((rows) => (rows.some((row) => row.id === u.id) ? rows.filter((row) => row.id !== u.id) : [...rows, { id: u.id, name: u.name, role: '' }]));
  };
  // 모두 초대했으면 닫아요(채널에 들어온 줄이 보임). 일부만 됐으면 안 된 사람만 고른 채로 남겨요.
  async function invite() {
    if (running.current || !picked.length) return;
    running.current = true;
    setBusy(true);
    setError('');
    const { left, why } = await addEach(picked, (u) => window.room.api('POST', `/api/rooms/${snap.room.id}/members`, { userId: u.id, role: roleText(u.role) }));
    running.current = false;
    if (!here.current) return;
    if (!left.length) { onClose(); return; }
    setKnown((k) => new Set([...k, ...picked.filter((u) => !left.includes(u)).map((u) => u.id)]));
    setPicked(left);
    setError(whyText({ left, why }));
    setBusy(false);
  }
  const onModEnter = modEnterHandler(invite);
  return (
    // 사람을 골라 둔 채 닫으면 새 채널 창처럼 물어요. 고르지 않았으면 칸 비교(초대 링크에 쓰던 이메일)로 봐요.
    <Modal size="pick-dialog" title={t('room.dlg.invite')} desc={inviteHistoryNote(snap.room) || undefined} dirty={picked.length > 0 || undefined} onClose={busy ? undefined : onClose} foot={(cancel) => (mode === 'people' && !(allIn && !picked.length) ? (
      <div className="modal-keys" onKeyDown={onModEnter}>
        <button type="button" className="btn text" disabled={busy} onClick={cancel}>{t('common.cancel')}</button>
        <BusyButton className="btn primary" busy={busy} disabled={!picked.length} why={t('common.need.person')} onClick={invite} {...SUBMIT_KEY}>{picked.length ? t('room.dlg.inviteN', { n: picked.length }) : t('room.dlg.inviteBtn')}</BusyButton>
      </div>
    ) : <button type="button" className="btn" onClick={cancel}>{t('common.close')}</button>)}>
      {/* 초대 방식은 보기만 바꿉니다(바꿔도 닫을 때 묻지 않음). 사람 검색어도 쓴 내용이 아닙니다(lib/modal.js 의 scratchField). */}
      <Seg scratch aria-label={t('room.dlg.inviteMode')} value={mode} onChange={setMode} options={[
        { value: 'people', label: t('room.dlg.modePeople') },
        { value: 'link', label: t('room.dlg.modeLink') },
      ]} />
      <div className="invite-people" ref={peopleBox} hidden={mode !== 'people'} onKeyDown={onModEnter}>
        <PeoplePicker autoFocus mode="multi" user={user} spaceId={snap.room.spaceId} online={online} favorites={favorites} selected={picked.map((u) => u.id)} placeholder={t('room.dlg.peoplePh')}
          onToggle={toggle} onUsers={checkUsers} inside={isIn} checking={pending} emptyText={t('room.dlg.noInvitable')}
          insideEmpty={<span className="invite-all-in">{sentenceLines(t('room.dlg.allIn'))}<button type="button" className="btn sm" onClick={() => setMode('link')}>{t('room.dlg.modeLink')}</button></span>} />
        {error && <div ref={showError} className="error-text" role="alert">{sentenceLines(error)}</div>}
        {picked.length > 0 && (
          <ul className="room-invitees" aria-label={t('room.dlg.pickedPeople')}>
            {picked.map((u) => <li key={u.id}>
              <Avatar id={u.id} name={u.name} size="sm" /><span className="member-name">{u.name}</span>
              <RoleField options={roleOptions(roomStages(snap.room))} label={t('room.dlg.roleOf', { name: u.name })} value={u.role} disabled={busy} onChange={(role) => setPicked((rows) => rows.map((row) => (row.id === u.id ? { ...row, role } : row)))} />
              <button type="button" className="icon-btn" disabled={busy} aria-label={t('room.dlg.removeName', { name: u.name })} onClick={() => { toggle(u); peopleBox.current?.querySelector('.pick input')?.focus({ preventScroll: true }); }}><Icon.Close size={14} /></button>
            </li>)}
          </ul>
        )}
      </div>
      <div hidden={mode !== 'link'}>
        <InviteLinkForm key={snap.room.id} roomId={snap.room.id} active={mode === 'link'} owner={owner} from={user.name} title={snap.room.title} />
      </div>
    </Modal>
  );
}

export function ArtifactDialog({ roomId, current, onClose }) {
  const { t } = useT();
  const kinds = artifactKinds(t);
  const [kind, setKind] = useState(current?.kind || kinds[0]);
  const [title, setTitle] = useState(current?.title || '');
  const [url, setUrl] = useState(current?.url || '');
  const [ref, setRef] = useState(current?.ref || '');
  const [status, setStatus] = useState(current?.status || 'draft');
  const { busy, error, submit } = useSubmit(async () => {
    await window.room.api('POST', `/api/rooms/${roomId}/artifacts`, { id: current?.id, kind: kind.trim() || t('room.dlg.kind.other'), title: title.trim(), url: url.trim(), ref: ref.trim(), status });
    onClose();
  });
  return (
    <Modal lockOutside lockEscape={!!(title.trim() !== (current?.title || '') || url.trim() !== (current?.url || '') || ref.trim() !== (current?.ref || ''))} title={current ? t('room.dlg.artEdit') : t('room.dlg.artAdd')} onClose={onClose} foot={(cancel) => (
      <>
        <button className="btn text" onClick={cancel}>{t('common.cancel')}</button>
        <BusyButton className="btn primary" busy={busy} busyText={t('room.dlg.saving')} disabled={!title.trim()} why={t('common.need.name')} onClick={submit}>{t('common.save')}</BusyButton>
      </>
    )}>
      {/* 대부분 링크를 붙이려고 여니 링크가 먼저예요(DM-136) */}
      <Field label={t('room.dlg.link')} htmlFor="a-url" optional><input id="a-url" className="input mono" autoFocus value={url} placeholder="https://" onChange={(e) => setUrl(e.target.value)} /></Field>
      <Field label={t('room.dlg.artName')} htmlFor="a-title"><input id="a-title" className="input" value={title} maxLength={120} placeholder={t('room.dlg.artNameEx')} onChange={(e) => setTitle(e.target.value)} /></Field>
      <Field label={t('room.dlg.type')}><ChipChoice value={kind} onChange={setKind} presets={kinds} maxLength={30} /></Field>
      <div className="field-row">
        <Field label={t('room.dlg.artVersion')} htmlFor="a-ref" optional><input id="a-ref" className="input" value={ref} maxLength={60} placeholder={t('room.dlg.artVersionEx')} onChange={(e) => setRef(e.target.value)} /></Field>
        <Field label={t('room.dlg.artStatus')}>
          <Seg cols={2} value={status} onChange={setStatus} options={[{ value: 'draft', label: t('room.info.draft') }, { value: 'confirmed', label: t('room.info.confirmed') }]} />
        </Field>
      </div>
      {error && <div ref={showError} className="error-text" role="alert">{sentenceLines(error)}</div>}
    </Modal>
  );
}

export function RedraftDialog({ onClose, onSend, updatedQuestion }) {
  const { t } = useT();
  const [note, setNote] = useState(updatedQuestion ? t('room.dlg.redraftNote') : '');
  const ref = useRef(null);
  const { busy, error, submit } = useSubmit(() => onSend(note.trim()));
  return (
    <Modal lockOutside lockEscape={!!note.trim() && !updatedQuestion} title={t('room.dlg.redraftTitle')} desc={t('room.dlg.redraftDesc')} size="sm" onClose={onClose} foot={(cancel) => (
      <>
        <button className="btn text" onClick={cancel}>{t('common.cancel')}</button>
        <BusyButton className="btn primary" busy={busy} busyText={t('room.dlg.requesting')} disabled={!note.trim()} why={t('common.need.text')} onClick={submit}>{t('room.dlg.request')}</BusyButton>
      </>
    )}>
      <textarea ref={ref} className="input area" autoFocus value={note} placeholder={t('room.dlg.redraftEx')} onChange={(e) => setNote(e.target.value)} />
      {error && <div ref={showError} className="error-text" role="alert">{sentenceLines(error)}</div>}
    </Modal>
  );
}

// 문구 안의 <br/>·<code>…</code> 만 그려요(그 밖의 글은 그대로 글자로).
const markup = (text) => text.split(/(<br\/>|<code>.*?<\/code>)/).map((part, i) => (part === '<br/>' ? <br key={i} /> : part.startsWith('<code>') ? <code key={i}>{part.slice(6, -7)}</code> : part));

// 단축키와 쓰는 법(도움말 메뉴, ⌘/)
export function HelpDialog({ onClose }) {
  const { t } = useT();
  const k = (key) => t(`room.dlg.help.key.${key}`);
  // 하는 일별로 묶어요(28개가 섞여 있어 처음부터 다 읽어야 했어요, DM-56). 메뉴 막대에 있는 단축키도 모두(MA2-05).
  const inChat = new Set(CHAT_TAB_SHORTCUTS.map(([key]) => key));
  const groups = [
    ['go', [['⌘K', k('search')], ...roomKeys(), ['⌘⇧H', k('agents')], ['⌘⇧B', k('serviceBots')], ['⌘⇧M', k('tools')], ['⌘N', k('newChannel')], ['⌘⇧N', k('newTask')], ['⌘,', k('settings')]]],
    ['write', [['Enter', k('send')], ['Shift + Enter', k('newline')], ['@', k('mention')], ['@ → Shift + Enter', k('askThem')],
      ['/질문 · /q · /ask', k('ask')], // hangul-ok: the typed command itself
      ['/판정 · /decide', k('decide')], // hangul-ok: the typed command itself
      ['⌘V', k('paste')], ['Esc', k('esc')]]],
    ['tabs', [...CHAT_TAB_SHORTCUTS, ['⌘⇧W', k('closeWindow')]]],
    ['view', [['⌘\\', k('sidebar')], ['⌘I', k('info')], ['⌘J', k('workspace')], ['⌘⌥B', k('review')], ['⌘− / ⌘+', k('fontSize')], ['⌘0', k('fontReset')], ['⌘⇧L', k('theme')], ['⌘R', k('refresh')]]],
    ['agent', SESSION_SHORTCUTS.filter(([key]) => !inChat.has(key) && key !== '⌘⌥B')], // 에이전트 작업에만 있는 것
  ];
  const note = (key) => sentenceLines(t(`room.dlg.help.${key}`));
  return (
    <Modal title={t('room.dlg.help.title')} size="lg" onClose={onClose}>
      {groups.map(([id, keys]) => (
        <section className="help-group" key={id}>
          <h3>{t(`room.dlg.help.group.${id}`)}</h3>
          <ul className="help-keys">{keys.map(([key, d]) => <li key={key}><span className="help-key"><kbd>{key}</kbd></span><span>{d}</span></li>)}</ul>
        </section>
      ))}
      <div className="help-notes">
        <p><b>{t('room.dlg.help.h.ask')}</b> {note('ask')}</p>
        <p><b>{t('room.dlg.help.h.short')}</b> {markup(t('room.dlg.help.short'))}</p>
        <p><b>{t('room.dlg.help.h.mention')}</b> {note('mention')}</p>
        <p><b>{t('room.dlg.help.h.attach')}</b> {note('attach')}</p>
        <p><b>{t('room.dlg.help.h.work')}</b> {note('work')}</p>
        <p><b>{t('room.dlg.help.h.perm')}</b> {note('perm')}</p>
        <p><b>{t('room.dlg.help.h.hop')}</b> {note('hop')}</p>
      </div>
    </Modal>
  );
}

// 다이렉트 메시지 보내기: 사람을 골라 둘만의 대화를 엽니다. 이미 있는 대화면 그 대화로 갑니다.
// 한 번 누르면 고르기만 하고, 두 번 누르거나 Enter(또는 [대화하기])로 열어요. 즐겨찾기한 사람이 맨 위에 보입니다.
// admins: 관리자에게 부탁할 때. true 면 앱 관리자, 번호들이면 그 사람들(회사 관리자)만 보여요.
export function DmDialog({ user, online, space, favorites = [], admins = false, onClose, onPick }) {
  const { t } = useT();
  const [chosen, setChosen] = useState(null);
  const open = (u) => u && onPick(u.id);
  return (
    // 그룹 채팅 만들기와 같은 창 너비(pick-dialog 560)·같은 사람 고르기 칸(같은 Field 라벨 아래 PeoplePicker): 두 창의 머리·찾기 칸·사람 줄 자리가 같아요.
    <Modal size="pick-dialog" title={t(admins ? 'room.dlg.dmAdmin' : 'room.dlg.dmTitle')} dirty={false} onClose={onClose} foot={(
      <>
        <button type="button" className="btn text" onClick={onClose}>{t('common.cancel')}</button>
        <BusyButton className="btn primary" disabled={!chosen} why={t('common.need.person')} onClick={() => { open(chosen); }}>{t('room.dlg.dmChat')}</BusyButton>
      </>
    )}>
      <Field label={t('room.dlg.withWho')}>
        <PeoplePicker autoFocus mode="single" admins={admins} user={user} spaceId={admins ? undefined : space?.id} online={online} favorites={favorites} selected={chosen ? [chosen.id] : []}
          placeholder={t('room.dlg.peoplePh')} onSelect={setChosen} onOpen={open} />
      </Field>
    </Modal>
  );
}


// 채널 둘러보기: 고른 워크스페이스의 공개 채널 가운데 아직 참여하지 않은 것(서버가 비공개 채널은 주지 않음).
// [참여]를 누르면 바로 구성원이 되고, 그 줄이 [열기]로 바뀌어요. 메시지는 구성원이 승인하면 보여요(그 사이 입력칸이 기다리는 중으로 보임).
export function BrowseChannelsDialog({ space: viewing, spaces = [], onClose, onJoined, onOpen }) {
  const { t } = useT();
  const [spaceId, setSpaceId] = useState(viewing?.id ?? spaces.find((x) => x.isDefault)?.id ?? spaces[0]?.id);
  const [q, setQ] = useState('');
  const [result, setResult] = useState(null);
  const read = useReread();
  const [joined, setJoined] = useState([]);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!spaceId) return undefined;
    let alive = true;
    if (!read.again.current) setResult(null);
    window.room.api('GET', `/api/spaces/${spaceId}/public-rooms`)
      .then((r) => alive && setResult({ rooms: r.rooms || [] }), (e) => alive && setResult(e?.code === 'not_found' ? { old: true } : { error: failure(e) })) // 이 경로가 없는 예전 서버
      .finally(() => alive && read.done());
    return () => { alive = false; };
  }, [spaceId, read.tick]);
  // 목록 맨 위에서 위로 더 당기면 다시 읽어요(U-028). 보이던 목록은 그대로 두고, 실패하면 짧은 알림 줄로 알리고 조용히 다시 읽어요.
  const listRef = useRef(null);
  const guard = useRowGuard(result?.rooms ? `${result.rooms.map((r) => r.id).join(' ')}/${joined.join(' ')}` : null); // [참여]를 이어 눌러 같은 자리에 나온 [열기]까지 누르지 않게
  const pull = usePullRefresh(async () => {
    const r = await window.room.api('GET', `/api/spaces/${spaceId}/public-rooms`);
    setResult({ rooms: r.rooms || [] });
  }, { scrollRef: listRef, staleMs: 0, disabled: !spaceId || !result?.rooms });
  const needle = q.trim().toLowerCase();
  const list = (result?.rooms || []).filter((r) => !needle || `${r.title} ${r.description || ''}`.toLowerCase().includes(needle));
  async function join(r) {
    setError('');
    try {
      const out = await window.room.api('POST', `/api/rooms/${r.id}/join-public`, {});
      setResult((was) => withJoined(was, r.id, out));
      setJoined((ids) => [...ids, r.id]);
      await onJoined?.(r.id);
    } catch (e) {
      setError(e.message);
    }
  }
  return (
    <Modal size="pick-dialog" title={t('room.browse.title')} onClose={onClose}>
      {spaces.length > 1 && (
        <Field label={t('room.browse.workspace')} htmlFor="browse-space">
          <Select id="browse-space" value={spaceId} onChange={setSpaceId} icon={<Icon.Layers size={14} />} options={spaces.map((x) => ({ value: x.id, label: x.isDefault ? t('nav.allWorkspaces') : x.name }))} />
        </Field>
      )}
      <div className="user-search">
        <label className="search-field"><Icon.Search size={16} /><input autoFocus value={q} placeholder={t('room.browse.searchPh')} onChange={(e) => setQ(e.target.value)} aria-label={t('room.browse.search')} /></label>
        {result?.error && <LoadFail error={result.error} why={failWhy(t, result.error)} onRetry={read.reread} />}
        <PullRefresh pull={pull} />
        <ul ref={listRef} className="user-list browse-list" aria-busy={!result} {...guard}>
          {list.map((r) => (
            <li key={r.id}>
              <RoomTile id={r.id} title={r.title} size={28} />
              <span className="member-text">
                <span className="member-name">{r.title}</span>
                <span className="member-sub">{[t('room.browse.members', { n: r.memberCount }), r.description].filter(Boolean).join(' · ')}</span>
              </span>
              {joined.includes(r.id)
                ? <button type="button" className="btn sm" onClick={() => onOpen(r.id)}>{t('room.browse.open')}</button>
                : <BusyButton className="btn sm accent" aria-label={t('room.browse.joinName', { name: r.title })} onClick={() => join(r)}>{t('room.browse.join')}</BusyButton>}
            </li>
          ))}
          {!result && <li className="user-empty" role="status"><LoadingText /></li>}
          {result?.old && <li className="user-empty" role="status">{t('room.browse.serverOld')}</li>}
          {result?.rooms && list.length === 0 && (
            <li className="user-empty">{needle ? t('nav.group.channel.noMatch', { q: q.trim() }) : t('room.browse.empty')}</li>
          )}
        </ul>
      </div>
      {error && <div ref={showError} className="error-text" role="alert">{sentenceLines(error)}</div>}
    </Modal>
  );
}
