import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Confirm, Icon, Menu, MenuItem } from '../ui.jsx';
import AgentIcon from './AgentIcon.jsx';
import { EffortBar, modelDefaultEffort } from './AiOptionsPanel.jsx';
import { useChatPlatforms } from './ServiceBotParts.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { aiLabelOf } from '../lib/format.js';
import { effortNowText, effortSteps } from '../lib/effort.js';
import { PERMISSIONS, permissionLabel } from '../lib/serviceBots.js';
import { isAcpPlatform } from '../../electron/agentPlatforms.mjs';
import { optionChoices, sortModels } from '../../electron/aiOptions.mjs';
import { useT } from '../lib/i18n.jsx';

// 봇 대화 입력칸의 칩(플랫폼 · 모델과 추론 강도 · 권한 방식 · 결과 올릴 곳): 누르면 그 자리에서 메뉴가 열리고, 고르면 봇 설정에 바로 저장해요.
// 설정 화면으로 넘어가지 않아요(소유자 요청 2026-12-13). 권한을 넓히는 고르기(나 대신 판단·모든 권한)만 확인을 한 번 받아요(설정 화면과 같은 규칙).

const PERM_RANK = { ask: 0, acceptEdits: 1, auto: 2, bypass: 3 };

/**
 * 봇 설정 저장(잠근 설정, 판 번호를 이어 받아 차례로). 빠르게 여러 번 바꿔도 앞 저장의 새 판으로 다음 저장을 보내요.
 * → save(patch, note): 저장하고 다시 읽은 뒤 note 를 알림으로
 */
export function useSaveBotSettings(bot, svc, onToast) {
  const { t } = useT();
  const cur = useRef({ settings: bot.settings || {}, rev: bot.rev });
  useEffect(() => { cur.current = { settings: bot.settings || {}, rev: bot.rev }; }, [bot.settings, bot.rev]);
  const chain = useRef(Promise.resolve());
  return (patch, note = '') => {
    chain.current = chain.current.then(async () => {
      try {
        const next = await window.room.svcBotSaveSettings(bot.id, { ...cur.current.settings, ...patch }, cur.current.rev);
        cur.current = { settings: next?.settings || { ...cur.current.settings, ...patch }, rev: Number.isSafeInteger(next?.rev) ? next.rev : cur.current.rev + 1 };
        await svc.reloadBot(bot.id);
        if (note) onToast(note);
      } catch (e) {
        onToast(e?.code === 'stale' ? t('bots.st.stale') : e.message, null, 'error');
        await svc.reloadBot(bot.id).catch(() => {});
      }
    });
    return chain.current;
  };
}

/** 플랫폼의 모델 목록(Claude·Codex 는 설치된 CLI 가 알려 준 목록, ACP 는 마지막에 받은 목록). 못 읽으면 빈 목록. */
function useModels(platform, on) {
  const [got, setGot] = useState({ platform: '', models: null });
  useEffect(() => {
    if (!on || !platform || got.platform === platform) return undefined;
    let live = true;
    Promise.resolve(window.room.aiInfo?.(platform, false, null))
      .then((info) => { if (live) setGot({ platform, models: Array.isArray(info?.models) ? info.models : [] }); }, () => { if (live) setGot({ platform, models: [] }); });
    return () => { live = false; };
  }, [platform, on]); // eslint-disable-line react-hooks/exhaustive-deps
  return got.platform === platform ? got.models : null;
}

function Chip({ label, title, open, onOpen, children, className = '' }) {
  return (
    <button type="button" className={`svc-cchip${className ? ` ${className}` : ''}`} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={title} onClick={(e) => onOpen(open ? null : e.currentTarget)}>
      {children}
      <Icon.Down size={11} className="svc-cchip-caret" />
    </button>
  );
}

