# Stronger 安卓版

网页版的**功能全部保留**，用一个原生 WebView 壳包起来：界面、样式、数据模型与网页版完全一致，
额外提供「应用私有目录存储」和「系统返回键」两件原生能力。

- 包名：`com.strongertrain.app`
- 版本：0.2.4（versionCode 17）
- 最低系统：Android 8.0（minSdk 26） · targetSdk 34
- 权限：**零**（连 `INTERNET` 都没有）
- 签名：正式密钥，APK Signature Scheme **v2 + v3**

界面与网页版完全同源：手机小屏下「锻炼说明」页会拆成 **选肌肉 / 看动作** 两个页签
（选完肌肉自动切过去，筛选置顶，动作卡紧凑行式，底部 20 条/页的分页器），
详见主 [README](../README.md) 的「手机端布局」一节。宽屏（平板/桌面）不显示页签，仍是左右两栏。

---

## 一、为什么「零权限」也能跑

页面里的 `fetch()` 在 `file://` 下会被浏览器直接拒绝，所以不能直接把网页丢进 WebView。
这里用的是 Google 官方的 **WebViewAssetLoader**：

```
页面 URL                     https://appassets.androidplatform.net/index.html
实际来源                     APK 内 assets/www/…
请求处理                     WebViewClient.shouldInterceptRequest 在进程内拦截
```

- 对网页来说它是「同源的 https」，所以 `fetch()`、`localStorage`、WebGL 全部正常；
- 请求根本不会离开进程，所以**不需要联网权限**，物理上无法上传数据；
- 只有 `appassets.androidplatform.net` 这一个域名被放行，其它 URL 一律拦下不打开。

资源映射由 `WebAssetHandler.java` 完成：只放行白名单扩展名，拒绝 `..`、反斜杠和未知类型。

---

## 二、数据存在哪

```
/data/data/com.strongertrain.app/files/stronger-state.json
```

- 通过 `NativeStore.java` 暴露给网页的 `window.StrongerNative`（`loadState` / `saveState`）；
- 写入是**原子替换**（先写 `.tmp` 再 rename），中途断电不会留下半个文件；
- 单文件上限 4MB，并且必须能按 JSON 对象解析，否则拒收；
- 应用私有目录：**其它 App 读不到，手机管家/清理软件不会清，只有卸载才删除**；
- `allowBackup=false` + `dataExtractionRules` 排除全部内容 → **不参与云备份、不做换机迁移**，
  数据不会以任何形式离开这台手机。

> 备份：想留档就用文件管理器把上面那个 json 拷出来（需要 root 或 adb）。
> `adb exec-out run-as com.strongertrain.app cat files/stronger-state.json > backup.json`
> 恢复：`adb shell run-as com.strongertrain.app sh -c 'cat > files/stronger-state.json' < backup.json`

---

## 三、构建

### 环境（本机已装好，位置固定）

| 组件 | 路径 |
|---|---|
| JDK 17 | `D:\Coding WorkSpace\.android-toolchain\jdk17` |
| Android SDK（platform 34 / build-tools 34.0.0 / platform-tools） | `D:\Coding WorkSpace\.android-toolchain\sdk` |
| Gradle 8.9 | `D:\Coding WorkSpace\.android-toolchain\gradle-8.9` |

`android/local.properties` 已指向该 SDK；`android/app/build.gradle.kts` 使用 AGP 8.7.3。

### 一键构建

双击 **`android/build-apk.cmd`**，或者：

```bat
android\build-apk.cmd
```

它会依次做：

1. `node tools/sync-web.mjs` —— 把网页资源复制进 `app/src/main/assets/www`
   （排除 `assets/img`、`user data`、`hotspots.json`、`preview.html`），
   并校验 index.html 引用的资源和 1295 个动图是否齐全；
2. 首次运行时生成签名密钥 `android/keystore/stronger-release.jks`；
3. `gradle :app:assembleRelease`（自动 v2/v3 签名）；
4. 输出 **`android/Stronger.apk`**。

> 密钥与密码保存在 `android/keystore.properties`，**只在本机**。
> 请勿删除：丢了之后新版本无法覆盖安装，只能卸载重装（会丢数据）。

### 常用参数

