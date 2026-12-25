# 読了管理 設計書

この文書は、本ごとの読書状態（未読・途中・完了）を D1 で管理し、本棚で表示・絞り込みする機能の実装仕様である。実装者はこの文書の仕様に従い、記載のない挙動を追加しない。判断に迷う点が出たら、実装を止めて質問する。

## 1. 要件

| #     | 要件                                                     | 対応する節 |
| ----- | -------------------------------------------------------- | ---------- |
| REQ-1 | 読了を管理できる                                         | 3、5、6    |
| REQ-2 | 依頼者が指定した日時より前に読んだ本を、一括で完了にする | 4          |
| REQ-3 | 未読の本が一覧で分かる                                   | 7.2、7.3   |
| REQ-4 | 完了と途中を見た目で区別できる                           | 7.1        |
| REQ-5 | 状態をデバイス間で共有する（D1 で管理する）              | 3、5       |
| REQ-6 | 本棚の絞り込みに未読・途中・完了を追加する               | 7.3        |

### 1.1 対象外

次の項目は実装しない。

- トップ画面（`/`）、履歴（`/history`）、オフライン保存の棚、関連シリーズの表紙への状態表示
- シリーズ見出しへの完了冊数の表示
- 絞り込み条件の保存（既存のジャンル絞り込みと同じく、画面を離れると「すべて」に戻る）
- 読了日の表示、統計、グラフ
- Cloudflare R2 の `library.json` の変更

## 2. 用語と状態

| 状態 | 値         | D1 の行                          | 意味                                                   |
| ---- | ---------- | -------------------------------- | ------------------------------------------------------ |
| 未読 | `unread`   | なし、または `status = 'unread'` | 一度もページを進めていない、または利用者が未読に戻した |
| 途中 | `reading`  | `status = 'reading'`             | ページを進めたが、最後まで読んでいない                 |
| 完了 | `finished` | `status = 'finished'`            | 最後のページまで読んだ、または利用者が完了にした       |

- 未読は行がない本、または `status = 'unread'` の本を指す。`unread` の行は利用者が未読に戻した時刻を残すためだけに使い、一覧には返さない。
- 状態はユーザー（Cloudflare Access の `sub`）ごとに持つ。

### 2.1 状態遷移

| 現在       | きっかけ                                | 次         | 書き込み                                     |
| ---------- | --------------------------------------- | ---------- | -------------------------------------------- |
| 未読       | 読書画面でページを進めた（6.2）         | 途中       | `POST`（開始）                               |
| 未読・途中 | 読書画面で最後のページに到達した（6.2） | 完了       | `PUT finished`（5.4 の古い報告は無視される） |
| 完了       | 読書画面でページを進めた                | 完了のまま | なし（`POST` はサーバーで無視される）        |
| 任意       | 書籍情報で利用者が選んだ（7.4）         | 選んだ状態 | `PUT` または `DELETE`                        |

完了の本を読み直しても、自動で途中には戻さない。戻すのは利用者の手動操作だけにする。手動で未読に戻した後の開始報告は、未読に戻した時刻より新しい場合だけ途中へ移す。

## 3. D1 スキーマ

### 3.1 テーブル

`db/schema.ts` に次を追加する。既存の `readLater` と同じ書き方にする。

```ts
export const readingStatuses = sqliteTable(
	'reading_statuses',
	{
		userId: text('user_id').notNull(),
		bookId: text('book_id').notNull(),
		status: text('status').notNull(),
		updatedAt: integer('updated_at').notNull(),
	},
	(table) => [primaryKey({ columns: [table.userId, table.bookId] })],
)
```

- `status` は `'reading'` か `'finished'` だけを保存する。CHECK 制約は付けず、サーバーの入力検証で守る（既存テーブルと同じ方針）。
- `updated_at` は Unix 秒（`Math.floor(Date.now() / 1000)`）。

### 3.2 マイグレーション

1. `vp exec void db generate` を実行し、`db/migrations/<timestamp>_<name>.sql` と `meta/` を生成する。生成されたファイル名をそのまま使う。
2. 生成された SQL の末尾に、`--> statement-breakpoint` を挟んで 4 節のデータ移行 SQL を追記する（前例: `20261130124106_keen_black_panther.sql` の `INSERT`）。
3. `vp exec void db migrate` でローカル D1 に適用できることを確認する。
4. 本番への適用は `main` のデプロイ時に `void deploy` が自動で行う。手動で本番 D1 に書き込まない（Devin のトークンは D1 Read のみ）。

## 4. 既存データの移行（REQ-2）

### 4.1 境界

依頼者が指定した境界の時刻（Unix 秒）を `1796440664` とする。依頼者が本番 D1 の読書位置から決めた値であり、実装者は変えない。

| 条件                           | 移行後の状態         |
| ------------------------------ | -------------------- |
| `updated_at <= 1796440664`     | 完了                 |
| `updated_at > 1796440664`      | 途中                 |
| `reading_positions` に行がない | 未読（行を作らない） |

