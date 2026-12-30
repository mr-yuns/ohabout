import React, { useEffect, useRef, useState } from 'react';
import { CHAT_PLATFORM_IDS } from '../../electron/agentPlatforms.mjs';
import { providerName, sendsNow, spaceEligible } from '../lib/botConsent.js';
import { visibleInSpace } from '../lib/spaceGroups.js';
import { useT } from '../lib/i18n.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import AgentIcon from './AgentIcon.jsx';
import './WorkspaceConsent.css';

const scopes = ['bot', 'service', 'workspace', 'game'];
// 내가 쓴 글(context)은 봇을 부를 때 함께 물으므로 그 아래 줄에 둬요. 워크스페이스 전체를 저장하지 못하는 옛 서버(together 없음)면 두지 않아요
const withPosts = ['bot', 'context', 'service', 'workspace', 'game'];
const eligible = (r) => r.joined !== false && spaceEligible({ roomId: r.id, scope: 'bot' }, r);

/**
 * "다른 사람이 부를 때"(BotConsentSettings·폰 AiConsentSettings)의 플랫폼 스위치: 고른 대화의 구성원이 봇에 쓰는 플랫폼마다 한 줄(lib/roomPlatforms.js useRoomPlatforms).
 * grantOf(플랫폼) → 그 스위치가 바꾸는 허용 하나. 터미널 전용 플랫폼 줄은 두지 않아요.
 */
export function PlatformSwitches({ ui, found, saved, grantOf, onChange, disabled, wait }) {
  const { t } = useT();
  const { Switch, Note } = ui;
  if (found.loading) return wait; // 이미 허용한 줄을 먼저 그리면 나머지가 뒤에 끼어들며 스위치 자리가 밀려요
  if (!found.ids.length) return <Note>{t(found.failed ? 'common.loadFail' : 'composer.consent.noBots')}</Note>;
  return found.ids.map((id) => {
    const grant = grantOf(id);
    return <Switch key={id} label={providerName(id)} icon={<AgentIcon icon={agentIconOf(id)} label="" size={18} />} checked={sendsNow(saved, grant)} disabled={disabled} onChange={(allowed) => onChange(grant, allowed)} />;
  });
}

/** 이 플랫폼의 용도 줄(uses) 가운데 켜진 것: 채널이면 그 채널(또는 워크스페이스 전체), 아니면 워크스페이스 전체에 둔 것만. saved: { grants, revoked } */
function permissions(room, provider, spaceId, saved, uses) {
  const target = room ? { roomId: room.id } : { spaceId };
  const items = uses.map((scope) => ({ ...target, scope, provider, version: 1 }));
  return { items, on: new Set(items.filter((item) => sendsNow(saved, item)).map((g) => g.scope)) };
}

// 보고 있던 플랫폼은 허용과 따로 이 기기에 워크스페이스마다 남겨요(Mac·폰 같은 부품). 고르기만 하고 나가도 다시 들어오면 그대로예요(2026-12-18 소유자 재지적).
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

/** 이 스위치들의 허용이 하나라도 저장된 플랫폼(목록 순서): 연결을 알 수 없을 때 고를 수 있는 플랫폼(이미 허용한 것을 끌 수 있게). 다른 용도(내 글을 참고 자료로 등)는 그 줄에서 꺼요. */
export const grantedIds = (grants) => CHAT_PLATFORM_IDS.filter((p) => (grants || []).some((g) => g.provider === p && g.allowed !== false && scopes.includes(g.scope)));

/** 고를 플랫폼: 연결한 것(ids). 아직 모르면 허용이 저장된 것이고, 그동안 마지막 허용을 꺼도 보이던 플랫폼은 남아요(다시 켤 수 있게). */
export function useShownIds(ids, grants) {
  const seen = useRef([]);
  if (ids) return ids;
  const now = grantedIds(grants);
  seen.current = CHAT_PLATFORM_IDS.filter((p) => seen.current.includes(p) || now.includes(p));
  return seen.current;
}

