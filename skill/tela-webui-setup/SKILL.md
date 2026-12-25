---
name: tela-webui-setup
description: Set up telaWebUI on Windows. Place executables and models, install dependencies, build the UI, configure the first launch, and verify the installation.
---

# telaWebUI Setup Skill

[Japanese version](SKILL.ja.md)

Use this guide to set up [palealloy2999-prog/telaWebUI](https://github.com/palealloy2999-prog/telaWebUI) on Windows. You need Windows x64, an NVIDIA GPU with a compatible driver, Windows PowerShell 5.1, curl.exe, Git, and a Chromium-based browser.

For users setting up the app themselves, see [Manual setup](../../README_en.md#manual-setup). For agent-assisted placement and verification, follow this guide. Use the [setup manifest](../../scripts/setup/manifest.json) at the revision being installed as the source of truth for versions, download sources, sizes, and SHA-256 hashes. Check for existing models and free disk space before downloading. The five standard Pika files take about 53.5 GB, not including the runtime, caches, or outputs.

## Licenses

- telaWebUI: [MIT](../../LICENSE)
- tela: [License for the bundled v0.5.26 release](https://github.com/sfumato-ai/tela/blob/v0.5.26/LICENSE)
- MiniMax-H3: [MiniMax-H3 Community License Agreement](https://huggingface.co/Comfy-Org/MiniMax-H3)
- pi-H3: [MiniMax-H3 Community License Agreement](https://huggingface.co/Lakonik/pi-H3)
- Other executables and models: [Third-party notices](../../docs/licenses/THIRD_PARTY_NOTICES.md) and the licenses from each distributor.

## 1. Get the WebUI

```powershell
git clone https://github.com/palealloy2999-prog/telaWebUI.git
cd telaWebUI
```

If the repository is already cloned, reuse the existing checkout. Paths below are relative to its root.

## 2. Place executables and models

For a new installation, obtain the executables and models from their distributors and place them as shown. Verify any published checksums. Choose a tela Windows x64 build that supports the GPU and driver, and preserve the archive layout, including DLLs and supporting files.

```text
telaWebUI/
  runtime/
    node/             # Node.js v24.16.0 Windows x64 ZIP contents
    tela/
      bin/tela.exe    # full distribution pinned in the manifest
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
      taeh3_decoder_int8.safetensors  # video preview (optional)
    loras/
      pika_h3_flex_ref2va_v1_bf16.safetensors
    refmods/          # RefMod (optional)
    llm/              # GGUF (optional)
    plato_keys/       # for smaller text encoders
```

See [Downloads](#downloads) for model sources. The standard setup uses Qwen3-VL-32B and generally does not need a Plato Key. For a 2B, 4B, or 8B text encoder, place the matching Plato Key in `user/tela-data/models/plato_keys/` and select it in the preset. The encoding-only `minimax_h3_video_vae_fp16.safetensors` is optional. When it is absent, the INT8 VAE provides the encoder.

### Reuse existing models

To reuse models from ComfyUI or another installation without downloading or copying them, set the existing model root under Settings → Runtime → Models. Use an absolute path or a path relative to the WebUI folder. tela also writes to this location. Save a blank path to return to the default. Updates keep the configured model root but do not move files that exist only in the old tela data folder.

If the folder names differ from tela's defaults, set the model folder mapping using paths relative to the model root. For example:

```json
{
  "diffusion_models": "DiffusionModels",
  "text_encoders": "TextEncoders",
  "vae": "VAE",
  "loras": "Lora"
}
```

The WebUI creates links to existing models under `user/model-view/` and searches subfolders. If two files in the same category have the same name, selection is rejected; narrow the mapped locations.

### Local LLM (optional)

Download the appropriate Windows x64 build from the [official llama.cpp release](https://github.com/ggml-org/llama.cpp/releases/tag/b13171). Verify each archive's SHA-256 against the distributor's hash and extract so that `llama-server.exe` is directly inside the destination folder.

- CPU: extract `llama-b13171-bin-win-cpu-x64.zip` into `runtime/llama/cpu/`.
- CUDA: extract both `llama-b13171-bin-win-cuda-13.5-x64.zip` and `cudart-llama-bin-win-cuda-13.5-x64.zip` into `runtime/llama/cuda/`. Use a CUDA build supported by the GPU and driver.

For example, put `plamo-3-translate-0.8b-Q4_K_M.gguf` from [PLaMo 3 Translate 0.8B GGUF](https://huggingface.co/pfnet/plamo-3-translate-0.8b-GGUF) in `user/tela-data/models/llm/`. Until LLM settings are saved, the WebUI searches the `llm/` folder under the model root. To reuse existing GGUF files, add their folders one per line under Settings → LLM Settings → Model Roots. Select the model and save these settings:

| Setting | Value |
|---|---|
| Processing mode | **PLaMo Translate** for dedicated PLaMo translation; **Chat Completion** for chat models such as Qwen. |
| Device | CPU or CUDA. The device does not switch automatically while running. |
| Model keep-alive (seconds) | Time to keep the model loaded after inference. The default is 300 seconds; 0 unloads it immediately. |
| Context length (tokens) | Combined input and output limit for Chat Completion. The default is 32,768. Choose 16,384–131,072 based on the model's supported context and available memory. Changes apply to the next LLM request. |
| System prompt | For Chat Completion, Auto follows the generation mode; Custom uses the same input field for all modes. |

Use **Chat Completion** for Gemma 4 E4B and Qwen3.5-9B. If video uses an external model root and the GGUF downloaded by setup is missing from the selector, add `user/tela-data/models/llm` to the LLM search paths. Skip this section if no LLM is needed.

#### Set up Auto for Chat Completion

1. Before an upgrade, preserve any edits in `LLM/system_prompt/*.txt`. If all four files exist and are nonempty, there is nothing to download. Skip this procedure for Custom, PLaMo Translate, or when no LLM is used.
2. Show the user the [MiniMax H3 Community License Agreement](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE). Run the following only after the user verifies the applicable regions and terms and accepts them. Do not accept on the user's behalf. If they have not accepted, skip the download, suggest Custom, and continue setup.
3. From the WebUI root, run the following. The script downloads the guide from a pinned revision of the official GitHub repository, verifies it, and generates only missing files.

```powershell
.\runtime\node\node.exe .\scripts\setup-h3-prompts.mjs --accept-h3-license
```

4. Verify that `T2VA.txt`, `I2VA.txt`, `FL2VA.txt`, and `Ref2VA.txt` under `LLM/system_prompt/` are nonempty. Keep the generated files local; do not commit or distribute them. If downloading or verification fails, leave verification enabled and report why Auto is not ready.

## 3. Install dependencies and build

Run from the repository root:

```powershell
$env:Path = "$PWD\runtime\node;$env:Path"
cd webui
& ..\runtime\node\npm.cmd ci
& ..\runtime\node\npm.cmd run build
cd ..
```

The `package.json` and dependencies are in `webui/`. Run npm commands from that directory. The npm cache is stored in `user/npm-cache/`.

## 4. First launch and configuration

`setup.cmd` reuses runtimes that match the [distribution hashes](../../scripts/setup/runtime-hashes.json). On a mismatch, leave existing files intact and report the discrepancy. Set a custom `telaPath` only in `user/launcher.config.json` while the WebUI is stopped. Do not connect to an externally launched tela process. If a port is in use, choose a free port. Do not put launcher-managed options in Extra Flags. Start and stop through the WebUI or the bundled scripts, and do not include session or authentication keys in output.

1. Run `start-ui.cmd` from the repository root. The default browser opens when the WebUI is ready. The default URL is `http://127.0.0.1:5174`.
2. In Settings → Runtime, confirm that Models points to `user/tela-data/models/`. Set the video output folder to a path relative to the WebUI folder (for example, `output`) or an absolute path. Save any changes in Runtime.
3. In Presets, select the Checkpoint, Text Encoder, Video VAE, Audio VAE, and any LoRAs. Adapt the included presets to your models and available VRAM. Quantization defaults to `auto`; explicit settings take precedence. Save any changes in Presets.
4. The initial preset, `Ref2VA - Pika H3 Flex`, uses Pika LoRA at 1.0, 6 steps with fixed knots, CFG 1.0, and the `lcm` sampler. See [Included Ref2VA presets](#included-ref2va-presets) for AnyFlow 2.0 and Base.
5. Select the `PRESET` on the generation screen. Changing it applies the models, LoRAs, steps, CFG, and sampler. If you edited the already-selected preset during first setup, reload the page before generating and confirm the settings. If you update an existing preset after generating, select another preset and then switch back. The seed, aspect ratio, resolution, duration, prompt, and reference media are not changed.
6. All four video modes remain selectable; choose the mode the model supports. With an FL2VA checkpoint, use T2VA (no image), I2VA (start image), or FL2VA (start and end images). With a Ref2VA checkpoint, use Ref2VA. See [Downloads](#downloads) for checkpoints and [Choose a video generation mode](../../README_en.md#choose-a-video-generation-mode) for input requirements.
7. Select Run to generate. If tela is stopped, the WebUI starts it; if its launch configuration differs, the WebUI restarts it automatically. To check startup without generating, use Start tela at the bottom of the page to start the active preset.

The selected Video VAE is used for both encoding and decoding. If none is selected, tela uses its default. Auto-save is on by default. When the output folder is blank, the WebUI uses the browser folder picker. Personal settings, presets, and history are stored under `user/` and are not tracked by Git.

### Included Ref2VA presets

New installations start with **Ref2VA - Pika H3 Flex**. These presets are based on tela v0.5.24's [default preset](https://github.com/sfumato-ai/tela/blob/v0.5.24/native/presets/default.txt), [AnyFlow preset](https://github.com/sfumato-ai/tela/blob/v0.5.24/native/presets/anyflow2-ref2va.txt), and [CLI recommendations](https://github.com/sfumato-ai/tela/blob/v0.5.24/docs/cli.md#official-turbo--distiller-knots). Base is a WebUI example that uses CFG 5.0 from the recommended 4.5–5.0 range. None of these three configurations has been verified with a real-model render.

| PRESET | Checkpoint | LoRA | Sampler | CFG | Steps and schedule |
|---|---|---|---|---|---|
| Ref2VA - Pika H3 Flex | Singularity v1.3 INT8 | Pika H3 Flex · 1.0 | lcm | 1.0 | 6 · fixed knots `1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0` |
| Ref2VA - AnyFlow 2.0 | Singularity v1.3 INT8 | AnyFlow 2.0 Ref2VA · 1.0 · fold | euler | 1.0 | 4 · computed from shift `12/3` |
| Ref2VA - Base | MiniMax-H3 Ref2VA INT8 ConvRot | None | euler | 5.0 | 32 · computed from shift `6/3` |

Pika's knots are in the preset's Form Defaults. AnyFlow and Base set shift through Extra Flags. To use the recommendations, leave `knots` and `shift` blank under Advanced Parameters on the generation screen. Negative prompts have no effect when CFG is 1 or lower.

Updates do not overwrite `user/presets/`. To add presets, close the WebUI and copy the desired JSON files from `defaults/presets/`. To keep an existing file with the same name, give the new copy an unused identifier and use it for both its filename and its JSON `name` (for example, `ref2va-pika.json` and `"name": "ref2va-pika"`). The bundled Pika file is `ref2va-int8.json`.

## 5. pi-H3 adapter (optional)

This procedure applies the pi-H3 1.5 four-step adapter as a LoRA and decodes with the Video VAE. Duplicate the preset, switch its checkpoint to FL2VA, and remove its old LoRA, Form Defaults knots, and Extra Flags shift. Save it under a distinct pi-H3 preset name. Put the adapter in `user/tela-data/models/loras/`, select it in the preset's LoRA field, and set its weight to `1.0`. If you install multiple adapters, ensure their filenames are unique.

- Generation Defaults: sampler `piflow`, steps `4`, CFG `1.0`.
- Extra Flags / Form Defaults: add `"--shift", "12/3"` to the existing `extraFlags` array.

For example, to retain an existing VRAM budget:

```json
["--vram-budget", "auto", "--shift", "12/3"]
```

Save the preset and select it again on the generation screen. This is not the DWD method, which does not use the Video VAE. Do not set `--dwd-adapter`.

## 6. Verify and stop

- Confirm that the generation screen shows the selected Checkpoint and LoRA. Expand the details and verify the VAE and Text Encoder too.
- Add one reference image and a prompt, then check that a 5-second, 1 Mpx generation completes.
- To verify video previews, turn them on. Confirm that `taeh3_decoder_int8.safetensors` is in the chosen model root's VAE folder and that previews appear while generating.
- Confirm that the MP4 is saved to the destination. If META saving is enabled, drop the MP4 onto the generation settings area and verify that the settings are restored. Adding it as reference media must not restore settings.
- If something goes wrong, check the on-screen logs and the output of `scripts/doctor.cmd`. Diagnostics are saved in `user/doctor.json`.
- For code checks, use `scripts/check.cmd`.
- To stop just tela, use Stop tela at the bottom of the page. To exit the entire WebUI, press Ctrl+C in the console that launched it.
- Use `scripts/restart.cmd` to restart the whole launcher. First cancel running and queued jobs, and wait for auto-save to finish.

## Updating and connecting

- Before upgrading to v0.5.26, stop the WebUI and tela. `setup.cmd` recognizes verified v0.5.19 and v0.5.24 runtimes matching the selected CUDA variant. After upgrade confirmation, it verifies the new release and moves the entire old folder aside to `runtime/tela-v<version>-…`. If the swap fails, it attempts to restore the old version. If the existing runtime does not match an official distribution, move `runtime/tela` aside manually before retrying. Even for a manual upgrade, do not extract on top of the old runtime or replace only the executable. Compare the ZIP with the [manifest](../../scripts/setup/manifest.json) and the extracted files with the [runtime hash list](../../scripts/setup/runtime-hashes.json). Run `runtime/tela/bin/tela.exe --version` before launch.
- `setup.cmd` saves downloaded models to `user/tela-data/models/`. If the existing model root is external, configure the needed paths in the WebUI. Reselect the same item to resume an interrupted download from the partial file in `user/setup/`, where logs are also saved. A rerun installs dependencies and builds the UI again. It does not overwrite settings or existing files.
- To update the repository, run `git pull` from its root and repeat the build commands in step 3. Personal settings in `user/` are kept.
- Source changes do not update an existing `dist/` until you rebuild. Launcher changes take effect after restarting the WebUI.
- The default ports are 5174 for the WebUI and 8765 for tela; both bind only to 127.0.0.1. If the ports were changed, check the saved settings.
- If the WebUI detects an externally launched tela process, it does not stop or restart it.

## Downloads

### Standard models

| Type | Download (Hugging Face) | Destination |
|---|---|---|
| T2VA / I2VA / FL2VA | [minimax_h3_fl2va_pruned_int8_convrot.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors) | `user/tela-data/models/diffusion_models/` |
| Ref2VA · Pika / AnyFlow (shared) | [Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors](https://huggingface.co/WarmBloodAban/Minimax-h3_Singularity/blob/main/Minimax-h3_Singularity_ref2va_Pruned_v1.3_int8.safetensors) | `user/tela-data/models/diffusion_models/` |
| Pika H3 Flex LoRA | [pika_h3_flex_ref2va_v1_bf16.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/loras/pika_h3_flex_ref2va_v1_bf16.safetensors) | `user/tela-data/models/loras/` |
| AnyFlow 2.0 LoRA | [anyflow2_h3_ref2va_33b_4step_bf16.safetensors](https://huggingface.co/sfumato-ai/AnyFlow2-H3-safetensors/blob/main/anyflow2_h3_ref2va_33b_4step_bf16.safetensors) | `user/tela-data/models/loras/` |
| Ref2VA · Base | [minimax_h3_ref2va_pruned_int8_convrot.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors) | `user/tela-data/models/diffusion_models/` |
| Text encoder | [qwen3vl_32b_minimax_h3_int8_convrot.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/text_encoders/qwen3vl_32b_minimax_h3_int8_convrot.safetensors) | `user/tela-data/models/text_encoders/` |
| Video VAE | [minimax_h3_video_vae_int8_convrot.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/vae/minimax_h3_video_vae_int8_convrot.safetensors) | `user/tela-data/models/vae/` |
| Audio VAE | [minimax_h3_audio_vae_fp32.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/vae/minimax_h3_audio_vae_fp32.safetensors) | `user/tela-data/models/vae/` |
| Video preview (optional) | [taeh3_decoder_int8.safetensors](https://huggingface.co/sfumato-ai/TAEH3/resolve/1325c1f372f703224086073c3b1596985d0d172b/taeh3_decoder_int8.safetensors) (about 9.9 MB; see the [`taeh3` manifest entry](../../scripts/setup/manifest.json)) | `user/tela-data/models/vae/` |
| Video encoding (optional) | [minimax_h3_video_vae_fp16.safetensors](https://huggingface.co/Comfy-Org/MiniMax-H3/blob/main/vae/minimax_h3_video_vae_fp16.safetensors) | `user/tela-data/models/vae/` |
| LoRA (optional) | [FL2V and Ref2V LoRAs](https://huggingface.co/Comfy-Org/MiniMax-H3/tree/main/loras) | `user/tela-data/models/loras/` |

To start with Pika, obtain the Singularity checkpoint, Pika LoRA, text encoder, video VAE, and audio VAE. Add TAEH3 for video previews (it is included in the recommended video set in `setup.cmd`). If a matching file already exists in the VAE folder under an external model root, do not download it again. Download the AnyFlow 2.0 and Base weights or the FL2VA checkpoint only if needed.

### Optional models

- pi-H3 1.5 adapter: [Lakonik/pi-H3](https://huggingface.co/Lakonik/pi-H3) → `user/tela-data/models/loras/`
- INT4 weights: [sfumato-ai/MiniMax-H3-INT4](https://huggingface.co/sfumato-ai/MiniMax-H3-INT4)
- NVFP4 weights: [sfumato-ai/MiniMax-H3-NVFP4](https://huggingface.co/sfumato-ai/MiniMax-H3-NVFP4)
- AnyFlow 2.0 LoRA: [sfumato-ai/AnyFlow2-H3-safetensors](https://huggingface.co/sfumato-ai/AnyFlow2-H3-safetensors)
- CodecOPSD LoRA: [HikariDawn/CodecOPSD-H3-Ref2VA](https://huggingface.co/HikariDawn/CodecOPSD-H3-Ref2VA)

### Executables

- tela: [Official v0.5.26 release](https://github.com/sfumato-ai/tela/releases/tag/v0.5.26). Use the [manifest](../../scripts/setup/manifest.json) for the pinned version and Windows CUDA ZIPs.
- Node.js: [v24.16.0 Windows x64 ZIP](https://nodejs.org/dist/v24.16.0/).
- FFmpeg / ffprobe: use a Windows distributor listed on the [FFmpeg download page](https://ffmpeg.org/download.html).
