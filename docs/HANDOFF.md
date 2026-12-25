# 乐棱（Yueleng）项目交接文档

> 最后更新：2026-12-25  
> 当前最新稳定基线：`main` 分支（`v1.1.1` Windows + Android 双端修复发布版，GitHub Releases 分发：`https://github.com/kit686/yueleng/releases`；历史早期基线标签 `v3.1-stable` 位于 `6b448c0`）  
> 工作目录：`c:\Users\35902\Desktop\agent项目\音乐播放器`

---

## 1. 产品定位与铁律

- **产品名称**：**乐棱**（桌面端窗口标题、托盘菜单、SMTC、弹窗、局域网网页端等**一切用户可见文案严禁出现 `Lume`、`声境`、`声晕`**；内部 Rust crate 名 `crates/lume-core` 和现有内部文件名保持不动，避免无谓重构）。
- **定位**：Windows（一期，当前主力）+ Android（二期，见 [ANDROID_PHASE2.md](./ANDROID_PHASE2.md)）双端沉浸式本地音乐播放器，目标达到市面顶级视觉力。
- **核心特色**：
  1. 四个 WebGL2 实时音频驱动光学艺术空间（快捷键 `1–4`，纯享/禅定模式 `F`，歌词开关 `L`）。
  2. 后台沉浸模式：屏幕四周 100% 鼠标穿透的透明 WebGL2 可动声纹边缘光圈（`Ctrl+Alt+L` 或切后台自动触发），随曲风/封面自动变色。
  3. 诗意歌词舞台（Optical Poetry 4.0）+ 自动联网补全封面与双语歌词 + 本地离线声学人声对齐 + 无损写回音频标签。
  4. 零云端局域网扫码互传（Axum 局域网服务，手机扫码听歌/下载/反向传歌/同步收藏配色）。

---

## 2. Git 协作规范与关键回退锚点

- 项目为本地 Git 仓库（`main` 分支），`.gitignore` 已忽略 `node_modules/`、`dist/`、`target/`、`src-tauri/target/`、`src-tauri/gen/` 等产物。
- **关键回退锚点**：
  - `8aa8bb4`：**当前最新视觉基线**（长虹诗幕 v8.1 烟熏厚磨砂长虹玻璃 + 液态黑胶 v7.1 自适应防裁切构图与左上激光唱针 + 棱镜奇点 v7.0 + 声学星海 v4.0 + 歌词/纯享体验修复）
  - `fc50151`：3D 液态黑胶初版 + 棱镜光束剧场 + 36 柱明暗长虹玻璃
  - `c3f1f45`：歌词开关持久化 + 四空间统一纯享歌词 + 3D 黑胶透明交互区
  - `414e7ed`：UI 博物馆封面框 + 空间切换动效 + 可拖拽波形进度条 + 曲库封面缩略图
  - `4a983a3`：GPU 双封面液态渐变 + 情绪导演 + 多切面蓝宝石棱镜
  - `3164f9b`：多频段弹簧节拍阻尼校准
  - `v3.1-stable`（`6b448c0`）：早期 3.1 稳定基线标签
- **后续开发硬性要求**：
  - 每次做视觉、着色器或较大功能改动前，确认工作区干净，**小步修改、验证（`pnpm build` + WebGL2 无报错检查）通过后立刻 `git commit`**。
  - 若需要尝试激进的视觉/Shader 方案，先切临时分支或先打 commit 存档，确保用户随时可回退（`git reset --hard <hash>` 或 `git checkout v3.1-stable`）。
  - **GitHub 持续发版铁律（用户硬性要求）**：本软件直接通过 GitHub Releases（`https://github.com/kit686/yueleng/releases`）对外提供下载与宣传。**以后每次修复 Bug 或完成功能迭代后，必须递增版本号（`package.json`、`Cargo.toml`、`src-tauri/tauri.conf.json`），重新打包并通过校验的 Windows（NSIS 安装包 + 便携版 ZIP）与 Android（签名 arm64 APK + 16KB 页对齐 + `libc++_shared` 校验）双端安装包，连同 `SHA256SUMS.txt` 一起打 Git Tag、推送至 `origin/main` 并发布新的 GitHub Release（标记为 Latest）**。

