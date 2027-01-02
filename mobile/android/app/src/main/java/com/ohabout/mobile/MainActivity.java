package com.ohabout.mobile;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(android.os.Bundle state) {
        registerPlugin(OhaboutImageClipboardPlugin.class);
        registerPlugin(OhaboutNotificationPreviewPlugin.class);
        registerPlugin(OhaboutAppIconPlugin.class);
        super.onCreate(state);
    }
}
