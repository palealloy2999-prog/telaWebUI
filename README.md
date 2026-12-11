# telaWebUI

MiniMax-H3 / Ref2VA向けのローカルWebUIとWindows用ランチャーです。[tela](https://github.com/sfumato-ai/tela)を別プロセスで起動し、参照メディア・プロンプト・生成設定・キュー・履歴を操作できます。既存のモデルフォルダを参照して使います。

<img width="974" height="779" alt="image" src="https://github.com/user-attachments/assets/95dc0930-7ff2-475c-9c09-213d23da0c4f" />


## 動作環境

- Windows x64、NVIDIA GPU、利用するtelaビルドに対応したドライバー
- Node.js 24 LTS、Git、FFmpeg / ffprobe
- telaの対応モデル一式（チェックポイント、テキストエンコーダー、VAEなど）。モデルごとの利用条件と必要メモリを確認してください。
- ChromeまたはChromium系ブラウザ

確認に使用した組み合わせはtela **v0.5.19 / Windows cu134**、Node.js **v24.16.0**です。このリポジトリにはtela本体、Node.js、FFmpeg、モデル、個人設定を含みません。

## インストールと環境構築

### 1. WebUIを取得

```powershell
git clone https://github.com/palealloy2999-prog/telaWebUI.git
cd telaWebUI
```

### 2. 実行ファイルを配置

次の構成になるように、各配布元から取得して展開します。

```text
telaWebUI/
  runtime/
    node/             # node.exe、npm.cmd、およびNode配布物一式
    tela/
      bin/tela.exe    # telaアーカイブ内の構造を保持
      assets/         # DLLや補助ファイルも含め配布物一式を保持
      ...
    tools/
      ffmpeg.exe
      ffprobe.exe
```

- [Node.js v24.16.0](https://nodejs.org/dist/v24.16.0/)のWindows x64 ZIPを展開し、中身を `runtime/node/` に配置します。
- [tela v0.5.19のリリース](https://github.com/sfumato-ai/tela/releases/tag/v0.5.19)からGPU・ドライバーに合うWindows x64ビルドを取得し、配布物一式を `runtime/tela/` に配置します。配布元のチェックサムと照合してください。
- [FFmpeg公式ダウンロード案内](https://ffmpeg.org/download.html)にあるWindows配布元から取得し、`ffmpeg.exe` と `ffprobe.exe` を `runtime/tools/` に配置します。

既存の実行ファイルを使用する場合も、この配置にそろえます。モデル本体をこのリポジトリへコピーする必要はありません。

### 3. 依存関係をインストールしてビルド

リポジトリのルートで実行します。

```powershell
$env:Path = "$PWD\runtime\node;$env:Path"
& .\runtime\node\npm.cmd ci
& .\runtime\node\npm.cmd run build
```

npmキャッシュも `user/npm-cache/` に保存します。

### 4. モデルと起動設定

1. `start-ui-only.cmd` をダブルクリックします。
2. ブラウザで **http://127.0.0.1:5174** を開き、「設定」を選択します。
3. 「既存モデルルート」にモデルフォルダのフルパスを指定します。成果物の保存先もここで指定できます。
4. モデルの配置がComfyUI標準と異なる場合は「モデルフォルダの対応」に、ルートからの相対フォルダを設定します。
5. プリセットのチェックポイント、テキストエンコーダー、必要なLoRAを選択します。付属プリセットは例なので、所有モデルに合わせて変更してください。
6. 設定を保存し、設定画面のtela再起動操作で起動します。Readyになるまで待ちます。

初回起動時に共有用テンプレートから `user/launcher.config.json` と `user/presets/` を作成します。モデルルートの初期値は空欄です。量子化の初期値は `auto` で、手動指定を優先します。Steps・CFG・Samplerの既定値は設定画面で変更でき、Samplerの初期値は `lcm` です。

モデルのフォルダ対応例（値は各自の配置に合わせます）：

```json
{
  "diffusion_models": "DiffusionModels/minimax",
  "text_encoders": "TextEncoders/minimax",
  "vae": "VAE/minimax",
  "loras": "Lora/miniMaxH3"
}
```

`user/model-view/` には既存モデルへのディレクトリ参照リンクを作成します。モデル本体のコピー・変換・ダウンロードは行いません。同名モデルが複数見つかった場合は起動前に選択を拒否します。

## 起動・再起動・終了

- **通常起動:** `start.cmd` をダブルクリックします。WebUIとtelaを起動します。
- **UIのみ:** `start-ui-only.cmd` を使用します。モデルの設定や起動エラーの修正に使えます。
- **エンジンの再起動:** 設定画面で保存してtelaを再起動します。
- **ランチャー全体の再起動:** 必要な動画を保存してから `restart.cmd` を実行します。一時動画やジョブがある場合は確認を表示します。
- **終了:** 起動したコンソールで **Ctrl+C** を押します。ランチャーと、そのランチャーが起動したtelaを終了します。
- **telaのみ停止:** 画面下部の「tela停止」を使います。WebUIは動作を続けます。再起動する場合は隣の「tela再起動」を使います。

WebUIは既定で `127.0.0.1:5174`、telaは `127.0.0.1:8765` に限定して待ち受けます。別途起動されたtelaを検出した場合は、WebUIからそのプロセスを停止・再起動しません。

## 使い方と保存

参照メディアをドロップし、プロンプトと生成設定を入力して「生成する」を押します。参照の並べ替え・有効/無効、生成キュー、進捗、キャンセル、履歴からの復元・再実行に対応しています。

解像度は比率とMpxから算出して32の倍数に丸めます。時間は秒で指定し、24fpsを基準にフレーム数を算出します。Seedは `increment / decrement / random / fix` を選択します。実行中は経過時間と残り推定時間、完了後は生成時間を秒で表示します。VRAM・RAM表示は約4秒間隔で更新し、VRAM取得には `nvidia-smi` を使用します。

個人データはGit管理対象外の **`user/`** に集約します。

| 保存先                                        | 内容                                           |
| --------------------------------------------- | ---------------------------------------------- |
| `user/launcher.config.json`                   | モデルルート、成果物保存先、ポートなど         |
| `user/presets/`                               | モデル・LoRA・生成既定値の個人用プリセット     |
| `user/generation.json`                        | 最後に生成を実行した設定・プロンプト・参照情報 |
| `user/references/`                            | 入力復元用の参照メディア本体                   |
| `user/history.json`                           | ジョブ履歴                                     |
| `user/saved-videos.json`                      | 保存済み動画とジョブIDの対応                    |
| `user/preferences.json`                       | 自動保存設定                                   |
| `user/model-view/`                            | 既存モデルへの参照リンク                       |
| `user/cache/`、`user/tmp/`、`user/tela-data/` | キャッシュ・一時ファイル・補助データ           |
| `user/doctor.json`、`user/legacy/`            | 診断結果・旧配置からの退避データ               |

生成ボタン押下時の入力を保存し、リロード時に復元します。生成後に編集した未送信の内容は次の生成まで保存されません。ブラウザは元ファイルの絶対パスを提供しないため、参照は取得できる名前・相対パス・ファイル本体を保存します。

旧バージョンのルート直下の設定・プリセットとruntime内の個人データは、起動時に `user/` へ移行します。ブラウザのIndexedDBに保存済みの入力・履歴は初回リロード時に取り込みます。従来のブラウザ保存先ハンドルだけは、ブラウザの制約によりIndexedDBに残ります。

成果物は **MP4のみ** 保存し、動画に添付するJSONは作成しません。保存ボタン横の「META情報を埋め込む」がONの場合、プロンプト・生成設定・モデル/LoRAの起動設定・参照素材の名前などをMP4内に格納します。映像・音声は再エンコードしません。チェックは初期状態でONで、手動保存・自動保存に共通して適用し、user/preferences.jsonに保持します。保存先の絶対パスや参照元のフルパスはMETAへ含めません。UIと個人用履歴では保存先の絶対パスを保持します。

META付きMP4をWebUIへドロップするか、参照欄からファイル選択すると、プロンプトと生成設定を復元します。seedは復元値をそのまま使えるようfixにします。起動設定は設定タブの編集内容に読み込み、現在のエンジンと異なる場合は保存・再起動して反映します。参照素材の本体はMP4へ格納しないため、不足分は元の素材を追加してください。METAのない動画は通常の参照メディアとして追加します。METAはこのWebUI専用のMP4拡張情報です。

成果物の保存先をフルパスで指定すると、ランチャーが直接保存します。同名ファイルは連番にし、自動保存は初期状態でONです。保存先が空欄の場合はブラウザによるフォルダ選択を使います。tela上の動画は一時データなので、再起動や期限切れ前に必要な動画を保存してください。以前に保存したJSONは変更・削除しません。

履歴は最新5件を横一列に表示します。保存済みMP4があるジョブはそのファイルを優先して再生するため、画面のリロードやtelaの再起動後も参照できます。保存先パスは画面に出さず、ランチャーがジョブIDから対応するファイルを配信します。以前の履歴は現在設定されている保存先内のファイルを参照し、新しく保存した動画は保存先の設定を変更しても対応を維持します。ブラウザのフォルダ選択で保存した場合は保存先ハンドルから読み込み、必要に応じて読み取り許可を再要求します。

## 開発・診断

`check.cmd` または次のコマンドで型チェック、本番ビルド、ESLint、Stylelint、Nodeテストを実行します。

```powershell
$env:Path = "$PWD\runtime\node;$env:Path"
& .\runtime\node\npm.cmd run check
```

開発時は `start-ui-only.cmd` と `npm run dev` を別コンソールで起動します。Viteのポートは5173、API中継先は5174です。WebUIポートを変更した場合は `vite.config.mjs` の中継先も変更してください。

Sampler一覧はtela v0.5.19の `native/src/models/common/sampler.h` から生成した一覧をコミットしています。ローカルの `tela/` に上流ソースがある場合はprebuild/predevで再生成し、ない場合はコミット済み一覧を使います。上流ソースもGit管理対象外です。

`doctor.cmd` はモデルをロードせずに実行環境を診断し、結果を `user/doctor.json` に保存します。実際の生成品質・速度やブラウザ操作は実環境で確認してください。通常テストには、コミット済みのNodeテスト用サーバーによる起動・Ready待ち・キュー保護・再起動・停止の検証を含みます。一時実行ファイル `serve` は作成・実行しません。

APIの対応根拠と確認範囲は [docs/IMPLEMENTATION.md](docs/IMPLEMENTATION.md) を参照してください。

## ライセンス

このWebUI・ランチャーは既存リポジトリの **[Apache License 2.0](LICENSE)** を適用します。

tela本体は別製品で、[上流のライセンス](https://github.com/sfumato-ai/tela/blob/v0.5.19/LICENSE)に従います。Node.js、FFmpeg、npm依存パッケージ、モデルにもそれぞれのライセンスが適用されます。これらのバイナリとモデルを本リポジトリから再配布しません。[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)も参照してください。
