# telaWebUI

[日本語](README.md)

telaWebUI is a local web interface and Windows launcher for MiniMax-H3. It uses [tela](https://github.com/sfumato-ai/tela) to generate videos from text, animate a starting image, connect first and last frames, or work with reference images, videos and audio. You can reuse a model library from ComfyUI or another application.

<img width="992" height="765" alt="telaWebUI generation screen" src="https://github.com/user-attachments/assets/3865f4a5-3be6-4137-bf1d-531943ae012f" />

## Requirements

- Windows x64, an NVIDIA GPU and a driver compatible with your tela build
- Windows PowerShell 5.1, curl.exe and Git. Setup installs Node.js 24 LTS, FFmpeg and ffprobe.
- A compatible checkpoint, text encoder, VAEs and any other files your preset requires. Check each model’s license and memory requirements.
- Chrome or another Chromium-based browser

The tested setup used tela **v0.5.19 / Windows cu134** and Node.js **v24.16.0**. Download the runtimes, tools and models separately. Personal settings stay on your machine.

## Installation and setup

### Windows setup

1. Open PowerShell in a writable folder and clone the repository. Close the WebUI first if you're updating an existing installation.

   ```powershell
   git clone https://github.com/palealloy2999-prog/telaWebUI.git
   cd telaWebUI
   ```

2. Double-click **`setup.cmd`**. The top-right button switches between Japanese and English. Setup installs Node.js, FFmpeg and tela under `runtime/`.
3. New installations default to five **Ref2VA · Pika H3 Flex** files (about 53.5 GB). Choose **Existing folder** to reuse a model root. tela may write to that folder. To change paths after initial setup, use WebUI Settings.
4. Optionally select [PLaMo 0.8B Q4_K_M](https://huggingface.co/pfnet/plamo-3-translate-0.8b-GGUF), Gemma 4 E4B, Qwen3.5-9B or upscalers. Setup includes llama.cpp for LLMs and the matching VAEs or decoders for upscalers. For Auto system prompts, review the terms and select the H3 guides.
5. Check the [download sources and SHA-256 hashes](scripts/setup/manifest.json), applicable terms and free space. Click **Start installation**, then **Launch WebUI** after the build. For subsequent launches, use `start-ui.cmd`.

Run setup again to add models. Downloads always go under `user/tela-data/models/`. If using external folders, adjust the relevant paths in Settings as needed. Existing settings and models are preserved. Reselect interrupted downloads to resume from partial files in `user/setup/`. Each run repeats `npm ci` and the build. Logs are in `user/setup/`.

If you use an external video model folder and the downloaded GGUF files are missing from the list, add `user/tela-data/models/llm` to the search paths in LLM settings. Select **Chat Completion** for Gemma 4 E4B and Qwen3.5-9B.

### Manual and agent-assisted installation

For agent-assisted installation, point your agent to the [setup skill](skill/tela-webui-setup/SKILL.md) (in Japanese). It covers downloading and placing executables and models, building the WebUI, configuring it and testing generation.

### 1. Clone the repository

```powershell
git clone https://github.com/palealloy2999-prog/telaWebUI.git
cd telaWebUI
```

### 2. Install the executables

Extract the downloads into the following layout. Use the same paths if you already have the executables.

```text
telaWebUI/
  runtime/
    node/             # node.exe, npm.cmd and the rest of the Node.js distribution
    llama/            # Optional local LLM
      cpu/            # CPU llama-server.exe and DLLs
      cuda/           # CUDA llama-server.exe and matching DLLs
    tela/
      bin/tela.exe    # Preserve the archive structure
      assets/         # Keep all DLLs and supporting files
      ...
    tools/
      ffmpeg.exe
      ffprobe.exe
```

- Extract the contents of the [Node.js v24.16.0](https://nodejs.org/dist/v24.16.0/) Windows x64 ZIP into `runtime/node/`.
- Choose a [tela v0.5.19](https://github.com/sfumato-ai/tela/releases/tag/v0.5.19) Windows x64 build compatible with your GPU and driver. Verify the published checksum and extract the full distribution into `runtime/tela/`.
- Choose a Windows build from the [FFmpeg download page](https://ffmpeg.org/download.html). Place `ffmpeg.exe` and `ffprobe.exe` in `runtime/tools/`.

### 3. Install dependencies and build

Run these commands in PowerShell from the repository root.

```powershell
$env:Path = "$PWD\runtime\node;$env:Path"
cd webui
& ..\runtime\node\npm.cmd ci
& ..\runtime\node\npm.cmd run build
cd ..
```

### 4. Install models and configure the launcher

The launcher creates these default directories on first startup. For a fresh installation, place each file in the corresponding directory.

```text
telaWebUI/
  user/tela-data/models/
    diffusion_models/  # Checkpoints
    text_encoders/     # Text encoders
    vae/               # Video and audio VAEs
    loras/             # LoRAs
    plato_keys/        # Optional Plato Keys
    refmods/           # Optional RefMods
    llm/               # Optional GGUF models for prompts
```

#### Model downloads

For the default **Ref2VA - Pika H3 Flex** preset, download **five files** from the table below. You need the Singularity v1.3 INT8 checkpoint, Pika H3 Flex LoRA, text encoder, video VAE and audio VAE. You can add files for other presets later.

| Model | Download from Hugging Face | Destination |
|---|---|---|
| T2VA, I2VA and FL2VA | [minimax_h3_fl2va_pruned_int8_convrot.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors) | `user/tela-data/models/diffusion_models/` |
| Ref2VA (Pika and AnyFlow) | [Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors](https://huggingface.co/WarmBloodAban/Minimax-h3_Singularity/blob/main/Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors) | `user/tela-data/models/diffusion_models/` |
| Pika H3 Flex LoRA | [pika_h3_flex_ref2va_v1_bf16.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/loras/pika_h3_flex_ref2va_v1_bf16.safetensors) | `user/tela-data/models/loras/` |
| AnyFlow 2.0 LoRA | [anyflow2_h3_ref2va_33b_4step_bf16.safetensors](https://huggingface.co/sfumato-ai/AnyFlow2-H3-safetensors/blob/main/anyflow2_h3_ref2va_33b_4step_bf16.safetensors) | `user/tela-data/models/loras/` |
| Ref2VA (Base) | [minimax_h3_ref2va_pruned_int8_convrot.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors) | `user/tela-data/models/diffusion_models/` |
| Text encoder | [qwen3vl_32b_minimax_h3_int8_convrot.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/text_encoders/qwen3vl_32b_minimax_h3_int8_convrot.safetensors) | `user/tela-data/models/text_encoders/` |
| Video VAE | [minimax_h3_video_vae_int8_convrot.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/vae/minimax_h3_video_vae_int8_convrot.safetensors) | `user/tela-data/models/vae/` |
| Audio VAE | [minimax_h3_audio_vae_fp32.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/vae/minimax_h3_audio_vae_fp32.safetensors) | `user/tela-data/models/vae/` |
| Video encoder (optional) | [minimax_h3_video_vae_fp16.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/vae/minimax_h3_video_vae_fp16.safetensors) | `user/tela-data/models/vae/` |
| LoRAs (optional) | [FL2V and Ref2V LoRAs](https://huggingface.co/Comfy-Org/MiniMax-H3/tree/main/loras) | `user/tela-data/models/loras/` |

If the optional FP16 video encoder is missing, tela uses the encoder included in the INT8 video VAE.

For a smaller Qwen3-VL encoder (2B, 4B or 8B), place the matching Plato Key `.safetensors` file in `user/tela-data/models/plato_keys/` and select it under `plato-key` in Settings. Qwen3-VL-32B usually needs no Plato Key.

#### First launch

1. Double-click `start-ui.cmd`.
2. Open **http://127.0.0.1:5174** and select **設定** (Settings). To switch from Japanese to English, find **Language settings** below the presets and select **English**. The change takes effect immediately.
3. In **Runtime**, **Models** defaults to `user/tela-data/models/`. Relative paths for **Video output folder**, **Models** and **tela executable** start at the WebUI root. Use a path such as `output` for a folder inside the WebUI or an absolute path for an external folder. If you make changes, click **Save** in **Runtime**.
4. In **Presets**, select your checkpoint, text encoder, video VAE, audio VAE and any LoRAs. The video VAE handles both encoding and decoding. Leave a VAE unset to use tela’s default. Adjust the bundled presets to match your files.
5. If you changed a preset, click **Save** in **Presets**. Select the preset on the generation screen. Clicking **Run** starts tela automatically.

On first launch, the WebUI creates `user/launcher.config.json` and `user/presets/` from the bundled templates. Quantization defaults to `auto`. An explicit choice takes precedence. You can change the default Steps, CFG and Sampler in Settings. The initial sampler is `lcm`.

#### Bundled Ref2VA presets

New installations start with **Ref2VA - Pika H3 Flex**. The presets follow tela v0.5.19’s [default preset](https://github.com/sfumato-ai/tela/blob/v0.5.19/native/presets/default.txt), [AnyFlow preset](https://github.com/sfumato-ai/tela/blob/v0.5.19/native/presets/anyflow2-ref2va.txt) and [CLI recommendations](https://github.com/sfumato-ai/tela/blob/v0.5.19/docs/cli.md#official-turbo--distiller-knots). Base is a WebUI example using CFG 5.0 from the recommended range of 4.5–5.0. Generation with actual model weights remains unverified for all three configurations.

| PRESET | Checkpoint | LoRA | Sampler | CFG | Steps and schedule |
|---|---|---|---|---|---|
| Ref2VA - Pika H3 Flex | Singularity v1.3 INT8 | Pika H3 Flex · 1.0 | lcm | 1.0 | 6 · fixed knots `1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0` |
| Ref2VA - AnyFlow 2.0 | Singularity v1.3 INT8 | AnyFlow 2.0 Ref2VA · 1.0 · fold | euler | 1.0 | 4 · shift `12/3` (automatic) |
| Ref2VA - Base | MiniMax-H3 Ref2VA INT8 ConvRot | None | euler | 5.0 | 32 · shift `6/3` (automatic) |

Pika stores its knots in Form Defaults. AnyFlow and Base set shift in Extra Flags. Leave `knots` and `shift` blank under Advanced Parameters to use these schedules. Negative prompts have no effect at CFG 1 or lower.

Updates preserve your existing `user/presets/`. To add a bundled preset, close the WebUI and copy its JSON file from `defaults/presets/`. To keep a file with the same name, give the incoming file and its JSON `name` a matching unused identifier, such as `ref2va-pika.json` and `"name": "ref2va-pika"`. The bundled Pika file is `ref2va-int8.json`.

#### Reuse an existing model library

**Models** sets the directory where tela reads and writes files. Enter a relative path from the WebUI root or an absolute path to an external directory. Save a blank value to restore the default. Make sure tela can write files such as RefMods there.

Upgrades keep the existing model root. If some files exist only in the old tela data directory, move them into the selected model root yourself.

The default layout uses tela’s directory names. For a different layout, open **Settings → Runtime → Model folder mapping** and enter paths relative to the model root. The launcher creates directory links in `user/model-view/`. If multiple models in the same category share a filename, narrow the mapping to a subdirectory so the launcher can identify the file before startup.

### 5. Set up a local LLM (optional)

Download the Windows x64 build for your device from the [llama.cpp releases](https://github.com/ggml-org/llama.cpp/releases/tag/b13171). Verify each archive’s SHA-256 against the published value. Extract the files so that `llama-server.exe` sits directly inside the target directory.

- **CPU** — Extract `llama-b13171-bin-win-cpu-x64.zip` into `runtime/llama/cpu/`.
- **CUDA** — Extract both `llama-b13171-bin-win-cuda-13.5-x64.zip` and `cudart-llama-bin-win-cuda-13.5-x64.zip` into `runtime/llama/cuda/`. Choose a CUDA build compatible with your GPU and driver.

For example, download `plamo-3-translate-0.8b-Q4_K_M.gguf` from [PLaMo 3 Translate 0.8B GGUF](https://huggingface.co/pfnet/plamo-3-translate-0.8b-GGUF) and place it in `user/tela-data/models/llm/`. Until you save LLM settings, the WebUI searches the `llm/` directory under your model root. To reuse existing GGUF files, open **Settings → LLM settings** and enter one folder per line. Select a model and save your choices.

| Setting | What to choose |
|---|---|
| Processing mode | Use **PLaMo Translate** for PLaMo translation or **Chat Completion** for chat models such as Qwen. |
| Device | CPU or CUDA. The device stays fixed during inference. |
| Keep model loaded (s) | How long to retain the model after inference. The default is 300 seconds. Set 0 to unload immediately. |
| Context size (tokens) | Combined input and output limit for Chat Completion. The default is 32,768. Choose between 16,384 and 131,072 based on model support and available memory. Changes apply on the next LLM run. |
| System prompt | Instructions for Chat Completion. **Auto** follows the generation Mode. **Custom** uses the same instructions for every mode. |

**Auto** builds a system prompt for each mode from the [official MiniMax H3 guide](https://github.com/MiniMax-AI/MiniMax-H3/tree/main/skills/h3-prompt-writing). The repository omits the guide text. Skip this step if the setup agent already prepared the prompts.

For manual setup, review the territory restrictions and terms of the [MiniMax H3 Community License Agreement](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE). Only run the following command from the WebUI root if you agree to those terms.

```powershell
.\runtime\node\node.exe .\scripts\setup-h3-prompts.mjs --accept-h3-license
```

The script verifies the files it retrieves from the official GitHub repository and creates any missing files in `LLM/system_prompt/` — `T2VA.txt`, `I2VA.txt`, `FL2VA.txt` and `Ref2VA.txt`. It preserves existing files. Edits take effect on the next LLM run. Back up edited files before upgrading from older versions.

Each generated file includes shared writing rules, detailed instructions for its mode and complete examples. Ref2VA also includes the full dedicated guide.

**Custom** and PLaMo Translate need no guide download. Switching to Auto preserves your custom text. PLaMo Translate does not use a system prompt.

Auto and Custom support these placeholders at runtime: `{{mode}}`, `{{duration}}` (frames divided by 24, in seconds to two decimal places), `{{frames}}`, `{{width}}`, `{{height}}`, `{{aspect_ratio}}`, `{{audio}}` and `{{references}}`. For reference media, the LLM receives only the active labels and first/last frame roles. Describe the content of each reference in your prompt.

## Start, restart and stop

- **Start** — Double-click `start-ui.cmd`. The launcher opens your default browser when the WebUI is ready. tela starts when you run a job.
- **Apply model changes** — Save the preset in Settings and select it on the generation screen. The launcher restarts tela before the next job if required.
- **Restart the launcher** — Save any videos you want to keep and cancel running and queued jobs. Run `scripts/restart.cmd`. The script asks for confirmation if temporary videos remain.
- **Exit** — Press **Ctrl+C** in the launcher console. This stops the launcher and the tela and llama-server processes it started.
- **Stop tela only** — Click **Stop tela** at the bottom of the screen. The WebUI stays open. Click **Start tela** in the same location to start it again.

By default, the WebUI listens on `127.0.0.1:5174` and tela on `127.0.0.1:8765`. Both addresses are local to your machine. The WebUI leaves independently started tela processes running.

## Using the WebUI

### Language and field help

Under **Settings**, find **Language settings** below **Presets**. The default is Japanese. Selecting a language immediately updates the interface and saves your choice. Prompt text and preset names stay unchanged.

Hover over a heading on the generation screen or a **?** icon in Settings to see help. You can also focus these elements with Tab.

To add a language, copy [ja.json](webui/src/locales/ja.json) or [en.json](webui/src/locales/en.json) to a new filename in the same directory. Set `locale` to a unique language tag such as `fr` and `name` to the display name, for example `Français`. Translate `text` and `help`, keeping placeholders such as `{0}` intact. Reload the page to see changes. Missing keys fall back to Japanese.

### Choose a generation mode

In **Generation settings**, choose the model configuration with **PRESET** and the generation method with **Mode**. The bundled presets target Ref2VA. When duplicating one for another model, adjust the checkpoint, LoRAs, sampler, CFG, steps, knots and shift for that model.

| Mode | Example checkpoint | Inputs |
|---|---|---|
| T2VA | FL2VA | Generate from text alone. Images and videos are omitted. |
| I2VA | FL2VA | Use the first enabled image as the first frame (First). |
| FL2VA | FL2VA | Use the first enabled image as the first frame (First) and the second as the last frame (Last). |
| Ref2VA | Ref2VA | Use enabled images, videos and audio. Insert tokens such as `<Picture 1>` to refer to specific items. |

Drag images in the reference list to reorder them. I2VA and FL2VA calculate `pins` from image order and output frame count. Extra images and videos appear as **Excluded**, so you can keep them in the list when switching modes.

In Ref2VA, ffprobe checks enabled videos for audio tracks. Audio numbering starts with videos that have audio, followed by standalone audio files. With `generate`, an MP4 with audio and a WAV file use `<Audio 1>` for the MP4 track and `<Audio 2>` for the WAV. With `forced`, a single standalone audio file replaces the audio of a single video. With `none`, audio references are disabled. Uncertain numbers remain unconfirmed. Reordering media leaves existing prompt text unchanged, so check the tokens in your prompt afterward.

All four modes are available with every checkpoint. Choose a mode your model supports. Switching modes alone requires no tela restart if the model configuration stays the same.

### Upscale a generated video

1. Place the upscaler in `user/tela-data/models/upscale_models/` and its VAE or decoder in `user/tela-data/models/vae/`. To reuse existing folders, enter both paths under **Settings → Upscale settings**. Paths can be absolute or relative to the WebUI root. Click **Save** to rescan the folders and their subfolders.
2. Choose the **base resolution** in Generation settings. Under Spark, select a model and scale in **Upscale**, or choose **None** to keep the original resolution (×1). Selecting a model displays the final dimensions. A decoder selector appears if several files match.
3. Click **Run**. tela generates the video, upscales it and returns only the enlarged version. For example, ×2 takes 1024 × 576 to 2048 × 1152. The launcher restarts tela when a change in configuration requires it.

Upscale defaults to **None**. SeedVR2 requires its EMA VAE and supports ×1.5, ×2 (default), ×2.5, ×3 and ×4 in the UI. RelayVSR requires a matching Flash decoder and uses its fixed ×2 or ×4 scale. Discovery relies on the distributed filenames. Avoid duplicate filenames in each search folder.

MP4 metadata restores the base resolution and upscale settings. The ComfyUI workflow records the upscale step in a Note.

### Scene prompts

**Template** appends a template for the current mode. An untouched initial template follows mode changes. T2VA uses three sections, I2VA and FL2VA add image placement instructions to those sections, and Ref2VA uses six sections. The default FL2VA template describes one shot. For multiple shots, update the shot number for Picture 2 at the beginning to match the final shot. Check the end time if you change the duration after editing.

Write in **User input** and click **Run LLM**. The result appears in the **LLM** tab, where you can edit it. **Run again** processes the original user input again. Switching tabs alone never runs inference.

**Run sends the text from the active tab.** The WebUI saves both tabs and the active selection locally when you submit a job.

For a video-only copy to share, turn **Embed metadata** off. It defaults to on and remembers your last saved choice. When enabled, a video generated from **User input** includes only the original prompt, while a video generated from **LLM** includes both the original prompt and the LLM output. Both include the negative prompt, model names, reference filenames and generation settings. The WebUI omits startup Extra Flags from exports and discards them when importing older metadata.

PLaMo Translate translates narration into English while preserving section headings, shot numbers, reference tokens, `||` and text in straight double quotes. Use `<d>[japanese]また明日。</d>` to keep dialogue in Japanese or `<d>[english]また明日。</d>` to translate it into English. In Chat Completion, specify dialogue handling in the system prompt.

LLM controls are unavailable while the video engine starts or jobs are running or queued. Video submission is disabled during LLM inference. The launcher stops llama-server before video generation. Before CUDA inference, it asks a running tela process to release VRAM. **Stop llama** cancels loading or inference and unloads the model.

### Generation and queue

Enter a prompt, configure generation and click **Run**. During generation the button reads **Add to Queue**. Jobs run in submission order using a snapshot of their settings. The launcher restarts tela automatically when required by a change to the model or LoRA configuration.

Selecting a preset applies its models, LoRAs, Steps, CFG and Sampler. It preserves the seed, resolution, aspect ratio, prompt, reference media and mode.

- The queue holds up to 16 jobs including jobs running or saving. The total payload limit is 512 MiB, with a maximum of 256 MiB per request.
- Use a positive integer for the seed. tela v0.5.19 replaces 0 with a random value, so older history entries and metadata with seed 0 cannot reproduce the original seed.
- The `knots` field in Advanced Parameters takes precedence. If blank, the WebUI uses Form Defaults or `--knots` in Extra Flags. Enter descending values between 0 and 1. For example, `1,0.6,0` defines two intervals and therefore two steps. The WebUI omits the regular steps parameter when using knots.

To paste clipboard media, click the drop zone inside the reference panel and press **Ctrl+V**. Only that drop zone accepts pasted references.

### Local data and video export

The WebUI stores personal settings and job data under **`user/`**.

| Location | Contents |
|---|---|
| `user/launcher.config.json` | Model root, video output folder, ports and other runtime settings |
| `user/llm.config.json` | GGUF locations, processing mode, device, retention time and system prompt |
| `user/upscale.json` | Folders for upscalers and their VAEs or decoders |
| `user/presets/` | Personal presets for models, LoRAs and generation defaults |
| `user/generation.json` | Most recently submitted settings, prompts and reference information |
| `user/references/` | Reference media for restoring inputs |
| `user/history.json` | Job history |
| `user/saved-videos.json` | Saved videos and their job IDs |
| `user/preferences.json` | Display language, autosave and metadata preferences |
| `user/model-view/` | Links to existing models |
| `user/cache/`, `user/tmp/` | Cache and temporary files |
| `user/doctor.json` | Diagnostic results |

Reloading restores the inputs from your last submission. Edits you make afterward remain unsaved until you submit another job.

To restore a prompt, generation settings, models and LoRAs for the next job, drop an MP4 with telaWebUI metadata onto **Generation settings**. Dropping, pasting or selecting the same video in the reference panel simply adds it as a reference. The metadata format is specific to this WebUI. It contains reference filenames, so you will need to supply any missing source media yourself.

When you specify a video output folder, the launcher saves files directly and adds a number to duplicate filenames. Autosave is on by default. Leave the output folder blank to use the browser’s folder picker. Keep the WebUI open for browser-based autosave. Videos on tela are temporary, so save anything you want to keep before it expires or the engine restarts.

History retains job settings. After a reload, thumbnails and playback return only for videos still available in the save folder. The WebUI keeps no backup of unsaved videos.

### Open generation settings in ComfyUI

Save an MP4 with **Embed metadata** enabled and drop it onto the ComfyUI canvas. Use a version with native MiniMax-H3 nodes and MP4 workflow import. Both manual export and autosave include the workflow. Turning the option off omits both the telaWebUI metadata and the ComfyUI workflow.

The connected core nodes contain the model and LoRA selections, LoRA strengths, seed, CFG, resolution, frame count, negative prompt and the exact prompt sent to tela, including edits made on the LLM tab. Reference nodes store filenames and connections only. Reselect files if references are missing, your model subfolders differ or tela chose a default model without recording its filename.

Regular schedules use **BasicScheduler** with `simple` and the selected step count. Fixed knots use **ManualSigmas**. The node title and Note show the number of intervals as steps. For `piflow` and `res_2s`, the Note preserves the original name and the sampler defaults to `euler` as a placeholder. Output may differ between engines.

### Cache management

Open **Settings → Cache management** to see how much space tela uses for temporary files, prompt encodings and converted text encoder weights. Before clearing files manually, save any videos you need, let jobs finish and stop tela.

- On startup, the launcher removes work files and incomplete cache writes left by exited tela processes. It skips cleanup if the tela port is in use.
- The prompt cache stores encoded inputs from video prompts and reference media. tela v0.5.19 manages it with a target size of 1 GiB.
- Converted Qwen3-VL NVFP4 weights stay on disk until you clear them. Rebuilding them takes extra time on the next use.

**Clear all** covers only recognized files in these categories under `user/tmp/` and `user/cache/`. Saved videos, reference media, original models and `user/npm-cache/` are excluded.

## Directory layout

```text
telaWebUI/
  start-ui.cmd        # Start the WebUI
  README.md           # Japanese
  README_en.md        # English
  LICENSE
  webui/
    src/              # Interface and index.html
    config/           # Build and development settings
    package.json
    package-lock.json
    node_modules/     # Installed by npm, ignored by Git
  launcher/           # tela process and queue management
  shared/             # Code shared by the WebUI and launcher
  defaults/           # Initial configuration templates
  scripts/            # check.cmd, doctor.cmd and restart.cmd
  tests/
  docs/licenses/      # Notices and third-party components
  dist/               # Built WebUI, ignored by Git
  runtime/            # Node.js, tela and FFmpeg, ignored by Git
  user/               # Settings, history and cache, ignored by Git
    tela-data/models/ # Default model directory for reads and writes
```

Run `scripts/check.cmd` to check the code and `scripts/doctor.cmd` to diagnose the local environment.

## License

The WebUI and launcher use the **[MIT License](LICENSE)**.

tela is a separate product governed by its [upstream license](https://github.com/sfumato-ai/tela/blob/v0.5.19/LICENSE). Node.js, FFmpeg, npm dependencies and models each have their own licenses. This repository does not redistribute those binaries or models. See [THIRD_PARTY_NOTICES.md](docs/licenses/THIRD_PARTY_NOTICES.md).
