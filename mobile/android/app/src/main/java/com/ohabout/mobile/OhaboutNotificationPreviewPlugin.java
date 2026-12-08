package com.ohabout.mobile;

import android.app.NotificationManager;
import android.content.Context;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "OhaboutNotificationPreview")
// session.locale: 앱에서 고른 언어 코드(선택). OhaboutMessagingService 가 알림 글의 언어를 고르는 데 씁니다(PreviewText).
public class OhaboutNotificationPreviewPlugin extends Plugin {
    @PluginMethod
    public void setSession(PluginCall call) {
        JSObject session = call.getObject("session");
        if (session == null || !OhaboutMessagingService.SERVER_ORIGIN.equals(session.optString("serverUrl"))
            || session.optString("token").isEmpty() || session.optLong("userId", 0) <= 0 || session.optJSONObject("keys") == null) {
            call.reject("Could not save the notification preview session.", "preview_session_invalid"); return;
        }
        try { PreviewStore.save(getContext(), session); call.resolve(new JSObject().put("version", 1)); }
        catch (Exception ignored) { call.reject("Could not save the notification preview session.", "preview_save_failed"); }
    }
    @PluginMethod
    public void clearSession(PluginCall call) {
        synchronized (PreviewStore.class) {
            PreviewStore.clear(getContext());
            ((NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE)).cancelAll();
        }
        call.resolve();
    }
}