- 境界と同じ時刻の行は完了になる（`<=`）。
- `updated_at = 0` の古い行は完了になる。
- デプロイまでに増えた読書位置は、境界より新しいので途中になる。
- 移行後は、利用者が開いている本の書籍情報（7.4）から1冊ずつ直せる。

### 4.2 移行 SQL

読書位置（`reading_positions`）の行がある本だけを移行する。書名、本の ID、本番の件数は、SQL・テスト・コメント・PR 本文のどこにも書かない（公開リポジトリに読書履歴を載せないため）。境界の時刻だけは移行に必要なので書く。

```sql
INSERT INTO `reading_statuses` (`user_id`, `book_id`, `status`, `updated_at`)
SELECT `user_id`, `book_id`,
	CASE WHEN `updated_at` <= 1796440664 THEN 'finished' ELSE 'reading' END,
	`updated_at`
FROM `reading_positions`;
```

- 書庫にない本の行も移行する。画面には出ないため害はない。

### 4.3 移行の確認（読み取りのみ）

デプロイ後、依頼者が次で件数を確認する。結果はリポジトリや PR に書かない。UUID は `cf d1 list` で調べる。

```sh
cf d1 query <e-reader-db の UUID> --sql "SELECT status, count(*) AS n FROM reading_statuses GROUP BY status"
```

利用者が未読に戻した本は `unread` の行として件数に含まれる場合がある。

## 5. サーバー API

新規ファイル `src/server/reading-status.ts` に実装する。`src/server/read-later.ts` の構成（`reply`、`validBookId`、`originAllowed`、`verifiedSubject`）を参照テンプレートにする。共通の HTTP ヘルパーは `src/server/http.ts` に置く。

### 5.1 ルート

| ファイル                               | パス                      | ハンドラー              |
| -------------------------------------- | ------------------------- | ----------------------- |
| `src/routes/api.reading-status.ts`     | `/api/reading-status`     | `handleReadingStatuses` |
| `src/routes/api.reading-status.$id.ts` | `/api/reading-status/$id` | `handleReadingStatus`   |

ルートファイルは `src/routes/api.read-later.ts` と同じ形（`ANY` で受けて `env` を渡す）にする。`src/routeTree.gen.ts` は gitignore 済みで、ビルド時に生成される。

### 5.2 共通の応答ヘッダー

すべての応答に `Cache-Control: private, no-store`、`X-Content-Type-Options: nosniff`、`Content-Type: application/json; charset=utf-8` を付ける。

### 5.3 `GET /api/reading-status`

検査順: 認証 → DB の有無 → メソッド。

| 条件          | ステータス                        | 本文                               |
| ------------- | --------------------------------- | ---------------------------------- |
| 認証失敗      | `verifiedSubject` の値（401/403） | `{"error":"unauthorized"}`         |
| `env.DB` なし | 503                               | `{"error":"database unavailable"}` |
| GET 以外      | 405、`Allow: GET`                 | `{"error":"method not allowed"}`   |
| 成功          | 200                               | 下記                               |
| D1 例外       | 503                               | `{"error":"database unavailable"}` |

```json
{
	"statuses": [{ "bookId": "<64桁hex>", "status": "finished" }]
}
```

SQL: `SELECT book_id AS bookId, status FROM reading_statuses WHERE user_id = ? AND status != 'unread'`

一覧の順序は決めない。クライアントは本の ID から状態を引くだけで、順序と `updatedAt` を使わない（並べ替えをやめて読む行数を半分にした。`docs/adr/2026-12-25-reading-status-list-order.md`）。

### 5.4 `/api/reading-status/:id`

検査順: 認証 → ID 形式（`/^[a-f0-9]{64}$/`）→ DB の有無 → メソッド → Origin → 本文。`read-later.ts` の `guardedWrite` と同じ順にする。

Origin の判定は `request.headers.get('Origin') === new URL(request.url).origin` とする（`read-later.ts` の `originAllowed` と同じ）。`Origin` ヘッダーがないリクエストも 403 にする。

| 条件                                                     | ステータス                      | 本文                               |
| -------------------------------------------------------- | ------------------------------- | ---------------------------------- |
| 認証失敗                                                 | 401/403                         | `{"error":"unauthorized"}`         |
| ID が不正                                                | 400                             | `{"error":"invalid book id"}`      |
| `env.DB` なし                                            | 503                             | `{"error":"database unavailable"}` |
| POST・PUT・DELETE 以外                                   | 405、`Allow: POST, PUT, DELETE` | `{"error":"method not allowed"}`   |
| `Origin` がない、またはリクエスト URL の origin と不一致 | 403                             | `{"error":"invalid origin"}`       |
| PUT・POST の `Content-Type` が `application/json` でない | 415                             | `{"error":"json required"}`        |
| PUT・POST の本文が不正                                   | 400                             | `{"error":"invalid payload"}`      |
| D1 例外                                                  | 503                             | `{"error":"database unavailable"}` |

#### POST（読み始め）

本文は `{"reportedAt": number}` とする。`reportedAt` は読書画面でページを進めた時刻の Unix 秒で、0 以上の safe integer でなければ 400 にする。余分なキーは無視する。本文の上限は PUT と同じく 1KB とし、超えたら 413 `{"error":"invalid payload"}` にする。

