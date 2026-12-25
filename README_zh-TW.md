# telaWebUI

[日本語](README.md) | [English](README_en.md) | [简体中文](README_zh-CN.md)

telaWebUI 是專為 MiniMax-H3 設計的本機 Web 介面與 Windows 啟動器，透過 [tela](https://github.com/sfumato-ai/tela) 快速生成影片。
從撰寫提示詞、生成影片到放大畫面，全程都能在自己的電腦上，透過同一個介面完成。

- **依畫面比例與秒數規劃影片** — 選擇寬高比與百萬畫素數，再輸入影片長度（秒），WebUI 就會依照 tela 的要求自動計算寬度、高度與影格數。
- **對照參考素材撰寫提示詞** — 拖入圖片、影片與音訊，按一下 `<Picture 1>`、`<Audio 2>` 等標籤即可插入提示詞。同時使用含有音軌的影片與獨立音訊檔時，WebUI 也會自動為音訊編號。
- **從歷程記錄調整設定並重新生成** — 叫出喜歡的影片所用的設定，只要修改幾個字或調整 LoRA 強度，就能試出不同的效果。
- **從 MP4 還原生成設定** — 將含有 telaWebUI 中繼資料的影片拖到「生成設定」，即可還原提示詞、模型、LoRA 等設定。拖到 ComfyUI 畫布上，還能開啟已將這些設定套用到標準節點的工作流程。
- **直接使用現有模型庫** — 指定 ComfyUI 等應用程式的模型資料夾，省去複製或重新下載大型模型檔的時間。
- **用本機 LLM 翻譯與擴寫提示詞** — 保留原文的同時，用 PLaMo 將場景描述譯為英文，或用 Qwen、Gemma 豐富畫面細節。對白可另行指定語言。
- **在 LLM 與影片生成之間切換時自動管理顯示記憶體** — 生成影片前，啟動器會自動停止 LLM。使用 CUDA 執行 LLM 前，啟動器會要求執行中的 tela 釋放顯示記憶體。在同一張顯示卡上反覆調整提示詞與生成影片時，不必手動卸載模型。
- **切換模型與 LoRA，連續生成影片** — 切換預設時，提示詞、參考素材與解析度都會保留。將設定不同的工作加入佇列後，啟動器會視需要自動重新啟動 tela，依序執行各項工作。
- **生成後自動放大並儲存** — 影片生成後，立即使用 SeedVR2 或 RelayVSR 放大畫面，並儲存到指定資料夾。
- **在同一個視窗完成安裝** — 使用 Windows 安裝程式安裝執行環境，並依需求選擇影片生成、提示詞擴寫與超解析度模型。

<img width="992" height="765" alt="telaWebUI 生成頁面" src="https://github.com/user-attachments/assets/3865f4a5-3be6-4137-bf1d-531943ae012f" />

## 系統要求

- Windows x64、NVIDIA GPU 和與所用 tela 版本相容的驅動程式。
- Windows PowerShell 5.1、curl.exe 和 Git。安裝程式會安裝 Node.js 24 LTS、FFmpeg 和 ffprobe。
- 相容的主模型（checkpoint）、文字編碼器、VAE 及預設所需的其他檔案。請確認各模型的授權條款和記憶體需求。
- Chrome 或其他以 Chromium 為基礎的瀏覽器。

安裝程式會為 MiniMax H3 和 H3 Image 安裝 tela **v0.5.26**（Windows cu128 / cu134）及 Node.js **v24.16.0**。儲存庫不包含執行環境、模型或個人設定。

從 v0.5.19 或 v0.5.24 升級時，請關閉 WebUI 和 tela，再執行 `setup.cmd`。舊版驗證通過後會顯示「更新」。確認後，安裝程式會驗證新版並將舊目錄移至 `runtime/tela-v<version>-…` 備份。若舊版驗證失敗，請手動移走 `runtime/tela` 並妥善保存後重試。

## 安裝和環境組態

### 手動安裝

1. 在有寫入權限的資料夾中開啟 PowerShell，執行以下指令。

   ```powershell
   git clone https://github.com/palealloy2999-prog/telaWebUI.git
   cd telaWebUI
   ```

2. 開啟 `setup.cmd`。右上角的下拉選單可選擇日文、英文、簡體中文或繁體中文。

   安裝程式會設定執行環境，並按你的選擇下載 H3 影片生成、LLM 提示詞擴寫和超解析度模型。

   <img width="722" height="576" alt="telaWebUI 安裝視窗，列出執行環境、影片模型、提示詞輔助和超解析度選項" src="https://github.com/user-attachments/assets/e7d7c405-48a1-4c82-a240-d2f88514fef0" />

3. 選擇生成模型的安裝方式。
   - **下載**：首次安裝時預設選取 Ref2VA · Pika H3 Flex 的五個檔案（約 53.5 GB）。選擇「圖像 · 輕量組態」即可選取圖像生成所需的三個檔案（約 38.5 GB）。兩種組態都能逐項調整。
   - **現有資料夾**：首次安裝時使用現有模型庫。請選擇 tela 可以寫入的資料夾。
   - **跳過**：僅安裝執行環境，跳過生成模型下載。
4. 確認可用空間和下載條款，依次按一下 **開始安裝 → 啟動 WebUI**。以後使用 `start-ui.cmd` 啟動。

如需新增模型，請先關閉 WebUI，再執行 `setup.cmd`。可查閱[下載來源和 SHA-256 雜湊值](scripts/setup/manifest.json)。

### 選用分支版本

這個 tela 分支擴充了影片預覽功能。官方版每個生成步驟會傳回一張靜態圖片。分支版可連續播放同一步驟中從影片開頭到結尾選取的最多 6 幀，讓你**在生成過程中查看整段影片的動態變化**。

關閉 WebUI 和 tela，執行 `setup-fork.cmd`。除標準安裝外，安裝程式會用 SHA-256 驗證[固定版本原始碼](scripts/setup/fork.json)，並建置到 `runtime/tela-fork`。首次建置需要 Visual Studio 2022 C++ 建置工具、CMake、Ninja 和 CUDA Toolkit（cu134 使用 13.x，cu128 使用 12.8 以上的 12.x，請設定 `CUDA_PATH`）。記錄位於 `user/setup/fork-build.log`。

之後使用 `start-ui-fork.cmd` 啟動。退出後使用 `start-ui.cmd` 切回標準版。兩者共用設定、模型和歷史記錄。本機建置不包含 CodecOPSD 所需的 codec_gazer。

### 使用 AI 代理程式輔助安裝

將[安裝技能（SKILL，日文）](skill/tela-webui-setup/SKILL.ja.md)提供給 AI 代理程式，按說明選擇下載內容、手動放置檔案、首次啟動並驗證。

### 更新現有版本和連線設定

- `setup.cmd` 根據[內建雜湊值](scripts/setup/runtime-hashes.json)檢查執行檔、DLL 和 npm。如果不一致，安裝會停止並保留原檔案。如需保留舊版執行環境，請另選目錄安裝。修復缺失檔案時需要下載對應版本。
- 預設使用 `runtime/tela/bin/tela.exe`。現有的自訂路徑仍然有效。要更改路徑，請關閉 WebUI，編輯 `user/launcher.config.json` 中的 `telaPath` 後重新啟動。啟動器僅連線至自己啟動的 tela 處理程序。若連接埠已被占用，請在設定中選擇可用連接埠。
- Extra Flags 僅接受支援的生成選項。請從舊預設移除提示不支援的選項，在專用欄位選擇模型和 VAE。如果輸出目錄連結指向 WebUI 之外，請填寫目標絕對路徑。
- 平時使用 `start-ui.cmd`。使用 Vite 在連接埠 5173 開發時，請執行 `runtime\\node\\node.exe launcher\\server.mjs --dev`。重新啟動啟動器後，請重新整理已開啟的頁面。

## 啟動、重新啟動和結束

- **啟動**：按兩下 `start-ui.cmd`。WebUI 就緒後，啟動器會開啟預設瀏覽器。執行工作時會啟動 tela。
- **套用模型變更**：儲存使用中的預設後，變更會立即套用至對應的影片或圖像生成頁面。執行中和排隊中的工作會保留送出時的設定。啟動器會在下一項工作前按需重新啟動 tela。
- **重新啟動啟動器**：先儲存需要的影片，取消執行中和排隊中的工作，再執行 `scripts/restart.cmd`。若仍有暫存影片，指令碼會要求確認。
- **結束**：在啟動器主控台按 **Ctrl+C**。啟動器及其啟動的 tela 和 llama-server 處理程序會一起停止。
- **只停止 tela**：按一下頁面底部的 **停止 tela**，WebUI 會繼續執行。按一下同一位置的 **啟動 tela** 即可再次啟動。

WebUI 預設監聽 `127.0.0.1:5174`，tela 預設監聽 `127.0.0.1:8765`，均僅限本機存取。WebUI 不會停止獨立啟動的 tela 處理程序。

## 使用 WebUI

### 語言和欄位說明

在 **設定** 的 **預設** 下方找到 **Language settings**。預設語言是日文。選擇語言後介面會立即切換並儲存選擇，提示詞和預設名稱保持不變。

將滑鼠移到生成頁面的標題或設定中的 **?** 圖標上即可檢視說明，也可按 Tab 將焦點移到這些位置。

要新增語言，請將 [ja.json](webui/src/locales/ja.json) 或 [en.json](webui/src/locales/en.json) 複製到同一目錄並改名。將 `locale` 設為唯一的語言標籤（如 `fr`），將 `name` 設為顯示名稱（如 `Français`）。翻譯 `text` 和 `help`，保留 `{0}` 等預留位置。重新整理頁面即可生效。缺少的條目會顯示日文。

### 圖像生成

1. 在 `setup.cmd` 中選擇「下載」，再按「圖像 · 輕量組態」，即可取得 [MiniMax H3 Image INT8](https://huggingface.co/Comfy-Org/MiniMax-H3-Image)、[Qwen3-VL 32B INT4](https://huggingface.co/sfumato-ai/MiniMax-H3-INT4) 和 Video VAE INT8。Video VAE 可讀取參考圖像並輸出靜態圖像。[Image VAE](https://huggingface.co/Comfy-Org/MiniMax-H3-Image/tree/main/vae) 為選用項目，僅用於輸出靜態圖像。
2. 在「圖像生成」中選擇 **minimax-h3-image-int8-int4**（文字編碼器也使用 INT8 時選 **minimax-h3-image-int8**），設定寬高比與解析度（最低 2 Mpx，預設 4 Mpx）。可以只輸入提示詞，也可以新增參考圖像並用 `<Picture 1>` 引用。Steps 的 Auto 使用模型的排程。LLM 的 Auto 讀取 `LLM/system_prompt/Image.txt`。
3. 按 **Run** 加入圖像與影片共用的佇列。PNG 儲存位置可在「圖像輸出資料夾」設定。按「傳送至影片生成」即可將結果新增為影片參考圖像。

將含有 META 的 PNG 拖到圖像生成設定即可還原設定，拖到參考區只會新增素材，拖到 ComfyUI 可開啟工作流程。參考檔案只記錄檔名。自動選擇的 VAE 和排程可能需要在 ComfyUI 中調整。

### 選擇影片生成模式

在 **生成設定** 中，用 **PRESET** 選擇模型組態，用 **Mode** 選擇生成方式。內建影片預設適用於 Ref2VA。複製預設用於其他模型時，請按模型要求調整 checkpoint、LoRA、取樣器、CFG、步數、knots 和 shift。

| Mode | 主模型範例 | 輸入 |
|---|---|---|
| T2VA | FL2VA | 僅用文字生成，忽略圖片和影片。 |
| I2VA | FL2VA | 將第一張啟用的圖片作為首影格（First）。 |
| FL2VA | FL2VA | 將前兩張啟用的圖片分別作為首影格（First）和尾影格（Last）。 |
| Ref2VA | Ref2VA | 使用已啟用的圖片、影片和音訊。插入 `<Picture 1>` 等標記來引用特定素材。 |

拖動參考清單中的圖片可調整順序。I2VA 和 FL2VA 根據圖片順序和輸出影格數計算 `pins`。多餘的圖片和影片會顯示為 **已排除**，切換模式時可以保留在清單中。

Ref2VA 透過 ffprobe 檢查已啟用的影片是否有音軌。先給有音軌的影片編號，再給獨立音訊編號。例如在 `generate` 下，同時使用帶音軌的 MP4 和 WAV 時，`<Audio 1>` 指 MP4 的音軌，`<Audio 2>` 指 WAV。在 `forced` 下，單個獨立音訊會替換單個影片的音軌。`none` 會停用音訊參考。無法確定的編號會標為未知。調整素材順序不會改寫提示詞，請自行檢查標記。

所有主模型都能選擇四種模式，請選擇模型支援的模式。模型組態不變時，僅切換模式無需重新啟動 tela。

### 放大生成的影片

1. 將放大模型放入 `user/tela-data/models/upscale_models/`，將配套 VAE 或解碼器放入 `user/tela-data/models/vae/`。要沿用現有資料夾，請在 **設定 → 超解析度設定** 中輸入這兩個路徑。可用絕對路徑或相對於 WebUI 根目錄的路徑。按一下 **儲存** 會重新掃描資料夾及其子資料夾。
2. 在生成設定中選擇**基礎解析度**。在 Spark 下方的 **Upscale** 選擇模型和放大倍數，或選擇 **無** 保持原始解析度（×1）。選好模型後會顯示最終尺寸。如有多個相符的解碼器，可從清單中選擇。
3. 按一下 **Run**。tela 生成影片後進行放大，只回傳放大後的版本。例如 ×2 將 1024 × 576 放大至 2048 × 1152。組態更改後，啟動器會按需重新啟動 tela。

Upscale 預設為 **無**。SeedVR2 需要配套的 EMA VAE，可選 ×1.5、×2（預設）、×2.5、×3 和 ×4。RelayVSR 需要相符的 Flash 解碼器，使用固定的 ×2 或 ×4 倍數。模型按發布時的檔名識別。請避免同一搜尋目錄內出現重名檔案。

MP4 中繼資料可還原基礎解析度和放大設定。ComfyUI 工作流程會在 Note 中記錄放大步驟。

### 場景提示詞

**範本** 會將目前模式的範本追加到末尾。初始範本若未經編輯，會隨模式切換。T2VA 使用三節，I2VA 和 FL2VA 還會在這三節中加入圖片位置說明，Ref2VA 使用六節。FL2VA 預設範本描述一個鏡頭。多鏡頭時，請將開頭 Picture 2 對應的鏡頭編號改為最後一個鏡頭的編號。編輯後如更改長度，請檢查結束時間。

在 **使用者輸入** 中寫好文字，按一下 **執行 LLM**。結果會在 **LLM** 分頁顯示，可以繼續編輯。**重新執行 LLM** 會再次處理使用者原文。僅切換分頁不會執行推理。

**Run 傳送目前分頁的文字。** 送出工作時，WebUI 會在本機儲存兩個分頁的內容和目前選擇。

若只想分享影片，請關閉 **嵌入中繼資料**。此選項預設開啟，並記住上次儲存的選擇。開啟時，從 **使用者輸入** 生成的影片只包含原始提示詞，從 **LLM** 生成的影片則包含原文和 LLM 輸出。兩者都會包含負面提示詞、模型名稱、參考素材檔名和生成設定。匯出時會省略啟動參數 Extra Flags，匯入舊中繼資料時也會忽略這些參數。

PLaMo Translate 將敘述文字譯為英文，保留各節標題、鏡頭編號、參考標記、`||` 和半角雙引號內的文字。用 `<d>[japanese]また明日。</d>` 保留日文對白，用 `<d>[english]また明日。</d>` 將對白譯為英文。使用 Chat Completion 時，請在系統提示詞中指定對白處理方式。

影片引擎啟動中、有工作執行或排隊時，LLM 操作會停用。LLM 推理期間無法送出影片工作。啟動器會在生成影片前停止 llama-server，在 CUDA 推理前要求正在執行的 tela 釋放顯示記憶體。**停止 llama** 可取消載入或推理並卸載模型。

### 生成和佇列

「設定」→「執行環境」→「預覽」中的影片預覽預設開啟，設定會儲存並套用至新提交的影片工作。瀏覽器從收到第 2 張靜態圖開始，以每秒 4 格循環播放 v0.5.26 的取樣過程。預覽呈現生成進度，與成片動作不同。最多暫存最近 8 張 PNG（合計 8 MiB），工作結束或離開頁面時釋放。推薦的影片模型包含 TAEH3。使用外部模型時，請將 `taeh3_decoder_int8.safetensors` 放入 VAE 資料夾。

輸入提示詞，調整生成設定，按一下 **Run**。生成期間按鈕會顯示 **Add to Queue**。工作按送出順序使用各自的設定快照執行。更改模型或 LoRA 組態後，啟動器會按需自動重新啟動 tela。

選擇預設會套用其中的模型、LoRA、Steps、CFG 和 Sampler。種子碼、解析度、寬高比、提示詞、參考素材和模式保持不變。

- 佇列最多容納 16 個工作，包括正在執行或儲存的工作。總容量上限為 512 MiB，單次要求上限為 256 MiB。
- 種子碼請使用正整數。tela v0.5.26 會將 0 換成隨機值，所以種子碼為 0 的舊歷程記錄和中繼資料無法重現原始種子碼。
- 優先使用 Advanced Parameters 中的 `knots`。留空時使用 Form Defaults 或 Extra Flags 中的 `--knots`。請按遞減順序輸入 0 到 1 之間的數值。例如 `1,0.6,0` 分成兩個區間，對應兩步。使用 knots 時不會傳送常規步數參數。

要貼上剪貼簿中的素材，請按一下參考素材面板內的拖放區，再按 **Ctrl+V**。只有該區域接受貼上的素材。

### 本機資料和影片匯出

WebUI 將個人設定和工作資料儲存在 **`user/`** 下。

| 位置 | 內容 |
|---|---|
| `user/launcher.config.json` | 模型根目錄、影片輸出資料夾、連接埠等執行環境設定 |
| `user/llm.config.json` | GGUF 路徑、處理模式、裝置、模型保留時間和系統提示詞 |
| `user/upscale.json` | 放大模型及其 VAE 或解碼器的資料夾 |
| `user/presets/` | 包含模型、LoRA 和生成預設值的個人預設 |
| `user/generation.json` | 最近一次送出的設定、提示詞和參考資訊 |
| `user/references/` | 用於還原輸入的參考素材 |
| `user/history.json` | 影片歷程記錄 |
| `user/image-history.json` | 圖片歷程記錄 |
| `user/history-limits.json` | 影片與圖片的歷程記錄保留筆數 |
| `user/saved-videos.json` | 已儲存的影片及對應工作 ID |
| `user/preferences.json` | 顯示語言、自動儲存和中繼資料偏好 |
| `user/model-view/` | 指向現有模型的連結 |
| `user/cache/`、`user/tmp/` | 快取和暫存檔案 |
| `user/doctor.json` | 診斷結果 |

重新整理頁面會還原上次送出的輸入。之後的編輯要到下次送出時才會儲存。

將帶有 telaWebUI 中繼資料的 MP4 拖到 **生成設定**，可為下一個工作還原提示詞、生成設定、模型和 LoRA。在參考素材面板中拖放、貼上或選擇同一影片只會新增參考素材。中繼資料格式為本 WebUI 專用，僅記錄參考素材檔名，缺失的原始素材需自行補充。

指定影片輸出資料夾後，啟動器會直接儲存檔案，遇到重名會新增編號。自動儲存預設開啟。輸出資料夾留空時使用瀏覽器的資料夾選擇器。使用瀏覽器自動儲存時，請保持 WebUI 頁面開啟。tela 上的影片是暫存檔案，請在過期或引擎重新啟動前儲存。

在「設定」→「歷程記錄設定」中，可分別指定影片與圖片的歷程記錄保留筆數，預設各保留 5 筆。設為 0 即可停用該類型的歷程記錄。首次啟動時，WebUI 會將現有記錄依類型分開，在各自的上限內只保留最近生成成功的工作。調低上限會永久刪除超過上限的舊記錄。MP4 和 PNG 檔案仍會保留。只要檔案還在輸出資料夾中，重新整理頁面後仍可從歷程記錄開啟。WebUI 不會備份未儲存的影片。

### 在 ComfyUI 中開啟生成設定

開啟 **嵌入中繼資料**，儲存 MP4 並將其拖到 ComfyUI 畫布。請使用支援原生 MiniMax-H3 節點和 MP4 工作流程匯入的版本。手動儲存和自動儲存都會包含工作流程。關閉此選項將同時省略 telaWebUI 中繼資料和 ComfyUI 工作流程。

已連線的核心節點包含模型、LoRA 及其強度、種子碼、CFG、解析度、影格數、負面提示詞和實際傳送給 tela 的提示詞，包括在 LLM 分頁所做的編輯。參考節點僅儲存檔名和連接關係。若素材缺失、模型子資料夾不同，或 tela 選擇預設模型時未記錄檔名，請重新選擇檔案。

常規排程使用 **BasicScheduler**、`simple` 和指定步數。固定 knots 使用 **ManualSigmas**，節點標題和 Note 中的步數為區間數。對於 `piflow` 和 `res_2s`，Note 會保留原名，取樣器暫用 `euler` 占位。不同引擎的輸出可能不同。

### 快取管理

在 **設定 → 快取管理** 中，可以檢視 tela 的暫存檔案、提示詞編碼和轉換後的文字編碼器權重占用的空間。手動清理前，請儲存需要的影片，等待工作完成並停止 tela。

- 啟動時，啟動器會清理已結束的 tela 處理程序留下的工作檔案和未寫完的快取。若 tela 連接埠正在使用，則跳過清理。
- 手動停止 tela 或正常結束啟動器時，會清除提示詞快取及已結束處理程序留下的暫存影片和暫存檔（spill）。自動切換模型時保留提示詞快取。只關閉瀏覽器不會結束啟動器。
- 影片生成後，未儲存的影片優先從 `user/tmp/tela_serve_*` 中的 MP4 播放。自動清理會保留歷程記錄中未儲存的影片。請在手動清理或 tela 檔案過期前儲存需要的影片。
- 轉換後的 Qwen3-VL NVFP4 權重會一直保留到手動清除。下次使用時重建權重需要額外時間。

**全部清除** 僅處理 `user/tmp/` 和 `user/cache/` 下能識別的上述檔案，不影響已儲存的影片、參考素材、原始模型和 `user/npm-cache/`。

## 目錄結構

```text
telaWebUI/
  setup.cmd           # 安裝
  start-ui.cmd        # 啟動 WebUI
  README.md           # 日文
  README_en.md        # 英文
  README_zh-CN.md     # 簡體中文
  README_zh-TW.md     # 繁體中文
  LICENSE
  webui/
    src/              # 介面和 index.html
    config/           # 建置和開發設定
    package.json
    package-lock.json
    node_modules/     # npm 安裝，Git 忽略
  launcher/           # tela 處理程序和佇列管理
  shared/             # WebUI 和啟動器共用的程式碼
  defaults/           # 初始組態範本
  scripts/            # check.cmd、doctor.cmd 和 restart.cmd
  tests/
  docs/licenses/      # 聲明和第三方元件
  dist/               # 建置後的 WebUI，Git 忽略
  runtime/            # Node.js、tela 和 FFmpeg，Git 忽略
  user/               # 設定、歷程記錄和快取，Git 忽略
    tela-data/models/ # 預設的模型讀寫目錄
```

執行 `scripts/check.cmd` 檢查程式碼，執行 `scripts/doctor.cmd` 診斷本機環境。

## 授權

WebUI 和啟動器採用 **[MIT 授權條款](LICENSE)**。

tela 是獨立產品，適用其[上游授權條款](https://github.com/sfumato-ai/tela/blob/v0.5.26/LICENSE)。Node.js、FFmpeg、npm 相依套件和模型各有自己的授權條款。本儲存庫不會散布這些二進位檔案或模型。詳見 [THIRD_PARTY_NOTICES.md](docs/licenses/THIRD_PARTY_NOTICES.md)。