---

## 3. 当前项目架构与核心文件

技术栈：**Tauri v2** + **Rust Workspace**（纯 Rust 跨平台核心 `crates/lume-core` + Windows 桌面壳 `src-tauri`）+ **React 19 / TypeScript / Vite / WebGL2**。

### 前端核心 (`src/`)
| 模块 | 路径 | 说明 |
| --- | --- | --- |
| WebGL2 渲染引擎 | `src/components/PrismCanvasEngine.tsx` | `ENGINE_REV = 17`。桌面端启用 `preserveDrawingBuffer` + 原子级缩放同步重绘（彻底消除拖动窗口黑屏）+ 3-Pass `RGBA8` 选择性泛光；移动端单 Pass ACES 直出 + 1.0 DPR（≤960px）性能预算；64×64 `R8` 频谱瀑布历史纹理 + 双封面乒乓纹理 GPU 液态渐变 + 无锁音频 `beat_kick`/`snare_snap` 双频段节拍引擎 + 移动端陀螺仪倾斜交互 + 独立 VAO/上下文恢复防黑屏 |
| 四个光学空间 Shader | `src/shaders/prismSpaces.ts` | 见下方「四空间当前定型状态」（竖屏构图严格隔离在 `aspect < 0.92`，桌面端数学零改动） |
| 歌词舞台 | `src/components/LyricsStage.tsx` | Optical Poetry 4.0：44% 黄金视口居中弹簧滚动、60fps 零 React 重渲染逐词/逐字顺序流光扫过、滚动浏览时自动解除远端歌词淡化与模糊（`.user-browsing`）、无歌词极简轻语胶囊、支持 HUD 轻触显隐 |
| 粒子层 | `src/components/NebulaParticles.tsx` | 光学散景 3D 景深光斑粒子（移动端与省电态自适应降粒子数） |
| 极简主控 UI | `src/App.tsx`、`src/components/GlassControls.tsx`、`src/components/BrandIcons.tsx` | 桌面端黑曜石磨砂顶栏与底栏；移动端三层对称底栏（46 柱波形轨 + 居中 50px 实心播放键 + 三功能胶囊）；轻触显隐 HUD（词/封面与退出纯享自动隐藏）；国内免梯子更新胶囊与弹窗 |
| 三大极简抽屉 | `src/components/LibraryDrawer.tsx`、`src/components/LanSyncDrawer.tsx`、`src/components/SettingsDrawer.tsx` | 曲库、局域网扫码互传（内置摄像头实时 `jsQR` 扫码 + 拍照识码 + 流式进度与校验防丢曲）、光圈与外观（5%–100% 感知曲线强度、Windows 任务栏避让、国内更新检测） |
| 词封面工坊与切歌岛 | `src/components/MetadataStudioModal.tsx`、`src/components/LiquidTrackToast.tsx` | 多源搜索封面/歌词、严格置信度人声对齐 +「唱到哪句点哪句」一键校准、写入标签；舞台切歌提示带右上角即时关闭按钮 |
| 后台边缘光圈 | `halo.html`、`src/halo-main.tsx`、`src/components/HaloOverlayApp.tsx`、`src/shaders/edgeHalo.ts` | 透明穿透顶层窗口，5%–100% 非线性感知曝光曲线，支持 `极光 / 棱镜 / 细丝` 三形态、Windows 任务栏避让与置顶自愈、全屏避让、防录屏、省电降帧 |
| 样式表 | `src/styles/theme.css` | 统一字体分工（`--font-lyrics` 衬线仅用于歌词，`--font-display`/`--font-sans` + `tabular-nums` 用于全部 UI）；含 `.vinyl-3d-stage-zone`、`.zen-lyrics-cinema` 与博物馆封面框样式 |

