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
const JPEG_QUALITY = 0.82;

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

    // Fill dark slate backdrop in case source image has transparency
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

function lonLatToTileXY(lng: number, lat: number, zoom: number): { x: number; y: number; fx: number; fy: number } {
  const n = Math.pow(2, zoom);
  const clampedLat = Math.max(-85, Math.min(85, lat));
  const latRad = (clampedLat * Math.PI) / 180;
  const rawX = ((lng + 180) / 360) * n;
  const rawY = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return {
    x: Math.floor(rawX),
    y: Math.floor(rawY),
    fx: rawX - Math.floor(rawX),
    fy: rawY - Math.floor(rawY),
  };
}

async function loadCrossOriginImage(url: string, timeoutMs = 2800): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => {
      img.src = '';
      resolve(null);
    }, timeoutMs);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

/**
 * Generates a high-resolution (1200x675) visual capture of the current game state,
 * including any active SVG chart/map on screen, live map tile snapshot around the pin,
 * 12-month Climograph (temperature curve + precipitation bars), and Köppen classification details.
 * Works reliably on iPad/iOS, Android, and desktop without browser screen-share permission dialogs.
 */
export async function captureCurrentGameScreen(
  snapshot: DiagnosticSnapshotInput
): Promise<FeedbackScreenshot> {
  const width = 1200;
  const height = 675;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('画面キャプチャ用のCanvas作成に失敗しました。');
  }

  // Background gradient
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, '#0B1120');
  bgGrad.addColorStop(1, '#0F172A');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle grid lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
  ctx.lineWidth = 1;
  for (let x = 0; x < width; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = 0; y < height; y += 40) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  const loc = snapshot.activeReveal?.location ?? snapshot.currentLocation;

  // Header bar
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(0, 0, width, 68);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.beginPath();
  ctx.moveTo(0, 68);
  ctx.lineTo(width, 68);
  ctx.stroke();

  ctx.fillStyle = '#10B981';
  ctx.font = 'bold 22px Outfit, sans-serif';
  ctx.fillText('Köppen Guessr', 28, 42);

  ctx.fillStyle = '#E2E8F0';
  ctx.font = '600 16px "Noto Sans JP", sans-serif';
  ctx.fillText(
    `Phase: ${snapshot.phase}  |  Mode: ${snapshot.mode} (${snapshot.questionFormat})  |  Round #${snapshot.currentRoundNumber}`,
    215,
    41
  );

  ctx.fillStyle = '#94A3B8';
  ctx.font = '13px "IBM Plex Mono", monospace';
  ctx.fillText(new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC', width - 220, 41);

  if (!loc) {
    ctx.fillStyle = '#94A3B8';
    ctx.font = '18px "Noto Sans JP", sans-serif';
    ctx.fillText('現在アクティブな出題地点はありません（タイトル画面または集計画面）', 48, 160);
    if (snapshot.loadingError) {
      ctx.fillStyle = '#FDA4AF';
      ctx.font = 'bold 16px "Noto Sans JP", sans-serif';
      ctx.fillText(`読み込みエラー: ${snapshot.loadingError}`, 48, 210);
    }
  } else {
    const code = loc.climate.climateCode;
    const info = KOPPEN_CLASSES[code];
    const group = getGroupForCode(code);
    const resolvedPlace = snapshot.activeReveal?.resolvedPlace;
    const placeName =
      resolvedPlace?.formattedAddress ||
      [resolvedPlace?.placeName, resolvedPlace?.countryName].filter(Boolean).join(', ') ||
      '出題地点';

    // Left Card: Map & Location Telemetry (x=28, y=90, w=540, h=555)
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(28, 90, 540, 555, 16);
    ctx.fill();
    ctx.stroke();

    // Correct & Guess badges
    ctx.fillStyle = group.swatchHex;
    ctx.beginPath();
    ctx.roundRect(48, 112, 76, 44, 10);
    ctx.fill();

    ctx.fillStyle = '#0B1120';
    ctx.font = 'bold 24px Outfit, sans-serif';
    ctx.fillText(code, 64, 142);

    ctx.fillStyle = '#F8FAFC';
    ctx.font = 'bold 20px "Noto Sans JP", sans-serif';
    ctx.fillText(`${info.nameJa}（${group.nameJa}）`, 138, 134);

    ctx.fillStyle = '#94A3B8';
    ctx.font = '13px "IBM Plex Mono", monospace';
    const guessText = snapshot.selectedGuess
      ? `選択回答: ${snapshot.selectedGuess} (${KOPPEN_CLASSES[snapshot.selectedGuess].shortNameJa})`
      : '選択回答: 未選択';
    ctx.fillText(
      `座標: (${loc.lat.toFixed(4)}, ${loc.lng.toFixed(4)}) / 標高: ${Math.round(loc.climate.elevation)}m / ${guessText}`,
      138,
      155
    );

    ctx.fillStyle = '#CBD5E1';
    ctx.font = '14px "Noto Sans JP", sans-serif';
    ctx.fillText(`地名: ${placeName.slice(0, 42)}`, 48, 184);

    // Fetch 2x2 OpenStreetMap / Esri map tiles around the location so the actual map context is visible
    const mapBoxX = 48;
    const mapBoxY = 200;
    const mapBoxW = 500;
    const mapBoxH = 260;

    ctx.fillStyle = '#09101E';
    ctx.beginPath();
    ctx.roundRect(mapBoxX, mapBoxY, mapBoxW, mapBoxH, 12);
    ctx.fill();

    const zoom = snapshot.phase === 'REVEAL' ? 5 : 9;
    const centerTile = lonLatToTileXY(loc.lng, loc.lat, zoom);
    const tileUrlBase =
      snapshot.questionFormat === 'satellite' && snapshot.phase === 'PLAYING'
        ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile'
        : 'https://tile.openstreetmap.org';

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(mapBoxX, mapBoxY, mapBoxW, mapBoxH, 12);
    ctx.clip();

    const centerPxX = mapBoxX + mapBoxW / 2;
    const centerPxY = mapBoxY + mapBoxH / 2;
    const tileOffsets = [-1, 0, 1];
    const tileJobs: Array<Promise<void>> = [];

    for (const dx of tileOffsets) {
      for (const dy of tileOffsets) {
        const tx = ((centerTile.x + dx) % Math.pow(2, zoom) + Math.pow(2, zoom)) % Math.pow(2, zoom);
        const ty = centerTile.y + dy;
        if (ty < 0 || ty >= Math.pow(2, zoom)) continue;
        const url =
          tileUrlBase.includes('arcgisonline')
            ? `${tileUrlBase}/${zoom}/${ty}/${tx}`
            : `${tileUrlBase}/${zoom}/${tx}/${ty}.png`;
        const drawX = Math.round(centerPxX - centerTile.fx * 256 + dx * 256);
        const drawY = Math.round(centerPxY - centerTile.fy * 256 + dy * 256);
        tileJobs.push(
          loadCrossOriginImage(url).then((tileImg) => {
            if (tileImg) {
              ctx.drawImage(tileImg, drawX, drawY, 256, 256);
            }
          })
        );
      }
    }
    await Promise.all(tileJobs);

    // Draw target pin at center of mapBox
    ctx.fillStyle = group.swatchHex;
    ctx.strokeStyle = '#0B1120';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(centerPxX, centerPxY, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();

    // Classification steps list under the map
    ctx.fillStyle = '#94A3B8';
    ctx.font = 'bold 13px "Noto Sans JP", sans-serif';
    ctx.fillText('ケッペン判定ステップ:', 48, 486);

    loc.climate.reasonSteps.slice(0, 4).forEach((step, idx) => {
      ctx.fillStyle = '#E2E8F0';
      ctx.font = '12.5px "Noto Sans JP", sans-serif';
      ctx.fillText(`${idx + 1}. ${step.slice(0, 52)}`, 48, 510 + idx * 24);
    });

    // Right Card: 12-Month Climograph & Monthly Values (x=592, y=90, w=580, h=555)
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(592, 90, 580, 555, 16);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#F8FAFC';
    ctx.font = 'bold 18px "Noto Sans JP", sans-serif';
    ctx.fillText('月別気温・降水量（雨温図 / 実測データ）', 616, 126);

    ctx.fillStyle = '#94A3B8';
    ctx.font = '13px "IBM Plex Mono", monospace';
    ctx.fillText(
      `年平均気温: ${loc.climate.annualMeanTemp.toFixed(1)}℃   |   年降水量: ${Math.round(loc.climate.annualPrecip)}mm`,
      616,
      150
    );

    // Draw Climograph inside (x=640, y=180, w=480, h=290)
    const chartX = 650;
    const chartY = 180;
    const chartW = 465;
    const chartH = 280;

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    ctx.lineWidth = 1;
    ctx.strokeRect(chartX, chartY, chartW, chartH);

    const temps = loc.climate.monthlyTempC;
    const precips = loc.climate.monthlyPrecipMm;
    const maxP = Math.max(400, ...precips.map((p) => Math.ceil(p / 100) * 100));
    const minT = -30;
    const maxT = 40;

    // Horizontal grid lines
    for (let i = 0; i <= 4; i++) {
      const gy = chartY + (chartH * i) / 4;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
      ctx.beginPath();
      ctx.moveTo(chartX, gy);
      ctx.lineTo(chartX + chartW, gy);
      ctx.stroke();

      const tLabel = Math.round(maxT - ((maxT - minT) * i) / 4);
      const pLabel = Math.round(maxP - (maxP * i) / 4);
      ctx.fillStyle = '#FB7185';
      ctx.font = '11px "IBM Plex Mono", monospace';
      ctx.fillText(`${tLabel}℃`, chartX - 36, gy + 4);

      ctx.fillStyle = '#38BDF8';
      ctx.fillText(`${pLabel}mm`, chartX + chartW + 6, gy + 4);
    }

    const colW = chartW / 12;

    // Precipitation bars
    precips.forEach((p, idx) => {
      const barH = Math.min(chartH, Math.max(2, (p / maxP) * chartH));
      const bx = chartX + idx * colW + colW * 0.22;
      const by = chartY + chartH - barH;
      ctx.fillStyle = 'rgba(56, 189, 248, 0.72)';
      ctx.fillRect(bx, by, colW * 0.56, barH);

      // Month label
      ctx.fillStyle = '#94A3B8';
      ctx.font = '11px "IBM Plex Mono", monospace';
      ctx.fillText(`${idx + 1}月`, chartX + idx * colW + 8, chartY + chartH + 18);
    });

    // Temperature line
    ctx.strokeStyle = '#FB7185';
    ctx.lineWidth = 3;
    ctx.beginPath();
    temps.forEach((t, idx) => {
      const clampedT = Math.max(minT, Math.min(maxT, t));
      const tx = chartX + idx * colW + colW * 0.5;
      const ty = chartY + chartH - ((clampedT - minT) / (maxT - minT)) * chartH;
      if (idx === 0) ctx.moveTo(tx, ty);
      else ctx.lineTo(tx, ty);
    });
    ctx.stroke();

    temps.forEach((t, idx) => {
      const clampedT = Math.max(minT, Math.min(maxT, t));
      const tx = chartX + idx * colW + colW * 0.5;
      const ty = chartY + chartH - ((clampedT - minT) / (maxT - minT)) * chartH;
      ctx.fillStyle = '#FB7185';
      ctx.beginPath();
      ctx.arc(tx, ty, 4, 0, Math.PI * 2);
      ctx.fill();
    });

    // Numeric table at bottom of right card
    ctx.fillStyle = '#94A3B8';
    ctx.font = '11px "IBM Plex Mono", monospace';
    ctx.fillText(
      `気温(℃): ${temps.map((t) => t.toFixed(1)).join(' / ')}`,
      616,
      515
    );
    ctx.fillText(
      `降水(mm): ${precips.map((p) => Math.round(p)).join(' / ')}`,
      616,
      540
    );
  }

  const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
  return {
    id: `ss_capture_${Date.now()}`,
    name: `game_capture_r${snapshot.currentRoundNumber}.jpg`,
    mimeType: 'image/jpeg',
    dataUrl,
    width,
    height,
    sizeBytes: estimateBase64Bytes(dataUrl),
    source: 'capture',
  };
}
