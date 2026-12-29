// 이 방의 AI 지침에 넣을 글 파일을 읽습니다. 글자 수 한도는 app/electron/content.mjs 의 GUIDE_MAX 와 같게 둡니다.
import { t } from '../../core/i18n/index.mjs';
export const GUIDE_MAX = 100000;
/** 글자 수는 한도에 가까울 때만 보여요(빈 칸에 "0 / 100,000자"가 늘 붙지 않게, DM-133) */
export const GUIDE_NEAR = 90000;
/** 넘었을 때 [저장]이 꺼진 까닭과 할 일 한 줄. 넘지 않았으면 '' */
export const guideOver = (n) => (n > GUIDE_MAX ? t('settings.guide.over', { max: GUIDE_MAX, over: n - GUIDE_MAX }) : '');
const TEXT_NAME = /\.(md|markdown|txt)$/i;

// 결과: { text, name } 또는 { error }(칸 아래에 그대로 보여 줄 문장)
export async function readGuideFile(file) {
  const name = String(file?.name || '');
  if (!TEXT_NAME.test(name)) return { error: t('settings.guide.fileType') };
  if (file.size > GUIDE_MAX * 4) return { error: t('settings.guide.max', { max: GUIDE_MAX }) };
  let text;
  try { text = await file.text(); } catch { return { error: t('settings.guide.readFailed') }; }
  if (text.includes('\u0000') || text.includes('\uFFFD')) return { error: t('settings.guide.notText') };
  text = text.replace(/^\uFEFF/, '').trim();
  if (!text) return { error: t('settings.guide.empty') };
  if (text.length > GUIDE_MAX) return { error: t('settings.guide.tooLong', { n: text.length, max: GUIDE_MAX }) };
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
    if (length > GUIDE_MAX) return { error: t('settings.guide.combinedMax', { max: GUIDE_MAX }) };
    blocks.push(block);
  }
  return { text: blocks.join('\n\n'), name: files.map(file => file.name).join(', ') };
}