/** 플랫폼 칩: 이 Mac 에서 연결한 대화형 플랫폼 가운데 고르기. 바꾸면 모델·추론 강도는 그 플랫폼의 기본값으로. */
export function PlatformChip({ bot, save }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const plat = bot.settings?.platform || '';
  const platforms = useChatPlatforms();
  const list = [...new Set([...(platforms || []), ...(plat ? [plat] : [])])];
  const pick = (id) => {
    setMenu(null);
    if (id === plat) return;
    void save({ platform: id, model: '', effort: '' }, t('bots.chips.platformSaved', { name: aiLabelOf(id) || id }));
  };
  return (
    <>
      <Chip label={t('bots.chips.platform')} title={t('bots.chips.platformTitle')} open={!!menu} onOpen={setMenu} className="svc-chip-plat">
        {plat ? <><AgentIcon icon={agentIconOf(plat)} label={aiLabelOf(plat)} size={13} />{aiLabelOf(plat) || plat}</> : <span className="warn">{t('bots.svcChat.pickPlat')}</span>}
      </Chip>
      {menu && (
        <Menu anchor={menu} up onClose={() => setMenu(null)} width={240} label={t('bots.chips.platform')} focusChecked>
          <div className="mode-head"><span className="menu-label">{t('bots.chips.platform')}</span></div>
          {platforms === null && <p className="svc-menu-note">{t('common.loading')}</p>}
          {platforms && !list.length && <p className="svc-menu-note">{t('bots.chips.noPlatforms')}</p>}
          {list.map((id) => (
            <MenuItem key={id} radio checked={plat === id} muted={!!platforms && !platforms.includes(id)} icon={<AgentIcon icon={agentIconOf(id)} label={aiLabelOf(id)} size={14} />} onClick={() => pick(id)}>
              {aiLabelOf(id) || id}{platforms && !platforms.includes(id) && <span className="mi-sub">{t('bots.st.notConnected')}</span>}
            </MenuItem>
          ))}
        </Menu>
      )}
    </>
  );
}

/** 모델 칩: 모델 + (그 플랫폼·모델이 추론 강도를 알면) 추론 강도 막대. 에이전트 대화의 모델 메뉴와 같은 막대예요. */
export function ModelChip({ bot, save }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const s = bot.settings || {};
  const plat = s.platform || '';
  const acp = isAcpPlatform(plat);
  const raw = useModels(plat, !!plat);
  const models = useMemo(() => (raw ? (acp ? raw : sortModels(raw.filter((m) => m.id !== 'default'))) : []), [raw, acp]);
  const [effort, setEffort] = useState(s.effort || '');
  useEffect(() => { setEffort(s.effort || ''); }, [s.effort]);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  if (!plat) return null;
  const choices = acp ? {} : optionChoices(plat, raw || [], s.model || '');
  const steps = effortSteps(choices.effort || []);
  const modelDefault = modelDefaultEffort(raw || [], s.model || '');
  const modelName = s.model ? models.find((m) => m.id === s.model)?.name || s.model : t('ai.chat.defaultModel');
  const effortText = steps.length && effort ? effortNowText(steps, effort, modelDefault, t('ai.chat.default')) : '';
  const pickModel = (id) => {
    setMenu(null);
    if (id === (s.model || '')) return;
    // 모델을 바꾸면 그 모델이 모르는 추론 강도는 기본값으로(에이전트 대화와 같은 규칙)
    const next = acp ? {} : optionChoices(plat, raw || [], id);
    const keep = (next.effort || []).some((c) => c.value === (s.effort || '') && c.value !== '');
    void save({ model: id, ...(keep ? {} : { effort: '' }) }, t('bots.chips.modelSaved', { name: id ? models.find((m) => m.id === id)?.name || id : t('ai.chat.defaultModel') }));
  };
  // 막대를 끄는 동안은 화면만 바꾸고, 멈추면 한 번 저장해요
  const pickEffort = (v, drag) => {
    setEffort(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { void save({ effort: v }, t('bots.chips.effortSaved', { name: effortNowText(steps, v, modelDefault, t('ai.chat.default')) })); }, drag ? 450 : 0);
  };
  return (
    <>
      <Chip label={t('ai.chat.model')} title={t('bots.chips.modelTitle')} open={!!menu} onOpen={setMenu} className="svc-chip-model">
        <span className="svc-cchip-text">{modelName}{effortText && <><i aria-hidden="true">·</i>{effortText}</>}</span>
      </Chip>
      {menu && (
        <Menu anchor={menu} up onClose={() => setMenu(null)} width={280} label={t('ai.chat.model')} reflow={`${s.model}|${steps.length}|${raw ? raw.length : -1}`}>
          <div className="mode-head"><span className="menu-label">{t('ai.chat.model')}</span></div>
          <div className="menu-scroll ai-opt-models">
            <MenuItem radio checked={!s.model} onClick={() => pickModel('')}>{t('ai.chat.defaultModel')}</MenuItem>
            {raw === null && <p className="svc-menu-note">{t('ai.chat.checking')}</p>}
            {models.map((m) => <MenuItem key={m.id} radio checked={s.model === m.id} onClick={() => pickModel(m.id)}>{m.name || m.id}</MenuItem>)}
          </div>
          {steps.length > 0 && <EffortBar steps={steps} value={effort} modelDefault={modelDefault} onChange={pickEffort} />}
          {raw && !steps.length && <p className="svc-menu-note">{t('bots.chips.noEffort', { name: aiLabelOf(plat) || plat })}</p>}
        </Menu>
      )}
    </>
  );
}