行がなければ `reading` で作る。`unread` の行は、その時刻が `reportedAt` より前の場合だけ `reading` にする。同じ秒の報告では手動の未読状態を維持する。`reading` と `finished` の行は変更しない。完了の本や手動で未読に戻した本を古い報告で途中に戻さないため。挿入する `updated_at` には `reportedAt` を使う。開始報告の処理が読了報告より遅れても、開始時刻と読了時刻の前後関係で判定できるようにするため。

```sql
INSERT INTO reading_statuses (user_id, book_id, status, updated_at) VALUES (?, ?, 'reading', ?)
ON CONFLICT(user_id, book_id) DO UPDATE SET status = 'reading', updated_at = excluded.updated_at
WHERE reading_statuses.status = 'unread' AND reading_statuses.updated_at < excluded.updated_at
```

最後の `?` には `reportedAt` を渡す。続けて行を SELECT し、`200 {"status":{"bookId","status","updatedAt"}}` を返す。`reportedAt` がサーバーの現在時刻より新しいときは、現在時刻に丸めて保存・比較する（時計が進んだ端末の報告で、後の自動報告が無視されないようにするため）。

#### PUT（状態を設定）

- 本文は `{"status":"reading" | "finished", "reportedAt"?: number}` を受け付ける。
  - JSON として読めない、オブジェクトでない、`status` が2値以外のときは 400 にする。
  - `reportedAt` があるときは、0 以上の safe integer（Unix 秒）でなければ 400 にする。
  - 余分なキーは無視する。本文の上限は 1KB とし、超えたら 413 `{"error":"invalid payload"}` にする（`reading-positions.ts` の `readBody` と同じ方法で読む）。
- `reportedAt` がない（利用者の手動変更）: 常に上書きする。

```sql
INSERT INTO reading_statuses (user_id, book_id, status, updated_at) VALUES (?, ?, ?, ?)
ON CONFLICT(user_id, book_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
```

- `reportedAt` がある（読書画面の自動報告や、その再送）: 既存の行の `updated_at` が `reportedAt` より新しいときは変えない。同じ秒の報告でも未読行は上書きしないが、`reading` と `finished` の行は従来どおり上書きする。別の端末で後から手動変更した状態を、古い自動報告で上書きしないため。

```sql
INSERT INTO reading_statuses (user_id, book_id, status, updated_at) VALUES (?, ?, ?, ?)
ON CONFLICT(user_id, book_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
WHERE reading_statuses.updated_at < excluded.updated_at OR (reading_statuses.updated_at = excluded.updated_at AND reading_statuses.status != 'unread')
```

最後の `?` には `reportedAt` を渡す。`reportedAt` 付きで挿入・更新する `updated_at` は `reportedAt` にし、手動変更ではサーバーの現在時刻にする。自動報告同士は同じ端末が付けた時刻で順序を比較し、ネットワークで到着順が入れ替わっても開始が読了を遮らないようにする。`reportedAt` がサーバーの現在時刻より新しいときは、現在時刻に丸めて保存・比較する（時計が進んだ端末の報告で、後の自動報告が無視されないようにするため）。

- 応答: 書き込んだかどうかに関係なく、続けて行を SELECT し `200 {"status":{"bookId","status","updatedAt"}}` を返す。

#### DELETE（未読に戻す）

- `status = 'unread'` とサーバー時刻を保存し、未読に戻した時刻を記録する。行がない場合は挿入し、行がある場合は上書きする。
- 行がなくても成功にする。応答: `200 {"deleted":true}`
- 未読に戻した時刻と同じ秒またはそれより古い自動報告は無視する。新しい開始報告だけが途中へ移し、新しい完了報告は自動 PUT の時刻条件に従う。

### 5.5 MSW モック

`src/mocks/handlers.ts` に、上記 4 操作の in-memory 実装を追加する。既存の `readLater` の `Map` と同じ形にし、初期データとしてモック書庫の先頭の本を1冊 `finished`、2冊目を `reading` にする。

## 6. クライアント

### 6.1 ライブラリ `src/lib/library/reading-status.ts`

```ts
export type StoredStatus = 'reading' | 'finished'
export type BookStatus = 'unread' | StoredStatus
export type ReadingStatuses = Readonly<Record<string, StoredStatus>>

export const statusFilterOptions = [
	{ value: 'all', label: 'すべて' },
	{ value: 'unread', label: '未読' },
	{ value: 'reading', label: '途中' },
	{ value: 'finished', label: '完了' },
] as const
export type StatusFilter = (typeof statusFilterOptions)[number]['value']
```

公開する関数:

| 関数                                | 仕様                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `parseStatusFilter(value: unknown)` | `statusFilterOptions` の値なら返し、それ以外は `undefined`（`parseGenreFilter` と同じ形）                                                                                                                                                                                                                                                                                                                                           |
| `parseStatuses(data: unknown)`      | `{statuses:[...]}` を `ReadingStatuses` に変換する。`bookId` が64桁 hex でない要素、`status` が2値以外の要素は捨てる。`data` の形が違えば `undefined`                                                                                                                                                                                                                                                                               |
| `statusOf(statuses, bookId)`        | 行があればその値、なければ `'unread'`                                                                                                                                                                                                                                                                                                                                                                                               |
| `countStatuses(books, statuses)`    | `{ unread, reading, finished }` の冊数を返す                                                                                                                                                                                                                                                                                                                                                                                        |
| `fetchStatuses(signal)`             | `GET /api/reading-status`。戻り値は `{ ok: true, statuses } \| { ok: false, denied: boolean }`。401・403 は `denied: true`、それ以外の失敗（通信エラー、5xx、形の違う本文）は `denied: false`。`!response.ok` のときは `response.body?.cancel()` を待ってから返す（`recency.ts` と同じ理由）                                                                                                                                        |
| `writeStatus(bookId, write)`        | `write` は `{ op: 'start'; reportedAt: number } \| { op: 'finished'; reportedAt: number } \| { op: 'reading' \| 'finished' } \| { op: 'unread' }`。`start` は POST、`reading`/`finished` は PUT、`unread` は DELETE。POST は本文 `{"reportedAt":...}`、PUT は `reportedAt` があれば本文に入れる。`credentials: 'same-origin'`。POST と PUT は `Content-Type: application/json`。`response.ok` なら `true`、それ以外と例外は `false` |

### 6.2 読書画面からの自動書き込み

#### 書き込む条件

利用者の操作で表示位置が変わったときだけ報告する。本を開いたとき、保存位置の復元、設定変更や画面サイズ変更による再描画では報告しない。

| 形式 | 報告する場所                                                                                                          | 開始（`start`）             | 完了（`finished`）         |
| ---- | --------------------------------------------------------------------------------------------------------------------- | --------------------------- | -------------------------- |
| EPUB | `openEpub` の `onConfirmedPosition`（ページ操作・目次・シークで位置が確定したときだけ呼ばれ、開いたときは呼ばれない） | `atEnd` が `false`          | `atEnd` が `true`          |
| ZIP  | `reader-navigation.ts` の `scheduleTurn` と `scheduleSeek` の中の `updateZip` が終わった後                            | 終了後の `atEnd` が `false` | 終了後の `atEnd` が `true` |

- ZIP の `atEnd` は、`updateZip` の中の `finished`（`isFinishedSpread` の結果）を使う。`updateZip` の戻り値を `{ atEnd: finished }` に変え、`updateZip` が途中で return した場合（世代が変わった等）は `undefined` を返す。`undefined` のときは報告しない。
- `scheduleZipUpdate`（再描画）と `open-reader-file.ts` の初回表示の `updateZip` では報告しない。
- 1ページだけの ZIP は、開いた時点で最後のページなので自動では完了にならない。利用者が書籍情報（7.4）で完了にする。
- 1回開いている間に、開始と完了はそれぞれ最大1回だけ送る。完了を送ったら開始は送らない。
- ローカルファイルも、既存の読書位置と同じく SHA-256 の `bookId` で送る。

#### 実装方法

新規ファイル `src/lib/reader/status-reporter.ts`:

```ts
import { sendStatusWrite } from '#lib/library/reading-status'

export const createStatusReporter = (bookId: string) => {
	let started = false
	let finished = false
	return {
		report: (atEnd: boolean) => {
			if (finished) return
			if (atEnd) {
				finished = true
				started = true
				void sendStatusWrite(bookId, 'finished')
				return
			}
			if (started) return
			started = true
			void sendStatusWrite(bookId, 'start')
		},
	}
}
```

- `ReaderRefs`（`src/components/reader/reader-session.ts`）に `statusReporter: MutableRefObject<ReturnType<typeof createStatusReporter> | undefined>` を追加し、`Reader.tsx` の `refs` の `useMemo` に `useRef` で加える。
- `open-reader-file.ts` で `bookId` が決まった直後に `refs.statusReporter.current = createStatusReporter(bookId)` を設定する（EPUB は `openEpubFile` 内、ZIP は `zipResume` の後）。`bookId` が `undefined` のときは設定しない。
- EPUB: `onConfirmedPosition` の先頭のガード（`!bookId || signal.aborted || ...`）の直後で `refs.statusReporter.current?.report(atEnd)` を呼ぶ。
- ZIP: `scheduleTurn` と `scheduleSeek` で `const result = await updateZip(...)` とし、`if (result) refs.statusReporter.current?.report(result.atEnd)` を呼ぶ。
- `ReaderLifecycle.tsx` の `closeFile` で `refs.statusReporter.current = undefined` にする。

#### 送信、保留、再送

次の関数を `src/lib/library/reading-status.ts` に置く。