/** 이 워크스페이스(전체 또는 그 채널)에 허용이 하나라도 저장된 플랫폼(목록 순서). 없으면 첫 플랫폼 하나. 고른 기록(readPicked)이 없을 때만 씀. ids: 연결한 플랫폼 */
export function savedProviders(grants, spaceId, perChannel, ids = CHAT_PLATFORM_IDS) {
  const saved = new Set();
  for (const g of grants || []) {
    if (withPosts.includes(g.scope) && g.allowed !== false && (g.spaceId === spaceId || perChannel.has(g.roomId))) saved.add(g.provider);
  }
  const list = ids.filter((p) => saved.has(p));
  return list.length ? list : ids.slice(0, 1);
}

/**
 * 방 목록은 30개씩 쪽으로 와서(lib/roomFeed.js), 덜 받은 채로는 오래된 대화의 허용이 빠져요. 이 설정 화면이 열려 있는 동안 나머지를 이어 받아요.
 * more: 목록 끝의 상태(roomsMore, 끝까지 받았으면 null). 받지 못했으면 멈추고, 목록이 다시 받아지면 이어서 받아요.
 */
export function useRestOfRooms(more) {
  const ready = !!more && !more.loading && !more.failed;
  useEffect(() => { if (ready) more.onMore(() => false); }, [ready]); // () => false: 보일 줄이 늘 때까지가 아니라 한 번에 받을 수 있는 만큼(5쪽)
}

/** 용도 스위치 아래의 묶음(Mac·폰의 Board 가 함께 씀): 채널, 그리고 다이렉트 메시지. 다르게 둔 것은 바로 보이고 나머지는 접은 한 줄(more)이에요. 다이렉트 메시지는 위에 견줄 값이 없어 그 값을 함께 적어요 */
export function consentGroups(t, { differs, others, dms }) {
  const names = (g, a, b, c) => ({ ...g, title: t('composer.permissions.' + a, { count: g.differs.length }), more: t('composer.permissions.' + (g.differs.length ? b : c), { count: g.others.length }) });
  const all = names({ id: 'all', differs, others }, 'differs', 'others', 'everyOne');
  if (!dms) return [all];
  const dm = names({ id: 'dm', ...dms }, 'dmDiffers', 'dmOthers', 'dms');
  return [all, { ...dm, more: `${dm.more}\u00a0· ${dms.value}` }]; // 붙임 빈칸: 줄이 접혀도 가운뎃점이 다음 줄 맨 앞에 오지 않게
}

