// mail (en). Subject and body of the account emails the server sends. The product name OhAbout stays as is in every language.
export default {
  recoverySubject: '[OhAbout] Password reset verification code {code}',
  recoveryBody: "Your password reset verification code is {code}. Enter it on the OhAbout password reset screen.\nIt expires in 10 minutes. If you didn't request this, ignore this email.",
  signupSubject: '[OhAbout] Sign-up verification code {code}',
  signupBody: "Your OhAbout sign-up verification code is {code}.\nEnter this code on the app's sign-up screen. It expires in 10 minutes.\n\nIf you didn't request this, ignore this email.",
  resetDoneSubject: '[OhAbout] Your password was reset',
  resetDoneBody: "A new password was set in OhAbout, and your previous devices were signed out. If you didn't request this, let your server admin know.",
};