/** 권한 방식 칩: 네 가지 가운데 고르기. 넓히면(나 대신 판단·모든 권한) 확인을 받아요. */
export function PermissionChip({ bot, save }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const [widen, setWiden] = useState(null);
  const now = bot.settings?.permission || 'ask';
  const apply = (id) => save({ permission: id }, t('bots.chips.permSaved', { name: permissionLabel(id) }));
  const pick = (id) => {
    setMenu(null);
    if (id === now) return;
    if (PERM_RANK[id] > PERM_RANK[now] && (id === 'auto' || id === 'bypass')) setWiden(id);
    else void apply(id);
  };
  return (
    <>
      <Chip label={t('bots.st.permMode')} title={t('bots.chips.permTitle')} open={!!menu} onOpen={setMenu}>
        <Icon.Shield size={12} />{permissionLabel(now)}
      </Chip>
      {menu && (
        <Menu anchor={menu} up onClose={() => setMenu(null)} width={300} label={t('bots.st.permMode')} focusChecked>
          <div className="mode-head"><span className="menu-label">{t('bots.st.permMode')}</span></div>
          {PERMISSIONS.map((p) => (
            <MenuItem key={p.id} radio checked={now === p.id} onClick={() => pick(p.id)}>
              <span className="svc-menu-two"><b>{p.label}{p.id === 'ask' && <span className="svc-tag">{t('bots.tf.recommended')}</span>}</b><small>{p.sub}</small></span>
            </MenuItem>
          ))}
          <p className="svc-menu-note">{t('bots.chips.permNote')}</p>
        </Menu>
      )}
      {widen && <Confirm title={t(`bots.st.widen.${widen}`)} confirmLabel={t('bots.setup.action.change')} danger={widen === 'bypass'} onClose={() => setWiden(null)} onConfirm={async () => { const id = widen; setWiden(null); await apply(id); }} />}
    </>
  );
}

/** 결과 올릴 곳 칩(이번 대화만): 봇을 둔 채널·다이렉트 메시지 가운데 하나, 또는 봇 화면에만 */
export function TargetChip({ places, value, onChange }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const cur = places.find((p) => p.value === value);
  return (
    <>
      <Chip label={t('bots.svcChat.targetLabel')} title={t('bots.chips.targetTitle')} open={!!menu} onOpen={setMenu}>
        <Icon.Out size={12} /><span className="svc-cchip-text">{cur ? cur.label : t('bots.chips.targetNone')}</span>
      </Chip>
      {menu && (
        <Menu anchor={menu} up onClose={() => setMenu(null)} width={260} label={t('bots.svcChat.targetLabel')} focusChecked>
          <div className="mode-head"><span className="menu-label">{t('bots.svcChat.targetLabel')}</span></div>
          <MenuItem radio checked={value == null} onClick={() => { setMenu(null); onChange(null); }}>{t('bots.chips.targetNone')}</MenuItem>
          {places.map((p) => <MenuItem key={p.value} radio checked={value === p.value} icon={<Icon.Hash size={13} />} onClick={() => { setMenu(null); onChange(p.value); }}>{p.label}</MenuItem>)}
          <p className="svc-menu-note">{places.length ? t('bots.chips.targetNote') : t('bots.chips.targetEmpty')}</p>
        </Menu>
      )}
    </>
  );
}
