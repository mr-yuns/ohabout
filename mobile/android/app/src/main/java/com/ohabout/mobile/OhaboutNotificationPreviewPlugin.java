package com.ohabout.mobile;

import android.app.NotificationManager;
import android.content.Context;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "OhaboutNotificationPreview")
public class OhaboutNotificationPreviewPlugin extends Plugin {
    @PluginMethod
    public void setSession(PluginCall call) {
        JSObject session = call.getObject("session");
        if (session == null || !OhaboutMessagingService.SERVER_ORIGIN.equals(session.optString("serverUrl"))
            || session.optString("token").isEmpty() || session.optLong("userId", 0) <= 0 || session.optJSONObject("keys") == null) {
            call.reject("알림 미리 보기 정보를 저장하지 못했어요."); return;
        }
        try { PreviewStore.save(getContext(), session); call.resolve(new JSObject().put("version", 1)); }
        catch (Exception ignored) { call.reject("알림 미리 보기 정보를 저장하지 못했어요."); }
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