| 関数                                  | 仕様                                                                                                                                                                                                                    |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sendStatusWrite(bookId, op)`         | `op` は `'start' \| 'finished'`。`reportedAt = Math.floor(Date.now() / 1000)` を決め、先に保留へ保存してから `writeStatus` を送る。成功したら保留から消す。送信中の Promise を `inflight` の Set に入れ、終わったら外す |
| `waitStatusWrites()`                  | 送信中と再送中の全 Promise を `Promise.allSettled` で待つ                                                                                                                                                               |
| `flushStatusWrites(signal)`           | 保留中の書き込みを1件ずつ送り、成功した分を消す。失敗した分は残す。`signal` が中断されたら残りを送らずに終わる。送る直前に保留から消えていたものは送らない                                                              |
| `takePendingStatus(bookId)`           | その本の保留を消し、消した値を返す                                                                                                                                                                                      |
| `restorePendingStatus(bookId, entry)` | `takePendingStatus` で取り出した値を戻す。同じ本に新しい保留があれば、`finished` を `start` より優先し、同じ操作なら `reportedAt` が新しいほうを残す                                                                    |
| `clearPendingStatuses()`              | 保留をすべて消す                                                                                                                                                                                                        |

- 保留は localStorage の `shiori.reading-status.pending.v1` に `Record<bookId, { op: 'start' \| 'finished'; reportedAt: number }>` の JSON で保存する。既に `finished` がある本に `start` を上書きしない。
- 保留を送るときは、保存した `reportedAt` を使う（`start` は POST の本文に入れる）。
- 先に保留へ保存するので、送信中にタブが閉じられても次に再送される。
- localStorage が使えないときは保留を使わずに送るだけにする（例外を外に出さない）。
- `subscribeCatalogDenied` で `clearPendingStatuses` を呼ぶ（`library-sources.ts` の `subscribeCatalogDenied(readLaterStore.clearRemote)` の隣に書く）。書庫へのアクセスが拒否された後に、別のアカウントの認証で前の利用者の保留を送らないため。

### 6.3 画面用のストア `src/components/library/use-reading-statuses.ts`

`library-sources.ts` の `useRecency` を参照テンプレートにする。

```ts
interface StatusView {
	statuses?: ReadingStatuses
	failed: boolean
}
```

- `createLoadStore<StatusView>` で作る。`load(signal, previous)` は次の順に処理する。
  1. `await waitStatusWrites()`（読書画面を閉じた直後に、送信中の完了を GET より先に終わらせるため）
  2. `await flushStatusWrites(signal)`
  3. `fetchStatuses(signal)` を呼ぶ
  4. 成功なら `{ statuses, failed: false }`。`denied: true` なら `{ failed: true }`（前回の値を捨てる）。それ以外の失敗なら `{ statuses: previous.statuses, failed: true }`
- `watch` で `subscribeCatalogDenied` を購読し、拒否されたら `announce({ failed: true })`（`statuses` を捨てる）。別アカウントに前の状態を見せないため。
- ストアはフックごとに `useState(() => createStore())` で作る（`useRecency` と同じ）。
- 読書画面を閉じるたびに再読み込みする（`useReaderCloses` を `useLoadStore` の `epoch` に渡す）。`useReaderCloses` は `library-sources.ts` から export する。

フックの戻り値:

| 名前        | 型                                                      | 意味                                              |
| ----------- | ------------------------------------------------------- | ------------------------------------------------- |
| `statuses`  | `ReadingStatuses \| undefined`                          | 未取得・取得失敗（前回値なし）なら `undefined`    |
| `failed`    | `boolean`                                               | 直近の取得が失敗した                              |
| `setStatus` | `(bookId: string, status: BookStatus) => Promise<void>` | 7.4 で使う                                        |
| `savingIds` | `ReadonlySet<string>`                                   | 手動変更を送信中の本の ID                         |
| `error`     | `string`                                                | 直近の手動変更が失敗したときの文言。なければ `''` |

`setStatus(bookId, status)` の仕様:

1. `statuses` が `undefined`、またはその本が `savingIds` にあるときは何もしない。
2. `error` を `''` にし、その本を `savingIds` に加える。
3. 変更前の値を覚え、`store.update` で即座に画面へ反映する（`unread` はキーを削除する）。
4. `takePendingStatus(bookId)` で保留を取り出して覚える（手動変更の後に古い自動報告を送らないため）。
5. `writeStatus(bookId, { op: status })` を送る（`unread` は DELETE、それ以外は `reportedAt` なしの PUT）。
6. 成功したら何もしない。失敗したら、その本の値だけを変更前に戻し、手順4で取り出した保留を `restorePendingStatus` で戻し、`error` を `読書状態を保存できませんでした。` にする。
7. 最後に、その本を `savingIds` から外す。

`savingIds` と `error` は、フック内の `useState` で持つ。

## 7. UI

色はすべて `src/routes/styles.css` の既存変数を使う（`DESIGN.md`）。新しい色変数は作らない。

### 7.1 表紙の状態アイコン（REQ-4）

`BookCard.tsx` を変更する。

- `BookActions` に `statuses?: ReadingStatuses` を追加する。`BookshelfBook` は `statusOf(statuses, book.id)` を計算し、`BookCover` に `status` として渡す。`statuses` がなければ状態を出さない。
- `BookCover` に `status?: BookStatus` を追加する。`status` があるとき、`.cover` の中に次を描画する。未読は `circle`、途中は `clock`、完了は `check` のアイコンにする。

```tsx
<span className={styles.statusBadge} data-status={status} aria-hidden="true">
	<Icon
		name={
			status === 'finished'
				? 'check'
				: status === 'reading'
					? 'clock'
					: 'circle'
		}
	/>
