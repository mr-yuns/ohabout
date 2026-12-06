import { ROOM_KEYS } from '../lib/roomNav.js';
import { CHAT_TAB_SHORTCUTS } from '../lib/sessionKeys.js';
import React, { useEffect, useId, useRef, useState } from 'react';
import { Avatar, BusyButton, ErrorLine, Field, Icon, IconButton, Kbd, Modal, Seg, Select, Toggle } from '../ui.jsx';
import { sentenceLines } from '../lib/lines.js';
import { ROLE_PRESETS } from '../lib/format.js';
import { GUIDE_MAX } from '../lib/guideFile.js';
import { GuideEditor } from '../components/Guide.jsx';
import { roleText, roomStages, sameStages, spaceStages, stageRoles, STAGE_ROLE_MAX, stagesPayload, stagesProblem } from '../lib/stages.js';
import { createBlockReason } from '../lib/createBlock.js';
import StageEditor from '../components/StageEditor.jsx';
import { FlowSwitch } from '../components/FlowPanel.jsx';
import { PRESETS_LOAD_FAILED, PresetCards, PresetSaveButton, PresetSaveCard, PresetSaveForm, useMyPresets } from '../components/Presets.jsx';
import { LINK_HINT, LinkInput } from '../components/RoomLink.jsx';
import { cleanLinks } from '../lib/roomLink.js';
import { openProfile } from '../lib/profileCard.js';
import { baseChanged, baseField, fieldChanged, followField, openField, syncField } from '../lib/lockedField.js';
import { guideToUpload, guideUntouched, linkFieldShown, mineKey, nextGuide, presetFill } from '../lib/presets.js';
import { startAi } from '../lib/roomAi.js';
import { inviteHistoryNote } from '../lib/historyText.js';
import { visibleInSpace } from '../lib/spaceGroups.js';
import PeoplePicker from '../components/PeoplePicker.jsx';
import InviteLinkForm from './InviteLinkForm.jsx';
import { groupDefaultName } from '../lib/people.js';

const ARTIFACT_KINDS = ['기획 문서', '디자인 시안', 'API 문서', '전달 문서', '기타'];

// 칸 제목 옆 도움말(? 말풍선) 글. 늘 보이던 설명 글을 여기로 옮겼습니다(칸 아래 hint 는 입력 검사·상태처럼 바뀌는 글에만 씀).
// 고를 역할: 이 채널 단계에 적힌 역할을 먼저, 그다음 자주 쓰는 역할(내 AI 메뉴의 역할 칩과 같은 목록)
const roleOptions = (stages) => [...new Set([...stages.flatMap(stageRoles), ...ROLE_PRESETS])];

/**
 * 역할 입력칸: 적으면서 앱 모양의 추천 목록에서 고릅니다(브라우저 기본 목록 대신). 방향키·Enter 로 고르고 Esc 로 목록만 닫습니다.
 */
function RoleField({ label, value, onChange, options, disabled = false }) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const listId = useId();
  const q = value.trim();
  const list = options.filter((o) => o !== value && (!q || o.includes(q))).slice(0, 8);
  const shown = open && !disabled && list.length > 0;
  const pick = (o) => { onChange(o); setOpen(false); setHi(-1); };
  const onKeyDown = (e) => {
    if (e.key === 'Escape' && shown) { e.stopPropagation(); setOpen(false); return; }
    if (!list.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setHi((h) => Math.min(list.length - 1, h + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
    else if (e.key === 'Enter' && shown && hi >= 0) { e.preventDefault(); pick(list[hi]); }
  };
  return (
    <div className="role-combo">
      <input type="text" className="input room-role-input" aria-label={label} role="combobox" aria-autocomplete="list" aria-expanded={shown} aria-controls={listId} disabled={disabled}
        value={value} maxLength={STAGE_ROLE_MAX} placeholder="역할 (선택)"
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={onKeyDown}
        onChange={(e) => { onChange(e.target.value); setOpen(true); setHi(-1); }} />
      {shown && (
        <ul className="role-combo-list" id={listId} role="listbox" aria-label={label}>
          {list.map((o, i) => <li key={o} role="option" aria-selected={i === hi} className={i === hi ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); pick(o); }}>{o}</li>)}
        </ul>
      )}
    </div>
  );
}

// 채널 설명 칸의 도움말(관리자 열람 고지)
const DESC_HELP = '서버 관리자도 볼 수 있어요.';

// 진행 방식마다 AI 지침 칸의 예시
const GUIDE_PLACEHOLDER = {
  feature: '예: 주문 취소 사유를 다섯 가지로 줄여요.',
  issue: '예: 로그인 버튼이 눌리지 않아요.',
  collaboration: '예: 정책 담당자가 적용일을 확인하고 고객지원 담당자가 안내문을 작성해요.',
};

// 채널 설정 스위치를 바꿀 수 없을 때의 말풍선
const CONTEXT_LOCKED = '채널을 만든 사람이나 관리자만 바꿀 수 있어요.';

