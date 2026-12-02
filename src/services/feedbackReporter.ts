import { DEFAULT_GITHUB_REPO, FEEDBACK_WEBHOOK_URL } from '../../site.config.ts';
import {
  addDebugLog,
  buildDiagnosticReport,
  collectEnvironmentTelemetry,
  getDebugLogs,
  type DebugLogEntry,
  type DiagnosticSnapshotInput,
  type EnvironmentTelemetry,
  type FeedbackCategory,
} from '../utils/debugLogger.ts';
import type { FeedbackScreenshot } from '../utils/screenshotCapture.ts';

export interface FeedbackSubmissionPayload {
  id: string;
  createdAt: string;
  trigger: 'manual' | 'auto-fatal';
  category: FeedbackCategory;
  title: string;
  labels: string[];
  userComment: string;
  markdownBody: string;
  targetRepo?: string;
  environment: EnvironmentTelemetry;
  snapshot: {
    phase: string;
    mode: string;
    questionFormat: string;
    roundNumber: number;
    selectedGuess: string | null;
    correctCode: string | null;
    loadingError: string | null;
    coordinates: { lat: number; lng: number; elevation: number } | null;
    monthlyTempC: number[] | null;
    monthlyPrecipMm: number[] | null;
    reasonSteps: string[] | null;
    bufferedCount: number;
    errorLogs: DebugLogEntry[];
  };
  screenshots?: FeedbackScreenshot[];
}

export interface StoredFeedbackRecord {
  payload: FeedbackSubmissionPayload;
  status: 'sent' | 'queued';
  sentAt?: string;
  deliveryChannel?: string;
}

const OUTBOX_STORAGE_KEY = 'koppen_guessr_feedback_outbox_v1';
const MAX_OUTBOX_ITEMS = 20;
const recentAutoErrorSignatures = new Map<string, number>();
const AUTO_ERROR_COOLDOWN_MS = 30_000;

const CATEGORY_TAG_MAP: Record<FeedbackCategory, { prefix: string; label: string }> = {
  error: { prefix: '不具合報告', label: 'bug' },
  'climate-mismatch': { prefix: '気候判定・地図', label: 'climate-data' },
  performance: { prefix: '通信・速度', label: 'performance' },
  other: { prefix: 'フィードバック', label: 'feedback' },
};

export function loadFeedbackOutbox(): StoredFeedbackRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(OUTBOX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as StoredFeedbackRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveFeedbackOutbox(records: StoredFeedbackRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      OUTBOX_STORAGE_KEY,
      JSON.stringify(records.slice(0, MAX_OUTBOX_ITEMS))
    );
  } catch {
    // Ignore quota errors
  }
}

