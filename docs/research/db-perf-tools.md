# DB パフォーマンス計測ツールの比較

調査日: 2026-12-25。対象はサーバー側の Cloudflare D1（`src/server/*`）。ブラウザー側の wa-sqlite（`src/lib/library/catalog-db.ts`）は別途扱う。

## 前提: 各ツールが測る値

| 値                                                  | 含むもの                                        | 含まないもの                       |
| --------------------------------------------------- | ----------------------------------------------- | ---------------------------------- |
| D1 `meta.duration` / `meta.timings.sql_duration_ms` | DB 内の SQL 実行時間（ms）                      | Worker と D1 間のネットワーク時間  |
| D1 `meta.rows_read` / `rows_written`                | スキャン・書き込みした行数（課金の基準）        | —                                  |
| `performance.now()` の差分                          | 本番では I/O を含む実時間。CPU 処理中は進まない | ローカルとは挙動が違うため比較不可 |
| insights / GraphQL                                  | 本番の集計値（サンプリングあり）                | 1回ごとの正確な値                  |

`run()` / `all()` / `batch()` は `meta` を返すが、`first()` と `raw()` は返さない。`exec()` は `count` と `duration` だけを返す。

## 候補の比較

| ツール                                    | 測るもの                                                          | 本番レイテンシとの一致         | 現状                                              | 導入コスト                   |
| ----------------------------------------- | ----------------------------------------------------------------- | ------------------------------ | ------------------------------------------------- | ---------------------------- |
| D1 `meta`                                 | SQL 時間、正確な行数                                              | SQL 時間は一致、RTT は含まない | 安定 API                                          | 依存追加なし                 |
| `EXPLAIN QUERY PLAN`                      | 実行計画（`SEARCH ... USING INDEX` か `SCAN` か）                 | 速度は測らない                 | SQLite 標準                                       | 依存追加なし                 |
| Vitest bench（tinybench）                 | JS 関数の繰り返し実行時間、p75/p99                                | Miniflare 上ではローカル値     | vitest 5.1.2（`vite-plus` 同梱）、tinybench 6.2.x | 依存追加なし                 |
| mitata                                    | マイクロベンチの統計                                              | D1 とは無関係                  | 最終リリース 1.0.34（2025-02-04）                 | 依存追加が必要               |
| `@cloudflare/vitest-plugin`               | workerd 内でテスト・ベンチ                                        | ローカル値                     | 1.13.2（旧 vitest-pool-workers）                  | 依存とテスト基盤の変更が必要 |
| `cf d1 insights` / `wrangler d1 insights` | 本番の重いクエリ上位、`queryEfficiency`                           | 集計値（サンプリング）         | `wrangler` 版は experimental                      | 依存追加なし（CLI）          |
| D1 Index recommendations                  | インデックス提案                                                  | —                              | beta、Workers AI 送信の opt-in が必要             | 設定変更                     |
| Workers traces                            | 呼び出しごとの `sql_duration_ms`、`rows_read`（`first()` も含む） | 一致                           | 2026-12-01 からストレージ課金対象                 | `void.config.ts` の設定変更  |

## このリポジトリへの採用方針

1. **ローカルの計測は Vitest bench + Miniflare D1 + `meta.rows_read` + `EXPLAIN QUERY PLAN`。** すべて既存の依存（`vite-plus` 同梱の vitest、`miniflare`）で動くため、パッケージを追加しない。時間はローカル値なので相対比較だけに使い、回帰の判定は環境に左右されない `rows_read` と実行計画で行う。
2. **mitata は採用しない。** D1 を扱わず、1年以上リリースがないため。
3. **`@cloudflare/vitest-plugin` は今は採用しない。** 既存の D1 テストは Node 上の Miniflare で動いており、ベンチのためだけにテスト基盤を変える理由がない。
4. **本番の確認は `cf d1 insights`（または `wrangler d1 insights`）を手動で使う。** 本番で重いクエリを見つけてから、ローカルベンチで改善を検証する。
5. **Workers traces は必要になった時点で検討する。** 課金が発生し、`db.query.text` に bind 値が含まれるかを確認していないため。

実装は `src/server/d1-queries.bench.ts`、実行は `vp run bench:d1`。

## 初回計測（改善前の基準値）

20 ユーザー、1 人あたり 2,000 冊、シリーズ 50 件、書誌の編集 5,000 件で計測した。

| クエリ                                                  | rows_read / 返す行数 | 実行計画                                       |
| ------------------------------------------------------- | -------------------- | ---------------------------------------------- |
| 読書位置の一覧                                          | 4001 / 2000          | 主キーで検索し、`USE TEMP B-TREE FOR ORDER BY` |
| 読書位置の1件取得                                       | 1 / 1                | 主キーで検索                                   |
| 読書状態の一覧                                          | 3335 / 1334          | 主キーで検索し、`USE TEMP B-TREE FOR ORDER BY` |
| 後で読む（本）の一覧                                    | 2001 / 1000          | 主キーで検索し、`USE TEMP B-TREE FOR ORDER BY` |
| 後で読む（シリーズ）の一覧                              | 101 / 50             | 主キーで検索し、`USE TEMP B-TREE FOR ORDER BY` |
| `readEditSnapshot` の書誌の編集                         | 5000 / 5000          | `SCAN library_book_edits`                      |
| シリーズ名変更時の `read_later_series WHERE series = ?` | 1000 / 20            | `SCAN read_later_series`                       |

## 出典

- https://developers.cloudflare.com/d1/worker-api/return-object/
- https://developers.cloudflare.com/d1/observability/metrics-analytics/
- https://developers.cloudflare.com/workers/observability/traces/spans-and-attributes/
- https://vitest.dev/guide/benchmarking
- npm registry（`pnpm view`、2026-12-25 取得）: vitest 5.1.2、tinybench 6.2.6、mitata 1.0.34、@cloudflare/vitest-plugin 1.13.2、miniflare 5.20261217.1

Workers traces の課金開始日と D1 Index recommendations の仕様は Grok の要約（Cloudflare docs を引用）によるもので、本文は未確認。
