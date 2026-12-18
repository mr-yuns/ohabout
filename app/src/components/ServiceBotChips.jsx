import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Confirm, Icon, Menu, MenuItem } from '../ui.jsx';
import AgentIcon from './AgentIcon.jsx';
import AiOptionsPanel from './AiOptionsPanel.jsx';
import { platformRows, PlatformNotes } from './PlatformRows.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { aiLabelOf } from '../lib/format.js';
import { effortName } from '../lib/effort.js';
import { PERMISSIONS, permissionLabel } from '../lib/serviceBots.js';
import { isAcpPlatform } from '../../electron/agentPlatforms.mjs';
import { optionChoices, pickerModels, shownAiOptions } from '../../electron/aiOptions.mjs';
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

/**
 * 플랫폼의 ai:info(모델 목록·ACP 목록 상태). Claude·Codex 는 설치된 CLI 가 알려 준 목록, ACP 는 마지막에 받은 목록. 못 읽으면 빈 목록.
 * → [info | null(읽는 중), setInfo]
 */
function useAiInfo(platform, on) {
  const [got, setGot] = useState({ platform: '', info: null });
  useEffect(() => {
    if (!on || !platform || got.platform === platform) return undefined;
    let live = true;
    Promise.resolve(window.room.aiInfo?.(platform, false, null))
      .then((info) => { if (live) setGot({ platform, info: info && typeof info === 'object' ? info : { models: [] } }); }, () => { if (live) setGot({ platform, info: { models: [] } }); });
    return () => { live = false; };
  }, [platform, on]); // eslint-disable-line react-hooks/exhaustive-deps
  return [got.platform === platform ? got.info : null, (info) => setGot({ platform, info })];
}

function Chip({ label, title, open, onOpen, children, className = '', btnRef = null }) {
  return (
    <button ref={btnRef} type="button" className={`svc-cchip${className ? ` ${className}` : ''}`} aria-haspopup="menu" aria-expanded={open} aria-label={label} title={title} onClick={(e) => onOpen(open ? null : e.currentTarget)}>
      {children}
      <Icon.Down size={11} className="svc-cchip-caret" />
    </button>
  );
}

/**
 * 플랫폼·모델 칩 하나(2026-12-16 소유자: 채널·작업 공간 입력칸처럼 플랫폼과 모델을 한 번에): 채널 입력칸의 칩과 같은 두 칸 창(AiOptionsPanel)을 열어요.
 * 왼쪽은 이 Mac 에서 연결한 플랫폼(PlatformRows, 채널과 같은 줄·상태), 오른쪽은 고른 플랫폼의 모델·추론 강도. 고르면 봇 설정에 바로 저장하고 창은 그대로 둬요.
 * 봇 설정에 저장하는 것은 플랫폼·모델·추론 강도뿐이라 다른 세부 설정(빠르게·ACP 에이전트 설정 등)은 보이지 않아요.
 * 플랫폼을 바꾸면 모델·추론 강도는 고르지 않음('')으로, 모델을 바꾸면 그 모델이 모르는 추론 강도는 고르지 않음으로(에이전트 대화와 같은 규칙).
 * 고르지 않은 모델은 "기본 모델"이 아니라 맨 위 모델이 골라져 보이고 봇도 그 모델로 실행해요(serviceBots/execute.mjs, 2026-12-18).
 * 고르지 않은 추론 강도는 보내지 않아 플랫폼이 정하고, 그 단계를 알 때만 보여요(모르면 막대에 체크 없음).
 */
