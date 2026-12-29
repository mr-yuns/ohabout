// miniDom 에 메뉴(ui.jsx Menu)가 쓰는 것만 더해요: 위치는 모두 0, 화면은 1200×800. 전역 getComputedStyle 은 시험이 끝나면 지워요.
export function forMenus(tt, m) {
  const make = m.doc.createElement;
  const rect = () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 });
  m.doc.createElement = (tag) => Object.assign(make(tag), { dataset: {}, style: { setProperty(k, v) { this[k] = v; }, removeProperty(k) { delete this[k]; } }, closest: () => null, getBoundingClientRect: rect });
  m.doc.documentElement.dataset = {};
  m.doc.contains = (el) => !!el?.isConnected;
  Object.assign(m.view, { innerWidth: 1200, innerHeight: 800 });
  globalThis.getComputedStyle = m.view.getComputedStyle;
  tt.after(() => { delete globalThis.getComputedStyle; });
  return m;
}
