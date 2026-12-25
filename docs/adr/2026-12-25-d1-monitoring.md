# D1 の本番の性能は Cloudflare Monitors で監視する

## 状態

採用（2026-12-25）

## 状況

`2026-12-25-d1-perf-measurement.md` では、本番の確認に `cf d1 insights` を手動で使うと決めた。手動の確認だけでは、遅いクエリや読み取り行数の急増に、誰かが確認するまで気付けない。

監視の方法として次を比べた。

| 方法                      | 長所                                                                                             | 短所                                                                                                  |
| ------------------------- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Cloudflare Monitors       | Cloudflare が SQL API のクエリを定期実行し、条件を満たしたらメールで通知する。コードも CI も不要 | 設定が Cloudflare 側にあり、リポジトリに残らない                                                      |
| GitHub Actions の定期実行 | 設定がリポジトリに残る                                                                           | Account Analytics Read 権限の API トークンを secret に追加する必要がある。通知は job の失敗メールだけ |
| PR の CI                  | —                                                                                                | insights は本番のデータで、PR の変更と関係しない                                                      |

Monitors は API では alert type `custom_analytics` の通知ポリシーとして扱われ、`cf alerting policies create` で作れる。

参考: [Monitors](https://developers.cloudflare.com/notifications/monitors/)、[D1 で高くつくクエリを見つける](https://developers.cloudflare.com/d1/observability/find-expensive-queries/)

## 決定

Cloudflare Monitors で次の 2 つを監視する。通知先はアカウントの予算アラートと同じメールアドレスにする。

| ポリシー名                | 値                                   | 条件                                | 判定の間隔 |
| ------------------------- | ------------------------------------ | ----------------------------------- | ---------- |
| `e-reader D1 p95 latency` | `e-reader-db` のクエリ実行時間の p95 | 直近 1 時間で 50 ms を超える        | 15 分ごと  |
| `e-reader D1 rows read`   | `e-reader-db` の rows_read の合計    | 直近 24 時間で 1,000,000 行を超える | 1 時間ごと |

しきい値の理由は次のとおり。

- 50 ms: 改善前の読書状態の一覧（p95 92 ms）を検出できる。2026-12-25 時点の p95 は約 0.5 ms。
- 1,000,000 行: 無料枠の上限（1 日 5,000,000 行）の 2 割。上限に達すると D1 にクエリを実行できなくなるため、その前に気付けるようにする。2026-12-18〜25 の 7 日間の合計は約 290,000 行。

ポリシーは `cf alerting policies create --body '<JSON>'` で作る。p95 のポリシーの JSON は次のとおり。rows read のポリシーは、SQL を `SELECT SUM(rowsRead) AS value ...` に、値を `1000000` に、期間を `24h` に、判定の間隔を `1h` に変える。

```json
{
	"name": "e-reader D1 p95 latency",
	"alert_type": "custom_analytics",
	"enabled": true,
	"mechanisms": { "email": [{ "id": "<通知先のメールアドレス>" }] },
	"filters": {
		"source": ["sql_api"],
		"selectors": [
			"SELECT quantileWeighted(0.95, queryDurationMs, sampleInterval) AS value FROM events.d1Queries WHERE accountTag = '<アカウント ID>' AND databaseId = '<e-reader-db の ID>'"
		],
		"alert_trigger_preferences": ["threshold"],
		"alert_trigger_preferences_operator": [">"],
		"alert_trigger_preferences_value": ["50"],
		"alert_trigger_preferences_short_window": ["1h"],
		"execution_interval": ["15m"]
	}
}
```

Monitor の SQL には `accountTag` の条件が必要になる。`cf sql query` で同じ SQL を試すときは、`accountTag` の条件を外して `--scope-account` で指定する。

## 結果

- 遅いクエリや読み取り行数の急増を、手動で確認しなくてもメールで知ることができる。
- 設定は Cloudflare 側にだけある。しきい値を変えたら、この ADR を置き換える新しい ADR を書く。
- アクセスがない時間帯は SQL が行を返さないため判定されない。アクセスがないことで誤って通知されることはない。
- 2026-12-25 時点では、しきい値を超えたことがなく、実際に通知が届くかは確認していない。