```bat
:: 只构建 debug 包
gradle -p android :app:assembleDebug

:: 校验 APK（零权限 / 资源齐全 / 签名）
node tools/verify-apk.mjs
```

---

## 四、安装到手机（小米 / Redmi）

1. 手机开开发者选项：设置 → 我的设备 → 全部参数 → 连点「MIUI 版本」7 次；
2. 开发者选项里打开 **USB 调试** 和 **USB 安装**；
3. 数据线连电脑，手机上点「允许 USB 调试」；
4. 双击 **`android/install-phone.cmd`**（或手动 `adb install -r android/Stronger.apk`）；
5. 想自动跑一遍真机冒烟测试：`node android\test-on-phone.mjs`（见下一节）。

MIUI 可能会弹「此应用未经安全检测 / 疑似风险」，这是所有非应用商店 APK 的通用提示：

- 选择 **「仍要安装」/「继续安装」**；
- 如果被「纯净模式」拦截：设置 → 应用设置 → 纯净模式 → 关闭（或安装时选择「允许本次安装」）。

### 为什么它不容易被当成垃圾/高危软件

| 常见判定依据 | 本应用 |
|---|---|
| 是否申请敏感权限 | **零权限**，没有联网、存储、位置、通讯录、相机 |
| 是否有广告/统计 SDK | 没有，只有一个 Activity + 一个 WebView |
| 是否偷偷联网 | 没有 INTERNET 权限，代码里也没有网络调用 |
| 是否未签名/调试签名 | 正式 RSA 2048 密钥，v2 + v3 签名 |
| 是否请求无障碍/悬浮窗 | 没有 |
| 安装包是否可读可校验 | v2/v3 签名完整性校验通过（`node tools/verify-apk.mjs`） |

装好后建议在「手机管家 → 应用管理」里把它加入**白名单/锁定**，避免后台被 MIUI 省电策略杀掉
（只是省电优化，不影响数据）。

---

## 五、测试

### 1. 不需要手机的单元测试（13 项）
```bat
android\run-tests.cmd
```

Robolectric 在 JVM 上模拟 Android 34，验证：

- `declaresNoPermissionsAtAll` / `manifestHasNoInternetPermission` —— 清单零权限；
- `activityLoadsBundledAssetsOverHttps` —— 只加载 `https://appassets.androidplatform.net/`；
- `webViewSettingsAreHardened` —— JS 开、file:// 关、缩放关、文字缩放 100%；
- `savesAndLoadsStateInPrivateDir` —— 落到 `files/`，且没有残留 `.tmp`；
- `rejectsNonJsonPayload` / `rejectsOversizedPayload` / `overwritesPreviousState`；
- `servesIndexHtmlFromAssets` / `servesDataJsonFromAssets`；
- `blocksTraversalAndUnknownExtensions` —— 拒绝 `..`、`server.py`、无扩展名；
- `exposesNativeBridgeToPage` —— 页面确实注入了 `StrongerNative` 桥且能写入；
- `acceptsPathShapesTheLoaderUses` —— 有/无前导斜杠的路径都能取到资源。

报告：`android/app/build/reports/tests/testReleaseUnitTest/index.html`

### 2. APK 静态校验（不需要手机）

```bat
node tools\verify-apk.mjs
```

24 项检查：零权限、内嵌 1295 个动图与全部网页资源、未打包用户数据、v2/v3 签名有效、**APK 内网页与当前源码一致**（防止打包过期代码）。

### 2b. 打包后的网页能不能跑（不需要手机）

```bat
node tools\verify-packaged-web.mjs
```

把 APK 里的 `assets/www` **原样解出来**用本地服务托管，再用无头 Edge 打开，验证：
21 块肌肉 / 1295 个动作加载、3D 人体 WebGL 渲染、点肌肉出动作、加入计划能写进本地存储、
**没有任何资源 404**（能排除"安卓包里少文件 / 路径不对"这类只有真机才暴露的问题）。

> 注意：`/api/state` 在这个静态环境里返回 404 是**预期行为**——安卓里根本走原生桥，不走 HTTP。

### 3. 真机自动冒烟测试（插上手机后一条命令）

```bat
node android\test-on-phone.mjs
```

