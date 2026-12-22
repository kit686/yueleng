# 乐棱（Yueleng）

> **现代美术馆光影沉浸式本地音乐播放器 · Windows & Android 双端 v1.0.1**

基于 **Tauri v2 + Rust + WebGL2 / OpenGL ES 3.0** 打造的高审美本地音乐播放器，内置 4 个实时音频驱动的 WebGL2 光学艺术空间、诗意歌词舞台（Optical Poetry 4.0）、系统级透明穿透边缘声纹光圈，以及零云端局域网跨设备互传。

---

## 核心特性

### 1. 四大 WebGL2 实时音频光学艺术空间（快捷键 `1–4`）
- **棱镜奇点**：全屏流体真实封面暗室 + 多切面蓝宝石双界面折射色散光谱丝带 + 双解析 3D 铂金玻璃星盘轨道环。
- **液态黑胶**：纯 WebGL2 解析 3D 43° 倾角黑曜石克拉尼（Cymatics）唱盘 + 蓝宝石曲率圆顶旋转封面碟心 + 激光唱针（支持轻点播停、拖拽落针定位）。
- **声学星海**：全屏无缝油画丝绸流体封面背景 + 9 层半透明编织丝绸声浪海 + 实时谐波丝带与珍珠焦散。
- **长虹诗幕**：宽幅烟熏厚磨砂建筑长虹玻璃柱 + 各向异性背光柔散与双折射高光 + 静谧暗房歌词阅读区。

### 2. 诗意歌词舞台（Optical Poetry 4.0）与词封面工坊
- 44% 黄金视口居中弹簧滚动、60fps 零 React 重渲染逐字流光扫过、焦点光斑、竖直光针与双语 LRC 支持。
- 内置多源自动补全封面与歌词 + 离线声学人声对齐 + 无损写回音频标签。
- 全空间统一纯享模式（`F`）与持久化歌词开关（`L`）。

### 3. 系统级屏幕四周声纹光圈（Windows + Android 双端）
- **Windows 端**：独立透明鼠标穿透置顶窗口（`WS_EX_LAYERED | WS_EX_TRANSPARENT`），切后台/最小化自动点亮，支持 `Ctrl+Alt+L` 全局快捷键、极光/棱镜/细丝三形态、多屏选择、全屏游戏/视频自动避让、防录屏捕获与电池省电降帧。
- **Android 端**：原生 Kotlin `TYPE_APPLICATION_OVERLAY` 透明触摸穿透 **OpenGL ES 3.0** 悬浮窗，自动读取机身物理屏幕圆角（`WindowInsets.getRoundedCorner()`）贴合曲面/圆角边缘，内置锁屏自动休眠、前台媒体通知栏播控服务与下拉控制中心「乐棱光圈」快捷磁贴。

### 4. Android 竖屏专属适配（非桌面硬搬）
- 四大 WebGL2 空间针对竖屏窄屏独立校准构图比例（棱镜与 3D 黑胶自动居中上移成视觉焦点，长虹玻璃自适应宽柱面）。
- 完整适配刘海/挖孔状态栏与手势导航条安全区（`safe-area-inset`），底栏采用单手拇指触控双行布局，曲库/互传/光圈升级为底部圆角玻璃 Sheet。
- 支持一键扫描手机本地音乐目录、系统文件选择器导入，以及直连 Windows 端局域网地址一键拉取同步曲库、封面、歌词与收藏配色。

### 5. 零云端局域网互传（LAN Sync）
- 支持 MP3 / FLAC / WAV / M4A / AAC / OGG / OPUS / ALAC 本地解码播放。
- 内置局域网 HTTP 同步与二维码：同一 Wi-Fi 下电脑与手机双向传歌、网页试听/下载，并支持手机端一键拉取电脑版曲库。

---

## 下载与安装（最新 v1.0.1）

请前往本仓库 [Releases（最新版）](https://github.com/kit686/yueleng/releases/latest) 页面下载对应安装包：
- **Windows x64 安装版**：`Yueleng-v1.0.1-windows-x64-setup.exe`（中文向导安装，内置 `WebView2Loader.dll`）
- **Windows x64 绿色便携版**：`Yueleng-v1.0.1-windows-x64-portable.zip`（解压后双击 `乐棱.exe` 即用）
- **Android arm64-v8a 安装包**：`Yueleng-v1.0.1-android-arm64.apk`（Android 7.0+，16KB 页对齐适配 Android 15/16；如需后台跨应用边缘光圈请在「光圈」设置中授予悬浮窗权限）

---

## 项目架构

```text
├── crates/lume-core/      # 跨平台纯 Rust 共享核心（声学 DSP、64 频段 FFT、8 套策展色板、元数据、曲库、LAN Sync）
├── src-tauri/             # Tauri v2 双端壳（Windows WASAPI/SMTC/光圈窗 + Android Oboe/JNI 桥接）
├── android-native/        # Android 原生 Kotlin 源码（OpenGL ES 3.0 边缘光圈悬浮窗、媒体前台服务、快捷磁贴）
├── src/                   # React 19 + TypeScript + WebGL2 前端（桌面横屏 + 移动端竖屏双态适配）
└── docs/                  # 项目架构与交接文档
```

## 本地构建

```bash
# 安装依赖
pnpm install

# Windows 开发与打包
pnpm tauri dev
pnpm tauri build --bundles nsis

# Android 构建（需配置 ANDROID_HOME、NDK_HOME 及 aarch64-linux-android 目标）
pnpm tauri android init
pnpm tauri android build --apk --target aarch64
```