// The server returns the effective list after every change, including channels retained on a partial opt-out.
// revoked: 거둔 것(정한 적이 없는 [작업 공간]은 켜짐으로 보여요).
// failed: 바꾸지 못했을 때 스위치 가까이에 둘 한 줄(부르는 쪽의 부품). 저절로 사라지지 않고 다음에 바꿀 때 사라져요.
// together: 내가 쓴 글도 워크스페이스 전체로 저장하는 서버(readConsents)
// dms: 다이렉트 메시지도 채널과 같은 줄로 보이고 끌 수 있게(설정 화면). 채널 하나나 처음 설정에서는 두지 않아요.
// mine: (플랫폼) → 그 플랫폼에 내가 직접 시킬 때의 허용 줄들(설정 화면). 스위치 묶음들 아래에 둬요.
// emptyNote: 연결한 플랫폼을 아직 확인하지 못했고 허용해 둔 것도 없을 때의 한 줄("연결한 에이전트가 없어요"라고 단정하지 않게). 허용해 둔 것이 있으면 그것만 보이고 부르는 쪽이 조용히 다시 확인해요.
export default function WorkspaceConsent({ ui, rooms = [], spaces = [], grants, revoked, onChange, roomId, spaceId, busy, ids = CHAT_PLATFORM_IDS, emptyNote = '', failed = null, dms: withDms = false, together = false, mine = null }) {
  const { t } = useT();
  const { Section, Board } = ui;
  const [picked, setPicked] = useState(null); // 고른 워크스페이스
  const [tab, setTab] = useState(null); // 보고 있는 플랫폼 하나
  const [spot, setSpot] = useState(null); // 마지막으로 바꾼 곳: 채널 번호, 워크스페이스 전체면 null(failed 를 그 묶음 아래에 둠)
  const saving = useRef(false);
  const joined = rooms.filter(eligible);
  const active = roomId && joined.find((r) => r.id === roomId);
  const options = spaces.filter((s) => Number.isSafeInteger(s.id) && s.id > 0 && s.joined !== false && !s.deleted);
  const id = active?.spaceId || options.find((s) => s.id === picked)?.id
    || options.find((s) => s.id === spaceId)?.id || options[0]?.id || joined[0]?.spaceId;
  if (!id || (roomId && !active)) return <Section footer={t('composer.permissions.empty')} />;
  // 고를 플랫폼이 없으면(연결한 것도, 확인하지 못했을 때 허용해 둔 것도 없음) 스위치를 두지 않고 까닭만 보여요.
  if (!ids.length) return <Section footer={emptyNote || t('composer.permissions.noAgents')} />;
  const workspace = options.find((s) => s.id === id);
  const channels = joined.filter((r) => r.spaceId === id && r.id !== active?.id);
  if (active) channels.unshift(active);
  // A single channel opt-out can split a workspace into thousands of explicit grants.
  // Check each channel against only its own rows and this workspace.
  // 다이렉트 메시지는 대화 목록과 같은 워크스페이스에 보여요(서버는 거의 모두 전체 워크스페이스에 저장해서, 저장된 곳만 보면 팀 워크스페이스에서는 찾을 수 없어요)
  const dms = withDms && !active ? rooms.filter((r) => r.dm && r.joined !== false && !r.archived && (r.spaceId === id || visibleInSpace(r, workspace))) : [];
  const perChannel = new Map([...channels, ...dms].map((r) => [r.id, []]));
  const perOff = new Map([...channels, ...dms].map((r) => [r.id, []]));
  const dmIds = new Set(dms.map((r) => r.id));
  const sort = (list, rooms) => (list || []).filter((g) => {
    if (!g.spaceId) rooms.get(g.roomId)?.push(g);
    else if (g.spaceId !== id) for (const one of g.roomIds || []) if (dmIds.has(one)) rooms.get(one).push(g); // 다이렉트 메시지가 저장된 다른 워크스페이스에서 거둔 것
    return g.spaceId === id;
  });
  const whole = { grants: sort(grants, perChannel), revoked: sort(revoked, perOff) };
  const disabled = !!busy || !Array.isArray(grants);
  // 플랫폼 하나를 고르고 그 플랫폼의 값만 보여요: 용도 줄들은 워크스페이스 전체 값, 채널은 다르게 둔 것만 따로(Mac·폰 같은 값).
  // 다시 들어오면 이 워크스페이스에서 마지막으로 본 플랫폼, 기록이 없으면 허용을 저장한 첫 플랫폼(지금 연결한 것 가운데).
  const one = ids.includes(tab) ? tab : (readPicked(id) ?? savedProviders(grants, id, perChannel, ids)).find((p) => ids.includes(p)) || ids[0];
  const pick = (provider) => { setTab(provider); writePicked(id, [provider]); };

  async function save(changes) {
    if (saving.current || disabled || !changes.length) return;
    saving.current = true;
    pick(one);
    setSpot(changes[0].spaceId ? null : changes[0].roomId);
    try { await onChange(changes); } catch { /* The owning settings screen shows the failure. */ }
    finally { saving.current = false; }
  }

  const usesOf = (state, inherit = null) => state.items.map((g) => {
    const checked = state.on.has(g.scope);
    return { scope: g.scope, label: t('composer.permissions.use.' + g.scope), checked, note: '', differs: inherit ? checked !== inherit.has(g.scope) : false, change: (allowed) => save([{ ...g, allowed }]) };
  });
  const uses = together ? withPosts : scopes;
  const stateOf = (r) => permissions(r, one, id, { grants: perChannel.get(r.id).concat(whole.grants), revoked: perOff.get(r.id).concat(whole.revoked) }, uses);
  const perRoom = channels.map(stateOf);
  // 채널 하나를 끄면 서버는 워크스페이스 허용을 나머지 채널의 허용으로 나눠요(앞으로 참여할 채널은 빠짐). 그때도 켠 채널이 더 많으면 켠 것으로 보이고 까닭을 적어요.
  const noted = usesOf(permissions(null, one, id, whole, uses)).map((u) => {
    const most = !u.checked && perRoom.length > 1 && perRoom.filter((s) => s.on.has(u.scope)).length * 2 > perRoom.length;
    return most ? { ...u, checked: true, note: t('composer.permissions.noFuture') } : u;
  });
  // 켠 용도가 모두 같은 까닭이면 줄마다 되풀이하지 않고 묶음 설명에 한 번만 적어요
  const partial = noted.filter((u) => u.note).length;
  const same = partial > 0 && partial === noted.filter((u) => u.checked).length;
  const wholeUses = same ? noted.map((u) => ({ ...u, note: '' })) : noted;
  const reach = same ? [t('composer.permissions.noFuture'), t('composer.permissions.dmOut')].join(' · ') : t(partial ? 'composer.permissions.dmOut' : 'composer.permissions.future');
  const base = new Set(wholeUses.filter((u) => u.checked).map((u) => u.scope));
  const valueOf = (uses) => {
    const on = uses.filter((u) => u.checked);
    if (!on.length) return t('composer.permissions.none');
    return on.length === uses.length ? t('composer.permissions.all') : t('composer.permissions.only', { names: on.map((u) => t('composer.permissions.short.' + u.scope)).join('·') });
  };
  const lines = channels.map((r, i) => {
    const uses = usesOf(perRoom[i], base);
    return { key: r.id, title: r.title || t('composer.consent.leftRoom'), uses, value: valueOf(uses), differs: uses.some((u) => u.differs), reset: () => save(uses.filter((u) => u.differs).map((u) => ({ roomId: r.id, scope: u.scope, provider: one, version: 1, allowed: base.has(u.scope) }))) };
  });
  // 다이렉트 메시지에는 워크스페이스 전체 값이 없어 가장 많은 값을 기준으로 삼고(같은 수면 정한 적 없는 값), 다르게 둔 것만 따로 보여요. 되돌릴 "모두와 같게"는 없어요
  const perDm = dms.map(stateOf);
  const common = new Set(uses.filter((scope) => { const more = perDm.filter((s) => s.on.has(scope)).length * 2 - perDm.length; return more > 0 || (more === 0 && scope === 'workspace'); }));
  const direct = dms.map((r, i) => { const uses = usesOf(perDm[i], common); return { key: r.id, dm: true, title: r.title || t('composer.consent.leftRoom'), uses, value: valueOf(uses), differs: uses.some((u) => u.differs) }; });
  return <div className="workspace-consent" aria-busy={disabled}>
    <Board dms={direct.length ? { differs: direct.filter((l) => l.differs), others: direct.filter((l) => !l.differs), value: valueOf(uses.map((scope) => ({ scope, checked: common.has(scope) }))) } : null}
      mine={mine?.(one)} disabled={disabled} failed={failed} failedAt={spot} ids={ids} picked={one} onPick={pick} reach={reach}
      space={!active && options.length > 1 ? { value: id, options: options.map((s) => ({ value: s.id, label: s.isDefault ? t('nav.allWorkspaces') : s.name || t('composer.consent.leftSpace') })), onChange: (value) => setPicked(Number(value)) } : null}
      spaceName={workspace?.isDefault ? t('nav.allWorkspaces') : workspace?.name || t('composer.consent.leftSpace')} whole={wholeUses} differs={lines.filter((l) => l.differs)} others={lines.filter((l) => !l.differs)} />
  </div>;
}
