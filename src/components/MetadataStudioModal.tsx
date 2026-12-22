import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AudioLines,
  Check,
  Crosshair,
  Disc3,
  FileText,
  HardDriveDownload,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Upload,
  X,
} from "lucide-react";
import { formatDuration } from "../lib/palettes";
import { api } from "../lib/tauri-bridge";
import type { LyricLine, OnlineMatchCandidate, Track } from "../types/lume";

interface MetadataStudioModalProps {
  track: Track;
  coverUrl: string | null;
  initialTab?: "match" | "cover" | "lyrics";
  isMobile?: boolean;
  positionMs?: number;
  isCurrentTrack?: boolean;
  onClose: () => void;
  onNotice: (msg: string) => void;
}

function serializeLyricsToLrc(lines: LyricLine[]): string {
  return lines
    .map((l) => {
      const m = Math.floor(l.time_ms / 60000);
      const s = Math.floor((l.time_ms % 60000) / 1000);
      const cs = Math.floor((l.time_ms % 1000) / 10);
      const ts = `[${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}]`;
      return l.translation ? `${ts}${l.text}\n${ts}${l.translation}` : `${ts}${l.text}`;
    })
    .join("\n");
}

export function MetadataStudioModal({
  track,
  coverUrl,
  initialTab = "match",
  isMobile = false,
  positionMs = 0,
  isCurrentTrack = false,
  onClose,
  onNotice,
}: MetadataStudioModalProps) {
  const [tab, setTab] = useState<"match" | "cover" | "lyrics">(initialTab);
  const [showTapSync, setShowTapSync] = useState(false);
  const [query, setQuery] = useState(
    track.artist && track.artist !== "未知艺术家" ? `${track.title} ${track.artist}` : track.title,
  );
  const [candidates, setCandidates] = useState<OnlineMatchCandidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [applyingKey, setApplyingKey] = useState<string | null>(null);
  const [autoBusy, setAutoBusy] = useState(false);
  const [alignBusy, setAlignBusy] = useState(false);
  const [embedBusy, setEmbedBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Manual info editing
  const [titleInput, setTitleInput] = useState(track.title);
  const [artistInput, setArtistInput] = useState(track.artist);
  const [albumInput, setAlbumInput] = useState(track.album);

  // Manual LRC editing
  const formattedLrc = useMemo(() => serializeLyricsToLrc(track.lyrics), [track.lyrics]);
  const [lrcDraft, setLrcDraft] = useState(formattedLrc);

  useEffect(() => {
    setTitleInput(track.title);
    setArtistInput(track.artist);
    setAlbumInput(track.album);
  }, [track.id, track.title, track.artist, track.album]);

  useEffect(() => {
    setLrcDraft(formattedLrc);
  }, [formattedLrc]);

  const runSearch = useCallback(
    async (customQuery?: string) => {
      setSearching(true);
      setFeedback(null);
      try {
        const res = await api.searchTrackMetadata(track.id, customQuery ?? query);
        setCandidates(res);
        if (res.length === 0) {
          setFeedback("未找到匹配结果，可以精简歌名或只搜歌名再试一次");
        }
      } catch (err) {
        const msg = typeof err === "string" ? err : "网络搜索失败，请检查网络连接";
        setFeedback(msg);
      } finally {
        setSearching(false);
      }
    },
    [track.id, query],
  );

  // Auto-run search when opening on the Match tab
  useEffect(() => {
    if (tab === "match" && candidates.length === 0) {
      runSearch();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track.id]);

  const handleAutoEnrich = async () => {
    setAutoBusy(true);
    setFeedback(null);
    try {
      const outcome = await api.autoEnrichTrack(track.id);
      setFeedback(outcome.message);
      onNotice(outcome.message);
    } catch (err) {
      const msg = typeof err === "string" ? err : "自动匹配失败";
      setFeedback(msg);
    } finally {
      setAutoBusy(false);
    }
  };

  const handleApplyCandidate = async (
    cand: OnlineMatchCandidate,
    mode: "both" | "cover" | "lyrics",
  ) => {
    const key = `${cand.source}-${cand.remote_id}-${mode}`;
    setApplyingKey(key);
    setFeedback(null);
    try {
      const applyCover = (mode === "both" || mode === "cover") && Boolean(cand.cover_url);
      const applyLyrics = mode === "both" || mode === "lyrics";
      const outcome = await api.applyOnlineCandidate(
        track.id,
        cand,
        applyCover,
        applyLyrics,
        false,
      );
      setFeedback(outcome.message);
      onNotice(outcome.message);
    } catch (err) {
      const msg = typeof err === "string" ? err : "应用匹配结果失败";
      setFeedback(msg);
    } finally {
      setApplyingKey(null);
    }
  };

  const handlePickLocalCover = async () => {
    try {
      const updated = await api.pickAndSetTrackCover(track.id, isMobile);
      if (updated) {
        setFeedback("已替换为本地封面并提取主题色板");
        onNotice("封面已更新");
      }
    } catch (err) {
      setFeedback(typeof err === "string" ? err : "替换封面失败");
    }
  };

  const handleSaveInfo = async () => {
    await api.updateTrackInfo(track.id, titleInput, artistInput, albumInput);
    setFeedback("曲目信息已保存");
    onNotice("曲目信息已更新");
  };

  const handleImportLrcFile = async () => {
    try {
      const updated = await api.pickAndImportLyrics(track.id, isMobile);
      if (updated) {
        setFeedback(`已导入 ${updated.lyrics.length} 行歌词`);
        onNotice("歌词文件已导入");
      }
    } catch (err) {
      setFeedback(typeof err === "string" ? err : "导入歌词文件失败");
    }
  };

  const handleSaveLrcText = async () => {
    try {
      const updated = await api.updateTrackLyricsText(track.id, lrcDraft);
      if (updated) {
        setFeedback(`已保存 ${updated.lyrics.length} 行歌词`);
        onNotice("歌词已更新");
      }
    } catch (err) {
      setFeedback(typeof err === "string" ? err : "保存歌词失败");
    }
  };

  const handleOffsetStep = async (deltaMs: number) => {
    const next = deltaMs === 0 ? 0 : track.lyric_offset_ms + deltaMs;
    await api.setTrackLyricOffset(track.id, next);
  };

  const handleTapSyncLine = async (line: LyricLine) => {
    const rawOffset = Math.round(line.time_ms - positionMs);
    const clamped = Math.max(-60000, Math.min(60000, rawOffset));
    await api.setTrackLyricOffset(track.id, clamped);
    const dir = clamped === 0 ? "标准对齐" : clamped > 0 ? `提前 ${(clamped / 1000).toFixed(2)}s` : `延后 ${(Math.abs(clamped) / 1000).toFixed(2)}s`;
    const preview = line.text.length > 18 ? `${line.text.slice(0, 18)}…` : line.text;
    const msg = `已将「${preview}」瞬间对齐到当前演唱时刻（${dir}）`;
    setFeedback(msg);
    onNotice(msg);
  };

  const handleAutoAlignLyrics = async () => {
    setAlignBusy(true);
    setFeedback(null);
    try {
      const outcome = await api.autoAlignTrackLyrics(track.id);
      if (outcome) {
        setFeedback(outcome.message);
        onNotice(
          outcome.offset_ms === 0
            ? "歌词进度已校验 (0.0s)"
            : `歌词已自动${outcome.offset_ms > 0 ? "提前" : "延后"} ${(Math.abs(outcome.offset_ms) / 1000).toFixed(2)}s`,
        );
      }
    } catch (err) {
      setFeedback(typeof err === "string" ? err : "自动对齐失败");
    } finally {
      setAlignBusy(false);
    }
  };

  const handleEmbedToFile = async () => {
    setEmbedBusy(true);
    setFeedback(null);
    try {
      const msg = await api.embedMetadataToFile(track.id);
      setFeedback(msg);
      onNotice("已写入原音频标签");
    } catch (err) {
      setFeedback(typeof err === "string" ? err : "写入标签失败");
    } finally {
      setEmbedBusy(false);
    }
  };

  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <section className="studio-modal" role="dialog" aria-label="封面与歌词策展">
        <div className="drawer-head compact-head">
          <span className="drawer-title">封面与歌词</span>
          <button className="icon-btn" onClick={onClose} title="关闭">
            <X size={16} strokeWidth={1.7} />
          </button>
        </div>

        {/* Track summary + Tab bar */}
        <div className="studio-subbar">
          <div className="studio-track-chip">
            <div className="studio-thumb">
              {coverUrl ? (
                <img src={coverUrl} alt={track.title} />
              ) : (
                <Disc3 size={18} style={{ color: "rgba(var(--accent-rgb), 0.72)" }} />
              )}
            </div>
            <div style={{ minWidth: 0 }}>
              <div className="track-row-title">{track.title}</div>
              <div className="track-row-sub">
                {track.artist} · {formatDuration(track.duration_ms)} ·{" "}
                {track.has_cover ? "已有封面" : "无封面"} ·{" "}
                {track.lyrics.length > 0 ? `${track.lyrics.length} 行歌词` : "无歌词"}
              </div>
            </div>
          </div>

          <div className="tab-strip">
            <button
              className={`tab-chip ${tab === "match" ? "active" : ""}`}
              onClick={() => setTab("match")}
            >
              <Search size={12} style={{ verticalAlign: "-2px", marginRight: 5 }} />
              在线匹配
            </button>
            <button
              className={`tab-chip ${tab === "cover" ? "active" : ""}`}
              onClick={() => setTab("cover")}
            >
              <ImageIcon size={12} style={{ verticalAlign: "-2px", marginRight: 5 }} />
              封面与信息
            </button>
            <button
              className={`tab-chip ${tab === "lyrics" ? "active" : ""}`}
              onClick={() => setTab("lyrics")}
            >
              <FileText size={12} style={{ verticalAlign: "-2px", marginRight: 5 }} />
              歌词编辑
            </button>
          </div>
        </div>

        {feedback && <div className="studio-banner">{feedback}</div>}

        {/* Body */}
        <div className="drawer-body" style={{ paddingTop: 12 }}>
          {tab === "match" && (
            <>
              <div className="studio-search-row">
                <input
                  className="search-input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && runSearch()}
                  placeholder="输入歌名或歌手关键词搜索…"
                />
                <button
                  className="btn-gallery subtle"
                  style={{ height: 36, padding: "0 14px", flexShrink: 0 }}
                  onClick={() => runSearch()}
                  disabled={searching}
                >
                  {searching ? <Loader2 size={14} className="spin" /> : <Search size={14} />}
                  <span>搜索</span>
                </button>
                <button
                  className="btn-gallery"
                  style={{ height: 36, padding: "0 14px", flexShrink: 0 }}
                  onClick={handleAutoEnrich}
                  disabled={autoBusy}
                  title="自动从网易云 / Apple Music / LRCLIB 择优补全封面与同步歌词"
                >
                  {autoBusy ? <Loader2 size={14} className="spin" /> : <RefreshCw size={13.5} strokeWidth={1.7} />}
                  <span>自动匹配</span>
                </button>
              </div>

              <div className="candidate-list">
                {searching && candidates.length === 0 ? (
                  <div className="studio-empty">
                    <Loader2 size={20} className="spin" />
                    <span>正在多源检索高清封面与同步歌词…</span>
                  </div>
                ) : candidates.length === 0 ? (
                  <div className="studio-empty">
                    <span>暂无候选结果，尝试缩短关键词（例如只保留歌名）再次搜索</span>
                  </div>
                ) : (
                  candidates.map((cand) => {
                    const keyBase = `${cand.source}-${cand.remote_id}`;
                    const durDiffSec =
                      cand.duration_ms && track.duration_ms > 0
                        ? Math.round(Math.abs(cand.duration_ms - track.duration_ms) / 1000)
                        : null;
                    const exactDur = durDiffSec !== null && durDiffSec <= 4;

                    return (
                      <div key={keyBase} className="candidate-card">
                        <div className="candidate-cover">
                          {cand.cover_url ? (
                            <img src={cand.cover_url} alt={cand.title} loading="lazy" />
                          ) : (
                            <FileText size={18} style={{ color: "var(--ink-muted)" }} />
                          )}
                        </div>

                        <div className="candidate-meta">
                          <div className="candidate-title-row">
                            <span className="candidate-title">{cand.title}</span>
                            <span className={`source-badge ${cand.source}`}>{cand.source_label}</span>
                            {exactDur && <span className="exact-badge">时长吻合</span>}
                          </div>
                          <div className="candidate-sub">
                            {cand.artist || "未知艺术家"}
                            {cand.album ? ` · ${cand.album}` : ""}
                            {cand.duration_ms ? ` · ${formatDuration(cand.duration_ms)}` : ""}
                          </div>
                          {cand.lyrics_preview && (
                            <div className="candidate-preview">“{cand.lyrics_preview}”</div>
                          )}
                        </div>

                        <div className="candidate-actions">
                          {cand.cover_url && (cand.source === "netease" || cand.has_synced_lyrics) ? (
                            <>
                              <button
                                className="cand-btn primary"
                                disabled={applyingKey !== null}
                                onClick={() => handleApplyCandidate(cand, "both")}
                              >
                                {applyingKey === `${keyBase}-both` ? (
                                  <Loader2 size={12} className="spin" />
                                ) : (
                                  <Check size={12} />
                                )}
                                <span>封面+歌词</span>
                              </button>
                              <div style={{ display: "flex", gap: 4 }}>
                                <button
                                  className="cand-btn"
                                  disabled={applyingKey !== null}
                                  onClick={() => handleApplyCandidate(cand, "cover")}
                                >
                                  仅封面
                                </button>
                                <button
                                  className="cand-btn"
                                  disabled={applyingKey !== null}
                                  onClick={() => handleApplyCandidate(cand, "lyrics")}
                                >
                                  仅歌词
                                </button>
                              </div>
                            </>
                          ) : cand.cover_url ? (
                            <button
                              className="cand-btn primary"
                              disabled={applyingKey !== null}
                              onClick={() => handleApplyCandidate(cand, "cover")}
                            >
                              {applyingKey === `${keyBase}-cover` ? (
                                <Loader2 size={12} className="spin" />
                              ) : (
                                <ImageIcon size={12} />
                              )}
                              <span>应用封面</span>
                            </button>
                          ) : (
                            <button
                              className="cand-btn primary"
                              disabled={applyingKey !== null}
                              onClick={() => handleApplyCandidate(cand, "lyrics")}
                            >
                              {applyingKey === `${keyBase}-lyrics` ? (
                                <Loader2 size={12} className="spin" />
                              ) : (
                                <FileText size={12} />
                              )}
                              <span>应用歌词</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}

          {tab === "cover" && (
            <div className="setting-card" style={{ gap: 16 }}>
              <div style={{ display: "flex", gap: 18, alignItems: "center", flexWrap: "wrap" }}>
                <div className="studio-cover-large">
                  {coverUrl ? (
                    <img src={coverUrl} alt={track.title} />
                  ) : (
                    <div style={{ textAlign: "center", color: "var(--ink-muted)", fontSize: 12 }}>
                      <Disc3 size={28} style={{ marginBottom: 6, opacity: 0.6 }} />
                      <div>使用声学棱镜生成封面</div>
                    </div>
                  )}
                </div>
                <div style={{ flex: 1, minWidth: 200, display: "flex", flexDirection: "column", gap: 10 }}>
                  <div className="setting-label">专辑封面</div>
                  <div className="setting-hint">支持 JPG / PNG / WebP，也可直接拖图到窗口替换</div>
                  <div>
                    <button className="btn-gallery" style={{ height: 34 }} onClick={handlePickLocalCover}>
                      <Upload size={13.5} />
                      <span>选择图片</span>
                    </button>
                  </div>
                </div>
              </div>

              <div className="studio-form-grid">
                <label className="studio-field">
                  <span>曲目名称</span>
                  <input
                    className="search-input"
                    value={titleInput}
                    onChange={(e) => setTitleInput(e.target.value)}
                  />
                </label>
                <label className="studio-field">
                  <span>艺术家 / 歌手</span>
                  <input
                    className="search-input"
                    value={artistInput}
                    onChange={(e) => setArtistInput(e.target.value)}
                  />
                </label>
                <label className="studio-field">
                  <span>专辑名称</span>
                  <input
                    className="search-input"
                    value={albumInput}
                    onChange={(e) => setAlbumInput(e.target.value)}
                  />
                </label>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button className="btn-gallery" style={{ height: 36 }} onClick={handleSaveInfo}>
                  <Check size={14} />
                  <span>保存曲目信息</span>
                </button>
              </div>
            </div>
          )}

          {tab === "lyrics" && (
            <div className="setting-card" style={{ gap: 12 }}>
              <div className="setting-row" style={{ flexWrap: "wrap", gap: 10 }}>
                <div>
                  <div className="setting-label">歌词滚动进度对齐（仅调歌词，不影响音乐）</div>
                  <div className="setting-hint">
                    当前偏移：
                    {track.lyric_offset_ms === 0
                      ? "标准对齐 (0.0s)"
                      : `${track.lyric_offset_ms > 0 ? "歌词提前" : "歌词延后"} ${(Math.abs(track.lyric_offset_ms) / 1000).toFixed(2).replace(/0$/, "")}s`}
                  </div>
                </div>
                <button
                  className="btn-gallery"
                  style={{ height: 32, padding: "0 13px", fontSize: 12 }}
                  onClick={handleAutoAlignLyrics}
                  disabled={alignBusy || track.lyrics.length === 0}
                  title="离线分析音频人声波形，自动把歌词对齐到演唱进度"
                >
                  {alignBusy ? <Loader2 size={13} className="spin" /> : <AudioLines size={13} strokeWidth={1.7} />}
                  <span>{alignBusy ? "声学分析中…" : "声学自动对齐进度"}</span>
                </button>
              </div>

              <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                <button className="tab-chip" onClick={() => handleOffsetStep(-500)}>
                  歌词延后 0.5s
                </button>
                <button className="tab-chip" onClick={() => handleOffsetStep(-100)}>
                  -0.1s
                </button>
                <button className="tab-chip" onClick={() => handleOffsetStep(0)} title="重置为原始歌词时间轴">
                  <RotateCcw size={11} style={{ verticalAlign: "-1px", marginRight: 4 }} />
                  归零
                </button>
                <button className="tab-chip" onClick={() => handleOffsetStep(100)}>
                  +0.1s
                </button>
                <button className="tab-chip" onClick={() => handleOffsetStep(500)}>
                  歌词提前 0.5s
                </button>
                {track.lyrics.length > 0 && isCurrentTrack && (
                  <button
                    className={`tab-chip ${showTapSync ? "active" : ""}`}
                    onClick={() => setShowTapSync((v) => !v)}
                    title="正在播放时，歌手唱到哪一句就直接点击那一句，毫秒级精准锁定"
                  >
                    <Crosshair size={11.5} style={{ verticalAlign: "-1.5px", marginRight: 4 }} />
                    唱到哪句点哪句
                  </button>
                )}
              </div>

              {showTapSync && isCurrentTrack && track.lyrics.length > 0 && (
                <div className="tap-sync-box">
                  <div className="tap-sync-head">
                    <span>听到正在唱的歌词时，直接点下方对应那一句</span>
                    <span className="time-mono">{formatDuration(positionMs)}</span>
                  </div>
                  <div className="tap-sync-list">
                    {track.lyrics.map((line, idx) => {
                      const effective = positionMs + track.lyric_offset_ms;
                      const nextTime = track.lyrics[idx + 1]?.time_ms ?? Number.MAX_SAFE_INTEGER;
                      const isNow = effective >= line.time_ms - 180 && effective < nextTime - 180;
                      return (
                        <button
                          key={`${line.time_ms}-${idx}`}
                          className={`tap-sync-row ${isNow ? "current" : ""}`}
                          onClick={() => handleTapSyncLine(line)}
                        >
                          <span className="time-mono">{formatDuration(line.time_ms)}</span>
                          <span className="tap-sync-text">{line.text}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="setting-row">
                <span className="setting-hint">
                  支持标准 `[00:12.50]` LRC 格式或纯文本；也可以直接把 `.lrc` 文件拖进主窗口。
                </span>
                <button
                  className="btn-gallery subtle"
                  style={{ height: 32, padding: "0 12px", fontSize: 12 }}
                  onClick={handleImportLrcFile}
                >
                  <Upload size={13} />
                  <span>导入 .lrc 文件</span>
                </button>
              </div>

              <textarea
                className="studio-lrc-textarea"
                value={lrcDraft}
                onChange={(e) => setLrcDraft(e.target.value)}
                placeholder="[00:00.00] 在此粘贴 LRC 时间轴歌词或纯文本歌词…"
              />

              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button className="btn-gallery" style={{ height: 36 }} onClick={handleSaveLrcText}>
                  <Check size={14} />
                  <span>保存歌词</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer: Optional lossless embed into original MP3/FLAC */}
        <div className="studio-footer">
          <div className="setting-hint" style={{ marginTop: 0 }}>
            仅存于本地缓存，不修改原文件
          </div>
          <button
            className="btn-gallery subtle"
            style={{ height: 32, padding: "0 13px", fontSize: 12, flexShrink: 0 }}
            onClick={handleEmbedToFile}
            disabled={embedBusy}
            title="将封面、歌词与歌名歌手无损写回原音频文件标签"
          >
            {embedBusy ? <Loader2 size={13} className="spin" /> : <HardDriveDownload size={13} />}
            <span>写入音频标签</span>
          </button>
        </div>
      </section>
    </>
  );
}
