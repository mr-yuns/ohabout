package com.ohabout.mobile;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin;
import com.google.firebase.messaging.RemoteMessage;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.URL;
import java.util.Map;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONObject;

public class OhaboutMessagingService extends MessagingService {
    static final String SERVER_ORIGIN = "https://www.ohabout.com";
    private static final String CHANNEL = "ohabout-messages";
    @Override public void onMessageReceived(RemoteMessage message) {
        Map<String, String> data = message.getData();
        if (!"1".equals(data.get("previewVersion"))) { super.onMessageReceived(message); return; }
        // Capacitor의 앱 안 수신 이벤트·배지 동기화도 유지합니다(data 메시지는 배너를 자동으로 띄우지 않음).
        PushNotificationsPlugin.sendRemoteMessage(message);
        JSONObject saved = PreviewStore.read(this);
        if (!matches(saved, data)) return; // 로그아웃·계정 전환 뒤 도착한 알림
        String title = data.getOrDefault("previewTitle", getString(R.string.notification_brand_name));
        // 앱이 저장해 둔 언어로 글을 고릅니다(없으면 기기 언어). 서버가 previewFallback 을 보내면 그 글이 앞서요.
        PreviewText text = new PreviewText(this, saved.optString("locale", ""));
        String fallback = data.getOrDefault("previewFallback", text.get(R.string.notification_fallback));
        showIfCurrent(saved, message, title, fallback);
        HttpsURLConnection connection = null;
        try {
            long room = Long.parseLong(data.get("roomId"));
            long id = Long.parseLong(data.get("messageId"));
            if (room <= 0 || id <= 0) return;
            // 목적지는 저장된 운영 서버로 고정. 푸시에 담긴 URL과 리다이렉트는 사용하지 않습니다.
            URL url = new URL(SERVER_ORIGIN + "/api/rooms/" + room + "/messages/" + id);
            connection = (HttpsURLConnection) url.openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(2000);
            connection.setReadTimeout(2000);
            connection.setUseCaches(false);
            connection.setRequestProperty("Authorization", "Bearer " + saved.getString("token"));
            connection.setRequestProperty("X-Room-Proto", "3");
            if (connection.getResponseCode() != 200) return;
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            try (InputStream stream = connection.getInputStream()) {
                byte[] buffer = new byte[4096];
                int count;
                while ((count = stream.read(buffer)) != -1) {
                    if (bytes.size() + count > 131072) return;
                    bytes.write(buffer, 0, count);
                }
            }
            JSONObject raw = new JSONObject(bytes.toString("UTF-8")).getJSONObject("message");
            String[] preview = PreviewMessage.open(raw, saved.getJSONObject("keys"), room, id, text);
            if (preview != null) showIfCurrent(saved, message, preview[0].isEmpty() ? title : preview[0] + " · " + title, preview[1]);
        } catch (Exception ignored) { /* 망·열쇠·변조 실패는 이미 표시한 일반 문구를 유지. 토큰·본문을 로그에 남기지 않음. */ }
        finally { if (connection != null) connection.disconnect(); }
    }
    private static boolean matches(JSONObject saved, Map<String, String> data) {
        if (saved == null) return false;
        String origin = saved.optString("serverUrl");
        return SERVER_ORIGIN.equals(origin)
            && String.valueOf(saved.optLong("userId")).equals(data.get("recipientId")) && !saved.optString("token").isEmpty();
    }
    private void showIfCurrent(JSONObject original, RemoteMessage message, String title, String body) {
        synchronized (PreviewStore.class) {
            JSONObject current = PreviewStore.read(this);
            if (!matches(current, message.getData()) || !original.optString("token").equals(current.optString("token"))) return;
            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) manager.createNotificationChannel(new NotificationChannel(CHANNEL, new PreviewText(this, current.optString("locale", "")).get(R.string.notification_channel_name), NotificationManager.IMPORTANCE_HIGH));
            Intent intent = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            String identity = message.getMessageId() == null ? message.getData().getOrDefault("messageId", "ohabout") : message.getMessageId();
            intent.setData(android.net.Uri.parse("ohabout://notification/" + android.net.Uri.encode(identity)));
            intent.putExtra("google.message_id", identity);
            for (Map.Entry<String, String> entry : message.getData().entrySet()) intent.putExtra(entry.getKey(), entry.getValue());
            PendingIntent tap = PendingIntent.getActivity(this, identity.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_ohabout).setContentTitle(title).setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body)).setContentIntent(tap).setAutoCancel(true)
                .setOnlyAlertOnce(true).setPriority(NotificationCompat.PRIORITY_HIGH).setVisibility(NotificationCompat.VISIBILITY_PRIVATE);
            try { builder.setNumber(Integer.parseInt(message.getData().getOrDefault("previewBadge", "0"))); } catch (NumberFormatException ignored) { }
            // 서버가 답을 받지 못해 같은 알림을 다시 보내면 FCM 번호(identity)는 달라요. 글 번호로 띄워 두 번 뜨지 않고 앞의 것을 바꾸게 해요.
            String shown = message.getData().getOrDefault("messageId", identity);
            try { manager.notify(message.getData().getOrDefault("previewThread", "ohabout"), shown.hashCode(), builder.build()); }
            catch (SecurityException ignored) { /* 알림 권한을 끈 경우 */ }
        }
    }
}
