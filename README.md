# telaWebUI

[English](README_en.md)

MiniMax-H3向けのローカルWebUIとWindows用ランチャーです。[tela](https://github.com/sfumato-ai/tela)を使って、テキストからの動画生成、開始・終了画像を指定した動画生成、画像・動画・音声を参照した動画生成ができます。
ComfyUIなどで既にモデルを持っている場合は既存のモデルフォルダを参照できます。

<img width="992" height="765" alt="image" src="https://github.com/user-attachments/assets/3865f4a5-3be6-4137-bf1d-531943ae012f" />


## 動作環境

- Windows x64、NVIDIA GPU、利用するtelaビルドに対応したドライバー
- Windows PowerShell 5.1、curl.exe、Git。Node.js 24 LTS、FFmpeg / ffprobe はセットアップから取得できます。
- telaの対応モデル一式（チェックポイント、テキストエンコーダー、VAEなど）。モデルごとの利用条件と必要メモリを確認してください。
- ChromeまたはChromium系ブラウザ

確認に使用した組み合わせはtela **v0.5.19 / Windows cu134**、Node.js **v24.16.0**です。このリポジトリにはtela本体、Node.js、FFmpeg、モデル、個人設定を含みません。

## インストールと環境構築

### Windows用セットアップ

1. PowerShellで、書き込み可能なフォルダにリポジトリを取得します。更新時は先にWebUIを終了してください。

   ```powershell
   git clone https://github.com/palealloy2999-prog/telaWebUI.git
   cd telaWebUI
   ```

2. **`setup.cmd`** をダブルクリックします。右上のボタンで日本語と英語を切り替えられます。Node.js、FFmpeg、tela は `runtime/` に配置されます。
3. 新規環境では **Ref2VA · Pika H3 Flex** 用の5点（約53.5 GB）が選択されています。手持ちのモデルを使う場合は「既存フォルダ」でモデルルートを指定します。tela はここに書き込むこともあります。初回設定後に参照先を変える場合はWebUIの「設定」を使用してください。
4. 必要に応じて翻訳用の [PLaMo 0.8B Q4_K_M](https://huggingface.co/pfnet/plamo-3-translate-0.8b-GGUF)、Gemma 4 E4B、Qwen3.5-9B、アップスケールモデルを選びます。LLMには llama.cpp、アップスケールには専用VAEまたはデコーダーが付属します。System Prompt の Auto を使う場合は、利用条件を確認して H3 公式ガイドも取得してください。
5. [取得元とSHA-256](scripts/setup/manifest.json)、各配布元の利用条件、空き容量を確認して「インストール開始」を押します。ビルド完了後は「WebUIを起動」を押します。次回からは `start-ui.cmd` で起動できます。

モデルの追加にも `setup.cmd` を使用できます。取得先は常に `user/tela-data/models/` です。外部フォルダを使用中の場合は必要に応じてWebUIで参照先を調整してください。既存設定と既存ファイルは上書きしません。中断後は同じ項目を選ぶと `user/setup/` の部分ファイルから再開します。再実行時も `npm ci` とビルドを行います。ログは `user/setup/` にあります。

動画モデルに外部フォルダを使い、セットアップで取得したGGUFが一覧に出ない場合は、LLM設定の検索先に `user/tela-data/models/llm` を追加します。Gemma 4 E4B と Qwen3.5-9B には **Chat Completion** を選びます。

### 手動またはエージェントによる導入

エージェントにセットアップを依頼する場合は、[Agent用セットアップSKILL](skill/tela-webui-setup/SKILL.md)を参照させてください。実行ファイル・モデルの配置からビルド、初回設定、動作確認までの手順をまとめています。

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
    llama/            # LLMを使用する場合のみ
      cpu/            # CPU版のllama-server.exeと付属DLL
      cuda/           # CUDA版のllama-server.exeと対応DLL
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

既存の実行ファイルを使用する場合も、この配置にそろえます。

### 3. 依存関係をインストールしてビルド

リポジトリのルートで実行します。

```powershell
$env:Path = "$PWD\runtime\node;$env:Path"
cd webui
& ..\runtime\node\npm.cmd ci
& ..\runtime\node\npm.cmd run build
cd ..
```


### 4. モデルと起動設定

新規環境では、モデルを次のフォルダに配置します。初回起動時に既定のフォルダが作成されます。

```text
telaWebUI/
  user/tela-data/models/
    diffusion_models/  # チェックポイント
    text_encoders/     # テキストエンコーダー
    vae/               # 動画・音声VAE
    loras/             # LoRA
    plato_keys/        # Plato Key（任意）
    refmods/           # RefMod（任意）
    llm/               # プロンプト用GGUF（任意）
```

#### モデルのダウンロード

初めて **Ref2VA - Pika H3 Flex** を使う場合は、Singularity v1.3 INT8、Pika H3 Flex LoRA、テキストエンコーダー、映像VAE、音声VAEの5ファイルを用意します。ほかのプリセット用のモデルは必要になったときに追加できます。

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
| 映像エンコード用（任意） | [minimax_h3_video_vae_fp16.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/vae/minimax_h3_video_vae_fp16.safetensors) | `user/tela-data/models/vae/` |
| LoRA（任意） | [FL2V・Ref2V用LoRA一覧](https://huggingface.co/Comfy-Org/MiniMax-H3/tree/main/loras) | `user/tela-data/models/loras/` |

映像エンコード用のFP16版がない場合はINT8版に含まれるエンコーダーを使用します。

Qwen3-VLの小型エンコーダー（2B・4B・8B）を使用する場合は、対応するPlato Keyの `.safetensors` を `user/tela-data/models/plato_keys/` に配置し、設定画面の `plato-key` で選択します。Qwen3-VL-32Bを使用する場合は通常不要です。

#### 起動設定

1. `start-ui.cmd` をダブルクリックします。
2. ブラウザで **http://127.0.0.1:5174** を開き、「設定」を選択します。
3. 「モデル」は初期状態で `user/tela-data/models/` を参照します。「動画出力フォルダ」「モデル」「tela実行ファイル」の相対パスはWebUIフォルダが基準です。動画をWebUI配下に保存する場合は `output` などの相対パス、外部に保存する場合は絶対パスを指定します。変更した場合は「実行環境」の「保存」を押します。
4. プリセットでチェックポイント、テキストエンコーダー、映像VAE、音声VAE、必要なLoRAを選択します。映像VAEはエンコード・デコード共通で使用し、VAEを未指定にするとtela既定値を使います。付属プリセットは例なので、所有モデルに合わせて変更してください。
5. プリセットを変更した場合は「プリセット」の「保存」を押します。生成画面でプリセットを選択します。Runを押すとtelaが自動で起動します。

初回起動時に共有用テンプレートから `user/launcher.config.json` と `user/presets/` を作成します。量子化の初期値は `auto` で、手動指定を優先します。Steps・CFG・Samplerの既定値は設定画面で変更でき、Samplerの初期値は `lcm` です。

#### 付属のRef2VAプリセット

新規環境の初期選択は **Ref2VA - Pika H3 Flex** です。tela v0.5.19の[標準プリセット](https://github.com/sfumato-ai/tela/blob/v0.5.19/native/presets/default.txt)、[AnyFlow用プリセット](https://github.com/sfumato-ai/tela/blob/v0.5.19/native/presets/anyflow2-ref2va.txt)、[CLIの推奨設定](https://github.com/sfumato-ai/tela/blob/v0.5.19/docs/cli.md#official-turbo--distiller-knots)を基にしています。Baseは推奨CFG 4.5～5.0から5.0を採用したWebUI用の設定例です。3構成とも実モデルでの生成は未検証です。

| PRESET | Checkpoint | LoRA | Sampler | CFG | Steps・スケジュール |
|---|---|---|---|---|---|
| Ref2VA - Pika H3 Flex | Singularity v1.3 INT8 | Pika H3 Flex · 1.0 | lcm | 1.0 | 6 · 固定knots `1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0` |
| Ref2VA - AnyFlow 2.0 | Singularity v1.3 INT8 | AnyFlow 2.0 Ref2VA · 1.0 · fold | euler | 1.0 | 4 · shift `12/3` から自動計算 |
| Ref2VA - Base | MiniMax-H3 Ref2VA INT8 ConvRot | なし | euler | 5.0 | 32 · shift `6/3` から自動計算 |

PikaのknotsはプリセットのForm Defaultsにあります。AnyFlowとBaseのshiftはExtra Flagsで指定しています。推奨値を使う場合は生成画面のAdvanced Parametersの `knots` と `shift` を空欄にしてください。CFGが1以下の場合、ネガティブプロンプトは効きません。

既存の `user/presets/` は更新時に上書きしません。追加する場合はWebUIを終了し、`defaults/presets/` から必要なJSONをコピーします。同名のファイルを残すには、コピーする側のファイル名とJSON内の `name` を同じ未使用の識別子に変更してください（例は `ref2va-pika.json` と `"name": "ref2va-pika"`）。Pikaの配布ファイル名は `ref2va-int8.json` です。

「モデル」はtelaの読み込み先と書き込み先を兼ねます。WebUIフォルダを基準にした相対パス、または外部フォルダの絶対パスを指定できます。空欄で保存すると既定値に戻ります。外部フォルダを使う場合は、telaがRefModなどを書き込める場所を選んでください。

旧版からの更新では、既存のモデルルートを引き継ぎます。旧「telaデータフォルダ」にだけあるモデルは自動移動されません。必要なファイルは選択したモデルルートにまとめてください。

既定ではtela標準のフォルダ名をそのまま使用します。別の配置を使用する場合は「設定 → 実行環境 → モデルフォルダの対応」に、モデルルートからの相対フォルダを指定してください。

`user/model-view/` には既存モデルへのディレクトリ参照リンクを作成します。同名モデルが複数見つかった場合は起動前に選択を拒否します。

### 5. ローカルLLMの準備（任意）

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

**Auto** は [MiniMax H3 公式ガイド](https://github.com/MiniMax-AI/MiniMax-H3/tree/main/skills/h3-prompt-writing) を使ってMode別のシステムプロンプトを作成します。ガイド本文は同梱していません。導入スキルで準備済みの場合は以下の操作は不要です。

手動で導入する場合は、[MiniMax H3 Community License Agreement](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE) の対象地域と利用条件を確認し、同意する場合のみWebUI直下で実行してください。

```powershell
.\runtime\node\node.exe .\scripts\setup-h3-prompts.mjs --accept-h3-license
```

公式GitHubから取得したデータを検証し、`LLM/system_prompt/` に `T2VA.txt`、`I2VA.txt`、`FL2VA.txt`、`Ref2VA.txt` の不足分を作成します。既存ファイルは上書きしません。編集内容は次のLLM実行時に反映されます。旧版から更新する際は、編集したファイルを事前に退避してください。

**Custom** とPLaMo Translateにはこの手順は不要です。Customの入力内容はAutoに切り替えても保持されます。PLaMo Translateではシステムプロンプトを使用しません。

各ファイルには公式ガイドの共通記述規則と該当Modeの詳細規則・完成例が含まれます。Ref2VAには専用ガイド全文も収録しています。

どちらの指示文でも `{{mode}}`、`{{duration}}`（フレーム数÷24の秒数、小数2桁）、`{{frames}}`、`{{width}}`、`{{height}}`、`{{aspect_ratio}}`、`{{audio}}`、`{{references}}` が実行時に置き換わります。参照素材についてLLMに渡すのは有効なラベルと開始・終了の役割だけです。素材の特徴はユーザー入力に記述してください。

## 起動・再起動・終了

- **通常起動:** `start-ui.cmd` をダブルクリックします。WebUIの準備完了後、既定ブラウザで画面を開きます。telaは生成時に起動します。
- **モデル設定の反映:** 設定を保存した後、生成画面でプリセットを選択すると反映します。ジョブの実行前に、必要に応じてtelaを自動で再起動します。
- **ランチャー全体の再起動:** 必要な動画を保存してから `scripts/restart.cmd` を実行します。一時動画がある場合は確認を表示します。実行中・待機中のジョブは先に中止してください。
- **終了:** 起動したコンソールで **Ctrl+C** を押します。ランチャーと、そのランチャーが起動したtela・llama-serverを終了します。
- **telaのみ停止:** 画面下部の「tela停止」を使います。WebUIは動作を続けます。再起動する場合は、停止後に同じ位置の「tela起動」を押します。

WebUIは既定で `127.0.0.1:5174`、telaは `127.0.0.1:8765` に限定して待ち受けます。別途起動されたtelaを検出した場合は、WebUIからそのプロセスを停止・再起動しません。

## 使い方と保存

### 表示言語と項目ヘルプ

「設定」画面のプリセット下にある「Language settings」で言語を選ぶと、すぐに表示が切り替わり、選択が保存されます。初期値は日本語です。プロンプトやプリセット名はそのまま保持されます。

生成画面では項目の見出し、設定画面では項目の右の「？」にカーソルを合わせるか、Tabキーでフォーカスすると説明が表示されます。

言語を追加するには [ja.json](webui/src/locales/ja.json) または [en.json](webui/src/locales/en.json) を同じフォルダに別名でコピーします。`locale` に重複しない言語タグ（例 `fr`）、`name` に選択肢の表示名（例 `Français`）を指定し、`text` と `help` を翻訳してください。`{0}` などの置換記号は残してください。変更はページの再読み込みで反映されます。未翻訳のキーには日本語を使用します。

### 生成方式の選択

「生成設定」の **PRESET** でモデル構成を選び、**Mode** で生成方式を選びます。付属プリセットはRef2VA用です。別のモデル用に複製する場合は、Checkpoint、LoRA、Sampler、CFG、Steps、knots、shiftを使用モデルに合わせてください。

| Mode | チェックポイントの例 | 入力と使い方 |
|---|---|---|
| T2VA | FL2VA | テキストだけで生成できます。画像・動画は送信しません。 |
| I2VA | FL2VA | 有効な画像の1枚目を開始フレーム（First）に使います。 |
| FL2VA | FL2VA | 有効な画像の1枚目を開始（First）、2枚目を終了（Last）に使います。 |
| Ref2VA | Ref2VA | 有効な画像・動画・音声を参照します。プロンプトに `<Picture 1>` などを挿入して素材を指定できます。 |

画像の順番は参照メディア内でドラッグして変更できます。I2VA・FL2VAでは画像の順番と出力フレーム数から `pins` が自動で決まります。余分な画像と動画は「対象外」と表示され、素材を残したままModeを切り替えられます。

Ref2VAでは、ffprobeで音声トラックを確認した有効な動画から順に音声番号を付け、続いて単体音声に番号を付けます。たとえば音声付きMP4とWAVを `generate` で使う場合、MP4の音声が `<Audio 1>`、WAVが `<Audio 2>` です。`forced` で動画1本と単体音声1本を使う場合は、単体音声が動画の音声を置き換えます。`none` では音声を参照しません。判定できない番号は未確定になります。並べ替えても入力済みの文章は変わらないので、本文中の番号を確認してください。

どのチェックポイントでも4種類のModeを選べます。使うモデルの対応方式に合わせて選択してください。モデル構成が同じならModeを切り替えてもtelaの再起動は不要です。

### 生成した動画をアップスケールする

1. アップスケール用のモデルを `user/tela-data/models/upscale_models/` に、専用VAEまたはデコーダーを `user/tela-data/models/vae/` に置きます。既存のフォルダを使う場合は「設定 → アップスケール設定」にそれぞれのパスを指定します。WebUI基準の相対パスと絶対パスに対応しています。「保存」を押すとサブフォルダも再検索します。
2. 「生成設定」のResolutionで**拡大前の解像度**を選び、Sparkの下の **Upscale** でモデルと倍率を選びます。「なし」は等倍（×1）です。モデルを選ぶと最終解像度が表示され、対応するVAEが複数あれば選択できます。
3. **Run** を押します。telaが動画生成に続けて拡大し、拡大版だけを出力します。たとえば1024 × 576を×2にすると2048 × 1152になります。構成を変更した場合は必要に応じてtelaが自動再起動します。

初期値は「なし」です。SeedVR2にはEMA VAEが必要で、倍率は×1.5、×2（既定）、×2.5、×3、×4から選べます。RelayVSRには対応するFlashデコーダーが必要で、倍率はモデルの×2または×4に固定されます。候補は配布時のファイル名を基に検出します。モデルやデコーダーは同名ファイルが重複しないようにしてください。

METAから復元するのは拡大前の解像度とアップスケール設定です。ComfyUI用ワークフローでは拡大処理の内容をNoteに記録します。

### シーンプロンプト

「テンプレート」は選択中のModeに合わせた書式を末尾に追加します。未記入の初期テンプレートはModeに連動します。T2VAは3節、I2VAとFL2VAは画像の位置指定と3節、Ref2VAは6節です。FL2VAの初期書式は1ショット用です。複数ショットの場合は冒頭のPicture 2に対応するShot番号を最後のショットに合わせてください。本文を編集した後に長さを変えた場合は終了時刻も確認してください。

「ユーザー入力」に文章を書き、**LLM実行** を押すと、ローカルで処理した結果が「LLM」タブに表示されます。結果は自由に編集できます。**LLM再実行** も「ユーザー入力」を使います。タブの切り替えだけでは推論しません。

**Runは選択中のタブの文章を送信します。** 生成時に両方の文章と選択タブをローカルに保存します。共有用の動画だけを保存するときは「META情報を埋め込む」をオフにします。初期値はオンで、以前に保存した選択は維持します。オンの場合、「ユーザー入力」で生成したMP4には原文のみ、「LLM」で生成したMP4には原文とLLM出力の両方を保存します。どちらにもネガティブプロンプト、モデル名、参照ファイル名、生成設定が含まれます。起動用のExtra Flagsは書き出さず、旧METAからの読み込み時にも除外します。

PLaMo Translateでは地の文を英訳し、各節の見出し、ショット番号、参照トークン、`||`、半角の二重引用符で囲んだ文を維持します。セリフは `<d>[japanese]また明日。</d>` なら日本語、`<d>[english]また明日。</d>` なら英語にします。Chat Completionではシステムプロンプトで指定します。

動画の起動・生成・キュー待ち中はLLMを実行できません。LLM実行中は動画を送信できません。動画生成前にllama-serverを停止し、CUDAでLLMを使うときは起動中のtelaにVRAM解放を要求します。画面下部の「llama停止」でも読み込みや推論を中止してモデルを解放できます。

### 生成とキュー

プロンプトと生成設定を入力して「Run」を押します。実行中はボタンが「Add to Queue」に変わります。各ジョブは追加時の設定で順番に実行され、モデルやLoRAの設定が異なる場合は自動でtelaを再起動します。プリセットの選択変更では各モデル・LoRAとSteps・CFG・Samplerを反映し、Seed・解像度・比率・プロンプト・参照素材は維持します。Modeもそのまま引き継ぎます。

- キューは実行中・保存中を含めて16件、送信データの合計は512 MiBまでです。各リクエストは256 MiB以内にしてください。
- Seedは正の整数です。tela v0.5.19は0を乱数に置き換えるため、旧履歴やMETAでSeedが0の場合、同じSeedでの再実行はできません。
- Advanced Parametersの `knots` が最優先です。空欄ならプリセットのForm DefaultsまたはExtra Flagsの `--knots` を使います。0～1の値を降順で指定します。たとえば `1,0.6,0` なら2区間が2 stepsです。knots使用時は通常のstepsを送信しません。

クリップボードの画像などは、参照メディア内のドロップエリアをクリックしてアクティブにしてからCtrl+Vで追加できます。他の場所がアクティブなときは参照として取り込みません。

ユーザーの設定データは **`user/`** に集約します。

| 保存先                                        | 内容                                           |
| --------------------------------------------- | ---------------------------------------------- |
| `user/launcher.config.json`                   | モデルルート、成果物保存先、ポートなど         |
| `user/llm.config.json`                        | GGUFの場所、処理方式、デバイス、保持時間、システムプロンプト |
| `user/upscale.json`                           | アップスケールモデルと専用VAE・デコーダーの検索先 |
| `user/presets/`                               | モデル・LoRA・生成既定値の個人用プリセット     |
| `user/generation.json`                        | 最後に生成を実行した設定・プロンプト・参照情報 |
| `user/references/`                            | 入力復元用の参照メディア本体                   |
| `user/history.json`                           | ジョブ履歴                                     |
| `user/saved-videos.json`                      | 保存済み動画とジョブIDの対応                   |
| `user/preferences.json`                       | 表示言語、自動保存、METAの埋め込み             |
| `user/model-view/`                            | 既存モデルへの参照リンク                       |
| `user/cache/`、`user/tmp/` | キャッシュ・一時ファイル           |
| `user/doctor.json`                            | 診断結果                                       |

生成ボタン押下時の入力を保存し、リロード時に復元します。生成後に編集した未送信の内容は次の生成まで保存されません。

本WebUIで生成したMETA付きMP4を「生成設定」のエリアへドロップすると、プロンプト・生成設定・モデルやLoRAの設定を復元し、次の生成に使用します。参照メディアへのドロップ・貼り付け・ファイル選択では、METAがあっても設定を復元せず参照素材として追加します。参照素材の本体はMP4へ格納しないため、不足分は元の素材を追加してください。METAはこのWebUI専用のMP4拡張情報です。

動画出力フォルダを指定すると、ランチャーが直接保存します。同名ファイルは連番にし、自動保存は初期状態でONです。保存先が空欄の場合はブラウザによるフォルダ選択を使います。tela上の動画は一時データなので、再起動や期限切れ前に必要な動画を保存してください。

履歴の設定は保持し、保存先に動画が残っている場合だけリロード後のサムネイルと再生を復元します。未保存動画のバックアップは作りません。ブラウザの保存先を使用する場合、自動保存にはWebUIを開いている必要があります。

### ComfyUIで生成設定を開く

「META情報を埋め込む」をオンにして保存したMP4を、MiniMax-H3標準ノードとMP4のワークフロー読み込みに対応したComfyUIのキャンバスへドロップします。手動保存と自動保存の両方に対応しています。オフの場合、telaWebUI用METAとComfyUI用ワークフローはどちらも追加しません。

モデル・LoRAと重み、Seed、CFG、解像度、フレーム数、生成に使った本文とネガティブプロンプトを配線済みの標準ノードに展開します。LLMタブで生成した場合も、編集を反映して実際に送信した本文を使います。参照素材はファイル名と接続だけを記録します。素材が見つからない場合、モデルのサブフォルダが異なる場合、telaの自動選択でファイル名が未指定の場合は、該当ノードでファイルを選び直してください。

通常のStepsは `BasicScheduler` の `simple`、固定knotsは `ManualSigmas` に設定します。固定時のステップ数は区間数で、ノード名とNoteにも表示します。`piflow` と `res_2s` はNoteに元の名前を残し、仮に `euler` を選択します。生成結果の一致は保証しません。

### キャッシュ管理

「設定 → キャッシュ管理」で、telaの一時ファイル、プロンプトキャッシュ、テキストエンコーダーキャッシュの容量を確認できます。手動で削除する場合は、必要な動画を保存し、ジョブの終了後にtelaを停止してください。

- ランチャー起動時に、終了済みのtelaが残した作業ファイルと書きかけのキャッシュを整理します。外部のtelaがポートを使用している場合はスキップします。
- プロンプトキャッシュは動画生成に使った文章や参照素材のエンコード結果です。tela v0.5.19が約1 GiBを目安に管理します。
- Qwen3-VLのNVFP4変換済み重みは自動削除しません。手動で削除すると次回の変換に時間がかかります。

「すべて削除」の対象は `user/tmp/` と `user/cache/` 内で識別できる上記のファイルです。保存済み動画、参照素材、モデル本体、`user/npm-cache/` は対象外です。

## フォルダ構成

```text
telaWebUI/
  start-ui.cmd        # 起動
  README.md           # 日本語
  README_en.md        # 英語
  LICENSE
  webui/
    src/              # 画面・index.html
    config/           # ビルド・開発設定
    package.json
    package-lock.json
    node_modules/     # npmで導入（Git対象外）
  launcher/           # telaの起動・キュー管理
  shared/             # WebUIとランチャーの共通処理
  defaults/           # 初期設定のテンプレート
  scripts/            # check.cmd・doctor.cmd・restart.cmd
  tests/
  docs/licenses/      # NOTICE・外部コンポーネントの案内
  dist/               # ビルドしたWebUI（Git対象外）
  runtime/            # Node.js・tela・FFmpeg（Git対象外）
  user/               # 個人設定・履歴・キャッシュ（Git対象外）
    tela-data/models/ # 既定のモデルルート（読み書き共通）
```

コードの確認は `scripts/check.cmd`、環境診断は `scripts/doctor.cmd` を使用します。

## ライセンス

このWebUI・ランチャーは **[MIT License](LICENSE)** を適用します。

tela本体は別製品で、[上流のライセンス](https://github.com/sfumato-ai/tela/blob/v0.5.19/LICENSE)に従います。Node.js、FFmpeg、npm依存パッケージ、モデルにもそれぞれのライセンスが適用されます。これらのバイナリとモデルを本リポジトリから再配布しません。[THIRD_PARTY_NOTICES.md](docs/licenses/THIRD_PARTY_NOTICES.md)も参照してください。
