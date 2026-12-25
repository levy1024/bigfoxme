---
title: "Ultra X7 358H 笔记本电脑，Qwen4-35B-A3B 与 Qwen3.6-35B-A3B，OpenVINO、llama.cpp、Ollama 对比测试与选型总报告"
published: 2026-12-25
tags:
- LLM
- 本地部署
category: AI
draft: false		# true=草稿不显示，false=公开
pinned: false		# true=置顶
image: 
---

> **机器**：HONOR `JGC-N`／Intel Core Ultra X7 358H（16 逻辑核心）／Intel Arc B390 核显（无独显）／31.55 GiB 共享物理内存／Windows 11 10.0.26300。
>
> **日期**：2026-12-25。OpenVINO 性能数据采集于 2026-12-24 驱动恢复并真实重启后的最终有效环境；Vulkan 数据采集于 2026-12-09；Ollama 公开资料核对于 2026-12-25。
>
> **证据等级**：OpenVINO 与 llama.cpp Vulkan 数字均为本机实测；本机没有安装 Ollama，也没有 Ollama 本体跑分，Ollama 部分是基于官方模型包/文档、公开 issue 与同机 Vulkan 实测代理做出的工程评估。
文中的百分比用于判断方向和量级，不是严格同协议 A/B。


## 一、执行摘要与最终结论

1. **Ollama 官方默认包在 31.55 GiB 共享内存的 B390 上装不下。** 官方 `qwen4:35b-a3b` 是 37 GB 的 Q4_K_M 包（模型 36 GB + 903 MB 视觉投影器），且官方 tags 没有 Q3/IQ3 小档位；仅权重就超过物理内存。Ollama 在 Intel 核显上走 Vulkan，不会使用当前的 OpenVINO GPU+MTP 路径。
2. **当前速度最优解仍是 OpenVINO INT4+MTP。** 同栈下 Qwen3.6 短答 decode **46.31 tok/s**、Qwen4 **38.31 tok/s**；Vulkan 代理下同权重量级对应的短生成分别只有 **33.54** 与 **28.2–28.3 tok/s**。OpenVINO 的 Qwen4 短生成甚至快于 Vulkan 代理下的 Qwen3.6。单独看 Qwen4 这一模型：OpenVINO 短生成比 Vulkan 代理高约 **35%–36%**；64K/128K prefill 1277.21/1104.14 tok/s，即使输入更长，仍是 Vulkan 30K 的约 **2.0–2.3× / 1.7–2.0×**（跨长度量级参考，见 §5.4）。
3. **Qwen3.6 是日常交互的全面赢家，Qwen4 只在长提示预填充上领先。** OpenVINO 同栈下，Qwen3.6 的短答/64K/128K decode 分别比 Qwen4 快 **20.9% / 26.4% / 37.2%**，模型包小 11.45 GiB，峰值内存更低；Qwen4 的 64K/128K prefill 分别高 **20.5% / 81.2%**，因此首 token 和整轮等待更短。**256K 只有 Qwen3.6 跑通**（约 13.4 分钟，仅适合离线）。
4. **Vulkan 代理内部，Qwen3.6 也比 Qwen4 更快更小。** Qwen3.6 UD-IQ4_XS 相对 Qwen4 UD-IQ3_XXS：tg128 高 18.5%–18.9%，30K prefill 高 20%–37%，权重 16.50 GiB 对 26.75 GiB。
5. **Ollama 不是提速方案。** 官方包不可行；唯一可试的是把现有 UD-IQ3_XXS GGUF 导入 Ollama 并依赖 mmap/lazy engram，但 Ollama 当前对 engram 的加载模式、默认上下文和 use_mmap 支持仍有不确定性。即使跑通，预期速度上限也只是本机 Vulkan 代理一档，预填充和短生成都不如现有 OpenVINO。仅建议作为实验，不建议替换现役服务。
6. **改部署 Qwen3.6 可行得多，但仍不是提速方案。** 官方 `qwen3.6:35b-a3b` 是 23 GB 的 Q4_K_M 包（22 GB 模型 + 903 MB 视觉投影器），没有 Qwen4 的 20B engram 表，理论上能装进 31.55 GiB，但余量很小，预计只适合短/中上下文试验，64K/128K 很紧。即使按同机 Vulkan 代理的乐观数字（IQ4_XS，33.54 tok/s、pp512 1146.67），也低于 OpenVINO Qwen3.6 的 46.31 tok/s、1820.12 tok/s；详见 §6.6。

