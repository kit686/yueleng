import { useRef } from "react";
import { ArrowDownToLine, Loader2, RefreshCw, X } from "lucide-react";
import { HaloRingIcon } from "./BrandIcons";
import type {
  AudioDeviceInfo,
  ColorMode,
  HaloConfig,
  HaloStyle,
  MonitorInfo,
  MoodId,
  MoodPalette,
  Track,
  UpdateCheckResult,
} from "../types/lume";

interface SettingsDrawerProps {
  config: HaloConfig;
  monitors: MonitorInfo[];
  audioDevices: AudioDeviceInfo[];
  palettes: MoodPalette[];
  currentTrack: Track | null;
  haloActive: boolean;
  suppressedReason: string | null;
  isMobile?: boolean;
  overlayPermission?: boolean;
  updateInfo?: UpdateCheckResult | null;
  checkingUpdate?: boolean;
  onCheckUpdate?: () => void;
  onOpenUpdateModal?: () => void;
  onRequestOverlayPermission?: () => void;
  onClose: () => void;
  onChangeConfig: (next: HaloConfig) => void;
  onSelectAudioDevice: (deviceName: string | null) => void;
  onToggleHaloNow: () => void;
  onSetCurrentTrackMood: (mood: MoodId | null) => void;
}

const COLOR_MODES: { id: ColorMode; title: string }[] = [
  { id: "acoustic", title: "智能" },
  { id: "cover_blend", title: "封面" },
  { id: "manual", title: "自选" },
];

const HALO_STYLES: { id: HaloStyle; title: string }[] = [
  { id: "aurora", title: "极光" },
  { id: "prism", title: "棱镜" },
  { id: "razor", title: "细丝" },
];

