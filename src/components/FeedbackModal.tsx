import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ImagePlus,
  Loader2,
  MessageSquarePlus,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { KOPPEN_CLASSES } from '../data/koppen.ts';
import {
  createFeedbackPayload,
  submitFeedbackReport,
} from '../services/feedbackReporter.ts';
import {
  buildDiagnosticReport,
  getDebugLogs,
  type DiagnosticSnapshotInput,
  type FeedbackCategory,
} from '../utils/debugLogger.ts';
import {
  captureCurrentGameScreen,
  compressImageFile,
  type FeedbackScreenshot,
} from '../utils/screenshotCapture.ts';

interface FeedbackModalProps {
  snapshot: DiagnosticSnapshotInput;
  initialCategory?: FeedbackCategory;
  onClose: () => void;
}

const MAX_SCREENSHOTS = 3;

const CATEGORIES: Array<{ id: FeedbackCategory; label: string; description: string }> = [
  {
    id: 'error',
    label: 'エラー・動作不良',
    description: '画面が止まる・読み込めない・ボタンが反応しない',
  },
  {
    id: 'climate-mismatch',
    label: '気候判定・地図の違和感',
    description: '正解の気候区分やマップの表示に疑問がある',
  },
  {
    id: 'performance',
    label: '読み込み遅延',
    description: '次の問題が出るまでに時間がかかる',
  },
  {
    id: 'other',
    label: 'ご意見・その他',
    description: '改善要望やプレイした感想など',
  },
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.round(bytes / 1024)} KB`;
}

export function FeedbackModal({
  snapshot,
  initialCategory,
  onClose,
}: FeedbackModalProps) {
  const defaultCategory: FeedbackCategory =
    initialCategory ?? (snapshot.loadingError ? 'error' : 'climate-mismatch');

  const [category, setCategory] = useState<FeedbackCategory>(defaultCategory);
  const [userComment, setUserComment] = useState<string>('');
  const [screenshots, setScreenshots] = useState<FeedbackScreenshot[]>([]);
  const [previewZoomShot, setPreviewZoomShot] = useState<FeedbackScreenshot | null>(null);
  const [capturingScreen, setCapturingScreen] = useState<boolean>(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState<boolean>(false);
  const [showDetails, setShowDetails] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [submitted, setSubmitted] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeLoc = snapshot.activeReveal?.location ?? snapshot.currentLocation;
  const errorWarnCount = useMemo(
    () => getDebugLogs().filter((l) => l.level === 'error' || l.level === 'warn').length,
    []
  );

  const previewReport = useMemo(
    () =>
      buildDiagnosticReport({
        ...snapshot,
        category,
        userNote: userComment,
        trigger: 'manual',
      }),
    [snapshot, category, userComment]
  );

  const handleFilesSelected = useCallback(
    async (files: FileList | File[], source: 'upload' | 'paste' = 'upload') => {
      setImageError(null);
      const list = Array.from(files).filter((f) => f.type.startsWith('image/'));
      if (list.length === 0) return;

      const remainingSlots = MAX_SCREENSHOTS - screenshots.length;
      if (remainingSlots <= 0) {
        setImageError(`スクリーンショットは最大${MAX_SCREENSHOTS}枚まで添付できます。`);
        return;
      }

      try {
        const compressed: FeedbackScreenshot[] = [];
        for (const file of list.slice(0, remainingSlots)) {
          const shot = await compressImageFile(file, undefined, source);
          compressed.push(shot);
        }
        setScreenshots((prev) => [...prev, ...compressed].slice(0, MAX_SCREENSHOTS));
      } catch (err) {
        setImageError(
          err instanceof Error ? err.message : '画像の処理中にエラーが発生しました。'
        );
      }
    },
    [screenshots.length]
  );

  const handleCaptureCurrentScreen = useCallback(async () => {
    setImageError(null);
    if (screenshots.length >= MAX_SCREENSHOTS) {
      setImageError(`スクリーンショットは最大${MAX_SCREENSHOTS}枚まで添付できます。`);
      return;
    }

    setCapturingScreen(true);
    try {
      const captured = await captureCurrentGameScreen(snapshot);
      setScreenshots((prev) => [...prev, captured].slice(0, MAX_SCREENSHOTS));
    } catch (err) {
      setImageError(
        err instanceof Error ? err.message : '画面キャプチャの生成に失敗しました。'
      );
    } finally {
      setCapturingScreen(false);
    }
  }, [screenshots.length, snapshot]);

  const handlePaste = useCallback(
    (e: React.ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;

      const imageFiles: File[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) imageFiles.push(f);
        }
      }
      if (imageFiles.length > 0) {
        e.preventDefault();
        void handleFilesSelected(imageFiles, 'paste');
      }
    },
    [handleFilesSelected]
  );

  const handleRemoveScreenshot = useCallback((id: string) => {
    setScreenshots((prev) => prev.filter((item) => item.id !== id));
    setImageError(null);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || submitted) return;

    setSubmitting(true);
    try {
      const payload = createFeedbackPayload(
        {
          ...snapshot,
          userNote: userComment,
        },
        {
          trigger: 'manual',
          category,
          screenshots,
        }
      );
      await submitFeedbackReport(payload);
      setSubmitted(true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-feedback-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-950/84 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="feedback-modal-title"
      onPaste={handlePaste}
    >
      <div className="w-full max-w-lg max-h-[calc(100dvh-1.5rem)] bg-[#0F172A] border border-white/12 rounded-2xl shadow-2xl overflow-hidden flex flex-col text-slate-100">
        {/* Header */}
        <div className="shrink-0 px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <MessageSquarePlus className="w-5 h-5 text-emerald-400 shrink-0" aria-hidden="true" />
            <h2
              id="feedback-modal-title"
              className="text-base sm:text-lg font-bold text-white truncate"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              フィードバックを送信
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="閉じる"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {submitted ? (
          <div className="p-6 text-center space-y-4">
            <CheckCircle2
              className="w-11 h-11 text-emerald-400 mx-auto"
              aria-hidden="true"
            />
            <div className="space-y-1.5">
              <h3
                className="text-lg font-bold text-white"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                フィードバックを送信しました
              </h3>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                現在のプレイ状態・気候データ・通信ログ
                {screenshots.length > 0 ? `・スクリーンショット（${screenshots.length}枚）` : ''}
                とともに送信されました。改善へのご協力ありがとうございます。
              </p>
            </div>
            <div className="pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-6 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-sm font-semibold transition-colors cursor-pointer"
              >
                ゲームへ戻る
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
            <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
              {/* Category Selection */}
              <div className="space-y-2">
                <span className="block text-xs font-semibold text-slate-300">
                  報告の種類を選択
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {CATEGORIES.map((item) => {
                    const isSelected = category === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setCategory(item.id)}
                        className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-500/14 border-emerald-400/60 text-white'
                            : 'bg-slate-900/70 border-white/10 text-slate-300 hover:bg-slate-900 hover:border-white/20'
                        }`}
                      >
                        <div className="text-xs font-semibold">{item.label}</div>
                        <div className="text-[11px] text-slate-400 mt-0.5 leading-snug">
                          {item.description}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* User Comment Box */}
              <label className="block space-y-1.5">
                <span className="block text-xs font-semibold text-slate-300">
                  状況や気になった点（任意）
                </span>
                <textarea
                  rows={3}
                  value={userComment}
                  onChange={(e) => setUserComment(e.target.value)}
                  placeholder="例: 判定された気候区分と地図の表示が違う気がする / 読み込みが止まった など（空欄のままでも送信できます）"
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-950/90 border border-white/12 text-xs sm:text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400 resize-none"
                />
              </label>

              {/* Screenshot Attachment Section */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-300">
                    スクリーンショット添付（任意・最大{MAX_SCREENSHOTS}枚）
                  </span>
                  <span className="text-[11px] text-slate-400 font-mono">
                    {screenshots.length} / {MAX_SCREENSHOTS}
                  </span>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) {
                      void handleFilesSelected(e.target.files, 'upload');
                      e.target.value = '';
                    }
                  }}
                />

                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDraggingOver(true);
                  }}
                  onDragLeave={() => setIsDraggingOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDraggingOver(false);
                    if (e.dataTransfer.files) {
                      void handleFilesSelected(e.dataTransfer.files, 'upload');
                    }
                  }}
                  className={`rounded-xl border border-dashed p-3 transition-colors ${
                    isDraggingOver
                      ? 'border-emerald-400 bg-emerald-500/10'
                      : 'border-white/15 bg-slate-950/50'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={capturingScreen || screenshots.length >= MAX_SCREENSHOTS}
                      onClick={() => void handleCaptureCurrentScreen()}
                      className="flex-1 min-w-[165px] px-3 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-50 border border-emerald-400/40 text-emerald-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {capturingScreen ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>今の画面をそのまま添付</span>
                    </button>

                    <button
                      type="button"
                      disabled={screenshots.length >= MAX_SCREENSHOTS}
                      onClick={() => fileInputRef.current?.click()}
                      className="flex-1 min-w-[155px] px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-white/10 text-slate-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <ImagePlus className="w-3.5 h-3.5 text-sky-300" aria-hidden="true" />
                      <span>画像ファイルを選択</span>
                    </button>
                  </div>

                  <p className="text-[11px] text-slate-400 mt-2 text-center">
                    端末内のスクショ選択・ドラッグ＆ドロップ・クリップボード貼り付け（Ctrl+V / ⌘V）に対応
                  </p>

                  {imageError && (
                    <p className="text-[11px] text-rose-300 mt-1.5 text-center font-medium">
                      {imageError}
                    </p>
                  )}

                  {screenshots.length > 0 && (
                    <div className="grid grid-cols-3 gap-2.5 mt-3">
                      {screenshots.map((shot) => (
                        <div
                          key={shot.id}
                          className="group relative rounded-lg overflow-hidden border border-white/15 bg-slate-900 aspect-video flex flex-col justify-between"
                        >
                          <button
                            type="button"
                            onClick={() => setPreviewZoomShot(shot)}
                            className="w-full h-full block cursor-pointer focus:outline-none"
                            title="クリックして拡大プレビュー"
                          >
                            <img
                              src={shot.dataUrl}
                              alt={shot.name}
                              className="w-full h-full object-cover"
                            />
                          </button>

                          <div className="absolute inset-x-0 bottom-0 bg-slate-950/85 px-1.5 py-0.5 flex items-center justify-between text-[10px] font-mono text-slate-300">
                            <span className="truncate">
                              {shot.width}×{shot.height}
                            </span>
                            <span>{formatBytes(shot.sizeBytes)}</span>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleRemoveScreenshot(shot.id)}
                            className="absolute top-1 right-1 p-1 rounded-md bg-slate-950/80 hover:bg-rose-500 text-slate-200 hover:text-white transition-colors cursor-pointer"
                            aria-label={`${shot.name} を削除`}
                            title="削除"
                          >
                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Auto-attached telemetry summary */}
              <div className="bg-slate-950/60 border border-white/10 rounded-xl p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-200">
                    自動添付される詳細データ
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowDetails((v) => !v)}
                    className="text-emerald-300 hover:text-emerald-200 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>{showDetails ? '詳細を隠す' : '詳細データを表示'}</span>
                    {showDetails ? (
                      <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                  </button>
                </div>

                <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>
                    状態: <strong className="text-slate-200">{snapshot.phase}</strong> (R
                    {snapshot.currentRoundNumber})
                  </span>
                  <span aria-hidden="true">·</span>
                  {activeLoc ? (
                    <span>
                      出題地点:{' '}
                      <strong className="text-emerald-300 font-mono">
                        {activeLoc.climate.climateCode}
                      </strong>{' '}
                      ({KOPPEN_CLASSES[activeLoc.climate.climateCode].shortNameJa} /{' '}
                      {activeLoc.lat.toFixed(2)}, {activeLoc.lng.toFixed(2)})
                    </span>
                  ) : (
                    <span>出題地点: なし</span>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>
                    通信/エラー履歴:{' '}
                    <strong className="text-slate-200">{errorWarnCount}件の警告・エラー</strong>
                    を含む全ログ
                  </span>
                </div>

                {showDetails && (
                  <pre className="mt-2 p-2.5 rounded-lg bg-slate-950 border border-white/10 text-[10px] font-mono text-slate-300 max-h-44 overflow-y-auto whitespace-pre-wrap break-all leading-relaxed">
                    {previewReport}
                  </pre>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="shrink-0 px-5 py-3.5 border-t border-white/10 bg-[#0B1224]/95 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs sm:text-sm font-medium transition-colors cursor-pointer"
              >
                キャンセル
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>送信中...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" aria-hidden="true" />
                    <span>フィードバックを送信</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Lightbox Zoom Modal for attached screenshot preview */}
      {previewZoomShot && (
        <div
          className="fixed inset-0 z-60 flex items-center justify-center p-4 bg-slate-950/90 backdrop-blur-sm"
          onClick={() => setPreviewZoomShot(null)}
        >
          <div
            className="relative max-w-4xl w-full bg-[#0F172A] border border-white/15 rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-2.5 border-b border-white/10 flex items-center justify-between text-xs text-slate-300">
              <span className="font-mono truncate">
                {previewZoomShot.name} ({previewZoomShot.width}×{previewZoomShot.height} ·{' '}
                {formatBytes(previewZoomShot.sizeBytes)})
              </span>
              <button
                type="button"
                onClick={() => setPreviewZoomShot(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="p-3 bg-slate-950 flex items-center justify-center max-h-[80dvh] overflow-auto">
              <img
                src={previewZoomShot.dataUrl}
                alt={previewZoomShot.name}
                className="max-w-full max-h-[74dvh] object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
