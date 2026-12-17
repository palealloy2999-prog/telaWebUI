# telaWebUI の構成

2026-12-17、v0.6.2 を基にした構成。変更理由は [DESIGN](DESIGN.md)、信頼境界は [SECURITY](../SECURITY.md)、作業手順は [AGENTS](../AGENTS.md) を参照。

## 実行時の経路

```text
start-ui.cmd → Node.js ランチャー（127.0.0.1）
                   ├─ dist/ を配信 → ブラウザ上の React + Zustand
                   ├─ /launcher/* → 設定、ジョブ、履歴、参照、保存、LLM
                   ├─ /tela/* → 管理中の tela へプロキシ
                   ├─ tela.exe → 動画ジョブ、画像生成・編集、一時成果物
                   └─ llama-server → プロンプト処理
```

ブラウザの再読込、WebUIランチャーの再起動、telaプロセスの交代は別の操作。フロントのビルドだけでは稼働中のNodeのAPIは更新されない。ランチャー再起動でメモリ上のキューは消える。tela再起動でも前プロセスの一時成果物は取得できなくなる。

## コードの境界

| 場所 | 担当 |
| --- | --- |
| `webui/src/App.tsx` | タブ、通知、画面間の連携。エンジン操作とログの表示は `EngineBar.tsx` |
| `useAppSession.ts` | 初期復元、設定・プリセット、稼働状態。動画と画像の両ワークスペースを常に同じ順序で初期化し、購読するストアを選んで固定の `useStore` に渡す |
| `useGenerationActions.ts` | 入力編集、META・履歴復元、Run、LLM操作。生成に必要な値と操作は `GenerationContext` に限定し、非同期結果は開始時の対象へ返す |
| `useJobLifecycle.ts` | ジョブ監視、履歴、保存。タブを移動しても監視と自動保存を重複させないためアプリ全体で一つだけ使う |
| `useGenerationWorkspace.ts`、`store.ts` | 種類ごとのフォーム、参照、下書き、選択プリセット、保存ハンドル。初回表示時の既定プリセット適用も種類別 |
| `GenerationSettings.tsx`、`References.tsx`、`PromptPanel.tsx` | 入力・編集とユーザー操作。参照ドロップとMETA復元の対象は異なる |
| `JobCard.tsx`、`HistoryPanel.tsx`、`JobMedia.tsx` | 進捗、保存、復元、履歴。一時結果と保存済みファイルを区別 |
| `Settings.tsx` | セクションの配置、処理中・未保存状態の集約。実行環境、プリセット、履歴、LLM等は各セクションが編集・保存 |
| `PresetSettings.tsx`、`usePresetEditor.ts` | 編集と保存をフックに集約。選択は `PresetSelector`、モデル・LoRAは `PresetModels`、フォーム既定値と起動フラグは `PresetDefaults` が表示する |
| `useLauncherPolling.ts`、`polling.mjs` | ジョブ差分、稼働状態、開いているログを監視。各監視は前の処理が完了してから次を予約する |
| `shared/job-state.mjs` | 実行中、待機中、保存中、キャンセル可否、履歴への掲載条件を共通判定する |
| `shared/` | ブラウザとNode共通の種類判定、寸法、スケジュール、参照、履歴、META、ComfyUI変換。Reactや画面の翻訳辞書を読み込まない |
| `launcher/server.mjs`、`http.mjs` | 起動時の組み立て、認可後の振り分け、参照整理との排他、終了処理。HTTP入出力・エラー応答・静的配信は `http.mjs` |
| `launcher/engine-manager.mjs`、`engine-lock.mjs` | 管理下のtelaプロセス、内部キー、適用中の設定を保持。キューと手動操作は同じロックで直列化 |
| `launcher/engine-routes.mjs`、`native-client.mjs` | 起動・停止・状態・LLMのAPI。telaへの内部通信とストリーム転送時に認証情報を付与 |
| `launcher/settings-routes.mjs`、`runtime-config.mjs` | プリセット・モデル一覧・設定API。保存済み設定と起動済みの設定を区別 |
| `launcher/job-routes.mjs`、`job-completion.mjs` | ジョブ受付・差分取得・中止・保存通知。手動と自動の出力保存を共通化し、ブラウザ自動保存時は完了通知を待つ |
| `launcher/jobs.mjs`、`queue.mjs`、`native-submit.mjs` | 受付時検証、FIFO実行、telaの動画APIと画像APIへの変換 |
| `launcher/job-updates.mjs`、`webui/src/useLauncherPolling.ts` | `GET /launcher/jobs?since=…` で差分取得。直近256回分の変更IDを保持し、初回・ランチャー再起動・範囲外では一覧を再同期する。引数なしのGETは従来の全件配列を返す。ログ取得は表示中のみ |
| `launcher/user-routes.mjs`、`user-data.mjs`、`history.mjs` | 認可後のユーザー関連API、参照ファイル、永続化と履歴の直列書込 |