export function SettingsDrawer({
  config,
  monitors,
  audioDevices,
  palettes,
  currentTrack,
  haloActive,
  suppressedReason,
  isMobile = false,
  overlayPermission = true,
  updateInfo = null,
  checkingUpdate = false,
  onCheckUpdate,
  onOpenUpdateModal,
  onRequestOverlayPermission,
  onClose,
  onChangeConfig,
  onSelectAudioDevice,
  onToggleHaloNow,
  onSetCurrentTrackMood,
}: SettingsDrawerProps) {
  const sliderDraggingRef = useRef(false);
  const patch = (partial: Partial<HaloConfig>) => onChangeConfig({ ...config, ...partial });

  const clampedIntensity = Math.max(0.05, Math.min(1.0, config.intensity));
  const intensityPct = Math.round(((clampedIntensity - 0.05) / (1.0 - 0.05)) * 100);
  const updateIntensityFromPointer = (clientX: number, rect: DOMRect) => {
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(rect.width, 1)));
    const val = Number((0.05 + ratio * (1.0 - 0.05)).toFixed(2));
    patch({ intensity: val });
  };

  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <aside className="glass-drawer" role="dialog" aria-label="光圈与外观">
        <div className="drawer-head compact-head">
          <span className="drawer-title">光圈与外观</span>
          <button className="icon-btn" onClick={onClose} title="关闭">
            <X size={16} strokeWidth={1.7} />
          </button>
        </div>

        <div className="drawer-body compact-body">
          {/* Group 1: Edge Halo */}
          <div className="ios-group">
            <div className="ios-row">
              <div>
                <div className="ios-label">边缘光圈</div>
                {suppressedReason && <div className="ios-sub">{suppressedReason}</div>}
              </div>
              <button
                className="halo-launch-btn"
                onClick={onToggleHaloNow}
                title={isMobile ? "切换屏幕四周系统声纹光圈" : "全局快捷键 Ctrl+Alt+L"}
              >
                <HaloRingIcon size={13} />
                <span>{haloActive ? "收起" : "预览"}</span>
              </button>
            </div>

            {isMobile && (
              <div className="ios-row">
                <div>
                  <div className="ios-label">悬浮窗权限</div>
                  <div className="ios-sub">
                    {overlayPermission ? "已授权 · 切后台自动贴合圆角边缘亮起" : "跨应用显示声纹光圈需开启悬浮窗"}
                  </div>
                </div>
                {overlayPermission ? (
                  <span className="perm-granted-badge">已开启</span>
                ) : (
                  <button
                    className="btn-gallery subtle"
                    style={{ height: 30, padding: "0 12px", fontSize: 12 }}
                    onClick={onRequestOverlayPermission}
                  >
                    去授权
                  </button>
                )}
              </div>
            )}

            <div className="ios-row">
              <span className="ios-label">形态</span>
              <div className="ios-segmented">
                {HALO_STYLES.map((st) => (
                  <button
                    key={st.id}
                    className={`ios-seg-btn ${(config.style ?? "aurora") === st.id ? "active" : ""}`}
                    onClick={() => patch({ style: st.id })}
                  >
                    {st.title}
                  </button>
                ))}
              </div>
            </div>

            <div className="ios-row">
              <span className="ios-label">强度</span>
              <div className="ios-slider-wrap">
                <div
                  className="liquid-volume-bar ios-slider"
                  role="slider"
                  aria-label="光圈强度"
                  aria-valuemin={5}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(clampedIntensity * 100)}
                  onPointerDown={(e) => {
                    sliderDraggingRef.current = true;
                    e.currentTarget.setPointerCapture?.(e.pointerId);
                    updateIntensityFromPointer(e.clientX, e.currentTarget.getBoundingClientRect());
                  }}
                  onPointerMove={(e) => {
                    if (!sliderDraggingRef.current) return;
                    updateIntensityFromPointer(e.clientX, e.currentTarget.getBoundingClientRect());
                  }}
                  onPointerUp={(e) => {
                    sliderDraggingRef.current = false;
                    e.currentTarget.releasePointerCapture?.(e.pointerId);
                  }}
                >
                  <div className="liquid-volume-rail">
                    <div className="liquid-volume-fill" style={{ width: `${Math.max(0, Math.min(100, intensityPct))}%` }} />
                  </div>
                  <span
                    className="liquid-volume-bead"
                    style={{ left: `${Math.max(0, Math.min(100, intensityPct))}%` }}
                  />
                </div>
                <span className="time-mono right">{Math.round(clampedIntensity * 100)}%</span>
              </div>
            </div>
          </div>

          {/* Group 2: Color & Mood */}
          <div className="ios-group">
            <div className="ios-row">
              <span className="ios-label">配色</span>
              <div className="ios-segmented">
                {COLOR_MODES.map((m) => (
                  <button
                    key={m.id}
                    className={`ios-seg-btn ${config.color_mode === m.id ? "active" : ""}`}
                    onClick={() => patch({ color_mode: m.id })}
                  >
                    {m.title}
                  </button>
                ))}
              </div>
            </div>

            {currentTrack && (
              <div className="ios-swatch-section">
                <div className="ios-swatch-head">
                  <span className="ios-sub">当前主题色</span>
                  {currentTrack.custom_mood && (
                    <button className="inline-reset-link" onClick={() => onSetCurrentTrackMood(null)}>
                      恢复自动
                    </button>
                  )}
                </div>
                <div className="compact-palette-grid">
                  {palettes.map((p) => {
                    const active = (currentTrack.custom_mood ?? currentTrack.acoustic?.mood_id) === p.id;
                    return (
                      <button
                        key={p.id}
                        className={`compact-palette-chip ${active ? "active" : ""}`}
                        onClick={() => onSetCurrentTrackMood(p.id)}
                      >
                        <span
                          className="compact-palette-orb"
                          style={{
                            background: `linear-gradient(135deg, ${p.secondary_hex}, ${p.accent_hex})`,
                          }}
                        />
                        <span>{p.label_zh}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Group 3: System & Behavior (Clean Single-Line Apple Settings Rows) */}
          <div className="ios-group">
            {!isMobile && audioDevices.length > 0 && (
              <div className="ios-row">
                <span className="ios-label">输出设备</span>
                <select
                  className="ios-inline-select"
                  value={audioDevices.find((d) => d.active)?.name ?? ""}
                  onChange={(e) => onSelectAudioDevice(e.target.value || null)}
                >
                  <option value="">跟随系统</option>
                  {audioDevices.map((d) => (
                    <option key={d.name} value={d.name}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!isMobile && (
              <div className="ios-row">
                <span className="ios-label">显示屏幕</span>
                <select
                  className="ios-inline-select"
                  value={config.monitor_mode}
                  onChange={(e) => patch({ monitor_mode: e.target.value })}
                >
                  <option value="primary">主显示器</option>
                  <option value="all">全部显示器</option>
                  {monitors.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {!isMobile && (
              <div className="ios-row">
                <div>
                  <div className="ios-label">避让底部任务栏</div>
                  <div className="ios-sub">光圈底边贴合任务栏上方，避免被底部菜单栏遮挡</div>
                </div>
                <button
                  className={`toggle-switch ${config.avoid_taskbar ? "on" : ""}`}
                  onClick={() => patch({ avoid_taskbar: !config.avoid_taskbar })}
                  aria-label="避让底部任务栏"
                />
              </div>
            )}

            <div className="ios-row">
              <span className="ios-label">切后台自动开启</span>
              <button
                className={`toggle-switch ${config.auto_background ? "on" : ""}`}
                onClick={() => patch({ auto_background: !config.auto_background })}
                aria-label="切后台自动开启"
              />
            </div>

            {!isMobile && (
              <div className="ios-row">
                <span className="ios-label">全屏自动隐藏</span>
                <button
                  className={`toggle-switch ${config.avoid_fullscreen ? "on" : ""}`}
                  onClick={() => patch({ avoid_fullscreen: !config.avoid_fullscreen })}
                  aria-label="全屏自动隐藏"
                />
              </div>
            )}

            {!isMobile && (
              <div className="ios-row">
                <span className="ios-label">防录屏捕获</span>
                <button
                  className={`toggle-switch ${config.exclude_from_capture ? "on" : ""}`}
                  onClick={() => patch({ exclude_from_capture: !config.exclude_from_capture })}
                  aria-label="防录屏捕获"
                />
              </div>
            )}

            <div className="ios-row">
              <span className="ios-label">切歌浮窗提示</span>
              <button
                className={`toggle-switch ${config.show_track_toast ? "on" : ""}`}
                onClick={() => patch({ show_track_toast: !config.show_track_toast })}
                aria-label="切歌浮窗提示"
              />
            </div>

            {!isMobile && (
              <div className="ios-row">
                <span className="ios-label">电池省电降帧</span>
                <button
                  className={`toggle-switch ${config.adaptive_fps ? "on" : ""}`}
                  onClick={() => patch({ adaptive_fps: !config.adaptive_fps })}
                  aria-label="电池省电降帧"
                />
              </div>
            )}

            <div className="ios-row">
              <span className="ios-label">自动匹配封面与歌词</span>
              <button
                className={`toggle-switch ${config.auto_fetch_meta ? "on" : ""}`}
                onClick={() => patch({ auto_fetch_meta: !config.auto_fetch_meta })}
                aria-label="自动匹配封面与歌词"
              />
            </div>
          </div>

          {/* Group 4: Version & China-Friendly App Updates */}
          <div className="ios-group">
            <div className="ios-row">
              <div>
                <div className="ios-label">乐棱版本</div>
                <div className="ios-sub">
                  {updateInfo?.has_update
                    ? `当前 v${updateInfo.current_version} · 有新版本 v${updateInfo.latest_version}`
                    : `当前 v${updateInfo?.current_version ?? "1.1.0"} · 国内镜像通道已就绪`}
                </div>
              </div>
              {updateInfo?.has_update ? (
                <button
                  className="halo-launch-btn"
                  onClick={onOpenUpdateModal}
                  title="查看更新说明并下载新版本"
                >
                  <ArrowDownToLine size={13} strokeWidth={1.8} />
                  <span>立即更新</span>
                </button>
              ) : (
                <button
                  className="btn-gallery subtle"
                  style={{ height: 30, padding: "0 12px", fontSize: 12 }}
                  onClick={onCheckUpdate}
                  disabled={checkingUpdate}
                >
                  {checkingUpdate ? (
                    <Loader2 size={12.5} className="spin" />
                  ) : (
                    <RefreshCw size={12.5} strokeWidth={1.7} />
                  )}
                  <span>{checkingUpdate ? "检查中…" : "检查更新"}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
