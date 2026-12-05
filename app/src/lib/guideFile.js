// 이 방의 AI 지침에 넣을 글 파일을 읽습니다. 글자 수 한도는 app/electron/content.mjs 의 GUIDE_MAX 와 같게 둡니다.
export const GUIDE_MAX = 100000;
const TEXT_NAME = /\.(md|markdown|txt)$/i;

// 결과: { text, name } 또는 { error }(칸 아래에 그대로 보여 줄 문장)
export async function readGuideFile(file) {
  const name = String(file?.name || '');
  if (!TEXT_NAME.test(name)) return { error: '.md, .markdown, .txt 파일만 넣을 수 있어요.' };
  if (file.size > GUIDE_MAX * 4) return { error: `${GUIDE_MAX.toLocaleString('ko-KR')}자까지 넣을 수 있어요.` };
  let text;
  try { text = await file.text(); } catch { return { error: '파일을 읽지 못했어요.' }; }
  if (text.includes('\u0000') || text.includes('\uFFFD')) return { error: '글 파일이 아니에요.' };
  text = text.replace(/^\uFEFF/, '').trim();
  if (!text) return { error: '파일이 비어 있어요.' };
  if (text.length > GUIDE_MAX) return { error: `이 파일은 ${text.length.toLocaleString('ko-KR')}자예요. ${GUIDE_MAX.toLocaleString('ko-KR')}자까지 넣을 수 있어요.` };
  return { text, name };
}

// 여러 문서를 한꺼번에 놓으면 파일 순서와 이름을 남기고 전부 읽힌 경우에만 반영합니다.
export async function readGuideFiles(files) {
  if (files.length === 1) return readGuideFile(files[0]);
  const blocks = [];
  let length = 0;
  for (const file of files) {
    const result = await readGuideFile(file);
    if (result.error) return { error: `${file.name}: ${result.error}` };
    const block = `# ${result.name.replace(/[\r\n]+/g, ' ')}\n\n${result.text}`;
    length += block.length + (blocks.length ? 2 : 0);
    if (length > GUIDE_MAX) return { error: `합친 지침은 ${GUIDE_MAX.toLocaleString('ko-KR')}자까지 넣을 수 있어요.` };
    blocks.push(block);
  }
  return { text: blocks.join('\n\n'), name: files.map(file => file.name).join(', ') };
}
