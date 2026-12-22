# 乐棱（Yueleng）项目交接文档

> 最后更新：2026-12-22  
> 当前最新稳定基线：`main` 分支（`v1.0.1` Windows + Android 双端发布版，GitHub Releases 分发：`https://github.com/kit686/yueleng/releases`；历史早期基线标签 `v3.1-stable` 位于 `6b448c0`）  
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
| WebGL2 渲染引擎 | `src/components/PrismCanvasEngine.tsx` | `ENGINE_REV = 15`。3-Pass `RGBA8` 选择性泛光 + 水平变形电影炫光（Anamorphic Bloom）+ 64×64 `R8` 频谱瀑布历史纹理 + 双封面乒乓纹理 GPU 液态渐变（`TEXTURE0` / `TEXTURE4` / `u_coverMix`）+ 多频段频谱通量弹簧节拍引擎（`u_rhythm`）+ 情绪段落导演（`u_director`）+ 黑胶物理转动惯性（`u_playState`）+ 移动端竖屏自动居中构图 + 独立 VAO/上下文恢复防黑屏 |
| 四个光学空间 Shader | `src/shaders/prismSpaces.ts` | 见下方「四空间当前定型状态」（竖屏构图严格隔离在 `aspect < 0.92`，桌面端数学零改动） |
| 歌词舞台 | `src/components/LyricsStage.tsx` | Optical Poetry 4.0：44% 黄金视口居中弹簧滚动、60fps 零 React 重渲染逐词/逐字顺序流光扫过（`tokenizeLyricLine` + 单变量 `--line-sweep-num` 纯 CSS `calc()`，支持多行依次扫光不串行）、焦点光斑、竖直光针、间奏三光点、双语 LRC |
| 粒子层 | `src/components/NebulaParticles.tsx` | 光学散景 3D 景深光斑粒子 |
| 极简主控 UI | `src/App.tsx`、`src/components/GlassControls.tsx`、`src/components/BrandIcons.tsx` | 黑曜石磨砂顶栏与底栏、实心雪花白播放键、72 柱支持完整指针捕获拖拽的真实音频波形进度条、空间切换 `.space-stage-enter` 动效、纯享模式四空间统一居中歌词逻辑、歌词开关 `localStorage` 持久化（`yueleng_show_lyrics`） |
| 三大极简抽屉 | `src/components/LibraryDrawer.tsx`、`src/components/LanSyncDrawer.tsx`、`src/components/SettingsDrawer.tsx` | 曲库（36×36 真实封面懒加载缩略图 + 播放态 3 柱均衡器）、局域网扫码互传（AirDrop 风格）、光圈与外观（iOS/macOS 分组列表） |
| 词封面工坊与切歌岛 | `src/components/MetadataStudioModal.tsx`、`src/components/LiquidTrackToast.tsx` | 多源搜索封面/歌词、人声自动对齐、写入标签；灵动岛级切歌浮窗 |
| 后台边缘光圈 | `halo.html`、`src/halo-main.tsx`、`src/components/HaloOverlayApp.tsx`、`src/shaders/edgeHalo.ts` | 透明穿透顶层窗口，已升级暗室控光色板 + 双追光彗星 + 编织丝绸焦散，支持 `极光 / 棱镜 / 细丝` 三形态、全屏避让、防录屏、省电降帧 |
| 样式表 | `src/styles/theme.css` | 统一字体分工（`--font-lyrics` 衬线仅用于歌词，`--font-display`/`--font-sans` + `tabular-nums` 用于全部 UI）；含 `.vinyl-3d-stage-zone`、`.zen-lyrics-cinema` 与博物馆封面框样式 |

> **遗留未使用文件**（尚未清理，待用户确认后可统一删除）：`src/components/LiquidVinylDeck.tsx`（空间 2 已全面切换为纯 WebGL2 3D 黑胶）、`src/components/FluidBackdrop.tsx`、`src/shaders/fluidStage.ts`、`src/components/ArtworkFrame.tsx`。

