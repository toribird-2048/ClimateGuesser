import { domToCanvas } from 'modern-screenshot';
import { getGroupForCode, KOPPEN_CLASSES } from '../data/koppen.ts';
import type { DiagnosticSnapshotInput } from './debugLogger.ts';

export interface FeedbackScreenshot {
  id: string;
  name: string;
  mimeType: 'image/jpeg' | 'image/png';
  dataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  source: 'upload' | 'paste' | 'capture';
}

const MAX_DIMENSION = 1280;
const JPEG_QUALITY = 0.84;

function estimateBase64Bytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  return Math.round((b64.length * 3) / 4);
}

/**
 * Compresses and resizes an uploaded or pasted image File/Blob into a compact JPEG data URL
 * (max 1280px longest edge) suitable for edge function & GitHub Issue transmission.
 */
export async function compressImageFile(
  file: File | Blob,
  customName?: string,
  source: 'upload' | 'paste' | 'capture' = 'upload'
): Promise<FeedbackScreenshot> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('画像の読み込みに失敗しました。'));
      el.src = objectUrl;
    });

    const srcW = img.naturalWidth || img.width || 800;
    const srcH = img.naturalHeight || img.height || 600;
    const scale = Math.min(1, MAX_DIMENSION / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvasコンテキストの初期化に失敗しました。');
    }

    ctx.fillStyle = '#0B1120';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    const rawName =
      customName ||
      (file instanceof File && file.name ? file.name : `screenshot_${Date.now()}.jpg`);
    const safeName = rawName.replace(/\.[^.]+$/, '') + '.jpg';

    return {
      id: `ss_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: safeName,
      mimeType: 'image/jpeg',
      dataUrl,
      width: targetW,
      height: targetH,
      sizeBytes: estimateBase64Bytes(dataUrl),
      source,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Captures the actual live DOM screen as-is (excluding the feedback modal overlay itself)
 * with a single click, including Leaflet maps, Köppen overlays, SVG charts, and UI controls.
 */
export async function captureCurrentGameScreen(
  snapshot: DiagnosticSnapshotInput
): Promise<FeedbackScreenshot> {
  const modalEl = document.querySelector<HTMLElement>('[data-feedback-modal="true"]');
  const prevVisibility = modalEl?.style.visibility ?? '';

  try {
    if (modalEl) {
      modalEl.style.visibility = 'hidden';
    }

    const targetEl = document.getElementById('root') || document.body;
    const viewW = Math.max(320, window.innerWidth || document.documentElement.clientWidth || 1024);
    const viewH = Math.max(240, window.innerHeight || document.documentElement.clientHeight || 768);

    const rawCanvas = await domToCanvas(targetEl, {
      width: viewW,
      height: viewH,
      backgroundColor: '#0B1120',
      scale: Math.min(2, window.devicePixelRatio || 1),
      timeout: 4500,
      fetch: {
        requestInit: {
          mode: 'cors',
        },
        bypassingCache: false,
      },
      filter: (node) => {
        if (node instanceof HTMLElement && node.dataset.feedbackModal === 'true') {
          return false;
        }
        return true;
      },
    });

    const scale = Math.min(1, MAX_DIMENSION / Math.max(rawCanvas.width, rawCanvas.height));
    const targetW = Math.max(1, Math.round(rawCanvas.width * scale));
    const targetH = Math.max(1, Math.round(rawCanvas.height * scale));

    const outCanvas = document.createElement('canvas');
    outCanvas.width = targetW;
    outCanvas.height = targetH;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) {
      throw new Error('キャプチャ画像の変換に失敗しました。');
    }

    outCtx.fillStyle = '#0B1120';
    outCtx.fillRect(0, 0, targetW, targetH);
    outCtx.drawImage(rawCanvas, 0, 0, targetW, targetH);

    const dataUrl = outCanvas.toDataURL('image/jpeg', JPEG_QUALITY);

    return {
      id: `ss_capture_${Date.now()}`,
      name: `screen_${snapshot.phase.toLowerCase()}_r${snapshot.currentRoundNumber}.jpg`,
      mimeType: 'image/jpeg',
      dataUrl,
      width: targetW,
      height: targetH,
      sizeBytes: estimateBase64Bytes(dataUrl),
      source: 'capture',
    };
  } catch {
    // Fallback if DOM capture fails in a restricted WebView
    return renderFallbackScreenCanvas(snapshot);
  } finally {
    if (modalEl) {
      modalEl.style.visibility = prevVisibility;
    }
  }
}

function renderFallbackScreenCanvas(snapshot: DiagnosticSnapshotInput): FeedbackScreenshot {
  const width = 1200;
  const height = 675;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('画面キャプチャ用のCanvas作成に失敗しました。');
  }

  ctx.fillStyle = '#0B1120';
  ctx.fillRect(0, 0, width, height);

  const loc = snapshot.activeReveal?.location ?? snapshot.currentLocation;
  ctx.fillStyle = '#10B981';
  ctx.font = 'bold 24px Outfit, sans-serif';
  ctx.fillText(`Köppen Guessr — ${snapshot.phase} (Round #${snapshot.currentRoundNumber})`, 40, 56);

  if (loc) {
    const code = loc.climate.climateCode;
    const info = KOPPEN_CLASSES[code];
    const group = getGroupForCode(code);
    ctx.fillStyle = '#F8FAFC';
    ctx.font = 'bold 20px sans-serif';
    ctx.fillText(
      `出題: ${code} ${info.nameJa} (${group.nameJa}) / 座標: (${loc.lat.toFixed(4)}, ${loc.lng.toFixed(4)})`,
      40,
      105
    );
  }

  const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
  return {
    id: `ss_capture_${Date.now()}`,
    name: `screen_${snapshot.phase.toLowerCase()}_r${snapshot.currentRoundNumber}.jpg`,
    mimeType: 'image/jpeg',
    dataUrl,
    width,
    height,
    sizeBytes: estimateBase64Bytes(dataUrl),
    source: 'capture',
  };
}