## Run から保存まで

1. `App.submit` は対象タブと入力を取得。再実行時は履歴の本文・Seed・プリセットを優先する。参照不足や種類違いは `restore.mjs` が画面更新前に判定する。
2. `submission.ts` は種類と寸法を検査し、`submissionParams` で新規Seedを一度だけ決定する。フォーム復元用の値と、knotsなどを解決した実効値を分ける。参照のバイナリを読む前にリクエストの構造を検査する。
3. 入力は `PUT /launcher/generation`、実行は `POST /launcher/jobs`。入力保存が成功しても、キュー受付や生成の成功を意味しない。後者には種類、履歴用record、起動用preset、送信用payload、保存方針を渡す。
   参照本体は `POST /launcher/references` で保存し、WebUIは入力保存の結果から有効な素材の `{storageKey, type}` だけを順にpayload.refsへ入れる。旧形式のData URIもジョブJSONの上限内で受け付ける。`launcher/reference-body.mjs` は受付時に変換後の容量を計算し、送信時に実体パスを再確認する。読みながらSHA-256を照合し、Base64を分割送信する。待機中に参照ファイルを削除・変更すると該当ジョブは失敗する。
4. ランチャーが再検査し、実際のチェックポイントを履歴にも反映。キューは受付時点のジョブ、プリセット、payload、保存オプションを複製する。モデルのパス解決には実行時のランチャー設定も関わる。モデルファイルそのものは固定されない。
   コマンド作成時は実体フォルダごとに一覧を一度だけ取得する。ジョブ受付・実行準備・再起動・アップスケールの検索では、ランチャー内で最大16フォルダの一覧を3秒間共有する。再利用時にサブフォルダを含む更新日時を確認し、選択ファイルの実体パスとファイル種別は毎回検査する。設定画面で一覧を取得するときは新しく走査する。
5. 実行前にLLMを停止し、必要ならtelaを再起動。動画はジョブを追跡し、画像は参照の有無で生成と編集を使い分ける。種類は明示的に渡す。中止用Signalの有無で推定しない。
6. 自動保存は指定フォルダへの直接保存、またはブラウザの保存完了通知を待つ。生成成功と保存失敗は両立する。保存中を含む実行状態は履歴上限から除外する。

## 状態の寿命

| データ | 置き場所と復元 |
| --- | --- |
| 起動時の移行 | ランチャーとdoctorで `user/.schema` を共有。未作成なら旧配置を取り込み、移行中の版0には対象と退避先IDを記録する。完了した版1では旧配置を再走査しない。欠落や破損時には完了済みの `user/.schema.bak` から復元する。未対応版や復旧できない破損は移行を停止する |
| 最後の入力 | `user/generation.json` と `user/image-generation.json`。参照本体は `user/references/`。ブラウザのフォルダハンドルは別管理 |
| 参照の整理 | `launcher/reference-cleanup.mjs`。手動操作のみ。履歴には有効な参照の保存キーを記録し、旧記録はサイズが一致する候補を残す。生成入力・旧画像バックアップも照合し、キーを共有用METAに含めない |
| キュー | 実行中を含め16件。WebUIからのジョブJSONは2 MiBまで。telaへの送信サイズで1件256 MiB、合計512 MiBまで。これらはプロセスのRAM上限ではない |
| 履歴 | `user/history.json` と `user/image-history.json`。成功分を各既定5件。`history-limits.json` で変更。0件でも直近の結果はジョブ欄から保存可能 |
| 保存結果 | MP4・PNGは指定先に残る。履歴や `saved-videos.json` の索引から外れても本体は消さない。履歴はバックアップではない |
| META | 成果物と一緒に移動する再利用情報。参照本体や管理用起動設定の復旧には使わない |

種類判定の変更時は [引き継ぎの検証表](REFACTOR_HANDOFF.md) と `tests/workspace.test.mjs` を参照。API、画面、METAの一経路だけを修正すると他の経路で混入が再発し得る。