</span>
```

- `BookshelfBook` の `aria-label` は、状態があるとき末尾に `、未読` / `、途中` / `、完了` を付ける（例: `巻1.epub、EPUB、完了`）。

`Bookshelf.module.css` に追加する。

```css
.statusBadge {
	position: absolute;
	bottom: 0.55rem;
	left: 0.55rem;
	display: grid;
	place-items: center;
	width: 1.6rem;
	height: 1.6rem;
	padding: 0;
	border-radius: 50%;
	background: var(--paper-glass);
	box-shadow: 0 1px 4px var(--cover-shadow-soft);
}
.statusBadge svg {
	width: 1rem;
	height: 1rem;
}
.statusBadge[data-status='finished'] {
	border: 1px solid var(--accent-deep);
	color: var(--accent-deep);
}
.statusBadge[data-status='reading'] {
	border: 1px solid var(--focus);
	color: var(--focus);
}
.statusBadge[data-status='unread'] {
	border: 1px solid var(--control-border);
	color: var(--muted);
}
```

- 位置は左下に固定する。右上は保存ボタン、右下は形式バッジ、シリーズ詳細の左上は最後に読んだ巻のリボンが使っているため。
- `Icon` は `width="20"` の `svg` を描画するので、`.statusBadge svg` で縮める。

### 7.2 本棚の冊数表示（REQ-3）

`Bookshelf.tsx` の `.intro` で、既存の `<p>{books.length} 冊の本 · 条件に合う本 {filtered.length} 冊</p>` の下に次を追加する。

- `statuses` があるとき: `<p>未読 {unread} 冊 · 途中 {reading} 冊 · 完了 {finished} 冊</p>`（`countStatuses(books, statuses)`。絞り込み前の全冊数）
- `statuses` がなく `failed` のとき: `<p>読書状態を取得できません。</p>`
- 読み込み中は何も出さない。

### 7.3 絞り込み（REQ-3、REQ-6）

#### ロジック（`src/lib/library/bookshelf.ts`）

- `BookFilters` に `status?: StatusFilter` と `statuses?: ReadingStatuses` を追加する。
- `filterBooks` で、`status` が `'all'` 以外かつ `statuses` があるとき、`statusOf(statuses, book.id) === status` の本だけを残す。`statuses` がなければ状態で絞らない。
- 既存の判定順（形式 → ジャンル → 検索語）の、ジャンルの直後に入れる。

#### 画面

- `Bookshelf.tsx` の `Bookshelf` で `useReadingStatuses()` を呼び、`useState<StatusFilter>('all')` を追加する。
- 実際に使う絞り込み値は `statuses === undefined ? 'all' : statusFilter` とする（状態を取得できない間に「未読」を選んでも全冊を出す）。
- `filterBooks(books, { query, format: 'all', genre, status, statuses })` に渡す。
- `BookshelfFilterControlsProps` に `status`、`setStatus`、`statusDisabled` を追加する。
- `BookshelfFilterControls.tsx` で、ジャンルの `<label>` の直後に次を追加する。

```tsx
<label>
	読書状態
	<select
		aria-label="読書状態"
		value={statusDisabled ? 'all' : status}
		disabled={statusDisabled}
		onChange={(event) =>
			setStatus(parseStatusFilter(event.currentTarget.value) ?? 'all')
		}
	>
		{statusFilterOptions.map((option) => (
			<option key={option.value} value={option.value}>
				{option.label}
			</option>
		))}
	</select>
