// 실패 글을 상태에 둘 때 쓰는 도우미: 서버·시스템이 준 글(message)이 있으면 그대로, 없으면 번역 열쇠를 두고 그릴 때 번역해요.
// 그래서 실패한 뒤에 언어를 바꿔도 글이 따라가요(상태에는 번역된 글을 넣지 않아요).
export const failure = (error, key, params) => ({ message: error?.message || '', key, params });
export const failureText = (t, value) => (!value ? '' : typeof value === 'string' ? value : value.message || t(value.key, value.params));
