/**
 * 公開URL・サブパスの一元設定ファイル
 *
 * 公開リンクを変更したい場合は、下の `SITE_URL` だけを書き換えてください。
 * ビルド出力先（dist/...）、アセットのベースパス、ルートからのリダイレクト先、
 * canonical / og:url メタタグがすべて自動で連動します。
 *
 * 設定例:
 * - サブパス公開: 'https://app.toribird.xyz/climateGuessr' または '/climateGuessr/'
 * - パス変更:     'https://app.toribird.xyz/koppen'        または '/koppen/'
 * - ルート公開:   'https://app.toribird.xyz/'              または '/'
 */
export const SITE_URL = 'https://app.toribird.xyz/climateGuessr';

/**
 * フィードバック・エラー自動報告の送信先設定
 *
 * プレイヤーの画面には「フィードバックを送信」とだけ表示され、GitHub Issues 等の裏側の仕組みは表示されません。
 *
 * 1. Cloudflare Pages Functions (/functions/api/feedback.ts) を使う場合:
 *    Cloudflare Pages の環境変数に `GITHUB_TOKEN` (Issues書き込み権限付きのPersonal Access Token) と
 *    `GITHUB_REPO` (例: "username/climate-guessr") を設定すると、バックグラウンドで自動的に GitHub Issue が起票されます。
 *    下の `DEFAULT_GITHUB_REPO` にリポジトリ名 (例: "owner/repo") を書いておくことも可能です。
 *
 * 2. Discord / Google Apps Script / 独自Webhook にも並行転送したい場合:
 *    Cloudflare Pages 環境変数 `FEEDBACK_WEBHOOK_URL` または下の `FEEDBACK_WEBHOOK_URL` にURLを設定してください。
 */
export const DEFAULT_GITHUB_REPO = '';
export const FEEDBACK_WEBHOOK_URL = '';

export interface ResolvedSiteTarget {
  origin: string;
  basePath: string;
  subpathDir: string;
  canonicalUrl: string;
  outDir: string;
}

export function resolveSiteTarget(rawInput: string = SITE_URL): ResolvedSiteTarget {
  const trimmed = rawInput.trim();
  let origin = '';
  let rawPath = trimmed;

  if (/^https?:\/\//i.test(trimmed)) {
    const parsed = new URL(trimmed);
    origin = parsed.origin;
    rawPath = parsed.pathname;
  }

  const segments = rawPath
    .split('/')
    .map((segment) => segment.trim())
    .filter(Boolean);

  const subpathDir = segments.join('/');
  const basePath = subpathDir ? `/${subpathDir}/` : '/';
  const canonicalUrl = origin ? `${origin}${basePath}` : basePath;
  const outDir = subpathDir ? `dist/${subpathDir}` : 'dist';

  return {
    origin,
    basePath,
    subpathDir,
    canonicalUrl,
    outDir,
  };
}
