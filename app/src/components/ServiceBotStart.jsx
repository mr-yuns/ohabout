import React, { useState } from 'react';
import { Icon, IconButton, LoadingText, Menu, MenuItem, RoomTile } from '../ui.jsx';
import AgentIcon from './AgentIcon.jsx';
import { useBusy, useChatPlatforms } from './ServiceBotParts.jsx';
import { useSaveBotSettings } from './ServiceBotChips.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { aiLabelOf } from '../lib/format.js';
import { hookWaits, myOtherBotIn, roomsFirst, triggerTitle } from '../lib/serviceBots.js';
import { svcQueued } from '../lib/svcText.js';
import { useT } from '../lib/i18n.jsx';

// 새 봇의 홈 맨 위 "시작하기": 그 봇에 필요한 줄만, 끝난 줄은 ✓ 로 흐리게. 모두 끝나거나 ✕ 를 누르면 사라져요.
const NAMES = { github: 'GitHub', gitlab: 'GitLab', jira: 'Jira', slack: 'Slack' };
const flagKey = (id, what) => `svcbot:start:${what}:${id}`;
const flag = (id, what) => { try { return localStorage.getItem(flagKey(id, what)) === '1'; } catch { return false; } };
const setFlag = (id, what) => { try { localStorage.setItem(flagKey(id, what), '1'); } catch { /* 저장하지 못해도 이번 화면에서는 그대로 */ } };

/** 자동 실행이 기다리는 바깥 서비스(없으면 undefined) */
const serviceOf = (triggers) => triggers.map((x) => (x.kind === 'webhook' ? x.hook?.preset : x.kind)).find((id) => NAMES[id]);

const switchable = (triggers) => triggers.find((x) => hookWaits(x) === 'conn') || null;

const DOING = { needs_owner: () => 'bots.status.asks', running: () => 'bots.status.working', waiting_mac: (bot, queued) => (queued ? 'bots.homeTab.chipQueued' : bot.thisMac === false ? 'bots.homeTab.chipMac' : 'bots.svcChat.soon') };
const doingOf = (bot, runs, active) => DOING[runs.find((r) => DOING[r.state])?.state]?.(bot, svcQueued(bot, { ahead: runs.some((r) => ['running', 'needs_owner'].includes(r.state)), active })) || '';

/** 그 자동 실행의 결과가 가는 채널(봇 화면에만 남으면 null). 부르면 시작하는 것은 부른 그 채널에 답하니 넣어 둔 곳이 받을 곳이에요 */
const resultRoom = (x, bot) => (x.kind === 'mention' ? bot.places?.[0]?.roomId : x.targetRoom) || null;

/** 그 봇에 필요한 할 일 → [{ id, done, label, act, run, menu }] */
export function startSteps({ bot, triggers = [], runs = [], connected = {}, active = [], hereOnly = false, roomTitle = () => '' }, t) {
  const raw = triggers.length > 0 && triggers.every((x) => x.action === 'raw');
  const need = serviceOf(triggers);
  // 손으로 건 웹훅은 연결하지 않아도 돼요: 한 번이라도 받았으면 이어진 것으로 봐요
  const address = !need && triggers.some((x) => x.kind === 'webhook'); // 다른 도구가 부르는 봇: 그 도구에 받기 주소를 넣어야 시작해요
  const old = connected[need] ? switchable(triggers) : null; // 연결은 했는데 옛 받기 주소를 기다리는 자동 실행(예전에 만든 봇)
  const linked = (!!connected[need] && !old) || triggers.some((x) => x.kind === 'webhook' && x.hook?.lastAt);
  // 채널에 넣은 것만으로는 결과가 올라가지 않아요: 자동 실행마다 정한 곳만 받을 곳이에요. 모두 정해야 끝난 줄이고, 저절로 정하지 않아요(모르게 채널에 글이 올라가지 않게)
  const goes = triggers.map((x) => resultRoom(x, bot)), set = goes.every(Boolean), where = [...new Set(goes.filter(Boolean))].map(roomTitle).join(', ');
  const ai = bot.settings?.platform || '';
  return [
    !raw && { id: 'ai', done: !!ai, label: ai ? t('bots.start.aiDone', { name: aiLabelOf(ai) || ai }) : t('bots.start.ai'), act: t('bots.start.aiAct') },
    need && (old && !linked ? { id: 'switch', done: false, label: t('bots.start.switch', { name: NAMES[need] }), act: t('bots.start.switchAct') }
      : { id: 'conn', done: linked, label: t(linked ? 'bots.start.connDone' : 'bots.start.conn', { name: NAMES[need] }), act: t('bots.start.connAct') }),
    address && { id: 'hook', done: linked, label: t(linked ? 'bots.start.hookDone' : 'bots.start.hook'), act: t('bots.start.hookAct') },
    triggers.length > 0 && { id: 'place', done: set || hereOnly, label: set || hereOnly ? t('bots.start.placeDone', { name: where || t('bots.start.placeHereDone') }) : t('bots.start.place'), act: t('bots.start.placeAct') },
    // 하는 동안에는 단추 대신 상태를: 또 누르면 같은 일이 한 번 더 줄을 서요
    { id: 'try', done: runs.some((r) => r.state === 'done'), doing: doingOf(bot, runs, active), label: t('bots.start.try'), act: t('bots.start.tryAct') },
    triggers.length > 0 && { id: 'on', done: triggers.some((x) => x.state === 'on'), label: t('bots.start.on'), sub: triggerTitle(triggers[0], bot.name), act: t('bots.start.onAct') },
  ].filter(Boolean);
}

