// 봇이 낸 설정 제안 카드(Mac components/ServiceBotSetup.jsx 와 같은 카드·같은 확인). 단추를 누르면 이 폰이 Mac 에 적용을 부탁해요(remote svcBots.applySetup).
// 제안 여럿이면 한 카드에 모아 체크하고 한 번에 켜요. 승인 방식을 넓히는 제안은 Mac 과 같은 확인을 받고, 모은 카드에서는 처음에 꺼 둬요.
// 폰에서 적용할 수 없는 제안(연결·웹훅 등, st 'mac')도 같은 카드로 내용을 보이고 켜는 단추 자리에 Mac 에서 한다고만 적어요(옛 Mac 은 수만, svcBots.js runItem). 끝난 표시(나중에·켰어요)는 Mac 처럼 이 기기에 남겨요.
// 자동 실행을 켜는 제안의 보내기 허용은 다른 기기에서 켠 자동 실행과 같이 따로 물어요(Mac autoConsent → 봇 화면의 물음).
import React, { useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { setupCard, setupLine, widensPermission } from '@app/lib/serviceBots.js';
import { ConfirmSheet, Icon, errorText, haptic } from './parts.jsx';

const DONE_KEY = (bot, run, i) => `svcbot:setup:${bot}:${run}:${i}`;
const readDone = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
const writeDone = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const FORM_TYPES = ['schedule', 'webhook', 'rule']; // Mac 은 [고치기]가 폼으로 이어지는 제안([나중에] 없음). 폰에는 폼이 없어 켜기만
const SAVED = ['settings', 'permission'];

/** 봇 화면이 받은 지금 설정(remoteSvc open 의 bot) */
const settingsOf = (bot) => ({ platform: bot.platform || '', model: bot.model || '', effort: bot.effort || '', permission: bot.permission || 'ask' });
const wasOf = (s, bot) => (s.type === 'permission' ? { permission: bot.permission || 'ask' } : { platform: bot.platform || '' });
const failText = (e, t) => (e?.code === 'stale' ? t('bots.st.stale') : errorText(e));

function KindIcon({ s, size = 12 }) {
  if (s.type === 'rule') return s.provider === 'jira' ? <Icon.Ticket size={size} /> : s.provider === 'gmail' ? <Icon.Mail size={size} /> : s.provider === 'calendar' ? <Icon.Calendar size={size} /> : <Icon.Branch size={size} />;
  if (s.type === 'schedule') return <Icon.Clock size={size} />;
  return s.type === 'place' ? <Icon.Channels size={size} /> : s.type === 'who' ? <Icon.People size={size} /> : s.type === 'permission' ? <Icon.Shield size={size} /> : s.type === 'settings' ? <Icon.Sparkle size={size} /> : <Icon.At size={size} />;
}

/** 누가 부를 수 있나를 넓힐 때 닿는 사람들(Mac Reach 의 머리·설명) */
function Reach({ s }) {
  const { t } = useT();
  return (
    <div className="svc-reach">
      <b><Icon.Info size={13} />{s.whoCanAsk === 'room' ? t('bots.svcChat.reachRoom') : t('bots.svcChat.reachPeople', { n: s.people.length })}</b>
      <p>{t('bots.svcChat.reachBody')}</p>
    </div>
  );
}

/** 켜면 그 채널에 봇도 넣는다는 말(내 다른 봇이 있으면 바꾼다고) */
function JoinNote({ x, roomTitle }) {
  const { t } = useT();
  return <p className={`svc-q-note${x.swap ? ' warn' : ''}`}>{x.swap ? t('bots.svcChat.willSwap', { room: roomTitle(x.s.room), name: x.swap }) : t('bots.svcChat.willPlace', { room: roomTitle(x.s.room) })}</p>;
}

/** 끝난 제안 한 줄. 다른 기기에서 먼저 그렇게 했으면(done 없음) 지금 값만 ✓ 로 */
function DoneLine({ s, card, line, done }) {
  const { t } = useT();
  const said = s.type === 'settings' ? line.sub || line.title : line.title;
  return (
    <div className="svc-setup ended">
      {done?.later ? <span className="svc-mut">{t('bots.svcChat.later')} · {said}</span>
        : <span className="svc-setup-done"><Icon.Check size={13} />{done ? `${card.doneText} · ${said}` : said}</span>}
    </div>
  );
}

function ApplyButton({ busy, disabled, onClick, children }) {
  const { t } = useT();
  return <button type="button" className="btn sm primary" disabled={disabled || busy} aria-busy={busy || undefined} onClick={onClick}>{busy ? t('bots.svcChat.applying') : children}</button>;
}

/** 제안 하나의 카드. macOnly: 폰에서 적용할 수 없는 제안(내용만, 단추 없이) */
function SetupCard({ x, card, bot, roomTitle, apply, mark, macOnly = false }) {
  const { t } = useT();
  const s = x.s;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [widen, setWiden] = useState(false);
  const go = async (wide) => {
    setBusy(true); setError('');
    try { await apply([x.i], wide); mark(x.i, SAVED.includes(s.type) ? { was: wasOf(s, bot) } : {}); } catch (e) {
      if (e?.code === 'need_confirm' && !wide && s.type === 'permission') setWiden(true); // 그사이 다른 기기에서 승인 방식을 좁혔어요: Mac 과 같은 확인을 받고 다시
      else { haptic('bad'); setError(failText(e, t)); }
    } finally { setBusy(false); }
  };
  const press = () => { haptic('tap'); if (s.type === 'permission' && widensPermission(bot.permission, s.permission)) setWiden(true); else void go(false); };
  return (
    <div className="svc-setup">
      <div className="svc-setup-h">
        <span className="svc-setup-kind"><KindIcon s={s} />{card.kind}</span>
        <b>{card.title}</b>
      </div>
      {card.rows.length > 0 && (
        <dl className="svc-setup-rows">
          {card.rows.map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v == null || typeof v === 'object' ? (v ? `#${v.title || v.id}` : t('bots.svcChat.screenOnly')) : v}</dd></React.Fragment>)}
        </dl>
      )}
      {s.instructions ? <details className="svc-setup-text"><summary>{t('bots.svcChat.instructions')}</summary><p className="selectable">{s.instructions}</p></details> : null}
      {s.type === 'who' && s.whoCanAsk !== 'me' ? <Reach s={s} /> : null}
      {x.join ? <JoinNote x={x} roomTitle={roomTitle} /> : null}
      {error ? <p className="svc-setup-error" role="alert">{error}</p> : null}
      {macOnly ? <div className="svc-setup-f"><span className="grow" /><span className="svc-mut">{t('mobile.svcBots.applyOnMac')}</span></div> : <div className="svc-setup-f">
        <span className="grow" />
        {!FORM_TYPES.includes(s.type) ? <button type="button" className="btn sm text" disabled={busy} onClick={() => { haptic('tap'); mark(x.i, { later: true }); }}>{s.type === 'who' || s.type === 'permission' ? t('bots.svcChat.keep') : t('bots.svcChat.laterBtn')}</button> : null}
        <ApplyButton busy={busy} onClick={press}>{card.action}</ApplyButton>
      </div>}
      <ConfirmSheet open={widen} onClose={() => setWiden(false)} title={widen ? t(`bots.st.widen.${s.permission}`) : ''} confirm={t('bots.setup.action.change')} danger={s.permission === 'bypass'}
        onConfirm={async () => { setWiden(false); await go(true); }} />
    </div>
  );
}