> **遗留未使用文件**（尚未清理，待用户确认后可统一删除）：`src/components/LiquidVinylDeck.tsx`（空间 2 已全面切换为纯 WebGL2 3D 黑胶）、`src/components/FluidBackdrop.tsx`、`src/shaders/fluidStage.ts`、`src/components/ArtworkFrame.tsx`。

### 四空间当前定型状态（`src/shaders/prismSpaces.ts`）
1. **`1` 棱镜奇点（`PRISM_SINGULARITY_FRAG` v8.0）**
   - 独立天文光学暗室美学：深空星图与精密星盘标尺背景（彻底摆脱流体封面雷同感）+ 左上入射白光激光经黑曜石蓝宝石多切面双界面折射水晶色散出七彩光谱束 + 双金银陀螺轨道环与浮动卫星微晶 + 底部光学平台微光地平线 + 陀螺仪倾斜交互。
2. **`2` 液态黑胶（`LIQUID_VINYL_FRAG` v8.0）**
   - 独立极简工业美学黑胶唱机台：拉丝阳极氧化深灰金属台面 + 高精度微沟槽黑曜石唱片 + 蝶形各向异性高光与细微光谱衍射 + 机械精雕唱臂轴座与金属唱臂/唱头 + 碟心旋转高清专辑封面；移动端竖屏采用近圆大盘面构图，支持陀螺仪与触摸控制。
3. **`3` 声学星海（`ACOUSTIC_NEBULA_FRAG` v4.0）** — **最高保护红线，100% 原样保留**
   - 全屏无缝油画丝绸流体封面背景（无割裂黑底）+ 9 层半透明编织丝绸声浪海 + 3 条实时谐波丝带与交点珍珠焦散。
4. **`4` 长虹诗幕（`KINETIC_MONOLITH_FRAG` v9.0）**
   - 独立建筑光影美术馆（James Turrell / 安藤忠雄光廊风格）：宽幅厚重建筑长虹玻璃幕墙 + 顶部天窗体积光 + 竖向节拍呼吸光柱 + 暗室通透歌词视域，移动端 2-tap 低开销着色优化。

### 后端与原生核心 (`crates/lume-core` & `src-tauri` & `android-native`)
- `crates/lume-core/src/`：`dsp.rs`（严格置信度阈值 + 分段一致性校验的声学歌词对齐，低置信度拒绝乱改；9/9 单测通过）、`updater.rs`（国内免梯子并发多源更新检测：jsDelivr / Fastly / ghfast.top 镜像 + GitHub API，读取仓库根目录 `version.json`）、`lan_sync.rs`（默认端口 `18920`，流式拉取 + 并发信号量 + `Content-Length` 完整性校验 + 失败自动重试 + `lan-sync-progress` 实时进度事件，彻底消除互传丢曲）、`metadata.rs`、`online_meta.rs`、`library.rs`、`models.rs`、`palettes.rs`。
- `src-tauri/src/`：`audio_engine.rs`（无锁 `AtomicUsize` 环形 PCM 采样池 + 瞬态 `beat_kick`/`snare_snap` 节拍检测，Android 30Hz 节流推送）、`win_platform.rs`（支持 `avoid_taskbar` 工作区贴合与 `reassert_halo_topmost` 置顶自愈）、`smtc.rs`、`android_bridge.rs`（零 JSON 84-float JNI 遥测推送 + 相机/悬浮窗权限与系统浏览器拉起）、`lib.rs`。
- `android-native/`：Git 追踪的 Android 原生 Kotlin 与配置镜像（含 `TextureView` + `EGL14` OpenGL ES 3.0 零触控遮挡边缘光圈服务 `EdgeHaloOverlayService.kt`、Android 12+ `maximumObscuringOpacityForTouch` 安全透明度限幅、5%–100% 感知曲线渲染器 `EdgeHaloGLRenderer.kt`、`CAMERA` 权限与外部链接桥接）。修改 Android 原生代码时需同步镜像到 `src-tauri/gen/android/app/src/main/...` 与 `android-native/`。

---

## 4. 用户审美偏好与避坑清单（必读！）

