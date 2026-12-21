import { Check, Copy, QrCode, X } from "lucide-react";
import { useState } from "react";
import type { SyncStatus } from "../types/lume";

interface LanSyncDrawerProps {
  status: SyncStatus;
  busy: boolean;
  onClose: () => void;
  onStart: () => void;
  onStop: () => void;
}

export function LanSyncDrawer({ status, busy, onClose, onStart, onStop }: LanSyncDrawerProps) {
  const [copied, setCopied] = useState(false);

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
          {status.running ? (
            <div className="sync-center-stage">
              <div
                className="qr-frame"
                dangerouslySetInnerHTML={{ __html: status.qr_svg }}
                aria-label="扫码连接二维码"
              />
              <p className="sync-caption">手机连接同一 Wi-Fi 扫码</p>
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
              <p className="sync-caption">同一 Wi-Fi 下手机扫码传歌</p>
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
