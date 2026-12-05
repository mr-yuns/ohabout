package com.ohabout.mobile;

import org.json.JSONArray;
import org.json.JSONObject;

public class PreviewMain {
    public static void main(String[] args) throws Exception {
        JSONArray fixtures = new JSONArray(new String(System.in.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
        JSONArray output = new JSONArray();
        for (int i = 0; i < fixtures.length(); i++) {
            JSONObject fixture = fixtures.getJSONObject(i);
            try {
                String[] preview = PreviewMessage.open(fixture.getJSONObject("message"), fixture.getJSONObject("keys"), fixture.getLong("roomId"), fixture.getLong("messageId"));
                output.put(preview == null ? "" : fixture.optBoolean("withSender") ? preview[0] + " · " + preview[1] : preview[1]);
            } catch (Exception ignored) { output.put(""); }
        }
        System.out.print(output);
    }
}