### 用户明确认可、务必保留的体验
1. **油画丝绸感的真实流体封面背景（尤其是「声学星海」）**：用户明确指出**非常喜欢当前充满艺术张力的流体封面背景**，**绝不要把它过度模糊成平淡的 Apple Music 彩泥渐变**！磨砂柔散仅用于「长虹诗幕」的厚玻璃背后。
2. **「声学星海」与「棱镜奇点」当前视觉水准**：用户实测两张真图后均明确满意，除非用户主动提出调整，否则保持不动。
3. **歌词美术（Optical Poetry 4.0）**：绝不擅自改动歌词字体、44% 居中、逐字流光扫过与竖直光针效果。
4. **歌词与纯享模式的严格一致性**：
   - 切空间时**绝不能强制开启或关闭歌词**（保持用户 `showLyrics` 选择并持久化）。
   - 纯享模式（`F`）在**所有 4 个空间**统一遵循：歌词开 → 居中纯享 Optical Poetry 歌词；歌词关 → 100% 纯净无字画面。
5. **弹簧节奏律动需克制优雅**：弹簧参数已校准（阻尼 `19.0` / 刚度 `145.0` / 后处理缩放 `0.0055`），避免棱镜与长虹过度剧烈抖动。
6. **大厂简约克制 UI + 暗室控光 + 高性能**：禁止 `Sparkles ✨` 图标、英文大写营销副标题、说明文案堆砌、廉价霓虹边框；保留 `governColor` 暗室曝光控制；禁止在 `pointermove` 写 `:root` CSS 变量；DPR 限幅 `<= 1.15`；窗口隐藏暂停 RAF。

### 踩过的坑（严禁重犯）
1. **绝不能把封面纹理降采样成 `128×128` 模糊画布或删除 `sampleFluidCoverMesh`**。
2. **长虹玻璃忌用过细过密的透明竖条（如 36 根 + 高锐度原图）**：高饱和涂鸦/二次元封面会被切碎成刺眼斑马条纹，且不要用大面积均匀漫反射灰高光导致像“灰铁皮卷帘门”；必须保持宽柱面 + 暗部通透烟熏水晶 + 背光磨砂柔散。
3. **Windows WebView2 / D3D11 WebGL2 安全红线**：禁用高 LOD `textureLod`；所有 `pow(max(x, 0.0001), y)` 与除法防 NaN/0；保留独立 VAO、卸载时解绑 `TEXTURE0..TEXTURE4`、`UNPACK_FLIP_Y_WEBGL` 复位与 `webglcontextlost/restored` 恢复；改 Shader 后顺手递增 `PrismCanvasEngine.tsx` 中的 `ENGINE_REV` 确保 HMR 热重编译。
4. **抽屉内垂直滚动卡片必须保留 `flex-shrink: 0`**（如 `.ios-group`）。
5. **避免用 Python 原地截断覆盖 Vite 监听的 TS 文件**；每次用 `edit_file` 编辑 `prismSpaces.ts` 注意避免匹配到多空间公共变量导致 GLSL 变量重定义，改动后务必在真实 WebGL2 浏览器环境验证零着色器编译错误。

---

## 5. 双端本地开发、构建与发版须知

### 环境与工具链路径
- **Cargo & MinGW**：`$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"`（Windows 使用 `stable-x86_64-pc-windows-gnu`，`.cargo/config.toml` 配置了 `target-dir = "C:/Users/35902/.lume-target"` 与 USTC 镜像源，以及 `aarch64-linux-android` 的 16KB 页对齐链接参数）。
- **本机代理**：`http://127.0.0.1:7897`（`git push`、Tauri NSIS 工具下载、Gradle 拉依赖前必须显式设置 `$env:HTTP_PROXY` / `$env:HTTPS_PROXY`）。
- **Android SDK / NDK / JDK / 正式签名**：
  - `ANDROID_HOME` / `ANDROID_SDK_ROOT` = `D:\Android\Sdk`
  - `NDK_HOME` = `D:\Android\Sdk\ndk\27.3.13750724`
  - `JAVA_HOME` = `D:\Program Files\BellSoft\LibericaJDK-21`
  - 持久化发布签名 Keystore：`D:\Android\keystore\yueleng-release.jks`（alias `yueleng`，storepass/keypass `yueleng2026`，已在 `build.gradle.kts` 中配置，**切勿更换签名以免覆盖安装失败**）
  - 中文目录绕过：`src-tauri/gen/android/gradle.properties` 中需保留 `android.overridePathCheck=true`（已镜像到 `android-native/gradle.properties`）。
