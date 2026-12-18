import React, { useRef, useState } from 'react';
import { AGENT_PLATFORMS, CHAT_PLATFORM_IDS } from '../../electron/agentPlatforms.mjs';
import { exactGrant, hasGrant, providerName, spaceEligible } from '../lib/botConsent.js';
import { useT } from '../lib/i18n.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import AgentIcon from './AgentIcon.jsx';
import './WorkspaceConsent.css';

const terminal = AGENT_PLATFORMS.filter((p) => p.connect === 'terminal');
const scopes = ['bot', 'service', 'workspace', 'game'];
const eligible = (r) => r.joined !== false && spaceEligible({ roomId: r.id, scope: 'bot' }, r);

// Selection chooses which providers to edit. Only the switches below grant access.
// ids: 고를 수 있는 플랫폼 = 이 Mac 에 연결한 플랫폼(2026-12-18 소유자 결정: 에이전트 연결 화면 말고는 모든 곳에서 연결한 것만). 모르면 전체.
export function ProviderPicker({ ui, selected: picked, onChange, disabled, multiple = true, hideDisclosure = false, ids = CHAT_PLATFORM_IDS }) {
  const { t } = useT();
  const { Section, Button, Check } = ui;
  const [open, setOpen] = useState(false);
  const [showTerminal, setShowTerminal] = useState(false);
  const selected = picked.filter((id) => ids.includes(id));
  const names = selected.map(providerName);
  const all = ids.length > 0 && selected.length === ids.length;
  const title = all ? t('composer.permissions.allSelected', { count: names.length }) : names.length === 0 ? t('composer.permissions.choose')
    : names.length <= 2 ? names.join(', ') : t('composer.permissions.more', { name: names[0], count: names.length - 1 });
  // 접은 단추에도 고른 플랫폼의 아이콘을 모두 보여요(D12: 플랫폼 이름 옆에는 늘 아이콘. 2026-12-18 소유자: 몇 개만 말고 다).
  const icons = selected.length ? <span className="wc-picked-icons" aria-hidden="true">
    {selected.map((id) => <AgentIcon key={id} icon={agentIconOf(id)} label={providerName(id)} size={18} />)}
  </span> : null;
  // 제목은 이 목록에서 고를 수 있는 플랫폼 수만 셉니다(터미널 전용은 아래 따로 줄로 보여요).
  return <Section title={t('composer.permissions.catalog', { count: ids.length })} footer={multiple && !hideDisclosure ? t('composer.permissions.disclosure') : null}>
    <Button expanded={open} disabled={disabled} icon={icons} onClick={() => setOpen(!open)}>{title}</Button>
    {open && multiple && <Button disabled={disabled} onClick={() => onChange(all ? [] : [...ids])}>
      {t(all ? 'composer.permissions.deselect' : 'composer.permissions.select')}
    </Button>}
    {open && <div className="wc-platforms">{ids.map((id) => <Check key={id} label={providerName(id)} disabled={disabled}
      icon={<AgentIcon icon={agentIconOf(id)} label={providerName(id)} size={18} />} checked={selected.includes(id)}
      onChange={(checked) => {
        if (multiple) onChange(checked ? [...selected, id] : selected.filter((p) => p !== id));
        else { onChange([id]); setOpen(false); }
      }} />)}</div>}
    {open && !!terminal.length && <Button expanded={showTerminal} disabled={disabled} onClick={() => setShowTerminal(!showTerminal)}>
      {t('composer.permissions.terminal', { count: terminal.length })}
    </Button>}
    {open && showTerminal && <div className="wc-platforms wc-terminal">
      {terminal.map(({ id }) => <Button key={id} disabled icon={<AgentIcon icon={agentIconOf(id)} label={providerName(id)} size={18} />}>{providerName(id)}</Button>)}
    </div>}
  </Section>;
}