它会：**强停并重启**应用（否则已在运行时不会重新加载页面、抓不到 ready 日志）→
等页面报「ready」→ 断言版本 / 21 肌肉 / 1295 动作 / 数据后端 `native`（私有目录）→
点底部三个标签并校验页面切换 → 转横屏截图 → 按返回键确认首页会退出 →
再启动确认记录条数没被清空 → 全程截图到 `.e2e/phone/`。

> WebView 里的内容对 `uiautomator` 不可见，所以页面会把关键状态打到控制台
> （`[Stronger] ready …` / `[Stronger] page=plan`），MainActivity 再转发到 logcat（tag=`Stronger`），
> 脚本就是靠这些行做断言的。
>
> 加 `--no-install` 跳过安装；用无线调试时加 `--serial=<ip:port>` 指定设备。

### 3b. 无线调试（不用插线）

```bat
:: 手机：开发者选项 → 无线调试 → 使用配对码配对设备，读出 6 位码
node android\pair-wifi.mjs 123456          :: 只配对 + 连接
node android\pair-wifi.mjs 123456 --test   :: 配对后直接跑冒烟测试
```

配对端口每开一次弹窗就变（`_adb-tls-pairing._tcp`），脚本每次都重新从 mDNS 读端口，
所以不会出现「码是 A 弹窗的、端口是 B 弹窗的」这种 `pairing_connection.cpp:400 Failed to decrypt`。

### 3c. 手动操作设备的小工具

```bat
node android\ui.mjs shot 05-actions      :: 截图到 .e2e/phone/05-actions.png
node android\ui.mjs tap 743 1251         :: 点按（设备像素坐标）
node android\ui.mjs swipe 540 1800 540 900
node android\ui.mjs key 4                :: 返回键
node android\ui.mjs text "25"            :: 给当前焦点输入
node android\ui.mjs log ready            :: 过滤 logcat
```

### 3d. 若 adb 报 `Cannot mkdir 'C:\Users\<你>\.android': Permission denied`

这是本机环境问题：adb 写不了用户目录 → 生成不了 `adbkey` → 之后任何
`adb pair` / `adb connect` 都会以 `F adb: auth.cpp:494 Check failed: key` 崩掉。
不需要管理员权限的解法是把该目录联接到可写位置：

```bat
rmdir "%USERPROFILE%\.android"
mklink /J "%USERPROFILE%\.android" "D:\Coding WorkSpace\.android-keys"
```

之后 `adb start-server` 会自动生成 `adbkey` / `adbkey.pub`。

### 3e. 已完成的真机验证（Redmi Note 8 Pro）

| 项目 | 结果 |
|---|---|
| 设备 | Redmi Note 8 Pro（begonia）· Android 11 · MIUI 12.5 · 1080×2340 @440dpi |
| WebView | Android System WebView 87.0.4280.141 |
| 安装 | `adb install -r` 覆盖安装 0.2.4（versionCode 17），旧数据保留 |
| 自动断言 | **17 项全过**：启动 / ready / 版本 / 21 肌肉 / 1295 动作 / 后端 `native` / 无崩溃 / 无 JS 报错 / 三个标签切页 / 横屏 / 返回键退出 / 重启后记录仍在 |
| 人工截图复核 | 3D 人体渲染与标签、点肌群自动切「看动作」、筛选、无限滚动加载、＋ 加入计划、记录弹窗（含数字键盘）、有氧 25 分钟保存、周记录摘要、历史页有氧明细、**日栏折叠（点标题整行）** |
| 截图 | `.e2e/phone/01…18*.png`（`01-home` `05-actions` `11-cardio-fixed` `17-history-detail` 等） |

真机上发现并修掉的问题（均已回归）：

1. **有氧行被撑成两行** —— 手机端 `.rec-field:nth-of-type(1){grid-area:sets}` 原本只该作用于力量行，
   却给有氧行的输入框也赋了命名区域，grid 长出 2 个隐式列；改成 `.rec-row > .rec-field` 后恢复三列单行；