/** 여러 제안을 한 카드에: 체크하고 [모두 켜기]. 승인 방식을 넓히는 줄은 처음에 꺼 둬요 */
function SetupGroup({ items, cardOf, bot, roomTitle, apply, mark }) {
  const { t } = useT();
  const widening = (s) => s.type === 'permission' && widensPermission(bot.permission, s.permission);
  const [off, setOff] = useState(() => new Set(items.filter((x) => widening(x.s)).map((x) => x.i)));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(null);
  const on = items.filter((x) => !off.has(x.i));
  const toggle = (i) => setOff((cur) => { const next = new Set(cur); if (next.has(i)) next.delete(i); else next.add(i); return next; });
  const go = async (wide) => {
    setBusy(true); setError('');
    try {
      await apply(on.map((x) => x.i), wide);
      const was = Object.assign({}, ...on.filter((x) => SAVED.includes(x.s.type)).map((x) => wasOf(x.s, bot)));
      for (const x of on) mark(x.i, SAVED.includes(x.s.type) ? { was } : {});
    } catch (e) {
      const perm = on.find((x) => x.s.type === 'permission')?.s.permission;
      if (e?.code === 'need_confirm' && !wide && perm) setAsk(perm); // 그사이 다른 기기에서 승인 방식을 좁혔어요: Mac 과 같은 확인을 받고 다시
      else { haptic('bad'); setError(failText(e, t)); }
    } finally { setBusy(false); }
  };
  // 켜는 일 가운데 봇이 아직 없는 채널에 올리는 것(‘채널에 넣기’ 줄이 따로 켜져 있으면 말하지 않아요)
  const joins = [...new Map(on.filter((x) => x.join && !on.some((y) => y.s.type === 'place' && y.s.room === x.s.room)).map((x) => [x.s.room, x])).values()];
  const press = () => { haptic('tap'); const w = on.find((x) => widening(x.s)); if (w) setAsk(w.s.permission); else void go(false); };
  return (
    <div className="svc-setup svc-setup-group" role="group" aria-label={t('bots.setup.group.title')}>
      <div className="svc-setup-h"><b>{t('bots.setup.group.title')}</b></div>
      <ul>
        {items.map((x) => {
          const line = setupLine(x.s, { card: cardOf(x.s), t, roomTitle, bot: { settings: settingsOf(bot) } });
          const checked = !off.has(x.i);
          return (
            <li key={x.i}>
              <label className="svc-check"><input type="checkbox" checked={checked} disabled={busy} onChange={() => { haptic('select'); toggle(x.i); }} />
                <span className="svc-setup-line"><b>{line.title}</b>{line.sub ? <small className={line.warn ? 'warn' : undefined}>{line.sub}</small> : null}</span></label>
              {x.s.type === 'who' && x.s.whoCanAsk !== 'me' && checked ? <Reach s={x.s} /> : null}
            </li>
          );
        })}
      </ul>
      {joins.map((x) => <JoinNote key={x.s.room} x={x} roomTitle={roomTitle} />)}
      {error ? <p className="svc-setup-error" role="alert">{error}</p> : null}
      <div className="svc-setup-f">
        <button type="button" className="btn sm text" disabled={busy} onClick={() => { haptic('tap'); for (const x of items) mark(x.i, { later: true }); }}>{t('bots.svcChat.laterBtn')}</button>
        <span className="grow" />
        <ApplyButton busy={busy} disabled={!on.length} onClick={press}>{on.length === items.length ? t('bots.setup.group.all') : t('bots.setup.group.some', { n: on.length })}</ApplyButton>
      </div>
      <ConfirmSheet open={!!ask} onClose={() => setAsk(null)} title={ask ? t(`bots.st.widen.${ask}`) : ''} confirm={t('bots.setup.action.change')} danger={ask === 'bypass'}
        onConfirm={async () => { setAsk(null); await go(true); }} />
    </div>
  );
}

