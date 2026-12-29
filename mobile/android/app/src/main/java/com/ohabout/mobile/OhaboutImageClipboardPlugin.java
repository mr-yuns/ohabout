package com.ohabout.mobile;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.Locale;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "OhaboutImageClipboard")
public class OhaboutImageClipboardPlugin extends Plugin {
    private static final int MAX_BYTES = 20 * 1024 * 1024;
    private static final List<String> IMAGE_TYPES = Arrays.asList("image/png", "image/jpeg", "image/gif", "image/webp", "image/heic", "image/heif");
    private final ExecutorService reader = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void readImage(PluginCall call) {
        reader.execute(() -> {
            try {
                Result result = readCurrentClipboard();
                if (result == null) { call.resolve(); return; }
                JSObject out = new JSObject();
                out.put("mime", result.mime);
                out.put("data", Base64.encodeToString(result.bytes, Base64.NO_WRAP));
                if (result.name != null && !result.name.isEmpty()) out.put("name", result.name);
                call.resolve(out);
            } catch (TooLargeException e) {
                call.reject("The clipboard image is larger than 20 MB.", "image_too_large");
            } catch (SecurityException e) {
                call.reject("Not allowed to read the clipboard image.", "clipboard_denied");
            } catch (Exception e) {
                call.reject("Could not read the clipboard image.", "clipboard_unavailable");
            }
        });
    }

    private Result readCurrentClipboard() throws Exception {
        ClipboardManager manager = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
        if (manager == null || !manager.hasPrimaryClip()) return null;
        ClipData clip = manager.getPrimaryClip();
        if (clip == null || clip.getItemCount() == 0) return null;
        Uri uri = clip.getItemAt(0).getUri();
        if (uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme())) return null;
        ContentResolver resolver = getContext().getContentResolver();
        String mime = resolver.getType(uri);
        if (mime == null) mime = clip.getDescription().getMimeTypeCount() > 0 ? clip.getDescription().getMimeType(0) : null;
        if (mime == null || !IMAGE_TYPES.contains(mime.toLowerCase(Locale.ROOT))) return null;
        String name = displayName(resolver, uri);
        try (InputStream input = resolver.openInputStream(uri)) {
            if (input == null) return null;
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int total = 0;
            int count;
            while ((count = input.read(buffer)) != -1) {
                total += count;
                if (total > MAX_BYTES) throw new TooLargeException();
                output.write(buffer, 0, count);
            }
            return new Result(mime.toLowerCase(Locale.ROOT), output.toByteArray(), name);
        }
    }

    private String displayName(ContentResolver resolver, Uri uri) {
        try (Cursor cursor = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) return cursor.getString(0);
        } catch (Exception ignored) { }
        return null;
    }

    @Override
    protected void handleOnDestroy() {
        reader.shutdownNow();
        super.handleOnDestroy();
    }

    private static final class Result {
        final String mime; final byte[] bytes; final String name;
        Result(String mime, byte[] bytes, String name) { this.mime = mime; this.bytes = bytes; this.name = name; }
    }

    private static final class TooLargeException extends Exception { }
}
