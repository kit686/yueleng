# 乐棱（Yueleng）项目交接文档

> 生成时间：2026-12-22  
> 当前 Git 稳定基线：`main` 分支，基线标签 `v3.1-stable`（commit `6b448c0`）  
> 工作目录：`c:\Users\35902\Desktop\agent项目\音乐播放器`

---

## 1. 产品定位与铁律

- **产品名称**：**乐棱**（桌面端窗口标题、托盘菜单、SMTC、弹窗、局域网网页端等**一切用户可见文案严禁出现 `Lume`、`声境`、`声晕`**；内部 Rust crate 名 `crates/lume-core` 和现有内部文件名保持不动，避免无谓重构）。
- **定位**：Windows（一期，当前主力）+ Android（二期，见 [ANDROID_PHASE2.md](./ANDROID_PHASE2.md)）双端沉浸式本地音乐播放器。
- **核心特色**：
  1. 四个 WebGL2 实时音频驱动光学艺术空间（快捷键 `1–4`，禅定模式 `F`）。
  2. 后台沉浸模式：屏幕四周 100% 鼠标穿透的透明 WebGL2 可动声纹边缘光圈（`Ctrl+Alt+L` 或切后台自动触发），随曲风/封面自动变色。
  3. 诗意歌词舞台（Optical Poetry 4.0）+ 自动联网补全封面与双语歌词 + 本地离线声学人声对齐 + 无损写回音频标签。
  4. 零云端局域网扫码互传（Axum 局域网服务，手机扫码听歌/下载/反向传歌/同步收藏配色）。

---

## 2. Git 协作规范（重要！）

- 项目已初始化本地 Git 仓库（`main` 分支），`.gitignore` 已忽略 `node_modules/`、`dist/`、`target/`、`src-tauri/target/`、`src-tauri/gen/` 等产物。
- **稳定回退锚点**：`v3.1-stable`（`6b448c0`）。
- **后续开发硬性要求**：
  - 每次做视觉、着色器或较大功能改动前，确认工作区干净，**小步修改、验证通过后立刻 `git commit`**。
  - 若需要尝试激进的视觉/Shader 方案，先切临时分支或先打 commit 存档，确保用户随时可一句命令回退到上一稳定版（`git reset --hard <hash>` 或 `git checkout v3.1-stable`）。

---

## 3. 当前项目架构与核心文件

技术栈：**Tauri v2** + **Rust Workspace**（纯 Rust 跨平台核心 `crates/lume-core` + Windows 桌面壳 `src-tauri`）+ **React 19 / TypeScript / Vite / WebGL2**。

### 前端核心 (`src/`)
| 模块 | 路径 | 说明 |
| --- | --- | --- |
| WebGL2 渲染引擎 | `src/components/PrismCanvasEngine.tsx` | 4-Pass `RGBA8` 选择性泛光 + 64×64 `R8` 频谱瀑布历史纹理 + 原图封面直传硬件 Mipmap（`TEXTURE0`）+ 独立 VAO/上下文恢复防黑屏 |
| 四个光学空间 Shader | `src/shaders/prismSpaces.ts` | `1` 棱镜奇点（扭转双八面体水晶+双星环+3碎片+流体封面背景）、`2` 液态黑胶（暗室竖木格栅+封面流场）、`3` 声学星海（20层历史声浪海）、`4` 长虹诗幕（长虹玻璃折射流体封面） |
| 歌词舞台 | `src/components/LyricsStage.tsx` | Optical Poetry 4.0：44% 黄金视口居中弹簧滚动、60fps 零 React 重渲染逐字流光扫过、焦点光斑、竖直光针、间奏三光点、双语 LRC |
| 黑胶唱盘与粒子 | `src/components/LiquidVinylDeck.tsx`、`src/components/NebulaParticles.tsx` | 3D 视差熏黑玻璃唱盘+可拖拽激光唱臂；星海 3D 景深光斑粒子 |
| 极简主控 UI | `src/App.tsx`、`src/components/GlassControls.tsx`、`src/components/BrandIcons.tsx` | 苹果/B&O 风格黑曜石磨砂顶栏与底栏、实心雪花白播放键、72 柱真实音频波形进度条、自定义几何双棱/同心环 SVG |
| 三大极简抽屉 | `src/components/LibraryDrawer.tsx`、`src/components/LanSyncDrawer.tsx`、`src/components/SettingsDrawer.tsx` | 曲库（悬浮显操作）、局域网扫码互传（AirDrop 风格）、光圈与外观（iOS/macOS 分组列表） |
| 词封面工坊与切歌岛 | `src/components/MetadataStudioModal.tsx`、`src/components/LiquidTrackToast.tsx` | 多源搜索封面/歌词、人声自动对齐、写入标签；灵动岛级切歌浮窗 |
| 后台边缘光圈 | `halo.html`、`src/halo-main.tsx`、`src/components/HaloOverlayApp.tsx`、`src/shaders/edgeHalo.ts` | 透明穿透顶层窗口，支持 `极光 / 棱镜 / 细丝` 三种形态、全屏避让、防录屏、省电降帧 |
| 样式表 | `src/styles/theme.css` | 统一字体分工（`--font-lyrics` 衬线仅用于歌词，`--font-display`/`--font-sans` + `tabular-nums` 用于全部 UI） |

> **遗留未使用文件**（尚未清理，后续可酌情删除）：`src/components/FluidBackdrop.tsx`、`src/shaders/fluidStage.ts`、`src/components/ArtworkFrame.tsx`。

