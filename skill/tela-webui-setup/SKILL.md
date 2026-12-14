---
name: tela-webui-setup
description: WindowsでtelaWebUIを導入するときに使用する。実行ファイル・モデルの配置、依存関係の導入、ビルド、初回設定と動作確認を行う。
---

# telaWebUI 導入スキル

[palealloy2999-prog/telaWebUI](https://github.com/palealloy2999-prog/telaWebUI) をWindowsマシンに導入する手順。
前提はWindows x64、NVIDIA GPU、Git、ChromeまたはChromium系ブラウザ。
作業前に対象リポジトリの [README](../../README.md) を読み、バージョン・配置・コマンドが変わっている場合はREADMEを優先する。

## ライセンス

- telaWebUI: [MIT](../../LICENSE)
- tela v0.5.19: [BUSL-1.1](https://github.com/sfumato-ai/tela/blob/v0.5.19/LICENSE)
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
      bin/tela.exe    # tela v0.5.19の配布物一式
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

ComfyUIなどのモデルを既に持っている場合は、再ダウンロードやコピーをせず、「設定 → 実行環境 → モデル」に既存のモデルルートを指定できる。WebUIフォルダ基準の相対パスまたは絶対パスを使用する。指定先はtelaの書き込み先も兼ねる。既存モデルの自動移動は行わない。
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

サブフォルダも検索する。同じ区分内に同名モデルが複数ある場合は選択が曖昧になるため、実際の配置に合わせて参照するサブフォルダを絞る。

### ローカルLLM（任意）

翻訳・プロンプト拡張もセットアップする場合は[READMEの手順5](../../README.md#5-ローカルllmの準備任意)に従い、llama.cppのCPU版を `runtime/llama/cpu/`、CUDA版を `runtime/llama/cuda/` に配置する。使用するデバイスに対応した版を選ぶ。GGUFは `user/tela-data/models/llm/` または既存フォルダを使い、LLM設定のモデルルートに1行ずつ指定する。PLaMo TranslateとChat Completionの選択、実行デバイス、モデル保持時間、システムプロンプトを確認して保存する。LLMを使わない場合は省略できる。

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

1. ルートの`start-ui.cmd`を実行する。WebUIの準備完了後、既定ブラウザで画面が開く。初期URLは`http://127.0.0.1:5174`。
2. 「設定 → 実行環境」で`モデル`が`user/tela-data/models/`を参照していることを確認し、`動画出力フォルダ`にWebUI配下の相対パス（例 `output`）または絶対パスを指定する。変更した場合は「実行環境」で保存する。
3. 「プリセット」でCheckpoint、Text Encoder、Video VAE、Audio VAE、必要なLoRAを選択する。付属プリセットを所有モデルと搭載VRAMに合わせる。量子化は`auto`が初期値で、明示指定を優先する。変更した場合は「プリセット」で保存する。
4. 初期選択の `Ref2VA - Pika H3 Flex` はPika LoRA 1.0、固定knotsの6ステップ、CFG 1.0、Sampler `lcm`。AnyFlow 2.0とBaseの構成は[README](../../README.md#付属のref2vaプリセット)を参照する。
5. 生成画面で使用する`PRESET`を選択する。選択変更で各モデル・LoRA、STEP・CFG・Samplerを反映する。初回設定で最初から選択中のプリセットを編集した場合は、生成前に画面をリロードして反映を確認する。生成後に既存プリセットを更新した場合は、一度別のプリセットを選んでから選び直す。Seed・比率・解像度・時間・プロンプト・参照素材は変更されない。
6. 生成設定のModeは常に4種類から選べる。使用モデルの対応方式に合わせて選択する。例えばFL2VAチェックポイントではT2VA（画像なし）、I2VA（開始画像）、FL2VA（開始・終了画像）から選ぶ。Ref2VAチェックポイントではRef2VAを使う。モデルのダウンロード先と入力方法は[README](../../README.md)を参照する。
7. 「Run」で生成を開始する。停止中ならtelaを起動し、起動構成が異なる場合は自動で再起動する。生成せず起動確認だけをする場合は、画面下部の「tela起動」で現在アクティブなプリセットを起動する。

Video VAEの選択はエンコード・デコード共通で使用する。VAEを未指定にするとtela既定値を使用する。
自動保存は初期状態でON。保存先が空欄の場合はブラウザのフォルダ選択を使用する。
個人設定・プリセット・履歴は`user/`内に保存され、Git対象外となる。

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
- 保存先にMP4が保存されること。META保存がONなら、そのMP4を「生成設定」エリアへドロップして設定を復元できること。参照メディアへの追加では設定を復元しないこと。
- 問題がある場合は、画面のログと`scripts/doctor.cmd`の出力を確認する。診断結果は`user/doctor.json`に保存される。
- コードの確認には`scripts/check.cmd`を使用する。
- telaのみの停止は画面下部の「tela停止」。WebUI全体の終了は、起動したコンソールでCtrl+C。
- ランチャー全体の再起動は`scripts/restart.cmd`。先に実行中・待機中のジョブを中止し、自動保存の完了を待つ。

## 更新・接続先

- 更新はリポジトリのルートで`git pull`後、手順3のビルドコマンドを実行する。`user/`内の個人設定は保持する。
- ソース変更だけでは既存の`dist/`へ反映されないため、再ビルドする。ランチャーの変更はWebUIの再起動後に反映される。
- 初期ポートはWebUIが5174、telaが8765。いずれも127.0.0.1に限定して待ち受ける。ポートを変更した環境では保存設定を確認する。
- 別途起動されたtelaを検出した場合、WebUIからそのプロセスを停止・再起動しない。

## 入手先一覧

### 標準モデル

[Singularity v1.3 INT8](https://huggingface.co/WarmBloodAban/Minimax-h3_Singularity/blob/main/Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors)と、[Comfy-Org/MiniMax-H3](https://huggingface.co/Comfy-Org/MiniMax-H3)のPika H3 Flex Ref2VA LoRA・テキストエンコーダー・映像VAE・音声VAEを取得する。

T2VA・I2VA・FL2VAには[FL2VAチェックポイント](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors)を使用する。この3方式だけを使う場合はRef2VAチェックポイントを省略できる。必要に応じて[モデルに対応するLoRA](https://huggingface.co/Comfy-Org/MiniMax-H3/tree/main/loras)を選ぶ。

### 任意モデル

- pi-H3 1.5アダプタ: [Lakonik/pi-H3](https://huggingface.co/Lakonik/pi-H3) → `user/tela-data/models/loras/`
- INT4版: [sfumato-ai/MiniMax-H3-INT4](https://huggingface.co/sfumato-ai/MiniMax-H3-INT4)
- NVFP4版: [sfumato-ai/MiniMax-H3-NVFP4](https://huggingface.co/sfumato-ai/MiniMax-H3-NVFP4)
- AnyFlow 2.0 LoRA: [sfumato-ai/AnyFlow2-H3-safetensors](https://huggingface.co/sfumato-ai/AnyFlow2-H3-safetensors)
- CodecOPSD LoRA: [HikariDawn/CodecOPSD-H3-Ref2VA](https://huggingface.co/HikariDawn/CodecOPSD-H3-Ref2VA)

### 実行ファイル

- tela: [v0.5.19リリース](https://github.com/sfumato-ai/tela/releases/tag/v0.5.19)
- Node.js: [v24.16.0 Windows x64 ZIP](https://nodejs.org/dist/v24.16.0/)
- FFmpeg / ffprobe: [FFmpegダウンロード案内](https://ffmpeg.org/download.html)のWindows配布元
