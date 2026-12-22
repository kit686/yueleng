import { useEffect, useMemo, useState } from "react";
import {
  Disc3,
  FolderPlus,
  Heart,
  ListMusic,
  Loader2,
  Palette,
  PenLine,
  Plus,
  RefreshCw,
  Search,
  Smartphone,
  Trash2,
  X,
} from "lucide-react";
import { formatDuration, paletteForMood } from "../lib/palettes";
import { api } from "../lib/tauri-bridge";
import type { MoodId, MoodPalette, Playlist, Track } from "../types/lume";

// Session-wide lightweight thumbnail cache so reopening the Library drawer renders album art instantaneously
const coverThumbCache = new Map<string, string | null>();

interface LibraryDrawerProps {
  tracks: Track[];
  playlists: Playlist[];
  palettes: MoodPalette[];
  currentTrackId: string | null;
  isPlaying: boolean;
  watchedFolders: string[];
  batchEnriching: boolean;
  isMobile?: boolean;
  onClose: () => void;
  onPlayTrack: (trackId: string, queue: string[]) => void;
  onImportFiles: () => void;
  onImportFolder: () => void;
  onScanPhoneMusic?: () => void;
  onRescanFolders: () => void;
  onBatchEnrich: () => void;
  onOpenTrackStudio: (trackId: string) => void;
  onToggleFavorite: (trackId: string) => void;
  onRemoveTrack: (trackId: string) => void;
  onSetTrackMood: (trackId: string, mood: MoodId | null) => void;
  onCreatePlaylist: (name: string) => void;
  onDeletePlaylist: (playlistId: string) => void;
  onAddToPlaylist: (playlistId: string, trackId: string) => void;
  onRemoveFromPlaylist: (playlistId: string, trackId: string) => void;
}

