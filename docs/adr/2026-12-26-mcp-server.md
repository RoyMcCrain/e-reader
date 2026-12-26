# Cloudflare Accessで保護した専用ホストにMCPサーバーを提供する

## 状態

採用（2026-12-26）

## 状況

書庫の検索と読書状態の操作を、MCP クライアントから利用する必要がある。書籍本文と読書位置は外部に公開しない。

## 決定

- Cloudflare Access の Managed OAuth を再利用する。独自の OAuth サーバーは実装しない。
- MCP 専用のホスト `reader-mcp.rrrr.dev` と、専用の audience（`ACCESS_MCP_AUD`）を使う。読書画面用の audience では MCP を通さない。
- Worker は Access の JWT を検証してから MCP を処理する。検証には MCP 用の audience を使い、サービストークンは拒否する。
- 既存の HTTP ハンドラー（書庫、読書状態、読書位置、あとで読む）を、同じプロセス内で同一オリジンの `Request` を作って呼び出す。SQL は複製しない。
- ホストの判定は `hostAllowsPath(url)` の一か所にまとめる。MCP ホストは `/mcp` だけを返し、ほかのホストは `/mcp` を返さない。`localhost` と `127.0.0.1` は開発用に全パスを返す。`/__void/ready` は常に返す。
- MCP は書誌情報と読書状態だけを返す。書籍本文、ダウンロード、表紙、CFI 値は返さない。

採用しなかった選択肢は次のとおり。

- 独自の OAuth サーバー: 認可コード、トークン、失効、クライアント登録を自前で管理する必要があり、Access の保護より弱くなるおそれがある。
- 静的な Bearer トークン: 漏えいすると失効までに全件を読み書きされる。Access のセッションによる期限と失効を使えない。
- 読書画面と同じホストのパス分離: `/mcp` を読書画面と同じホストに置くと、読書画面の audience と CORS の境界が混ざる。ホストで分ければ、Origin と audience の検査を独立に保てる。

## 結果

- Access の設定で、MCP 用の audience と専用ホストを登録する必要がある。
- `ACCESS_MCP_AUD` が未設定の間、MCP は 503 を返す。読書画面の audience には切り替えない。
- 書誌情報と読書状態は、利用者が選んだ MCP サービス（Grok Bot、Muse など）へ送信される。
- Muse との互換性は未確認である。Access が RFC 8707 の `resource` パラメーターを要求するため、Muse が同じ要求を送るかに依存する。
