# D1 のクエリ性能はローカルベンチと rows_read で計測する

## 状態

採用（2026-12-25）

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

参考: [D1 の戻り値](https://developers.cloudflare.com/d1/worker-api/return-object/)、[D1 の metrics と insights](https://developers.cloudflare.com/d1/observability/metrics-analytics/)、[Workers traces の span 属性](https://developers.cloudflare.com/workers/observability/traces/spans-and-attributes/)、[Vitest の benchmarking](https://vitest.dev/guide/benchmarking)

## 決定

ローカルの計測には Vitest bench、Miniflare の D1、`meta.rows_read`、`EXPLAIN QUERY PLAN` を使う。どれも既存の依存（`vite-plus` に入っている Vitest、`miniflare`）で動くため、パッケージを追加しない。実装は `src/server/d1-queries.bench.ts` にあり、`vp run bench:d1` で実行する。ベンチは CI で実行しない。

実行時間はローカル値なので、変更前後の比較だけに使う。遅くなったかどうかは、環境で変わらない `rows_read` と実行計画で判断する。本番の確認は `cf d1 insights` を手動で使う。

次の手段は採用しない。

- mitata: D1 を扱わず、1年以上リリースがない。
- `@cloudflare/vitest-plugin`: 既存の D1 テストは Node 上の Miniflare で動いており、ベンチのためだけにテスト基盤を変える理由がない。
- Workers traces: 課金が発生し、`db.query.text` に bind 値が含まれるかを確認していない。確認してから改めて判断する。

## 結果

- D1 を変更する PR では、`vp run bench:d1` の `rows_read` と実行計画を変更前後で比べられる。
- 依存を追加せずに済む。
- 本番のネットワーク時間やレプリカの影響は、このベンチでは分からない。本番の傾向は `cf d1 insights` で別に確認する必要がある。
- ベンチの SQL は本番コードの SQL を写したものなので、本番コードを変えたらベンチも合わせて変える必要がある。
