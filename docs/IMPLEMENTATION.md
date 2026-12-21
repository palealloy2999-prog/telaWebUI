# 実装・確認メモ

## 基準

- 参照仕様: `tela_webui_spec_2026-12-11.md`。添付文書は製品仕様として参照し、実機レビュー・生成確認は人間側とする記載に従って構築した。
- 対応基準は sfumato-ai/tela v0.5.26（`653beed`）のMiniMax H3とH3 Image。Windows cu128・cu134のZIPを公式リリースのSHA-256と照合。配布物と展開後の検証値は `scripts/setup/manifest.json` と `runtime-hashes.json` を参照。
- `native/src/engine/options.cpp` の `parse_with_auto_preset` は標準チェックポイントと同名の場合にも既定プリセットを適用し得る。`--lora none` を先に渡して自動適用を抑え、選択済みLoRAを順番に追加する。管理下のプロセスには `TELA_OFFLINE=1` を渡し、モデル取得はセットアップ側で行う。
- 添付で言及された別ファイル `tela_serve_api_contract_2026-12-11.md` は未提供。代わりに同バージョンの `native/apps/tela/serve/{routes,jobs,http}.cpp`、`render_spec.cpp`、`core/parse.h`、`engine/options.cpp`、`models/h3/options.cpp` の実装を確認。
- 上流telaは改変せず、`tela/` に参照用ソースを保持。独自WebUI・ランチャーはルートに分離。

## 仕様上の選択と差分