### 1.1 选型速览

| 场景／优先级 | 建议 | 主要依据与代价 |
|---|---|---|
| 日常编码、对话、多轮、短提示，纯文本 | **OpenVINO Qwen3.6-35B-A3B nightly（:8085）** | 短 decode 46.31 tok/s，比 Qwen4 快 20.9%；64K/128K decode 也快 26%–37%；峰值内存更低；256K 可用。注意：nightly 自建服务是纯文本，未实现 tools |
| 64K/128K 长文档、只要少量输出，纯文本 | **OpenVINO Qwen4-35B-A3B nightly（:8084）** | 64K/128K prefill 1277/1104 tok/s，比 Qwen3.6 高 20.5%/81.2%，TTFT/整轮更短；但 decode 更慢、内存高 5–7 GiB、256K 未跑通 |
| 256K 单轮／离线批处理 | **OpenVINO Qwen3.6 nightly（:8085）** | 唯一验证完成 256K 的方案；prefill 333.62、decode 12.47 tok/s，总耗时约 13.4 分钟，不是交互速度 |
| 必须自动执行 DSH 工具／读取图片 | Qwen3.6 OVMS `:8000`（旧运行时，已直接 API 验证 tools；历史验证 vision），或云端工具模型 | 上述速度主表是纯文本 nightly；旧 OVMS 较慢，未做完整 DSH 多轮工具执行评测。不要把纯文本测速直接等同于完整 Agent 工具可靠性 |
| 想用 Ollama 部署 Qwen4 | **不推荐作为现役或提速选项**；只可按 §6.5 做隔离实验 | 官方 Q4_K_M 37 GB 装不下；导入现有 IQ3_XXS 后速度上限约为 Vulkan 代理，明显低于 OpenVINO；加载/上下文/内存均有额外风险 |
| 想用 Ollama 部署 Qwen3.6 | **可做短/中上下文试验，但不作为现役或提速选项**；具体见 §6.6 | 官方 23 GB 包理论上能装但内存余量很小；导入本地更小的 IQ4_XS（16.50 GiB）/Q3_K_M（15.46 GiB）更现实；同机 Vulkan 代理仍明显慢于 OpenVINO |
| 模型质量／谁更聪明 | 本报告不做结论 | 本文只测速度、内存、接入与功能边界；量化质量和推理准确率需另行评测 |


## 二、测试平台、被测配置与口径

### 2.1 平台与软件环境

| 项 | 值 |
|---|---|
| 机型／CPU | HONOR JGC-N／Intel Core Ultra X7 358H，16 逻辑核心 |
| GPU／内存 | Intel Arc B390 核显，无独立显存；GPU 与系统共享 31.55 GiB 板载内存 |
| OS／驱动 | Windows 11 10.0.26300；最终 OpenVINO 测量用 Intel 驱动 **32.0.101.9261** |
| 共享显存额度 | 注册表 `SystemPartitionCommitLimitPercentage=80`（约 25.2 GiB 名义额度，实测上报 25843 MiB）；驱动更新可能重置为 57% |
| 最终 OpenVINO 环境 | 2026-12-24 09:52:25 真实重启后采集；OpenVINO `2027.0.0.dev20261222`、GenAI `2027.0.0.0.dev20261222`、同一 `ov-qwen4-venv` |
| OpenVINO 推理设置 | `VLMPipeline(..., "GPU", draft_model=MTP)`；Qwen3.6 与 Qwen4 完全同栈；`num_assistant_tokens=1`、confidence threshold 0.0；`max_num_seqs=1`、`max_batched_tokens=4096`、prefix caching off、默认动态 KV、单流互斥 |
| Vulkan 环境 | llama.cpp **b13085（1.1.1-dev，2026-12-09）** 官方预编译包；Vulkan 后端；**f16 KV**；短测用 `llama-bench`，长测用 llama-server 日志 |
| Ollama | 本机未安装；公开资料核对日期 2026-12-25 |

> **驱动/显存提醒**：更新显卡驱动后若共享显存额度掉回 57%，实测 Qwen4 会从约 38 tok/s 跌到 2.4–2.7 tok/s，两个模型都会严重变慢；必须恢复 80% 并“重启”而不是仅关机。80% 只是提交上限，不是预留；31.55 GiB 物理 RAM 仍是硬限制。同一时刻只启动一个本地模型。

