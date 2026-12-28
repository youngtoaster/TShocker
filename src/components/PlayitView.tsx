import React, { useEffect, useState } from 'react';
import {
  Radio,
  Download,
  Play,
  Square,
  RotateCcw,
  ExternalLink,
  Copy,
  Check,
  KeyRound,
  Unlink,
  Loader2,
  FolderOpen,
  ShieldCheck,
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Zap,
  Hammer,
  Upload,
  X,
} from 'lucide-react';
import type {
  JobState,
  PlayitStatus,
  QuickJoinButtonPosition,
  QuickJoinFontStyle,
  QuickJoinModStatus,
  ServerDetail,
} from '../types';
import { apiFetch, copyToClipboard, openExternalUrl } from '../lib/api';

const POS_OPTIONS: Array<{ id: QuickJoinButtonPosition; label: string; style: React.CSSProperties }> = [
  { id: 'top-left', label: 'Top left', style: { top: '8%', left: '4%' } },
  { id: 'top-center', label: 'Top center', style: { top: '8%', left: '50%', transform: 'translateX(-50%)' } },
  { id: 'top-right', label: 'Top right', style: { top: '8%', right: '4%' } },
  { id: 'center-left', label: 'Center left', style: { top: '50%', left: '4%', transform: 'translateY(-50%)' } },
  { id: 'center-right', label: 'Center right', style: { top: '50%', right: '4%', transform: 'translateY(-50%)' } },
  { id: 'bottom-left', label: 'Bottom left', style: { bottom: '10%', left: '4%' } },
  { id: 'bottom-center', label: 'Bottom center', style: { bottom: '10%', left: '50%', transform: 'translateX(-50%)' } },
  { id: 'bottom-right', label: 'Bottom right', style: { bottom: '10%', right: '4%' } },
];

async function decodeAnimatedGifToSpriteSheet(
  file: File,
  maxW: number,
  maxH: number,
  maxFrames: number
): Promise<{
  dataUrl: string;
  animMeta: { frameWidth: number; frameHeight: number; frameCount: number; cols: number; rows: number; delaysMs: number[] } | null;
  previewGifDataUrl: string | null;
}> {
  const ImageDecoderCtor = (window as any).ImageDecoder;
  if (!ImageDecoderCtor) {
    const dataUrl = await resizeImageToPngDataUrl(file, maxW, maxH);
    return { dataUrl, animMeta: null, previewGifDataUrl: null };
  }

  const rawBytes = new Uint8Array(await file.arrayBuffer());
  const decoder = new ImageDecoderCtor({ data: rawBytes, type: 'image/gif' });
  try {
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    const totalFrames = Math.max(1, Number(track?.frameCount || 1));

    // Read original GIF as data URL for crisp animated preview in TShocker
    let previewGifDataUrl: string | null = null;
    if (file.size <= 5 * 1024 * 1024) {
      previewGifDataUrl = await new Promise<string>((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result));
        fr.onerror = () => reject(new Error('Failed to read GIF.'));
        fr.readAsDataURL(file);
      });
    }

    if (totalFrames <= 1) {
      const dataUrl = await resizeImageToPngDataUrl(file, maxW, maxH);
      return { dataUrl, animMeta: null, previewGifDataUrl };
    }

    // Evenly sample frame indices if GIF exceeds maxFrames, preserving loop duration
    const indices: number[] = [];
    if (totalFrames <= maxFrames) {
      for (let i = 0; i < totalFrames; i++) indices.push(i);
    } else {
      for (let i = 0; i < maxFrames; i++) {
        indices.push(Math.min(totalFrames - 1, Math.floor((i * totalFrames) / maxFrames)));
      }
    }

    const firstDecoded = await decoder.decode({ frameIndex: indices[0], completeFramesOnly: true });
    const srcW = firstDecoded.image.displayWidth || firstDecoded.image.codedWidth;
    const srcH = firstDecoded.image.displayHeight || firstDecoded.image.codedHeight;
    const scale = Math.min(1, maxW / srcW, maxH / srcH);
    const frameW = Math.max(1, Math.round(srcW * scale));
    const frameH = Math.max(1, Math.round(srcH * scale));

    // Pack frames into a GPU-friendly 2D grid atlas capped at 2048x2048 for smooth 60fps rendering!
    const maxAtlasDim = 2048;
    const maxCols = Math.max(1, Math.floor(maxAtlasDim / frameW));
    const maxRows = Math.max(1, Math.floor(maxAtlasDim / frameH));
    const maxFitFrames = Math.max(1, maxCols * maxRows);
    const targetIndices =
      indices.length <= maxFitFrames
        ? indices
        : Array.from({ length: maxFitFrames }, (_, i) =>
            indices[Math.min(indices.length - 1, Math.floor((i * indices.length) / maxFitFrames))]
          );

    const cols = Math.min(maxCols, Math.max(1, Math.ceil(Math.sqrt(targetIndices.length * (frameH / frameW)))));
    const rows = Math.max(1, Math.ceil(targetIndices.length / cols));

    const canvas = document.createElement('canvas');
    canvas.width = frameW * cols;
    canvas.height = frameH * rows;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      firstDecoded.image.close();
      throw new Error('Canvas unavailable.');
    }

    const delaysMs: number[] = [];
    const durationScale = totalFrames / targetIndices.length;
    for (let i = 0; i < targetIndices.length; i++) {
      const decoded = i === 0 ? firstDecoded : await decoder.decode({ frameIndex: targetIndices[i], completeFramesOnly: true });
      const img = decoded.image;
      const gx = (i % cols) * frameW;
      const gy = Math.floor(i / cols) * frameH;
      ctx.drawImage(img, gx, gy, frameW, frameH);
      const rawUs = Number(img.duration || 100_000); // microseconds
      const ms = Math.max(30, Math.min(2000, Math.round((rawUs / 1000) * durationScale)));
      delaysMs.push(ms);
      img.close();
    }

    return {
      dataUrl: canvas.toDataURL('image/png'),
      animMeta: {
        frameWidth: frameW,
        frameHeight: frameH,
        frameCount: targetIndices.length,
        cols,
        rows,
        delaysMs,
      },
      previewGifDataUrl,
    };
  } finally {
    try { decoder.close(); } catch {}
  }
}

