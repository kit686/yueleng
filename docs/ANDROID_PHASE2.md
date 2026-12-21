# 乐棱 — 二期安卓端（Android Phase 2）架构衔接方案

本项目在设计第一天即按 **Windows + Android 双端统一架构** 拆分代码，二期安卓落地时约 85% 的逻辑与视觉代码直接复用，无需重写。

## 直接复用的模块

1. **`crates/lume-core`（100% 复用）**：
   - 交叉编译为 `aarch64-linux-android` 静态库，直接提供离线声学画像、64 频段实时 FFT、8 套美术馆策展色板、`ColorEvolver` 段落缓动演进、元数据/封面取色、曲库 JSON 持久化与 LAN Sync 协议模型。
2. **`src/` React + WebGL2 主画布（95% 复用）**：
   - 通过 `tauri android init` 直接运行同一套 Stage-First 画布、流体着色器、玻璃抽屉与歌词视图，仅需为移动端补充底部手势抽屉高度与安全区（`env(safe-area-inset-*)`）。
3. **`src/shaders/edgeHalo.ts` GLSL 片段着色器（直接移植至 OpenGL ES 3.0 / AGSL）**：
   - 双层光圈着色器采用标准 GLSL ES 300 语法，几乎零改动即可在安卓原生 `GLSurfaceView` / `RuntimeShader (AGSL)` 中运行，并读取安卓物理屏幕圆角半径 `WindowInsets.getRoundedCorner()` 自动贴合机身 R 角。

## 二期需补齐的原生 Kotlin 插件（Tauri v2 Mobile Plugin）

| 模块 | 安卓原生实现方案 | 与 Rust 核心对接方式 |
| --- | --- | --- |
| **后台音频播放与锁屏/蓝牙线控** | `Media3 ExoPlayer` + `MediaSessionService` 前台通知服务 | 自定义 `AudioProcessor` 旁路获取 PCM 帧，通过 JNI / Tauri 插件喂入 `lume_core::dsp::RealtimeAnalyzer` |
| **系统级四周声纹光圈悬浮窗** | `WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY` + `FLAG_NOT_TOUCHABLE \| FLAG_NOT_FOCUSABLE \| FLAG_LAYOUT_IN_SCREEN` | 在亮屏解锁（`KeyguardManager` 检测非锁屏）且后台播放时启动轻量 `GLSurfaceView`（透明背景 + `edgeHalo.glsl`），接收 30/60Hz 频谱与色板参数 |
| **通知栏快捷开关** | Android `TileService`（下拉控制中心一键显隐光圈） | 调用悬浮光圈 Service 显隐并同步状态 |
| **原生局域网极速互传客户端** | 扫码解析 Windows 端生成的 `http://<LAN_IP>:18920` URL | 直接对接一期已就绪的 `/api/manifest`、`/api/sync/metadata`、`/api/tracks/{id}/audio` 与 `/api/tracks/upload` 接口 |

## 二期环境准备

```bash
# 安装 Android SDK / NDK 并配置 ANDROID_HOME 与 NDK_HOME 后：
rustup target add aarch64-linux-android armv7-linux-androideabi
pnpm tauri android init
pnpm tauri android dev
```