2. 触屏点按后残留浏览器焦点框 → 改为只在 `:focus-visible`（键盘操作）显示；
3. 筛选行「其他」被横向裁掉 → 手机端改为换行显示；
4. 历史页标题「运动历史」被右侧摘要挤成两行 → 标题不再收缩；
5. **触摸端"只能拖动后面几张动作"**（v0.1.4）—— 卡片上的 `touch-action: pan-y` 会让竖直方向的手势
   被页面滚动抢走（浏览器发 `pointercancel`），只有先横向蹭一下的那几张才被当成拖拽。改成
   **长按 260ms 后拖动**：长按后卡片微微浮起、`touchmove` 阻止默认滚动；没长按就滑动的判定为滚动。
   同时未分配池在手机上改成两列网格，不再需要横向滚动；
6. 日栏折叠的小按钮在真机上不太好点（命中区域偏高）→ 改成**点日期标题整行**即可折叠，
   标题后面加了 ▾/▸ 指示；折叠按钮保留并加高到 40px。

### 4. 人工确认清单（自动脚本覆盖不到的体验项）

装好后按这个顺序点一遍（和网页版行为应完全一致）：

- [ ] 首屏能看到 3D 人体，**手指拖动可左右旋转**，点标签能选中变红
- [ ] 选 1 块肌肉出单一动作，选 2 块出复合动作；筛选、搜索可用
- [ ] 动作卡点开详情，动图会动，内容完整
- [ ] ＋ 加入计划 → 计划页出现；点 ⇄ 能移到任意一天（**触摸拖拽也可用**）
- [ ] 点当天「记录」，填组数/重量 → 保存 → 列头变「已记录 ✓」
- [ ] 记录弹窗里「＋ 添加有氧」→ 选类型（6 项）+ 填分钟 → 保存后当天摘要显示「有氧 N 分钟」
- [ ] 只有有氧的日子（休息日/没排动作）也能只记有氧
- [ ] 运动历史页能看到有氧（类型 + 时长）
- [ ] 制造连续两天各 3 个同肌群动作 → 顶部出现黄色提醒，**但照常能保存**
- [ ] 运动历史页：日历有绿点，点开能看到「动作名 / 组数 / 重量」
- [ ] **杀掉进程重开**，计划和记录都还在
- [ ] 系统返回键：弹窗打开时先关弹窗，没有弹窗时才退出
- [ ] 横屏 / 分屏 / 系统大字体下布局不错乱

### 4. 关于模拟器（本机实测结论：不可用）

本机没有可用的硬件虚拟化。三条路都实际试过：

| 尝试 | 实测结果 |
|---|---|
| `x86_64` 镜像（API 34）+ `-accel off` | 被拒绝：`x86_64 emulation currently requires hardware acceleration` |
| `x86` 32 位镜像（API 30）+ `ANDROID_I_WANT_MY_TCG=yes` | 接受参数，但卡在 `emu-last-feature-flags.protobuf.lock (error 5)` 死循环，QEMU 不进引导；把 `ANDROID_EMULATOR_HOME` 指到别处则直接 `0xC0000005` 崩溃 |
| 启用 WHPX / 安装 AEHD 驱动 | 需要管理员提权（`Get-WindowsOptionalFeature` 返回 “requires elevation”），当前会话没有 |

辅助证据：`emulator-check accel` 返回 6（hypervisor driver 未安装），`sc query vmcompute` → 1060，`Get-Process qemu*` 在两次尝试中分别表现为 “CPU 0.5s 停滞” 与 “100% CPU 但 RSS 不增长”。

**所以本机唯一的可靠验证方式是真机**（见上一节 `test-on-phone.mjs`）。
本仓库已经准备好两个 AVD：`stronger30`（x86 / API 30）与 `stronger34`（x86_64 / API 34），
一旦有管理员权限并开启硬件加速，`emulator -avd stronger34` 即可直接启动。
**真机测试仍是最可靠的方式。**

---

## 六、代码结构

