import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import {
  CURRENT_APP_VERSION,
  getVisibleReleaseNotes,
  type AppVersionManifest,
  type ReleaseNoteEntry,
} from '../data/changelog.ts';

declare const __APP_VERSION_MANIFEST__: AppVersionManifest | undefined;

const SEEN_RELEASE_STORAGE_KEY = 'koppen_guessr_seen_release_v1';
const POLL_INTERVAL_MS = 45_000;

function isValidVisibleRelease(rel: ReleaseNoteEntry | null | undefined): rel is ReleaseNoteEntry {
  return Boolean(
    rel &&
      !rel.silent &&
      typeof rel.version === 'string' &&
      rel.version.trim().length > 0 &&
      typeof rel.title === 'string' &&
      rel.title.trim().length > 0 &&
      Array.isArray(rel.highlights) &&
      rel.highlights.some((h) => typeof h === 'string' && h.trim().length > 0)
  );
}

export function getBundledVersionManifest(): AppVersionManifest {
  if (typeof __APP_VERSION_MANIFEST__ !== 'undefined' && __APP_VERSION_MANIFEST__) {
    return __APP_VERSION_MANIFEST__;
  }
  const visible = getVisibleReleaseNotes();
  return {
    version: visible[0]?.version ?? CURRENT_APP_VERSION,
    latestRelease: visible[0] ?? null,
    releases: visible,
  };
}

export async function fetchRemoteVersionManifest(): Promise<AppVersionManifest | null> {
  const baseUrl = import.meta.env?.BASE_URL ?? '/';
  const candidates = Array.from(
    new Set([`${baseUrl}version.json`, '/version.json', '/climateGuessr/version.json'])
  );

  for (const url of candidates) {
    try {
      const res = await fetch(`${url}?t=${Date.now()}`, {
        cache: 'no-store',
        headers: {
          Pragma: 'no-cache',
          'Cache-Control': 'no-cache',
        },
      });
      if (!res.ok) continue;
      const data = (await res.json()) as AppVersionManifest;
      if (data && typeof data.version === 'string') {
        return data;
      }
    } catch {
      // Ignore transient network errors during background polling
    }
  }
  return null;
}

interface UpdateNotificationModalProps {
  manualOpen: boolean;
  onCloseManual: () => void;
}