// 미리 정해 둔 것 가운데 고르거나 직접 적는 칩 묶음
// disabled: 고칠 수 없는 자리(보관된 방의 내 역할 등). 지금 값은 그대로 보이고 누르거나 적을 수 없습니다.
export function ChipChoice({ value, onChange, presets, placeholder = '직접 입력', maxLength = 20, disabled = false }) {
  const custom = !!value && !presets.includes(value);
  const [typing, setTyping] = useState(custom);
  return (
    <div className="chip-choice">
      {presets.map((p) => (
        <button key={p} type="button" className={`choice${value === p ? ' on' : ''}`} aria-pressed={value === p} disabled={disabled} onClick={() => { setTyping(false); onChange(value === p ? '' : p); }}>{p}</button>
      ))}
      {typing
        ? <input className="choice-input on" autoFocus={!custom && !disabled} disabled={disabled} value={custom ? value : ''} maxLength={maxLength} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} onBlur={() => !custom && !value && setTyping(false)} />
        : <button type="button" className="choice dashed" disabled={disabled} onClick={() => { setTyping(true); onChange(''); }}>{placeholder}</button>}
    </div>
  );
}

// 이름·메일·직무로 사람을 찾습니다. spaceId 를 주면 그 공간 구성원 안에서만 찾습니다.
// source 를 주면 그 주소에서 찾습니다(공간에 넣을 사람 찾기처럼 대상이 다를 때).
export function UserSearch({ exclude = [], renderAction, placeholder = '이름이나 이메일로 검색', autoFocus, spaceId, source, refreshKey, emptyText = '초대할 수 있는 사람이 없어요.', online }) {
  const [q, setQ] = useState('');
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const input = useRef(null);
  const path = source ? source(q.trim()) : `/api/users?q=${encodeURIComponent(q.trim())}${spaceId ? `&spaceId=${spaceId}` : ''}`;
  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const r = await window.room.api('GET', path);
        if (alive) setResult({ path, refreshKey, attempt, users: r.users });
      } catch (e) {
        if (alive) setResult({ path, refreshKey, attempt, error: e.message || '사람 목록을 불러오지 못했어요.' });
      }
    }, 180);
    return () => { alive = false; clearTimeout(t); };
  }, [path, refreshKey, attempt]);
  const current = result?.path === path && result.refreshKey === refreshKey && result.attempt === attempt ? result : null;
  const users = current?.users;
  const list = (users || []).filter((u) => !exclude.includes(u.id));
  return (
    <div className="user-search">
      <div className="search-field"><Icon.Search size={16} /><input ref={input} autoFocus={autoFocus} value={q} placeholder={placeholder} onChange={(e) => setQ(e.target.value)} aria-label="사람 검색" /></div>
      {current?.error && <ErrorLine text={current.error} onRetry={() => { setAttempt(n => n + 1); input.current?.focus(); }} />}
      <ul className="user-list" aria-busy={!current}>
        {list.map((u) => (
          <li key={u.id}>
            {/* 접속 중이면 다른 사람 목록(접속 중인 사람)과 같게 아바타에 점을 찍습니다. */}
            {online ? <span className="avatar-wrap"><Avatar id={u.id} name={u.name} />{online.has(u.id) && <i className="presence" />}</span> : <Avatar id={u.id} name={u.name} />}
            <span className="member-text"><span className="member-name">{u.name}</span><span className="member-sub">{[u.title, u.email].filter(Boolean).join(' · ')}</span></span>
            {renderAction(u)}
          </li>
        ))}
        {users && list.length === 0 && <li className="user-empty">{sentenceLines(q.trim() ? (spaceId ? '검색 결과가 없어요. 이 워크스페이스의 구성원만 검색할 수 있어요.' : '검색 결과가 없어요. 아직 가입하지 않았을 수 있어요.') : emptyText)}</li>}
      </ul>
      {users && users.length >= 50 && <p className="hint">{sentenceLines('사람이 많아 50명까지만 보여요. 이름이나 이메일로 검색해 주세요.')}</p>}
    </div>
  );
}

