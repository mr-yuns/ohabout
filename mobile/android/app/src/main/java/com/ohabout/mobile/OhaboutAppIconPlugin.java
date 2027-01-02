package com.ohabout.mobile;

import android.content.ComponentName;
import android.content.pm.PackageManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.Arrays;
import java.util.List;
import java.util.Locale;

// 홈 화면 아이콘 고르기(설정 › 화면, src/bridge/appIcon.js). AndroidManifest.xml 의 activity-alias 가운데 고른 것 하나만 켜요.
@CapacitorPlugin(name = "OhaboutAppIcon")
public class OhaboutAppIconPlugin extends Plugin {
    private static final String STANDARD = "sea";
    private static final List<String> ICONS = Arrays.asList(STANDARD, "blue", "violet", "sunset", "candy", "aurora", "forest", "ink");

    private ComponentName entry(String icon) {
        return new ComponentName(getContext(), "com.ohabout.mobile.Icon" + icon.substring(0, 1).toUpperCase(Locale.ROOT) + icon.substring(1));
    }

    private boolean on(String icon) {
        int state = getContext().getPackageManager().getComponentEnabledSetting(entry(icon));
        return state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED || (state == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT && STANDARD.equals(icon));
    }

    private void turn(String icon, boolean enabled) {
        getContext().getPackageManager().setComponentEnabledSetting(entry(icon),
            enabled ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED : PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP);
    }

    @PluginMethod
    public void get(PluginCall call) {
        JSObject out = new JSObject();
        String now = STANDARD;
        for (String icon : ICONS) if (on(icon)) { now = icon; break; }
        out.put("icon", now);
        call.resolve(out);
    }

    @PluginMethod
    public void set(PluginCall call) {
        String next = call.getString("icon", "");
        if (!ICONS.contains(next)) { call.reject("unknown icon"); return; }
        // 먼저 새 입구를 켜요: 모두 꺼진 순간이 있으면 홈 화면에서 앱이 사라져요.
        turn(next, true);
        for (String icon : ICONS) if (!icon.equals(next) && on(icon)) turn(icon, false);
        call.resolve();
    }
}