// 줄마다 컨트롤은 스위치 하나와 '용도별 설정' 하나예요. 하나라도 허용했으면 스위치를 켠 모양으로 두고 설명에 '일부 허용'을 달아요
// (꺼진 스위치 옆 '일부 허용'은 서로 어긋나 보였어요, 2026-12-16 소유자 사진). 스위치를 끄면 그 줄의 용도를 모두 끄고,
// 일부만 허용한 줄을 모두 허용하는 단추는 펼친 용도 목록 아래에 있어요.
function PermissionsRow({ ui, title, state, expanded, expand, save, disabled }) {
  const { t } = useT();
  const { Switch, Button } = ui;
  const { items, on, room, covered } = state;
  const name = room ? '# ' + title : title;
  const status = (scope) => {
    const list = scope ? items.filter((g) => g.scope === scope) : items;
    const count = list.filter((g) => on.has(g)).length;
    const all = !!list.length && count === list.length;
    const partial = !all && (count > 0 || (scope ? covered.has(scope) : covered.size > 0));
    return { list, all, partial, change: (allowed) => save(list.map((g) => ({ ...g, allowed }))) };
  };
  const whole = status();
  function control(label, scope) {
    const { all, partial, change } = scope ? status(scope) : whole;
    return <Switch key={scope || 'all'} label={label} nested={!!scope} checked={all || partial} disabled={disabled}
      hint={partial ? t('composer.permissions.partial') : undefined} onChange={change}
      actions={scope ? null : <Button compact expanded={expanded} label={t('composer.permissions.details', { name: label })}
        onClick={expand}>{t(expanded ? 'composer.permissions.close' : 'composer.permissions.uses')}</Button>} />;
  }
  return <>
    {control(name)}
    {expanded && scopes.map((scope) => control(t('composer.consent.scope.' + scope), scope))}
    {expanded && whole.partial && <Button disabled={disabled} label={t('composer.permissions.allowAll', { name })}
      onClick={() => whole.change(true)}>{t('composer.permissions.on')}</Button>}
  </>;
}

function permissions(room, providers, spaceId, grants, covered = new Set()) {
  const target = room ? { roomId: room.id } : { spaceId };
  const items = providers.flatMap((provider) => scopes.map((scope) => ({ ...target, scope, provider, version: 1 })));
  const on = new Set(items.filter((item) => room ? hasGrant(grants, item) : exactGrant(grants, item)));
  return { room, items, on, covered };
}

// 위 목록에서 고른 플랫폼은 허용과 따로 이 기기에 워크스페이스마다 남겨요(Mac·폰 같은 부품). 고르기만 하고 나가도 다시 들어오면 그대로예요
// (예전: 고른 것은 저장하지 않아 전체를 골라도 다시 들어오면 Claude Code 하나만 보였음, 2026-12-18 소유자 재지적).
export const PICKED_KEY = 'ohabout.consent.providers';
export function readPicked(spaceId, store = globalThis.localStorage) {
  try {
    const list = JSON.parse(store?.getItem(PICKED_KEY) || '{}')?.[spaceId];
    return Array.isArray(list) ? CHAT_PLATFORM_IDS.filter((p) => list.includes(p)) : null;
  } catch { return null; }
}
export function writePicked(spaceId, list, store = globalThis.localStorage) {
  try {
    let all = {};
    try { all = JSON.parse(store.getItem(PICKED_KEY) || '{}') || {}; } catch { /* 깨진 값은 새로 씀 */ }
    store.setItem(PICKED_KEY, JSON.stringify({ ...all, [spaceId]: CHAT_PLATFORM_IDS.filter((p) => list.includes(p)) }));
  } catch { /* 남기지 못해도 이번에는 그대로 */ }
}

/** 이 워크스페이스(전체 또는 그 채널)에 허용이 하나라도 저장된 플랫폼(목록 순서). 없으면 첫 플랫폼 하나. 고른 기록(readPicked)이 없을 때만 씀. ids: 연결한 플랫폼 */
export function savedProviders(grants, spaceId, perChannel, ids = CHAT_PLATFORM_IDS) {
  const saved = new Set();
  for (const g of grants || []) {
    if (scopes.includes(g.scope) && g.allowed !== false && (g.spaceId === spaceId || perChannel.has(g.roomId))) saved.add(g.provider);
  }
  const list = ids.filter((p) => saved.has(p));
  return list.length ? list : ids.slice(0, 1);
}