export function UpdateNotificationModal({
  manualOpen,
  onCloseManual,
}: UpdateNotificationModalProps) {
  const [bundledManifest] = useState<AppVersionManifest>(() => getBundledVersionManifest());
  const [remoteManifest, setRemoteManifest] = useState<AppVersionManifest | null>(null);

  const [hasUnseenLocalRelease, setHasUnseenLocalRelease] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const latest = getBundledVersionManifest().latestRelease;
    // If there is no user-facing release content (silent or empty), never show popup
    if (!isValidVisibleRelease(latest)) {
      return false;
    }

    try {
      const seenVersion = window.localStorage.getItem(SEEN_RELEASE_STORAGE_KEY);
      if (!seenVersion) {
        const isExistingPlayer = Boolean(
          window.localStorage.getItem('koppen_guessr_best_records_v1') ||
            window.localStorage.getItem('koppen_guessr_preferences_v1') ||
            window.localStorage.getItem('koppen_guessr_recent_history_v1')
        );
        if (isExistingPlayer) {
          return true;
        }
        window.localStorage.setItem(SEEN_RELEASE_STORAGE_KEY, latest.version);
        return false;
      }
      return seenVersion !== latest.version;
    } catch {
      return false;
    }
  });

  const [dismissedRemoteVersion, setDismissedRemoteVersion] = useState<string | null>(null);
  const [showPastHistory, setShowPastHistory] = useState<boolean>(false);

  // Only trigger a live update popup if the remote deploy introduced a NEW user-facing release version with valid content
  const remoteRelease = remoteManifest?.latestRelease;
  const isLiveRemoteReleaseDetected =
    isValidVisibleRelease(remoteRelease) &&
    remoteRelease.version !== bundledManifest.version;

  const isRemotePopupVisible =
    isLiveRemoteReleaseDetected &&
    remoteRelease !== null &&
    dismissedRemoteVersion !== remoteRelease?.version;

  const activeManifest =
    isLiveRemoteReleaseDetected && remoteManifest ? remoteManifest : bundledManifest;
  const latestRelease = activeManifest.latestRelease;
  const pastReleases = (activeManifest.releases ?? getVisibleReleaseNotes()).slice(1);

  // If latestRelease has no user-facing content, never auto-open the popup
  const canShowPopup =
    isValidVisibleRelease(latestRelease) &&
    (manualOpen || hasUnseenLocalRelease || isRemotePopupVisible);

  const checkForUpdate = useCallback(async () => {
    const latest = await fetchRemoteVersionManifest();
    if (latest) {
      setRemoteManifest(latest);
    }
  }, []);

  // Poll version.json periodically and on tab focus so new user-facing releases pop up without leaving the current screen
  useEffect(() => {
    void checkForUpdate();

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkForUpdate();
      }
    }, POLL_INTERVAL_MS);

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdate();
      }
    };

    window.addEventListener('focus', onVisibilityOrFocus);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onVisibilityOrFocus);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
    };
  }, [checkForUpdate]);

  const markVersionSeen = useCallback((ver: string) => {
    try {
      window.localStorage.setItem(SEEN_RELEASE_STORAGE_KEY, ver);
    } catch {
      // Ignore storage error
    }
  }, []);

  const handleDismiss = useCallback(() => {
    if (isLiveRemoteReleaseDetected && remoteRelease) {
      setDismissedRemoteVersion(remoteRelease.version);
    }
    if (hasUnseenLocalRelease && bundledManifest.latestRelease) {
      markVersionSeen(bundledManifest.latestRelease.version);
      setHasUnseenLocalRelease(false);
    }
    if (manualOpen) {
      onCloseManual();
    }
  }, [
    isLiveRemoteReleaseDetected,
    remoteRelease,
    hasUnseenLocalRelease,
    bundledManifest.latestRelease,
    markVersionSeen,
    manualOpen,
    onCloseManual,
  ]);

  const handleApplyRemoteUpdateNow = useCallback(() => {
    if (remoteRelease) {
      markVersionSeen(remoteRelease.version);
    }
    // Reload in-place; App.tsx automatically restores the active round, score, and game state from localStorage
    window.location.reload();
  }, [remoteRelease, markVersionSeen]);

  if (!canShowPopup || !latestRelease) {
    if (isLiveRemoteReleaseDetected && remoteRelease) {
      return (
        <div
          data-feedback-modal="true"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 pointer-events-auto"
        >
          <button
            type="button"
            onClick={() => setDismissedRemoteVersion(null)}
            className="px-4 py-2 rounded-full bg-emerald-500/95 hover:bg-emerald-400 text-slate-950 text-xs font-bold shadow-xl inline-flex items-center gap-2 transition-all cursor-pointer animate-bounce"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>新しいアップデート (v{remoteRelease.version}) のお知らせを見る</span>
          </button>
        </div>
      );
    }
    return null;
  }

  return (
    <div
      data-feedback-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/80 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-notification-title"
    >
      <div className="w-full max-w-lg max-h-[calc(100dvh-1.5rem)] bg-[#0F172A] border border-emerald-400/35 rounded-2xl shadow-2xl overflow-hidden flex flex-col text-slate-100">
        {/* Header */}
        <div className="shrink-0 px-5 py-4 border-b border-white/10 bg-gradient-to-r from-emerald-500/15 via-sky-500/10 to-transparent flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-emerald-300" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2
                  id="update-notification-title"
                  className="text-base sm:text-lg font-bold text-white truncate"
                  style={{ fontFamily: 'var(--font-display)' }}
                >
                  {isLiveRemoteReleaseDetected
                    ? '新しいアップデートのお知らせ'
                    : 'アップデート・更新内容'}
                </h2>
                <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 font-mono text-[11px] font-semibold shrink-0">
                  v{latestRelease.version}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">
                {isLiveRemoteReleaseDetected
                  ? '現在のプレイ進行状況を保ったままアップデート内容を確認できます'
                  : `公開日: ${latestRelease.date}`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleDismiss}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            aria-label="閉じる"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          {/* Latest Release Card */}
          <div className="rounded-xl bg-slate-900/90 border border-emerald-400/30 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {latestRelease.badge && (
                  <span className="px-2 py-0.5 rounded bg-emerald-500 text-slate-950 text-[10px] font-bold">
                    {latestRelease.badge}
                  </span>
                )}
                <span className="text-xs font-mono text-slate-400">{latestRelease.date}</span>
              </div>
            </div>

            <h3 className="text-sm sm:text-base font-bold text-white leading-snug">
              {latestRelease.title}
            </h3>

            <ul className="space-y-2 text-xs sm:text-sm text-slate-200 leading-relaxed">
              {latestRelease.highlights.map((item, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 mt-2 shrink-0" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          {/* Collapsible Past Release History */}
          {pastReleases.length > 0 && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setShowPastHistory((v) => !v)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900/60 hover:bg-slate-900 border border-white/10 text-xs font-semibold text-slate-300 flex items-center justify-between transition-colors cursor-pointer"
              >
                <span>過去のアップデート履歴 ({pastReleases.length}件)</span>
                {showPastHistory ? (
                  <ChevronUp className="w-4 h-4 text-slate-400" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400" aria-hidden="true" />
                )}
              </button>

              {showPastHistory && (
                <div className="space-y-2.5 pt-1">
                  {pastReleases.map((rel) => (
                    <div
                      key={rel.version}
                      className="rounded-xl bg-slate-950/70 border border-white/8 p-3.5 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-emerald-300">
                            v{rel.version}
                          </span>
                          {rel.badge && (
                            <span className="px-1.5 py-0.5 rounded bg-white/10 text-slate-300 text-[10px]">
                              {rel.badge}
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] font-mono text-slate-500">{rel.date}</span>
                      </div>
                      <div className="text-xs font-semibold text-slate-200">{rel.title}</div>
                      <ul className="space-y-1 text-[11px] text-slate-400 leading-relaxed">
                        {rel.highlights.map((h, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <span className="text-slate-500">•</span>
                            <span>{h}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="shrink-0 px-5 py-3.5 border-t border-white/10 bg-[#0B1224]/95 flex flex-wrap items-center justify-end gap-2.5">
          {isLiveRemoteReleaseDetected ? (
            <>
              <button
                type="button"
                onClick={handleDismiss}
                className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs sm:text-sm font-medium transition-colors cursor-pointer"
              >
                今の画面のまま続ける
              </button>
              <button
                type="button"
                onClick={handleApplyRemoteUpdateNow}
                className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                <span>進行状況を保って最新版を反映</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={handleDismiss}
              className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Check className="w-4 h-4" aria-hidden="true" />
              <span>確認して今の画面へ戻る</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
