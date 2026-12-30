// 봇을 부른 글에 붙인 파일 가운데 봇이 읽을 수 있는 것. 보내기 전에 허용을 묻는 화면(Mac·폰)과 실제로 읽는 Mac 이 같은 답을 내게 이름과 크기로만 정해요.
// 봇에게는 파일 도구가 없어 앱이 글로 넣어 주므로(쓰는 도구는 웹 찾기뿐) 글자 파일만 읽어요. 그림·PDF 등은 아직 읽지 못해요.
export const BOT_FILE_BYTES = 1024 * 1024;
const TEXT_NAME = /\.(?:txt|md|markdown|csv|tsv|json|jsonl|ya?ml|xml|html?|css|log|sql|sh|m?js|cjs|jsx|tsx?|java|kts?|swift|go|py|rb|rs|php|c|h|cc|cpp|hpp|cs|toml|diff|patch|srt|vtt)$/i;

const textFile = (f) => !f?.image && TEXT_NAME.test(String(f?.name || ''));
export const botTooBig = (f) => textFile(f) && (Number(f?.size) || 0) > BOT_FILE_BYTES;
export const botReadable = (f) => textFile(f) && !botTooBig(f);