export function clearFeedbackOutbox(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(OUTBOX_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

export function createFeedbackPayload(
  input: DiagnosticSnapshotInput,
  options?: {
    trigger?: 'manual' | 'auto-fatal';
    category?: FeedbackCategory;
    fatalErrorSummary?: string;
    screenshots?: FeedbackScreenshot[];
  }
): FeedbackSubmissionPayload {
  const trigger = options?.trigger ?? input.trigger ?? 'manual';
  const category: FeedbackCategory =
    options?.category ?? input.category ?? (trigger === 'auto-fatal' ? 'error' : 'other');
  const userComment = (input.userNote ?? '').trim();
  const loc = input.activeReveal?.location ?? input.currentLocation;
  const codeLabel = loc?.climate.climateCode ?? '地点未確定';
  const coordLabel = loc ? `(${loc.lat.toFixed(2)}, ${loc.lng.toFixed(2)})` : '';

  const tagInfo = CATEGORY_TAG_MAP[category];
  const shortComment = userComment
    ? userComment.replace(/\s+/g, ' ').slice(0, 48)
    : options?.fatalErrorSummary
      ? options.fatalErrorSummary.replace(/\s+/g, ' ').slice(0, 56)
      : input.loadingError
        ? input.loadingError.slice(0, 56)
        : `${input.phase} / Round ${input.currentRoundNumber}`;

  const locBadge = coordLabel ? `${codeLabel} ${coordLabel}` : codeLabel;
  const title =
    trigger === 'auto-fatal'
      ? `[Auto-Error] ${shortComment} [${locBadge}]`.trim()
      : `[${tagInfo.prefix}] ${shortComment} [${locBadge}]`.trim();

  const labels = [
    trigger === 'auto-fatal' ? 'auto-error' : 'user-feedback',
    tagInfo.label,
    input.questionFormat,
  ];

  const markdownBody = buildDiagnosticReport({
    ...input,
    category,
    trigger,
    fatalErrorSummary: options?.fatalErrorSummary ?? input.fatalErrorSummary,
  });

  const logs = getDebugLogs();
  const errorLogs = logs.filter((l) => l.level === 'error' || l.level === 'warn').slice(0, 25);

  return {
    id: `fb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: new Date().toISOString(),
    trigger,
    category,
    title,
    labels,
    userComment,
    markdownBody,
    targetRepo: DEFAULT_GITHUB_REPO || undefined,
    environment: collectEnvironmentTelemetry(),
    snapshot: {
      phase: input.phase,
      mode: input.mode,
      questionFormat: input.questionFormat,
      roundNumber: input.currentRoundNumber,
      selectedGuess: input.selectedGuess,
      correctCode: loc?.climate.climateCode ?? null,
      loadingError: input.loadingError,
      coordinates: loc
        ? {
            lat: loc.lat,
            lng: loc.lng,
            elevation: loc.climate.elevation,
          }
        : null,
      monthlyTempC: loc ? loc.climate.monthlyTempC : null,
      monthlyPrecipMm: loc ? loc.climate.monthlyPrecipMm : null,
      reasonSteps: loc ? loc.climate.reasonSteps : null,
      bufferedCount: input.bufferedLocations.length,
      errorLogs,
    },
    screenshots: options?.screenshots && options.screenshots.length > 0 ? options.screenshots : undefined,
  };
}

async function postToEndpoint(
  url: string,
  payload: FeedbackSubmissionPayload
): Promise<{ ok: boolean; channel?: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
      keepalive: true,
    });
    if (!res.ok) {
      return { ok: false };
    }
    const data = (await res.json().catch(() => ({}))) as { channel?: string };
    return { ok: true, channel: data.channel || url };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timeout);
  }
}

async function postToConfiguredWebhook(payload: FeedbackSubmissionPayload): Promise<boolean> {
  const webhookUrl =
    (import.meta.env?.VITE_FEEDBACK_WEBHOOK_URL as string | undefined) || FEEDBACK_WEBHOOK_URL;
  if (!webhookUrl || !webhookUrl.trim()) return false;

  const trimmed = webhookUrl.trim();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6500);
  try {
    // Automatically format for Discord webhooks if a Discord webhook URL is provided
    const isDiscord = trimmed.includes('discord.com/api/webhooks');
    const body = isDiscord
      ? JSON.stringify({
          username: 'Köppen Guessr Telemetry',
          content: `**${payload.title}**\n\`\`\`markdown\n${payload.markdownBody.slice(0, 1800)}\n\`\`\``,
        })
      : JSON.stringify(payload);

    const res = await fetch(trimmed, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: controller.signal,
      keepalive: true,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Submits a feedback or automatic fatal-error report in the background.
 * Never exposes GitHub Issues or internal endpoints to the player.
 */
export async function submitFeedbackReport(
  payload: FeedbackSubmissionPayload
): Promise<{ delivered: boolean; record: StoredFeedbackRecord }> {
  const baseUrl = import.meta.env?.BASE_URL ?? '/';
  const candidateEndpoints = Array.from(
    new Set([`${baseUrl}api/feedback`, '/api/feedback', '/climateGuessr/api/feedback'])
  );

  let delivered = false;
  let deliveryChannel = 'local-outbox';

  for (const endpoint of candidateEndpoints) {
    const result = await postToEndpoint(endpoint, payload);
    if (result.ok) {
      delivered = true;
      deliveryChannel = result.channel || endpoint;
      break;
    }
  }

  if (!delivered) {
    const webhookOk = await postToConfiguredWebhook(payload);
    if (webhookOk) {
      delivered = true;
      deliveryChannel = 'webhook';
    }
  }

  // Avoid filling localStorage 5MB quota with base64 images once delivered
  const storedPayload: FeedbackSubmissionPayload =
    delivered && payload.screenshots
      ? {
          ...payload,
          screenshots: payload.screenshots.map((s) => ({
            ...s,
            dataUrl: '[sent]',
          })),
        }
      : payload;

  const record: StoredFeedbackRecord = {
    payload: storedPayload,
    status: delivered ? 'sent' : 'queued',
    sentAt: delivered ? new Date().toISOString() : undefined,
    deliveryChannel,
  };

  const existing = loadFeedbackOutbox().filter((r) => r.payload.id !== payload.id);
  saveFeedbackOutbox([record, ...existing]);

  addDebugLog(
    'info',
    'feedback',
    `フィードバックレポートを${delivered ? '送信完了' : 'ローカルキューに保存'} (${payload.trigger})`,
    { detail: `${payload.title} -> ${deliveryChannel}` }
  );

  return { delivered, record };
}

/**
 * Automatically captures and dispatches a fatal error report in the background,
 * deduplicated within a 30-second window per error message so continuous retries don't spam.
 */
export async function reportFatalErrorAutomatically(
  errorSummary: string,
  snapshotInput: DiagnosticSnapshotInput
): Promise<StoredFeedbackRecord | null> {
  const sig = `${errorSummary.slice(0, 80)}_${snapshotInput.currentLocation?.id ?? snapshotInput.phase}`;
  const lastSent = recentAutoErrorSignatures.get(sig) ?? 0;
  if (Date.now() - lastSent < AUTO_ERROR_COOLDOWN_MS) {
    return null;
  }
  recentAutoErrorSignatures.set(sig, Date.now());

  const payload = createFeedbackPayload(snapshotInput, {
    trigger: 'auto-fatal',
    category: 'error',
    fatalErrorSummary: errorSummary,
  });

  const { record } = await submitFeedbackReport(payload);
  return record;
}

/**
 * Retries any queued feedback reports from previous sessions (e.g. if a crash occurred while offline).
 */
export async function flushQueuedFeedbackReports(): Promise<void> {
  const outbox = loadFeedbackOutbox();
  const queued = outbox.filter((item) => item.status === 'queued');
  if (queued.length === 0) return;

  for (const item of queued.slice(0, 3)) {
    await submitFeedbackReport(item.payload);
  }
}
