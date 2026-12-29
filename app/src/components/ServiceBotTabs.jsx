import React, { useState } from 'react';
import { Confirm, Icon, IconButton, Menu, MenuItem } from '../ui.jsx';
import { useBusy } from './ServiceBotParts.jsx';
import { useKept } from '../lib/keptDraft.js';
import HookReceipt, { CopyRow } from './ServiceBotHook.jsx';
import { PRESET_LABEL, hookWaits } from '../lib/serviceBots.js';
import { eventText } from '../lib/svcText.js';
import { onBot, useSvcRead } from '../lib/svcRead.js';
import { tTable } from '../lib/tTable.js';
import { useT } from '../lib/i18n.jsx';
import { num, agoText } from '../lib/format.js';

// 봇의 연결 자료(useBotConnectors)와 웹훅 받기 주소 하나(HookRow). 연결 화면은 SvcConnList.jsx 예요.

const hookRejection = tTable('bots.hk.rej', ['signature', 'too_large', 'rate']);
const SKIPPED = ['event', 'project', 'branch', 'nothing_to_post', 'paused'];

/** 웹훅 받기 주소 하나: 주소 복사, 비밀값 바꾸기·지우기(⋯), 받은 기록(감사 기록 hook_call·hook_reject, 최근 50) */
export function HookRow({ bot, trg, calls, svc, onToast, onTab }) {
  const { t } = useT();
  const [secret, setSecret] = useKept(`hook:${svc.scope}:${trg.id}:secret`, ''); // 한 번만 보이는 새 비밀값: 다른 화면에 갔다 와도 [다 했어요]까지 메모리에
  const [asking, setAsking] = useState(false);
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [menu, setMenu] = useState(null);
  const [busy, run] = useBusy();
  const rotate = () => run('rotate', async () => {
    try { const r = await window.room.api('POST', `/api/svc-bots/${bot.id}/triggers/${trg.id}/rotate`, {}); setSecret(r.hook.secret); } catch (e) { onToast(e.message, null, 'error'); } finally { setAsking(false); }
  });
  const drop = () => run('drop', async () => {
    try { await window.room.api('DELETE', `/api/svc-bots/${bot.id}/triggers/${trg.id}`); await svc.loadBot(bot.id); } catch (e) { onToast(e.message, null, 'error'); } finally { setDeleting(false); }
  });
  const mine = calls.filter((c) => String(c.extId) === String(trg.id));
  const name = `${PRESET_LABEL[trg.hook?.preset] || PRESET_LABEL.generic}${trg.action === 'raw' ? ` · ${t('bots.hk.raw')}` : ''}`;
  return (
    <section className="svc-one-sec">
      <h3>{name}<small>{trg.hook?.lastAt ? t('bots.hk.last', { ago: agoText(trg.hook.lastAt) }) : t('bots.hk.noneYet')}</small><span className="grow" />
        <IconButton label={t('bots.ct.manageLabel', { label: name })} active={!!menu} disabled={!!busy} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.More size={16} /></IconButton>
      </h3>
      {menu ? (
        <Menu anchor={menu} align="right" width={220} label={t('bots.ct.manageLabel', { label: name })} onClose={() => setMenu(null)}>
          <MenuItem icon={<Icon.Edit size={14} />} onClick={() => { setMenu(null); onTab('triggers', { trigger: trg.id }); }}>{t('bots.svcList.toAuto')}</MenuItem>
          <MenuItem icon={<Icon.Lock size={14} />} onClick={() => { setMenu(null); setAsking(true); }}>{t('bots.hk.rotate')}</MenuItem>
          <MenuItem icon={<Icon.Trash size={14} />} danger onClick={() => { setMenu(null); setDeleting(true); }}>{t('bots.action.delete')}</MenuItem>
        </Menu>
      ) : null}
      {secret ? <HookReceipt hook={{ url: trg.hook?.url || '', secret }} preset={trg.hook?.preset} onDone={() => setSecret(undefined)} /> : <CopyRow label={t('bots.svcChat.hookUrl')} value={trg.hook?.url || ''} />}
      {/* 템플릿이 만든 주소는 비밀값을 보여 준 적이 없어요: 아직 아무도 부르지 않았으니 묻지 않고 새로 만들어 보여 줘요 */}
      {!secret && hookWaits(trg) && <p className="svc-one-note">{t('bots.hk.needSecret')} <button type="button" className="link-btn" disabled={!!busy} onClick={rotate}>{t('bots.hk.newSecret')}</button></p>}
      {deleting && <Confirm title={t('bots.hk.deleteAsk')} danger confirmLabel={t('bots.action.delete')} onConfirm={drop} onClose={() => setDeleting(false)}>{t('bots.hk.deleteBody')}</Confirm>}
      {asking && <Confirm title={t('bots.hk.rotateAsk')} danger confirmLabel={t('bots.hk.rotate')} onConfirm={rotate} onClose={() => setAsking(false)}>{t('bots.hk.rotateBody')}</Confirm>}
      <button type="button" className="svc-one-more" aria-expanded={open} onClick={() => setOpen(!open)}><Icon.Right size={12} />{t('bots.svcList.recent')} <small>{mine.length ? num(mine.length) : ''}</small></button>
      {open && (
        <div className="svc-calls">
          {!mine.length && <small className="svc-mut">{t('bots.hk.noCalls')}</small>}
          {mine.map((c) => {
            const [code, ...rest] = String(c.detail || '').split(':');
            const no = c.action === 'hook_reject';
            const ok = code === '202' && !SKIPPED.includes(rest[0]);
            return (
              <div key={c.id} className="svc-call">
                <span>{agoText(c.at)}</span>
                <span className={no ? 'bad' : undefined}>{no ? t('bots.hk.reject') : ok ? t('bots.hk.accepted') : t('bots.hk.filtered')}</span>
                <span>{no ? hookRejection[code] || code : SKIPPED.includes(rest[0]) ? '' : eventText(rest.join(':'))}</span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/**
 * 봇의 연결 자료: 이 봇의 연결(GET /api/svc-bots/:id/connectors)과 서버의 공급자·내 연결·공개 주소 상태(GET /api/svc-connect).
 * 서버가 외부 연결을 켜지 않았으면(features.svcBotConnectors 없음) 읽지 않아요. error: 읽지 못함(앞에 읽은 것은 그대로).
 */
export function useBotConnectors(bot, user) {
  const on = user?.features?.svcBotConnectors === true;
  const own = useSvcRead(`connectors:${bot.id}`, () => window.room.api('GET', `/api/svc-bots/${bot.id}/connectors`), { on, watch: onBot(bot.id) });
  const all = useSvcRead('connect', () => window.room.api('GET', '/api/svc-connect'), { on });
  return {
    on, connectors: own.data?.connectors || [], providers: all.data?.providers || [], mine: all.data?.mine || [], identities: all.data?.identities || [], server: all.data?.server || null, google: all.data?.google || null, admin: !!all.data?.admin,
    loaded: !on || !!(own.data && all.data), error: own.error || all.error, load: () => Promise.all([own.load(), all.load()]),
  };
}
