package com.ohabout.mobile;

import java.io.File;
import java.util.HashMap;
import java.util.Map;
import javax.xml.parsers.DocumentBuilderFactory;
import org.json.JSONArray;
import org.json.JSONObject;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

public class PreviewMain {
    // res 폴더(args[0])의 values/strings.xml(영어)·values-ko/strings.xml(한국어)를 읽어 PreviewText 와 같은 규칙으로 글을 고릅니다.
    static final class Text implements PreviewMessage.Text {
        final Map<String, String> strings = new HashMap<>();
        final Map<String, Map<String, String>> plurals = new HashMap<>();
        Text(File res, String locale) throws Exception {
            this.res = res;
            File file = new File(res, "ko".equals(locale) ? "values-ko/strings.xml" : "values/strings.xml");
            Element root = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(file).getDocumentElement();
            NodeList list = root.getChildNodes();
            for (int i = 0; i < list.getLength(); i++) {
                if (!(list.item(i) instanceof Element)) continue;
                Element e = (Element) list.item(i);
                if (e.getTagName().equals("string")) strings.put(e.getAttribute("name"), e.getTextContent());
                if (e.getTagName().equals("plurals")) {
                    Map<String, String> items = new HashMap<>();
                    NodeList nodes = e.getElementsByTagName("item");
                    for (int j = 0; j < nodes.getLength(); j++) items.put(((Element) nodes.item(j)).getAttribute("quantity"), nodes.item(j).getTextContent());
                    plurals.put(e.getAttribute("name"), items);
                }
            }
        }
        public String activity(String kind) { return strings.get("preview_activity_" + (kind == null ? "unknown" : kind)); }
        public String count(boolean images, int n) {
            Map<String, String> items = plurals.get(images ? "preview_photos" : "preview_attachments");
            return (n == 1 && items.containsKey("one") ? items.get("one") : items.get("other")).replace("%d", String.valueOf(n));
        }
        final File res;
        public String files(String lang, int n) {
            Map<String, String> items;
            if (lang == null) items = plurals.get("preview_files_count");
            else if (!lang.equals("ko") && !lang.equals("en")) return null;
            else try { items = new Text(res, lang).plurals.get("preview_files_count"); } catch (Exception e) { return null; }
            return (n == 1 && items.containsKey("one") ? items.get("one") : items.get("other")).replace("%d", String.valueOf(n));
        }
        public String failedHead(String lang) {
            if (!lang.equals("ko") && !lang.equals("en")) return null;
            try { String v = new Text(res, lang).strings.get("preview_card_failed_head"); return v.substring(1, v.length() - 1).replace("\\'", "'"); } catch (Exception e) { return null; }
        }
        public String botOf(String name) { return strings.get("preview_bot_of").replace("%1$s", name).replace("\\'", "'"); }
        public String botNameless() { return strings.get("preview_bot_nameless").replace("\\'", "'"); }
    }

    public static void main(String[] args) throws Exception {
        File res = new File(args[0]);
        JSONArray fixtures = new JSONArray(new String(System.in.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
        JSONArray output = new JSONArray();
        for (int i = 0; i < fixtures.length(); i++) {
            JSONObject fixture = fixtures.getJSONObject(i);
            try {
                Text text = new Text(res, fixture.optString("locale", "ko"));
                String[] preview = PreviewMessage.open(fixture.getJSONObject("message"), fixture.getJSONObject("keys"), fixture.getLong("roomId"), fixture.getLong("messageId"), text);
                output.put(preview == null ? "" : fixture.optBoolean("withSender") ? preview[0] + " · " + preview[1] : preview[1]);
            } catch (Exception ignored) { output.put(""); }
        }
        System.out.print(output);
    }
}
