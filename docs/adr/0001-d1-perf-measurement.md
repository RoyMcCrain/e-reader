# ADR 0001: D1 のクエリ性能はローカルベンチと rows_read で計測する

- 状態: 採用
- 日付: 2026-12-25

## 状況

D1（`src/server/*`）のクエリを改善する前に、改善の効果を比べる手段が必要になった。D1 の計測手段は、測る値と本番との一致度がそれぞれ異なる。

| 手段                                      | 測るもの                            | 本番との一致                                                                            |
| ----------------------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------- |
| D1 `meta`（`duration`、`rows_read`）      | SQL の実行時間、スキャンした行数    | SQL 時間は一致し、ネットワーク時間は含まない。`first()` と `raw()` は `meta` を返さない |
| `EXPLAIN QUERY PLAN`                      | 実行計画                            | 速度は測らない                                                                          |
| Vitest bench（tinybench）                 | 処理を繰り返したときの実行時間      | Miniflare 上ではローカル値                                                              |
| `cf d1 insights` / `wrangler d1 insights` | 本番で重いクエリの上位              | 集計値（サンプリング）。`wrangler` 版は experimental                                    |
| Workers traces                            | 本番の呼び出しごとの SQL 時間と行数 | 一致。ストレージ課金の対象                                                              |
| mitata                                    | JS のマイクロベンチ                 | D1 を扱わない。最後のリリースは 2025-02                                                 |
| `@cloudflare/vitest-plugin`               | workerd 内でのテスト                | ローカル値。テスト基盤の変更が必要                                                      |

## 決定

- ローカルの計測には Vitest bench、Miniflare の D1、`meta.rows_read`、`EXPLAIN QUERY PLAN` を使う。どれも既存の依存（`vite-plus` に入っている Vitest、`miniflare`）で動くため、パッケージを追加しない。実装は `src/server/d1-queries.bench.ts` にあり、`vp run bench:d1` で実行する。
- 実行時間はローカル値なので、変更前後の比較だけに使う。遅くなったかどうかは、環境で変わらない `rows_read` と実行計画で判断する。
- ベンチは CI で実行しない。
- 本番の確認は `cf d1 insights` を手動で使う。
- mitata と `@cloudflare/vitest-plugin` は採用しない。Workers traces は、課金と `db.query.text` に bind 値が含まれるかを確認してから検討する。

## 結果

- 改善の PR では、ベンチの `rows_read` と実行計画を変更前後で比べる。
- 本番のネットワーク時間やレプリカの影響は、このベンチでは分からない。
- 初回計測（改善前）の値。条件は 20 ユーザー、1 人あたり 2,000 冊、シリーズ 50 件、書誌の編集 5,000 件。

| クエリ                                                  | rows_read / 返す行数 | 実行計画                                       |
| ------------------------------------------------------- | -------------------- | ---------------------------------------------- |
| 読書位置の一覧                                          | 4001 / 2000          | 主キーで検索し、`USE TEMP B-TREE FOR ORDER BY` |
| 読書位置の1件取得                                       | 1 / 1                | 主キーで検索                                   |
| 読書状態の一覧                                          | 3335 / 1334          | 主キーで検索し、`USE TEMP B-TREE FOR ORDER BY` |
| 後で読む（本）の一覧                                    | 2001 / 1000          | 主キーで検索し、`USE TEMP B-TREE FOR ORDER BY` |
| 後で読む（シリーズ）の一覧                              | 101 / 50             | 主キーで検索し、`USE TEMP B-TREE FOR ORDER BY` |
| `readEditSnapshot` の書誌の編集                         | 5000 / 5000          | `SCAN library_book_edits`                      |
| シリーズ名変更時の `read_later_series WHERE series = ?` | 1000 / 20            | `SCAN read_later_series`                       |

## 参考

- https://developers.cloudflare.com/d1/worker-api/return-object/
- https://developers.cloudflare.com/d1/observability/metrics-analytics/
- https://developers.cloudflare.com/workers/observability/traces/spans-and-attributes/
- https://vitest.dev/guide/benchmarking