/**
 * 실행 하나의 설정 제안들. items: Mac 이 준 것 [{ i, s, st: 'open' 폰에서 적용 | 'same' 이미 그렇게 | 'mac' Mac 에서만, join?, swap? }],
 * bot: 봇 화면의 bot(지금 설정), apply(picks, widen): Mac 에 적용을 부탁(끝나면 부른 쪽이 다시 읽음)
 */
export default function SvcSetups({ items, botId, runId, bot, roomTitle, apply }) {
  const { t } = useT();
  const [marks, setMarks] = useState({});
  const doneOf = (i) => (i in marks ? marks[i] : readDone(DONE_KEY(botId, runId, i)));
  const mark = (i, v) => { const d = { at: Date.now(), ...v }; writeDone(DONE_KEY(botId, runId, i), d); setMarks((m) => ({ ...m, [i]: d })); };
  const cardOf = (s, done) => setupCard(s, { roomTitle, botName: bot.name, settings: done?.was ? { ...settingsOf(bot), ...done.was } : settingsOf(bot) });
  const rows = items.map((x) => ({ ...x, done: doneOf(x.i) }));
  const open = rows.filter((x) => !x.done && x.st === 'open');
  const grouped = open.length > 1;
  const common = { bot, roomTitle, apply, mark };
  return (
    <div className="svcb-setups">
      {rows.map((x) => {
        if (x.st === 'mac' && !x.done) { const card = cardOf(x.s); return <SetupCard key={x.i} {...common} x={x} card={card.title ? card : { ...card, title: setupLine(x.s, { card, t, roomTitle, bot: { settings: settingsOf(bot) } }).title }} macOnly />; } // 연결 제안은 Mac 에서 따로 그리는 카드라 한 줄 제목으로
        if (x.done || x.st !== 'open') { const card = cardOf(x.s, x.done); return <DoneLine key={x.i} s={x.s} card={card} line={setupLine(x.s, { card, t, roomTitle, bot: { settings: settingsOf(bot) } })} done={x.done} />; }
        if (grouped) return x === open[0] ? <SetupGroup key="group" {...common} items={open} cardOf={cardOf} /> : null;
        return <SetupCard key={x.i} {...common} x={x} card={cardOf(x.s, x.done)} />;
      })}
    </div>
  );
}