### 后端核心 (`crates/lume-core` & `src-tauri`)
- `crates/lume-core/src/`：
  - `dsp.rs`：实时频谱分析、低/中/高频能量、副歌绽放、离线人声频段能量包络（用于歌词自动对齐）
  - `metadata.rs` / `online_meta.rs`：本地音频解析、`lofty` 无损写回标签、网易云/iTunes/LRCLIB 多源封面与双语歌词抓取
  - `library.rs` / `models.rs` / `palettes.rs`：曲库持久化（存放在 `C:\Users\35902\AppData\Local\Yueleng\library.json`）、歌单/收藏、曲风与封面智能配色引擎
  - `lan_sync.rs`：Axum 局域网扫码互传服务（默认端口 `18920`）
- `src-tauri/src/`：
  - `audio_engine.rs`：本地多格式解码与无缝播放引擎（MP3/FLAC/WAV/M4A/AAC/OGG/OPUS）
  - `win_platform.rs` / `smtc.rs` / `lib.rs`：Windows 穿透光圈窗口、全屏检测、`WDA_EXCLUDEFROMCAPTURE` 防录屏、多显示器适配、全局热键 `Ctrl+Alt+L`、系统媒体控制 SMTC

---

## 4. 用户审美偏好与避坑清单（必读！）

### 用户明确认可、务必保留的体验
1. **歌词美术（Optical Poetry 4.0）**：用户明确夸赞“不是歌词，歌词很好”，不要擅自更改歌词字体、44% 居中、流光扫过与竖直光针效果。
2. **大厂简约克制 UI**：顶栏、底栏、白色实体播放键、无边框图标按钮、极简分组抽屉。禁止任何 `Sparkles ✨` 图标、禁止英文大写营销副标题（如 `ARCHIVE · LIBRARY`）、禁止大段解释说明文案、禁止浮夸的彩色描边。
3. **3.1 版封面流体背景 + 立体棱镜**：四个空间（尤其是 `棱镜奇点`）必须保留**真实专辑封面原图驱动的流体氛围背景**，以及立体锐利、层次分明的双八面体扭转水晶与双星环。
4. **暗室控光不刺眼**：通过 `governColor` 严格控制高亮度色板（如 `ALABASTER 素白回响`）的曝光上限，防止画面过曝白茫茫一片。
5. **高性能低负载**：禁止在 `pointermove` 中写 `:root` CSS 变量；仅在少数主容器上使用 `backdrop-filter`；限制 DPR；窗口隐藏时暂停 RAF。

### 踩过的坑（严禁重犯）
1. **绝不能把封面纹理降采样成 `128×128` 模糊画布或删除棱镜背景里的 `sampleFluidCoverMesh`**：否则所有空间的封面氛围都会消失，退化成灰蒙蒙的平淡背景。
2. **绝不能在未验证 Windows WebView2/D3D11 兼容性的情况下在 Shader 中使用高 LOD `textureLod` 或跳过 VAO/GL 清理**：会导致桌面端 WebGL2 画布直接黑屏。当前 `PrismCanvasEngine.tsx` 已具备独立 VAO、卸载全量解绑、`UNPACK_FLIP_Y_WEBGL` 复位与 `webglcontextlost/restored` 自动恢复。
3. **抽屉内垂直滚动卡片必须保留 `flex-shrink: 0`**（如 `.ios-group`）：否则矮窗口下 Flexbox 会把分组卡片压扁并被 `overflow: hidden` 裁掉一截。
4. **避免直接用 Python 原地截断覆盖正在被 Vite 监听的 TS 文件**：可能导致 Vite HMR 缓存空模块；尽量用工具正常编辑。

---

## 5. Windows 本地开发与构建须知

1. **Cargo 路径**：运行 `cargo` 或 `pnpm tauri` 命令时，PowerShell 需前置：
   ```powershell
   $env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"
   ```
2. **中文路径编译保护**：保留 `.cargo/config.toml` 中的 `target-dir = "C:/Users/35902/.lume-target"` 以及 `src-tauri/build.rs` 的 ASCII 图标拷贝逻辑（MinGW GNU 链接器处理中文目录必需）。
3. **防文件锁（`os error 32`）**：执行 `cargo build` 或 `pnpm tauri build` 之前，必须先关闭正在运行的 `pnpm tauri dev` / `lume-desktop.exe`。
4. **常用命令**：
   - 开发启动：`$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"; pnpm tauri dev`（或运行 `./dev.ps1`）
   - 前端构建校验：`pnpm build`
   - 核心单测：`$env:PATH = "$env:USERPROFILE\.cargo\bin;$env:PATH"; cargo test -p lume-core`

---

## 6. 后续可选推进方向（按用户优先级）

1. **细节微调（基于 `v3.1-stable` 小步 Git 提交）**：按用户新一轮体验反馈微调视觉或交互细节（例如清理已有曲库里残留的 `+-+` / `_数字` 文件名噪音等）。
2. **全链路功能验收**：实测后台边缘光圈（`Ctrl+Alt+L` / 最小化，切换 `极光 / 棱镜 / 细丝`）、局域网手机扫码互传、在线词/封面搜索与人声自动对齐。
3. **代码与样式瘦身**：删除遗留未用文件（`FluidBackdrop.tsx`、`fluidStage.ts`、`ArtworkFrame.tsx`），去重 `src/styles/theme.css` 中被覆盖的旧样式块。
4. **Windows 正式版打包**：关闭 dev 进程后运行 `pnpm tauri build`，验证安装包与 `WebView2Loader.dll` 打包完整性。
5. **二期 Android 端移植**：按 `docs/ANDROID_PHASE2.md` 复用 `crates/lume-core` 推进安卓端。