```
android/
├── build-apk.cmd              一键构建（同步资源 + 编译 + 签名）
├── install-phone.cmd          一键安装到手机
├── run-tests.cmd              一键跑单元测试（不需要真机）
├── test-on-phone.mjs          真机自动冒烟测试（插上手机后跑）
├── settings.gradle.kts
├── build.gradle.kts
├── gradle.properties
├── local.properties           SDK 路径（本机生成）
├── keystore.properties        签名配置（本机生成，勿外传）
├── keystore/stronger-release.jks
└── app/
    ├── build.gradle.kts       AGP 8.7.3 / minSdk 26 / targetSdk 34 / v2+v3 签名
    └── src/
        ├── main/
        │   ├── AndroidManifest.xml        零权限 + 单 Activity
        │   ├── java/com/strongertrain/app/
        │   │   ├── MainActivity.java      WebView 配置、资源拦截、返回键
        │   │   ├── WebAssetHandler.java   assets/www → https://appassets…/
        │   │   └── NativeStore.java       私有目录原子读写
        │   ├── res/                       主题、图标、备份排除规则
        │   └── assets/www/                ← tools/sync-web.mjs 生成，勿手改
        └── test/java/…/AppSecurityTest.java
```

> `assets/www` 是生成产物：改了网页端代码后，**重新运行 `build-apk.cmd`（内部会先同步）**，
> 不要直接改这个目录。

---

## 七、已知限制

- 首次安装包约 140MB（1295 个动作动图 119MB + 3D 人体 28MB），安装需要一点时间，属正常。
- 系统「超大字体」不会影响应用内排版——文字缩放被固定为 100%（为了保证布局不错乱）。
- 极低端机型若 WebGL 不可用，3D 人体会自动回退成 SVG 分块人体图，功能不受影响。
- 只做了「按屏幕宽度自适应 + 小米机型实机验证」，没有做全机型逐一适配。

### 3f. v0.1.5 追加的真机验证

- **未分配池吸顶**：上滑周计划时池子固定在顶部（截图 `41-plan-scrolled.png`），
  这样"池子滚走 → 看不到的天拖不到"的问题不存在了；
- **投放判定改为几何命中**：指针落在某一天列范围内就算那一天（不再依赖 `elementFromPoint`），
  真机上原本拖到"日标题"上会判定失败，改完后任意位置都能投；
- **重复肌群提醒条**默认只显示 2 条（更多时点「查看全部」展开），手机端自身也有最大高度，
  不会再把周计划挤没；
- **历史页点日期**后自动把明细滚进视野（小屏上日历占满一屏时尤其需要）。

### 3g. v0.1.6：按周保存的计划 + 一键复制上周

- 计划数据结构升级为 `plans: { '周一ISO': {pool, days, rest} }`，`state.json` 里 `v` 变成 4；
  旧数据（只有一套 `plan`）会自动当成「本周」的计划迁移，历史记录不受影响；
- 计划页某周为空时出现「复制上周计划」按钮，点一下就把最近一周的计划复制过来（未分配池不复制）；
- 服务端 `cleanState` / `_clean_state` 已支持 `plans`（最多 60 周），拒绝非 `YYYY-MM-DD` 的键。

### 3h. v0.2.x 性能优化与真机测量

三处持续消耗 CPU 的地方（都用真机验证过）：

1. **3D 渲染循环**：原来 `tick()` 无条件 `requestAnimationFrame`，切到计划页仍在以 55 帧/秒渲染 61 万顶点模型。
   改为按需渲染（`figure3d.js`）：拖动、归位、换页、改选择才画一帧；`display:none`/后台时完全停。
2. **列表动图**：改成"只加载视口附近的，且列表里只显示静态首帧"（`watchGif`/`makePoster`），
   动图只在详情弹窗播放；滚动停止 160ms 后才统一处理图片，避免边滑边解码。
3. **卡片渲染**：`DocumentFragment` 一次挂载 + `.ex-card { content-visibility: auto }`。

真机 A/B（同一台 Redmi Note 8 Pro，`node android/perf-on-phone.mjs`）：

| 指标 | v0.1.5 | v0.2.1 |
|---|---|---|
| 空闲 CPU | 29.6% | 0% |
| 滑到底静置 40s CPU | 89.7% | 0% |
| 计划页 CPU | 27.5% | 3.9% |
| 空闲 PSS | 258 MB | 183 MB |
| 启动卡顿帧 | 89% | 25% |
| 页面 GIF 同时加载数 | 155 | 16 |

已知剩余成本：3D 模型的 GL 显存在 `dumpsys meminfo` 里约 237 MB（`GL mtrack`）。
如果以后在低内存机型上还要压，可以在离开锻炼页一段时间后 `dispose()` 3D 再重建（代价是回到该页要重新解析 29 MB 模型，约 1 秒）。
