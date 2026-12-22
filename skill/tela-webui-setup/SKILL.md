---
name: tela-webui-setup
description: WindowsでtelaWebUIを導入するときに使用する。実行ファイル・モデルの配置、依存関係の導入、ビルド、初回設定と動作確認を行う。
---

# telaWebUI 導入スキル

[palealloy2999-prog/telaWebUI](https://github.com/palealloy2999-prog/telaWebUI) をWindowsマシンに導入する手順。
前提はWindows x64、NVIDIA GPU、対応ドライバー、Windows PowerShell 5.1、curl.exe、Git、Chromium系ブラウザ。
利用者自身がセットアップする場合は [READMEの手動セットアップ](../../README.md#手動セットアップ) を案内する。エージェント向けの手動配置・確認は本スキルに従う。導入するバージョン・取得元・サイズ・SHA-256は、作業中のリビジョンの [セットアップのマニフェスト](../../scripts/setup/manifest.json) を正とする。ダウンロード前に既存モデルと空き容量を調べる。Pikaの標準5ファイルは約53.5 GBで、実行環境・キャッシュ・出力用の空き容量は別途必要。

## ライセンス

- telaWebUI: [MIT](../../LICENSE)
- tela: [同梱対象 v0.5.26 のライセンス](https://github.com/sfumato-ai/tela/blob/v0.5.26/LICENSE)
- MiniMax-H3: [MiniMax-H3 Community License Agreement](https://huggingface.co/Comfy-Org/MiniMax-H3)
- pi-H3: [MiniMax-H3 Community License Agreement](https://huggingface.co/Lakonik/pi-H3)
- その他の実行ファイル・モデル: [外部コンポーネント一覧](../../docs/licenses/THIRD_PARTY_NOTICES.md)および各配布元のライセンス表記

## 1. WebUIの取得

```powershell
git clone https://github.com/palealloy2999-prog/telaWebUI.git
cd telaWebUI
```

取得済みの場合は既存の作業フォルダを使用する。以降の配置・設定はこのリポジトリを基準にする。

## 2. 実行ファイル・モデルの配置

新規環境では、各配布元から実行ファイルとモデルを取得して次の場所へ配置する。
チェックサムが公開されている配布物は照合する。telaはGPU・ドライバーに対応したWindows x64ビルドを選び、DLLや補助ファイルを含むアーカイブ内の構造を保持する。

```text
telaWebUI/
  runtime/
    node/             # Node.js v24.16.0 Windows x64 ZIPの中身一式
    tela/
      bin/tela.exe    # マニフェスト指定版の配布物一式
      assets/
      ...
    tools/
      ffmpeg.exe
      ffprobe.exe
  user/tela-data/models/
    diffusion_models/
      Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors
    text_encoders/
      qwen3vl_32b_minimax_h3_int8_convrot.safetensors
    vae/
      minimax_h3_video_vae_int8_convrot.safetensors
      minimax_h3_audio_vae_fp32.safetensors
      taeh3_decoder_int8.safetensors  # 動画プレビュー用（任意）
    loras/
      pika_h3_flex_ref2va_v1_bf16.safetensors
    refmods/          # RefMod（任意）
    llm/              # GGUF（任意）
    plato_keys/       # 小型テキストエンコーダーを使用する場合
```

モデルの入手先は末尾の一覧を参照する。標準構成ではQwen3-VL-32Bを使用するためPlato Keyは通常不要。
2B・4B・8Bのテキストエンコーダーを使用する場合は、対応するPlato Keyを`user/tela-data/models/plato_keys/`へ配置してプリセットで選択する。
映像エンコード専用の`minimax_h3_video_vae_fp16.safetensors`は任意で、未配置の場合はINT8版に含まれるエンコーダーを使用する。

### 補足: 既存モデルの利用

ComfyUIなどのモデルを既に持っている場合は、再ダウンロードやコピーをせず、「設定 → 実行環境 → モデル」に既存のモデルルートを指定できる。WebUIフォルダ基準の相対パスまたは絶対パスを使用する。指定先はtelaの書き込み先も兼ねる。空欄で保存すると既定値に戻る。更新時は既存のモデルルートを引き継ぐが、旧「telaデータフォルダ」だけに置いたモデルは自動移動しない。
フォルダ名がtela標準と異なる場合は、`モデルフォルダの対応`にモデルルートからの相対パスを指定する。

例えば既存のフォルダ名が`DiffusionModels`、`TextEncoders`、`VAE`、`Lora`なら次の対応を使用する。

```json
{
  "diffusion_models": "DiffusionModels",
  "text_encoders": "TextEncoders",
  "vae": "VAE",
  "loras": "Lora"
}
```

`user/model-view/` に既存モデルへの参照リンクを作り、サブフォルダも検索する。同じ区分の同名モデルは選択を拒否するため、参照先を絞る。

### ローカルLLM（任意）

[llama.cpp公式リリース](https://github.com/ggml-org/llama.cpp/releases/tag/b13171)から、使用するデバイス向けのWindows x64版を取得します。アーカイブのSHA-256を配布元と照合し、各フォルダ直下に `llama-server.exe` が来るように展開します。

- CPU版は `llama-b13171-bin-win-cpu-x64.zip` を `runtime/llama/cpu/` に展開します。
- CUDA版は `llama-b13171-bin-win-cuda-13.5-x64.zip` と `cudart-llama-bin-win-cuda-13.5-x64.zip` を両方とも `runtime/llama/cuda/` に展開します。GPUとドライバーに対応するCUDA版を使用してください。

例として [PLaMo 3 Translate 0.8B GGUF](https://huggingface.co/pfnet/plamo-3-translate-0.8b-GGUF) の `plamo-3-translate-0.8b-Q4_K_M.gguf` を `user/tela-data/models/llm/` に配置します。LLM設定を保存するまではモデルルートの `llm/` が検索先です。既存のGGUFは「設定 → LLM設定 → モデルルート」にフォルダを1行ずつ指定すれば、そのまま使えます。「モデル」でファイルを選択し、以下の設定を保存します。

| 項目 | 設定 |
|---|---|
| 処理モード | PLaMo専用の翻訳は **PLaMo Translate**、Qwenなどのチャットモデルは **Chat Completion** |
| 実行デバイス | CPU または CUDA。実行中にデバイスは自動変更されません。 |
| モデル保持時間（秒） | 推論後にモデルを保持する秒数。既定は300秒、0は即時解放です。 |
| コンテキスト長（トークン） | Chat Completionの入力と出力を合わせた上限です。既定は32,768です。モデルの対応長と空きメモリに合わせて16,384～131,072から選択できます。変更は次回のLLM実行時に反映されます。 |
| システムプロンプト | Chat Completion用の指示文です。Autoは生成画面のModeに連動し、Customは全Modeで同じ入力欄を使います。 |

Gemma 4 E4BとQwen3.5-9Bは **Chat Completion** を選ぶ。動画用に外部モデルフォルダを使い、セットアップで取得したGGUFが見つからない場合は、LLMの検索先に `user/tela-data/models/llm` を追加する。LLMを使わない場合はこの節を省く。

#### Chat CompletionのAutoを準備する場合

1. 既存環境を更新する場合は更新前に `LLM/system_prompt/*.txt` の編集内容を保護する。4ファイルが揃っていて空でなければ再取得は不要。Custom、PLaMo Translate、LLM未使用の場合もこの手順を省く。
2. [MiniMax H3 Community License Agreement](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE) を利用者に案内し、対象地域と利用条件を確認して同意済みの場合のみ以下を実行する。同意を代行しない。未同意なら取得を省略し、Customを案内して残りのセットアップを続ける。
3. WebUI直下で次を実行する。スクリプトは公式GitHubの固定リビジョンからガイドを取得し、検証後に不足分のみ生成する。

```powershell
.\runtime\node\node.exe .\scripts\setup-h3-prompts.mjs --accept-h3-license
```

4. `LLM/system_prompt/` の `T2VA.txt`、`I2VA.txt`、`FL2VA.txt`、`Ref2VA.txt` が空でないことを確認する。生成物はローカル専用とし、Gitや配布物に含めない。取得・検証に失敗した場合は検証を無効にせず、Autoが未準備であることと原因を伝える。

## 3. 依存関係の導入とビルド

リポジトリのルートから実行する。

```powershell
$env:Path = "$PWD\runtime\node;$env:Path"
cd webui
& ..\runtime\node\npm.cmd ci
& ..\runtime\node\npm.cmd run build
cd ..
```

`package.json`と依存関係は`webui/`内にある。npmコマンドは同ディレクトリから実行し、キャッシュは`user/npm-cache/`に保存する。

## 4. 初回起動と設定

`setup.cmd` は [配布版のハッシュ](../../scripts/setup/runtime-hashes.json) と一致するランタイムを再利用する。不一致時は既存ファイルを残し、差異を報告する。カスタムの `telaPath` はWebUI終了中に `user/launcher.config.json` でのみ変更する。外部起動のtelaには接続しない。ポートが競合する場合は空きポートを指定する。管理用オプションをExtra Flagsに追加しない。起動・停止などはWebUIまたは付属スクリプトから実行し、セッションや認証キーを出力に含めない。

1. ルートの`start-ui.cmd`を実行する。WebUIの準備完了後、既定ブラウザで画面が開く。初期URLは`http://127.0.0.1:5174`。
2. 「設定 → 実行環境」で`モデル`が`user/tela-data/models/`を参照していることを確認し、`動画出力フォルダ`にWebUI配下の相対パス（例 `output`）または絶対パスを指定する。変更した場合は「実行環境」で保存する。
3. 「プリセット」でCheckpoint、Text Encoder、Video VAE、Audio VAE、必要なLoRAを選択する。付属プリセットを所有モデルと搭載VRAMに合わせる。量子化は`auto`が初期値で、明示指定を優先する。変更した場合は「プリセット」で保存する。
4. 初期選択の `Ref2VA - Pika H3 Flex` はPika LoRA 1.0、固定knotsの6ステップ、CFG 1.0、Sampler `lcm`。AnyFlow 2.0とBaseは下の「付属のRef2VAプリセット」を参照する。
5. 生成画面で使用する`PRESET`を選択する。選択変更で各モデル・LoRA、STEP・CFG・Samplerを反映する。初回設定で最初から選択中のプリセットを編集した場合は、生成前に画面をリロードして反映を確認する。生成後に既存プリセットを更新した場合は、一度別のプリセットを選んでから選び直す。Seed・比率・解像度・時間・プロンプト・参照素材は変更されない。
6. 生成設定のModeは常に4種類から選べる。使用モデルの対応方式に合わせて選択する。例えばFL2VAチェックポイントではT2VA（画像なし）、I2VA（開始画像）、FL2VA（開始・終了画像）から選ぶ。Ref2VAチェックポイントではRef2VAを使う。ダウンロード先は末尾の「入手先一覧」、入力方法は[READMEの生成方式](../../README.md#生成方式の選択)を参照する。
7. 「Run」で生成を開始する。停止中ならtelaを起動し、起動構成が異なる場合は自動で再起動する。生成せず起動確認だけをする場合は、画面下部の「tela起動」で現在アクティブなプリセットを起動する。

Video VAEの選択はエンコード・デコード共通で使用する。VAEを未指定にするとtela既定値を使用する。
自動保存は初期状態でON。保存先が空欄の場合はブラウザのフォルダ選択を使用する。
個人設定・プリセット・履歴は`user/`内に保存され、Git対象外となる。

### 付属のRef2VAプリセット

新規環境の初期選択は **Ref2VA - Pika H3 Flex** です。tela v0.5.24の[標準プリセット](https://github.com/sfumato-ai/tela/blob/v0.5.24/native/presets/default.txt)、[AnyFlow用プリセット](https://github.com/sfumato-ai/tela/blob/v0.5.24/native/presets/anyflow2-ref2va.txt)、[CLIの推奨設定](https://github.com/sfumato-ai/tela/blob/v0.5.24/docs/cli.md#official-turbo--distiller-knots)を基にしています。Baseは推奨CFG 4.5～5.0から5.0を採用したWebUI用の設定例です。3構成とも実モデルでの生成は未検証です。

| PRESET | Checkpoint | LoRA | Sampler | CFG | Steps・スケジュール |
|---|---|---|---|---|---|
| Ref2VA - Pika H3 Flex | Singularity v1.3 INT8 | Pika H3 Flex · 1.0 | lcm | 1.0 | 6 · 固定knots `1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0` |
| Ref2VA - AnyFlow 2.0 | Singularity v1.3 INT8 | AnyFlow 2.0 Ref2VA · 1.0 · fold | euler | 1.0 | 4 · shift `12/3` から自動計算 |
| Ref2VA - Base | MiniMax-H3 Ref2VA INT8 ConvRot | なし | euler | 5.0 | 32 · shift `6/3` から自動計算 |

PikaのknotsはプリセットのForm Defaultsにあります。AnyFlowとBaseのshiftはExtra Flagsで指定しています。推奨値を使う場合は生成画面のAdvanced Parametersの `knots` と `shift` を空欄にしてください。CFGが1以下の場合、ネガティブプロンプトは効きません。

既存の `user/presets/` は更新時に上書きしません。追加する場合はWebUIを終了し、`defaults/presets/` から必要なJSONをコピーします。同名のファイルを残すには、コピーする側のファイル名とJSON内の `name` を同じ未使用の識別子に変更してください（例は `ref2va-pika.json` と `"name": "ref2va-pika"`）。Pikaの配布ファイル名は `ref2va-int8.json` です。

## 5. pi-H3アダプタ（任意）

この手順では、pi-H3 1.5の4ステップアダプタをLoRAとして適用し、Video VAEでデコードする。
プリセットを「複製」し、CheckpointをFL2VAに変更する。元のLoRA、Form Defaultsのknots、Extra Flagsのshiftを外し、pi-H3用の名前で保存して使い分ける。
アダプタを`user/tela-data/models/loras/`へ配置し、プリセットのLoRA欄で選択して重みを`1.0`にする。
複数のアダプタを配置する場合は、同名ファイルが重複しないようにする。

- `Generation Defaults`: Sampler `piflow`、STEP `4`、CFG `1.0`
- `Extra Flags / Form Defaults`の`extraFlags`: 既存の配列へ`"--shift", "12/3"`を追加

例えば既存のVRAM指定を維持する場合は、次のように記述する。

```json
["--vram-budget", "auto", "--shift", "12/3"]
```

保存後、生成画面でプリセットを選び直す。この方式は`--dwd-adapter`によるVideo VAEを使わないDWD方式とは異なり、`--dwd-adapter`は指定しない。

## 6. 確認と終了

- 生成画面に選択したCheckpoint・LoRAが表示され、折り畳み内のVAE・Text Encoderも設定と一致すること。
- 参照画像を1枚追加し、プロンプトを入力して5秒・1Mpxで生成が完了すること。
- 動画プレビューも確認する場合は、動画プレビューをオンにし、選択中のモデルルートのVAEフォルダに `taeh3_decoder_int8.safetensors` があること、生成中にプレビューが表示されることを確認する。
- 保存先にMP4が保存されること。META保存がONなら、そのMP4を「生成設定」エリアへドロップして設定を復元できること。参照メディアへの追加では設定を復元しないこと。
- 問題がある場合は、画面のログと`scripts/doctor.cmd`の出力を確認する。診断結果は`user/doctor.json`に保存される。
- コードの確認には`scripts/check.cmd`を使用する。
- telaのみの停止は画面下部の「tela停止」。WebUI全体の終了は、起動したコンソールでCtrl+C。
- ランチャー全体の再起動は`scripts/restart.cmd`。先に実行中・待機中のジョブを中止し、自動保存の完了を待つ。

## 更新・接続先

- v0.5.26へ更新するときはWebUIとtelaを終了する。`setup.cmd` は選択中のCUDA版に一致する検証済みの v0.5.19 または v0.5.24 を認識する。更新を確認すると新版を検証し、旧フォルダ全体を `runtime/tela-v<version>-…` へ退避する。入れ替えに失敗した場合は旧版への復元を試みる。配布版と一致しない場合は、既存の `runtime/tela` を手動で退避してから再実行する。手動更新でも上書き展開や実行ファイルだけの差し替えは避ける。配布ZIPは [マニフェスト](../../scripts/setup/manifest.json)、展開後のファイルは [ランタイムのハッシュ一覧](../../scripts/setup/runtime-hashes.json) と照合し、起動前に `runtime/tela/bin/tela.exe --version` を確認する。

- `setup.cmd` で取得したモデルは `user/tela-data/models/` に置かれる。既存のモデルルートが外部の場合は、必要な参照先をWebUIで設定する。中断した取得は同じ項目を選び直せば `user/setup/` の部分ファイルから再開できる。ログも同じ場所に保存される。再実行時も依存関係を導入してビルドする。設定と既存ファイルは上書きしない。

- 更新はリポジトリのルートで`git pull`後、手順3のビルドコマンドを実行する。`user/`内の個人設定は保持する。
- ソース変更だけでは既存の`dist/`へ反映されないため、再ビルドする。ランチャーの変更はWebUIの再起動後に反映される。
- 初期ポートはWebUIが5174、telaが8765。いずれも127.0.0.1に限定して待ち受ける。ポートを変更した環境では保存設定を確認する。
- 別途起動されたtelaを検出した場合、WebUIからそのプロセスを停止・再起動しない。

## 入手先一覧

### 標準モデル

| 種類 | ダウンロード（Hugging Face） | 配置先 |
|---|---|---|
| T2VA・I2VA・FL2VA | [minimax_h3_fl2va_pruned_int8_convrot.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors) | `user/tela-data/models/diffusion_models/` |
| Ref2VA · Pika / AnyFlow 共通 | [Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors](https://huggingface.co/WarmBloodAban/Minimax-h3_Singularity/blob/main/Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors) | `user/tela-data/models/diffusion_models/` |
| Pika H3 Flex LoRA | [pika_h3_flex_ref2va_v1_bf16.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/loras/pika_h3_flex_ref2va_v1_bf16.safetensors) | `user/tela-data/models/loras/` |
| AnyFlow 2.0 LoRA | [anyflow2_h3_ref2va_33b_4step_bf16.safetensors](https://huggingface.co/sfumato-ai/AnyFlow2-H3-safetensors/blob/main/anyflow2_h3_ref2va_33b_4step_bf16.safetensors) | `user/tela-data/models/loras/` |
| Ref2VA · Base | [minimax_h3_ref2va_pruned_int8_convrot.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors) | `user/tela-data/models/diffusion_models/` |
| テキストエンコーダー | [qwen3vl_32b_minimax_h3_int8_convrot.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/text_encoders/qwen3vl_32b_minimax_h3_int8_convrot.safetensors) | `user/tela-data/models/text_encoders/` |
| 映像VAE | [minimax_h3_video_vae_int8_convrot.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/vae/minimax_h3_video_vae_int8_convrot.safetensors) | `user/tela-data/models/vae/` |
| 音声VAE | [minimax_h3_audio_vae_fp32.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/vae/minimax_h3_audio_vae_fp32.safetensors) | `user/tela-data/models/vae/` |
| 動画プレビュー用（任意） | [taeh3_decoder_int8.safetensors](https://huggingface.co/sfumato-ai/TAEH3/resolve/1325c1f372f703224086073c3b1596985d0d172b/taeh3_decoder_int8.safetensors)（約9.9 MB、サイズ・ハッシュは[マニフェストの `taeh3` 項目](../../scripts/setup/manifest.json)） | `user/tela-data/models/vae/` |
| 映像エンコード用（任意） | [minimax_h3_video_vae_fp16.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/vae/minimax_h3_video_vae_fp16.safetensors) | `user/tela-data/models/vae/` |
| LoRA（任意） | [FL2V・Ref2V用LoRA一覧](https://huggingface.co/Comfy-Org/MiniMax-H3/tree/main/loras) | `user/tela-data/models/loras/` |

Pikaで始める場合は、Singularity、Pika LoRA、テキストエンコーダー、映像VAE、音声VAEの5ファイルを用意する。動画プレビューを使う場合は別途TAEH3を追加する（`setup.cmd` の動画推奨セットに含まれる）。外部モデルルートを使う場合も、そのルートのVAEフォルダに一致するファイルがあれば再取得しない。AnyFlow 2.0とBaseの重みやFL2VAチェックポイントは利用する場合のみ取得する。

### 任意モデル

- pi-H3 1.5アダプタ: [Lakonik/pi-H3](https://huggingface.co/Lakonik/pi-H3) → `user/tela-data/models/loras/`
- INT4版: [sfumato-ai/MiniMax-H3-INT4](https://huggingface.co/sfumato-ai/MiniMax-H3-INT4)
- NVFP4版: [sfumato-ai/MiniMax-H3-NVFP4](https://huggingface.co/sfumato-ai/MiniMax-H3-NVFP4)
- AnyFlow 2.0 LoRA: [sfumato-ai/AnyFlow2-H3-safetensors](https://huggingface.co/sfumato-ai/AnyFlow2-H3-safetensors)
- CodecOPSD LoRA: [HikariDawn/CodecOPSD-H3-Ref2VA](https://huggingface.co/HikariDawn/CodecOPSD-H3-Ref2VA)

### 実行ファイル

- tela: [公式 v0.5.26 リリース](https://github.com/sfumato-ai/tela/releases/tag/v0.5.26)（対象版・Windows CUDA別のZIPは[マニフェスト](../../scripts/setup/manifest.json)に従う）
- Node.js: [v24.16.0 Windows x64 ZIP](https://nodejs.org/dist/v24.16.0/)
- FFmpeg / ffprobe: [FFmpegダウンロード案内](https://ffmpeg.org/download.html)のWindows配布元