- **防文件锁（`os error 32`）**：若正在运行 `C:\Users\35902\.lume-target\...` 下的 `lume-desktop.exe` 或 `pnpm tauri dev`，构建前须先关闭（独立安装在 `D:\yueleng\lume-desktop.exe` 的已安装版不会锁住编译目录）。

### 常用构建与校验命令
```powershell
$env:PATH = "$env:USERPROFILE\.cargo\bin;D:\Program Files\BellSoft\LibericaJDK-21\bin;$env:PATH"
$env:JAVA_HOME = "D:\Program Files\BellSoft\LibericaJDK-21"
$env:ANDROID_HOME = "D:\Android\Sdk"; $env:ANDROID_SDK_ROOT = "D:\Android\Sdk"
$env:NDK_HOME = "D:\Android\Sdk\ndk\27.3.13750724"
$env:HTTP_PROXY = "http://127.0.0.1:7897"; $env:HTTPS_PROXY = "http://127.0.0.1:7897"

# 1. 前端构建 & 核心单测（当前 7/7）
pnpm build
cargo test -p lume-core

# 2. Windows 正式版（NSIS 安装包 + 手动打包绿色便携版含 WebView2Loader.dll）
pnpm tauri build --bundles nsis

# 3. Android arm64 正式签名 APK
pnpm tauri android build --apk --target aarch64
```

### Android 发版前必检项（防启动闪退红线）
1. `llvm-readelf -d liblume_desktop_lib.so` 必须包含 `DT_NEEDED: [libc++_shared.so]`（依赖 `src-tauri/Cargo.toml` 中 Android 目标启用 `cpal` 的 `oboe-shared-stdcxx`）。
2. `llvm-readelf -l liblume_desktop_lib.so` 所有 `PT_LOAD` 段对齐必须为 `0x4000`（16KB，适配 Android 15/16 新机）。
3. `zipalign -c -v -P 16 4` 与 `apksigner verify --verbose`（v2 签名）通过，`aapt2 dump badging` 确认 `versionCode` 严格递增且 `application-label:'乐棱'`。
4. 每次修完 Bug / 发新版后，同步归档 `release/vX.Y.Z/`（含 NSIS 安装包、便携 ZIP、签名 APK、`SHA256SUMS.txt`），推送 `main` + `vX.Y.Z` tag 到 `https://github.com/kit686/yueleng`，并通过 GitHub Releases 发布新版（标记为 `Latest`）。

---

## 6. 当前进度与发布状态

- **v1.1.1 桌面体验与状态同步修复版（最新 Release）**：
  - 修复导入音乐时因曲库事件异步延迟导致播放界面停留在旧曲目的问题（导入后即时合并本地曲库、自动收起抽屉/弹窗、强制重挂载歌词舞台并增加后台自愈同步）。
  - 修复 Windows 端拖动/缩放窗口时 WebGL2 画面黑屏问题（桌面端启用 `preserveDrawingBuffer: true`、屏蔽瞬时 `0×0` 尺寸并改为渲染帧内原子缩放重绘）。
  - 电脑端后台边缘光圈的右下角换歌小弹窗右上角新增可点击关闭按钮（通过 Win32 `GetCursorPos` + `WS_EX_TRANSPARENT` 动态热区切换，仅关闭键可点且不抢焦点，屏幕其余区域始终 100% 鼠标穿透）。
  - 修复顶栏全屏画廊 / 还原按钮图标，实时监听窗口最大化状态并在全屏/最大化时切换为向内还原图标（`Minimize2`）。
