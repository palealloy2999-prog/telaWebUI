# telaWebUI

[日本語](README.md) | [English](README_en.md) | [繁體中文](README_zh-TW.md)

telaWebUI 是面向 MiniMax-H3 的本地 Web 界面和 Windows 启动器，使用 [tela](https://github.com/sfumato-ai/tela) 快速生成视频。
从编写提示词、生成视频到放大画面，全部在本机的同一个界面中完成。

- **按画面比例和时长设计视频** — 选择宽高比和百万像素数，再输入视频时长（秒），WebUI 会根据 tela 的要求自动计算宽度、高度和帧数。
- **对照参考素材编写提示词** — 拖入图片、视频和音频，点击 `<Picture 1>`、`<Audio 2>` 等标签即可插入提示词。同时使用带音轨的视频和独立音频文件时，WebUI 也会自动为音频编号。
- **从历史记录中调整设置并重新生成** — 调出喜欢的视频所用的设置，只改几个提示词或调整 LoRA 强度，就能尝试不同的效果。
- **从 MP4 恢复生成设置** — 将带有 telaWebUI 元数据的视频拖到“生成设置”，即可恢复提示词、模型、LoRA 等设置。拖到 ComfyUI 画布上，还能打开已将这些设置填入标准节点的工作流。
- **直接使用已有模型库** — 指定 ComfyUI 等应用的模型文件夹，无需复制或重新下载大型模型文件。
- **用本地 LLM 翻译和扩写提示词** — 保留原文的同时，用 PLaMo 将场景描述译为英语，或用 Qwen、Gemma 丰富画面细节。对白可以单独指定语言。
- **在 LLM 和视频生成之间切换时自动管理显存** — 生成视频前，启动器会自动停止 LLM。使用 CUDA 运行 LLM 前，启动器会请求正在运行的 tela 释放显存。在同一张显卡上反复调整提示词和生成视频时，无需手动卸载模型。
- **切换模型和 LoRA，连续生成视频** — 切换预设时，提示词、参考素材和分辨率保持不变。将不同设置的任务加入队列后，启动器会按需自动重启 tela，依次执行任务。
- **生成后自动放大并保存** — 视频生成后，立即使用 SeedVR2 或 RelayVSR 放大画面，并保存到指定文件夹。
- **在一个窗口中完成安装** — 使用 Windows 安装程序安装运行环境，并按需选择视频生成、提示词扩写和超分辨率模型。

<img width="992" height="765" alt="telaWebUI 生成页面" src="https://github.com/user-attachments/assets/3865f4a5-3be6-4137-bf1d-531943ae012f" />

## 系统要求

- Windows x64、NVIDIA GPU 和与所用 tela 版本兼容的驱动程序。
- Windows PowerShell 5.1、curl.exe 和 Git。安装程序会安装 Node.js 24 LTS、FFmpeg 和 ffprobe。
- 兼容的主模型（checkpoint）、文本编码器、VAE 及预设所需的其他文件。请确认各模型的授权条款和内存需求。
- Chrome 或其他基于 Chromium 的浏览器。

安装程序为 MiniMax H3 和 H3 Image 安装 tela **v0.5.26**（Windows cu128 / cu134）和 Node.js **v24.16.0**。仓库不包含运行环境、模型或个人设置。

从 v0.5.19 或 v0.5.24 升级时，请关闭 WebUI 和 tela，再运行 `setup.cmd`。旧版验证通过后会显示“更新”。确认后，安装程序会验证新版并将旧目录移至 `runtime/tela-v<version>-…` 备份。若旧版验证失败，请手动移走 `runtime/tela` 并妥善保存后重试。

## 安装和环境配置

### 手动安装

1. 在有写入权限的文件夹中打开 PowerShell，运行以下命令。

   ```powershell
   git clone https://github.com/palealloy2999-prog/telaWebUI.git
   cd telaWebUI
   ```

2. 打开 `setup.cmd`。右上角的下拉菜单可选择日语、英语、简体中文或繁体中文。

   安装程序会配置运行环境，并按你的选择下载 H3 视频生成、LLM 提示词扩写和超分辨率模型。

   <img width="722" height="576" alt="telaWebUI 安装窗口，列出运行环境、视频模型、提示词辅助和超分辨率选项" src="https://github.com/user-attachments/assets/e7d7c405-48a1-4c82-a240-d2f88514fef0" />

3. 选择生成模型的安装方式。
   - **下载**：首次安装时默认选中 Ref2VA · Pika H3 Flex 的五个文件（约 53.5 GB）。选择「图像 · 轻量配置」可选中图像生成所需的三个文件（约 38.5 GB）。两种配置都可以逐项调整。
   - **已有文件夹**：首次安装时使用已有模型库。请选择 tela 可以写入的文件夹。
   - **跳过**：仅安装运行环境，跳过生成模型下载。
4. 确认可用空间和下载条款，依次点击 **开始安装 → 启动 WebUI**。以后使用 `start-ui.cmd` 启动。

如需添加模型，请先关闭 WebUI，再运行 `setup.cmd`。可查阅[下载来源和 SHA-256 哈希值](scripts/setup/manifest.json)。

### 可选的分支版本

这个 tela 分支增强了视频预览功能。官方版每个生成步骤返回一张静态图。分支版可连续播放同一步骤中从视频开头到结尾选取的最多 6 帧，让你**在生成过程中查看整段视频的动态变化**。

关闭 WebUI 和 tela，运行 `setup-fork.cmd`。除标准安装外，安装程序会用 SHA-256 验证[固定版本源码](scripts/setup/fork.json)，并构建到 `runtime/tela-fork`。首次构建需要 Visual Studio 2022 C++ 生成工具、CMake、Ninja 和 CUDA Toolkit（cu134 使用 13.x，cu128 使用 12.8 及以上的 12.x，请设置 `CUDA_PATH`）。日志位于 `user/setup/fork-build.log`。

以后使用 `start-ui-fork.cmd` 启动。退出后使用 `start-ui.cmd` 切回标准版。两者共享设置、模型和历史记录。本地构建不包含 CodecOPSD 所需的 codec_gazer。

### 使用智能体辅助安装

将[安装技能（SKILL，日语）](skill/tela-webui-setup/SKILL.ja.md)提供给智能体，按说明选择下载内容、手动放置文件、首次启动并验证。

### 更新已有安装和连接设置

- `setup.cmd` 根据[内置哈希值](scripts/setup/runtime-hashes.json)检查可执行文件、DLL 和 npm。如果不一致，安装会停止并保留原文件。如需保留旧版运行环境，请另选目录安装。修复缺失文件时需要下载对应版本。
- 默认使用 `runtime/tela/bin/tela.exe`。已有的自定义路径仍然有效。要更改路径，请关闭 WebUI，编辑 `user/launcher.config.json` 中的 `telaPath` 后重新启动。启动器仅连接自己启动的 tela 进程。若端口已被占用，请在设置中选择空闲端口。
- Extra Flags 仅接受支持的生成选项。请从旧预设移除提示不支持的选项，在专用字段选择模型和 VAE。如果输出目录链接指向 WebUI 之外，请填写目标绝对路径。
- 平时使用 `start-ui.cmd`。使用 Vite 在端口 5173 开发时，请运行 `runtime\\node\\node.exe launcher\\server.mjs --dev`。重启启动器后，请刷新已打开的页面。

## 启动、重启和退出

- **启动**：双击 `start-ui.cmd`。WebUI 就绪后，启动器会打开默认浏览器。运行任务时会启动 tela。
- **应用模型更改**：保存正在使用的预设后，更改会立即应用到对应的视频或图像生成页面。运行中和排队中的任务保留提交时的设置。启动器会在下一项任务前按需重启 tela。
- **重启启动器**：先保存需要的视频，取消运行中和排队中的任务，再运行 `scripts/restart.cmd`。若仍有临时视频，脚本会请求确认。
- **退出**：在启动器控制台按 **Ctrl+C**。启动器及其启动的 tela 和 llama-server 进程会一起停止。
- **只停止 tela**：点击页面底部的 **停止 tela**，WebUI 会继续运行。点击同一位置的 **启动 tela** 即可再次启动。

WebUI 默认监听 `127.0.0.1:5174`，tela 默认监听 `127.0.0.1:8765`，均仅限本机访问。WebUI 不会停止独立启动的 tela 进程。

## 使用 WebUI

### 语言和字段帮助

在 **设置** 的 **预设** 下方找到 **Language settings**。默认语言是日语。选择语言后界面会立即切换并保存选择，提示词和预设名称保持不变。

将鼠标移到生成页面的标题或设置中的 **?** 图标上即可查看帮助，也可按 Tab 将焦点移到这些位置。

要添加语言，请将 [ja.json](webui/src/locales/ja.json) 或 [en.json](webui/src/locales/en.json) 复制到同一目录并改名。将 `locale` 设为唯一的语言标签（如 `fr`），将 `name` 设为显示名称（如 `Français`）。翻译 `text` 和 `help`，保留 `{0}` 等占位符。刷新页面即可生效。缺少的条目会显示日语。

### 图像生成

1. 在 `setup.cmd` 中选择「下载」，然后点击「图像 · 轻量配置」，即可获取 [MiniMax H3 Image INT8](https://huggingface.co/Comfy-Org/MiniMax-H3-Image)、[Qwen3-VL 32B INT4](https://huggingface.co/sfumato-ai/MiniMax-H3-INT4) 和 Video VAE INT8。Video VAE 可读取参考图像并输出静态图像。[Image VAE](https://huggingface.co/Comfy-Org/MiniMax-H3-Image/tree/main/vae) 为可选项，仅用于输出静态图像。
2. 在「图像生成」中选择 **minimax-h3-image-int8-int4**（文本编码器也使用 INT8 时选 **minimax-h3-image-int8**），设置宽高比和分辨率（最低 2 Mpx，默认 4 Mpx）。可只输入提示词，也可添加参考图像并用 `<Picture 1>` 引用。Steps 的 Auto 使用模型的调度方案。LLM 的 Auto 读取 `LLM/system_prompt/Image.txt`。
3. 点击 **Run** 加入图像和视频共用的队列。PNG 保存位置可在「图像输出文件夹」设置。点击「发送到视频生成」即可将结果添加为视频参考图像。

将包含 META 的 PNG 拖到图像生成设置可恢复设置，拖到参考区只会添加素材，拖到 ComfyUI 可打开工作流。参考文件只记录文件名。自动选择的 VAE 和调度方案可能需要在 ComfyUI 中调整。

### 选择视频生成模式

在 **生成设置** 中，用 **PRESET** 选择模型配置，用 **Mode** 选择生成方式。内置视频预设面向 Ref2VA。复制预设用于其他模型时，请按模型要求调整 checkpoint、LoRA、采样器、CFG、步数、knots 和 shift。

| Mode | 主模型示例 | 输入 |
|---|---|---|
| T2VA | FL2VA | 仅用文字生成，忽略图片和视频。 |
| I2VA | FL2VA | 将第一张启用的图片作为首帧（First）。 |
| FL2VA | FL2VA | 将前两张启用的图片分别作为首帧（First）和尾帧（Last）。 |
| Ref2VA | Ref2VA | 使用已启用的图片、视频和音频。插入 `<Picture 1>` 等标记来引用特定素材。 |

拖动参考列表中的图片可调整顺序。I2VA 和 FL2VA 根据图片顺序和输出帧数计算 `pins`。多余的图片和视频会显示为 **已排除**，切换模式时可以保留在列表中。

Ref2VA 通过 ffprobe 检查已启用的视频是否有音轨。先给有音轨的视频编号，再给独立音频编号。例如在 `generate` 下，同时使用带音轨的 MP4 和 WAV 时，`<Audio 1>` 指 MP4 的音轨，`<Audio 2>` 指 WAV。在 `forced` 下，单个独立音频会替换单个视频的音轨。`none` 会禁用音频参考。无法确定的编号会标为未知。调整素材顺序不会改写提示词，请自行检查标记。

所有主模型都能选择四种模式，请选择模型支持的模式。模型配置不变时，仅切换模式无需重启 tela。

### 放大生成的视频

1. 将放大模型放入 `user/tela-data/models/upscale_models/`，将配套 VAE 或解码器放入 `user/tela-data/models/vae/`。要复用已有文件夹，请在 **设置 → 超分辨率设置** 中输入这两个路径。可用绝对路径或相对于 WebUI 根目录的路径。点击 **保存** 会重新扫描文件夹及其子文件夹。
2. 在生成设置中选择**基础分辨率**。在 Spark 下方的 **Upscale** 选择模型和放大倍数，或选择 **无** 保持原始分辨率（×1）。选好模型后会显示最终尺寸。如有多个匹配的解码器，可从列表中选择。
3. 点击 **Run**。tela 生成视频后进行放大，只返回放大后的版本。例如 ×2 将 1024 × 576 放大至 2048 × 1152。配置更改后，启动器会按需重启 tela。

Upscale 默认为 **无**。SeedVR2 需要配套的 EMA VAE，可选 ×1.5、×2（默认）、×2.5、×3 和 ×4。RelayVSR 需要匹配的 Flash 解码器，使用固定的 ×2 或 ×4 倍数。模型按发布时的文件名识别。请避免同一搜索目录内出现重名文件。

MP4 元数据可恢复基础分辨率和放大设置。ComfyUI 工作流会在 Note 中记录放大步骤。

### 场景提示词

**模板** 会将当前模式的模板追加到末尾。初始模板若未经编辑，会随模式切换。T2VA 使用三节，I2VA 和 FL2VA 还会在这三节中加入图片位置说明，Ref2VA 使用六节。FL2VA 默认模板描述一个镜头。多镜头时，请将开头 Picture 2 对应的镜头编号改为最后一个镜头的编号。编辑后如更改时长，请检查结束时间。

在 **用户输入** 中写好文字，点击 **运行 LLM**。结果会在 **LLM** 选项卡显示，可以继续编辑。**重新运行 LLM** 会再次处理用户原文。仅切换选项卡不会运行推理。

**Run 发送当前选项卡的文字。** 提交任务时，WebUI 会在本机保存两个选项卡的内容和当前选择。

若只想分享视频，请关闭 **嵌入元数据**。此选项默认开启，并记住上次保存的选择。开启时，从 **用户输入** 生成的视频只包含原始提示词，从 **LLM** 生成的视频则包含原文和 LLM 输出。两者都会包含负面提示词、模型名称、参考素材文件名和生成设置。导出时会省略启动参数 Extra Flags，导入旧元数据时也会忽略这些参数。

PLaMo Translate 将叙述文字译为英语，保留各节标题、镜头编号、参考标记、`||` 和半角双引号内的文字。用 `<d>[japanese]また明日。</d>` 保留日语对白，用 `<d>[english]また明日。</d>` 将对白译为英语。使用 Chat Completion 时，请在系统提示词中指定对白处理方式。

视频引擎启动中、有任务运行或排队时，LLM 操作会停用。LLM 推理期间无法提交视频任务。启动器会在生成视频前停止 llama-server，在 CUDA 推理前要求正在运行的 tela 释放显存。**停止 llama** 可取消加载或推理并卸载模型。

### 生成和队列

「设置」→「运行环境」→「预览」中的视频预览默认开启，设置会保存并应用于新提交的视频任务。浏览器从收到第 2 张静态图开始，以每秒 4 帧循环播放 v0.5.26 的采样过程。预览展示生成进度，与成片动作不同。最多暂存最近 8 张 PNG（合计 8 MiB），任务结束或离开页面时释放。推荐的视频模型包含 TAEH3。使用外部模型时，请将 `taeh3_decoder_int8.safetensors` 放入 VAE 文件夹。

输入提示词，调整生成设置，点击 **Run**。生成期间按钮会显示 **Add to Queue**。任务按提交顺序使用各自的设置快照运行。更改模型或 LoRA 配置后，启动器会按需自动重启 tela。

选择预设会应用其中的模型、LoRA、Steps、CFG 和 Sampler。种子、分辨率、宽高比、提示词、参考素材和模式保持不变。

- 队列最多容纳 16 个任务，包括正在运行或保存的任务。总容量上限为 512 MiB，单次请求上限为 256 MiB。
- 种子请使用正整数。tela v0.5.26 会将 0 换成随机值，所以种子为 0 的旧历史记录和元数据无法复现原始种子。
- 优先使用 Advanced Parameters 中的 `knots`。留空时使用 Form Defaults 或 Extra Flags 中的 `--knots`。请按降序输入 0 到 1 之间的数值。例如 `1,0.6,0` 分成两个区间，对应两步。使用 knots 时不会发送常规步数参数。

要粘贴剪贴板中的素材，请点击参考素材面板内的拖放区，再按 **Ctrl+V**。只有该区域接受粘贴的素材。

### 本地数据和视频导出

WebUI 将个人设置和任务数据保存在 **`user/`** 下。

| 位置 | 内容 |
|---|---|
| `user/launcher.config.json` | 模型根目录、视频输出文件夹、端口等运行环境设置 |
| `user/llm.config.json` | GGUF 路径、处理模式、设备、模型保留时间和系统提示词 |
| `user/upscale.json` | 放大模型及其 VAE 或解码器的文件夹 |
| `user/presets/` | 包含模型、LoRA 和生成默认值的个人预设 |
| `user/generation.json` | 最近一次提交的设置、提示词和参考信息 |
| `user/references/` | 用于恢复输入的参考素材 |
| `user/history.json` | 视频历史记录 |
| `user/image-history.json` | 图片历史记录 |
| `user/history-limits.json` | 视频和图片的历史记录保留条数 |
| `user/saved-videos.json` | 已保存的视频及对应任务 ID |
| `user/preferences.json` | 显示语言、自动保存和元数据偏好 |
| `user/model-view/` | 指向已有模型的链接 |
| `user/cache/`、`user/tmp/` | 缓存和临时文件 |
| `user/doctor.json` | 诊断结果 |

刷新页面会恢复上次提交的输入。之后的编辑要到下次提交时才会保存。

将带有 telaWebUI 元数据的 MP4 拖到 **生成设置**，可为下一个任务恢复提示词、生成设置、模型和 LoRA。在参考素材面板中拖放、粘贴或选择同一视频只会添加参考素材。元数据格式为本 WebUI 专用，仅记录参考素材文件名，缺失的原始素材需自行补充。

指定视频输出文件夹后，启动器会直接保存文件，遇到重名会添加编号。自动保存默认开启。输出文件夹留空时使用浏览器的文件夹选择器。使用浏览器自动保存时，请保持 WebUI 页面打开。tela 上的视频是临时文件，请在过期或引擎重启前保存。

在「设置」→「历史记录设置」中，可以分别指定视频和图片的历史记录保留条数，默认各保留 5 条。设为 0 可关闭该类型的历史记录。首次启动时，WebUI 会将现有记录按类型分开，在各自的上限内仅保留最近生成成功的任务。调低上限会永久删除超出上限的旧记录。MP4 和 PNG 文件仍会保留。只要文件还在输出文件夹中，刷新页面后仍可从历史记录中打开。WebUI 不会备份未保存的视频。

### 在 ComfyUI 中打开生成设置

开启 **嵌入元数据**，保存 MP4 并将其拖到 ComfyUI 画布。请使用支持原生 MiniMax-H3 节点和 MP4 工作流导入的版本。手动保存和自动保存都会包含工作流。关闭此选项将同时省略 telaWebUI 元数据和 ComfyUI 工作流。

已连接的核心节点包含模型、LoRA 及其强度、种子、CFG、分辨率、帧数、负面提示词和实际发送给 tela 的提示词，包括在 LLM 选项卡所做的编辑。参考节点仅保存文件名和连接关系。若素材缺失、模型子文件夹不同，或 tela 选择默认模型时未记录文件名，请重新选择文件。

常规调度使用 **BasicScheduler**、`simple` 和指定步数。固定 knots 使用 **ManualSigmas**，节点标题和 Note 中的步数为区间数。对于 `piflow` 和 `res_2s`，Note 会保留原名，采样器暂用 `euler` 占位。不同引擎的输出可能不同。

### 缓存管理

在 **设置 → 缓存管理** 中，可以查看 tela 的临时文件、提示词编码和转换后的文本编码器权重占用的空间。手动清理前，请保存需要的视频，等待任务完成并停止 tela。

- 启动器启动时会清理已退出的 tela 进程留下的工作文件和未写完的缓存。若 tela 端口正在使用，则跳过清理。
- 手动停止 tela 或正常退出启动器时，会清除提示词缓存及已结束进程留下的临时视频和暂存文件（spill）。自动切换模型时保留提示词缓存。只关闭浏览器不会退出启动器。
- 视频生成后，未保存的视频优先从 `user/tmp/tela_serve_*` 中的 MP4 播放。自动清理会保留历史记录中未保存的视频。请在手动清理或 tela 文件过期前保存需要的视频。
- 转换后的 Qwen3-VL NVFP4 权重会一直保留到手动清除。下次使用时重建权重需要额外时间。

**全部清除** 仅处理 `user/tmp/` 和 `user/cache/` 下能识别的上述文件，不影响已保存的视频、参考素材、原始模型和 `user/npm-cache/`。

## 目录结构

```text
telaWebUI/
  setup.cmd           # 安装
  start-ui.cmd        # 启动 WebUI
  README.md           # 日语
  README_en.md        # 英语
  README_zh-CN.md     # 简体中文
  README_zh-TW.md     # 繁体中文
  LICENSE
  webui/
    src/              # 界面和 index.html
    config/           # 构建和开发设置
    package.json
    package-lock.json
    node_modules/     # npm 安装，Git 忽略
  launcher/           # tela 进程和队列管理
  shared/             # WebUI 和启动器共用的代码
  defaults/           # 初始配置模板
  scripts/            # check.cmd、doctor.cmd 和 restart.cmd
  tests/
  docs/licenses/      # 声明和第三方组件
  dist/               # 构建后的 WebUI，Git 忽略
  runtime/            # Node.js、tela 和 FFmpeg，Git 忽略
  user/               # 设置、历史记录和缓存，Git 忽略
    tela-data/models/ # 默认的模型读写目录
```

运行 `scripts/check.cmd` 检查代码，运行 `scripts/doctor.cmd` 诊断本地环境。

## 授权

WebUI 和启动器采用 **[MIT 许可证](LICENSE)**。

tela 是独立产品，适用其[上游授权条款](https://github.com/sfumato-ai/tela/blob/v0.5.26/LICENSE)。Node.js、FFmpeg、npm 依赖项和模型各有自己的授权条款。本仓库不再分发这些二进制文件或模型。详见 [THIRD_PARTY_NOTICES.md](docs/licenses/THIRD_PARTY_NOTICES.md)。