### 2.2 四套被测配置

| 代号 | 模型与量化 | 体积 | 引擎/设置 | 备注 |
|---|---|---:|---|---|
| **OV-Q4** | `OpenVINO/Qwen4-35B-A3B-int4-ov` 官方 INT4 IR | 29.542 GiB | OpenVINO nightly GPU + MTP，纯文本自建服务 :8084 | 官方卡标 EXPERIMENTAL，含 MTP |
| **OV-Q36** | `OpenVINO/Qwen3.6-35B-A3B-int4-ov` 官方 INT4 IR | 18.094 GiB | 与 OV-Q4 逐字同栈的自建服务 :8085 | 含 MTP；短/长对比主对象 |
| **VK-Q4** | Unsloth `UD-IQ3_XXS` GGUF，qwen4exp，3.0625 bpw；+ `mmproj-Q8_0` 586 MiB | 26.75 GiB（权重） | llama.cpp Vulkan b13085，`-ngl 99`，f16 KV，mmap + lazy engram，默认 ctx 131072 | 视觉开启时 30K 预填充仅剩约 31 MB |
| **VK-Q36** | Unsloth `UD-IQ4_XS` GGUF，qwen35moe，4.25 bpw | 16.50 GiB | 同上 Vulkan b13085，f16 KV，ctx 131072 | 2026-12-09 之后 Qwen3.6 的默认 GGUF 档；另有 Q3_K_M 备选 |

**Qwen3.6 Vulkan 备选 UD-Q3_K_M（15.46 GiB）** 也保留实测，见 §4.2。

### 2.3 测量口径与跨栈比较限制

- **OpenVINO 主指标**：服务端 PerfMetrics。`prefill_tok_s = num_input_tokens / (TTFT.mean/1000)`；`decode_tok_s = get_throughput().mean = 1000 / TPOT.mean`，只描述首 token 之后的解码，不含预填充等待。客户端墙钟另列为辅助口径。
- **短答主实验**：输入渲染 128 tokens、固定输出 64；每模型 2 次 warmup + 3 次正式，取中位；greedy、thinking off、单流。
- **短 prefill 扫描**：输入 64–2048、输出 8 tokens，n=2 中位；这些只有 8 输出的 decode 噪声大，不用于 decode 排名。
- **长上下文主实验**：输入精确 65536/131072/262080 tokens、输出 64；每档重启服务、流式 warmup 后测 1 次正式；n=1。
- **Vulkan 数字**：`llama-bench -p 512 -n 128 -ngl 99` 的 pp512/tg128；长上下文来自 llama-server 日志的 prompt eval time。MTP 未计入 Vulkan 代理基准（当时基准/启动器未开启 MTP）。
- **不是严格同协议**：OpenVINO 是服务端 PerfMetrics + MTP + 官方 INT4 IR；Vulkan 是 llama-bench/llama-server + f16 KV + GGUF IQ4_XS/IQ3_XXS；Ollama 则是另一层封装且未实测。跨列百分比用于方向和量级判断；同一列内两模型的 OpenVINO 对比才是同栈主比较。


## 三、OpenVINO INT4 + MTP 同栈结果

数据来源：[Qwen3.6 与 Qwen4 INT4 OpenVINO 统一部署与性能对比报告](<D:\AI_Tools\Qwen3.6-与-Qwen4-INT4-OpenVINO-统一部署与性能对比报告.md>)，§4–§6。

### 3.1 短上下文主实验：128 输入 → 64 输出（n=3 中位）

| 指标/口径 | Qwen3.6 nightly | Qwen4 nightly | Qwen3.6 相对 Qwen4 |
|---|---:|---:|---|
| 服务端 TTFT（主） | **179.28 ms** | 201.85 ms | 低约 11.2% |
| 服务端 prefill（该批次） | 713.98 tok/s | 634.13 tok/s | +12.6%（但见下方注） |
| **服务端 decode PerfMetrics（主）** | **46.31 tok/s** | 38.31 tok/s | **+20.9%** |
| 客户端 TTFT（辅助） | **0.3134 s** | 0.3741 s | 低 16.2% |
| 客户端总 wall（辅助） | **1.5570 s** | 1.8616 s | 低 16.4% |
| 客户端 TTFT 后有效 decode | **50.66 tok/s** | 42.08 tok/s | +20.4% |
| 客户端端到端 `64/wall` | **41.10 tok/s** | 34.38 tok/s | +19.5% |
| 峰值私有内存中位 | **22.805 GiB** | 23.231 GiB | 低 0.426 GiB |
| 峰值 RSS 中位 | 20.787 GiB | **19.368 GiB** | 高 1.419 GiB |

