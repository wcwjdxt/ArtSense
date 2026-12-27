<div align="center">

<img src="assets/logo.svg" alt="知画 · ArtSense Logo" width="84" height="84" />

# 知画 · ArtSense

**省心托管 · AI 自动挑搭配 · 换台机器也能 3 分钟直出第一张图的本地 ComfyUI 共创画台与作品库**

[![Release](https://img.shields.io/badge/release-v1.2.2-2563eb.svg)](https://github.com/wcwjdxt/ArtSense/releases/tag/v1.2.2)
[![Node.js](https://img.shields.io/badge/Node.js-22.5%2B-339933.svg)](https://nodejs.org/)
[![Dependencies](https://img.shields.io/badge/npm%20dependencies-0-0ea5e9.svg)](#环境要求)
[![MCP](https://img.shields.io/badge/MCP%20Tools-11-7c3aed.svg)](#通用-mcp-工具一览11-个)
[![License](https://img.shields.io/badge/License-GPL--3.0-f59e0b.svg)](LICENSE)

</div>

---

**知画（ArtSense）** 是一款专为本地 ComfyUI 打造的开源、**跨平台多 Agent 通用** AI 生图工作台与标准 **MCP 服务**（零外部 npm 依赖，纯 Node.js 原生运行）。

它**不绑定某一个特定客户端**——你可以将它作为：
- **独立网页画台**直接运行（零 Agent 依赖，开箱即用）；
- **DSH Desktop** 生态工作台协同使用（与本机 `local-data` 互通）；
- **Antigravity 插件**一键安装（11 个开箱即用 MCP 工具）；
- **Codex / Claude Code / Cursor / Cline / 任意支持标准 MCP（stdio）的 Agent** 的本地生图后端。

你只需要用自然语言说出画面想法，其余的**底模匹配、文本编码器与 VAE 自动识别、LoRA 权重搭配、原生节点编排、步数/CFG 安全护栏、局部精修、高清超分、作品归档与审美经验沉淀**全部交给「知画」自动完成。

---

## 核心亮点

1. **换一台机器也能直接出第一张图（v1.2.1）**
   - **不认死文件名，不用手动配编码器/VAE 目录**：只需在设置页添加本机的**底模**和**LoRA**目录；文本编码器（`CLIPLoader`）与 VAE（`VAELoader`）直接从 ComfyUI `/object_info` 读取，按型号与参数量（如 `Qwen3-VL 4B`、`Qwen3.5 9B`）智能匹配，自动排除 `embed / rerank / mmproj` 与错尺寸模型，无需改文件名。
   - **零第三方堆栈节点依赖**：全部预置工作流已迁移至 ComfyUI 原生 `LoraLoader` 动态链（0 / 1 / N 个 LoRA 自动首尾拼接或直连），不再硬依赖 `JosiaLoraStack`（同时向下兼容旧堆栈工作流）。
   - **架构自适应安全护栏**：原生支持 **Krea 2 / MOSS / Qwen / FIBO2** 四大架构；自动识别 Turbo 底模与加速 LoRA，缺失加速件时自动安全回退常规步数与 CFG（避免糊图、重影或跨架构报错）。
2. **会积累经验、越用越懂你的进化机制**
   - 先只读规划（`studio_plan`，不占显存），确认后再提交 ComfyUI 异步出图，支持多图批次与中断任务核对。
   - 每一次「采纳 / 保留 / 淘汰」都会沉淀为项目级与全局级审美反馈：喜欢的组合自动复用，淘汰过的失败搭配自动避坑。
   - **内置社区预置经验包（`presets/`）**：开箱自带 **92 张公开模型/LoRA 知识卡**（触发词与安全权重区间）、**99 条模型结构画像**、**11 条 SHA-256 架构指纹**以及 **8 套标准通用工作流**。即使刚安装没有历史数据，也能直接享受老手级冷启动体验。
3. **零成本多模态局部改图 & 双引擎高清超分**
   - **局部改图**：在支持看图的任意多模态 Agent 中，直接由主模型看图定位轮廓点集，调用 `studio_local_edit` 本地渲染羽化遮罩并提交 ComfyUI 原生融合修改，**无需额外支付第三方视觉 API 费用**。
   - **高清超分**：支持 **SeedVR2**（3B / 7B）与通用 `upscale_models`（如 `4x-UltraSharp` / `RealESRGAN`，支持 4× / 2× / 1.5× 精确缩放与执行前模型复核）。
4. **整洁好逛的项目制作品库**
   - **按项目自动聚合**，优先选用你的**手动指定封面**或**成品拼图/总览对比图**作为项目封面。
   - **自动过滤 AI 质检裁切图与临时检查图**，支持**隐藏已淘汰**、**项目重命名/合并**、**主题作品 / ComfyUI 输出 / 开发测试** 分类筛选，保留完整参数溯源与一键复刻/续改。
5. **清晰不绕弯的界面**
   - 创作页首屏只保留「需求 + 画幅 + 生成」与「AI 强化 / 参考图」等直接入口，模型、风格、采样与决策依据统一收进「**高级**」，需要时再展开。
   - 失败任务直接出现在画布上，写明「**生成失败 + 原因 + 处理办法**」并可一键重试，**不占用 v1/v2/v3 版本号**。
   - 首次启动自带**四项自检**（数据目录 / ComfyUI / 节点 / 模型），连上 ComfyUI 后会明确告知**哪几个系列已经可以出图**或缺少什么文件；未扫到模型时给出「去资源库扫描」直达入口。
   - 模型扫描采用**先入库立即可用、后台异步校验**机制；模型卡片展示真实架构名，红色的「归档移除」收进卡片「更多」防误触。

---

## 3 分钟出第一张图

### 环境要求
- **Node.js 22.5+**（使用原生 `node:sqlite`，**零 `npm install` 依赖**）
- **ComfyUI**（默认连接 `http://127.0.0.1:8188`，可通过 `COMFYUI_URL` 自定义本机端口或远程地址）

### 方式一：独立网页运行（不依赖任何 Agent）

```bash
git clone https://github.com/wcwjdxt/ArtSense.git
cd ArtSense
node app/local.js --open
```

1. 首次启动会自动将 `presets/` 中的社区预置工作流与模型知识卡导入数据目录（默认 `app/local-data/`，可用 `ARTSENSE_DATA_DIR` 指定），并自动打开画台。
2. 按设置页顶部**首次启动自检**提示，在「资源目录」中添加本机 ComfyUI 的**底模**目录（如 `checkpoints` / `diffusion_models`）和 **LoRA** 目录，点击扫描即可。
3. 确认自检显示可出图系列后，切到「创作」页输入一句话需求即可出图。

> **预置文件升级策略**：数据目录里的 `presets-manifest.json` 会记录每个预置文件导入时的 SHA-256。升级只替换「当前内容仍与上次记录一致」的文件，用户改过的预置原样保留；旧数据目录首次升级前会自动备份到 `preset-backup/<时间戳>/`。

### 方式二：接入 Antigravity 插件（一键安装）

```bash
git clone https://github.com/wcwjdxt/ArtSense.git
cd ArtSense
node install-antigravity.mjs
```

安装完成后重启或刷新 Antigravity，在插件页启用 **知画 · ArtSense**。

> **如何打开画台界面**：Antigravity / Claude Code / Codex / Cursor 等标准 MCP Agent 插件**不会在侧边栏出现自定义图标**，直接对 AI 说「**打开知画画台**」即可自动拉起服务并在浏览器打开完整界面（也可以直接访问 `http://127.0.0.1:18944/plugins/dsh-studio/index.html`）。

你可以直接对 AI 说：
- 「打开知画画台」
- 「用知画帮我画一组雨夜赛博街拍，2:3 比例，先规划方案」
- 「看看我的作品库有哪些项目」
- 「把刚才那张图 2 倍超分放大」

### 方式三：接入 DSH Desktop

- **共用数据与服务**：默认连接 `127.0.0.1:18944`。显式设置 `ARTSENSE_DATA_DIR` 时，MCP 会核对运行中的画台数据目录，不一致或旧版服务无法核对时会停止调用。
- **独立使用**：未打开 DSH Desktop 时，在画台 **设置 → AI 角色与服务** 配置任意 OpenAI 兼容 API（内置 **DeepSeek / Gemini / OpenRouter / 本地 Ollama** 一键模板）后可分别测试 5 个 AI 角色。文本测试只检查文字响应，读图测试经确认后会发送一张合成黑白图，可能产生 API 费用。

### 方式四：接入其他 MCP Agent（Codex / Claude Code / Cursor / Cline 等）

在任意支持标准 MCP（stdio）的客户端配置文件中添加（将路径替换为你的实际克隆目录）：

```json
{
  "mcpServers": {
    "art-sense": {
      "command": "node",
      "args": ["/path/to/ArtSense/server/mcp-server.mjs"],
      "env": {
        "STUDIO_ADDR": "127.0.0.1:18944",
        "COMFYUI_URL": "http://127.0.0.1:8188"
      }
    }
  }
}
```

---

## 页面功能介绍

启动后访问 `http://127.0.0.1:18944/plugins/dsh-studio/index.html`（沿用历史兼容路由）即可进入五大核心页面。API 与 MCP 默认直连 `http://127.0.0.1:18944`；若用 `localhost` 打开页面，服务会以 **307** 跳到 `127.0.0.1`（保留 POST 方法与请求体）。

| 页面模块 | 核心能力说明 |
| :--- | :--- |
| **1. 创作（Create）** | 一句话输入需求即可规划并生图；支持参考图、局部遮罩画板、一键复刻参数、多轮续改记录，以及实时进度预览。 |
| **2. 作品库（Gallery）** | 默认「按项目」封面视图（支持切回「散图」）；自动用成品拼图当封面、支持手动设封面、项目重命名/合并、隐藏已淘汰、秒搜与一键 2×/4× 超分。 |
| **3. 资源库（Resources）** | 统一扫描并管理本机 ComfyUI 底模、LoRA 与工作流模板；先入库可用、后台异步校验；自动识别架构并关联触发词与安全权重区间。 |
| **4. AI 实验室（Lab）** | 受控的本地对照实验与模型发现工作台，用于安全测试新 LoRA 权重阶梯与提示词对比，实验图自动归入「实验」分区，不污染日常作品库。 |
| **5. 设置（Settings）** | 首次启动四项自检、可视化增删模型/作品目录、配置 OpenAI 兼容 API（5 个 AI 角色独立测试）、超分自动触发策略与文件整理规则。 |

---

## 通用 MCP 工具一览（11 个）

| 工具名 | 用途 |
| :--- | :--- |
| `studio_plan` | 只读规划生图方案（自动检索项目经验、匹配底模与 LoRA，支持严格 Schema 显式锁定） |
| `studio_generate` | 提交生图、查进度或核对中断任务（支持 `waitSeconds` 自动等待与 `waitIfBusy` 排队防撞锁） |
| `studio_image` | 直看作品原图（自动识别作品库 SHA-256 / Studio ID / 超分图，直接返回尺寸与内联图块） |
| `studio_local_edit` | 零成本多模态局部改图（`studio_image` 看图出轮廓 → 本地渲染羽化遮罩 → 生成改图方案） |
| `studio_upscale` | 本地高清超分放大（SeedVR2 与通用 `upscale_models`，如 `4x-UltraSharp` / `RealESRGAN`；支持 `info / list / start / status / cancel`、`engine` / `model` 与 `waitSeconds`） |
| `studio_gallery` | 按项目聚合、关键词检索或按 `project` 精准拉取单个项目的全部作品 |
| `studio_gallery_scan` | 触发作品库重新扫描（自动过滤质检裁切图） |
| `studio_review` | 记录或撤回采纳 / 保留 / 淘汰反馈（自动兼容 Studio ID 与 64 位作品库 SHA-256） |
| `studio_models` | 查询本地底模与 LoRA；`action: "scan"` 触发快速扫描（先入库可用、后台算校验值）；`action: "scan-state"` 查询扫描进度 |
| `studio_health` | 检查本机画台与 ComfyUI 健康状态（画台未启动时自动后台拉起） |
| `studio_open_workbench` | 一键启动服务并在浏览器打开完整可视化画台 |

---

## 常用环境变量（可选）

| 环境变量 | 说明 |
| :--- | :--- |
| `COMFYUI_URL` | ComfyUI 接口地址（默认 `http://127.0.0.1:8188`，支持本机自定义端口或远程主机） |
| `COMFYUI_ROOT` | 本机 ComfyUI 整合包根目录（如秋叶整合包目录，用于画台自动拉起 ComfyUI） |
| `COMFYUI_START_CMD` | 自定义 ComfyUI 启动命令（支持带引号路径与 `.bat`/`.cmd` 自动包装；未写 `--port` 时自动补齐 `COMFYUI_URL` 端口） |
| `ARTSENSE_PORT` | 独立画台端口，默认 18944。MCP 使用 `STUDIO_ADDR=127.0.0.1:端口`，自动启动时使用相同端口 |
| `ARTSENSE_DATA_DIR` | 统一数据目录，让独立画台、DSH 与各 MCP 客户端共用同一份作品、模型档案与反馈 |
| `ARTSENSE_ATLAS_DIR` / `ARTSENSE_PROMPT_BANK_DIR` | 可选的本地图鉴索引 / 提示词库目录，未配置时静默关闭 |

---

## 收藏与生成

- 收藏写入数据目录的 studio.sqlite。旧浏览器中的收藏编号首次打开时会合并到当前目录，保留原列表作为备份。使用多个数据目录时，请先用原来的地址和浏览器打开对应画台。已经被旧版覆盖的标记无法自动找回。
- 主创作页点击生成后会先展示服务端方案，包括底模、LoRA、尺寸、数量和采样设置。返回调整不会提交生图任务，确认后复用该方案编号。提示强化和参考图分析可能在方案显示前执行。实验室、局部编辑和续改保持原流程。

## 隐私与安全说明

- 更换独立 API 地址时，未重新填写的密钥会清空。地址不变时可以勾选清除密钥，已保存的空值会覆盖环境变量。局部编辑线上识别支持单次授权或记住当前服务与模型，更换接收方后需重新授权。

- **100% 本地优先**：你的提示词、作品图、模型列表和数据库全部保存在本地数据目录（默认 `app/local-data/`，可用 `ARTSENSE_DATA_DIR` 指定），不会上传到任何第三方服务器。
- **云端接口仅在自选时联网**：配置云端 AI 接口后，提示词与参考图仅发送给你自行选择的模型服务商，用于扩写、视觉识别等能力；不配置时全部核心生图能力都在本机完成。
- **密钥本地隔离**：独立 API 密钥保存在本地受限文件 `local-data/studio-openai-api.json` 中，前端不回传明文，且已被 `.gitignore` 严格排除。

---

## 常见问题（FAQ）

- **在 Antigravity / Cursor / Claude Code 等 Agent 里找不到侧边栏图标？**
  标准 MCP 插件只向 Agent 提供工具，不会在侧边栏生成图标。直接对 AI 说「**打开知画画台**」会自动在浏览器打开可视化界面；也可以直接收藏 `http://127.0.0.1:18944/plugins/dsh-studio/index.html`。
- **一定要配置 `COMFYUI_START_CMD` 才能用吗？**
  不需要。最简单的方式是先手动启动一次 ComfyUI，知画连上后会自动记住本机 ComfyUI 的启动路径，下次就能直接唤醒；也可以在网页 **「设置 → ComfyUI 启动配置」** 里填写根目录或启动命令（无需手动改系统环境变量）。
- **我本机装的是 SDXL / Flux 等其他架构，不是 Krea 2 / MOSS / Qwen / FIBO2？**
  直接把任意一张自己跑过的 **ComfyUI 原图 `.png`** 拖进 **「资源库 → 收件箱」**（或点击「导入文件」），知画会自动提取图内嵌的 API 工作流，确认后即可作为模板使用。
- **首次扫描大体积模型目录时，进度一直在算校验值？**
  首次扫描会先秒出列表，后台计算大文件 SHA-256 校验值可能需要 1–5 分钟，期间请勿关闭服务；完成后之后重扫都是秒级增量。
- **作品库里看不到以前在 ComfyUI 画的旧图？**
  到 **「设置 → 资源目录」** 把 ComfyUI 的 `output` 文件夹添加进「作品目录」再扫描，旧图及 PNG 里的原始参数都会自动收录进来。
- **独立网页和 Antigravity 插件里看到的模型/作品不一样？**
  设置同一个 `ARTSENSE_DATA_DIR` 环境变量即可让独立网页、DSH 与所有 MCP 客户端完全共用同一份数据目录。
- **启动时报 `node:sqlite` 错误或出现 `ExperimentalWarning`？**
  请先运行 `node -v` 确认版本 ≥ `22.5`。Node 22.x 打印 `ExperimentalWarning: SQLite is an experimental feature` 属正常提示，不影响运行。

---

## 已知限制（v1.2.2）

- **通用放大模型真机实测**：`upscale_models` 路线（4× / 2× / 1.5× 精确缩放与执行前模型复核）已通过完整单元测试与代码核验；因发版实测机 ComfyUI 未安装通用放大模型，真机冒烟仅完整验证了 SeedVR2 超分路线。

---

## 致谢与开源协议

感谢 [@Shikasar7](https://github.com/Shikasar7) 等社区贡献者对跨机适配与 Windows 兼容性的大力改进！

本项目主体基于 [GNU General Public License v3.0 (GPL-3.0)](LICENSE) 开源：你可以自由使用、修改和分发本项目，但任何基于本项目的修改或衍生分发版本也必须以 GPL-3.0 开源。

其中 `app/engine/` 内置的 ComfyUI 基础引擎组件保留其原有 [MIT License](app/engine/LICENSE)（Copyright (c) 2026 YuChenLiao）。

欢迎提交 Issue 与 PR，一起完善更多公开模型架构指纹与通用工作流！
