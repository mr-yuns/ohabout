package android.util;

// JVM 테스트용 어댑터. 실제 앱에서는 Android의 android.util.Base64를 씁니다.
public final class Base64 {
    public static final int URL_SAFE = 8, NO_WRAP = 2, NO_PADDING = 1;
    public static byte[] decode(String value, int flags) { return java.util.Base64.getUrlDecoder().decode(value); }
}
