export interface ReleaseNoteEntry {
  /** バージョン番号（例: '1.4.0'）。新しい番号にするとユーザーにポップアップ通知されます */
  version: string;
  /** 表示用の日付（例: '2026-12-02'） */
  date: string;
  /** ユーザー向けの更新タイトル（空文字の場合はポップアップ通知されません） */
  title: string;
  /** タイトル横のバッジ（例: '新機能', '改善'） */
  badge?: string;
  /** ユーザー向けの更新内容リスト（空配列の場合はポップアップ通知されません） */
  highlights: string[];
  /** true にすると裏側の修正扱いとなり、ポップアップ通知を出さずにサイレント更新します */
  silent?: boolean;
}

export interface AppVersionManifest {
  /** 現在有効な通知対象バージョン（サイレント更新時は直近の公開バージョンのまま維持） */
  version: string;
  /** 最新のお知らせエントリ（通知対象がない場合は null） */
  latestRelease: ReleaseNoteEntry | null;
  /** ユーザーに表示する公開更新履歴一覧 */
  releases: ReleaseNoteEntry[];
}

/**
 * ユーザー向け更新メッセージ一覧（Gitコミット履歴とは切り離された、プレイヤー向けの案内文）。
 *
 * 【運用ルール】
 * 1. ユーザーに伝えたい機能追加・改善がある時:
 *    配列の先頭（1番目）に新しい `version` と分かりやすいメッセージを追加して Push してください。
 *    デプロイ完了後、プレイ中の画面から飛ばずにポップアップで更新内容が表示されます。
 *
 * 2. 裏側の細かな修正・リファクタリング等でポップアップを出したくない時:
 *    このファイルを変更せずにそのまま Push するか、先頭エントリを `silent: true`（または `highlights: []`）
 *    にしておくと、ポップアップは表示されません。
 */
export const RELEASE_NOTES: ReleaseNoteEntry[] = [
  {
    version: '1.4.0',
    date: '2026-12-02',
    title: 'フィードバック送信・画面添付機能とアップデート通知の追加',
    badge: '新機能',
    highlights: [
      'プレイ中の画面から移動せずに、新しいアップデート内容をその場で確認できるお知らせポップアップを追加しました',
      '「フィードバックを送信」ボタンから、現在表示しているゲーム画面をワンタップでそのまま画像添付して送信できるようになりました',
      '通信エラー等で地点の読み込みに失敗した際、改善用の診断データを自動で送信するサポート機能を追加しました',
    ],
  },
  {
    version: '1.3.0',
    date: '2026-12-01',
    title: '解答マップのケッペン気候区分オーバーレイ表示に対応',
    badge: 'マップ機能強化',
    highlights: [
      '正解・不正解発表時の地図に、世界のケッペン気候区分マップを重ねて表示できるようになりました',
      '「全14区分」と「正解・回答のみ」の切り替えや、マップ上にカーソルを合わせた際の気候区分表示に対応しました',
      '高山気候（H）のエリア表示と、出題ピン位置の気候判定とのズレ補正を行いました',
    ],
  },
  {
    version: '1.2.0',
    date: '2026-12-01',
    title: '世界中の多様な地域からの均一出題＆先読みによる高速化',
    badge: '出題・速度改善',
    highlights: [
      '出題地域が偏らないよう全世界196地域＋直近45問の重複除外を導入し、より幅広い地域から出題されるようになりました',
      'プレイ中に次の問題をバックグラウンドで4問先読みすることで、次のラウンドへの待ち時間を大幅に短縮しました',
      '温帯冬季少雨気候（Cw）を加えた全14区分に対応しました',
    ],
  },
];

export function getVisibleReleaseNotes(): ReleaseNoteEntry[] {
  return RELEASE_NOTES.filter(
    (entry) =>
      !entry.silent &&
      entry.title.trim().length > 0 &&
      Array.isArray(entry.highlights) &&
      entry.highlights.some((h) => h.trim().length > 0)
  );
}

export const CURRENT_APP_VERSION = getVisibleReleaseNotes()[0]?.version ?? '1.0.0';