export function PlatformModelChip({ bot, save, onToast = () => {}, openKey = 0 }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const btn = useRef(null);
  const [check, setCheck] = useState(null);
  const [checking, setChecking] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const s = bot.settings || {};
  const plat = s.platform || '';
  const acp = isAcpPlatform(plat);
  const [info, setInfo] = useAiInfo(plat, !!plat);
  const raw = info ? info.models || [] : null;
  const models = useMemo(() => (raw ? pickerModels(plat, raw) : []), [raw, plat]);
  const [effort, setEffort] = useState(s.effort || '');
  useEffect(() => { setEffort(s.effort || ''); }, [s.effort]);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  const choices = acp || !plat ? {} : optionChoices(plat, raw || [], s.model || '');
  const steps = choices.effort || [];
  // 보일 값: 고르지 않은 모델은 맨 위 모델(봇도 그 모델로 실행), 고르지 않은 추론 강도는 봇 실행이 실제 쓰는 단계(shownAiOptions, 보내지 않음).
  // Claude 봇은 내 사용자 설정을 읽지 않아(ai/claude.mjs botRun 의 settingSources) 내 설정의 강도를 보여 주지 않고 모르는 채로 둬요.
  // Codex 봇 홈은 내 설정의 model_reasoning_effort 를 옮겨 와서(botCodexHome.mjs) ai:info 가 알려 준 단계 그대로예요.
  const botModels = plat === 'claude' && raw ? raw.map((m) => ({ ...m, defaultEffort: '' })) : raw;
  const shown = plat && raw ? shownAiOptions(plat, { model: s.model || '', effort }, botModels) : { model: s.model || '', effort };
  const nameOf = (id) => models.find((m) => m.id === id)?.name || id;
  const modelName = shown.model ? nameOf(shown.model) : '';
  const effortText = steps.length && shown.effort ? effortName(steps, shown.effort) : '';
  const runCheck = (refresh) => {
    setChecking(true);
    return Promise.resolve(window.room.checkAi?.(refresh)).then(setCheck, () => setCheck({})).finally(() => setChecking(false));
  };
  const open = (el) => { setMenu(el); if (el) void runCheck(false); };
  // 플랫폼을 정하지 않아 실행하지 못한 알림의 [플랫폼 정하기]는 이 칩의 창을 바로 열어요(openKey 가 바뀔 때마다 한 번)
  useEffect(() => { if (openKey && btn.current) open(btn.current); }, [openKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickPlatform = (id) => {
    if (id === plat) return;
    void save({ platform: id, model: '', effort: '' }, t('bots.chips.platformSaved', { name: aiLabelOf(id) || id }));
  };
  const pickModel = (id) => {
    if (id === (s.model || '')) return;
    const next = acp ? {} : optionChoices(plat, raw || [], id);
    const keep = (next.effort || []).some((c) => c.value === (s.effort || '') && c.value !== '');
    void save({ model: id, ...(keep ? {} : { effort: '' }) }, t('bots.chips.modelSaved', { name: nameOf(id) }));
  };
  // 막대를 끄는 동안은 화면만 바꾸고, 멈추면 한 번 저장해요
  const pickEffort = (v, drag) => {
    setEffort(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { void save({ effort: v }, t('bots.chips.effortSaved', { name: effortName(steps, v) })); }, drag ? 450 : 0);
  };
  const change = (key, value, delay = 0) => {
    if (key === 'model') pickModel(value);
    else if (key === 'effort') pickEffort(value, delay > 0);
  };
  // ACP 에이전트가 아직 모델 목록을 주지 않았으면 그 자리에서 받아요(채널 칩과 같은 [지금 받기])
  const prepare = async () => {
    if (preparing) return;
    setPreparing(true);
    try { setInfo(await window.room.aiAcpProbe(plat)); } catch (e) { onToast(e.message, null, 'error'); } finally { setPreparing(false); }
  };
  const rows = platformRows(check, plat);
  const label = aiLabelOf(plat) || plat;
  return (
    <>
      <Chip label={t('bots.chips.platformModel')} title={t('bots.chips.platformModelTitle')} open={!!menu} onOpen={open} className="svc-chip-plat" btnRef={btn}>
        {plat ? (
          <>
            <AgentIcon icon={agentIconOf(plat)} label={label} size={13} /><b className="svc-cchip-name">{label}</b>
            <span className="svc-cchip-text">{info ? modelName : t('ai.chat.modelCheckingShort')}{info && modelName && effortText && <><i aria-hidden="true">·</i>{effortText}</>}</span>
          </>
        ) : <span className="warn">{t('bots.svcChat.pickPlat')}</span>}
      </Chip>
      {menu && (
        <AiOptionsPanel anchor={menu} ai={plat} info={info ? { ...info, settings: [], planMode: false } : null} opts={shown} stored={{ model: s.model || '', effort }} change={change} setConfig={() => {}}
          agentName={label} preparing={preparing} onPrepare={prepare} optionKeys={['effort']} align="left" onClose={() => setMenu(null)}
          platforms={{
            head: t('bots.chips.platform'),
            items: rows,
            onPick: pickPlatform,
            footer: <PlatformNotes rows={rows} onRecheck={() => runCheck(true)} onLoginError={(e) => onToast(e?.message || String(e), null, 'error')} />,
            recheck: () => runCheck(true),
            checking,
            off: !plat,
            offText: rows.length ? t('bots.svcChat.pickPlat') : t('bots.chips.noPlatforms'),
          }} />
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