- WebUIは5174、telaは8765、いずれも127.0.0.1。履歴・直近生成時のフォーム・参照データ・自動保存設定はuser配下。旧ブラウザ保存先ハンドルのみIndexedDB。自動保存は既定ON。
- リクエストの許可キーは `webui/src/request.mjs` に集約。SSEは `progress/completed/failed` のJSONをそのまま解釈し、再接続に加えてジョブ単体GETで補完する。
- 既存モデルの配置に応じ、区分ごとのディレクトリジャンクションを `user/model-view` に置き、それをCOMFYUI_MODELSに設定。モデルルートはuser/launcher.config.jsonに保持する。起動用モデルはランチャーで実在・一意性を確認して絶対パスに解決する。
- モデル書き込み領域はuser内に分離。`--models` は使わない。参照ジャンクションを消すときもリンク自体だけを解除し、モデルフォルダを再帰削除しない。
- LoRAは初期値なし。存在しないPikaアダプターのダウンロードや既存ファイルの量子化は実行しない。Steps・CFG・Samplerのフォーム既定値はプリセットのdefaultsで設定し、設定画面の専用欄から編集する。未設定時のSamplerはlcm。一覧はnativeヘッダーのsampler_namesからprebuild/predevで生成する。
- WebUIのquant選択肢は従来の範囲を維持。ditは `bf16/int8/w4a4/w4a8/nvfp4/nvfp4a8`、textは `auto/bf16/int8/int4/w4a8/nvfp4/nvfp4a8`、vae-video-decは `int8/int8:bf16/int4`。チェックポイントとの組み合わせによる実行可否はtelaが最終検証する。
- WebUIでは各quantの既定値をautoとし、dit/textはヘッダーの対象レイヤーのdtype・量子化テンソル構造から解決する（ファイル名は使用しない）。vae-video-decのautoはCLIフラグを省略してtela既定値を使う。手動指定は自動判別より優先し、そのまま渡す。
- NVFP4 textにint8を指定したことによる起動失敗を実ログで確認し、設定を修正してReadyを確認。起動時のエラーは一般的な「起動失敗」だけでなく、エンジンが出した診断を画面に表示するよう修正した。
- 時間入力は24fps固定で、ユーザー指定の5 modulo 17の式によりフレーム数へ変換する。解像度は指定の比率9種とMpx16種から算出し、幅・高さをそれぞれ32の倍数へ丸める。旧履歴のsize/framesは復元・再実行時にそのまま使う。sheet/guide megapixelsは空欄が初期値。
- seedモードは生成ボタン押下時に適用し、ジョブには確定したseedを保存する。履歴の再実行はモードを再適用しない。自動保存の初期値はONで、保存済みの明示設定は保持する。
- v0.5.26 の動画プレビューは `preview_available` と `preview_seq` で更新を検出し、`GET /v1/videos/{id}/preview` の単一 PNG をジョブ表示中だけ直近8枚・合計8 MiBまで保持する。2枚以上は同じ位置に重ねて4 fpsで表示を切り替え、入れ替え・表示終了時に object URL を解放する。プレビューにはステップ番号を表示しない。方式名は推測しない。独自版の複数コマのプレビューには、先頭と末尾を完成動画の1フレーム目と最終フレームに合わせ、間を等分した換算値とバーを表示する。方式名は linear の場合に限り表示する。設定は preferences.json に保存し、履歴・META から除外する。
- v0.5.26 では生成とアップスケールの進捗を 18～85% の中で 3:1 に配分する。工程名は概算で、68% は境界の両側で返り得る。旧版の 99% 待機表示は旧版に限定する。
- `/launcher/defaults` はtela 0.5.26の実装とモデルヘッダー・起動引数からSteps/CFG/Samplerの既定値を返す。解決できない形式・外部起動では未知として返す。表示しただけの既定値をHTTP生成リクエストへ追加しない。
- 後続のUI変更により、生成画面は上記サーバ既定値APIを使わず、ユーザーが設定したフォーム既定値を使う。API自体は互換性のため保持する。
- 生成前に直近入力をuser/generation.jsonへ原子的に保存する。参照本体はSHA-256をキーとしてuser/references配下へ保存し、復元時はFileとobject URLを作り直す。初回の設定取得が復元済み入力を上書きしないよう初期化を制御する。保存に失敗した場合は生成を送信せず理由を表示する。旧IndexedDBの保存内容はディスク側にデータがない場合だけ取り込む。
- 保存先フルパスはuser/launcher.config.jsonのsaveDirectoryに保存する。POST /launcher/save-outputは設定済み保存先だけを使い、本文から保存先パスを受け付けない。ジョブID・seed・日時を検証してファイル名を生成し、telaのMP4をストリーム保存する。排他作成で上書きを防ぎ、失敗時には自分で作成した途中ファイルだけを削除する。空欄の場合は既存のブラウザ保存へ戻る。
- 成果物のJSONサイドカーは作らず、選択時のみMP4のUUID boxへバージョン付きWebUI用METAを追加する。[ISO BMFFの拡張機構](https://www.loc.gov/preservation/digital/formats/fdd/fdd000079.shtml)を使い、既存の映像・音声データとオフセットを維持する。末尾size=0のboxはサイズを明示してから追加する。復元はブラウザでbox単位に読み、動画全体を展開せず、METAを2MiB以下に制限する。設定済み保存先・ブラウザ保存先の両方で同じ形式を使う。
- ドロップ/ファイル選択時にMETA付きMP4ならフォームを復元し、通常の動画なら参照へ追加する。起動設定は設定画面へ読み込むだけで、自動起動・再起動はしない。参照本体は同梱せず不足分を案内する。チェック状態はuser/preferences.jsonへ保存し、自動保存も同じチェック状態を参照する。
- 保存時にジョブIDとMP4のパスの対応をuser/saved-videos.jsonへ記録し、履歴再生では保存済み動画を優先する。GET/HEAD /launcher/saved-videos/:idは登録済みファイル、または現在の保存先内にある既存履歴のMP4だけを配信し、要求から任意のパスを受け取らない。realpathで参照先を検証し、単一Range・suffix Range・HEADに対応する。ブラウザ保存先は保存済みDirectoryHandleからFileを読み、object URLを破棄する。
- 大きい参照はdata URIの本文サイズをチェックし、256MiB超を送信前に拒否する。APIアダプターを切り出してあり、将来のmultipart対応はその境界で追加できる。現時点はJSON送信のみ。
- ローカルAPIはOrigin / Host / Fetch Metadataも検証する。シェルは介さずargv配列で起動し、extraFlagsでもローカル限定の管理項目は上書き不可。
- 起動・停止操作を直列化し、旧子プロセスの終了確認後に起動する。Windowsはtaskkillによる通常終了要求の後、猶予が切れた場合に強制終了する。自分が起動したPID以外は停止しない。

## 確認

- 型チェック、本番ビルド、ESLint、Stylelint。
- Nodeテスト: プリセット検証、参照採番・復元、リクエスト許可リスト、既存モデルの非コピー参照、曖昧な名前の拒否、Origin/Host検証、SSEの即時中継、大きい本文の中継、Rangeヘッダー、外部プロセス保護。
- モック子プロセスでready待ち、キューが残る場合の再起動拒否、確認済み再起動、PIDの入替と停止を検証。
- 子プロセステストは通常テストに含める。最小の有効なsafetensorsデータで量子化の自動判定を通し、起動だけをコミット済みNodeフィクスチャへ差し替える。検知対象となった一時ファイルserveは作成・実行しない。停止・再起動は実際の所有子プロセスに対して検証する。
- 実telaのdoctorでGPU、FFmpeg/ffprobe、H3チェックポイント、テキストエンコーダーとVAE、キャッシュ書き込みを認識。個別環境の診断結果はuser配下に保存する。

実モデルのロードは今回の修正でReadyまで確認。未実施: 実生成、モデル切替時のLoRA範囲と時間、長時間生成のSSE、実VRAM解放量、速度比較、ChromeでのD&D・IndexedDB・File System Access API・再生の操作確認。検証に生成ジョブは投入していない。