// The server returns the effective list after every change, including channels retained on a partial opt-out.
export default function WorkspaceConsent({ ui, rooms = [], spaces = [], grants, onChange, roomId, spaceId, busy, ids = CHAT_PLATFORM_IDS }) {
  const { t } = useT();
  const { Section, Select } = ui;
  const [picked, setPicked] = useState(null);
  const [chosen, setChosen] = useState(null);
  const [open, setOpen] = useState(null);
  const saving = useRef(false);
  const joined = rooms.filter(eligible);
  const active = roomId && joined.find((r) => r.id === roomId);
  const options = spaces.filter((s) => Number.isSafeInteger(s.id) && s.id > 0 && s.joined !== false && !s.deleted);
  const id = active?.spaceId || options.find((s) => s.id === picked)?.id
    || options.find((s) => s.id === spaceId)?.id || options[0]?.id || joined[0]?.spaceId;
  if (!id || (roomId && !active)) return <Section footer={t('composer.permissions.empty')} />;
  const workspace = options.find((s) => s.id === id);
  const channels = joined.filter((r) => r.spaceId === id && r.id !== active?.id);
  if (active) channels.unshift(active);
  // A single channel opt-out can split a workspace into thousands of explicit grants.
  // Check each channel against only its own rows and this workspace.
  const perChannel = new Map(channels.map((r) => [r.id, []]));
  const whole = [];
  for (const g of grants || []) {
    if (g.spaceId === id) whole.push(g);
    else perChannel.get(g.roomId)?.push(g);
  }
  // 다시 들어오면 이 워크스페이스에서 마지막으로 고른 플랫폼 그대로, 고른 기록이 없으면 허용을 저장한 플랫폼을 모두 고른 채로 보여요(2026-12-18 소유자 사진).
  // 연결한 플랫폼(ids)만: 고른 기록에 지금 연결하지 않은 플랫폼이 있으면 빼고 보여요(기록은 그대로라 다시 연결하면 돌아와요).
  const providers = ((chosen?.id === id ? chosen.list : null) ?? readPicked(id) ?? savedProviders(grants, id, perChannel, ids)).filter((p) => ids.includes(p));
  const choose = (list) => { setChosen({ id, list }); writePicked(id, list); };
  const disabled = !!busy || !Array.isArray(grants);
  const children = channels.map((room) => permissions(room, providers, id, perChannel.get(room.id).concat(whole)));
  const covered = new Set(children.flatMap(({ on }) => Array.from(on, (g) => g.scope)));
  const parent = permissions(null, providers, id, whole, covered);
  const allowed = children.filter(({ on }) => on.size).length;

  async function save(changes) {
    if (saving.current || disabled || !changes.length) return;
    saving.current = true;
    choose(providers);
    try { await onChange(changes); } catch { /* The owning settings screen shows the failure. */ }
    finally { saving.current = false; }
  }

  const row = (key, title, state) => <PermissionsRow key={key} ui={ui} title={title} state={state}
    expanded={open === key} expand={() => setOpen(open === key ? null : key)}
    save={save} disabled={disabled || !providers.length} />;

  return <div className="workspace-consent" aria-busy={disabled}>
    {!active && options.length > 1 && <Section>
      <Select label={t('composer.permissions.space')} value={id} disabled={disabled}
        options={options.map((s) => ({ value: s.id, label: s.name || '#' + s.id }))}
        onChange={(value) => { setPicked(Number(value)); setOpen(null); }} />
    </Section>}
    <ProviderPicker ui={ui} ids={ids} selected={providers} onChange={choose} disabled={disabled} />
    {!!providers.length && <>
      {/* 위에서 워크스페이스를 고르면 그 이름이 이미 보이니 묶음 제목으로 되풀이하지 않아요. */}
      <Section title={!active && options.length > 1 ? undefined : workspace?.name || '#' + id} footer={t('composer.permissions.coverage')}>
        {row('space', t('composer.permissions.allChannels'), parent)}
      </Section>
      {!!channels.length && <Section title={t('composer.permissions.count', { allowed, total: channels.length })}
        footer={t('composer.permissions.exclude')}>
        {children.map((entry) => row(entry.room.id, entry.room.title || '#' + entry.room.id, entry))}
      </Section>}
    </>}
  </div>;
}