export function LibraryDrawer({
  tracks,
  playlists,
  palettes,
  currentTrackId,
  isPlaying,
  watchedFolders,
  batchEnriching,
  isMobile = false,
  onClose,
  onPlayTrack,
  onImportFiles,
  onImportFolder,
  onScanPhoneMusic,
  onRescanFolders,
  onBatchEnrich,
  onOpenTrackStudio,
  onToggleFavorite,
  onRemoveTrack,
  onSetTrackMood,
  onCreatePlaylist,
  onDeletePlaylist,
  onAddToPlaylist,
  onRemoveFromPlaylist,
}: LibraryDrawerProps) {
  const [activeTab, setActiveTab] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [newPlaylistName, setNewPlaylistName] = useState("");
  const [showNewPlaylist, setShowNewPlaylist] = useState(false);
  const [editingMoodTrackId, setEditingMoodTrackId] = useState<string | null>(null);
  const [playlistMenuTrackId, setPlaylistMenuTrackId] = useState<string | null>(null);
  const [thumbTick, setThumbTick] = useState(0);

  const visibleTracks = useMemo(() => {
    let base = tracks;
    if (activeTab === "favorites") {
      base = tracks.filter((t) => t.favorite);
    } else if (activeTab !== "all") {
      const pl = playlists.find((p) => p.id === activeTab);
      if (pl) {
        const idSet = new Set(pl.track_ids);
        base = tracks.filter((t) => idSet.has(t.id));
      }
    }
    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q),
    );
  }, [tracks, playlists, activeTab, search]);

  const activePlaylist = playlists.find((p) => p.id === activeTab) ?? null;

  // Lazily hydrate crisp album cover thumbnails for visible library rows (batched gently so UI stays 60fps)
  useEffect(() => {
    let cancelled = false;
    const pending = visibleTracks
      .filter((t) => t.has_cover && !coverThumbCache.has(`${t.id}:${t.updated_at}`))
      .slice(0, 36);
    if (pending.length === 0) return;

    (async () => {
      for (const track of pending) {
        if (cancelled) return;
        const key = `${track.id}:${track.updated_at}`;
        try {
          const data = await api.getTrackCoverData(track.id);
          if (cancelled) return;
          coverThumbCache.set(key, data);
          // Keep cache bounded so huge libraries stay memory-light
          if (coverThumbCache.size > 160) {
            const firstKey = coverThumbCache.keys().next().value;
            if (firstKey !== undefined) coverThumbCache.delete(firstKey);
          }
          setThumbTick((n) => n + 1);
        } catch {
          coverThumbCache.set(key, null);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [visibleTracks]);

  const handleCreatePlaylist = () => {
    const trimmed = newPlaylistName.trim();
    if (!trimmed) return;
    onCreatePlaylist(trimmed);
    setNewPlaylistName("");
    setShowNewPlaylist(false);
  };

  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <aside className="glass-drawer" role="dialog" aria-label="曲库">
        <div className="drawer-head compact-head">
          <div className="drawer-head-title-row">
            <span className="drawer-title">曲库</span>
            <span className="drawer-count">{tracks.length}</span>
          </div>
          <div className="drawer-head-tools">
            <button className="icon-btn" onClick={onImportFiles} title="导入本地音频">
              <Plus size={16} strokeWidth={1.75} />
            </button>
            {isMobile && onScanPhoneMusic ? (
              <button className="icon-btn" onClick={onScanPhoneMusic} title="扫描手机音乐目录">
                <Smartphone size={15} strokeWidth={1.7} />
              </button>
            ) : (
              <button className="icon-btn" onClick={onImportFolder} title="导入音乐文件夹">
                <FolderPlus size={15} strokeWidth={1.7} />
              </button>
            )}
            {tracks.length > 0 && (
              <button
                className="icon-btn"
                onClick={onBatchEnrich}
                disabled={batchEnriching}
                title="一键补全缺失的封面与歌词"
              >
                {batchEnriching ? (
                  <Loader2 size={14} className="spin" />
                ) : (
                  <RefreshCw size={14} strokeWidth={1.7} />
                )}
              </button>
            )}
            {watchedFolders.length > 0 && (
              <button
                className="icon-btn"
                onClick={onRescanFolders}
                title={`重新扫描 ${watchedFolders.length} 个文件夹`}
              >
                <RefreshCw size={14} strokeWidth={1.7} />
              </button>
            )}
            <button className="icon-btn" onClick={onClose} title="关闭">
              <X size={16} strokeWidth={1.7} />
            </button>
          </div>
        </div>

        <div className="drawer-body compact-body">
          {/* Minimal Search Field */}
          <div className="drawer-search-box">
            <Search size={14} strokeWidth={1.7} className="drawer-search-icon" />
            <input
              className="drawer-search-input"
              placeholder="搜索"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>

          {/* Clean Borderless Tabs */}
          <div className="minimal-tabs">
            <button
              className={`minimal-tab ${activeTab === "all" ? "active" : ""}`}
              onClick={() => setActiveTab("all")}
            >
              全部
            </button>
            <button
              className={`minimal-tab ${activeTab === "favorites" ? "active" : ""}`}
              onClick={() => setActiveTab("favorites")}
            >
              收藏
            </button>
            {playlists.map((pl) => (
              <button
                key={pl.id}
                className={`minimal-tab ${activeTab === pl.id ? "active" : ""}`}
                onClick={() => setActiveTab(pl.id)}
              >
                {pl.name}
              </button>
            ))}
            <button
              className="minimal-tab add-tab"
              onClick={() => setShowNewPlaylist((v) => !v)}
              title="新建歌单"
            >
              <Plus size={13} strokeWidth={1.7} />
            </button>
          </div>

          {showNewPlaylist && (
            <div style={{ display: "flex", gap: 8 }}>
              <input
                className="search-input"
                placeholder="新歌单名称"
                value={newPlaylistName}
                onChange={(e) => setNewPlaylistName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleCreatePlaylist()}
                autoFocus
              />
              <button
                className="btn-gallery"
                style={{ height: 34, padding: "0 14px", flexShrink: 0 }}
                onClick={handleCreatePlaylist}
              >
                创建
              </button>
            </div>
          )}

          {activePlaylist && (
            <div className="playlist-subbar">
              <span>{activePlaylist.track_ids.length} 首</span>
              <button
                className="ghost-danger-link"
                onClick={() => {
                  onDeletePlaylist(activePlaylist.id);
                  setActiveTab("all");
                }}
              >
                删除歌单
              </button>
            </div>
          )}

          {/* Clean Flagship Track List (hover-reveal actions, zero metadata clutter) */}
          <div className="clean-track-list">
            {visibleTracks.length === 0 ? (
              <div className="drawer-empty-state">
                <div>{tracks.length === 0 ? "暂无曲目" : "无匹配结果"}</div>
                {tracks.length === 0 && (
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
                    {isMobile && onScanPhoneMusic && (
                      <button className="btn-gallery" style={{ height: 34 }} onClick={onScanPhoneMusic}>
                        扫描手机音乐
                      </button>
                    )}
                    <button
                      className={`btn-gallery ${isMobile ? "subtle" : ""}`}
                      style={{ height: 34 }}
                      onClick={onImportFiles}
                    >
                      导入本地音频
                    </button>
                  </div>
                )}
              </div>
            ) : (
              visibleTracks.map((track) => {
                const moodId = track.custom_mood ?? track.acoustic?.mood_id ?? "nocturne";
                const mood = paletteForMood(moodId);
                const isCur = track.id === currentTrackId;
                const queueIds = visibleTracks.map((t) => t.id);
                const thumbKey = `${track.id}:${track.updated_at}`;
                const thumbUrl = track.has_cover ? (coverThumbCache.get(thumbKey) ?? null) : null;
                void thumbTick;

                return (
                  <div key={track.id} className="track-row-block">
                    <div
                      className={`track-row clean-row ${isCur ? "current" : ""}`}
                      onClick={() => onPlayTrack(track.id, queueIds)}
                    >
                      <div
                        className={`track-thumb ${isCur ? "current" : ""}`}
                        style={{
                          background: `linear-gradient(135deg, ${mood.primary_hex}, ${mood.secondary_hex})`,
                        }}
                        title={mood.label_zh}
                      >
                        {thumbUrl ? (
                          <img src={thumbUrl} alt={track.title} loading="lazy" draggable={false} />
                        ) : (
                          <Disc3 size={15} strokeWidth={1.6} style={{ opacity: 0.56 }} />
                        )}
                        {isCur && (
                          <span className={`track-thumb-eq ${isPlaying ? "playing" : ""}`} aria-hidden="true">
                            <i />
                            <i />
                            <i />
                          </span>
                        )}
                      </div>
                      <div className="track-row-meta">
                        <div className="track-row-title">{track.title}</div>
                        <div className="track-row-sub">{track.artist}</div>
                      </div>

                      <div className="track-row-right" onClick={(e) => e.stopPropagation()}>
                        <span className="track-row-rest">
                          {track.favorite && (
                            <Heart size={12} fill="#f45d6d" stroke="#f45d6d" style={{ marginRight: 6 }} />
                          )}
                          <span className="time-mono" style={{ minWidth: "auto" }}>
                            {formatDuration(track.duration_ms)}
                          </span>
                        </span>

                        <div className="track-row-actions">
                          <button
                            className="icon-btn"
                            style={{ width: 26, height: 26 }}
                            onClick={() => onOpenTrackStudio(track.id)}
                            title="封面与歌词"
                          >
                            <PenLine size={12.5} strokeWidth={1.65} />
                          </button>
                          <button
                            className="icon-btn"
                            style={{ width: 26, height: 26, color: track.favorite ? "#f45d6d" : undefined }}
                            onClick={() => onToggleFavorite(track.id)}
                            title={track.favorite ? "取消收藏" : "收藏"}
                          >
                            <Heart size={12.5} strokeWidth={1.65} fill={track.favorite ? "currentColor" : "none"} />
                          </button>
                          <button
                            className="icon-btn"
                            style={{ width: 26, height: 26 }}
                            onClick={() =>
                              setEditingMoodTrackId(editingMoodTrackId === track.id ? null : track.id)
                            }
                            title="单曲配色"
                          >
                            <Palette size={12.5} strokeWidth={1.65} />
                          </button>
                          {playlists.length > 0 && (
                            <button
                              className="icon-btn"
                              style={{ width: 26, height: 26 }}
                              onClick={() =>
                                setPlaylistMenuTrackId(playlistMenuTrackId === track.id ? null : track.id)
                              }
                              title="加入歌单"
                            >
                              <ListMusic size={12.5} strokeWidth={1.65} />
                            </button>
                          )}
                          <button
                            className="icon-btn danger"
                            style={{ width: 26, height: 26 }}
                            onClick={() =>
                              activePlaylist
                                ? onRemoveFromPlaylist(activePlaylist.id, track.id)
                                : onRemoveTrack(track.id)
                            }
                            title={activePlaylist ? "移出歌单" : "移除"}
                          >
                            <Trash2 size={12.5} strokeWidth={1.65} />
                          </button>
                        </div>
                      </div>
                    </div>

                    {/* Compact Swatch Row */}
                    {editingMoodTrackId === track.id && (
                      <div className="inline-swatch-bar">
                        {palettes.map((p) => (
                          <button
                            key={p.id}
                            className={`mini-orb-btn ${track.custom_mood === p.id ? "active" : ""}`}
                            onClick={() => {
                              onSetTrackMood(track.id, p.id);
                              setEditingMoodTrackId(null);
                            }}
                            title={p.label_zh}
                          >
                            <span
                              style={{
                                background: `linear-gradient(135deg, ${p.secondary_hex}, ${p.accent_hex})`,
                              }}
                            />
                          </button>
                        ))}
                        {track.custom_mood && (
                          <button
                            className="inline-reset-link"
                            onClick={() => {
                              onSetTrackMood(track.id, null);
                              setEditingMoodTrackId(null);
                            }}
                          >
                            自动
                          </button>
                        )}
                      </div>
                    )}

                    {/* Compact Playlist Picker */}
                    {playlistMenuTrackId === track.id && (
                      <div className="inline-swatch-bar">
                        {playlists.map((pl) => {
                          const exists = pl.track_ids.includes(track.id);
                          return (
                            <button
                              key={pl.id}
                              className={`minimal-tab ${exists ? "active" : ""}`}
                              onClick={() => {
                                if (exists) onRemoveFromPlaylist(pl.id, track.id);
                                else onAddToPlaylist(pl.id, track.id);
                              }}
                            >
                              {exists ? "✓ " : "+ "}
                              {pl.name}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
