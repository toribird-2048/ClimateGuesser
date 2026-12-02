import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, RotateCcw, Send } from 'lucide-react';
import {
  createFeedbackPayload,
  reportFatalErrorAutomatically,
  submitFeedbackReport,
} from '../services/feedbackReporter.ts';
import { addDebugLog, type DiagnosticSnapshotInput } from '../utils/debugLogger.ts';

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorStack: string;
  userComment: string;
  sendingComment: boolean;
  commentSent: boolean;
}

const FALLBACK_SNAPSHOT: DiagnosticSnapshotInput = {
  phase: 'LOADING',
  mode: 'standard5',
  questionFormat: 'satellite',
  currentRoundNumber: 1,
  currentLocation: null,
  activeReveal: null,
  selectedGuess: null,
  loadingError: null,
  usedCodes: [],
  usedCoordKeys: [],
  bufferedLocations: [],
  recentHistoryCount: 0,
};

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
    errorStack: '',
    userComment: '',
    sendingComment: false,
    commentSent: false,
  };

  static getDerivedStateFromError(error: Error): Partial<AppErrorBoundaryState> {
    return {
      hasError: true,
      errorMessage: error.message || '予期しない描画エラーが発生しました',
      errorStack: error.stack || '',
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    const summary = `${error.message}\n${errorInfo.componentStack ?? ''}`.trim();
    addDebugLog('error', 'runtime', `React ErrorBoundary: ${error.message}`, {
      detail: `${error.stack ?? ''}\n${errorInfo.componentStack ?? ''}`,
    });

    void reportFatalErrorAutomatically(summary, {
      ...FALLBACK_SNAPSHOT,
      loadingError: error.message,
    });
  }

  handleSendFollowUp = async () => {
    if (this.state.sendingComment || this.state.commentSent) return;
    this.setState({ sendingComment: true });
    try {
      const payload = createFeedbackPayload(
        {
          ...FALLBACK_SNAPSHOT,
          loadingError: this.state.errorMessage,
          userNote: this.state.userComment,
        },
        {
          trigger: 'manual',
          category: 'error',
          fatalErrorSummary: `${this.state.errorMessage}\n${this.state.errorStack}`,
        }
      );
      await submitFeedbackReport(payload);
      this.setState({ commentSent: true });
    } finally {
      this.setState({ sendingComment: false });
    }
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen w-full bg-[#0B1120] text-slate-100 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#0F172A] border border-white/12 rounded-2xl p-6 space-y-4 shadow-2xl">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-6 h-6 text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <h1
                className="text-base sm:text-lg font-bold text-white"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                予期しないエラーが発生しました
              </h1>
              <p className="text-xs text-slate-300 leading-relaxed">
                エラーの詳細データは自動的に送信されました。もしよろしければ発生時の状況を補足してフィードバックを送信できます。
              </p>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-950/80 border border-rose-400/30 font-mono text-[11px] text-rose-200 break-all max-h-28 overflow-y-auto">
            {this.state.errorMessage}
          </div>

          {this.state.commentSent ? (
            <div className="p-3 rounded-xl bg-emerald-500/12 border border-emerald-400/30 flex items-center gap-2 text-xs text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <span>フィードバックを送信しました。ご協力ありがとうございます！</span>
            </div>
          ) : (
            <div className="space-y-2">
              <textarea
                rows={2}
                value={this.state.userComment}
                onChange={(e) => this.setState({ userComment: e.target.value })}
                placeholder="直前に行った操作などがあればご記入ください（任意）"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/12 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400 resize-none"
              />
              <button
                type="button"
                disabled={this.state.sendingComment}
                onClick={() => void this.handleSendFollowUp()}
                className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                {this.state.sendingComment ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                    <span>送信中...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>フィードバックを送信</span>
                  </>
                )}
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => window.location.reload()}
            className="w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>ページを再読み込みして再開</span>
          </button>
        </div>
      </div>
    );
  }
}
