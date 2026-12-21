# Third-party components

The independent WebUI and launcher are licensed under MIT; see [LICENSE](../../LICENSE).
This license does not replace the licenses of external programs or model weights.

- **tela:** https://github.com/sfumato-ai/tela — executed as a separate process and not distributed here. The v0.5.26 engine license is available at https://github.com/sfumato-ai/tela/blob/v0.5.26/LICENSE. The generated sampler-name list records supported API identifiers from that version's `native/src/models/common/sampler.h`; upstream engine implementation is not included.
- **Node.js:** https://nodejs.org/ — obtain separately and retain its license notices.
- **llama.cpp (optional):** [MIT](https://github.com/ggml-org/llama.cpp/blob/b13171/LICENSE)
- **MiniMax H3 prompt writing guides** — Optional local setup downloads [MiniMax's H3 prompt writing skill](https://github.com/MiniMax-AI/MiniMax-H3/tree/199b7d0e1fd95e7b3eafa8c15eca692534142427/skills/h3-prompt-writing) directly from MiniMax and assembles mode-specific prompts under `LLM/system_prompt/`. The guides and generated files are excluded from the WebUI distribution. The guide text is subject to the [MiniMax H3 Community License Agreement](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE).
- **PLaMo 3 Translate (optional):** [PLaMo Community License](https://huggingface.co/pfnet/plamo-3-translate-0.8b-GGUF)
- **FFmpeg:** https://ffmpeg.org/legal.html — obtain separately. License terms depend on the selected build and enabled components; retain that distribution's notices.
- **React, Zustand, Vite and other npm packages:** versions are recorded in `webui/package-lock.json`. Their respective licenses and notices are distributed with the installed packages in `webui/node_modules/`.
- **TAEH3 Preview INT8** — [sfumato-ai decoder-only INT8 conversion](https://huggingface.co/sfumato-ai/TAEH3/tree/1325c1f372f703224086073c3b1596985d0d172b) of [madebyollin/taehv](https://github.com/madebyollin/taehv), [MIT License](https://github.com/madebyollin/taehv/blob/main/LICENSE), Copyright (c) 2025 Ollin Boer Bohan. Downloaded directly from the publisher.
- **Model weights and adapters:** obtained separately and governed by their publishers' licenses.

Runtime binaries, node_modules, upstream tela source, models, caches and personal user data are excluded from this repository.
