# telaWebUI

[日本語](README.md) | [简体中文](README_zh-CN.md) | [繁體中文](README_zh-TW.md)

telaWebUI is a local web interface and Windows launcher for MiniMax-H3, powered by [tela](https://github.com/sfumato-ai/tela) for fast video generation.
Write your prompt, generate a video and upscale it, all on one screen, right on your PC.

- **Choose an aspect ratio and duration** — Pick an aspect ratio and megapixel count, then enter the duration in seconds. The WebUI calculates the width, height and frame count to fit tela’s requirements.
- **Write prompts alongside your references** — Drag in images, videos and audio, then click tags like `<Picture 1>` or `<Audio 2>` to insert them into your prompt. Audio numbering automatically accounts for both video soundtracks and separate audio files.
- **Try variations from your history** — Recall the settings for a video you like and try changing just a few words in the prompt or adjusting a LoRA’s strength.
- **Restore settings from an MP4** — Drop a video with telaWebUI metadata onto **Generation settings** to restore the prompt, models, LoRAs and other settings. Drop it onto the ComfyUI canvas to open a workflow with those settings in standard nodes.
- **Reuse your model library** — Point the WebUI to your existing ComfyUI or other model folders to avoid copying or downloading large files again.
- **Translate and expand prompts with a local LLM** — Keep your original text while PLaMo translates scene descriptions into English or Qwen and Gemma add detail. You can specify the language of dialogue separately.
- **Switch between LLMs and video generation on one GPU** — The launcher automatically stops the LLM before video generation and asks tela to free VRAM before running the LLM on CUDA. You can go back and forth between refining prompts and generating videos without manually unloading models.
- **Queue jobs with different models and LoRAs** — Switch presets without changing your prompt, references or resolution. Jobs run in order, and the launcher restarts tela automatically when needed.
- **Upscale and save automatically** — Use SeedVR2 or RelayVSR to upscale each video as soon as generation finishes and save it to your chosen folder.
- **Set up everything in one place** — The Windows installer lets you install the runtime and choose models for video generation, prompt expansion and upscaling.

<img width="992" height="765" alt="telaWebUI generation screen" src="https://github.com/user-attachments/assets/3865f4a5-3be6-4137-bf1d-531943ae012f" />

## Requirements

- Windows x64, an NVIDIA GPU and a driver compatible with your tela build
- Windows PowerShell 5.1, curl.exe and Git. Setup installs Node.js 24 LTS, FFmpeg and ffprobe.
- A compatible checkpoint, text encoder, VAEs and any other files your preset requires. Check each model’s license and memory requirements.
- Chrome or another Chromium-based browser

Setup installs tela **v0.5.26** (Windows cu128 / cu134) for MiniMax H3 and H3 Image, plus Node.js **v24.16.0**. Runtimes, models and personal settings are excluded from this repository.

To upgrade from v0.5.19 or v0.5.24, close the WebUI and tela and run `setup.cmd`. Verified installations show “Update”. After confirmation, setup checks the new package and moves the old directory to `runtime/tela-v<version>-…`. If verification of the old installation fails, move `runtime/tela` to a safe location manually and retry.

## Installation and setup

### Manual setup

1. Open PowerShell in a writable folder and run:

   ```powershell
   git clone https://github.com/palealloy2999-prog/telaWebUI.git
   cd telaWebUI
   ```

2. Open `setup.cmd`. Select Japanese, English, Simplified Chinese or Traditional Chinese from the menu in the top right.

   With one click, the installer sets up the runtime and downloads the models you select for H3 video generation, LLM prompt expansion, and upscaling.

   <img width="722" height="576" alt="telaWebUI Setup window showing runtime components and model options for video generation, prompt expansion, and upscaling" src="https://github.com/user-attachments/assets/e7d7c405-48a1-4c82-a240-d2f88514fef0" />

3. Choose how to install the generation models.
   - **Download**: Fresh installs select the five Ref2VA · Pika H3 Flex files (about 53.5 GB). Choose **Image · Lightweight** for the three image generation files (about 38.5 GB). You can customize either selection.
   - **Existing folder**: Reuse a model library on first setup. Choose a folder tela can write to.
   - **Skip**: Set up the runtime without downloading generation models.
4. Check free space and the download terms, then click **Start installation → Launch WebUI**. Use `start-ui.cmd` for subsequent launches.

To add models later, close the WebUI before running `setup.cmd` again. See [download sources and SHA-256 hashes](scripts/setup/manifest.json).

### Optional fork

This fork of tela extends video previews. The official version returns one still image per generation step. The fork plays up to six frames from the same step, spanning the beginning to the end of the shot, so you can **see how the shot moves during generation**.

Close WebUI and tela, then run `setup-fork.cmd`. It runs the standard setup, verifies the [pinned fork source](scripts/setup/fork.json) with SHA-256 and builds into `runtime/tela-fork`. The first build requires Visual Studio 2022 C++ Build Tools, CMake, Ninja and CUDA Toolkit (set `CUDA_PATH` to 13.x for cu134 or 12.8–12.x for cu128). See `user/setup/fork-build.log`.

Use `start-ui-fork.cmd` for subsequent launches. Exit and run `start-ui.cmd` to switch back. Both share settings, models and history. The local fork build omits codec_gazer for CodecOPSD.

### Agent-assisted setup

Point your agent to the [setup skill](skill/tela-webui-setup/SKILL.md) (Japanese) for download selection, manual placement, first launch and verification.

### Updating existing installations and connecting

- `setup.cmd` checks installed executables, DLLs and npm against the [bundled hashes](scripts/setup/runtime-hashes.json). It stops on a mismatch and preserves existing files. Install separately to keep an older runtime. Repairing missing files requires the matching download.
- The default executable is `runtime/tela/bin/tela.exe`. Existing custom paths remain valid. To change the path, close the WebUI, edit `telaPath` in `user/launcher.config.json` and restart. The launcher only connects to its own tela process. Select a free port in Settings if another process occupies the port.
- Extra Flags accepts supported generation options only. Remove flagged options from older presets and use the dedicated model and VAE fields. For an output link that leads outside the WebUI folder, enter the absolute destination path.
- Use `start-ui.cmd` for normal operation. For Vite development on port 5173, launch with `runtime\\node\\node.exe launcher\\server.mjs --dev`. Reload open tabs after restarting the launcher.

## Start, restart and stop

- **Start** — Double-click `start-ui.cmd`. The launcher opens your default browser when the WebUI is ready. tela starts when you run a job.
- **Apply model changes** — Saving the active preset immediately updates the corresponding Video or Image tab. Running and queued jobs keep the settings they had when submitted. The launcher restarts tela before the next job if required.
- **Restart the launcher** — Save any videos you want to keep and cancel running and queued jobs. Run `scripts/restart.cmd`. The script asks for confirmation if temporary videos remain.
- **Exit** — Press **Ctrl+C** in the launcher console. This stops the launcher and the tela and llama-server processes it started.
- **Stop tela only** — Click **Stop tela** at the bottom of the screen. The WebUI stays open. Click **Start tela** in the same location to start it again.

By default, the WebUI listens on `127.0.0.1:5174` and tela on `127.0.0.1:8765`. Both addresses are local to your machine. The WebUI leaves independently started tela processes running.

## Using the WebUI

### Language and field help

Under **Settings**, find **Language settings** below **Presets**. The default is Japanese. Selecting a language immediately updates the interface and saves your choice. Prompt text and preset names stay unchanged.

Hover over a heading on the generation screen or a **?** icon in Settings to see help. You can also focus these elements with Tab.

To add a language, copy [ja.json](webui/src/locales/ja.json) or [en.json](webui/src/locales/en.json) to a new filename in the same directory. Set `locale` to a unique language tag such as `fr` and `name` to the display name, for example `Français`. Translate `text` and `help`, keeping placeholders such as `{0}` intact. Reload the page to see changes. Missing keys fall back to Japanese.

### Generate an image

1. In `setup.cmd`, select **Download**, then **Image · Lightweight** to get [MiniMax H3 Image INT8](https://huggingface.co/Comfy-Org/MiniMax-H3-Image), [Qwen3-VL 32B INT4](https://huggingface.co/sfumato-ai/MiniMax-H3-INT4) and Video VAE INT8. Video VAE handles both reference images and still image output. The optional [Image VAE](https://huggingface.co/Comfy-Org/MiniMax-H3-Image/tree/main/vae) is used only for still image output.
2. In **Image**, select **minimax-h3-image-int8-int4** (or **minimax-h3-image-int8** for the INT8 text encoder). Choose an aspect ratio and a resolution (minimum 2 Mpx, default 4 Mpx). Enter a prompt and optionally add images using tokens such as `<Picture 1>`. Auto steps use the model schedule. The LLM’s Auto setting reads `LLM/system_prompt/Image.txt`.
3. **Run** adds the job to the shared video and image queue. Set the **Image output folder** for PNG files. **Send to video** adds the result as a video reference.

Drop a PNG with metadata on the image settings to restore its settings, on the reference area to use it as input, or in ComfyUI to open the workflow. Only filenames are stored for references. You may need to adjust the automatic VAE and schedule in ComfyUI.

### Choose a video generation mode

In **Generation settings**, choose the model configuration with **PRESET** and the generation method with **Mode**. The bundled video presets target Ref2VA. When duplicating one for another model, adjust the checkpoint, LoRAs, sampler, CFG, steps, knots and shift for that model.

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

Video preview under Settings → Runtime → Preview is on by default and saved across sessions. It applies to new video jobs. Starting with the second image, the browser loops the latest sampling snapshots from tela v0.5.26 at 4 fps. These show generation progress, not the final motion. The browser keeps up to 8 PNGs (8 MiB total) and releases them when the job ends or you leave the view. The recommended video set includes TAEH3. For external models, place `taeh3_decoder_int8.safetensors` in the VAE folder.

Enter a prompt, configure generation and click **Run**. During generation the button reads **Add to Queue**. Jobs run in submission order using a snapshot of their settings. The launcher restarts tela automatically when required by a change to the model or LoRA configuration.

Selecting a preset applies its models, LoRAs, Steps, CFG and Sampler. It preserves the seed, resolution, aspect ratio, prompt, reference media and mode.

- The queue holds up to 16 jobs including jobs running or saving. The total payload limit is 512 MiB, with a maximum of 256 MiB per request.
- Use a positive integer for the seed. tela v0.5.26 replaces 0 with a random value, so older history entries and metadata with seed 0 cannot reproduce the original seed.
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
| `user/history.json` | Video history |
| `user/image-history.json` | Image history |
| `user/history-limits.json` | Video and image history limits |
| `user/saved-videos.json` | Saved videos and their job IDs |
| `user/preferences.json` | Display language, autosave and metadata preferences |
| `user/model-view/` | Links to existing models |
| `user/cache/`, `user/tmp/` | Cache and temporary files |
| `user/doctor.json` | Diagnostic results |

Reloading restores the inputs from your last submission. Edits you make afterward remain unsaved until you submit another job.

To restore a prompt, generation settings, models and LoRAs for the next job, drop an MP4 with telaWebUI metadata onto **Generation settings**. Dropping, pasting or selecting the same video in the reference panel simply adds it as a reference. The metadata format is specific to this WebUI. It contains reference filenames, so you will need to supply any missing source media yourself.

When you specify a video output folder, the launcher saves files directly and adds a number to duplicate filenames. Autosave is on by default. Leave the output folder blank to use the browser’s folder picker. Keep the WebUI open for browser-based autosave. Videos on tela are temporary, so save anything you want to keep before it expires or the engine restarts.

In **Settings → History settings**, choose how many video and image entries to keep. Each defaults to 5. Set either limit to 0 to disable history for that type. On first launch, the WebUI separates existing entries by type and keeps only the most recent successful jobs up to each limit. Lowering a limit permanently removes older entries. MP4 and PNG files are kept and can be opened from history after a reload if they are still in the output folder. The WebUI does not back up unsaved videos.

### Open generation settings in ComfyUI

Save an MP4 with **Embed metadata** enabled and drop it onto the ComfyUI canvas. Use a version with native MiniMax-H3 nodes and MP4 workflow import. Both manual export and autosave include the workflow. Turning the option off omits both the telaWebUI metadata and the ComfyUI workflow.

The connected core nodes contain the model and LoRA selections, LoRA strengths, seed, CFG, resolution, frame count, negative prompt and the exact prompt sent to tela, including edits made on the LLM tab. Reference nodes store filenames and connections only. Reselect files if references are missing, your model subfolders differ or tela chose a default model without recording its filename.

Regular schedules use **BasicScheduler** with `simple` and the selected step count. Fixed knots use **ManualSigmas**. The node title and Note show the number of intervals as steps. For `piflow` and `res_2s`, the Note preserves the original name and the sampler defaults to `euler` as a placeholder. Output may differ between engines.

### Cache management

Open **Settings → Cache management** to see how much space tela uses for temporary files, prompt encodings and converted text encoder weights. Before clearing files manually, save any videos you need, let jobs finish and stop tela.

- On startup, the launcher removes work files and incomplete cache writes left by exited tela processes. It skips cleanup if the tela port is in use.
- Stopping tela manually or closing the launcher normally clears the prompt cache and removes temporary videos and spill files from exited processes. Automatic model switches keep the prompt cache. Closing the browser alone leaves the launcher running.
- Unsaved videos play directly from MP4 files in `user/tmp/tela_serve_*` as soon as generation finishes. Automatic cleanup keeps unsaved videos in history. Save important videos before manual cleanup or expiration in tela.
- Converted Qwen3-VL NVFP4 weights stay on disk until you clear them. Rebuilding them takes extra time on the next use.

**Clear all** covers only recognized files in these categories under `user/tmp/` and `user/cache/`. Saved videos, reference media, original models and `user/npm-cache/` are excluded.

## Directory layout

```text
telaWebUI/
  setup.cmd           # Setup
  start-ui.cmd        # Start the WebUI
  README.md           # Japanese
  README_en.md        # English
  README_zh-CN.md     # Simplified Chinese
  README_zh-TW.md     # Traditional Chinese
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

tela is a separate product governed by its [upstream license](https://github.com/sfumato-ai/tela/blob/v0.5.26/LICENSE). Node.js, FFmpeg, npm dependencies and models each have their own licenses. This repository does not redistribute those binaries or models. See [THIRD_PARTY_NOTICES.md](docs/licenses/THIRD_PARTY_NOTICES.md).
