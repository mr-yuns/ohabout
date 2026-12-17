// 화면 글꼴(Pretendard, theme/fonts.css)이 올 때까지 잠깐 기다려요. 첫 그리기에서 시스템 글꼴이 보였다가 바뀌지 않게 하려는 것이고,
// 글꼴이 늦거나 못 와도 limitMs 뒤에는 그대로 그려요(글꼴은 font-display: swap 이라 오는 대로 바뀌어요).
export function fontReady(limitMs = 500, doc = typeof document === 'undefined' ? null : document) {
  const fonts = doc?.fonts;
  if (!fonts?.load) return Promise.resolve();
  return Promise.race([
    fonts.load("400 1em 'Pretendard'").then(() => {}, () => {}),
    new Promise((resolve) => { setTimeout(resolve, limitMs); }),
  ]);
}
