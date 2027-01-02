// AI에게 묻기의 처음 안내(Mac dialogs/AskPanel.jsx · 폰 ui/Ask.jsx 가 함께 써요).
// 접힌 채로도 무엇을 누구에게(받는 회사) 보내는지와 다음부터는 바로 보낸다는 것이 보이고, 나머지 사실은 '자세히'에 짧은 목록으로 모두 있어요.
// 목록은 실제로 보내는 것(electron/askRun.mjs buildAskPrompt, 도구는 askTools.mjs)과 한 줄씩 맞춰요.
// 보내는 자료의 종류나 받는 곳이 바뀌면 요약(noticeSum)과 목록을 함께 고치고 안내 판(core/appActions.mjs ASK_NOTICE_VERSION)을 올려요.
// assist: 도구로 목록·설정까지 읽고 카드를 올리는지. Mac 본체가 알려 준 값이고, false 일 때만 좁게 알려요(값이 없는 옛 Mac 이면 넓게).

/** 제목 아래 요약 한 문단. ACP 에이전트는 받는 회사를 우리가 알 수 없어 그 에이전트가 쓰는 서비스라고 말해요. */
export const askNoticeSum = (t, agent, assist) => t('ai.ask.noticeSum', { name: agent.name, acp: agent.via === 'acp', maker: agent.maker || '', assist: assist !== false });

/**
 * '무엇을 보내는지 자세히'에 펼치는 목록: [제목, 줄들] 두 묶음.
 * phone: 폰은 잠긴 채 서버를 거쳐 내 Mac 으로 가요(카드는 Mac 과 같이 내가 눌러야 실행돼요). both: 보내기 동의(내 계정의 기록)도 함께 묻는 폰의 카드
 */
export function askNoticeFacts(t, { agent, spaceId, assist, phone = false, both = false }) {
  const { name } = agent, acp = agent.via === 'acp', at = phone ? 'mobile.ask' : 'ai.ask', wide = assist !== false;
  return [
    [t('ai.ask.factSent'), [
      t('ai.ask.factQuestion'),
      t('ai.ask.factMessages'),
      t('ai.ask.factScope', { all: spaceId === null }),
      t('ai.ask.factViewing'),
      ...(wide ? [t('ai.ask.factMore')] : []),
      ...(wide ? [t('ai.ask.factPrior')] : []), // 폰도 이어 물을 때 앞선 카드를 보내요(번호만 보내고 Mac 이 그 폰에 보낸 기록으로 다시 만듦)
      t('ai.ask.factGuide'),
    ]],
    [t('ai.ask.factKnow'), [
      t(`${at}.factPath`, { name, acp, maker: agent.maker || '' }),
      t('ai.ask.factWeb'),
      ...(acp ? [t('ai.ask.noticeAcp', { name })] : []),
      ...(wide ? [t('ai.ask.factCards')] : []),
      ...(both ? [t(`${at}.factNext`, { name })] : []),
      t(`${at}.factOff`),
    ]],
  ];
}