**128 档 prefill 注**：独立扫描（输出 8）得 Qwen3.6 626.18、Qwen4 633.29 tok/s，基本持平；128→64 批次差异属于波动，不能宣称 Qwen3.6 在短 128 档有稳定两位数 prefill 优势。Qwen3.6 的短 decode 优势在服务端与客户端两个口径都稳定。

### 3.2 短上下文 prefill 扫描（服务端 PerfMetrics，输出 8，n=2 中位）

| 输入 tokens | Qwen3.6 prefill tok/s | Qwen3.6 TTFT ms | Qwen4 prefill tok/s | Qwen4 TTFT ms | Qwen3.6 相对 Qwen4 |
|---:|---:|---:|---:|---:|---|
| 64 | **432.55** | 147.98 | 372.03 | 172.04 | **+16.3%** |
| 128 | 626.18 | 204.50 | **633.29** | 202.12 | −1.1%，约打平 |
| 256 | **1191.95** | 214.79 | 1058.89 | 241.79 | **+12.6%** |
| 512 | **1820.12** | 281.36 | 1421.86 | 360.11 | **+28.0%** |
| 1024 | **2539.62** | 403.21 | 1791.75 | 571.54 | **+41.7%** |
| 2048 | **2910.49** | 703.68 | 2025.22 | 1011.28 | **+43.7%** |

Qwen3.6 的短 prefill 峰值更高：2048 输入达到 2910.49 tok/s；Qwen4 为 2025.22 tok/s。该扫描同请求的 8-token decode 噪声较大，不用于 decode 排名。

### 3.3 长上下文主结果（服务端 PerfMetrics，每档重启 + warm，输出 64）

| 模型/栈 | 输入 → 输出 | 服务端 TTFT s | **prefill tok/s（主）** | 服务端总 wall s | 端到端 tok/s | **decode tok/s（主）** | 峰值私有 GiB |
|---|---:|---:|---:|---:|---:|---:|---:|
| Qwen3.6 nightly 64K | 65,536 → 64 | 61.843 | 1059.71 | 64.149 | 0.998 | **29.12** | **26.120** |
| **Qwen4 nightly 64K** | 65,536 → 64 | **51.312** | **1277.21** | **54.348** | **1.178** | 23.04 | 31.121 |
| Qwen3.6 nightly 128K | 131,072 → 64 | 215.207 | 609.05 | 218.841 | 0.292 | **20.20** | **29.053** |
| **Qwen4 nightly 128K** | 131,072 → 64 | **118.710** | **1104.14** | **126.370** | **0.506** | 14.72 | 36.373 |
| **Qwen3.6 nightly 256K** | 262,080 → 64（总 262,144） | **785.566** | **333.62** | **803.623**（约 13.39 分钟） | 0.0796 | **12.47** | **34.956** |
| Qwen4 nightly 256K | 262,144 → 无输出 | 未完成 | — | — | — | — | 46.886（失败时） |

**补充内存与稳定性**：

- Qwen3.6 的 256K 峰值 RSS 25.223 GiB、页面文件 6.903 GiB、最低可用内存 0；能完成但极慢。
- Qwen4 128K 峰值私有 36.373 GiB 已超过 31.55 GiB 物理 RAM，靠页面文件完成；页面文件 4.423 GiB、最低可用 0.002 GiB。
- Qwen4 256K 最后一次重试峰值私有 **46.886 GiB**、页面文件 **10.952 GiB**、可用最低 0，最终由人工停止；不是服务原生 OOM 报错。
- 64K Qwen4 峰值私有比 Qwen3.6 高 **5.001 GiB**；128K 高 **7.320 GiB**。

### 3.4 随上下文增长的速度保留与衰减

**decode（相同短答→长上下文，tok/s 与保留比例）**

| 模型 | 短答 128→64 | 64K→64 | 128K→64 | 256K→64 |
|---|---:|---:|---:|---:|
| Qwen3.6 nightly | **46.31** | **29.12**（62.9%） | **20.20**（43.6%） | **12.47**（26.9%） |
| Qwen4 nightly | 38.31 | 23.04（60.1%） | 14.72（38.4%） | 未完成 |

