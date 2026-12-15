package com.strongertrain.app;

import android.content.Context;
import android.webkit.WebResourceResponse;

import androidx.webkit.WebViewAssetLoader;

import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;

/**
 * 把 APK 里 {@code assets/www/} 的网页资源映射到
 * {@code https://appassets.androidplatform.net/} 上。
 *
 * 只用 https 假域名是为了让页面里的 fetch()/WebGL 资源加载走标准同源策略
 * （file:// 协议下 fetch 会被浏览器直接拒绝）。请求在进程内被拦截，
 * 不会真的发包，所以应用不需要 INTERNET 权限。
 *
 * 同时收紧了三件事：
 *   * 只放行白名单扩展名；
 *   * 拒绝包含 ".." 或反斜杠的路径；
 *   * 不存在的文件返回 null（由 WebView 记为加载失败，而不是回落到网络）。
 */
public class WebAssetHandler implements WebViewAssetLoader.PathHandler {

    private static final Map<String, String> MIME = new HashMap<>();

    static {
        MIME.put("html", "text/html");
        MIME.put("css", "text/css");
        MIME.put("js", "application/javascript");
        MIME.put("mjs", "application/javascript");
        MIME.put("json", "application/json");
        MIME.put("svg", "image/svg+xml");
        MIME.put("png", "image/png");
        MIME.put("jpg", "image/jpeg");
        MIME.put("jpeg", "image/jpeg");
        MIME.put("gif", "image/gif");
        MIME.put("webp", "image/webp");
        MIME.put("bin", "application/octet-stream");
        MIME.put("ico", "image/x-icon");
        MIME.put("woff", "font/woff");
        MIME.put("woff2", "font/woff2");
        MIME.put("ttf", "font/ttf");
        MIME.put("txt", "text/plain");
        MIME.put("map", "application/json");
    }

    /** 文本类型需要声明字符集，二进制类型必须为 null */
    private static final java.util.Set<String> TEXT_EXT = new java.util.HashSet<>(
            java.util.Arrays.asList("html", "css", "js", "mjs", "json", "svg", "txt", "map"));

    private final Context context;
    private final String baseDir;

    public WebAssetHandler(Context context, String baseDir) {
        this.context = context.getApplicationContext();
        this.baseDir = baseDir;
    }

    @Override
    public WebResourceResponse handle(String path) {
        String rel = path == null ? "" : path;
        // 先按 URL 规则解码，防止 %2e%2e%2f 这类编码绕过下面的 ".." 检查。
        // 先保护字面量 '+'，否则 URLDecoder 会把它变成空格。
        try {
            rel = java.net.URLDecoder.decode(rel.replace("+", "%2B"), "UTF-8");
        } catch (Exception e) {
            return null;
        }
        while (rel.startsWith("/")) rel = rel.substring(1);
        if (rel.isEmpty()) rel = "index.html";
        if (rel.contains("..") || rel.contains("\\") || rel.contains("\u0000")) return null;

        int dot = rel.lastIndexOf('.');
        if (dot < 0) return null;
        String ext = rel.substring(dot + 1).toLowerCase(java.util.Locale.ROOT);
        String mime = MIME.get(ext);
        if (mime == null) return null;

        try {
            InputStream in = context.getAssets().open(baseDir + "/" + rel);
            String charset = TEXT_EXT.contains(ext) ? "UTF-8" : null;
            return new WebResourceResponse(mime, charset, in);
        } catch (IOException e) {
            return null;
        }
    }
}