/** 일할 AI 고르기(시작하기 카드·봇 머리): 이 Mac 에 연결한 것만, 고르면 바로 저장. 모델·추론 강도는 대화 탭 칩에서. */
// onPicked(bot): 고른 뒤 이어서 할 일(일할 AI 를 정하지 않아 멈춘 [지금 하기]·[다시 시도])
export function PickAiMenu({ anchor, align, bot, svc, onToast, onClose, onPicked = null, onOpenApp = null }) {
  const { t } = useT();
  const ids = useChatPlatforms();
  const save = useSaveBotSettings(bot, svc, onToast);
  const pick = async (id) => {
    onClose();
    const patch = { platform: id, model: '', effort: '' };
    if (await save(patch)) onPicked?.({ ...bot, settings: { ...(bot.settings || {}), ...patch } });
  };
  return (
    <Menu anchor={anchor} align={align} width={240} label={t('bots.start.ai')} onClose={onClose} reflow={ids?.length ?? -1}>
      {ids === null && <p className="svc-menu-note" role="status"><LoadingText text={t('common.loading')} /></p>}
      {ids?.length === 0 && (onOpenApp
        ? <MenuItem icon={<Icon.Plug size={14} />} onClick={() => { onClose(); onOpenApp('ai'); }}>{t('bots.chips.connectAi')}</MenuItem>
        : <p className="svc-menu-note">{t('bots.chips.noPlatforms')}</p>)}
      {ids?.map((id) => <MenuItem key={id} icon={<AgentIcon icon={agentIconOf(id)} label={aiLabelOf(id)} size={15} />} onClick={() => void pick(id)}>{aiLabelOf(id)}</MenuItem>)}
    </Menu>
  );
}

/** 봇을 넣을 채널 고르기(시작하기 카드·봇 머리). 그 자리에 내 다른 봇이 있으면 누구 대신인지 함께. */
export function PickRoomMenu({ anchor, align, bot, svc, rooms, roomTitle, label, onPick, onClose, children = null }) {
  const { t } = useT();
  const swapHint = (roomId) => { const b = myOtherBotIn(svc.bots, bot.id, roomId); return b ? t('bots.start.placeSwap', { name: b.name }) : undefined; };
  const list = roomsFirst(rooms.filter((r) => !r.archived));
  return (
    <Menu anchor={anchor} align={align} width={280} label={label} onClose={onClose}>
      <div className="menu-scroll svc-pick-rooms">
        {list.map((r) => <MenuItem key={r.id} hint={swapHint(r.id)} icon={<RoomTile id={r.id} title={roomTitle(r.id)} size={16} />} onClick={() => { onClose(); onPick(r.id); }}>{roomTitle(r.id)}</MenuItem>)}
      </div>
      {!list.length && <p className="svc-menu-note">{t('bots.start.noRooms')}</p>}
      {children}
    </Menu>
  );
}