**prefill 随输入长度变化（tok/s）**

- Qwen3.6：2048 档 2910.49 → 64K 1059.71 → 128K 609.05 → 256K 333.62。
- Qwen4：2048 档 2025.22 → 64K 1277.21 → 128K 1104.14 → 256K 未完成。

**解读**：Qwen3.6 短 prompt 的 prefill 峰值更高、生成更快、内存更省；但长 prompt 下其 prefill 衰减更快，Qwen4 在 64K/128K 的长预填充反超。长 prompt + 短输出时，总时间由 prefill/TTFT 主导，所以 Qwen4 整轮更快；长输出时 Qwen3.6 的 decode 优势会逐步抵消首 token 差距。

### 3.5 Qwen4 256K 三次失败证据

| 日期／驱动／配置 | 等待与结果 | 峰值私有内存 |
|---|---|---:|
| 12-23，驱动 32.0.101.9175，80%，默认动态 KV | >20.5 分钟无首 token，手动终止 | 46.446 GiB |
| 12-23，同驱动，显式 `KV_CACHE_PRECISION=u8` | 约 3 分 11 秒无首 token，手动终止；u8 未降低内存/未改善可用性 | 48.142 GiB |
| **12-24，驱动 32.0.101.9261，重启后 80%，默认动态 KV** | **46 分 25 秒无首 token/usage，手动终止**；HTTP 200 SSE 已接受精确 262,144 tokens | **46.886 GiB** |

结论是“本机 31.55 GiB 物理 RAM、已验证配置下不可用/未完成”，不是数学上不可能；更大内存、u4 KV、更低 batched tokens、未来运行时均未验证。完整记录见 [Qwen4-256K-重试报告-2026-12-24.md](<D:\AI_Tools\Qwen4-256K-重试报告-2026-12-24.md>)。


## 四、同机 llama.cpp Vulkan（GGUF）结果

