// 방 화면(RoomScreen.jsx)이 돌아올 자리를 적을 때 쓰는 작은 도우미.
/** 스크롤 칸 맨 위(y)에 걸친 글(article.msg). 글은 위에서 아래 차례라 반씩 나눠 찾아요.
 *  elementFromPoint 를 쓰면 스레드·시트가 방을 덮은 순간(나가며 자리를 적을 때) 덮은 화면을 집어 자리를 잃었어요. */
export function topRow(el, y) {
  const rows = el.querySelectorAll('article.msg');
  let lo = 0, hi = rows.length - 1, hit = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid].getBoundingClientRect().bottom <= y) lo = mid + 1;
    else { hit = rows[mid]; hi = mid - 1; }
  }
  return hit;
}