</label>
```

- `statusDisabled` は `statuses === undefined` のとき `true`。
- 「条件をクリア」は `status` も `'all'` に戻す。表示条件を `query || genre !== 'all' || status !== 'all'` に変える。
- `OfflineShelf` にも `status` と `statuses` を渡し、`filters` に含める（保存済みの本も同じ条件で絞る）。
- `AllBooks`、`RecentBooks`、`SeriesCarousel` は `BookActions` 経由で `statuses` を受け取り、`BookshelfBook` に渡す。

### 7.4 書籍情報での手動変更（REQ-1）

手動変更は、開いている1冊だけを対象にする。シリーズ詳細には状態アイコンを表示するが、変更用の選択肢は置かない。

- `SeriesDetails` では `useReadingStatuses()` の `statuses` だけを `SeriesBookList` に渡し、`BookshelfBook` に渡す（表紙に状態アイコンが出る）。
- `CurrentBookEditor.tsx` で `useReadingStatuses()` を呼び、書庫にある開いている本の書籍情報フォームへ読書状態の操作を追加する。
- 操作は文字の select ではなく、次のアイコンボタンにする: 未読は `circle`、途中は `clock`、完了は `check`。各ボタンは `aria-label="読書状態を未読にする"` などを持ち、現在の状態だけ `aria-pressed="true"` と強調表示にする。
- `statuses` が `undefined` の間、またはその本が `savingIds` にある間は無効にする。現在と同じ状態を押しても送らない。違う状態を押したときだけ `setStatus(book.id, status)` を呼ぶ。
- `error` があれば、アイコンボタンの下に `<p role="alert" className={styles.error}>{error}</p>` を出す。
- 書籍情報の skeleton には読書状態の行も含め、読み込み完了時に下の設定が動かないようにする。

## 8. 変更するファイル

| ファイル                                                                                                                                                                                       | 変更                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `db/schema.ts`                                                                                                                                                                                 | 3.1 のテーブル                                                                                                    |
| `db/migrations/*`                                                                                                                                                                              | 3.2 で生成し、4.2 の SQL を追記                                                                                   |
| `src/server/reading-status.ts`                                                                                                                                                                 | 新規（5）                                                                                                         |
| `src/routes/api.reading-status.ts`、`src/routes/api.reading-status.$id.ts`                                                                                                                     | 新規（5.1）                                                                                                       |
| `src/mocks/handlers.ts`                                                                                                                                                                        | 5.5                                                                                                               |
| `src/lib/library/reading-status.ts`                                                                                                                                                            | 新規（6.1、6.2 の再送）                                                                                           |
| `src/lib/reader/status-reporter.ts`                                                                                                                                                            | 新規（6.2）                                                                                                       |
| `src/components/reader/reader-session.ts`、`Reader.tsx`、`open-reader-file.ts`、`reader-navigation.ts`（`updateZip` の戻り値、`scheduleTurn`・`scheduleSeek` での報告）、`ReaderLifecycle.tsx` | 6.2                                                                                                               |
| `src/components/library/use-reading-statuses.ts`                                                                                                                                               | 新規（6.3）                                                                                                       |
| `src/components/library/library-sources.ts`                                                                                                                                                    | `useReaderCloses` を export、6.2 の `clearPendingStatuses` の購読                                                 |
| `src/lib/library/bookshelf.ts`                                                                                                                                                                 | 7.3                                                                                                               |
| `src/components/library/BookCard.tsx`、`Bookshelf.module.css`                                                                                                                                  | 7.1                                                                                                               |
| `src/components/library/Bookshelf.tsx`、`BookshelfFilterControls.tsx`、`bookshelf-types.ts`、`BookshelfResults.tsx`、`BookshelfBookSections.tsx`、`OfflineShelf.tsx`                           | 7.2、7.3                                                                                                          |
| `src/components/library/SeriesDetails.tsx`、`CurrentBookEditor.tsx`、`CurrentBookEditor.module.css`                                                                                            | 7.4                                                                                                               |
| `vitest.config.ts`                                                                                                                                                                             | `exclude` に `src/server/reading-status-d1.test.ts` を追加                                                        |
| `README.md`                                                                                                                                                                                    | 本棚の説明に読書状態・絞り込み・手動変更を追記                                                                    |
| `docs/r2-manual.md`                                                                                                                                                                            | 本を作り直して ID が変わる場合、`reading_positions` に加えて `reading_statuses` の `book_id` も移し替える旨を追記 |
| `AGENTS.md`                                                                                                                                                                                    | D1 テストの説明に `src/server/reading-status-d1.test.ts` を追記                                                   |

### 8.1 触らないもの

- `src/server/reading-positions.ts`、`src/lib/reader/positions.ts` 系の読書位置同期（状態の書き込みは別経路にする）
- `src/lib/library/catalog*.ts`（書庫の取得）
- `public/sw.js`（`/api/reading-status` をキャッシュしない）
- `.github/workflows/ci-cd.yml`（`test:d1` は `src/server/*-d1.test.ts` の glob で新テストを拾う）
- 既存の UI 文言と `aria-label`（7.1 の未読時の規則を含む）
- `useEffect` / `useLayoutEffect` は使わない（`AGENTS.md`）

## 9. テスト

### 9.1 ユニットテスト（Vitest）

`src/lib/library/reading-status.test.ts`:

- `parseStatuses` が不正な `bookId`・`status` の要素を捨て、形の違う入力で `undefined` を返す
- `statusOf` が行のない本を `unread` にする
- `countStatuses` が3状態を数える
- `fetchStatuses` が 401・403 を `denied: true`、500 と通信エラーを `denied: false` にする
- `sendStatusWrite` が送信前に保留を保存し、成功で消し、失敗で残す。`finished` を `start` で上書きしない。`waitStatusWrites` が送信中の書き込みの終了を待つ
- `flushStatusWrites` が成功分だけ消し、中断された `signal` で残りを送らない
- `takePendingStatus` と `restorePendingStatus` が保留を取り出して戻す。`clearPendingStatuses` がすべて消す
- （`fetch` と `localStorage` は最小限のスタブにする）

`src/components/library/use-reading-statuses.test.ts`（フックではなく、フックが使うストア生成関数と `setStatus` の処理を、React なしで呼べる関数に切り出してテストする）:

- `load` が `waitStatusWrites` と `flushStatusWrites` の後に GET する
- GET が 403 なら前回の `statuses` を捨て、500 なら残す
- 書庫の拒否（`notifyCatalogDenied()`）で `statuses` が捨てられる
- `setStatus` が成功時は新しい値を保ち、失敗時はその本の値と保留を戻して `error` を設定する
- 送信中の本への2回目の `setStatus` は何もしない

`src/lib/reader/status-reporter.test.ts`:

- 途中の報告で `start` を1回だけ送る
- 最後の報告で `finished` を1回だけ送り、その後の報告では何も送らない
- 最初の報告が最後のページなら `start` を送らない

`src/lib/library/bookshelf.test.ts` に追加:

- `status: 'unread'` で行のない本だけ、`'finished'` で完了の本だけが残る
- `statuses` がないときは `status` を無視する

### 9.2 D1 テスト（`src/server/reading-status-d1.test.ts`、Miniflare）

`src/server/read-later-d1.test.ts` を参照テンプレートにする。マイグレーションは既存の全ファイルと新規ファイルを順に適用する。

- POST で `reading` が作られ、`finished` の行には POST しても変わらない
- PUT で `reading`/`finished` に変わり、DELETE で行が消える。GET が新しい順に返す
- 別の `sub` の行が見えない・変わらない
- POST は本文の `reportedAt` を `updated_at` に保存する。`reportedAt` 付きの PUT は、行の `updated_at` が `reportedAt` より新しければ変えず、古ければ `updated_at` も `reportedAt` に更新する。`reportedAt` なしの PUT は常にサーバーの現在時刻で更新する
- 不正 ID 400、`Origin` 不一致 403、`Origin` なし 403、PUT・POST の `Content-Type` 違い 415、不正本文 400（`status` 不正、POST の `reportedAt` なし、`reportedAt` が負数・小数・文字列）、1KB 超の本文 413、未対応メソッド 405（`Allow` ヘッダー）、認証なし 401
- GET と PUT で D1 が例外を投げると 503（`env.DB` の `prepare` が例外を投げる最小のスタブを渡す）
- データ移行: 新規マイグレーションを適用する前に `reading_positions` に `updated_at` が `0`・`1796440664`・`1796440665` の行を入れ、適用後に 4.1 の条件どおり振り分けられる（順に完了・完了・途中）

### 9.3 E2E

既存テストと同じく `page.route` で API を差し替える。

1. 本棚: 完了・途中・未読の本が1冊ずつある。3冊とも表紙に文字のない状態アイコンが見える。冊数表示が `未読 1 冊 · 途中 1 冊 · 完了 1 冊`。「読書状態」で「未読」を選ぶと未読の本だけ、「条件をクリア」で全冊に戻る。シリーズ詳細には手動変更用の選択肢がない。書籍情報では `読書状態を完了にする` を押すと `PUT /api/reading-status/<id>` が `{"status":"finished"}` で送られる。
2. 読書画面: 2ページの ZIP（`makeZip(2)`）を開いた時点では `/api/reading-status/<id>` へのリクエストが0件。`turnPage` で最後のページに進むと、`PUT` が1件だけ送られ、本文の `status` が `finished`、`reportedAt` が数値である。既存の「shows a close card at the end when there is no next volume」と同じ準備を使う。

`/api/reading-status` を差し替えていない既存 E2E では、状態の取得は失敗扱いになり、表示は変わらない（7.2 の「読書状態を取得できません。」だけが増える）。既存 E2E がこの文言で壊れる場合は、壊れたテストに `/api/reading-status` の route を追加して直す。テストを skip にしない。

### 9.4 Mutation testing（任意）

`AGENTS.md` の手順に従い、実行できる範囲で `vp run test:mutator --include src/lib/library/reading-status.ts` を実行する。`mutator.config.json` は変更しない。Survived の扱いは `AGENTS.md` の基準に従い、結果を PR 本文に書く。

## 10. 完了条件

次をすべて満たしたら完了とする。

1. 移行 SQL が 4.2 のとおり（`updated_at <= 1796440664` を完了）になっており、書名・本の ID・本番の件数をどこにも書いていない
2. `vp check`、`vp exec tsc --noEmit`、`vp test --config vitest.config.ts` が通る
3. `vp exec void db migrate` がローカルで通り、`vp run test:d1` が通る
4. `CI=true vp run test:e2e --workers 1` が通る
5. `vp lint` で `useEffect` 禁止ルールに違反しない
6. `rg -o 'var\(--[a-z0-9-]+\)' src` で未定義の色変数を参照していない
7. `http://localhost:5173/?mock=1` の本棚で、状態アイコン・冊数・絞り込みが動き、開いた本の書籍情報で状態を変更できる。スマートフォン幅（390px）で表紙のアイコンとフッターがはみ出さない（`scrollWidth <= clientWidth`）
8. PR 本文に、見た目の変更点（左下の状態アイコン）と 9.4 の結果を書く
9. 本番 D1 と Cloudflare R2 に書き込んでいない

## 11. 実装順

1. スキーマ・マイグレーション・D1 テスト（3、4、9.2）
2. サーバー API・ルート・MSW（5）
3. クライアントライブラリとユニットテスト（6.1、9.1）
4. 読書画面の自動書き込み（6.2）
5. ストアと UI（6.3、7）
6. E2E・ドキュメント更新（9.3、8）
