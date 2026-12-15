package com.strongertrain.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.test.core.app.ApplicationProvider;

import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowWebView;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

/**
 * 安卓层的 JVM 测试（Robolectric，不需要真机/模拟器）：
 * 证明「没有联网权限」「只加载本机资源」「数据写应用私有目录」这三件事。
 */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class AppSecurityTest {

    private final Context app = ApplicationProvider.getApplicationContext();

    /* -------------------------------------------------- 权限 */

    @Test
    public void declaresNoPermissionsAtAll() throws Exception {
        PackageInfo info = app.getPackageManager()
                .getPackageInfo(app.getPackageName(), PackageManager.GET_PERMISSIONS);
        String[] perms = info.requestedPermissions;
        int n = perms == null ? 0 : perms.length;
        assertEquals("应用不应声明任何权限（尤其不能有 INTERNET）", 0, n);
    }

    @Test
    public void manifestHasNoInternetPermission() throws Exception {
        PackageInfo info = app.getPackageManager()
                .getPackageInfo(app.getPackageName(), PackageManager.GET_PERMISSIONS);
        String[] perms = info.requestedPermissions;
        if (perms != null) {
            for (String p : perms) {
                assertFalse("不应出现 INTERNET 权限", "android.permission.INTERNET".equals(p));
            }
        }
    }

    /* -------------------------------------------------- 界面 */

    @Test
    public void activityLoadsBundledAssetsOverHttps() {
        ActivityController<MainActivity> c = Robolectric.buildActivity(MainActivity.class).setup();
        MainActivity act = c.get();
        WebView web = act.findViewById(android.R.id.content) != null
                ? findWebView(act) : null;
        assertNotNull("MainActivity 必须包含 WebView", web);
        ShadowWebView shadow = org.robolectric.Shadows.shadowOf(web);
        String url = shadow.getLastLoadedUrl();
        assertNotNull(url);
        assertTrue("必须加载本机内嵌资源，而不是外网: " + url,
                url.startsWith("https://appassets.androidplatform.net/"));
    }

    @Test
    public void webViewSettingsAreHardened() {
        ActivityController<MainActivity> c = Robolectric.buildActivity(MainActivity.class).setup();
        WebView web = findWebView(c.get());
        assertNotNull(web);
        WebSettings s = web.getSettings();
        assertTrue("需要 JavaScript", s.getJavaScriptEnabled());
        assertTrue("需要 DOM storage 作为本地兜底", s.getDomStorageEnabled());
        assertFalse("禁止 file:// 访问", s.getAllowFileAccess());
        assertFalse("禁止 content:// 访问", s.getAllowContentAccess());
        assertFalse("关闭缩放，保证布局稳定", s.supportZoom());
        assertEquals("固定文字缩放，避免系统大字体撑坏布局", 100, s.getTextZoom());
    }

    @Test
    public void exposesNativeBridgeToPage() {
        ActivityController<MainActivity> c = Robolectric.buildActivity(MainActivity.class).setup();
        WebView web = findWebView(c.get());
        assertNotNull(web);
        Object bridge = org.robolectric.Shadows.shadowOf(web).getJavascriptInterface("StrongerNative");
        assertNotNull("必须向页面注入 StrongerNative 桥", bridge);
        assertTrue("桥对象应该是 NativeStore", bridge instanceof NativeStore);
        assertEquals("ok", ((NativeStore) bridge).saveState("{\"v\":3}"));
    }

    private static WebView findWebView(android.app.Activity act) {
        android.view.View root = act.getWindow().getDecorView();
        return findWebViewRecursive(root);
    }

    private static WebView findWebViewRecursive(android.view.View v) {
        if (v instanceof WebView) return (WebView) v;
        if (v instanceof android.view.ViewGroup) {
            android.view.ViewGroup g = (android.view.ViewGroup) v;
            for (int i = 0; i < g.getChildCount(); i++) {
                WebView found = findWebViewRecursive(g.getChildAt(i));
                if (found != null) return found;
            }
        }
        return null;
    }

    /* -------------------------------------------------- 本地存储 */

    @Test
    public void savesAndLoadsStateInPrivateDir() {
        NativeStore store = new NativeStore(app);
        String json = "{\"v\":3,\"plan\":{\"pool\":[],\"days\":{},\"rest\":{}},\"logs\":{}}";
        assertEquals("ok", store.saveState(json));
        assertEquals(json, store.loadState());

        File f = new File(app.getFilesDir(), "stronger-state.json");
        assertTrue("状态文件应写在应用私有目录", f.exists());
        assertTrue("私有目录路径形如 /files/", f.getAbsolutePath().contains("files"));
        assertFalse("临时文件不应残留",
                new File(app.getFilesDir(), "stronger-state.json.tmp").exists());
    }

    @Test
    public void rejectsNonJsonPayload() {
        NativeStore store = new NativeStore(app);
        assertTrue(store.saveState("hello").startsWith("err:"));
        assertTrue(store.saveState("").startsWith("err:"));
        assertTrue(store.saveState("[]").startsWith("err:"));
        assertTrue(store.saveState("{}").startsWith("err:"));
    }

    @Test
    public void rejectsOversizedPayload() {
        NativeStore store = new NativeStore(app);
        StringBuilder sb = new StringBuilder("{\"a\":\"");
        while (sb.length() < 4 * 1024 * 1024 + 100) sb.append('x');
        sb.append("\"}");
        assertEquals("err:too-large", store.saveState(sb.toString()));
    }

    @Test
    public void overwritesPreviousState() {
        NativeStore store = new NativeStore(app);
        assertEquals("ok", store.saveState("{\"v\":3,\"a\":1}"));
        assertEquals("ok", store.saveState("{\"v\":3,\"a\":2}"));
        assertTrue(store.loadState().contains("\"a\":2"));
    }

    /* -------------------------------------------------- 资源映射 */

    @Test
    public void servesIndexHtmlFromAssets() throws Exception {
        WebAssetHandler handler = new WebAssetHandler(app, "www");
        WebResourceResponse r = handler.handle("/index.html");
        assertNotNull("应能取到内嵌首页", r);
        assertEquals("text/html", r.getMimeType());
        String body = readAll(r.getData());
        assertTrue("首页内容应该是 Stronger 页面", body.contains("Stronger"));
    }

    @Test
    public void servesDataJsonFromAssets() throws Exception {
        WebAssetHandler handler = new WebAssetHandler(app, "www");
        WebResourceResponse r = handler.handle("/assets/data/muscles.json");
        assertNotNull("动作数据应能取到", r);
        assertEquals("application/json", r.getMimeType());
        assertTrue(readAll(r.getData()).contains("deltoids"));
    }

    @Test
    public void blocksTraversalAndUnknownExtensions() {
        WebAssetHandler handler = new WebAssetHandler(app, "www");
        assertNull(handler.handle("/../AndroidManifest.xml"));
        assertNull(handler.handle("/..%2f..%2fsecret.json"));
        assertNull(handler.handle("/%2e%2e/AndroidManifest.xml"));      // 编码过的 ..
        assertNull(handler.handle("/%2e%2e%2f%2e%2e%2fsecret.json"));
        assertNull(handler.handle("/server.py"));
        assertNull(handler.handle("/noextension"));
        assertNull(handler.handle("\\windows\\system32"));
    }

    @Test
    public void acceptsPathShapesTheLoaderUses() throws Exception {
        WebAssetHandler handler = new WebAssetHandler(app, "www");
        // WebViewAssetLoader 可能传 "index.html"，也可能传 "/index.html"
        assertNotNull("无前导斜杠也要能取到", handler.handle("index.html"));
        assertNotNull("有前导斜杠也要能取到", handler.handle("/index.html"));
        assertNotNull("空路径应回落到 index.html", handler.handle(""));
        assertNotNull("子目录资源", handler.handle("/assets/js/app.js"));
        assertNotNull("无前导斜杠的子目录资源", handler.handle("assets/js/app.js"));
    }

    private static String readAll(InputStream in) throws Exception {
        if (in == null) return "";
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        in.close();
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }
}