async function decodeVideoToSpriteSheet(
  file: File,
  maxW: number,
  maxH: number,
  maxFrames: number
): Promise<{
  dataUrl: string;
  animMeta: { frameWidth: number; frameHeight: number; frameCount: number; cols: number; rows: number; delaysMs: number[] };
  previewVideoDataUrl: string | null;
  previewPosterDataUrl: string | null;
  sampledSeconds: number;
}> {
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = objectUrl;

  const waitEvent = (ev: string, timeoutMs = 10000) =>
    new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        cleanup();
        reject(new Error(`Timed out waiting for video ${ev}.`));
      }, timeoutMs);
      const onOk = () => { cleanup(); resolve(); };
      const onErr = () => { cleanup(); reject(new Error('Could not decode this video format. Try MP4 (H.264) or WebM.')); };
      const cleanup = () => {
        window.clearTimeout(timer);
        video.removeEventListener(ev, onOk);
        video.removeEventListener('error', onErr);
      };
      video.addEventListener(ev, onOk, { once: true });
      video.addEventListener('error', onErr, { once: true });
    });

  try {
    if (video.readyState < 1) await waitEvent('loadedmetadata');
    if (video.readyState < 2) await waitEvent('loadeddata');

    const srcW = video.videoWidth || 1280;
    const srcH = video.videoHeight || 720;
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 4;
    const clipLen = Math.max(0.4, Math.min(duration, 6));

    const scale = Math.min(1, maxW / srcW, maxH / srcH);
    const frameW = Math.max(1, Math.round(srcW * scale));
    const frameH = Math.max(1, Math.round(srcH * scale));

    const maxAtlasDim = 2048;
    const maxCols = Math.max(1, Math.floor(maxAtlasDim / frameW));
    const maxRows = Math.max(1, Math.floor(maxAtlasDim / frameH));
    const frameCount = Math.max(2, Math.min(maxFrames, maxCols * maxRows));
    const cols = Math.min(maxCols, Math.max(1, Math.ceil(Math.sqrt(frameCount * (frameH / frameW)))));
    const rows = Math.max(1, Math.ceil(frameCount / cols));

    const canvas = document.createElement('canvas');
    canvas.width = frameW * cols;
    canvas.height = frameH * rows;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable.');

    const perFrameDelay = Math.max(40, Math.min(500, Math.round((clipLen * 1000) / frameCount)));
    const delaysMs: number[] = [];
    let previewPosterDataUrl: string | null = null;

    for (let i = 0; i < frameCount; i++) {
      const targetTime = Math.min(Math.max(0, duration - 0.05), (i / frameCount) * clipLen);
      if (Math.abs(video.currentTime - targetTime) > 0.01 || i > 0) {
        const seekPromise = waitEvent('seeked', 8000);
        video.currentTime = targetTime;
        await seekPromise;
      }
      const gx = (i % cols) * frameW;
      const gy = Math.floor(i / cols) * frameH;
      ctx.drawImage(video, gx, gy, frameW, frameH);
      if (i === 0) {
        const pCanvas = document.createElement('canvas');
        pCanvas.width = Math.min(640, srcW);
        pCanvas.height = Math.round(pCanvas.width * (srcH / srcW));
        const pCtx = pCanvas.getContext('2d');
        if (pCtx) {
          pCtx.drawImage(video, 0, 0, pCanvas.width, pCanvas.height);
          previewPosterDataUrl = pCanvas.toDataURL('image/jpeg', 0.85);
        }
      }
      delaysMs.push(perFrameDelay);
    }

    let dataUrl = canvas.toDataURL('image/png');
    if (dataUrl.length > 9 * 1024 * 1024) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.84);
    }

    // Keep original MP4/WebM for smooth looping preview inside TShocker when <= 6 MB
    let previewVideoDataUrl: string | null = null;
    const normMime =
      file.type === 'video/webm' || /\.webm$/i.test(file.name)
        ? 'video/webm'
        : file.type === 'video/mp4' || /\.mp4$|\.m4v$/i.test(file.name)
        ? 'video/mp4'
        : null;
    if (normMime && file.size <= 6 * 1024 * 1024) {
      previewVideoDataUrl = await new Promise<string | null>((resolve) => {
        const fr = new FileReader();
        fr.onload = () => {
          const raw = String(fr.result || '');
          const b64Idx = raw.indexOf('base64,');
          resolve(b64Idx >= 0 ? `data:${normMime};base64,${raw.slice(b64Idx + 7)}` : null);
        };
        fr.onerror = () => resolve(null);
        fr.readAsDataURL(file);
      });
    }

    return {
      dataUrl,
      animMeta: { frameWidth: frameW, frameHeight: frameH, frameCount, cols, rows, delaysMs },
      previewVideoDataUrl,
      previewPosterDataUrl,
      sampledSeconds: clipLen,
    };
  } finally {
    try {
      video.pause();
      video.removeAttribute('src');
      video.load();
    } catch {}
    URL.revokeObjectURL(objectUrl);
  }
}

async function resizeImageToPngDataUrl(file: File, maxW: number, maxH: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const scale = Math.min(1, maxW / img.width, maxH / img.height);
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable.'));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/png'));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

