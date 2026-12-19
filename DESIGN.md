# デザイン規約（CSS / UI）

AI agent が生成する CSS・UI を統一するためのルール。テスト規約は `AGENTS.md` を参照。

## 色

- すべての色は `src/routes/styles.css` の `:root` で定義した CSS 変数を使う。CSS ファイル・TSX（inline style・`coverPalette` を含む）に hex や `rgb()` を直書きしない。
- 変数名は kebab-case の役割ベースにする（`Base` / `Text` / `Accent` / `Line` / `Feedback` / `Overlay` / `Cover` の区分でコメントを付ける）。既存名（`--bg`、`--paper`、`--ink`、`--muted`、`--accent`、`--accent-hover`、`--accent-deep`、`--line`、`--control-border`、`--focus` など）と値が完全一致する場合は既存名を再利用する。
- 値の対応は 1:1 に保つ。近似色（例: `#f6f3ec` と `#f6f3eb`）の統合は勝手にしない。統合したい場合は変更の意図として PR 説明に書き、承認を得てから行う。
- 例外として直値のままにする：`transparent`・`currentColor`・`inherit`（キーワード）、`theme-color` メタ（`var()` が使えないため）。
- 未定義の変数参照と未使用の変数定義を残さない。`rg -o 'var\(--[a-z0-9-]+\)' src` と `:root` の定義を突き合わせて確認する。

## レイアウト

- 画面全体は `AppShell`（`__root.module.css` の `.shell`）が `position: fixed; inset: 0` で表示領域に固定し、flex column で束ねる（Android のホーム画面アプリで `100dvh` が表示領域より高くなり、下端が切れたため）：バナー等の固定部＋スクロール部（`.shellBody`: `flex: 1 1 auto; min-height: 0`）。文書全体のスクロール（`window.scrollY` の増加）に依存した配置にしない。
- ページ本体（本棚の `.layout` 等）はシェル内に収める。`height: 100dvh` を直接使わない（バナー表示時に押し出されてフッターが隠れる）。`100dvh` が必要な箇所には `height: 100vh` のフォールバックを先に書く。
- スクロール領域には `overflow-y: auto` と `min-height: 0` を付ける。
- 追従要素（「先頭へ戻る」ボタン等）は `position: absolute` で配置し、レイアウトを押し出さない。

## コンポーネント

- 新規発明より既存パーツの再利用を優先する：ピル型ボタン（`.positionStatus button` 相当）、カルーセル（本棚の `Carousel`）、中央・下部のオーバーレイカード（`.nextBook` 参照）。
- 操作できる要素には `:focus-visible` の見た目を必ず付ける（キーボード操作のため）。
- アイコンは `Icon` コンポーネントの `paths` に stroke 記法で追加し、使い方を他と揃える。
- 日本語の UI 文言と `aria-label` は既存の表記を変えない（e2e が文言に依存している）。

## 検証

- 通常の検証（`vp check`、`vp exec tsc --noEmit`、`vp test --config vitest.config.ts`、E2E フルセット）を実行する。
- 見た目を変える変更は PR 説明に意図を明記し、e2e の boundingBox・可視性・はみ出し検証（`scrollWidth <= clientWidth` 等）で崩れがないことを確認する。
