package com.ohabout.mobile;

import android.content.Context;
import android.content.res.Configuration;
import android.content.res.Resources;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

// 알림에 쓰는 글(res/values/strings.xml 영어, res/values-ko/strings.xml 한국어).
// 앱이 저장해 둔 언어(미리 보기 정보의 locale)가 ko 면 한국어, 다른 언어 코드는 영어, 저장한 언어가 없으면 기기 언어를 따릅니다.
// 언어를 더하려면 res/values-<코드>/strings.xml 을 만들고 SUPPORTED 에 코드를 더합니다(docs/i18n/README.md).
final class PreviewText implements PreviewMessage.Text {
    private static final List<String> SUPPORTED = Arrays.asList("en", "ko");
    private final Resources resources;
    private final Context context;

    PreviewText(Context context, String locale) {
        this.context = context;
        if (locale == null || locale.isEmpty()) {
            resources = context.getResources();
        } else {
            Configuration configuration = new Configuration(context.getResources().getConfiguration());
            configuration.setLocale(Locale.forLanguageTag(SUPPORTED.contains(locale) ? locale : "en"));
            resources = context.createConfigurationContext(configuration).getResources();
        }
    }

    String get(int id) { return resources.getString(id); }

    @Override public String activity(String kind) {
        if ("poll".equals(kind)) return resources.getString(R.string.preview_activity_poll);
        if ("ladder".equals(kind)) return resources.getString(R.string.preview_activity_ladder);
        if ("game".equals(kind)) return resources.getString(R.string.preview_activity_game);
        return resources.getString(R.string.preview_activity_unknown);
    }
    @Override public String count(boolean images, int n) {
        return resources.getQuantityString(images ? R.plurals.preview_photos : R.plurals.preview_attachments, n, n);
    }
    @Override public String files(String lang, int n) {
        if (lang == null) return resources.getQuantityString(R.plurals.preview_files_count, n, n);
        if (!SUPPORTED.contains(lang)) return null;
        Configuration configuration = new Configuration(context.getResources().getConfiguration());
        configuration.setLocale(Locale.forLanguageTag(lang));
        return context.createConfigurationContext(configuration).getResources().getQuantityString(R.plurals.preview_files_count, n, n);
    }
    @Override public String failedHead(String lang) {
        if (!SUPPORTED.contains(lang)) return null;
        Configuration configuration = new Configuration(context.getResources().getConfiguration());
        configuration.setLocale(Locale.forLanguageTag(lang));
        return context.createConfigurationContext(configuration).getResources().getString(R.string.preview_card_failed_head);
    }
    @Override public String botOf(String name) { return resources.getString(R.string.preview_bot_of, name); }
    @Override public String botNameless() { return resources.getString(R.string.preview_bot_nameless); }
}
