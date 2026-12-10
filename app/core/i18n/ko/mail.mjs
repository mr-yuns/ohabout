// mail (ko). 서버가 계정 일로 보내는 메일의 제목과 본문이에요. 제품 이름 OhAbout 은 어느 언어에서도 그대로예요.
export default {
  recoverySubject: '[OhAbout] 비밀번호 재설정 인증번호 {code}',
  recoveryBody: '비밀번호 재설정 인증번호는 {code}예요. OhAbout의 비밀번호 재설정 화면에 입력해 주세요.\n10분 동안 사용할 수 있어요. 본인이 요청하지 않았다면 이 이메일을 무시해 주세요.',
  signupSubject: '[OhAbout] 가입 인증번호 {code}',
  signupBody: 'OhAbout 가입 인증번호는 {code}예요.\n앱의 가입 화면에 이 번호를 넣어 주세요. 10분 동안 사용할 수 있어요.\n\n본인이 요청하지 않았다면 이 이메일은 무시해 주세요.',
  resetDoneSubject: '[OhAbout] 비밀번호를 재설정했어요',
  resetDoneBody: 'OhAbout에서 새 비밀번호를 등록했으며 이전 기기의 로그인을 끝냈어요. 본인이 요청하지 않았다면 OhAbout 운영자에게 알려 주세요.',
};
