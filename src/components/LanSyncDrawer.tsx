import { Check, Copy, Download, QrCode, X } from "lucide-react";
import { useState } from "react";
import type { SyncStatus } from "../types/lume";

interface LanSyncDrawerProps {
  status: SyncStatus;
  busy: boolean;
  pullBusy?: boolean;
  isMobile?: boolean;
  onClose: () => void;
  onStart: () => void;
  onStop: () => void;
  onPullFromPeer: (peerUrl: string) => void;
}

function loadSavedPeerUrl(): string {
  try {
    return window.localStorage.getItem("yueleng_last_lan_peer") ?? "";
  } catch {
    return "";
  }
}

export function LanSyncDrawer({
  status,
  busy,
  pullBusy = false,
  isMobile = false,
  onClose,
  onStart,
  onStop,
  onPullFromPeer,
}: LanSyncDrawerProps) {
  const [copied, setCopied] = useState(false);
  const [peerUrl, setPeerUrl] = useState(loadSavedPeerUrl);

  const copyUrl = async () => {
    if (!status.url) return;
    try {
      await navigator.clipboard.writeText(status.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handlePull = () => {
    const trimmed = peerUrl.trim();
    if (!trimmed || pullBusy) return;
    try {
      window.localStorage.setItem("yueleng_last_lan_peer", trimmed);
    } catch {
      // ignore
    }
    onPullFromPeer(trimmed);
  };

  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <aside className="glass-drawer" role="dialog" aria-label="局域网互传">
        <div className="drawer-head compact-head">
          <span className="drawer-title">跨设备互传</span>
          <button className="icon-btn" onClick={onClose} title="关闭">
            <X size={16} strokeWidth={1.7} />
          </button>
        </div>

        <div className="drawer-body sync-minimal-body">
          {isMobile && (
            <div className="ios-group sync-pull-card">
              <div className="sync-pull-head">
                <span className="ios-label">从电脑版乐棱拉取曲库</span>
                <span className="ios-sub">输入电脑端互传地址，一键同步音频、封面与歌词</span>
              </div>
              <div className="sync-pull-row">
                <input
                  className="search-input"
                  placeholder="例如 192.168.1.10:18920"
                  value={peerUrl}
                  onChange={(e) => setPeerUrl(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handlePull()}
                />
                <button
                  className="btn-gallery"
                  style={{ height: 36, padding: "0 14px", flexShrink: 0 }}
                  onClick={handlePull}
                  disabled={pullBusy || !peerUrl.trim()}
                >
                  <Download size={13.5} strokeWidth={1.8} />
                  <span>{pullBusy ? "同步中…" : "拉取"}</span>
                </button>
              </div>
            </div>
          )}

          {status.running ? (
            <div className="sync-center-stage">
              <div
                className="qr-frame"
                dangerouslySetInnerHTML={{ __html: status.qr_svg }}
                aria-label="扫码连接二维码"
              />
              <p className="sync-caption">
                {isMobile ? "同 Wi-Fi 浏览器打开或扫码互传" : "手机连接同一 Wi-Fi 扫码"}
              </p>
              <button className="sync-url-pill" onClick={copyUrl} title="复制地址">
                <span>{status.url}</span>
                {copied ? <Check size={13} strokeWidth={1.8} /> : <Copy size={13} strokeWidth={1.7} />}
              </button>
              {status.transferred_count > 0 && (
                <div className="sync-meta-count">本次已同步 {status.transferred_count} 次</div>
              )}
              <button className="ghost-danger-link" onClick={onStop} disabled={busy} style={{ marginTop: 8 }}>
                停止共享
              </button>
            </div>
          ) : (
            <div className="sync-center-stage">
              <div className="sync-icon-vessel" aria-hidden="true">
                <QrCode size={34} strokeWidth={1.35} />
              </div>
              <p className="sync-caption">
                {isMobile ? "开启本机局域网共享给电脑传歌" : "同一 Wi-Fi 下手机扫码传歌"}
              </p>
              <button className="btn-gallery" onClick={onStart} disabled={busy} style={{ height: 38, padding: "0 22px", borderRadius: 999 }}>
                {busy ? "启动中…" : "生成二维码"}
              </button>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
