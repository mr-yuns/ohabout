// 알림 줄과 확인 창의 글을 의미 단위(문장)로 줄을 나눕니다. 문장 끝의 . ? ! 는 그대로 둡니다.
// 짧아서 한 줄에 들어가는 글(공백 포함 26자 이내)은 문장이 둘이어도 한 줄로 두고, 길면 문장마다 한 줄로 나눕니다.
// 이미 줄바꿈이 있으면 그 줄바꿈은 그대로 둡니다.
const SHORT = 26;
export function sentenceLines(text) {
  return String(text ?? '')
    .split('\n')
    .map((para) => {
      const line = para.trim();
      if (!line || [...line].length <= SHORT) return line;
      return line.replace(/([.?!])[ \t]+(?=\S)/g, '$1\n');
    })
    .filter(Boolean)
    .join('\n');
}
