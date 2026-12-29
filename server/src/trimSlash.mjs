/** 끝에 붙은 / 를 모두 뗀 글. / 가 길게 이어진 주소에서 정규식은 길이의 제곱만큼 걸려서, 바깥에서 받은 주소는 뒤에서부터 세요 */
export function trimSlash(text) {
  let end = text.length;
  while (end > 0 && text[end - 1] === '/') end -= 1;
  return text.slice(0, end);
}