interface PlayitViewProps {
  server: ServerDetail;
  playit: PlayitStatus | null;
  jobs: JobState[];
  onRefreshPlayit: () => Promise<void>;
  onRefreshServer: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

function parseTunnelPort(localTarget: string): number | null {
  const m = String(localTarget || '').match(/:(\d{1,5})\s*$/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : null;
}

export default function PlayitView({
  server,
  playit,
  jobs,
  onRefreshPlayit,
  onRefreshServer,
  onNotify,
}: PlayitViewProps) {
  const [busy, setBusy] = useState(false);
  const [portBusy, setPortBusy] = useState(false);
  const [agentName, setAgentName] = useState(playit?.config.agentName || 'TShocker');
  const [showManualKey, setShowManualKey] = useState(false);
  const [manualKey, setManualKey] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Quick-Join Main Menu Mod state
  const [qjmStatus, setQjmStatus] = useState<QuickJoinModStatus | null>(null);
  const [qjmBusy, setQjmBusy] = useState(false);
  const [qjmLabel, setQjmLabel] = useState('');
  const [qjmHost, setQjmHost] = useState('');
  const [qjmPort, setQjmPort] = useState(String(server.port || 7777));
  const [qjmShowAddr, setQjmShowAddr] = useState(true);
  const [qjmAutoSelect, setQjmAutoSelect] = useState(false);
  const [qjmShowChangeChar, setQjmShowChangeChar] = useState(true);
  const [qjmPos, setQjmPos] = useState<QuickJoinButtonPosition>('bottom-center');
  const [qjmFont, setQjmFont] = useState<QuickJoinFontStyle>('default');
  const [qjmLogoText, setQjmLogoText] = useState('');
  const [qjmMenuTint, setQjmMenuTint] = useState('');
  const [qjmLogoUrl, setQjmLogoUrl] = useState<string | null>(null);
  const [qjmBgUrl, setQjmBgUrl] = useState<string | null>(null);
  const [qjmIncludePw, setQjmIncludePw] = useState(false);
  const [qjmPassword, setQjmPassword] = useState('');
  const [qjmError, setQjmError] = useState('');
  const [qjmLoadedFor, setQjmLoadedFor] = useState('');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch<
          QuickJoinModStatus & { logoPreviewUrl?: string | null; menuBgPreviewUrl?: string | null }
        >(`/api/servers/${server.id}/quick-join-mod`);
        if (cancelled) return;
        setQjmStatus(res);
        setQjmError(res.lastBuildError || '');
        setQjmLogoUrl(res.logoPreviewUrl || null);
        setQjmBgUrl(res.menuBgPreviewUrl || null);
        if (qjmLoadedFor !== server.id) {
          setQjmLabel(res.config.label || `JOIN ${(server.name || 'SERVER').toUpperCase()}`);
          setQjmHost(res.config.host || '');
          setQjmPort(String(res.config.port || server.port || 7777));
          setQjmShowAddr(res.config.showAddress !== false);
          setQjmAutoSelect(Boolean(res.config.autoSelectFirstPlayer));
          setQjmShowChangeChar(res.config.showChangeCharacterButton !== false);
          setQjmPos(res.config.buttonPosition || 'bottom-center');
          setQjmFont(res.config.fontStyle || 'default');
          setQjmLogoText(res.config.logoText || '');
          setQjmMenuTint(res.config.menuTint || '');
          setQjmIncludePw(Boolean(res.config.includePassword));
          setQjmPassword(res.config.password || '');
          setQjmLoadedFor(server.id);
        }
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [server.id, server.name, server.port, qjmLoadedFor]);

  const handleUploadQjmAsset = async (kind: 'logo' | 'menu-bg', file: File) => {
    setQjmBusy(true);
    setQjmError('');
    try {
      const isVideo =
        kind === 'menu-bg' &&
        (file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name));
      const isGif = file.type === 'image/gif' || /\.gif$/i.test(file.name);
      let payload: {
        dataUrl: string;
        animMeta?: { frameWidth: number; frameHeight: number; frameCount: number; cols: number; rows: number; delaysMs: number[] } | null;
        previewGifDataUrl?: string | null;
        previewVideoDataUrl?: string | null;
        previewPosterDataUrl?: string | null;
      };
      let videoNote = '';
      if (isVideo) {
        onNotify('Sampling video frames into a smooth GPU-friendly background atlas...');
        const decoded = await decodeVideoToSpriteSheet(file, 320, 180, 28);
        payload = {
          dataUrl: decoded.dataUrl,
          animMeta: decoded.animMeta,
          previewVideoDataUrl: decoded.previewVideoDataUrl,
          previewPosterDataUrl: decoded.previewPosterDataUrl,
        };
        videoNote = ` (${decoded.animMeta.frameCount} frames from ${decoded.sampledSeconds.toFixed(1)}s video)`;
      } else if (isGif) {
        payload = await decodeAnimatedGifToSpriteSheet(
          file,
          kind === 'logo' ? 512 : 426,
          kind === 'logo' ? 208 : 240,
          kind === 'logo' ? 24 : 16
        );
      } else {
        payload = {
          dataUrl: await resizeImageToPngDataUrl(
            file,
            kind === 'logo' ? 900 : 1280,
            kind === 'logo' ? 360 : 720
          ),
        };
      }
      const res = await apiFetch<{
        status: QuickJoinModStatus;
        logoPreviewUrl?: string | null;
        menuBgPreviewUrl?: string | null;
      }>(`/api/servers/${server.id}/quick-join-mod/asset/${kind}`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setQjmStatus(res.status);
      setQjmLogoUrl(res.logoPreviewUrl || null);
      setQjmBgUrl(res.menuBgPreviewUrl || null);
      const framesNote = videoNote || (payload.animMeta ? ` (${payload.animMeta.frameCount} animated frames)` : '');
      onNotify(
        kind === 'logo'
          ? `Uploaded custom menu logo${framesNote}. Click Rebuild & bump version to pack it into the mod.`
          : `Uploaded custom menu background${framesNote}. Click Rebuild & bump version to pack it into the mod.`
      );
    } catch (err: any) {
      setQjmError(err.message);
      onNotify(err.message, 'error');
    } finally {
      setQjmBusy(false);
    }
  };

  const handleClearQjmAsset = async (kind: 'logo' | 'menu-bg') => {
    setQjmBusy(true);
    try {
      const res = await apiFetch<{
        status: QuickJoinModStatus;
        logoPreviewUrl?: string | null;
        menuBgPreviewUrl?: string | null;
      }>(`/api/servers/${server.id}/quick-join-mod/asset/${kind}`, { method: 'DELETE' });
      setQjmStatus(res.status);
      setQjmLogoUrl(res.logoPreviewUrl || null);
      setQjmBgUrl(res.menuBgPreviewUrl || null);
      onNotify(`Removed custom ${kind === 'logo' ? 'menu logo' : 'menu background'}.`);
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setQjmBusy(false);
    }
  };

  const applyPlayitAddress = () => {
    const first = playit?.tunnels?.[0]?.address || playit?.publicAddresses?.[0] || '';
    if (!first) return;
    const m = first.match(/^(.+):(\d{1,5})$/);
    if (m) {
      setQjmHost(m[1]);
      setQjmPort(m[2]);
    } else {
      setQjmHost(first);
      setQjmPort(String(server.port || 7777));
    }
    onNotify(`Filled address from playit.gg (${first}).`);
  };

  const handleQjmSave = async (nextEnabled: boolean, forceRebuild = false) => {
    setQjmBusy(true);
    setQjmError('');
    try {
      const res = await apiFetch<{ ok: boolean; status: QuickJoinModStatus; error?: string }>(
        `/api/servers/${server.id}/quick-join-mod`,
        {
          method: 'PUT',
          body: JSON.stringify({
            enabled: nextEnabled,
            label: qjmLabel.trim() || `JOIN ${(server.name || 'SERVER').toUpperCase()}`,
            host: qjmHost.trim(),
            port: Number(qjmPort) || server.port || 7777,
            showAddress: qjmShowAddr,
            autoSelectFirstPlayer: qjmAutoSelect,
            showChangeCharacterButton: qjmShowChangeChar,
            buttonPosition: qjmPos,
            fontStyle: qjmFont,
            logoText: qjmLogoText.trim(),
            menuTint: qjmMenuTint.trim(),
            includePassword: qjmIncludePw,
            password: qjmPassword,
            forceRebuild,
          }),
        }
      );
      setQjmStatus(res.status);
      if (nextEnabled) {
        onNotify(
          res.status.pendingBuild
            ? `Built QuickJoinServer v${res.status.config.version} (staged). Restart ${server.name} to apply.`
            : `Built QuickJoinServer v${res.status.config.version} and enabled it on ${server.name}.` +
                (res.status.serverRunning ? ' Restart server to push to players.' : '')
        );
      } else {
        onNotify(`Disabled Quick-Join menu button mod on ${server.name}.`);
      }
      await onRefreshServer();
    } catch (err: any) {
      setQjmError(err.message);
      onNotify(err.message, 'error');
    } finally {
      setQjmBusy(false);
    }
  };

  const installJob = jobs.find((j) => j.kind === 'playit-install' && j.status === 'running');
  const isRunning = playit?.runtimeStatus === 'running' || playit?.runtimeStatus === 'starting';

  const tunnelsWithPorts = (playit?.tunnels || []).map((t) => ({
    ...t,
    localPort: parseTunnelPort(t.localTarget),
  }));
  const primaryTunnel = tunnelsWithPorts.find((t) => t.localPort !== null) || null;
  const matchingTunnel = tunnelsWithPorts.find((t) => t.localPort === server.port) || null;
  const mismatchedTunnel =
    !matchingTunnel && primaryTunnel && primaryTunnel.localPort !== null && primaryTunnel.localPort !== server.port
      ? primaryTunnel
      : null;

  const handleAlignPort = async (targetPort: number) => {
    setPortBusy(true);
    try {
      await apiFetch(`/api/servers/${server.id}/install`, {
        method: 'PUT',
        body: JSON.stringify({ port: targetPort }),
      });
      await onRefreshServer();
      onNotify(
        server.runtimeStatus === 'running'
          ? `Changed ${server.name} to port ${targetPort}. Restart the server to apply.`
          : `Changed ${server.name} to port ${targetPort} to match your playit.gg tunnel.`
      );
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setPortBusy(false);
    }
  };

  const copy = async (text: string, key: string) => {
    await copyToClipboard(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
    onNotify(`Copied ${text}`);
  };

  const handleInstall = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/playit/install', { method: 'POST' });
      onNotify('Downloading official signed playit.gg agent. Watch progress below.');
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleClaim = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ claimUrl: string }>('/api/playit/claim/start', {
        method: 'POST',
        body: JSON.stringify({ agentName: agentName.trim() || 'TShocker' }),
      });
      await onRefreshPlayit();
      if (res.claimUrl) {
        openExternalUrl(res.claimUrl);
        onNotify('Opened playit.gg login & claim page in your browser.');
      }
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelClaim = async () => {
    try {
      await apiFetch('/api/playit/claim/cancel', { method: 'POST' });
      await onRefreshPlayit();
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleSaveManualKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualKey.trim()) return;
    setBusy(true);
    try {
      await apiFetch('/api/playit/secret', {
        method: 'POST',
        body: JSON.stringify({ secretKey: manualKey.trim() }),
      });
      setManualKey('');
      setShowManualKey(false);
      await onRefreshPlayit();
      onNotify('Saved playit.gg agent secret key.');
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handlePower = async (action: 'start' | 'stop' | 'restart') => {
    setBusy(true);
    try {
      await apiFetch('/api/playit/power', {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      await onRefreshPlayit();
      onNotify(
        action === 'start'
          ? 'playit.gg tunnel agent started.'
          : action === 'stop'
          ? 'playit.gg tunnel agent stopped.'
          : 'playit.gg tunnel agent restarted.'
      );
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleToggleAutoStart = async () => {
    if (!playit) return;
    try {
      await apiFetch('/api/playit/config', {
        method: 'PUT',
        body: JSON.stringify({ autoStartWithServer: !playit.config.autoStartWithServer }),
      });
      await onRefreshPlayit();
      onNotify(
        !playit.config.autoStartWithServer
          ? 'playit.gg will auto-start whenever you start a server.'
          : 'playit.gg auto-start disabled.'
      );
    } catch (err: any) {
      onNotify(err.message, 'error');
    }
  };

  const handleUnlink = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/playit/unlink', { method: 'POST' });
      await onRefreshPlayit();
      onNotify('Unlinked playit.gg account.');
    } catch (err: any) {
      onNotify(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const statusLabel = !playit?.installed
    ? 'Not installed'
    : !playit.linked
    ? 'Not linked'
    : playit.runtimeStatus === 'running'
    ? 'Connected'
    : playit.runtimeStatus === 'starting'
    ? 'Connecting'
    : playit.runtimeStatus === 'error'
    ? 'Error'
    : 'Stopped';

  const statusDot =
    playit?.runtimeStatus === 'running'
      ? 'bg-emerald-500'
      : playit?.runtimeStatus === 'starting'
      ? 'bg-amber-500'
      : playit?.runtimeStatus === 'error'
      ? 'bg-rose-500'
      : 'bg-slate-400 dark:bg-slate-600';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 pb-5 border-b border-[#d6d0c4] dark:border-white/10">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#151b17] dark:text-[#e8edf3]">
            Internet tunnel (playit.gg)
          </h1>
          <p className="mt-1 text-sm text-[#586058] dark:text-[#8b98a9]">
            Open your Terraria, tModLoader, or TShock server to friends online with no router port forwarding and nothing for friends to install.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] text-xs font-mono">
            <span className={`w-2 h-2 rounded-full ${statusDot}`} />
            {statusLabel}
            {playit?.pid ? <span className="text-[#586058] dark:text-[#6f7e91]">PID {playit.pid}</span> : null}
          </span>
          {playit?.installDir && window.tshockerDesktop?.openFolder && (
            <button
              onClick={() => window.tshockerDesktop?.openFolder(playit.installDir)}
              className="p-2 rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer"
              title="Open playit folder"
            >
              <FolderOpen className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Step 1: Install Agent */}
      {!playit?.installed && (
        <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-6 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1 max-w-xl">
              <h2 className="font-display text-lg font-semibold text-[#151b17] dark:text-[#e8edf3]">
                Step 1 — Install playit.gg agent
              </h2>
              <p className="text-xs text-[#586058] dark:text-[#8b98a9] leading-relaxed">
                Downloads the official signed Windows x64 binaries (<code className="font-mono">playit.exe</code> &amp; <code className="font-mono">playitd.exe</code>, ~15 MB) straight from <code className="font-mono">playit-cloud/playit-agent</code>. Zero popup terminals.
              </p>
            </div>
            <button
              onClick={handleInstall}
              disabled={busy || Boolean(installJob)}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
            >
              {installJob ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              {installJob ? `Installing ${Math.round(installJob.percent)}%` : 'Install playit.gg'}
            </button>
          </div>
          {installJob && (
            <div className="space-y-1.5">
              <div className="h-2 rounded-full bg-black/10 dark:bg-white/10 overflow-hidden">
                <div className="h-full bg-emerald-500 rounded-full transition-[width] duration-150" style={{ width: `${installJob.percent}%` }} />
              </div>
              <p className="text-xs font-mono text-[#586058] dark:text-[#8b98a9]">{installJob.phase}</p>
            </div>
          )}
        </section>
      )}

      {/* Step 2: Login & Claim Agent */}
      {playit?.installed && !playit.linked && (
        <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-6 space-y-4">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-semibold text-[#151b17] dark:text-[#e8edf3]">
              Step 2 — Log in &amp; link your playit.gg account
            </h2>
            <p className="text-xs text-[#586058] dark:text-[#8b98a9]">
              Generates a secure one-time claim link, opens playit.gg in your browser to sign in and approve this PC, and saves the agent key locally.
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <label className="block w-full sm:w-60">
              <span className="text-xs text-[#586058] dark:text-[#8b98a9]">Agent name</span>
              <input
                type="text"
                value={agentName}
                onChange={(e) => setAgentName(e.target.value)}
                placeholder="TShocker"
                disabled={playit.claimInProgress}
                className="mt-1 w-full px-3 py-2 text-sm font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
              />
            </label>
            {!playit.claimInProgress ? (
              <button
                onClick={handleClaim}
                disabled={busy}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Login &amp; link with playit.gg
              </button>
            ) : (
              <button
                onClick={handleCancelClaim}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-300 cursor-pointer"
              >
                Cancel claim
              </button>
            )}
            <button
              onClick={() => setShowManualKey((v) => !v)}
              className="px-3 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 text-[#586058] dark:text-[#8b98a9] hover:text-[#151b17] dark:hover:text-white cursor-pointer"
            >
              Paste secret key
            </button>
          </div>

          {playit.claimInProgress && playit.claimUrl && (
            <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-4 space-y-2.5 text-xs">
              <div className="flex items-center gap-2 font-medium text-emerald-800 dark:text-emerald-200">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                Waiting for you to approve this agent in your browser...
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <code className="flex-1 min-w-0 truncate px-2.5 py-1.5 rounded bg-black/20 font-mono text-[11px] text-[#151b17] dark:text-[#e8edf3]">
                  {playit.claimUrl}
                </code>
                <button
                  onClick={() => openExternalUrl(playit.claimUrl)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-emerald-700 hover:bg-emerald-600 text-white cursor-pointer"
                >
                  <ExternalLink className="w-3 h-3" /> Open browser
                </button>
                <button
                  onClick={() => copy(playit.claimUrl, 'claim-url')}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border border-emerald-500/40 cursor-pointer"
                >
                  {copiedKey === 'claim-url' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                </button>
              </div>
            </div>
          )}

          {playit.claimError && (
            <p className="text-xs text-rose-600 dark:text-rose-300 inline-flex items-center gap-1.5">
              <AlertCircle className="w-3.5 h-3.5" /> {playit.claimError}
            </p>
          )}

          {showManualKey && (
            <form onSubmit={handleSaveManualKey} className="pt-2 border-t border-[#d6d0c4] dark:border-white/10 flex flex-col sm:flex-row gap-2">
              <input
                type="password"
                value={manualKey}
                onChange={(e) => setManualKey(e.target.value)}
                placeholder="Paste playit.gg agent secret key"
                className="flex-1 px-3 py-2 text-xs font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
              />
              <button
                type="submit"
                disabled={busy || !manualKey.trim()}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white cursor-pointer disabled:opacity-50"
              >
                Save key
              </button>
            </form>
          )}
        </section>
      )}

      {/* Step 3: Controls & Live Tunnels (installed & linked) */}
      {playit?.installed && playit.linked && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Agent Controls */}
            <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-4 lg:col-span-2">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-500" />
                    <h2 className="font-display text-lg font-semibold text-[#151b17] dark:text-[#e8edf3]">
                      Agent connected · {playit.config.agentName || 'TShocker'}
                    </h2>
                  </div>
                  <p className="text-xs font-mono text-[#586058] dark:text-[#8b98a9]">
                    playit-agent {playit.version || 'installed'} · {playit.secretPath}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {!isRunning ? (
                    <button
                      onClick={() => handlePower('start')}
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
                    >
                      <Play className="w-3.5 h-3.5" /> Start tunnel
                    </button>
                  ) : (
                    <button
                      onClick={() => handlePower('stop')}
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-rose-700 hover:bg-rose-600 text-white cursor-pointer disabled:opacity-50"
                    >
                      <Square className="w-3.5 h-3.5" /> Stop tunnel
                    </button>
                  )}
                  <button
                    onClick={() => handlePower('restart')}
                    disabled={busy}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Restart
                  </button>
                </div>
              </div>

              {playit.lastError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-200">
                  {playit.lastError}
                </div>
              )}

              {/* Port Mismatch Auto-Fix Banner */}
              {mismatchedTunnel && mismatchedTunnel.localPort !== null && (
                <div className="rounded-lg border border-amber-500/45 bg-amber-500/10 p-4 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="space-y-1 min-w-0">
                      <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                        Port mismatch — players will time out
                      </p>
                      <p className="text-xs text-amber-900/80 dark:text-amber-100/80 leading-relaxed">
                        Your tunnel <code className="font-mono font-medium">{mismatchedTunnel.address}</code> forwards to{' '}
                        <code className="font-mono font-medium tabular-nums">127.0.0.1:{mismatchedTunnel.localPort}</code>, but{' '}
                        <span className="font-medium">{server.name}</span> is configured on port{' '}
                        <code className="font-mono font-medium tabular-nums">{server.port}</code>. Want to switch{' '}
                        <span className="font-medium">{server.name}</span> to port{' '}
                        <code className="font-mono font-medium tabular-nums">{mismatchedTunnel.localPort}</code> so it matches?
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pl-6">
                    <button
                      onClick={() => handleAlignPort(mismatchedTunnel.localPort!)}
                      disabled={portBusy}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-amber-600 hover:bg-amber-500 text-white cursor-pointer disabled:opacity-50"
                    >
                      {portBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <ArrowRight className="w-3.5 h-3.5" />
                      )}
                      Change {server.name} to port {mismatchedTunnel.localPort}
                    </button>
                    <button
                      onClick={() => openExternalUrl('https://playit.gg/account/tunnels')}
                      className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium rounded-lg border border-amber-500/40 text-amber-900 dark:text-amber-200 hover:bg-amber-500/15 cursor-pointer"
                    >
                      Update tunnel to {server.port} on playit.gg <ExternalLink className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              )}

              {matchingTunnel && server.runtimeStatus !== 'running' && (
                <div className="rounded-lg border border-slate-500/30 bg-slate-500/10 px-3.5 py-2.5 text-xs text-[#151b17] dark:text-slate-200 flex items-center gap-2">
                  <AlertCircle className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                  <span>
                    Port <code className="font-mono tabular-nums">{server.port}</code> matches your tunnel — start{' '}
                    <span className="font-medium">{server.name}</span> so players can connect.
                  </span>
                </div>
              )}

              {/* Tunnel Addresses */}
              <div className="space-y-2 pt-2 border-t border-[#d6d0c4] dark:border-white/10">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#151b17] dark:text-[#e8edf3]">
                    Public tunnel addresses
                  </span>
                  <button
                    onClick={() => openExternalUrl('https://playit.gg/account/tunnels')}
                    className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                  >
                    Manage tunnels on playit.gg <ExternalLink className="w-3 h-3" />
                  </button>
                </div>
                {playit.tunnels.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-[#d6d0c4] dark:border-white/10 p-4 text-xs text-[#586058] dark:text-[#8b98a9] space-y-1.5">
                    <p>
                      {isRunning
                        ? 'Agent is running. Create a custom TCP tunnel in playit.gg pointing to your server port below — its public address will appear here automatically.'
                        : 'Start the tunnel agent, then create a TCP tunnel in your playit.gg dashboard pointing to your local server port.'}
                    </p>
                    <p className="font-mono text-[#151b17] dark:text-[#e8edf3]">
                      Local target: 127.0.0.1:{server.port} (TCP · Terraria / tModLoader / TShock)
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {playit.tunnels.map((t) => (
                      <div
                        key={t.address}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10"
                      >
                        <div className="min-w-0">
                          <p className="font-mono text-sm font-medium text-[#151b17] dark:text-white truncate">
                            {t.address}
                          </p>
                          <p className="text-[11px] font-mono text-[#586058] dark:text-[#8b98a9]">
                            {t.proto.toUpperCase()} {t.localTarget ? `→ ${t.localTarget}` : ''}
                          </p>
                        </div>
                        <button
                          onClick={() => copy(t.address, t.address)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs rounded-md border border-emerald-500/40 cursor-pointer shrink-0"
                        >
                          {copiedKey === t.address ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                          Copy
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </section>

            {/* Preferences & Account */}
            <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-4">
              <h2 className="text-sm font-semibold text-[#151b17] dark:text-[#e8edf3]">Settings</h2>
              <div className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[#151b17] dark:text-[#e8edf3]">Auto-start with server</p>
                  <p className="text-[11px] text-[#586058] dark:text-[#8b98a9]">
                    Launches playit.gg automatically when you start a realm.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={playit.config.autoStartWithServer}
                  onClick={handleToggleAutoStart}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
                    playit.config.autoStartWithServer ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-white/15'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 rounded-full bg-white transition-transform ${
                      playit.config.autoStartWithServer ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className="space-y-2 pt-1">
                <button
                  onClick={handleInstall}
                  disabled={busy || Boolean(installJob)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#d6d0c4] dark:border-white/10 hover:bg-[#eae6dd] dark:hover:bg-white/5 cursor-pointer disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  {installJob ? `Updating ${Math.round(installJob.percent)}%` : 'Update playit.gg agent'}
                </button>
                <button
                  onClick={handleUnlink}
                  disabled={busy}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-rose-500/35 text-rose-600 dark:text-rose-300 hover:bg-rose-500/10 cursor-pointer disabled:opacity-50"
                >
                  <Unlink className="w-3.5 h-3.5" />
                  Unlink account
                </button>
              </div>
            </section>
          </div>

          {/* Live Agent Output */}
          <section className="rounded-xl border border-white/10 bg-[#090d12] overflow-hidden">
            <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between text-xs text-slate-300">
              <span className="inline-flex items-center gap-2 font-medium">
                <Radio className={`w-3.5 h-3.5 ${isRunning ? 'text-emerald-400' : 'text-slate-500'}`} />
                playitd agent log
              </span>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                {playit.logs.length} lines
              </span>
            </div>
            <div className="p-4 font-mono text-xs leading-relaxed max-h-64 overflow-y-auto space-y-1">
              {playit.logs.length === 0 ? (
                <p className="text-slate-500">No agent logs yet. Click Start tunnel to connect.</p>
              ) : (
                playit.logs.map((entry, idx) => (
                  <div key={`${entry.ts}-${idx}`} className="flex items-start gap-3">
                    <span className="text-slate-500 tabular-nums shrink-0">
                      {new Date(entry.ts).toLocaleTimeString()}
                    </span>
                    <span
                      className={
                        entry.level === 'error'
                          ? 'text-rose-400 break-words min-w-0'
                          : entry.level === 'warn'
                          ? 'text-amber-300 break-words min-w-0'
                          : 'text-slate-200 break-words min-w-0'
                      }
                    >
                      {entry.line}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        </>
      )}

      {/* Quick-Join Main Menu Button Mod (tModLoader) */}
      <section className="rounded-xl border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-2 flex-wrap">
              <Zap className="w-4 h-4 text-amber-500" />
              <h2 className="font-display text-lg font-semibold text-[#151b17] dark:text-[#e8edf3]">
                Quick-Join menu button mod
              </h2>
              {qjmStatus?.tmodExists && (
                <span className="px-2 py-0.5 rounded text-[11px] font-mono tabular-nums bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                  v{qjmStatus.config.version}
                </span>
              )}
            </div>
            <p className="text-xs text-[#586058] dark:text-[#8b98a9] leading-relaxed">
              Automatically builds a lightweight <code className="font-mono">side = Both</code> mod (<code className="font-mono">QuickJoinServer.tmod</code>) that players download the first time they join. It adds a glowing auto-connect button right on their tModLoader main menu — and rebuilding bumps the version so rejoining players auto-update.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="text-xs font-medium text-[#586058] dark:text-[#8b98a9]">
              {qjmStatus?.config.enabled ? 'Enabled' : 'Disabled'}
            </span>
            <button
              type="button"
              role="switch"
              disabled={qjmBusy || !qjmStatus?.supported}
              aria-checked={Boolean(qjmStatus?.config.enabled)}
              onClick={() => {
                const wantEnable = !qjmStatus?.config.enabled;
                if (wantEnable && !qjmHost.trim() && (playit?.tunnels?.[0]?.address || playit?.publicAddresses?.[0])) {
                  const first = playit?.tunnels?.[0]?.address || playit?.publicAddresses?.[0] || '';
                  const m = first.match(/^(.+):(\d{1,5})$/);
                  if (m) {
                    setQjmHost(m[1]);
                    setQjmPort(m[2]);
                  } else {
                    setQjmHost(first);
                  }
                  setQjmBusy(true);
                  setQjmError('');
                  void apiFetch<{ ok: boolean; status: QuickJoinModStatus }>(
                    `/api/servers/${server.id}/quick-join-mod`,
                    {
                      method: 'PUT',
                      body: JSON.stringify({
                        enabled: true,
                        label: qjmLabel.trim() || `JOIN ${(server.name || 'SERVER').toUpperCase()}`,
                        host: m ? m[1] : first,
                        port: m ? Number(m[2]) : Number(qjmPort) || server.port || 7777,
                        showAddress: qjmShowAddr,
                        includePassword: qjmIncludePw,
                        password: qjmPassword,
                      }),
                    }
                  )
                    .then((res) => {
                      setQjmStatus(res.status);
                      onNotify(`Built QuickJoinServer v${res.status.config.version} using ${first}.`);
                      void onRefreshServer();
                    })
                    .catch((err: any) => {
                      setQjmError(err.message);
                      onNotify(err.message, 'error');
                    })
                    .finally(() => setQjmBusy(false));
                  return;
                }
                void handleQjmSave(wantEnable, false);
              }}
              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-40 ${
                qjmStatus?.config.enabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-white/15'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 rounded-full bg-white transition-transform ${
                  qjmStatus?.config.enabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>

        {!qjmStatus?.supported && qjmStatus && (
          <div className="rounded-lg border border-slate-500/30 bg-slate-500/10 px-3.5 py-2.5 text-xs text-[#151b17] dark:text-slate-300 flex items-center gap-2">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            {qjmStatus.unsupportedReason}
          </div>
        )}

        {qjmStatus?.supported && (
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
            {/* Form */}
            <div className="lg:col-span-3 space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-xs text-[#586058] dark:text-[#8b98a9]">Button label</span>
                  <input
                    type="text"
                    maxLength={32}
                    value={qjmLabel}
                    onChange={(e) => setQjmLabel(e.target.value)}
                    placeholder="JOIN GOATOPIA"
                    className="mt-1 w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
                  />
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <label className="block col-span-2">
                    <span className="text-xs text-[#586058] dark:text-[#8b98a9]">Host / IP</span>
                    <input
                      type="text"
                      value={qjmHost}
                      onChange={(e) => setQjmHost(e.target.value)}
                      placeholder="example.tun.ply.gg"
                      className="mt-1 w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs text-[#586058] dark:text-[#8b98a9]">Port</span>
                    <input
                      type="number"
                      min={1}
                      max={65535}
                      value={qjmPort}
                      onChange={(e) => setQjmPort(e.target.value)}
                      className="mt-1 w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
                    />
                  </label>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs">
                {(playit?.tunnels?.[0]?.address || playit?.publicAddresses?.[0]) && (
                  <button
                    type="button"
                    onClick={applyPlayitAddress}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15 cursor-pointer"
                  >
                    <Radio className="w-3 h-3" />
                    Use playit address
                  </button>
                )}
                <label className="inline-flex items-center gap-2 cursor-pointer text-[#586058] dark:text-[#8b98a9]">
                  <input
                    type="checkbox"
                    checked={qjmShowAddr}
                    onChange={(e) => setQjmShowAddr(e.target.checked)}
                    className="rounded"
                  />
                  Show address under button
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer text-[#586058] dark:text-[#8b98a9]">
                  <input
                    type="checkbox"
                    checked={qjmIncludePw}
                    onChange={(e) => setQjmIncludePw(e.target.checked)}
                    className="rounded"
                  />
                  Auto-fill server password
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer text-emerald-700 dark:text-emerald-300 font-medium">
                  <input
                    type="checkbox"
                    checked={qjmAutoSelect}
                    onChange={(e) => setQjmAutoSelect(e.target.checked)}
                    className="rounded"
                  />
                  Auto-select existing character on login
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer text-sky-700 dark:text-sky-300 font-medium">
                  <input
                    type="checkbox"
                    checked={qjmShowChangeChar}
                    onChange={(e) => setQjmShowChangeChar(e.target.checked)}
                    className="rounded"
                  />
                  Show &quot;Change Character&quot; button in Settings Menu
                </label>
              </div>

              {/* Menu & Logo Customization */}
              <div className="rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117] p-3.5 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block">
                    <span className="text-[11px] text-[#586058] dark:text-[#8b98a9]">Custom logo text (optional)</span>
                    <input
                      type="text"
                      maxLength={32}
                      value={qjmLogoText}
                      onChange={(e) => setQjmLogoText(e.target.value)}
                      placeholder="Leave blank for default logo"
                      className="mt-1 w-full px-2.5 py-1.5 text-xs font-mono rounded-md border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[11px] text-[#586058] dark:text-[#8b98a9]">Font style</span>
                    <select
                      value={qjmFont}
                      onChange={(e) => setQjmFont(e.target.value as QuickJoinFontStyle)}
                      className="mt-1 w-full px-2.5 py-1.5 text-xs rounded-md border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922]"
                    >
                      <option value="default">Default (Terraria Display)</option>
                      <option value="bold">Bold (Larger Header)</option>
                      <option value="classic">Classic (Smaller Clean)</option>
                      <option value="compact">Compact (Sharp Sans)</option>
                    </select>
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] hover:border-emerald-500 cursor-pointer">
                    <Upload className="w-3 h-3" />
                    {qjmLogoUrl ? 'Replace logo (PNG/GIF)' : 'Upload logo (PNG/GIF)'}
                    <input
                      type="file"
                      accept="image/gif,image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleUploadQjmAsset('logo', f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {qjmLogoUrl && (
                    <button
                      type="button"
                      onClick={() => void handleClearQjmAsset('logo')}
                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-rose-600 dark:text-rose-300 border border-rose-500/30 hover:bg-rose-500/10 cursor-pointer"
                    >
                      <X className="w-3 h-3" /> Clear logo
                    </button>
                  )}

                  <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#d6d0c4] dark:border-white/10 bg-[#fbfaf7] dark:bg-[#131922] hover:border-emerald-500 cursor-pointer">
                    <Upload className="w-3 h-3" />
                    {qjmBgUrl ? 'Replace menu bg (PNG/GIF/Video)' : 'Upload menu bg (PNG/GIF/Video)'}
                    <input
                      type="file"
                      accept="image/gif,image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime,video/ogg,.mp4,.webm,.mov,.m4v,.ogv"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleUploadQjmAsset('menu-bg', f);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {qjmBgUrl && (
                    <button
                      type="button"
                      onClick={() => void handleClearQjmAsset('menu-bg')}
                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-rose-600 dark:text-rose-300 border border-rose-500/30 hover:bg-rose-500/10 cursor-pointer"
                    >
                      <X className="w-3 h-3" /> Clear bg
                    </button>
                  )}

                  <label className="inline-flex items-center gap-1.5 ml-auto text-[11px] text-[#586058] dark:text-[#8b98a9]">
                    Menu tint
                    <input
                      type="color"
                      value={qjmMenuTint || '#12061e'}
                      onChange={(e) => setQjmMenuTint(e.target.value)}
                      className="w-6 h-6 rounded border border-white/10 cursor-pointer bg-transparent"
                    />
                    {qjmMenuTint && (
                      <button
                        type="button"
                        onClick={() => setQjmMenuTint('')}
                        className="text-[10px] underline cursor-pointer"
                      >
                        clear
                      </button>
                    )}
                  </label>
                </div>
              </div>

              {qjmIncludePw && (
                <label className="block max-w-xs">
                  <span className="text-xs text-[#586058] dark:text-[#8b98a9]">Embedded password</span>
                  <input
                    type="password"
                    value={qjmPassword}
                    onChange={(e) => setQjmPassword(e.target.value)}
                    placeholder="Server password"
                    className="mt-1 w-full px-3 py-2 text-xs font-mono rounded-lg border border-[#d6d0c4] dark:border-white/10 bg-[#f3f1ec] dark:bg-[#0d1117]"
                  />
                </label>
              )}

              {qjmError && (
                <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200 break-words">
                  {qjmError}
                </div>
              )}

              {(qjmStatus.needsRestart || qjmStatus.pendingBuild) && qjmStatus.tmodExists && (
                <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {qjmStatus.pendingBuild
                        ? <><strong>v{qjmStatus.config.version}</strong> is built &amp; staged. Restart <strong>{server.name}</strong> to swap it in and push to players.</>
                        : <>Restart <strong>{server.name}</strong> to load v{qjmStatus.config.version} and push it to players on rejoin.</>}
                    </span>
                  </span>
                  {qjmStatus.serverRunning && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await apiFetch(`/api/servers/${server.id}/power`, {
                            method: 'POST',
                            body: JSON.stringify({ action: 'restart' }),
                          });
                          onNotify(`Restarting ${server.name} to apply QuickJoinServer v${qjmStatus.config.version}...`);
                          await onRefreshServer();
                        } catch (err: any) {
                          onNotify(err.message, 'error');
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-500 text-white font-medium cursor-pointer shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Restart now
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={qjmBusy || !qjmHost.trim()}
                  onClick={() => handleQjmSave(true, true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-600 dark:bg-emerald-600 dark:hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
                >
                  {qjmBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Hammer className="w-3.5 h-3.5" />}
                  {qjmStatus.tmodExists ? 'Rebuild & bump version' : 'Build & enable mod'}
                </button>
                {qjmStatus.tmodExists && (
                  <span className="text-[11px] font-mono text-[#586058] dark:text-[#8b98a9]">
                    {qjmStatus.enabledInJson ? 'Active in enabled.json' : 'Disabled in enabled.json'} · v{qjmStatus.config.version}
                  </span>
                )}
              </div>
            </div>

            {/* Visual 16:9 Interactive Menu Position Picker & Live Preview */}
            <div className="lg:col-span-2 flex flex-col justify-center rounded-xl border border-white/10 bg-[#0b1019] p-4 space-y-3">
              <div className="flex items-center justify-between text-[11px] font-mono text-slate-400">
                <span>Click a spot to place the button</span>
                <span className="text-emerald-400">{POS_OPTIONS.find((p) => p.id === qjmPos)?.label}</span>
              </div>
              <div
                className="relative w-full aspect-video rounded-lg overflow-hidden border border-white/15 select-none"
                style={{
                  background: 'linear-gradient(180deg, #1b1734 0%, #4b2b4a 52%, #1d2629 100%)',
                }}
              >
                {qjmBgUrl && (
                  qjmBgUrl.startsWith('data:video/') ? (
                    <video
                      src={qjmBgUrl}
                      autoPlay
                      loop
                      muted
                      playsInline
                      className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                    />
                  ) : (
                    <img
                      src={qjmBgUrl}
                      alt=""
                      decoding="async"
                      className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                    />
                  )
                )}
                {qjmMenuTint && (
                  <div
                    className="absolute inset-0 pointer-events-none"
                    style={{ backgroundColor: qjmMenuTint, opacity: 0.45 }}
                  />
                )}

                {/* Mock Logo Area */}
                <div className="absolute top-[5%] left-1/2 -translate-x-1/2 text-center pointer-events-none max-w-[75%]">
                  {qjmLogoUrl ? (
                    <img
                      src={qjmLogoUrl}
                      alt="Logo preview"
                      className="max-h-16 mx-auto object-contain"
                    />
                  ) : qjmLogoText.trim() ? (
                    <div className="text-sm font-display font-bold text-amber-200 whitespace-nowrap drop-shadow">
                      {qjmLogoText.trim()}
                    </div>
                  ) : (
                    <div className="text-[11px] font-display font-bold tracking-wider text-white/45">TERRARIA</div>
                  )}
                </div>

                {/* Mock Menu Column */}
                <div className="absolute top-[36%] left-1/2 -translate-x-1/2 flex flex-col items-center gap-0.5 text-[7px] text-white/45 pointer-events-none">
                  <span>Single Player</span>
                  <span>Multiplayer</span>
                  <span>Workshop</span>
                  <span>Settings</span>
                  <span>Exit</span>
                </div>

                {/* 8 Clickable Snap Positions */}
                {POS_OPTIONS.map((opt) => {
                  const selected = qjmPos === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      title={opt.label}
                      onClick={() => setQjmPos(opt.id)}
                      style={opt.style}
                      className={`absolute transition-all cursor-pointer ${
                        selected
                          ? 'z-10 px-2 py-1 text-center'
                          : 'w-4 h-4 rounded-sm border border-white/35 bg-white/10 hover:bg-emerald-400/40 hover:border-emerald-300'
                      }`}
                    >
                      {selected && (
                        <div
                          className="relative px-2 py-1 text-center whitespace-nowrap"
                          style={{
                            background: 'linear-gradient(180deg, rgba(16,48,42,0.96) 0%, rgba(7,16,24,0.98) 100%)',
                            border: '2px solid #ffd048',
                            boxShadow:
                              '0 0 10px rgba(255,208,72,0.45), 0 0 16px rgba(138,56,255,0.35)',
                          }}
                        >
                          <div className="font-display text-[8px] font-bold tracking-wide text-amber-200">
                            {qjmLabel.trim() || 'JOIN SERVER'}
                          </div>
                          {qjmShowAddr && (
                            <div className="text-[6px] font-mono text-emerald-300 truncate max-w-[90px]">
                              {qjmHost.trim() || 'server.ply.gg'}
                            </div>
                          )}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500 text-center">
                Clicking in-game unleashes a spreading <span className="text-purple-300">Corruption + RGB glitch</span> rift takeover{qjmAutoSelect ? ', auto-picks your first character,' : ''} and connects immediately.
              </p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
