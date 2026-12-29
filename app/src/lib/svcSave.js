// 봇 설정(잠근 값, 판 번호 하나) 저장. 화면은 바꾼 칸만 보내요.

/** 저장하지 못한 까닭의 글. 누른 지 오래돼 받지 않은 것(need_press)은 '주 창에서 누르라'는 말이 뜻 모를 말이라 저장하지 못했다고만 해요. */
export const saveFailText = (e, t) => (e?.code === 'stale' ? t('bots.st.stale') : e?.code === 'need_press' ? t('presets.card.saveFailed') : e.message);

/**
 * 바꾼 칸(patch)만 지금 설정에 얹어 저장해요. 다른 기기가 먼저 바꿨으면(stale) 새 설정을 읽어 그 위에 같은 칸을 다시 얹어요.
 * 사용자는 "값을 다시 확인하고 또 눌러 주세요"를 보지 않아요(D-24).
 * 같은 칸이 그사이 다르게 바뀌었으면 덮지 않고 stale 을 그대로 던져요: 누른 것은 그때 보인 값에만 통해요.
 */
export async function saveBotPatch(bot, patch) {
  const send = (b) => window.room.svcBotSaveSettings(b.id, { ...(b.settings || {}), ...patch }, b.rev, {});
  try { return await send(bot); } catch (e) {
    if (e?.code !== 'stale') throw e;
    const fresh = await window.room.svcBot(bot.id);
    // 이 Mac 이 내 것으로 확인하지 못한 새 설정을 보여 주지 않은 채 내 것으로 다시 저장하지 않아요
    if (!fresh?.settings || fresh.settingsUnsigned) throw e;
    if (Object.keys(patch).some((k) => (fresh.settings[k] ?? '') !== (bot.settings?.[k] ?? ''))) throw e;
    return send(fresh);
  }
}
