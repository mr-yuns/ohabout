// 창 안 ⌘↵ (만들기 같은 주 단추를 누른 것으로 침). 창을 가린 채 위에 뜬 다른 창(포털)의 키는 DOM 으로 이 창 안이 아니라서 받지 않아요.
export const isModEnter = (e) => !!e && e.metaKey && !e.altKey && !e.ctrlKey && !e.shiftKey && e.key === 'Enter' && !e.nativeEvent?.isComposing && !e.isComposing;
// handler(e): 이 창 안(currentTarget 의 DOM 자손)에서 난 ⌘↵ 만 act 를 부릅니다.
export const modEnterHandler = (act) => (e) => {
  if (!isModEnter(e) || !e.currentTarget.contains(e.target)) return;
  e.preventDefault();
  act();
};
