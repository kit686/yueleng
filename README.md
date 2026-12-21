# 乐棱

> **现代美术馆 + 流动光影** 沉浸式本地音乐播放器（Windows / Android 双端 Tauri v2 架构）

## 核心特性

1. **沉浸画布优先（Stage-First）**：
   - WebGL2 域扭曲流体色场背景（Domain-warped Fluid Shader），带精细画廊印刷噪点防色带；
   - 悬浮画框封面（无封面曲目自动生成专属动态声环画作）；
   - 半透明毛玻璃抽屉按需滑出（馆藏曲库、歌单、局域网互传、沉浸设置），保持主舞台零杂乱。
2. **后台沉浸「屏幕四周声纹光圈」**：
   - 独立透明穿透置顶窗口（`WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE`），100% 鼠标穿透；
   - **双层融合着色器**：外层柔和呼吸的流体环境光晕 + 内圈极细丝绸感 64 频段发光声纹曲线（支持强度调节）；
   - **智能触发与避让**：播放中切后台/最小化自动淡入，切回主窗口或暂停淡出；支持全局快捷键 `Ctrl+Alt+L`、托盘开关、主屏/多屏选择、全屏视频/游戏自动避让、防会议共享/录屏捕获（`WDA_EXCLUDEFROMCAPTURE`）、切歌 3 秒美术馆展签微提示与插电 60fps / 电池 30fps 自适应省电。
3. **「乐曲风格 → 色彩」纯离线声学引擎**：
   - 离线整曲声学画像（能量、频谱明亮度、中频温暖度、低频占比、打击感与节奏感）映射至 8 套**美术馆策展色板**（`NOCTURNE · 夜曲` / `AMBER · 琥珀爵士` / `VELVET · 丝绒微醺` / `SOLARIS · 炽阳电波` / `VERDANT · 雾林呼吸` / `VERMILION · 熔岩余烬` / `COBALT · 靛蓝潮汐` / `ALABASTER · 素白回响`）；
   - **一歌定主调 + 段落情绪演进**：单曲内随主歌/副歌能量起伏以 2–5 秒缓动平滑演进明暗与色温，支持切换“融合专辑封面色”及单曲手动锁定色板。
4. **本地音频与局域网免线互传（LAN Sync）**：
   - 支持 MP3 / FLAC / WAV / M4A / AAC / OGG / OPUS，支持拖拽与本地文件夹非拷贝索引、自定义歌单、收藏、内嵌/同名 `.lrc` 歌词与 Windows 多媒体键（SMTC）；
   - 内置零云端局域网 HTTP 同步服务与二维码生成：同一 Wi-Fi 下手机扫码即可试听/下载电脑曲库、反向上传音频至电脑，并双向增量同步收藏与单曲配色。

## 目录架构

```text
├── crates/lume-core/      # 100% 平台无关 Rust 共享核心（双端复用：声学 DSP、策展色板、元数据、曲库、LAN Sync）
├── src-tauri/             # Tauri v2 桌面壳（Windows 原生音频后端、SMTC、透明穿透光圈、全屏避让、托盘、快捷键）
├── src/                   # React + TypeScript + WebGL2 GLSL 前端（index.html 主画布 + halo.html 透明光圈）
└── docs/ANDROID_PHASE2.md # 二期安卓原生适配蓝图（ExoPlayer Media3 + TYPE_APPLICATION_OVERLAY OpenGL ES）
```

## 开发与运行

```bash
# 安装前端依赖
pnpm install

# 启动 Windows 开发态（自动启动 Vite + Tauri v2）
pnpm tauri dev

# 构建 Windows 生产包
pnpm tauri build
```