- **v1.1.0 双端全面体验重塑版**：
  - **四空间美术大改**：保留「声学星海 v4.0」油画丝绸流体封面，彻底重构「棱镜奇点 v8.0」（天文暗室激光色散观测仪）、「液态黑胶 v8.0」（精密黑曜石唱机与机械唱臂，手机端近圆大盘）与「长虹诗幕 v9.0」（建筑天窗光廊），彻底消除空间雷同感；手机端新增陀螺仪控制背景、棱镜与黑胶倾角。
  - **安卓系统光圈与双端强度曲线修复**：安卓悬浮窗重构为 `TextureView` + `EGL14` + 系统安全透明度限幅，彻底解决开启后台光圈后全屏无法点击的问题；双端光圈强度支持 `5%–100%` 真实非线性感知衰减，低档细腻柔和不刺眼；Windows 端新增「避让底部任务栏」与置顶自愈。
  - **移动端布局、歌词、扫码互传与无梯子更新**：重构手机端三层对称播放底栏（居中大播放键、底部防歌词漏出）；滚动浏览歌词自动清晰显示远端行；「词/封面」与「退出纯享」改为轻触显隐；搜不到歌词时改用单行轻语胶囊；换曲浮窗右上角新增关闭按钮；歌词新增「唱到哪句点哪句」秒级精准对齐并收紧自动对齐误判门槛；手机互传新增摄像头实时扫码 + 拍照识码 + 流式校验零丢曲；新增国内免梯子更新检测与一键高速镜像下载。
  - **安卓节拍精准度与全局性能优化**：音频线程改用无锁环形采样池与瞬态 Kick/Snare 节拍检测，移动端渲染改用单 Pass ACES + 1.0 DPR 预算 + 轻量玻璃模糊，显著提升流畅度。
- **v1.0.1 双端修复版**：
  - 修复歌词「声学自动对齐进度」点击无效问题（升级 Mid/Side 立体声二阶 Butterworth Biquad 人声分离 + `±25s` 粗精两级加权 Pearson 互相关对齐，修正 LRC 标签回写偏移符号，补充立体声回归单测）。
  - 修复多行歌词（两行及以上）蓝光在上下两行同时右移问题（保留 Optical Poetry 4.0 全部视觉基因，改为单变量 `--line-sweep-num` + 纯 CSS `calc()` 逐词/逐字按阅读顺序流光扫过）。
  - 修复 Android 端启动即闪退问题（为 `cpal` 启用 `oboe-shared-stdcxx` 正确链接 `libc++_shared.so`、开启 `aarch64-linux-android` 16KB ELF 页对齐、Android 音频流延迟初始化 + `catch_unwind` 防护、Android 14+ `RECEIVER_NOT_EXPORTED` 合规加固）。
- **v1.0.0 双端初版基线**：
  - **Windows x64**：NSIS 中文安装程序 + 绿色免安装便携压缩包（内置 `WebView2Loader.dll`，无多余 MinGW 运行时依赖）。
  - **Android arm64-v8a**：已签名正式 APK，含完整 `lume-core` + `Oboe/cpal` 音频解码与 64 频段 FFT + `rustls-tls`、四大 WebGL2 空间竖屏专属构图、本地音乐扫描/文件导入/局域网直连拉取，以及原生 Kotlin OpenGL ES 3.0 系统级边缘光圈悬浮窗（`android-native/`）、前台锁屏播控服务与下拉快捷磁贴。
  - **本地发布归档目录**：`release/vX.Y.Z/`（已在 `.gitignore` 中忽略，安装包统一通过 GitHub Releases 分发）。
- **后续迭代建议（v1.1+）**：
  - 按真实安卓机型实测反馈微调悬浮窗圆角贴合与各厂商后台保活引导；
  - 清理遗留未用旧前端组件（`LiquidVinylDeck.tsx`、`FluidBackdrop.tsx`、`fluidStage.ts`、`ArtworkFrame.tsx`）并去重 `theme.css`。
