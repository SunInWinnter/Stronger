package com.strongertrain.app;

import android.content.Context;
import android.util.Log;
import android.webkit.JavascriptInterface;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

/**
 * 网页与安卓之间的唯一数据通道：把整份状态（计划 + 训练记录）写进
 * 应用私有目录 {@code files/stronger-state.json}。
 *
 * 为什么用私有目录：
 *  * 其它 App 读不到（不需要任何存储权限，也不落在公共相册/下载目录）；
 *  * 手机管家/清理软件不会清 App 私有目录，只有卸载才会删除；
 *  * 不参与云备份（Manifest 里 allowBackup=false + 排除规则）。
 *
 * JS 侧对应 assets/js/store.js 的 native 后端，接口是
 * loadState() / saveState(json) / info()。
 */
public class NativeStore {

    private static final String TAG = "StrongerStore";
    private static final String FILE_NAME = "stronger-state.json";
    private static final long MAX_BYTES = 4L * 1024 * 1024;

    private final File file;

    NativeStore(Context context) {
        this.file = new File(context.getApplicationContext().getFilesDir(), FILE_NAME);
    }

    /** 返回 JSON 文本；没有数据时返回空串（JS 会当成“首次使用”） */
    @JavascriptInterface
    public String loadState() {
        if (!file.exists()) return "";
        try (FileInputStream in = new FileInputStream(file)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            long total = 0;
            int n;
            while ((n = in.read(buf)) > 0) {
                total += n;
                if (total > MAX_BYTES) {
                    Log.w(TAG, "state file too large, ignored");
                    return "";
                }
                out.write(buf, 0, n);
            }
            return out.toString(StandardCharsets.UTF_8.name());
        } catch (Throwable t) {
            Log.e(TAG, "loadState failed", t);
            return "";
        }
    }

    /** 原子写入：先写 .tmp 再 rename，避免中途断电留下半个文件 */
    @JavascriptInterface
    public String saveState(String json) {
        if (json == null || json.isEmpty()) return "err:empty";
        byte[] data = json.getBytes(StandardCharsets.UTF_8);
        if (data.length > MAX_BYTES) return "err:too-large";
        if (!json.trim().startsWith("{")) return "err:not-object";
        try {
            JSONObject parsed = new JSONObject(json);   // 结构合法性检查
            if (parsed.length() == 0) return "err:empty-object";
        } catch (Throwable t) {
            return "err:bad-json";
        }

        File tmp = new File(file.getParentFile(), FILE_NAME + ".tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(data);
            out.flush();
            out.getFD().sync();
        } catch (Throwable t) {
            Log.e(TAG, "write tmp failed", t);
            return "err:write";
        }

        if (!tmp.renameTo(file)) {
            // 某些文件系统不允许覆盖式 rename，退一步先删后改名
            if (file.exists() && !file.delete()) {
                tmp.delete();
                return "err:rename";
            }
            if (!tmp.renameTo(file)) {
                tmp.delete();
                return "err:rename";
            }
        }
        return "ok";
    }

    /** 供网页显示/排查用 */
    @JavascriptInterface
    public String info() {
        return "files:" + file.getAbsolutePath() + ";bytes=" + (file.exists() ? file.length() : 0);
    }
}