function useSubmit(fn) {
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
  // 만들 공간: 처음에는 지금 보는 공간(묶음의 +로 열면 그 공간)이고, 내가 속한 공간 가운데서 바꿀 수 있습니다.
  const [spaceId, setSpaceId] = useState(viewing?.id);
  const space = spaces.find((x) => x.id === spaceId) || viewing;
  const [title, setTitle] = useState('');
  const [titleTouched, setTitleTouched] = useState(false); // 이름 칸을 건드린 뒤에만 '입력해 주세요'를 보여 줍니다.
  const [description, setDescription] = useState('');
  const [invite, setInvite] = useState([]);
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
  const [flow, setFlow] = useState(first.flow); // 작업 흐름: 켜 두면 채널을 만든 뒤 시작 창이 뜹니다(채널은 끈 채로 만들고, [시작]을 눌러야 켜짐).
  const [aiGuide, setAiGuide] = useState(first.guide ?? ''); // 이 방의 AI 지침(기획). 방을 만든 뒤 이어서 올립니다.
  const [filled, setFilled] = useState(first.guide); // 자동으로 채운 서식(사람이 고치지 않았는지 견줌)
  const [guideKept, setGuideKept] = useState(false); // 방식을 바꿨지만 쓴 지침을 그대로 둠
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
    setGuideKept(g.kept);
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
  const stagesError = kind === 'feature' ? stagesProblem(stages) : '';
  // 올릴 지침: 내용을 채우지 않은 제목은 빼고, 남은 글이 없으면 올리지 않습니다(빈 틀로 AI가 할 일을 제안하지 않게).
  const guideText = guideToUpload(aiGuide);
  const guideEdited = !guideUntouched(aiGuide, filled); // 사람이 고친 지침(Esc 로 닫히지 않게)
  const linkOn = linkFieldShown(preset);
  const linkCheck = linkOn ? cleanLinks(link) : { value: '', problem: '' };
  // 그룹 대화 이름은 비워 두면 고른 사람 이름을 이어 씁니다.
  const autoTitle = groupDefaultName(invite.map((u) => u.name));
  const finalTitle = title.trim() || autoTitle;
  const { busy, error, submit } = useSubmit(async () => {
    const snap = await window.room.api('POST', '/api/rooms', {
      title: finalTitle, description: description.trim(), kind, visibility: 'private', spaceId: space?.id, role: roleText(myRole), ai: startAi(defaultAi), invite: invite.map((u) => ({ userId: u.id, role: roleText(u.role) })),
      ...(kind === 'feature' && stagesChanged ? { stages: stagesPayload(stages) } : {}),
      // 새 채널은 작업 흐름을 끈 채로 만듭니다(만들자마자 AI가 일을 시작하지 않게). 작업 흐름을 켰으면 만든 뒤 뜨는 시작 창에서 AI·모델·승인 방식·폴더를 고르고 [시작]을 눌러 켭니다.
      // 서버는 flow 를 주지 않으면 기능 개발 방을 켠 채로 만들므로 false 를 꼭 실어 보냅니다.
      ...(kind === 'feature' ? { flow: false } : {}),
      // 기본 AI를 아직 고르지 않았으면 방 서버에도 "정했음"을 올리지 않습니다(고른 뒤 방을 열 때 맞추게).
      ...(defaultAi ? {} : { chosen: false }),
    });
    // 새 방은 묻지 않고 기본 AI로 시작합니다. 기본 AI를 이미 골랐으면 이 방의 AI는 정한 것으로 남깁니다(아직 고르지 않았으면 고른 뒤 방을 열 때 맞춤).
    if (defaultAi) await window.room.markAiChosen?.(snap.room.id).catch(() => {});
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
    await onCreated(snap, { guideFailed, linkFailed, linkDraft: linkFailed === 'failed' ? linkCheck.value : '', startFlow: kind === 'feature' && flow });
  });
  // 같은 이름 경고: 지금 고른 워크스페이스에 보이는 채널과 견줍니다(rooms 는 내 모든 채널, 워크스페이스를 바꾸면 그 워크스페이스 기준).
  const same = rooms.find((r) => !r.dm && visibleInSpace(r, space) && String(r.title || '').trim().toLowerCase() === finalTitle.toLowerCase());
  const guideOver = kind === 'feature' && guideText.length > GUIDE_MAX;
  const blockReason = (guideLoading && '문서를 읽고 있어요.') || createBlockReason({ title: finalTitle, stagesError, guideOver, guideMax: GUIDE_MAX }) || linkCheck.problem;
  // [만들기]의 ⌘↵: 칸 어디에 있어도 만들 수 있으면 만들어요(만들 수 없거나 만드는 중이면 아무 일도 없음).
  const submitKey = useRef(null);
  submitKey.current = (e) => { if (e.metaKey && !e.altKey && !e.ctrlKey && e.key === 'Enter' && !e.isComposing && !blockReason && !busy) { e.preventDefault(); submit(); } };
  useEffect(() => { const on = (e) => submitKey.current?.(e); window.addEventListener('keydown', on); return () => window.removeEventListener('keydown', on); }, []);
  // 내 방식의 지침 서식에 내용을 채우지 않은 제목이 있으면 그 제목은 빼고 올린다고 알립니다.
  // 칸 아래에는 그때그때 바뀌는 상태만(쓴 지침을 둠·빼는 제목). 늘 같은 설명은 제목 옆 도움말(이슈 처리면 이슈용).
  const guideHint = guideKept ? '입력한 지침은 그대로 두었어요.'
    : aiGuide.trim() && guideText !== aiGuide.trim() ? '내용을 채우지 않은 제목은 빼고 올려요.'
    : undefined;
  const guidePlaceholder = GUIDE_PLACEHOLDER[preset] || GUIDE_PLACEHOLDER.feature;
  // 처음 모습에서 바꾼 것이 있으면 Esc 로 닫지 않습니다. 만들 때 보내는 값(워크스페이스·내 역할·진행 방식·작업 흐름 포함)을 모두 봅니다.
  const edited = !!(title.trim() || description.trim() || guideEdited || invite.length || stagesEdited || link.trim()
    || myRole.trim() || flow !== first.flow || spaceId !== viewing?.id || preset !== 'discussion');

  return (
    <Modal lockOutside lockEscape={edited} size="pick-dialog" title="채널 만들기" onClose={onClose} foot={(
      <>
        <button className="btn text" onClick={onClose}>취소</button>
        <BusyButton className="btn primary" busy={busy} busyText="만드는 중" disabled={!!blockReason} title={blockReason || undefined} onClick={submit}>만들기<Kbd keys="⌘↵" /></BusyButton>
      </>
    )}>
      <Field label="함께할 사람" aside={<span className="hint" aria-live="polite">{invite.length}명 선택{invite.length === 0 ? ' · 나중에 초대해도 돼요' : ''}</span>}>
        {/* 고른 사람 칩 줄은 목록 아래: 고를 때마다 찾기 칸·목록이 밀려 내려가지 않게(다이렉트 메시지 창과 찾기 칸 자리가 같음) */}
        <PeoplePicker autoFocus mode="multi" user={user} spaceId={space?.id} online={online} favorites={favorites} selected={invite.map((u) => u.id)} placeholder="이름 · 직함 · 이메일 검색"
          onToggle={(u) => setInvite((rows) => (rows.some((row) => row.id === u.id) ? rows.filter((row) => row.id !== u.id) : [...rows, { id: u.id, name: u.name, role: '' }]))} />
        {invite.length > 0 && (
          <ul className="pick-chips" aria-label="선택한 사람">
            {invite.map((u) => (
              <li key={u.id} className="person-chip"><Avatar id={u.id} name={u.name} size="xs" /><span>{u.name}</span>
                <button type="button" aria-label={`${u.name} 빼기`} onClick={() => setInvite((rows) => rows.filter((row) => row.id !== u.id))}><Icon.Close size={12} /></button></li>
            ))}
          </ul>
        )}
      </Field>
      <Field label="채널 이름" htmlFor="room-title" optional hint={title.trim() || !titleTouched ? undefined : '비워 두면 선택한 사람 이름으로 정해요.'}>
        <input id="room-title" className="input" value={title} maxLength={80} placeholder={autoTitle || '예: 주문 취소 기능 개선'} onChange={(e) => { setTitle(e.target.value); setTitleTouched(true); }} onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && !blockReason && !busy && submit()} />
        {same && finalTitle && <span className="hint warn">같은 이름의 채널이 있어요.</span>}
      </Field>
      {/* 그룹 대화의 진행 방식·진행 단계·담당 역할은 늘 펼쳐 보여요(그룹 대화를 열 때 고르는 것). 워크스페이스·설명·AI 지침만 더 보기에 둡니다. */}
      <Field label="진행 방식">
        <PresetCards value={preset} onPick={(key) => applyPreset(key)} mine={mine} onMine={setMine} load={presetsLoad} space={space} current={{ stages, flow, guide: aiGuide }} canOverwrite={kind === 'feature'}
          aside={kind === 'feature' && <PresetSaveCard open={saving} mine={mine} onClick={() => setSaving((v) => !v)} />} />
        {kind === 'feature' && saving && (
          <PresetSaveForm mine={mine} stages={stages} flow={flow} guide={aiGuide} onClose={() => setSaving(false)} onSaved={(p) => { setMine([...(mine || []), p]); setPreset(mineKey(p.id)); }} />
        )}
      </Field>
      {linkOn && (
        <Field label="링크" htmlFor="room-link" optional help={LINK_HINT}>
          <LinkInput id="room-link" value={link} onChange={setLink} />
        </Field>
      )}
      {kind === 'feature' && (
        <Field label="진행 단계" aside={<FlowSwitch checked={flow} onChange={setFlow} />} hint={flow ? '채널을 만든 뒤 봇 플랫폼과 폴더를 선택하고 시작해요.' : undefined}>
          <StageEditor key={preset} value={stages} onChange={setStages} defaults={base} />
        </Field>
      )}
      <Field label="내 담당 역할" optional>
        <ChipChoice value={myRole} onChange={setMyRole} presets={roleOptions(stages)} maxLength={STAGE_ROLE_MAX} />
      </Field>
      {invite.length > 0 && (
        <Field label="함께할 사람의 담당 역할" optional>
          <ul className="room-invitees">
            {invite.map((u) => <li key={u.id}>
              <Avatar id={u.id} name={u.name} size="sm" /><span className="member-name">{u.name}</span>
              <RoleField options={roleOptions(stages)} label={u.name + ' 담당 역할'} value={u.role || ''} onChange={(role) => setInvite((rows) => rows.map((row) => row.id === u.id ? { ...row, role } : row))} />
            </li>)}
          </ul>
        </Field>
      )}
      <details className="more-settings">
        <summary>설정 더 보기</summary>
        <div className="more-settings-body">
          {spaces.length > 1 && (
            <Field label="워크스페이스" htmlFor="room-space">
              <Select id="room-space" value={space?.id} onChange={pickSpace} icon={<Icon.Layers size={14} />} options={spaces.map((x) => ({ value: x.id, label: x.isDefault ? '전체 워크스페이스' : x.name }))} />
            </Field>
          )}
          <Field label="설명" htmlFor="room-desc" optional help={DESC_HELP}>
            <input id="room-desc" className="input" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} />
          </Field>
          {kind === 'feature' && (
            <Field label="이 채널의 봇 지침" htmlFor="room-guide" optional hint={guideHint}>
              <GuideEditor id="room-guide" onLoadingChange={setGuideLoading} value={aiGuide} onChange={(v) => { setAiGuide(v); setGuideKept(false); }} placeholder={guidePlaceholder} />
            </Field>
          )}
        </div>
      </details>
      {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
    </Modal>
  );
}