数据来源：[后端对比：SYCL vs Vulkan](<D:\AI_Tools\后端对比-SYCL-vs-Vulkan.md>)、[Qwen3.6 量化升级评估](<D:\AI_Tools\Qwen3.6-量化升级-Q3到Q4-评估.md>)及 `downloads\upgrade-2026\` 原始日志。

### 4.1 Qwen4：SYCL q8 KV → Vulkan f16 KV

| 项目 | SYCL q8_0 KV | **Vulkan f16 KV** | 变化 |
|---|---:|---:|---|
| 加载耗时（声明 256K） | ~90 s | **64 s** | 快 29% |
| 稳态生成 | 25.2–25.4 tok/s | **28.2–28.3 tok/s** | **+12%** |
| 30K 全量预填充 | 349 tok/s | **560–636 tok/s** | **+60%–82%** |
| 视觉转录 | 可用 | 可用，结果完全一致 | — |
| 30K 上下文时可用内存（声明 256K） | 397–803 MB | **31 MB** | 危险水位 |

- **Vulkan 上 Qwen4 必须用 f16 KV**：使用 `q8_0` 时进程在 `loading model` 后直接退出且日志无报错；f16 加载成功。
- f16 KV 在 256K 声明下约 5.4 GiB，因此 Qwen4 Vulkan 默认上下文从 262144 **下调到 131072**，DSH `contextWindow` 同步。
- **超过 100K 的 Qwen4 需要回退 SYCL+q8 KV**（实测可用到 204,771 tokens）；但注意该早期 SYCL 路径的预填充远慢于现在 OpenVINO 的 Qwen4。
- 早期 SYCL Qwen4 基准：pp512 **377.95**、tg128 **25.96 tok/s**，与同引擎 Qwen3.6 对比分别慢 9.8%/13.3%。这已被后来的 Vulkan 与 OpenVINO 数字取代，仅作历史基线。
- 早期 SYCL 上 MTP 为负收益：关闭 25.22/25.22/25.43 tok/s，开启约 19.85–21.04 tok/s（慢约 20%）；说明 MTP 收益强依赖后端，不能假设 Ollama 的 MTP 一定加速。

### 4.2 Qwen3.6：UD-Q3_K_M → UD-IQ4_XS（Vulkan b13085，f16 KV）

| 项目 | UD-Q3_K_M（15.46 GiB） | **UD-IQ4_XS（16.50 GiB）** | 变化 |
|---|---:|---:|---:|
| pp512 短提示 prefill | 1038.32 tok/s | **1146.67 tok/s** | **+10.4%** |
| tg128 短生成 | **34.94 tok/s** | 33.54 tok/s | −4.0% |
| 30K 预填充 | **868 tok/s** | 766 tok/s | −11.8% |
| 130K 预填充 | 368 tok/s | **369 tok/s** | 基本持平 |
| 256K 声明下刚加载的余量 | 3055 MB | **207 MB** | — |
| 30K 上下文余量 | 2478 MB | 3509 MB（系统回收 mmap 页导致波动） | — |
| **130K 上下文余量** | **1434 MB** | **145 MB** | IQ4_XS 很危险 |

- IQ4_XS 是当前默认：质量更高、短 prefill 更快，代价是生成慢 4%、30K 预填充慢约 12%，且 130K 只剩 145 MB 余量。
- 因此 Qwen3.6 Vulkan 默认上下文同样从 262144 **下调到 131072**；一次读 100K 以上长文档建议回退 Q3_K_M。
- 作为参考，Qwen3.6 SYCL 2026.2 q8 KV 的旧数字：pp512 418.92、tg128 29.95；Vulkan f16 的生成提升约 12%–17%、短 prefill 提升数倍，长预填充 30K 从约 349–391 提升到约 850–868 tok/s。
- **Vulkan 上 Qwen3.6 同样不要用 q8_0 KV**：30K 预填充从 f16 的约 847–851 掉到 157–161 tok/s；Vulkan f16 才是正确配置。
- Qwen3.6 在 Vulkan 上**没有测 64K/128K 深度下的 decode**；现有 tg128 33.54 是短上下文基准，不要把它当成 130K 深度仍能维持的速度。

### 4.3 Vulkan 代理下 Qwen3.6 vs Qwen4

| 指标 | VK-Q4：UD-IQ3_XXS | VK-Q36：UD-IQ4_XS | Qwen3.6 相对 Qwen4 |
|---|---:|---:|---|
| 权重体积 | 26.75 GiB（+586 MiB mmproj） | **16.50 GiB** | 小 **10.25 GiB** |
| tg128 短生成 | 28.2–28.3 tok/s | **33.54 tok/s** | **+18.5%–18.9%** |
| pp512 短 prefill | 未在同一 Vulkan 构建测得 | **1146.67 tok/s** | — |
| 30K 预填充 | 560–636 tok/s | **766 tok/s** | **+20%–37%** |
| 130K 预填充 | 未测 | 369 tok/s | 不可直接比较 |
| 默认上下文/余量 | 带视觉声明 256K 时 30K 后仅 31 MB；默认 131072 | 130K 后仅 145 MB；默认 131072 | Qwen3.6 权重轻得多，但两者余量都紧 |

**结论：在 Vulkan 代理内部，Qwen3.6 比 Qwen4 更快、更小、预填充更高。** 不过 Qwen4 Vulkan 的 30K 预填充已比它自己的旧 SYCL 快 60%–82%；仍然不如 OpenVINO 同模型的千 tok/s 级预填充。


## 五、跨模型、跨栈综合对比

### 5.1 OpenVINO 同栈：Qwen3.6 相对 Qwen4 的胜负

| 指标 | 胜者 | 幅度 |
|---|---|---:|
| 短答 128→64 decode | Qwen3.6 | +20.9% |
| 短答客户端总耗时 | Qwen3.6 | 少 16.4% |
| 短 prefill 64/256–2048 | Qwen3.6 | +12.6%–43.7%（128 档基本打平） |
| 64K prefill / TTFT / wall | Qwen4 | prefill +20.5%；TTFT −17.0%、wall −15.2%（以 Qwen3.6 为基准） |
| 64K decode | Qwen3.6 | +26.4% |
| 128K prefill / TTFT / wall | Qwen4 | prefill +81.2%；Qwen4 的 TTFT/wall 低约 44.8%/42.3%（Qwen3.6 的 TTFT/wall 是 Qwen4 的 1.81×/1.73×） |
| 128K decode | Qwen3.6 | +37.2% |
| 256K 完成能力 | **仅 Qwen3.6** | Qwen4 三次失败 |
| 峰值私有内存 | Qwen3.6 | 64K 低 5.0 GiB、128K 低 7.3 GiB |
| 模型包体积 | Qwen3.6 | 小 11.45 GiB |

### 5.2 Vulkan 代理：Qwen3.6 相对 Qwen4

- 短生成 tg128：Qwen3.6 **+18.5%–18.9%**。
- 30K prefill：Qwen3.6 **+20%–37%**。
- 权重：Qwen3.6 小 **10.25 GiB**；默认上下文同为 131072，但 Qwen3.6 130K 余量 145 MB，Qwen4 带视觉在 30K 仅 31 MB，均不适合再叠加其他常驻程序。

### 5.3 同一个 Qwen3.6：OpenVINO INT4+MTP vs Vulkan IQ4_XS 代理

| 指标 | Qwen3.6 OpenVINO | Qwen3.6 Vulkan IQ4_XS 代理 | OpenVINO 优势 |
|---|---:|---:|---|
| 短生成 decode | **46.31 tok/s** | 33.54 tok/s | **+38.1%** |
| 短 prefill（约 512 输入） | **1820.12 tok/s** | pp512 1146.67 tok/s | **+58.7%** |
| 长 prefill | 64K 1059.71；128K 609.05 tok/s | 30K 766；130K 369 tok/s | OpenVINO 在更长输入下仍更高；128K 比 Vulkan 130K 高约 **65%** |
| 256K | ✅ 完成，333.62 prefill / 12.47 decode | IQ4_XS 在 133K 只剩 145 MB，256K 未验证 | OpenVINO 明显更强 |

对应 Qwen4 的同模型跨栈对照见 §5.4。

### 5.4 同一个 Qwen4：OpenVINO INT4+MTP vs Vulkan IQ3_XXS 代理

| 指标 | Qwen4 OpenVINO INT4+MTP | Qwen4 Vulkan UD-IQ3_XXS 代理 | OpenVINO 优势/说明 |
|---|---:|---:|---|
| 格式与体积 | 官方 INT4 IR，29.542 GiB | GGUF IQ3_XXS，26.75 GiB（另有 586 MiB mmproj） | Vulkan GGUF 体积更小，但速度更低 |
| 短生成 decode | **38.31 tok/s** | tg128 **28.2–28.3 tok/s** | **高约 35%–36%（约 1.35×）** |
| 短 prefill（512 输入） | **1421.86 tok/s** | 同一 Qwen4 的 Vulkan pp512 未测；旧 SYCL pp512 377.95 仅历史参考 | OpenVINO 已实测同为 512 输入的千 tok/s 级；不能把旧 SYCL 的 377.95 当作 Vulkan 结果 |
| 长提示 prefill | 64K **1277.21**；128K **1104.14 tok/s** | 30K **560–636 tok/s** | OpenVINO 在更长输入上仍是 Vulkan 30K 的约 **2.0–2.3× / 1.7–2.0×**；不是等长对比，只作量级参考 |
| 长上下文 decode | 64K **23.04**；128K **14.72 tok/s** | Vulkan 长上下文 decode 未测；旧 SYCL 路径 128–256K 约 25 tok/s | **唯一未定项**：Vulkan/Ollama 可能缩小或反超长上下文 decode，但没有 Vulkan 证据 |
| 可用上下文/内存 | 128K 完成，峰值私有 36.373 GiB；256K 三次失败 | f16 KV +视觉时默认 131072；声明 256K 时 30K 后仅剩 31 MB，超 100K 需回退 SYCL | 两者都受 31.55 GiB 物理内存硬限制；当前主线都没有实用的 256K |

**解读**：Qwen4 与 Qwen3.6 的跨栈方向一致——OpenVINO 的短生成和长提示预填充都明显优于 Vulkan 代理，且只有 OpenVINO 的 Qwen4 把 128K 跑到结束。Vulkan 相对 OpenVINO 只有 Qwen4 GGUF 体积更小、以及长上下文 decode 可能更稳的未证实优势；代价是默认上下文降至 131072、30K 后仅剩约 31 MB 可用内存、256K 需要回退旧的慢速 SYCL。与 Qwen3.6 相同，表中百分比是跨口径量级比较：OpenVINO 为服务端 PerfMetrics + MTP，Vulkan 为 llama-bench/llama-server 且 MTP 未开启，量化也不同。

### 5.5 最关键的交叉结论

- **OpenVINO Qwen4 的短生成 38.31 tok/s，仍高于 Vulkan 代理 Qwen3.6 的 33.54 tok/s。** 所以改成 Ollama/Vulkan 后，即使换更轻的 Qwen3.6，也追不上现有 Qwen4 的短生成。
- **OpenVINO Qwen3.6 的 46.31 tok/s 是四套配置中最快的短生成**；同时它的短 prefill、256K 完成能力和内存都优于同类 Vulkan。
- 结论不是“Qwen3.6 一定比 Qwen4 快”，而是：**短/中上下文与生成看 Qwen3.6；64K/128K 超长提示的预填充看 Qwen4；两者都应跑 OpenVINO，而不是退回 Vulkan/Ollama。**


## 六、能力边界、部署风险与使用建议

1. **速度主表的 nightly 服务是纯文本，不是完整的 DSH 工具后端。** 两个自建 nightly 服务只保留 role/content，未实现 tools：不解析 schema、不回填 `tool_calls`、不执行工具结果；给 DSH 编码会话用会只输出普通文本/代码块。需要真正执行终端、读写文件、自动工具循环时，当前可用的是 Qwen3.6 OVMS `:8000`（旧运行时、较慢，结构化 tool_calls 已直接 API 验证，但未做完整 DSH 多轮工具执行测试），或云端工具模型。视觉同理：OVMS 历史验证过 vision，nightly 纯文本没有验证完整视觉链路。
2. **Qwen4 适合长提示短输出的纯文本场景**，不要拿它当需要工具执行或高吞吐长生成的日常编码主力；Qwen3.6 是日常交互的首选。
3. **每次驱动更新后检查共享显存 80% 并真实重启。** 57% 状态下 Qwen4 128→64 曾跌到 2.4–2.7 tok/s，Qwen3.6 OVMS 也只有约 2–4 tok/s，全部预测试作废；恢复到 80% 后才回到本文数据。
4. **只启动一个模型。** OpenVINO Qwen4 64K 峰值私有已 31.1 GiB、128K 36.4 GiB；Qwen3.6 256K 34.956 GiB。浏览器、DSH、另一个模型或后台任务都会通过页面文件放大延迟。
5. **Qwen4 OpenVINO 路径用 nightly 2027.0.0.dev20261222；官方卡标 EXPERIMENTAL。** 换版本/驱动/内存配置都要重测，不要直接把本报告数字外推到其他机器或后续版本。
6. **质量没有在本轮实测。** 本报告不能回答 Qwen4 是否比 Qwen3.6 “更聪明”；量化质量、编码能力、推理正确率需另做任务级评测。速度表里的 MTP/greedy/thinking off 也仅代表纯吞吐测试口径。


## 七、局限与未测项

- **口径不完全统一**：OpenVINO 是服务端 PerfMetrics（MTP 开、greedy、thinking off、单流、128→64 固定输出）；Vulkan 是 llama-bench/llama-server 纯测速（f16 KV、MTP 未开启）；两者量化分别为官方 INT4 IR 与 GGUF IQ4_XS/IQ3_XXS。跨引擎百分比是方向/量级，不是严格受控 A/B。
- **样本有限**：短答 n=3 中位；短 prefill 扫描 n=2；长上下文每档 n=1；无统计显著性检验、无跨日重复。长答 >64 输出、并发/多用户、不同采样温度、思考模式开启后的速度未测。
- **Vulkan 长上下文 decode 未测**：Qwen3.6 与 Qwen4 的 Vulkan 数据只有短 tg128、30K/130K prefill 与内存观察；不能把短 tg128 当成 130K 深度速度。对应地，OpenVINO 长上下文 decode 随深度下降的精确机制仍未完全确立。
- **Vulkan 代理不是 Ollama 本体**：Ollama 未安装、未跑分。Ollama 的当前版本调度、MTP、默认上下文、engram 加载行为均可能使结果与 llama.cpp 代理不同；本报告的 Ollama 结论是基于容量、后端与代理实测的工程判断，不是实测排名。
- **Qwen4 256K 三次失败不等于理论上不可能**：更大内存、u4 KV、更低 batched tokens、未来 OpenVINO/驱动版本未测；Qwen3.6 的 256K 成功也是约 13.4 分钟的离线速度，不宜当交互容量。
- **Vulkan Qwen3.6 256K 未完成全量验证**：IQ4_XS 在 133K 仅 145 MB；Q3_K_M 有更大余量但本次只测到约 134K 输入，且默认上下文最终统一下调为 131072。Qwen4 Vulkan 超过 100K 需回退 SYCL 路径。
- **外部资料会变化**：Ollama 官方 tag、默认值、issue 状态随版本更新；本报告核对时间为 2026-12-25，正式采用前应复查。