### 四空间当前定型状态（`src/shaders/prismSpaces.ts`）
1. **`1` 棱镜奇点（`PRISM_SINGULARITY_FRAG` v7.0）** — **用户实测已明确认可（「这种挺不错的」），勿随意削弱张力**
   - 全屏流体真实封面暗室 + 左上入射光柱经多切面蓝宝石双界面折射水晶色散出 5 条流体光谱丝带 + 双解析 3D 铂金玻璃轨道环（带瑞士星盘刻度）+ 3 颗卫星切面宝石 + 内部焦散与底部折射地平线。
2. **`2` 液态黑胶（`LIQUID_VINYL_FRAG` v7.1）** — **用户选定方案 A 并已完成构图校准（待用户用真实曲目二次复验）**
   - 纯 WebGL2 解析 3D 43° 倾角黑曜石克拉尼（Cymatics）唱盘悬浮于黑曜石水镜湖上方 + 真实水晶倒角厚度侧壁与频闪刻度 + 蓝宝石曲率圆顶旋转高清封面碟心 + 76 道细密纹路与温润蝶形各向异性高光 + 紧贴盘面的双 3D 丝绸声环 + **左上方斜落至左前外缘音轨的激光唱针**（彻底避开右侧歌词）。
   - 双栏模式按窗口宽高比自适应缩放与定位（`uv.x ∈ [0.045, 0.44]`），左侧完整不切边、右侧不撞歌词；纯享/空态自动居中放大；左侧 DOM 为透明 `.vinyl-3d-stage-zone`（点击播放暂停 + 涟漪，左右拖拽激光落针定位）。
3. **`3` 声学星海（`ACOUSTIC_NEBULA_FRAG` v4.0）** — **用户明确评价「顶级」，最高保护红线**
   - 全屏无缝油画丝绸流体封面背景（无割裂黑底）+ 9 层半透明编织丝绸声浪海 + 3 条实时谐波丝带与交点珍珠焦散。
4. **`4` 长虹诗幕（`KINETIC_MONOLITH_FRAG` v8.1）** — **用户选定方向 A 刚完成重做（待用户用真实曲目首次实测）**
   - 14～18 根宽幅厚重烟熏磨砂建筑长虹玻璃柱 + 9 点竖向椭圆各向异性磨砂光学柔散（彻底消除 36 条密集斑马纹/锯齿噪点）+ 背光丝绸极光阶梯折射 + 湿水晶柱面内壁双折射高光 + 细腻酸蚀磨砂微颗粒 + 中央静谧暗房歌词阅读区；已移除顶栏胶囊里多余的英文情绪标签。

### 后端与原生核心 (`crates/lume-core` & `src-tauri` & `android-native`)
- `crates/lume-core/src/`：`dsp.rs`（含 v2.0 Mid/Side 二阶 Biquad ±25s 粗精两级声学歌词自动对齐）、`metadata.rs`、`online_meta.rs`、`library.rs`（Windows 持久化路径 `C:\Users\35902\AppData\Local\Yueleng\library.json`；Android 使用 `app_local_data_dir()/Yueleng`）、`models.rs`、`palettes.rs`、`lan_sync.rs`（默认端口 `18920`，支持手机端 `pull_from_lan_peer`）。
- `src-tauri/src/`：`audio_engine.rs`（Windows WASAPI + Android Oboe 延迟启动与 `catch_unwind` 防护）、`win_platform.rs`、`smtc.rs`、`android_bridge.rs`（零 JSON 82-float JNI 遥测推送 + 权限/通知桥接）、`lib.rs`。
- `android-native/`：Git 追踪的 Android 原生 Kotlin 与配置镜像（因 `src-tauri/gen/` 已在 `.gitignore` 中忽略，修改 Android 原生代码时需同步更新 `src-tauri/gen/android/app/src/main/...` 与 `android-native/`）。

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

- **v1.0.1 双端修复版（最新 Release）**：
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
