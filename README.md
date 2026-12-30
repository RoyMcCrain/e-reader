# 栞 — ブラウザー読書室

EPUB と画像 ZIP を読む、日本語向けの小さな e-reader です。端末で選んだ本はブラウザー内で処理し、アップロードしません。クラウド書庫の本は Cloudflare Access で保護された API 経由で非公開 R2 から読み込みます。

## 開発

必要な環境: [Vite+ CLI](https://viteplus.dev/guide/)（`vp`）と Node.js 26.15.1（`.node-version`）。`vp install` は `packageManager` で指定した pnpm 12.31.0 と `pnpm-lock.yaml` を使います。

```bash
vp install --frozen-lockfile
cp env.example .env
vp exec void prepare
vp dev
```

Cloudflare Access・R2・D1 がない環境では、MSW（Mock Service Worker）モックを有効にできます。通常どおり `vp dev` で起動し、ブラウザで `http://localhost:5173/?mock=1` を一度開いてください（`localStorage` に保存され、以降の表示でも有効です。無効化は `?mock=0`）。このリポでは環境変数が `import.meta.env` に渡らないため、切り替えは URL クエリで行います。モックは開発ビルド（`import.meta.env.DEV`）でのみ動作します。

モックが有効な間は `src/mocks/` のサンプル書庫を使って TOP・本棚・履歴・リーダーを確認できます。読書位置はメモリ上のみに保存され、再読み込みでリセットされます。本番ビルドではこのモックは無効です。

主な確認コマンド:

```bash
vp check
vp exec tsc --noEmit
vp test --config vitest.config.ts
vp run test:r2
vp run test:d1
vp build
```

`vp check` は整形（`vp fmt`）、lint（`vp lint`、型情報つき）、型チェックをまとめて実行します。設定は `vite.config.ts` の `lint` と `fmt` にあります。`vp exec tsc --noEmit` は型チェックの並行確認です。

`e2e/` は E2E とその helper 専用です。それ以外のテストは `src` 内で対応するコードの隣に置きます。テストファイルは `.test.ts` 命名を使い、server の認証・書庫 API の契約テストも Vitest で実行します。デプロイ処理とそのテストも `src/deploy` にあります。読書位置用のローカル D1 は `vp exec void db migrate` で準備します。

テストの実行先は次のとおりです。

- `vp test --config vitest.config.ts`: `src` 配下の単体テスト（reader、server、deploy）を Vitest（Node.js 上、`vitest.config.ts`）で実行します。CI の単体テストもこのコマンドです。
- `vp run test:r2` と `vp run test:d1`: Node.js 上の Miniflare を使うローカル R2/D1 の接続テスト。`vp test` には含まれず、CI では別ステップで実行します。
- `vp run bench:d1`: Miniflare のローカル D1 に件数の多いデータを入れ、主要クエリの実行時間・`rows_read`・`EXPLAIN QUERY PLAN` を表示します。時間はローカル値なので変更前後の比較にだけ使い、回帰の判断は `rows_read` と実行計画で行います。CI では実行しません。計測方法を選んだ理由は `docs/adr/2026-12-25-d1-perf-measurement.md` にあります。
- `vp run test:e2e` と `vp run test:pwa`: Playwright による E2E。テストの内容に変更はありません。

ブラウザーテストは Chromium を初回インストールしてから実行します。

```bash
vp exec playwright install chromium
vp run test:e2e
```

本番ビルドのローカル確認は `vp preview`（`http://localhost:4173`）です。

## パフォーマンス計測

`vp exec playwright install chromium`でChromiumを準備し、`vp build`の後に`vp run perf`を実行します。コードを変更したら再ビルドしてください。計測には`127.0.0.1:4187`とサンプル書庫12冊を使います。本番と同じように、ビルドしたJSとCSSはzstdで圧縮して配信します。本番の書庫や認証情報は不要です。初回にChromeDriverがダウンロードされます。

- `vp run perf:lighthouse`：本棚の初期表示を採点します。結果は`perf-results/<実行日時>-<モード>/lighthouse.report.html`と同名のJSONに保存されます。
- `vp run perf:sitespeed`：本棚で「海辺」を検索し、EPUBを開いて3回ページをめくります。結果は実行フォルダーの`index.html`、`shiori-timings.json`、`shiori-steps.json`に保存されます。`shiori-steps.json`には、`shelfReady`（ページの読み込み開始から初期表示確認用の書籍カードがDOMに追加されるまでのミリ秒。largeでは先頭シリーズのカードを使います）、`search`（検索語を入力してから対象だけが残るまでのミリ秒）、`open`（クリックから`reader.open`が記録されるまでのミリ秒）、`longTasks`（長いタスクの所要時間のミリ秒）が入ります。`trace-1.json.gz`は`PERF_TRACE=1 vp run perf:sitespeed`のように`PERF_TRACE=1`を付けたときだけ出力され、Chrome DevToolsのPerformanceパネルで開けます。トレースを有効にするとDOMの更新が大きく遅く見えるため、トレース有効時の計測値どうしを比べ、無効時の値と比べないでください。
- `vp run perf:large`：架空の5,000冊の書庫で「大容量サンプル」を検索し、約80MBの固定レイアウト漫画EPUBを開いて10回ページをめくります。`PERF_BOOKS=10000 vp run perf:large`のように、冊数を12～10,000冊の範囲で指定できます。`shiori-timings.json`の開始時刻にはsitespeed.ioの固定待ち時間が含まれるため、比較には処理時間と`shiori-steps.json`を使い、開始時刻は使わないでください。`reader.open`は同じコードでも実行ごとに数倍変わることがあるため、変更前後をそれぞれ3回以上実行して中央値で比べます。sitespeed.ioのTBTには、合成した大容量EPUBの読み込み処理が含まれ、通常利用時より大きく表示されることがあります。
- `vp run perf:devtools`：手動計測用のURLを表示します。別のブラウザープロファイルで開き、Performanceパネルで操作を記録します。終了するときは`Ctrl+C`を押します。

`?perf=1`を付けてページを読み込むと、User Timingに`shiori.`で始まる計測値が記録されます。対象は書誌取得、書籍ダウンロード、ハッシュ計算、読書画面の準備、EPUBとZIPのページ移動です。`reader.open`には`book.hash`が含まれます。本棚などからダウンロードした本と端末に保存した本は、書誌のIDを使うためハッシュを計算せず、`book.hash`は記録されません。準備や移動の処理時間は、画面への描画完了までの時間とは異なります。計測を止めるには、パラメーターを外して再読み込みします。

## PWA

対応ブラウザーでは、ブラウザーのインストール機能または「ホーム画面に追加」から利用できます（利用方法はブラウザーにより異なります）。開発中は Service Worker を登録しません。新しい版の Service Worker は、タブやアプリを閉じるのを待たずにすぐ有効になり、その時点でアプリ本体を保存し直します。開いているページを自動で再読み込みすることはありません。Cloudflare Access の保護は変更しません。

Service Worker（`public/sw.js`）が端末に保存するのは次の3種類だけです。書庫一覧・読書位置・「後で読む」一覧などの API 応答と、本の EPUB・ZIP は Cache Storage に保存しません。

- **表紙（セッション連動）**: 表紙の応答に付く `X-Session-Expires`（Access JWT の期限、最長24時間）まで保存し、その間は通信せずに表示します。期限を過ぎた表紙は返さずに削除し、画面遷移のたびに期限切れを掃除します。保存するのは最大 500 件で、超えた分は古いものから削除します。API や表紙の取得が認証で拒否された時点でも全件削除します。
- **「後で読む」の表紙**: 「後で読む」に保存した本の表紙は、本のファイル・書誌（ファイル名、ジャンル、シリーズ、著者）と一緒に端末へ保存し、セッションの期限に関係なく残します。通信できないとき、または認証で拒否されたときだけ使います。「後で読む」から削除すると表紙も削除します。
- **アプリ本体**: トップページの HTML とビルド済みの JS・CSS・wasm・アイコンを保存し、オフラインでも起動できます。オフラインで他の URL を開いた場合はトップページへ移動します。保存する HTML にアカウントのデータは含まれません（データを描画する route loader を追加する場合は見直してください）。

### 書庫一覧の端末保存

書庫一覧（`GET /api/books` の書誌）は TanStack DB のコレクションとして持ち、ブラウザー内の SQLite（OPFS 上の `shiori.sqlite`、`src/lib/library/catalog.ts` と `catalog-db.ts`）に保存します。Cache Storage には入れません。

- 起動時は保存済みの一覧をすぐ表示し、サーバーの応答が届いたら置き換えます。画面を開いてから30秒以内の再表示では取り直しません。
- 通信できないとき、またはサーバーが利用できないときは、保存済みの一覧を表示したまま「最新の一覧を確認できませんでした。」と再試行ボタンを出します。
- Cloudflare Access のセッションが切れたとき、または拒否されたときも、保存済みの一覧は消さずにログインの案内を出します。一覧は端末に残ります。
- 保存済みの一覧がない状態で失敗した場合は、従来どおりエラーだけを表示します。
- OPFS が使えないブラウザーでは保存せず、その回の通信結果だけで動きます。
- 同じサイトを開いている別のタブやアプリ（裏で止まっているものを含む）が保存領域を使っていると、開くのに時間がかかります。10 秒で開けなければ、その回は通信結果だけで一覧を表示しつつ、間隔を空けて開き直しを続け、開けた時点で再読み込みなしに保存へ切り替えます。
- 保存の状況は、設定画面の「オフライン保存の状態」で確認できます（保存方式、開くのにかかった時間、失敗した段階、行数、再試行の回数）。
- TanStack DB（`@tanstack/db`、`@tanstack/browser-db-sqlite-persistence`）はリリース候補版を使っています。更新時は保存形式の変更に注意し、必要なら `catalog-db.ts` の `schemaVersion` を上げてください。

### 「後で読む」の一覧と読書履歴の端末保存

「後で読む」の一覧（本とシリーズ）と読書履歴（最後に読んだ日時）は、最後に取得できた内容を `localStorage` に残します（`src/lib/library/device-cache.ts`）。

- 次に開いたときは保存済みの内容をすぐ表示し、裏でサーバーから取り直します。トップページは、この内容があれば通信を待たずに表示します。
- 通信できないときも、シリーズ単位の「後で読む」と「最近読んだ本」・履歴を表示します。
- 書庫一覧と同じく、Cloudflare Access のセッションが切れても端末に残ります。
- 「後で読む」の追加・削除にはサーバーへの通信が必要です。

オフラインで本を読めるのは「後で読む」に保存済みの本だけです。ファイルが端末にある本は、表紙の下端に線を表示します。それ以外の本は一覧に表示されますが、開くには通信が必要です。端末に保存したデータは、端末を直接操作できる人からブラウザーの保存領域を守るものではありません。

本番ビルド後に Chromium の PWA smoke test を実行します:

```bash
vp build && vp run test:pwa
```

## Mutation testing

Mutation testing は任意の診断で、通常のテストや CI の必須条件ではありません。対象を絞って使います。

### reader と server: @mizchi/mutator（Vitest）

`src/lib/reader` の 4 モジュール（`layout.ts`、`progress.ts`、`preferences.ts`、`zip-entries.ts`）と、`src/server` の `access.ts`、`library.ts` を `@mizchi/mutator` 0.5.15 と Vitest（`vite-plus` の同梱版）で診断します。設定は `mutator.config.json`、`vitest.config.ts` にあります。ツールは dev 依存としてインストール済みで、実行時に `npx` で取得しません。

```bash
vp run test:mutator --include src/server/library.ts
# 結果を agent 向け JSON に保存する例
mkdir -p .mutator
vp exec mutator --include src/server/library.ts --reporter agent > .mutator/library.json
```

- 引数なしでは `mutator.config.json` の 6 モジュールが対象です。`--include` で、Vitest が同じプロセス内で実行する実装ファイルに対象を絞れます。`src/deploy` の子プロセス内の処理は対象にしません。
- `CompileError`（TypeScript が拒否した mutant）は実行時のテスト不足とは別に分類し、その数を記録します。
- 既定では生存 mutant を表示します。スコアによる失敗判定や自動 `accept` は使いません。`accept` で未分類の生存 mutant を許容しないでください。
- キャッシュと保存したレポートは `.mutator/` 以下に置き、コミットしません。外部 CDN を読み込まないよう、ローカルではテキストまたは JSON レポートを使います。
- Git の checkout で `--since <ref>` を使うと、その ref からの差分だけを対象にできます。テストだけの差分は `--include-test-changes` を併用します。未追跡の新規テストを確認するときは、対応する実装ファイルを `--include` で指定します。Git 履歴が見えない非 colocated の jj workspace では `--since` を使わないでください。

`Survived` は、挙動を検証するテストが不足していないか、または等価 mutant ではないかを調査する手掛かりです。Mutation score だけでテスト品質は保証されず、100% を必須にはしません。

### Playwright による E2E mutation（実験的・任意）

`@mizchi/mutator` 0.5.15 と `@mizchi/mutator-playwright` 0.5.15 で、ブラウザーの本棚コード（`src/lib/library/bookshelf.ts`）を Playwright の E2E から診断できます。これは実験的な任意の診断で、遅い（mutant ごとに Playwright のブラウザーテストを起動します）ため、CI の必須条件には含めません。

```bash
vp run test:mutator:e2e
```

- 設定は `mutator.playwright.config.json` と `playwright.mutation.config.ts` にあります。`playwright.mutation.config.ts` は通常の E2E 設定を継承し、`e2e/bookshelf.e2e.ts` だけを、専用の開発サーバー（`127.0.0.1:5187`、`reuseExistingServer: false`）で実行します。
- 対象は本棚の 1 ファイル、`concurrency: 2`、行ごとに 1 mutant、時間予算 120 秒です。予算を超えた mutant は `Pending` のままになるため、結果は対象と予算の範囲でだけ読んでください。
- 結果の `Pending`、`NoCoverage` は検出ではありません。`Killed` が実際のブラウザーテストで検出された mutant で、ブラウザーで実行されたことを確認するには `Killed` の件数と coverage を見てください。
- 本と表紙は Playwright のフィクスチャを使います。開発サーバーがローカル設定を読み込むため、診断を隔離する場合は `.env`・書籍データ・本番資格情報のない作業コピーで実行してください。
- 結果は `.mutator/` 以下に保存され、コミットしません。
- 実行時間は mutant 数とマシンに依存し、数分から数十分かかることがあります。
- 公式の使い方は `@mizchi/mutator-playwright` 同梱の skill（`node_modules/@mizchi/mutator-playwright/skills/mutator-playwright/SKILL.md`）を参照してください。

### エージェントが生成・変更したテストの確認

1. `vp check`、`vp exec tsc --noEmit`、`vp test --config vitest.config.ts` で通常の検証を行います。
2. 意味のある変更がある場合、対象モジュールに絞って `test:mutator --include` で診断します。結果は対象範囲と証拠（検出・生存の数）とともに記録し、限界も残します。
3. 追加したテストの検出力を評価するときは、同じソースと同じ mutant の集合で、追加前後の検出結果を比べます。
4. 生存 mutant は、挙動の変化、等価 mutant、対象範囲外のいずれかを調べて分類します。分類できないものは未確認として残し、等価とみなさないでください。
5. 指標のためだけのテストや、カバレッジ上げのための skip・削除は行いません。

公式の `mutator` と `mutation-test-loop` は `.agents/skills/` に原本のまま配置しています。上流の `npx mutator` や CI の設定例ではなく、上記のローカルコマンドを使ってください。依存が未導入なら `vp install --frozen-lockfile` で準備します。

## 読む・設定する

- 「ファイルを選ぶ」から EPUB または画像 ZIP を開きます。
- 画面左右のクリック／タップ、スワイプ、← / →、PageDown / Space、PageUp / Shift+Space でページを移動します。
- 1秒無操作でフッター、30秒無操作でヘッダーを隠します。ページ移動時は待たずに両方を隠し、マウス移動・タップ・キー操作で再表示します。
- 歯車から文字サイズ、行間、余白、表示方法などを変更できます。設定はこのブラウザーに保存されます。
- 開いているファイルがクラウドの本棚にある場合、歯車の画面に「書籍情報」を表示し、その本のファイル名・著者・ジャンル・シリーズを編集できます。ファイル名は拡張子を除いた部分だけを編集し、`.epub` や `.zip` は本の形式に合わせて固定です。編集するのはその1冊だけで、変更した項目だけを保存します。
- EPUB の読書位置だけを IndexedDB に保存します。本のデータは保存しないため、再読み込み後は同じファイルを選び直してください。
- 認証済みの場合、読書位置を D1 と同期します。同期はオンライン復帰時などに再試行し、競合時は端末または別端末の位置を選べます。認証が必要な場合はログイン後に同期します。
- EPUB 本文や ZIP はアップロードせず、Service Worker による本のファイルのキャッシュも行いません。

## 非公開クラウド書庫

クラウド書庫は所有者限定で運用します。Cloudflare Access のポリシーと Worker の `ACCESS_ALLOWED_EMAIL` を同じ所有者に限定し、R2 を非公開にしてください。`workers.dev` や `r2.dev` の公開、Access の無効化はしないでください。

`ACCESS_ALLOWED_EMAIL` は Cloudflare Worker Secret として登録し、デプロイ前に設定します。ソースや GitHub Actions secrets には登録しません。ローカルの設定は `.env` に置き、コミットしないでください。

書庫 API は所有者のほか、Devin 用の自動化サービストークン 1 つだけを許可できます。そのトークンの Client ID を Worker Secret `ACCESS_ALLOWED_SERVICE_TOKEN` に登録します。このトークンからのリクエストは、本の一覧、表紙、本のファイル、読書状態、読書位置、後で読む、書庫の編集などすべての API を読み書きできます。読書状態、読書位置、後で読むは `service:<Client ID>` として所有者とは別に保存します。書庫の編集（`library_book_edits`）は共有するため、このトークンによる編集は所有者の本棚にも表示されます。

`ACCESS_ALLOWED_SERVICE_TOKEN` が未設定の場合は、すべてのサービストークンを拒否します。Cloudflare Access のポリシーには Service Auth のポリシーを作成し、このトークンだけを含めます。CI の readiness 用トークン（`CF_ACCESS_CLIENT_ID`）は使いません。Client ID が一致しないため、書庫 API では拒否されます。

## MCP

MCP サーバーは、書庫の検索、書誌と読書状態の取得、あとで読む一覧の操作を提供します。接続先は `https://reader-mcp.rrrr.dev/mcp` です。提供するのは次の7つの機能です。

- `search_books`: 書籍を検索し、絞り込み、並べ替え、件数指定をする。
- `get_book`: 書籍の書誌、読書状態、あとで読む、最後に読んだ日時を取得する。
- `list_recent_books`: 最後に読んだ書籍を新しい順に取得する。
- `list_read_later`: あとで読む書籍とシリーズを取得する。
- `set_reading_status`: 書籍の読書状態を設定する。
- `set_book_read_later`: 書籍をあとで読む一覧に追加または削除する。
- `set_series_read_later`: シリーズをあとで読む一覧に追加または削除する。

書籍本文、ダウンロード、表紙、読書位置の CFI 値は提供しません。

Grok Bot では、この URL を MCP サーバーとして登録し、OAuth で接続してください。Muse では「Custom Connector を OAuth で作成して」と依頼し、この URL を指定します。書庫の書誌情報と読書状態は xAI または Meta に送信されます。Muse との互換性は未確認です。Cloudflare Access が RFC 8707 の `resource` パラメーターを要求するためです。

## デプロイ

`main` の CI が成功すると本番へ自動デプロイされます。プルリクエストや他ブランチからはデプロイしません。CI はコミット済みの D1 マイグレーションをローカルで検証します。本番では `void deploy` が Worker の公開前に未適用の D1 マイグレーションを適用し、失敗時は公開を中止します。CI は GitHub の `production` Environment に次の Actions secrets を必要とします。

- `CLOUDFLARE_API_TOKEN` — Worker デプロイと D1 の作成・編集・マイグレーションに必要な権限を持つ API トークン。
- `CF_ACCESS_CLIENT_ID` と `CF_ACCESS_CLIENT_SECRET` — `/__void/ready` 専用の readiness 認証用。書庫 API の認証には使いません。

Worker Secret の `ACCESS_ALLOWED_SERVICE_TOKEN` は Actions secrets ではなく、Cloudflare Worker Secret として登録します。値は Devin 用サービストークンの Client ID で、未設定の場合はサービストークンを拒否します。

## 制限と取り扱い

DRM には対応していません。EPUB の表示はブラウザーの対応範囲に依存し、出版社ごとの特殊な CSS を完全に再現する保証はありません。書庫画面からの本のアップロード・削除には対応していません。

実際の本や `library.json`、`.env`、トークン、実際の許可メールアドレスはコミットしないでください。

## 本棚（Bookshelf）

トップページ（`/`）では最近読んだ本を横スクロールで最大10件、新しい本を最大10冊表示します。「すべて見る」から履歴や本棚を開けます。ローカルファイルは本棚と履歴のヘッダーにある「ファイルを開く」から読みます。

`/bookshelf` ではシリーズごとに横スクロールできる表紙の棚を表示します。シリーズ名の見出しからシリーズ詳細を開き、収録本を選んで読めます。表紙を選ぶと、その本を直接開いて読み込み中の読書画面を表示します。シリーズ詳細は共有可能な URL で直接開けます。シリーズ未設定の本は別の棚に表示し、最近アップロードした本からは従来どおり直接開けます。「最近アップロードされた本」は最大8冊を表示します。ファイル名・シリーズ・著者（`author`、`authors`）を自由入力で検索し、ジャンルで絞り込み、並べ替えができます。読書状態（未読・途中・完了）は D1 に保存し、本棚で冊数の確認と絞り込みができます。表紙の左下に状態アイコンを表示し、開いている本の書籍情報では状態を手動で変更できます。任意の `series`、`author`、`authors`、`uploadedAt`、`genre` は既存の R2 `library.json` にアップロード担当者が設定します。書庫 API は `uploadedAt` を UTC の `Z` 形式（`YYYY-MM-DDTHH:mm:ssZ`、または秒の小数1〜3桁）で受け付けます。本棚の「書籍情報を編集」から、クラウド書籍のファイル名・著者・ジャンル・シリーズを編集できます。ファイル名の変更は1冊だけに使えます。複数冊をチェックして一括変更でき、変更しない項目は各項目のチェックで指定します。編集内容は D1 の `library_book_edits` に保存し、R2 の `library.json` は変更しません。`GET /api/books` は R2 の索引に D1 の編集を重ねて返し、変更後のファイル名は一覧・検索・並べ替え・履歴・続きから開く表示に使われます。ダウンロードの `Content-Disposition` と保存されるファイル名も変更後のファイル名を使いますが、R2 の保存先キーと `library.json` は変わりません。表紙は元の索引のままです。読書中のファイルの名前は、その画面では変わらず、次に開いたとき（一覧から開き直したとき）に新しい名前が表示されます。「シリーズ名を変更」は収録本と後で読むの保存名を新しいシリーズ名へ移します。古いシリーズ名の外部共有 URL は新しい名前へ自動では転送しません。編集フォームは TanStack Form、リクエストの検証は Valibot の共通スキーマで行い、ブラウザーと Worker で同じ規則を使います。アップロード UI は追加していません。

`/history` ではシリーズと書籍を合わせて、最後に読んだ順に制限なく表示し、読んだ日時も表示します。読書位置の同期時に記録され、ページめくりの同期ごとに更新されます。オフライン中のページ移動は次回オンライン同期時に記録されます。

```json
{
	"books": [
		{
			"id": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
			"name": "sample.epub",
			"format": "epub",
			"size": 12345,
			"series": "星の旅",
			"author": "星野 文",
			"uploadedAt": "2025-03-04T05:06:07Z",
			"hasCover": true,
			"genre": "novel"
		}
	]
}
```

`genre` は `manga`（漫画）、`light-novel`（ラノベ）、`novel`（小説）、`practical`（実用書）のいずれかを指定します。省略、未知の値、文字列以外の値は「未分類」として扱い、本は残ります。`genre` はファイル形式・表紙・著者・シリーズから推測しません。本棚のジャンル絞り込み（「すべて」「漫画」「ラノベ」「小説」「実用書」「未分類」）は、タイトル・シリーズ・著者の検索と組み合わせて使えます。著者の検索は書庫の `author`、`authors` に基づき、後で読むの一覧は書庫のメタデータがある場合にのみ著者を照合します。端末だけに保存された本はファイル名で検索します。「後で読む」も書庫の `genre` で絞り込みます。シリーズで保存した場合は収録本が1冊でも条件に合えば表示し、端末だけに保存された本は未分類として扱います。

著者が1名なら `author`、複数なら `authors` に名前を1件ずつ登録できます（例: `"authors": ["星野 文", "中原 歩"]`）。両方ある場合は `author`、`authors` の順に使います。各名前は単一行とし、表示時は前後の空白と重複を除きます。不正な著者名は表示だけを省き、本は残ります。「同じ著者の別シリーズ」には、収録本の著者名が1名でも一致するシリーズを表示します。

`series` のない本は未設定の棚に入ります。`uploadedAt` のない本は最近追加した本の欄から除外されます（全件を新しい順に並べる場合は末尾）。既存の4項目だけのレコードも引き続き利用できます。

`library.json` は最大10,000冊、かつ4 MiBまでです。上限を超えた索引は書庫 API 全体で拒否されます。

### 表紙サムネイル（手動）

表紙は任意です。`hasCover` のない本、または `false` の本は、表紙が見つからない場合に色付きの仮の表紙を表示し、表紙は下記のとおり自動生成されます。表紙を付けるには次の順で手作業で準備します。

1. EPUB の表紙、または ZIP の先頭画像を用意し、幅 480px 程度に縮小して WebP にします（最大 512 KiB、1 バイト以上）。
2. 非公開の R2 バケット（`BOOKS`）に `covers/<id>.webp` として置きます。`<id>` は本の `id`（64桁の小文字16進数）です。
3. 置いた後で、手動の表紙を優先したい場合のみ、同じ本の `library.json` のエントリに `"hasCover": true` を追加します（自動生成で足りる場合は不要です）。

表紙が手動で用意されていない本（`hasCover` のない本など）は、初回の表紙要求時に本から表紙を抜き出して自動生成します。

- 対象は EPUB（表紙指定の画像、または `cover-image` の画像、ファイル名が `cover` の画像、最初の画像の順に探索）と、ZIP 内の先頭の画像（画像以外の項目は無視します）です。対応する画像形式は WebP・JPEG・PNG のみで、GIF・AVIF・BMP などは表紙なしとして扱います。
- 抜き出した画像はリサイズや再エンコードをせず、そのまま `covers/<id>.webp`・`covers/<id>.jpg`・`covers/<id>.png` に保存します。保存は失敗しても配信を続けます。
- 生成対象は 32 MiB 以下の本、表紙は 512 KiB 以下に限ります。範囲外・抽出失敗の本は仮の表紙のままです。
- 手動で置いた `covers/<id>.webp` が保存済みの自動生成結果より優先されます。`library.json` は書き換えず、`hasCover` の追加も不要です。

表紙は `GET /api/books/<id>/cover` で同一オリジンから配信され、本の EPUB や ZIP は表紙が保存済みの場合には読みません。初回配信時に Cloudflare Images binding で幅 240px・320px・400px のいずれかの WebP に変換し、400px は `cover-thumbnails/<id>.webp`、それ以外は `cover-thumbnails/<width>/<id>.webp` に保存して再利用します。ブラウザーはカードの実サイズに応じて幅を選びます。変換できない場合は元の表紙を返します。Cloudflare Images Free は月 5,000 件の unique transformations までで、表紙1件につき端末ごとに必要な幅だけを変換します。Cloudflare Access で保護され、`Cache-Control: private, no-store` で返します。成功した応答には Access セッションの期限を `X-Session-Expires`（Unix 秒）で付け、Service Worker はこの期限までだけ表紙を端末に保存します（[PWA](#pwa) を参照）。表紙を差し替えると、次回配信時にサムネイルも作り直されます。保存済みの端末では期限が切れるまで古い表紙が表示されます。既存の本は表紙を後から追加しても、追加しなくても構いません。表紙ファイルが壊れていても画面には仮の表紙を表示します。
