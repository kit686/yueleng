import jsQR from "jsqr";
import {
  Camera,
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Loader2,
  QrCode,
  ScanLine,
  X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/tauri-bridge";
import type { LanPullProgress, LanPullResult, SyncStatus } from "../types/lume";

interface LanSyncDrawerProps {
  status: SyncStatus;
  busy: boolean;
  pullBusy?: boolean;
  pullProgress?: LanPullProgress | null;
  pullResult?: LanPullResult | null;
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

function normalizePeerUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\/[^\s]+/i.test(trimmed)) {
    return trimmed.replace(/\/+$/, "");
  }
  if (/^\d{1,3}(\.\d{1,3}){3}(:\d{2,5})?$/.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return null;
}

export function LanSyncDrawer({
  status,
  busy,
  pullBusy = false,
  pullProgress = null,
  pullResult = null,
  isMobile = false,
  onClose,
  onStart,
  onStop,
  onPullFromPeer,
}: LanSyncDrawerProps) {
  const [copied, setCopied] = useState(false);
  const [peerUrl, setPeerUrl] = useState(loadSavedPeerUrl);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerError, setScannerError] = useState<string | null>(null);
  const [decodingImage, setDecodingImage] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopCamera = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setScannerOpen(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const triggerPullWithUrl = useCallback(
    (url: string) => {
      const trimmed = url.trim();
      if (!trimmed || pullBusy) return;
      setPeerUrl(trimmed);
      try {
        window.localStorage.setItem("yueleng_last_lan_peer", trimmed);
      } catch {
        // ignore
      }
      onPullFromPeer(trimmed);
    },
    [pullBusy, onPullFromPeer],
  );

  const startLiveScanner = async () => {
    setScannerError(null);
    setScannerOpen(true);
    try {
      // Prompt Android native camera permission ahead of WebView getUserMedia
      if (isMobile) {
        await api.requestAndroidPermissions("camera").catch(() => false);
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setScannerError("当前环境不支持实时摄像头预览，请点击下方「拍照 / 相册识码」");
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play();
      }

      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) return;

      scanTimerRef.current = window.setInterval(() => {
        const v = videoRef.current;
        if (!v || v.readyState < 2 || v.videoWidth === 0 || v.videoHeight === 0) return;
        const scale = Math.min(1, 640 / Math.max(v.videoWidth, v.videoHeight));
        const w = Math.max(64, Math.round(v.videoWidth * scale));
        const h = Math.max(64, Math.round(v.videoHeight * scale));
        canvas.width = w;
        canvas.height = h;
        ctx.drawImage(v, 0, 0, w, h);
        const imgData = ctx.getImageData(0, 0, w, h);
        const code = jsQR(imgData.data, w, h, { inversionAttempts: "dontInvert" });
        if (code?.data) {
          const normalized = normalizePeerUrl(code.data);
          if (normalized) {
            stopCamera();
            triggerPullWithUrl(normalized);
          } else {
            setScannerError(`识别到非互传地址二维码：${code.data.slice(0, 32)}`);
          }
        }
      }, 180);
    } catch {
      setScannerError("未能启动摄像头，请授予相机权限或改用下方「拍照 / 相册识码」");
    }
  };

  const handleDecodeQrImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setDecodingImage(true);
    setScannerError(null);
    try {
      const url = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("读取图片失败"));
        el.src = url;
      });
      URL.revokeObjectURL(url);

      const scale = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight, 1));
      const w = Math.max(64, Math.round(img.naturalWidth * scale));
      const h = Math.max(64, Math.round(img.naturalHeight * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("画布初始化失败");
      ctx.drawImage(img, 0, 0, w, h);
      const imgData = ctx.getImageData(0, 0, w, h);
      const code = jsQR(imgData.data, w, h, { inversionAttempts: "attemptBoth" });
      if (!code?.data) {
        setScannerError("未在图片中识别到二维码，请确保二维码清晰完整");
        return;
      }
      const normalized = normalizePeerUrl(code.data);
      if (!normalized) {
        setScannerError(`二维码不是乐棱局域网地址：${code.data.slice(0, 32)}`);
        return;
      }
      stopCamera();
      triggerPullWithUrl(normalized);
    } catch {
      setScannerError("识码失败，请重新拍照或手动输入地址");
    } finally {
      setDecodingImage(false);
    }
  };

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
    triggerPullWithUrl(peerUrl);
  };

  const progressPct =
    pullProgress && pullProgress.total > 0
      ? Math.min(100, Math.round((pullProgress.current / pullProgress.total) * 100))
      : 0;

  return (
    <>
      <div
        className="drawer-backdrop"
        onClick={() => {
          stopCamera();
          onClose();
        }}
      />
      <aside className="glass-drawer" role="dialog" aria-label="局域网互传">
        <div className="drawer-head compact-head">
          <span className="drawer-title">跨设备互传</span>
          <button
            className="icon-btn"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            title="关闭"
          >
            <X size={16} strokeWidth={1.7} />
          </button>
        </div>

        <div className="drawer-body sync-minimal-body">
          {isMobile && (
            <div className="ios-group sync-pull-card">
              <div className="sync-pull-head">
                <span className="ios-label">从电脑版乐棱同步曲库</span>
                <span className="ios-sub">扫描电脑端二维码或输入局域网地址，流式校验零丢曲</span>
              </div>

              <div className="sync-scan-actions">
                <button
                  className="btn-gallery"
                  style={{ flex: 1, height: 38, justifyContent: "center" }}
                  onClick={scannerOpen ? stopCamera : startLiveScanner}
                  disabled={pullBusy}
                >
                  <ScanLine size={14.5} strokeWidth={1.8} />
                  <span>{scannerOpen ? "关闭扫码" : "扫码连接电脑"}</span>
                </button>
                <button
                  className="btn-gallery subtle"
                  style={{ height: 38, padding: "0 13px", flexShrink: 0 }}
                  onClick={() => fileInputRef.current?.click()}
                  disabled={pullBusy || decodingImage}
                  title="拍照或从相册选择二维码图片识别"
                >
                  {decodingImage ? (
                    <Loader2 size={14} className="spin" />
                  ) : (
                    <ImageIcon size={14} strokeWidth={1.7} />
                  )}
                  <span>拍照识码</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  style={{ display: "none" }}
                  onChange={handleDecodeQrImage}
                />
              </div>

              {scannerOpen && (
                <div className="qr-scanner-viewport">
                  <video ref={videoRef} className="qr-scanner-video" playsInline muted autoPlay />
                  <div className="qr-scanner-reticle" aria-hidden="true">
                    <span className="qr-scan-beam" />
                  </div>
                  <div className="qr-scanner-hint">
                    <Camera size={12.5} />
                    <span>对准电脑版「互传」二维码自动连接</span>
                  </div>
                </div>
              )}

              {scannerError && <div className="sync-error-banner">{scannerError}</div>}

              <div className="sync-pull-row">
                <input
                  className="search-input"
                  placeholder="例如 http://192.168.1.10:18920"
                  value={peerUrl}
                  onChange={(e) => setPeerUrl(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handlePull()}
                />
                <button
                  className="btn-gallery subtle"
                  style={{ height: 36, padding: "0 14px", flexShrink: 0 }}
                  onClick={handlePull}
                  disabled={pullBusy || !peerUrl.trim()}
                >
                  {pullBusy ? <Loader2 size={13.5} className="spin" /> : <Download size={13.5} strokeWidth={1.8} />}
                  <span>{pullBusy ? "同步中" : "拉取"}</span>
                </button>
              </div>

              {pullBusy && pullProgress && (
                <div className="sync-progress-box">
                  <div className="sync-progress-head">
                    <span className="sync-progress-title">
                      正在同步 {pullProgress.current} / {pullProgress.total}：{pullProgress.current_title}
                    </span>
                    <span className="time-mono">{progressPct}%</span>
                  </div>
                  <div className="sync-progress-rail">
                    <div className="sync-progress-fill" style={{ width: `${progressPct}%` }} />
                  </div>
                  <div className="sync-progress-stats">
                    新增 {pullProgress.imported} · 已存在 {pullProgress.skipped}
                    {pullProgress.failed > 0 ? ` · 失败 ${pullProgress.failed}` : ""}
                  </div>
                </div>
              )}

              {!pullBusy && pullResult && (
                <div className="sync-result-card">
                  <div className="sync-result-summary">
                    同步完成（远端 {pullResult.total_remote} 首）：新增 {pullResult.imported} 首 · 已存在{" "}
                    {pullResult.skipped} 首
                    {pullResult.failed > 0 ? ` · 失败 ${pullResult.failed} 首` : ""}
                  </div>
                  {pullResult.failed_titles.length > 0 && (
                    <div className="sync-failed-list">
                      未成功曲目：{pullResult.failed_titles.slice(0, 4).join("、")}
                      {pullResult.failed_titles.length > 4 ? " 等" : ""}（点击「拉取」可断点续传补齐）
                    </div>
                  )}
                </div>
              )}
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
                {isMobile ? "同 Wi-Fi 浏览器打开或扫码互传" : "手机版乐棱「扫码连接电脑」直接同步"}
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
                {isMobile ? "开启本机局域网共享给电脑传歌" : "同一 Wi-Fi 下手机扫码零损同步曲库"}
              </p>
              <button
                className="btn-gallery"
                onClick={onStart}
                disabled={busy}
                style={{ height: 38, padding: "0 22px", borderRadius: 999 }}
              >
                {busy ? "启动中…" : "生成二维码"}
              </button>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