export default function ServiceBotStart({ bot, svc, rooms = [], roomTitle, triggers = [], runs = [], connected = {}, onTab, onTry, onToggle, onToast, onOpenApp = null }) {
  const { t } = useT();
  const [closed, setClosed] = useState(() => flag(bot.id, 'closed'));
  const [hereOnly, setHereOnly] = useState(() => flag(bot.id, 'here'));
  const [menu, setMenu] = useState(null);
  const [aiMenu, setAiMenu] = useState(null);
  const [busy, run] = useBusy();
  const steps = startSteps({ bot, triggers, runs, connected, active: svc.active, hereOnly, roomTitle }, t);
  const left = steps.filter((s) => !s.done);
  // 이미 스스로 일하고 결과도 낸 봇에는 띄우지 않아요(새 봇을 위한 카드라, 쓰던 봇의 결과를 밀어내지 않게)
  const working = triggers.some((x) => x.state === 'on') && runs.some((r) => r.state === 'done');
  if (closed || working || !left.length || svc.runs[bot.id] === undefined) return null;
  const place = (roomId) => run('place', async () => {
    try {
      await window.room.api('PUT', `/api/rooms/${roomId}/svc-bots/mine`, { botId: bot.id });
      for (const x of triggers) if (x.kind !== 'mention' && !resultRoom(x, bot)) await window.room.api('PATCH', `/api/svc-bots/${bot.id}/triggers/${x.id}`, { targetRoom: roomId });
      await svc.reloadBot(bot.id);
    } catch (e) { onToast(e.message, null, 'error'); }
  });
  const need = serviceOf(triggers);
  const go = (id, el) => {
    if (id === 'ai') setAiMenu(el);
    else if (id === 'conn') onTab('connections', { connect: need, jump: Date.now() });
    else if (id === 'switch') onTab('triggers', { trigger: switchable(triggers).id, jump: Date.now() });
    else if (id === 'hook') onTab('connections', { hooks: true, jump: Date.now() });
    else if (id === 'place') setMenu(el);
    else if (id === 'try') onTry?.();
    else onToggle(triggers[0]);
  };
  return (
    <section className="svc-start" aria-label={t('bots.start.title')}>
      <div className="svc-start-h">
        <h3>{t('bots.start.title')}</h3><span className="svc-start-n">{steps.length - left.length}/{steps.length}</span>
        <IconButton size="sm" label={t('bots.start.close')} onClick={() => { setFlag(bot.id, 'closed'); setClosed(true); }}><Icon.Close size={13} /></IconButton>
      </div>
      <ol>
        {(runs.length ? left : steps).map((s) => (
          <li key={s.id} className={s.done ? 'done' : undefined}>
            <span className="svc-start-mark" aria-hidden="true">{s.done && <Icon.Check size={12} />}</span>
            <span className="svc-start-t">{s.label}{s.sub && !s.done && <small>{s.sub}</small>}</span>
            {s.doing && !s.done && <span className="svc-start-now">{t(s.doing)}</span>}
            {!s.done && !s.doing && <button type="button" className={`btn sm${s === left[0] ? ' primary' : ''}`} disabled={!!busy} aria-haspopup={s.id === 'place' || s.id === 'ai' ? 'menu' : undefined} onClick={(e) => go(s.id, e.currentTarget)}>{s.id === 'try' && <Icon.Play size={12} />}{s.act}</button>}
          </li>
        ))}
      </ol>
      {aiMenu && <PickAiMenu anchor={aiMenu} align="right" bot={bot} svc={svc} onToast={onToast} onOpenApp={onOpenApp} onClose={() => setAiMenu(null)} />}
      {menu && (
        <PickRoomMenu anchor={menu} align="right" bot={bot} svc={svc} rooms={rooms} roomTitle={roomTitle} label={t('bots.start.place')} onPick={(id) => void place(id)} onClose={() => setMenu(null)}>
          <hr />
          <MenuItem icon={<Icon.ServiceBot size={15} />} onClick={() => { setMenu(null); setFlag(bot.id, 'here'); setHereOnly(true); }}>{t('bots.start.placeHere')}</MenuItem>
        </PickRoomMenu>
      )}
    </section>
  );
}
