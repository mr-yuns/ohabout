package com.ohabout.mobile;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import android.util.Base64;
import java.io.File;
import java.io.FileOutputStream;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

// OS 키스토어의 기기 전용 AES 키로 잠가 noBackupFilesDir에 둡니다.
final class PreviewStore {
    private static final String ALIAS = "ohabout.notification-preview.v1";
    private static AtomicFile file(Context context) { return new AtomicFile(new File(context.getNoBackupFilesDir(), "notification-preview")); }
    private static SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey) store.getKey(ALIAS, null);
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256).setUserAuthenticationRequired(false).build());
        return generator.generateKey();
    }
    static synchronized void save(Context context, JSONObject session) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] encrypted = cipher.doFinal(session.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
        JSONObject envelope = new JSONObject().put("iv", Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP))
            .put("sealed", Base64.encodeToString(encrypted, Base64.NO_WRAP));
        AtomicFile storage = file(context);
        FileOutputStream output = null;
        try {
            output = storage.startWrite();
            output.write(envelope.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
            storage.finishWrite(output);
        } catch (Exception error) { if (output != null) storage.failWrite(output); throw error; }
    }
    static synchronized JSONObject read(Context context) {
        try {
            JSONObject envelope = new JSONObject(new String(file(context).readFully(), java.nio.charset.StandardCharsets.UTF_8));
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(envelope.getString("iv"), Base64.DEFAULT)));
            return new JSONObject(new String(cipher.doFinal(Base64.decode(envelope.getString("sealed"), Base64.DEFAULT)), java.nio.charset.StandardCharsets.UTF_8));
        } catch (Exception ignored) { return null; }
    }
    static synchronized void clear(Context context) {
        file(context).delete();
        try { KeyStore store = KeyStore.getInstance("AndroidKeyStore"); store.load(null); store.deleteEntry(ALIAS); } catch (Exception ignored) { }
    }
}