export function InviteDialog({ snap, space, onClose }) {
  const [mode, setMode] = useState('people');
  const [done, setDone] = useState([]);
  const [error, setError] = useState('');
  const [roles, setRoles] = useState({});
  const [inviting, setInviting] = useState([]);
  const memberIds = snap.members.map((m) => m.userId);
  async function invite(u) {
    setError('');
    setInviting(ids => [...ids, u.id]);
    try {
      await window.room.api('POST', `/api/rooms/${snap.room.id}/members`, { userId: u.id, role: roleText(roles[u.id]) });
      setDone((d) => [...d, u.id]);
    } catch (e) {
      setError(e.message);
    } finally {
      setInviting(ids => ids.filter(id => id !== u.id));
    }
  }
  return (
    <Modal title="사람 초대" desc={inviteHistoryNote(snap.room) || undefined} onClose={onClose}>
      {/* 초대 방식은 보기만 바꿉니다(바꿔도 닫을 때 묻지 않음). 사람 검색어도 쓴 내용이 아닙니다(lib/modal.js 의 scratchField). */}
      <Seg scratch aria-label="초대 방식" value={mode} onChange={setMode} options={[
        { value: 'people', label: '사람 검색' },
        { value: 'link', label: '초대 링크' },
      ]} />
      <div hidden={mode !== 'people'}>
        <UserSearch autoFocus spaceId={snap.room.spaceId} renderAction={(u) => (
          done.includes(u.id) ? <span className="row-note ok"><Icon.Check size={14} />초대했어요</span>
            : memberIds.includes(u.id) ? <span className="row-note">참여 중</span>
            : <div className="invite-person-action">
                <RoleField disabled={inviting.includes(u.id)} options={roleOptions(roomStages(snap.room))} label={u.name + ' 담당 역할'} value={roles[u.id] || ''} onChange={role => setRoles(cur => ({ ...cur, [u.id]: role }))} />
                <BusyButton className="btn sm" onClick={() => invite(u)}>초대</BusyButton>
              </div>
        )} />
        {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
      </div>
      <div hidden={mode !== 'link'}>
        <InviteLinkForm key={snap.room.id} roomId={snap.room.id} active={mode === 'link'} />
      </div>
    </Modal>
  );
}

// 방 설정의 보통 칸 하나: 창을 연 때의 값이 기준(base)이고, 고치지 않은 칸은 창을 연 동안 다른 사람이 바꾼 지금 값(now)을 따라갑니다(lib/lockedField.js).
// 돌려주는 값: [칸의 값, 바꾸기, 내가 기준에서 고쳤는지]
function useBaseField(now, same = Object.is) {
  const [field, setField] = useState(() => baseField(now));
  useEffect(() => { setField((f) => followField(f, now, same)); }, [now]); // eslint-disable-line react-hooks/exhaustive-deps
  return [field.value, (value) => setField((f) => ({ ...f, value })), baseChanged(field, same)];
}
const sameText = (a, b) => String(a ?? '').trim() === String(b ?? '').trim();

export function RoomSettingsDialog({ snap, space, guideDraft, linkDraft, onClose }) {
  const room = snap.room;
  // 이름·설명·종류·단계·작업 흐름·질문 조사·이전 대화 보이기: 내가 고친 칸만 보내고, 고치지 않은 칸은 다른 사람이 바꾼 값을 따라갑니다.
  const [title, setTitle, titleChanged] = useBaseField(room.title, sameText);
  const [description, setDescription, descriptionChanged] = useBaseField(room.description || '', sameText);
  const [kind, setKind, kindChanged] = useBaseField(room.kind);
  // AI 지침·링크 칸: 바뀌었는지는 칸을 채운 때의 값(base)과 견줍니다(lib/lockedField.js). 창을 연 동안 열쇠가 도착하거나 다른 사람이 바꿔도
  // 내가 고치지 않은 칸을 보내 지우거나 되돌리지 않게. guideDraft: 방을 만들 때 쓴 지침을 올리지 못해 다시 올리는 경우
  const [guideField, setGuideField] = useState(() => openField({ text: room.aiGuide, locked: room.aiGuideLocked, draft: guideDraft }));
  const [linkField, setLinkField] = useState(() => openField({ text: room.link, locked: room.linkLocked, draft: linkDraft }));
  useEffect(() => { setGuideField((f) => syncField(f, { text: room.aiGuide, locked: room.aiGuideLocked })); }, [room.aiGuide, room.aiGuideLocked]);
  useEffect(() => { setLinkField((f) => syncField(f, { text: room.link, locked: room.linkLocked })); }, [room.link, room.linkLocked]);
  const aiGuide = guideField.value;
  const setAiGuide = (value) => setGuideField((f) => ({ ...f, value }));
  const [stages, setStages, stagesChanged] = useBaseField(roomStages(room), sameStages);
  const [flow, setFlow, flowChanged] = useBaseField(!!room.flow);
  const [mine, setMine, presetsLoad] = useMyPresets(); // "내 방식으로 저장"의 이름 겹침·개수 확인용
  const [saving, setSaving] = useState(false); // "내 방식으로 저장" 칸을 열었는지
  const stagesError = kind === 'feature' ? stagesProblem(stages) : '';
  const canGuide = !!snap.canEditGuide;
  // 질문 조사 때 방의 최근 대화 참고(방 단위, 기본 꺼짐). 이 값을 모르는 예전 서버면 항목을 숨깁니다.
  const hasContext = 'questionContext' in room;
  const canContext = !!snap.canEditContext; // AI 지침보다 좁게: 방을 만든 사람과 관리자만
  const [questionContext, setQuestionContext, contextChanged] = useBaseField(!!room.questionContext);
  // 새 구성원에게 이전 대화 보이기(방 단위, 기본 켬). 최근 대화 참고와 같은 사람이 바꿉니다. 이 값을 모르는 예전 서버면 항목을 숨깁니다.
  const hasHistory = 'historyVisible' in room;
  const [historyVisible, setHistoryVisible, historyChanged] = useBaseField(room.historyVisible !== false);
  // 지침을 바꾸지 않았으면 길이로 저장을 막지 않습니다(한도가 더 작던 앱에서도 방 이름·단계는 고칠 수 있게).
  const guideChanged = canGuide && fieldChanged(guideField);
  const [guideLoading, setGuideLoading] = useState(false);
  const guideOver = guideChanged && aiGuide.trim().length > GUIDE_MAX;
  // 이 방의 참고 링크: 기능 개발 방(이슈 처리로 만든 방 포함)에서 넣고 고칩니다. 링크를 모르는 예전 서버(room.link 없음)면 칸을 숨깁니다.
  const linkKnown = room.link !== undefined;
  const link = linkField.value;
  const setLink = (value) => setLinkField((f) => ({ ...f, value }));
  const linkEditable = kind === 'feature' && linkKnown && canGuide && linkField.base !== null; // 열쇠를 기다리는 중이면 막음('failed' 는 빈 칸에서 새로 넣기·지우기)
  const linkCheck = linkEditable ? cleanLinks(link) : { value: '', problem: '' };
  const linkChanged = linkEditable && fieldChanged(linkField, (v) => cleanLinks(v).value);
  // 내가 창을 연 때의 값에서 바꾼 항목만 보냅니다(창을 열어 둔 사이 다른 사람이 바꾼 값을 되돌리지 않게).
  // Esc 로 닫히지 않게 하는 판정도 이 목록을 씁니다(보낼 것이 있으면 막음).
  const patch = {};
  if (titleChanged) patch.title = title.trim();
  if (descriptionChanged) patch.description = description.trim();
  if (kindChanged) patch.kind = kind;
  if (kind === 'feature' && stagesChanged) patch.stages = stagesPayload(stages);
  if (kind === 'feature' && flowChanged) patch.flow = flow;
  if (guideChanged) patch.aiGuide = aiGuide.trim();
  if (linkChanged) patch.link = linkCheck.value;
  if (canContext && hasContext && contextChanged) patch.questionContext = questionContext;
  if (canContext && hasHistory && historyChanged) patch.historyVisible = historyVisible;
  const edited = Object.keys(patch).length > 0;
  const { busy, error, submit } = useSubmit(async () => {
    if (edited) await window.room.api('PATCH', `/api/rooms/${room.id}`, patch);
    onClose();
  });
  return (
    <Modal lockOutside lockEscape={edited} title="채널 설정" onClose={onClose} foot={(
      <>
        <button className="btn text" onClick={onClose}>취소</button>
        <BusyButton className="btn primary" busy={busy} busyText="저장하는 중" disabled={!title.trim() || guideLoading || !!stagesError || guideOver || !!linkCheck.problem} onClick={submit}>저장</BusyButton>
      </>
    )}>
      <Field label="채널 이름" htmlFor="rs-title"><input id="rs-title" className="input" autoFocus value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} /></Field>
      <Field label="설명" htmlFor="rs-desc" optional help={DESC_HELP}><input id="rs-desc" className="input" value={description} maxLength={300} onChange={(e) => setDescription(e.target.value)} /></Field>
      <Field label="종류">
        <Seg cols={2} value={kind} onChange={setKind} options={[
          { value: 'feature', label: '기능 개발', desc: '진행 단계와 담당 역할을 정해요.' },
          { value: 'discussion', label: '자유 논의', desc: '단계 없이 이야기해요.' },
        ]} />
      </Field>
      {kind === 'feature' && linkKnown && (
        <Field label="링크" htmlFor="rs-link" optional help={LINK_HINT} hint={!canGuide ? '링크는 이 채널의 구성원만 고칠 수 있어요.' : linkField.base === null ? '링크를 기다리는 중이에요.' : room.linkLocked ? '지금 링크를 열 수 없어요. 새로 넣으면 바뀌어요.' : undefined}>
          <LinkInput id="rs-link" value={link} onChange={setLink} disabled={!linkEditable} />
        </Field>
      )}
      {kind === 'feature' && (
        <Field label="진행 단계" aside={<FlowSwitch checked={flow} onChange={setFlow} />}>
          <StageEditor value={stages} onChange={setStages} defaults={spaceStages(space)} current={room.stage} />
          <div className="preset-save-bar"><PresetSaveButton open={saving} onClick={() => setSaving((v) => !v)} /></div>
          {saving && <PresetSaveForm mine={mine} stages={stages} flow={flow} guide={aiGuide} withGuideChoice onClose={() => setSaving(false)} onSaved={(p) => setMine([...(mine || []), p])} />}
          {saving && presetsLoad.failed && <ErrorLine text={PRESETS_LOAD_FAILED} onRetry={presetsLoad.retry} />}
        </Field>
      )}
      {/* 이 방의 AI 지침: 이 방에서 만들 기능의 기획입니다. 각자의 AI에게 작업 기준 데이터로 넘어갑니다. 앱의 시스템 규칙(비밀값·작업 폴더 밖 금지 등)보다 우선하지 않습니다. */}
      <Field label="이 채널의 봇 지침" htmlFor="rs-guide" optional
        hint={canGuide ? undefined : '봇 지침은 이 채널의 구성원만 고칠 수 있어요.'}>
        <GuideEditor id="rs-guide" onLoadingChange={setGuideLoading} value={aiGuide} onChange={setAiGuide} disabled={!canGuide || guideField.base === null} placeholder={GUIDE_PLACEHOLDER.feature} />
      </Field>
      {hasContext && (
        <div className="set-row">
          <div>
            <b>질문 조사 때 채널의 최근 메시지 참고</b>
            <p>{sentenceLines(!room.questionContextAllowed
              ? '서버 관리자가 이 기능을 막아 두었어요.'
              : '켜면 최근 메시지가 질문받은 사람의 봇 플랫폼으로 보내져요.')}</p>
          </div>
          <span title={room.questionContextAllowed && !canContext ? CONTEXT_LOCKED : undefined}><Toggle checked={questionContext} disabled={!canContext || (!room.questionContextAllowed && !questionContext)} onChange={setQuestionContext} label="질문 조사 때 채널의 최근 메시지 참고" /></span>
        </div>
      )}
      {hasHistory && (
        <div className="set-row">
          <div className="set-title"><b>새 구성원에게 이전 메시지 보이기</b></div>
          <span title={!canContext ? CONTEXT_LOCKED : undefined}><Toggle checked={historyVisible} disabled={!canContext} onChange={setHistoryVisible} label="새 구성원에게 이전 메시지 보이기" /></span>
        </div>
      )}
      {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
    </Modal>
  );
}

export function ArtifactDialog({ roomId, current, onClose }) {
  const [kind, setKind] = useState(current?.kind || ARTIFACT_KINDS[0]);
  const [title, setTitle] = useState(current?.title || '');
  const [url, setUrl] = useState(current?.url || '');
  const [ref, setRef] = useState(current?.ref || '');
  const [status, setStatus] = useState(current?.status || 'draft');
  const { busy, error, submit } = useSubmit(async () => {
    await window.room.api('POST', `/api/rooms/${roomId}/artifacts`, { id: current?.id, kind: kind.trim() || '기타', title: title.trim(), url: url.trim(), ref: ref.trim(), status });
    onClose();
  });
  return (
    <Modal lockOutside lockEscape={!!(title.trim() !== (current?.title || '') || url.trim() !== (current?.url || '') || ref.trim() !== (current?.ref || ''))} title={current ? '자료 수정' : '자료 추가'} onClose={onClose} foot={(
      <>
        <button className="btn text" onClick={onClose}>취소</button>
        <BusyButton className="btn primary" busy={busy} busyText="저장하는 중" disabled={!title.trim()} onClick={submit}>저장</BusyButton>
      </>
    )}>
      <Field label="종류"><ChipChoice value={kind} onChange={setKind} presets={ARTIFACT_KINDS} maxLength={30} /></Field>
      <Field label="이름" htmlFor="a-title"><input id="a-title" className="input" autoFocus value={title} maxLength={120} placeholder="예: 주문 취소 기획서" onChange={(e) => setTitle(e.target.value)} /></Field>
      <div className="field-row wide-first">
        <Field label="링크" htmlFor="a-url" optional><input id="a-url" className="input mono" value={url} placeholder="https://" onChange={(e) => setUrl(e.target.value)} /></Field>
        <Field label="버전" htmlFor="a-ref" optional><input id="a-ref" className="input" value={ref} maxLength={60} placeholder="예: v2, 11월 3일 판" onChange={(e) => setRef(e.target.value)} /></Field>
      </div>
      <Field label="상태">
        <Seg cols={2} value={status} onChange={setStatus} options={[{ value: 'draft', label: '초안' }, { value: 'confirmed', label: '확정' }]} />
      </Field>
      {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
    </Modal>
  );
}

export function RedraftDialog({ onClose, onSend, updatedQuestion }) {
  const [note, setNote] = useState(updatedQuestion ? '수정된 질문의 현재 조건으로 다시 확인해 주세요.' : '');
  const ref = useRef(null);
  const { busy, error, submit } = useSubmit(() => onSend(note.trim()));
  return (
    <Modal lockOutside lockEscape={!!note.trim() && !updatedQuestion} title="다시 조사 요청" desc="이 메모는 내 봇만 봐요." size="sm" onClose={onClose} foot={(
      <>
        <button className="btn text" onClick={onClose}>취소</button>
        <BusyButton className="btn primary" busy={busy} busyText="요청하는 중" disabled={!note.trim()} onClick={submit}>요청</BusyButton>
      </>
    )}>
      <textarea ref={ref} className="input area" autoFocus value={note} placeholder="예: 발송 실패 사유가 어디에 남는지도 확인해 줘" onChange={(e) => setNote(e.target.value)} />
      {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
    </Modal>
  );
}

// 단축키와 쓰는 법(도움말 메뉴, ⌘/)
export function HelpDialog({ onClose }) {
  const keys = [...ROOM_KEYS, ...CHAT_TAB_SHORTCUTS, ['⌘⇧H', '에이전트로 가기'], ['⌘N', '새 채널 만들기'], ['⌘K', '채널·다이렉트 메시지와 메시지 검색'], ['⌘J', '작업 공간 열기·닫기'], ['⌘\\', '사이드바 숨기기·보이기'], ['⌘I', '정보 칸 열기·닫기'], ['⌘− / ⌘+', '메시지 글자 작게·크게'], ['⌘0', '메시지 글자 기본 크기'], ['⌘,', '설정'], ['Enter', '보내기'], ['Shift + Enter', '줄바꿈 · 작업 공간의 빈 입력칸에서는 첫 대기 요청 바로 보내기'], ['@', '멘션'], ['@ → Shift + Enter', '그 사람에게 질문하기'], ['/질문 · /q · /ask', '질문 시작'], ['/판정 · /decide', '판정이 필요한 질문'], ['⌘V', '그림·파일 붙여넣기'], ['Esc', '창 닫기 · 답장·질문 취소']];
  return (
    <Modal title="단축키와 사용법" size="lg" onClose={onClose}>
      <ul className="help-keys">{keys.map(([k, d]) => <li key={k}><kbd>{k}</kbd><span>{d}</span></li>)}</ul>
      <div className="help-notes">
        <p><b>질문</b> {sentenceLines('‘사람에게 질문’을 누르고 사람을 선택하면 그 사람이나 그 사람의 봇이 답해요. ‘판정 필요’를 켜면 가능·조건부 가능·불가로 답해요.')}</p>
        <p><b>질문 단축어</b> ‘사람에게 질문’을 누르지 않아도 돼요.<br />입력칸 맨 앞에 <code>/</code>를 치면 명령 목록이 뜨고, <code>/질문</code>은 담당자 선택으로, <code>/판정</code>은 판정이 필요한 질문으로 이어져요.<br /><code>@</code>로 사람 목록이 떴을 때 Shift+Enter를 누르면 그 사람에게 질문해요(다시 하면 받는 사람이 더해져요).<br />목록을 Esc로 닫으면 그냥 글자로 남아요.</p>
        <p><b>@ 멘션</b> {sentenceLines('@이름은 그 사람에게 알림만 가요. 목록에서 ‘@별칭 · 이름님의 봇’을 선택하면 그 사람의 봇이 답해요. 메시지 메뉴의 ‘봇에게 묻기’로 그 메시지를 인용해 내 봇을 부를 수 있어요.')}</p>
        <p><b>첨부와 미리보기</b> {sentenceLines('클립 버튼, ⌘V, 끌어다 놓기로 첨부해요. 하나에 20MB, 한 번에 5개까지예요.')}</p>
        <p><b>작업 공간</b> {sentenceLines('나만 보는 곳이에요. ‘채널에 공유’·‘다이렉트 메시지에 공유’한 것과, 받은 질문의 답·할 일 결과처럼 내가 확인한 것만 채널이나 다이렉트 메시지에 공유돼요.')}</p>
        <p><b>권한 확인</b> {sentenceLines('작업 공간에서 파일을 고치거나 명령을 실행하기 전에 선택한 승인 방식대로 물어봐요. 내가 승인한 할 일은 참고 폴더 안의 파일을 묻지 않고 고쳐요.')}</p>
        <p><b>채널·다이렉트 메시지 오가기</b> {sentenceLines('⌥↑·⌥↓로 채널·다이렉트 메시지를 옮겨 다녀요. 입력칸에 입력하는 중에도 돼요.')}</p>
      </div>
    </Modal>
  );
}

// 다이렉트 메시지 보내기: 사람을 골라 둘만의 대화를 엽니다. 이미 있는 대화면 그 대화로 갑니다.
// 한 번 누르면 고르기만 하고, 두 번 누르거나 Enter(또는 [대화하기])로 열어요. 즐겨찾기한 사람이 맨 위에 보입니다.
export function DmDialog({ user, online, space, favorites = [], onClose, onPick }) {
  const [chosen, setChosen] = useState(null);
  const open = (u) => u && onPick(u.id);
  return (
    // 그룹 채팅 만들기와 같은 창 너비(pick-dialog 560)·같은 사람 고르기 칸(같은 Field 라벨 아래 PeoplePicker): 두 창의 머리·찾기 칸·사람 줄 자리가 같아요.
    <Modal size="pick-dialog" title="다이렉트 메시지 보내기" onClose={onClose} foot={(
      <>
        <button type="button" className="btn text" onClick={onClose}>취소</button>
        <button type="button" className="btn primary" disabled={!chosen} onClick={() => open(chosen)}><Icon.Chat size={14} />대화하기</button>
      </>
    )}>
      <Field label="함께할 사람">
        <PeoplePicker autoFocus mode="single" user={user} spaceId={space?.id} online={online} favorites={favorites} selected={chosen ? [chosen.id] : []}
          placeholder="이름 · 직함 · 이메일 검색" onSelect={setChosen} onOpen={open} />
      </Field>
    </Modal>
  );
}

