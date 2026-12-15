# WebView 里通过 @JavascriptInterface 暴露的方法不能被混淆，
# 这里本来就没有开启 minify，规则仅作保险。
-keepclassmembers class com.strongertrain.app.NativeStore {
    public *;
}
-keep class androidx.webkit.** { *; }
