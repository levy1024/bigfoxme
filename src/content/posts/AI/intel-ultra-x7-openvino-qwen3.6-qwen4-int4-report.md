---
title: "Ultra X7 358H 笔记本电脑，Qwen3.6-35B-A3B INT4 IR 与 Qwen4-35B-A3B INT4 统一部署与性能对比报告"
published: 2026-12-25
tags:
- LLM
- 本地部署
category: AI
draft: false		# true=草稿不显示，false=公开
pinned: false		# true=置顶
image: 
---


> **报告定位**：Intel OpenVINO 官方发布的 `OpenVINO/Qwen3.6-35B-A3B-int4-ov` 与 `OpenVINO/Qwen4-35B-A3B-int4-ov` 在本机的模型/环境、同栈部署、不同上下文预填充与Token生成速度、内存、DSH接入、工具能力、选型和复现的单一权威报告。  
> **机器**：HONOR `JGC-N`／Intel Core Ultra X7 358H（16逻辑核心）／Intel Arc B390 iGPU（无独显，GPU与系统共享31.55 GiB板载内存）／Windows 11 10.0.26300。  
> **最终有效测量环境**：驱动 `32.0.101.9261`；共享显存提交比例80%；`lastBoot=2026-12-24 09:52:25`，全部最终性能数据均在该次真实重启后采集。  
> **运行状态快照（2026-12-25 09:07）**：当前无常驻本地模型进程，Qwen3.6 nightly :8085、Qwen3.6 OVMS :8000、Qwen4 :8084均无监听。DSH profile当前默认是 **`local-qwen36-ov` / `OpenVINO/Qwen3.6-35B-A3B-int4-ov`**（profile mtime 2026-12-24 17:04:38）；也就是本地OVMS工具路由，但该:8000服务当前未启动，直接使用会连不上，需先运行`start-qwen36-ovms-gpu-mtp.cmd`。云端`deepseek-account/deepseek-flash/high`仍是可选的工具模型。服务/默认值是易变快照，以实际查询为准，性能报告不依赖当前进程是否运行。  
>  
> 报告中的“Qwen3.6 nightly”指用Qwen4同一自建服务源码运行的 nightly20261222 GPU+MTP服务（:8085）；“Qwen3.6 OVMS”指原OVMS内嵌旧GenAI3726的备用部署（:8000）；两者不要混淆。  

## 一、执行摘要

### 1.1 核心结论

1. **短上下文短答（128→64）：同栈下Qwen3.6 nightly全面更快。** 服务端 `PerfMetrics` decode **46.31 vs 38.31 tok/s（+20.9%）**，客户端端到端 **41.10 vs 34.38 tok/s（+19.5%）**，总wall **1.557 vs 1.862 s**。服务端decode与客户端观察两个独立口径方向一致。
2. **短prefill（64→2048输入）：Qwen3.6 nightly多数档更快。** 官方PerfMetrics prefill为 **432.55/626.18/1191.95/1820.12/2539.62/2910.49 tok/s**，Qwen4为372.03/633.29/1058.89/1421.86/1791.75/2025.22 tok/s；128档基本打平，其余Qwen3.6高约12.6–43.7%。
3. **64K/128K长prompt：Qwen4 prefill/首token/总耗时更快，Qwen3.6 decode更快且省内存。**
   - 64K：Qwen4 prefill **1277.21 vs 1059.71 tok/s（+20.5%）**、TTFT **51.312 vs 61.843 s**、wall **54.348 vs 64.149 s**；Qwen3.6 decode **29.12 vs 23.04 tok/s（+26.4%）**、峰值私有 **26.12 vs 31.12 GiB**。
   - 128K：Qwen4 prefill **1104.14 vs 609.05 tok/s（+81.2%）**、TTFT **118.710 vs 215.207 s**、wall **126.370 vs 218.841 s**；Qwen3.6 decode **20.20 vs 14.72 tok/s（+37.2%）**、峰值私有 **29.05 vs 36.37 GiB**。
4. **256K：只有Qwen3.6 nightly完成。** 实际 **262,080输入+64输出=262,144**；服务端TTFT **785.566 s**、prefill **333.62 tok/s**、decode **12.47 tok/s**、总wall **803.623 s（约13.40分钟）**；峰值私有34.956 GiB。Qwen4在12-23两次及12-24新驱动重试一次共三次均未出首token，无有效速度。
5. **同模型Qwen3.6切换到与Qwen4相同的nightly自建栈后，比自己的OVMS旧栈总体更快**：短128→64客户端wall **2.275→1.557 s（−31.5%）**、decode **32.48→50.66 tok/s（+56.0%）**；64K/128K/256K的TTFT或wall改善约13–18%，256K wall **965.209→803.623 s**；代价是峰值私有内存高约0.4–1.8 GiB。
6. **工具能力边界**：两个nightly自建服务均为纯文本聊天，**忽略tools、不执行工具调用**。Qwen3.6原OVMS路由 `local-qwen36-ov :8000` 在本次MTP调优配置下实测自动加载`tool_parser=qwen3coder`，原始API的非流式/SSE请求都返回了结构化 `tool_calls`（`get_weather({"city":"Paris"})`，`finish_reason=tool_calls`），真实DSH localtest为exit0/PONG/6.95 s；但未做完整DSH工具循环执行测试。PC默认DSH已恢复为云端DeepSeek-Flash High以保证工具操作可靠。

### 1.2 选型速览

| 优先级/负载 | 建议 | 原因与代价 |
|---|---|---|
| 纯文本短问答、短生成、速度优先 | **Qwen3.6 nightly :8085** | 短decode/端到端约快20%，64/128K decode更快且峰值私有内存更低 |
| 需要DSH自动执行终端/读写文件/工具 | **DeepSeek-V4.1-Flash High（云端）**，或本地Qwen3.6 OVMS :8000（当前profile默认指向它，但服务需先启动） | 云端DeepSeek工具链最可靠；OVMS本地tools已直接API验证，旧运行时文本较慢、尚需完整Agent质量验证 |
| 需要图片/视觉 | Qwen3.6 OVMS :8000（旧验证支持） | nightly自建服务未实现图片/工具协议；本次MTP配置仅复验文本工具解析 |
| 64K/128K长prompt、只吐几十token、纯文本 | **Qwen4 nightly :8084** | prefill/首token/总wall更快；decode慢、峰值私有内存高5.0/7.3 GiB、不支持tools、256K没跑通 |
| 单轮256K验证/离线批处理 | **Qwen3.6 nightly :8085**，旧OVMS也可完成但更慢 | Qwen3.6 nightly约13.4分钟，不是交互速度；Qwen4三次256K均无结果 |
| 模型回答质量/推理准确率 | **另行质量评测** | 本报告只测速度、内存、接入与功能边界，不证明谁更聪明 |

## 二、官方模型、硬件与软件环境

### 2.1 两个官方INT4 IR模型

| 项目 | Qwen3.6-35B-A3B INT4 IR | Qwen4-35B-A3B INT4 IR |
|---|---|---|
| 官方模型仓库 | `OpenVINO/Qwen3.6-35B-A3B-int4-ov` | `OpenVINO/Qwen4-35B-A3B-int4-ov` |
| 本地路径 | `D:\AI_Tools\models\ovms\OpenVINO\Qwen3.6-35B-A3B-int4-ov` | `D:\AI_Tools\qwen4-ov-bench\models\Qwen4-35B-A3B-int4-ov`（`D:\AI_Tools\models`链接/副本前序校验） |
| 本地文件/大小 | 29文件，**18.094 GiB** | 29文件，**29.542 GiB** |
| 架构/规模 | `Qwen3_5MoeForConditionalGeneration` / `qwen3_5_moe_text`；40层、hidden2048、256专家/8激活；**30层linear attention +10层full attention**；KV heads2、head_dim256 | `Qwen4MoeForConditionalGeneration` / `qwen4_moe_text`；40层、hidden2048、256专家/8激活；**30层linear attention +10层indexed attention**；KV heads2、head_dim256 |
| 原生上下文上限 | **262,144** | **1,048,576** |
| MTP | 含`openvino_mtp_model.xml`，1层MTP；模型卡注明MTP需greedy、prefix caching disabled | 含`openvino_mtp_model.xml`，1层MTP；官方示例使用`ov_genai.draft_model`/OVMS draft |
| 权重量化（官方卡） | NNCF压缩：**INT4_ASYM，ratio1.0，group_size64，backup INT8_SYM** | LM/MTP路由专家：INT4 asym g64 / INT4 sym g128；N-gram embeddings INT4 sym per-row；其它LM/MTP权重、text embeddings、vision：INT8 asym per-channel |
| 官方运行要求/状态 | 卡写OpenVINO/GenAI **2026.4.0+**；实测OVMS内嵌旧GenAI3726可用，nightly20261222也可用 | 卡显著标注 **“EXPERIMENTAL MODEL — not fully validated … uses development versions”**；推荐匹配 **2026-12-17 nightlies**、门槛≥dev20261202；本次使用 **2026-12-22 nightly**（更新于推荐pin） |
| 发布内容 | 文本+视觉IR组件与MTP；image-text-to-text | 文本/视觉IR组件、N-gram embeddings和MTP；image-text-to-text |

> 模型包包含视觉组件不等于本次自建服务已验证视觉。两个自建nightly服务均只实现文本；Qwen3.6 OVMS备用路由有历史工具/视觉验证，本次MTP配置复验了结构化文本工具调用。Qwen4具体多模态/工具行为未测，不能从纯文本封装推断模型永远不支持。

### 2.2 主机、驱动与共享显存

| 项 | 实测/配置 |
|---|---|
| 机型/CPU | HONOR JGC-N，Intel Core Ultra X7 358H，16逻辑核心 |
| GPU | Intel Arc B390，集成GPU，无独立显存；GPU通过驱动从同一31.55 GiB物理RAM提交/共享内存 |
| RAM / 页面文件 | 31.55 GiB物理内存；系统托管页面文件，随压力自动扩容（Qwen4 256K重试峰值观测到10.95 GiB使用） |
| OS | Windows 11 10.0.26300 |
| 驱动 | 更新后 **32.0.101.9261**（2026-11-27）；更新前`32.0.101.9175` |
| 共享显存额度 | `HKLM\SYSTEM\CurrentControlSet\Control\GraphicsDrivers\MemoryManager\SystemPartitionCommitLimitPercentage` = **80（0x50）**，已重启生效；名义额度约25.2 GiB。驱动默认重置值57%仅18.0 GiB，会导致严重抖动（§6.2） |
| 本次重启 | 2026-12-24 **09:52:25**；全部最终性能数据在该次重启后采集 |

### 2.3 同栈主对比部署（Qwen3.6 nightly vs Qwen4 nightly）

为了排除“OVMS旧栈 vs 自建nightly栈”的差异，Qwen3.6服务由Qwen4已验服务源码**逐字复制**而来，只替换模型目录/id/端口/缓存和日志目录：

- Qwen3.6：`qwen36_same_stack_service.py` + `qwen36_same_stack_ctl.py`，端口 **8085**，模型id `qwen36-ov-gpu-mtp`。
- Qwen4：`qwen4_ov_service.py` + `qwen4_service_ctl.py`，端口 **8084**，模型id `qwen4-ov-gpu-mtp`。

| 环境/实现 | 两个自建服务实际值 | 作用 |
|---|---|---|
| Python venv | `D:\AI_Tools\ov-qwen4-venv`（同一解释器/环境） | 排除另一venv差异 |
| 软件包 | OpenVINO `2027.0.0.dev20261222`、GenAI `2027.0.0.0.dev20261222`、Tokenizers `2027.0.0.0.dev20261222`；`openvino_genai.__version__`构建`2027.0.0.0-3853-783664400dd` | 同为nightly20261222、同自建栈 |
| 管线 | `openvino_genai.VLMPipeline(model_dir,"GPU",draft_model=MTP)`；`qwen4_common.create_pipeline`共用同一函数 | 同加载/编译路径 |
| MTP | `draft_model(model_dir,"GPU")`；`num_assistant_tokens=1`、`assistant_confidence_threshold=0.0` | 两模型完全一致 |
| 调度 | `max_num_seqs=1`、`max_batched_tokens=4096`、`enable_prefix_caching=False`、`KV_CACHE_PRECISION=dynamic(default)`、单流互斥 | 单用户、去prefix重用干扰 |
| 上下文准入 | Qwen3.6 `max_model_len=262144`；Qwen4 `1048576`（模型原生上限） | Qwen3.6 256K用262080+64正好262144 |
| HTTP/SSE | 同一`ThreadingHTTPServer`：SSE/非流式JSON、`/health`、`/v1/models`、`stream_options.include_usage` | 同协议同客户端 |
| 模板/采样 | 同一`manual_patched_template_plain_string`路径；两者thinking off、greedy(`temperature=0`)；Qwen4用内存sort-guard补丁模板，Qwen3.6自身模板已默认thinking off | 排除思考文本及Qwen4模板bug |
| 模型专用缓存 | `cache/gpu_mtp_qwen36_same_stack`；首次编译加载55.7 s，后续热重启14.1–14.8 s | 不混用另一模型缓存 |
| 功能范围 | 两者自建服务均为纯文本聊天；忽略client tools、不返回`tool_calls` | 不等同于完整agent/工具后端 |

**同栈边界**：控制排除了服务实现、包版本、调度、MTP参数、采样/SSE与客户端差异；仍是两个不同权重/架构/MTP头及tokenizer模板。模型包大小差11.45 GiB是明显部署成本差异之一。两边prompt由各自tokenizer与模板按目标渲染token数构造，填充文本token内容不同，会影响MTP接受率/输出序列。

### 2.4 Qwen3.6备用OVMS部署（旧运行时，工具/视觉备用）

- `D:\AI_Tools\Intel\ovms-weekly\ovms\ovms.exe`：OpenVINO Model Server **`2027.0.0.497e7953c`**，内嵌 OpenVINO backend `2027.0.0-24157-d2f7798fef8`、GenAI backend **`2027.0.0.0-3726-8b11acf7a16`**（12月4日构建，旧于nightly20261222）。
- 启动器 `D:\AI_Tools\start-qwen36-ovms-gpu-mtp.cmd` 用模型卡官方MTP方式：
  `ovms.exe --rest_port 8000 --source_model OpenVINO/Qwen3.6-35B-A3B-int4-ov --model_repository_path D:\AI_Tools\models\ovms --target_device GPU --draft_model_path <Qwen3.6模型目录> --enable_prefix_caching false --max_num_seqs 1 --max_num_batched_tokens 4096`。
- 启动日志确认 **Draft model strategy: MTP**、**tool_parser: qwen3coder**、reasoning_parser qwen3；`graph.pbtxt`确认GPU、draft路径、prefix cache false、max_num_seqs1、batched4096。
- **工具调用实测（2026-12-24 17:05）**：直接向OVMS发含`get_weather(city)` schema的OpenAI请求，`temperature=0,max_tokens=128`：
  - 非流式：HTTP200、`finish_reason="tool_calls"`、`message.content=""`、`message.tool_calls=[{id,type:"function",function:{name:"get_weather",arguments:"{\"city\":\"Paris\"}"}}]`；约3.09 s含首次冷启动。
  - 流式SSE：`delta.tool_calls`依次返回role、id/name、arguments；聚合参数为`{"city":"Paris"}`、最后`finish_reason="tool_calls"`、usage297→26；约0.655 s。（证据`results\service_qwen36\ovms_tools_result_1705.json`。）
  - 真实DSH `localtest --patch <desktop> --patch dsh_model_qwen36_ov.yml "Reply with exactly: PONG"`：exit0、PONG、6.95 s。未执行完整DSH工具循环，不能把原始API成功等同于Agent质量。
- 旧OVMS的短decode/总wall比nightly慢（详见§7）；适合工具/视觉备用而非速度默认。

### 2.5 DSH路由与服务能力总览

| 项目 | Qwen3.6 nightly :8085 | Qwen4 nightly :8084 | Qwen3.6 OVMS :8000 |
|---|---|---|---|
| 服务类型 | 自建nightly HTTP薄服务 | 同代码自建nightly HTTP薄服务 | OVMS官方兼容服务 |
| URL / model id | `http://127.0.0.1:8085/v1` / `qwen36-ov-gpu-mtp` | `http://127.0.0.1:8084/v1` / `qwen4-ov-gpu-mtp` | `http://127.0.0.1:8000/v1` / `OpenVINO/Qwen3.6-35B-A3B-int4-ov` |
| DSH provider | `local-qwen36-ov-gpu-mtp` | `local-qwen4-ov-gpu-mtp` | `local-qwen36-ov` |
| DSH contextWindow / maxTokens | **262144 / 8192**（256K实测完成） | 131072 / 8192（256K未完成，不虚报） | 131072 / 8192（服务max262144，原路由保守） |
| 输入/工具能力 | text-only；**忽略tools** | text-only；**忽略tools** | `input:[text,image]`；工具解析`qwen3coder`，本次直接API已验证结构化文本tool_calls；vision旧验证可用 |
| 当前/快照 | 2026-12-25 09:06停止；曾运行pid12588 | 停止 | Dec24 17:05曾运行pid9788；Dec25 09:06已停止 |
| 启停 | `start-qwen36-ov-gpu-mtp-nightly.cmd` / `stop-qwen36-ov-gpu-mtp-nightly.cmd` / `qwen36-ov-gpu-mtp-nightly-status.cmd` | `start-qwen4-ov-gpu-mtp.cmd` / `stop-qwen4-ov-gpu-mtp.cmd` / `qwen4-ov-gpu-mtp-status.cmd` | `start-qwen36-ovms-gpu-mtp.cmd`（MTP+工具调优）；`start-ovms-qwen36.cmd`（旧默认） |

三者不能同时常驻：单个服务约19–35 GiB私有提交，加上Windows/DSH后台超过31.55 GiB物理RAM；切换必须先停旧服务。DSH profile：`C:\Users\liwei\.dsh\profiles\desktop\cordis.patch.yml`，现有7个llm-pi-ai providers。12-24 17:00曾把默认设为`deepseek-account/deepseek-flash/high`（切到:8085前原默认；备份`cordis.patch.yml.bak-before-deepseek-restore-20261224`）；**之后profile在17:04:38被更新，12-25 09:07读到的当前默认已是`local-qwen36-ov`及OVMS模型id**。本轮恢复合并报告不修改该默认；使用前启动OVMS :8000。DSH CLI `localtest`不能使用account鉴权，会报`ACCOUNT_SIGN_IN_REQUIRED`；桌面DSH使用该云端provider可用，不是配置错误。

## 三、测量方法与统一口径

### 3.1 主口径：服务端 OpenVINO PerfMetrics

本报告把两个指标作为不同上下文推理速度的主比较：

- **预填充速度**：`prefill_tok_s = PerfMetrics.num_input_tokens / (PerfMetrics.get_ttft().mean / 1000)`。TTFT是服务端推理开始到首个token的时间，不含客户端HTTP往返/解析。
- **Token生成速度（decode）**：`decode_tok_s = PerfMetrics.get_throughput().mean = 1000 / PerfMetrics.get_tpot().mean`。来自OpenVINO逐token计时，**只描述首token后的解码阶段，不包含预填充等待**。
- 两模型采用同一自建服务、同一nightly、同一GPU+MTP/greedy/prefix off/调度。这是回答“预填充多快、生成多快”的主指标；PerfMetrics原始值保存在各自服务的`*_requests.jsonl`的`metrics.get_ttft/get_tpot/get_throughput/extended_perf`中。
- 服务端TTFT/wall/generation wall从PerfMetrics和`generation_wall_s`取得，端到端=`completion_tokens/server_wall`。
- 服务端TPOT与“客户首内容到末尾”的墙钟派生值不恒等，见§5.3。旧OVMS未保存同口径PerfMetrics，仅用于客户端墙钟对照，不用其派生decode做模型结论。

### 3.2 辅助口径：HTTP客户端可见延迟

- 统一客户端 `D:\AI_Tools\qwen4-ov-bench\http_context_bench.py`：真实POST `/v1/chat/completions`，`stream=true`、`stream_options.include_usage=true`、`temperature=0`、`ignore_eos=true`固定输出长度；prompt由对应模型tokenizer/template确定。
- **客户端TTFT**：发送到首个非空`delta.content`的墙钟时间，包含HTTP、服务端排队/tokenization/首token及SSE首片调度。
- **客户端wall**：发送到SSE结束；**客户端端到端**=`completion_tokens/client_wall`；**客户端TTFT后有效decode**=`(completion_tokens−1)/(client_wall−client_ttft)`。
- 短请求上客户端TTFT比服务端TTFT多约0.1–0.2 s固定开销，因此短prefill客户端数值会低很多（例如128输入扫描服务端prefill约626/633 tok/s，而按客户端TTFT仅约350 tok/s）；长上下文两种wall差<1 s，方向/大小接近。**不要混用两套prefill/decode数字。**主速度看§4/§5的PerfMetrics，用户看到的总等待/吞吐看客户端TTFT/wall。

### 3.3 实验设计

- **短decode主实验**：渲染128输入、固定64输出；每模型2次warmup+3次正式，取中位/范围；同一已热服务进程。
- **短prefill扫描**：64/128/256/512/1024/2048输入、固定8输出；各1次4-token warmup+2次正式（n=2中位/范围）。输出8 token时MTP首步/接受率占比大，该扫描也记录了decode但仅放附录§4.3，不作主排名。
- **长上下文主实验**：输入精确65536/131072→64输出；Qwen3.6 256K为262080输入+64输出=262144（模型max262144）。每目标重启服务清KV、流式小请求warm后发1次正式；输出64、`finish_reason=length`、usage确认实际tokens。长每档n=1，短n=2/3；未做统计显著性检验，跨日热/缓存变化未纳入重复测量。
- **内存**：客户端基准每0.25s采样服务PID的RSS/private、系统available、页面文件；数值是采样峰值，不是内核精确峰值。
- **数据有效性**：2026-12-24驱动更新后57%容量的预测试全作废并归档`results\service_qwen36_pre_reboot_57pct\`，未进入最终表。最终性能数据均为重启后80%额度状态、Qwen3.6 nightly/Qwen4同栈；Qwen4 256K失败证据包括12-23两次（旧驱动）和12-24新驱动重试一次。

## 四、同栈短上下文：预填充与Token生成速度

### 4.1 128输入→64输出短答（主指标为服务端PerfMetrics；n=3中位）

| 指标/口径 | Qwen3.6 nightly | Qwen4 nightly | Qwen3.6相对Qwen4 |
|---|---:|---:|---:|
| **服务端TTFT（主）** | **179.28 ms** | 201.85 ms | 低约11.2% |
| **服务端prefill = 128/TTFT（主；该批次）** | **713.98 tok/s**（711.98–732.59） | 634.13 tok/s（616.48–643.27） | +12.6% |
| **服务端decode PerfMetrics（主）** | **46.31 tok/s**（46.51/46.31/46.24） | 38.31 tok/s（36.24/38.31/39.29） | **+20.9%** |
| 客户端TTFT（辅助） | **0.3134 s**（0.2999–0.3232） | 0.3741 s（0.3645–0.3770） | 低16.2% |
| 客户端总wall（辅助） | **1.5570 s**（1.5362–1.5669） | 1.8616 s（1.8314–1.9584） | 低16.4% |
| 客户端TTFT后有效decode（辅助） | **50.66 tok/s**（50.97/50.66/50.66） | 42.08 tok/s（39.77/42.09/43.32） | 高20.4% |
| 客户端端到端`64/wall`（辅助） | **41.10 tok/s**（41.66/41.10/40.85） | 34.38 tok/s（32.68/34.38/34.95） | 高19.5% |
| 峰值私有内存中位 | **22.805 GiB** | 23.231 GiB | 低0.426 GiB |
| 峰值RSS中位 | 20.787 GiB | **19.368 GiB** | Qwen3.6高1.419 GiB |

**128短输入的prefill批间波动注**：正式prefill扫描§4.2（输出8 token）得Qwen3.6 **626.18 tok/s**（613.50–638.85）、Qwen4 **633.29 tok/s**（629.84–636.74）；独立128→64短答批次（输出64）得Qwen3.6 713.98、Qwen4 634.13。Qwen4在两种批次基本近634；Qwen3.6波动约626–714。因此**短128档不能宣称Qwen3.6有稳定两位数prefill优势，只能判定两者基本同一水平**。短decode的优势在两个口径都稳定：服务端TPOT +20.9%，客户端TTFT后有效decode +20.4%。

短答结论：**Qwen3.6 nightly 128→64更快约20%**；Qwen3.6私有提交略低0.43 GiB但RSS更高1.42 GiB。其原先OVMS旧栈客户端decode只有32.48 tok/s、wall2.275 s；换到nightly后客户端decode50.66/wall1.557 s，旧栈的慢主要来自运行时差异。

### 4.2 短上下文 prefill 扫描（主口径：服务端PerfMetrics，输出8 token，n=2中位）

| 输入tokens | Qwen3.6 nightly prefill tok/s（范围） | Qwen3.6服务端TTFT ms | Qwen4 prefill tok/s（范围） | Qwen4服务端TTFT ms | Qwen3.6相对Qwen4 |
|---:|---:|---:|---:|---:|---:|
| 64 | **432.55**（427.38–437.71） | 147.98 | 372.03（369.69–374.37） | 172.04 | **+16.3%** |
| 128 | 626.18（613.50–638.85） | 204.50 | **633.29**（629.84–636.74） | 202.12 | −1.1%，约打平 |
| 256 | **1191.95**（1182.71–1201.19） | 214.79 | 1058.89（1047.94–1069.84） | 241.79 | **+12.6%** |
| 512 | **1820.12**（1793.47–1846.76） | 281.36 | 1421.86（1411.88–1431.84） | 360.11 | **+28.0%** |
| 1024 | **2539.62**（2539.48–2539.75） | 403.21 | 1791.75（1777.56–1805.95） | 571.54 | **+41.7%** |
| 2048 | **2910.49**（2898.01–2922.96） | 703.68 | 2025.22（2014.21–2036.22） | 1011.28 | **+43.7%** |

短prompt到2048时，Qwen3.6 nightly prefill吞吐更高、随输入增大增长更充分；64/256–2048档高于Qwen4约12.6–43.7%，128档基本持平。Prefill随输入长度增长逐渐接近峰值：Qwen3.6从64档432.55升至2048档2910.49；Qwen4从372.03升至2025.22。短TTFT在256/512档的微小起伏属固定开销/样本噪声，不据单点判断稳定性。

### 4.3 附录：短prefill扫描的8-token生成速度（噪声大，不作主结论）

同一扫描请求的PerfMetrics decode，每档n=2中位。因为仅8个输出token，MTP首步/输出内容接受率影响大，数值非单调；只用透明呈现，**主token生成速度结论只看§4.1和§5的64输出实验**。

| 输入tokens | Qwen3.6 nightly decode tok/s | Qwen4 nightly decode tok/s |
|---:|---:|---:|
| 64 | 35.80 | 36.10 |
| 128 | 30.91 | 29.07 |
| 256 | 34.90 | 35.34 |
| 512 | 41.95 | 26.42 |
| 1024 | 40.48 | 29.59 |
| 2048 | 37.78 | 23.62 |

它们低于各自128→64的46.31/38.31并不矛盾：短输出中首token/预热、MTP块占比与输出文本接受率不同。不要拿本附录替代64输出主表。

## 五、同栈长上下文：预填充与Token生成速度

### 5.1 主结果（服务端PerfMetrics口径；每档重启+warm；64输出）

| 模型/栈 | 输入→输出 | 服务端TTFT s | prefill tok/s（主） | 服务端总wall s | 端到端 tok/s | decode tok/s（主） | 峰值私有 GiB | 峰值RSS GiB | 页面文件 GiB | 可用最低 GiB |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **Qwen3.6 nightly 64K** | 65,536→64 | 61.843 | 1059.71 | 64.149 | 0.998 | **29.12** | **26.120** | 24.616 | **1.321** | 0.912 |
| **Qwen4 nightly 64K** | 65,536→64 | **51.312** | **1277.21** | **54.348** | **1.178** | 23.04 | 31.121 | 24.301 | 2.945 | 0.003 |
| **Qwen3.6 nightly 128K** | 131,072→64 | 215.207 | 609.05 | 218.841 | 0.292 | **20.20** | **29.053** | 24.826 | **3.448** | 0.001 |
| **Qwen4 nightly 128K** | 131,072→64 | **118.710** | **1104.14** | **126.370** | **0.506** | 14.72 | 36.373 | 25.733 | 4.423 | 0.002 |
| **Qwen3.6 nightly 256K** | **262,080→64**（总262,144） | **785.566** | **333.62** | **803.623** | **0.0796** | **12.47** | **34.956** | 25.223 | 6.903 | 0.000 |
| Qwen4 nightly 256K | 262,144→无输出 | 未完成 | — | — | — | — | 峰值46.886 | 23.805 | 10.952 | 0.000 |

说明：上表服务端TTFT/wall比客户端HTTP观测略小（例如Qwen3.6 64K客户端TTFT62.517、wall64.199；Qwen4 64K客户端TTFT51.873、wall54.414），长上下文差<1 s，不改变任何方向。端到端=`64/服务端generation_wall`。`finish_reason=length`、usage64均验证；Qwen4 256K无usage/首token，不能算速度。数值为重启后80%额度、同日运行；Qwen4 256K最后一行是次日/昨日多次失败中12-24重试的峰值证据，不与有效吞吐行混算。

### 5.2 随上下文增长的速度保留/衰减

**Token生成速度（PerfMetrics decode）**

| 模型 | 短答128→64 | 64K→64 | 128K→64 | 256K→64 | 说明 |
|---|---:|---:|---:|---:|---|
| Qwen3.6 nightly | **46.31** | **29.12**（保留62.9%） | **20.20**（43.6%） | **12.47**（26.9%） | 每翻倍上下文生成都降速，256K仅剩短答约27% |
| Qwen4 nightly | 38.31 | 23.04（60.1%） | 14.72（38.4%） | 未完成 | 128K只剩短答约38%；256K无有效值 |
| Qwen3.6相对Qwen4 | **1.209×（+20.9%）** | **1.264×（+26.4%）** | **1.372×（+37.2%）** | — | Qwen3.6 token生成在短、64K、128K均更快，优势随长上下文扩大 |

**Prefill随输入长度变化**：Qwen3.6短2048档2910.49→64K1059.71→128K609.05→256K333.62 tok/s；Qwen4短2048档2025.22→64K1277.21→128K1104.14 tok/s。Qwen3.6短prompt prefill峰值高43.7%，但长prompt衰减更快；Qwen4在64K/128K反而分别高20.5%/81.2%。Prefill/TTFT决定首token等待；decode决定首token后的吐字速度，两者不可混为一项。

### 5.3 如何解释长上下文与口径差异

- **64K**：Qwen4 prefill **1277.21 vs1059.71 tok/s（高20.5%）**；服务端TTFT **51.312 vs61.843 s**、wall **54.348 vs64.149 s**。以Qwen4为分母Qwen3.6 TTFT多20.5%；以Qwen3.6为分母Qwen4 TTFT少17.0%。Qwen4 wall少15.2%。Qwen3.6 decode **29.12 vs23.04（高26.4%）**，峰值私有低5.001 GiB、页面文件低1.624 GiB，RSS反而高0.315 GiB。
- **128K**：Qwen4 prefill **1104.14 vs609.05 tok/s（高81.2%）**；TTFT **118.710 vs215.207 s**、wall **126.370 vs218.841 s**。Qwen3.6的TTFT/wall是Qwen4的**1.81×/1.73×**。Qwen3.6 decode **20.20 vs14.72（高37.2%）**、峰值私有低7.32 GiB、RSS低0.907 GiB、页面文件低0.975 GiB。长prompt短输出总时间由prefill主导，因此Qwen4仍约2倍快完成整轮；Qwen3.6更强的decode只在更长输出时可能逐步缩小差距（>64输出未测）。
- **256K**：Qwen3.6 nightly TTFT **785.566 s=13.09分钟**，总wall **803.623 s=13.394分钟**，prefill333.62 tok/s，decode12.47 tok/s，e2e0.0796 tok/s；输出64、finish=length。峰值私有34.956 GiB/RSS25.223 GiB/页面文件6.903 GiB/可用最低0。**能完成但极慢，仅供离线/批处理或压力验证，不能当交互服务。**
- **为什么“decode”有两个数**：服务端PerfMetrics TPOT口径只计token间解码，可能给出比整轮感受更高的速度；客户端`(63)/(client_wall−client_ttft)`还含SSE首片缓冲/末段/HTTP等开销，且MTP吐块不同。同批次对比：Qwen3.6/Qwen4短答官方46.31/38.31，客户端派生50.66/42.08（方向一致）；64K官方29.12/23.04，客户端派生37.44/24.79；128K官方20.20/14.72，客户端派生27.10/9.13；Qwen3.6 256K官方12.47而客户端墙钟有效约4.09（后段显著更慢）。**不能把客户端派生值用于替代或反驳PerfMetrics主表；不要把官方TPOT直接等同于用户整轮体验。** 本报告主指标固定为PerfMetrics，整轮等待看服务端TTFT/wall和客户端辅助值。
- **旧跨栈OVMS的decode修正**：旧报告曾用Qwen3.6 OVMS的客户端TTFT后派生值54.7/23.6/23.1 tok/s（64/128/256K），看似远高于Qwen4；但OVMS MTP SSE吐块晚/成批会夸大该派生值（尤其256K输出阶段仅约2.7 s），且旧OVMS没有逐阶段PerfMetrics。该数字不再用于模型decode结论；同栈新测decode优势为短答+20.9%、64K+26.4%、128K+37.2%。OVMS旧栈只保留完整客户端wall/端到端做运行时对照（§7）。

### 5.4 Qwen4 256K失败证据（三次尝试）

| 日期/驱动/配置 | 等待与结果 | 峰值私有内存 | 峰值页面文件/其他 |
|---|---|---:|---|
| 12-23，驱动32.0.101.9175，80%，默认动态KV | >20.5分钟无首token，手动终止 | 46.446 GiB | 页面文件约6.57 GiB；提交上限约62.26 GiB |
| 12-23，同驱动，显式`KV_CACHE_PRECISION=u8` | 约3分11秒无首token，手动终止 | 48.142 GiB | u8没有降低内存/未改善可用性 |
| **12-24，驱动32.0.101.9261，重启后80%，默认动态KV** | **46分25秒（13:43:13–14:29:38）无首token/usage，手动终止** | **46.886 GiB** | **页面文件10.952 GiB；可用最低0；提交上限自动扩到66.899 GiB** |

三次都无有效prefill/decode速度；最终连接重置（ChunkedEncodingError/ConnectionResetError10054）是人工停止服务造成，不是原生OOM报告。12-24重试的HTTP200 SSE已接受，prompt精确262,144tokens（1,498,611字符，SHA-256 `fb85093f…`），CPU累计约910.9s仍busy，峰值RSS23.805 GiB（被系统裁减）、私有46.886 GiB。结论是“本机31.55 GiB物理RAM、已验证配置下不可用/未完成”，不是数学上不可能；更大内存、u4 KV/更低batched tokens/未来运行时未测。完整报告：`D:\AI_Tools\Qwen4-256K-重试报告-2026-12-24.md`。

## 六、部署成本、内存压力与稳定性

### 6.1 加载/缓存/内存（性能主表已列峰值，不再重复列一遍）

| 观察 | Qwen3.6 nightly | Qwen4 nightly |
|---|---|---|
| 磁盘模型包 | 18.094 GiB（轻11.45 GiB） | 29.542 GiB |
| 首次编译加载（12-24同venv） | 55.7 s | 前序冷编译约102 s；热后今日加载25.8–35.8 s |
| 热重启就绪（加载+启动轮询） | 加载14.1–14.8 s、ctl总约21 s | 加载约25.8–35.8 s、ctl总约36–50 s |
| 短128→64峰值私有 | **22.805 GiB** | 23.231 GiB |
| 长上下文峰值私有 | 64K26.120 /128K29.053 /256K34.956 GiB | 64K31.121 /128K36.373 GiB；256K未完成时观测46.886 GiB |
| 长上下文内存结论 | 峰值私有始终低于Qwen4约5.0–7.3 GiB，能完成256K的关键 | 权重更大+运行时开销更高；128K已逼近物理/页面边界，256K撞墙 |

私有内存是进程提交量，不等于RSS。GPU使用共享系统RAM；长上下文时系统把进程RSS裁到几GiB，但私有/页面文件仍几十GiB。不能看任务管理器的RSS几GiB就认为模型只占几GiB。全部结果是单流无并发；并发/更长输出将增加内存压力和延迟。

### 6.2 显卡驱动更新事故（必须保留的部署经验）

- 2026-12-24早晨驱动从32.0.101.9175升级到32.0.101.9261后，注册表共享显存比例被重置回**57%**，GPU编译缓存失效。57%状态下Qwen4与Qwen3.6都异常慢：Qwen4 128→64约2.4–2.7 tok/s、wall26–27 s；Qwen3.6 OVMS约2–4 tok/s。Qwen4首次重新编译加载约102 s，热重启28.6 s仍不能恢复速度。该状态全部预测试数据作废，归档于`results\service_qwen36_pre_reboot_57pct\`，未进入任何最终表。
- 用户批准后UAC写回80%并**真正重启**。09:52:25后Qwen4同一请求恢复服务端decode约36–39 tok/s、wall1.8–1.9 s，随后正式测试全部重做。本报告最终数据均为恢复后。
- **未来每次更新显卡驱动后必查**：`reg query ...SystemPartitionCommitLimitPercentage`应为80（0x50）；改后必须“重启”而非仅关机/快速启动。80%只是额度上限不是预留；31.55 GiB物理RAM仍硬限制。注册表回滚文件/背景见`显存与内存实测报告.md`、`工具链升级报告-oneAPI-2026.2.md`。

## 七、Qwen3.6两种部署：OVMS旧栈 vs nightly自建栈（客户端观察辅助）

同一Qwen3.6模型、同客户端、重启后80%状态。OVMS旧栈没有可比逐阶段PerfMetrics，故下表全部为**客户端HTTP墙钟口径**，不与§4/§5的官方PerfMetrics主表混比；只用于说明换运行时的整体收益。

| 客户端观察指标 | OVMS GPU+MTP旧栈 | nightly自建GPU+MTP | 变化（nightly相对OVMS） |
|---|---:|---:|---:|
| 短128→64客户端TTFT中位 | 0.3353 s | **0.3134 s** | −6.5% |
| 短128→64客户端wall中位 | 2.2746 s | **1.5570 s** | −31.5%（快约1.46×） |
| 短128→64客户端decode中位 | 32.48 tok/s | **50.66 tok/s** | +56.0% |
| 短128→64客户端端到端中位 | 28.14 tok/s | **41.10 tok/s** | +46.1% |
| 短decode峰值私有中位 | **21.229 GiB** | 22.805 GiB | 高1.576 GiB |
| 64K客户端TTFT / wall | 72.594 / 73.745 s | **62.517 / 64.199 s** | −13.9% / −12.9% |
| 64K客户端prefill（输入/客户端TTFT） | 902.8 tok/s | **1048.3 tok/s** | +16.1% |
| 64K客户端端到端 | 0.868 tok/s | **0.997 tok/s** | +14.9% |
| 64K峰值私有 | **25.146 GiB** | 26.120 GiB | 高0.974 GiB |
| 128K客户端TTFT / wall | 249.798 / 252.464 s | **216.588 / 218.912 s** | −13.3% / −13.3% |
| 128K客户端prefill | 524.7 tok/s | **605.2 tok/s** | +15.3% |
| 128K客户端端到端 | 0.254 tok/s | **0.292 tok/s** | +15.3% |
| 128K峰值私有 | **27.567 GiB** | 29.053 GiB | 高1.486 GiB |
| 256K客户端TTFT / wall | 962.482 / 965.209 s | **788.354 / 803.764 s** | −18.1% / −16.7% |
| 256K客户端prefill | 272.3 tok/s | **332.44 tok/s** | +22.1% |
| 256K客户端端到端 | 0.0663 tok/s | **0.0796 tok/s** | +20.1% |
| 256K峰值私有 | **33.157 GiB** | 34.956 GiB | 高1.799 GiB |

**结论**：Qwen3.6换nightly自建栈后短decode/端到端提升最大（短decode客户端+56%），长上下文TTFT/wall/e2e改善约13–18%，256K从约16.1分钟降到13.4分钟；代价是峰值私有内存多约0.4–1.8 GiB、首次需重新GPU编译。表中64K/128K/256K prefill为客户端输入/客户端TTFT（便于与OVMS墙钟同口径），官方PerfMetrics prefill主值见§5（1059.71/609.05/333.62）。**不要使用OVMS客户端派生decode作模型decode结论；§5官方口径显示nightly相对Qwen4短/长decode优势为20.9%/26.4%/37.2%。**

## 八、DeepSeek Harness接入、真实回合与工具能力

### 8.1 配置与路由

- desktop profile：`C:\Users\liwei\.dsh\profiles\desktop\cordis.patch.yml`；三条本地provider均通过`llm-pi-ai`的`api: openai-completions`，需`Authorization: Bearer local`（服务不校验但适配器要求）。三条路由的URL/model/contextWindow/maxTokens/能力见§2.5。
- DSH容量按实际验证边界声明：Qwen3.6 nightly实测到262144→262144；Qwen4只完成到131072→131072；OVMS服务max262144但原路由保守131072。maxTokens8192满足自动压缩算式；若改窗口需同步复算压缩阈值。
- `dsh localtest`使用真实desktop profile+仅选择模型的临时overlay；临时overlay不是用户最终默认。17:00为恢复工具操作，profile的`agent-default-model`已从local-qwen36 nightly恢复为切过去前的`deepseek-account / deepseek-flash / reasoningEffort: high`；改前备份`.bak-before-deepseek-restore-20261224`。已固定旧模型的会话可能仍保留会话级选择，如未跟随默认需在模型下拉重选或新开会话。

### 8.2 真实回合/工具协议验证

| 路由/验证 | 结果 | 说明/证据 |
|---|---|---|
| Qwen3.6 nightly :8085 简单对话 | exit0，PONG；首次5.43 s；改ctx262144后热复验2.07 s | 服务端首次主请求input1116→output3、TTFT2.564 s、wall2.666 s；`results\service_qwen36_same_stack\dsh_qwen36_same_stack*.log` |
| Qwen4 nightly :8084 简单对话 | exit0，PONG，8.94 s | 主请求input1126→output3、TTFT4.649 s、wall6.3455 s；`results\service_qwen36\dsh_qwen4_postreboot.log` |
| Qwen3.6 OVMS :8000 简单对话 | exit0，PONG；17:05复验6.95 s（此前9.47 s） | `results\service_qwen36\dsh_qwen36_ov_run1705.log`；OVMS仅此服务 |
| **Qwen3.6 OVMS :8000 工具调用** | **通过**：非流式与SSE均结构化返回`get_weather(city="Paris")`、`finish_reason=tool_calls` | 输入297→输出26；`tools`+`tool_choice:auto`；`results\service_qwen36\ovms_tools_result_1705.json`及测试脚本 |

注意：以上localtest/Ovms工具调用均为受控验证；各简单对话只1次、冷热状态不同，客户端耗时5.43/8.94/6.95 s不能当作稳定排序。工具API直接验证证明OVMS能把schema→Qwen工具语法→OpenAI `tool_calls`打通；**未做完整DSH多轮工具执行/写文件/终端回填测试**，本地Qwen的Agent稳定性、参数正确率、长任务成功率仍需质量评测。nightly自建服务`qwen36_same_stack_service.py`没有实现tools：只保留role/content，向模板传tools/解析输出`tool_calls`/回填tool结果均缺失，因此给DSH编码会话用它会只输出普通文本（如“让我检查git状态…”的bash代码块），不会执行。要自建nightly也支持工具，需要扩展协议层并测试，本次未实现。

### 8.3 使用建议

- **需要真正执行工具/编码**：当前profile默认就是Qwen3.6 OVMS本地路由`local-qwen36-ov`，但:8000未运行，需先启动OVMS；旧运行时较慢，建议先用只读工具验证可靠性。也可在DSH模型下拉改选云端DeepSeek-V4.1-Flash High（原默认、工具链更成熟）。
- **纯文本聊天/分析/长上下文实验**：用Qwen3.6 nightly `local-qwen36-ov-gpu-mtp :8085`，性能更好，别用来做工具任务。Qwen4自建仅纯文本，适合64K/128K长prompt短输出。
- 三条本地路由和云provider并存，同一时刻只启动一个本地模型。当前（2026-12-25 09:07快照）无本地服务运行，而profile默认指向的`local-qwen36-ov :8000`需要先启动；启动所需脚本见§10.3。

## 九、局限与未测项

1. 同栈只统一服务栈/运行时/调度/参数，不是权重级同架构；两模型MTP头、模板、输出文本不同，固定64输出接受率随内容变化。长每档只1次正式；短n=2或3，未做统计显著性/多次跨日复测。
2. 只测文本、greedy、thinking off、单流、64输出（短prefill小输出8）；没测质量/推理准确率、长回答>64、并发/多用户、视觉在实际MTP服务链路、工具调用整体质量、KV u4/更低batched tokens。MTP在长上下文需greedy/prefix off；换采样/并发会改变速度/内存。
3. 主指标统一为服务端PerfMetrics；客户端TTFT后decode与TPOT差异已列§5.3。不要用派生口径跨运行时比较或只挑一个更好看的数。
4. Qwen4官方卡标EXPERIMENTAL、推荐Dec17 nightly；本机用Dec22 nightly，只保证本机这套数字不保证跨版本。Qwen4 256K三次未完成，不排除其他配置/更大内存/未来版本。Qwen3.6 nightly 256K成功但13.4分钟，不代表交互可用。
5. DSH测试是有限回合/受控直接API；不能保证本地模型在长多轮Agent工具任务中稳定。GPU/CPU热/频率、Windows后台、内存缓存会波动；页面/系统可用为采样近似。当前DSH默认/服务运行状态是易变快照，以实际查询为准。

## 十、权威数据、文件与复现

### 10.1 报告关系

| 文件 | 定位 |
|---|---|
| **`D:\AI_Tools\Qwen3.6-与-Qwen4-INT4-OpenVINO-统一部署与性能对比报告.md`** | **本合并完整版，唯一最终报告；性能/部署/选型优先引用** |
| `D:\AI_Tools\Qwen3.6-vs-Qwen4-预填充与Token生成速度专项报告.md` | 原专项内容已并入本文，旧文件仅保留跳转，不再维护重复正文 |
| `Qwen3.6-同栈nightly-GPU-MTP-vs-Qwen4-对比补充报告.md` | 同栈过程/口径修正历史补充；最终以本报告为准 |
| `Qwen3.6-vs-Qwen4-INT4-DSH-运行对比报告.md` | 首轮OVMS跨栈历史；派生decode已被本报告修正，不作模型结论 |
| `Qwen4-GPU-MTP-后台服务与DSH长上下文测试报告.md` | Qwen4后台服务初版与256K失败记录 |
| `Qwen4-256K-重试报告-2026-12-24.md` | 12-24驱动恢复后Qwen4 256K重试46m25s失败专项 |
| `Qwen4-35B-A3B-OpenVINO-INT4-部署与性能测试报告.md` | Qwen4早期离线部署/CPU/GPU短上下文背景 |
| `OpenVINO-Qwen3.6-35B-OVMS-验证报告.md` | Qwen3.6原OVMS默认部署/tools/vision历史验证 |
| `显存与内存实测报告.md`、`工具链升级报告-oneAPI-2026.2.md` | 共享显存80%/驱动重置/重启背景 |

### 10.2 原始证据与脚本（基准根`D:\AI_Tools\qwen4-ov-bench`）

- **合并专项的机器可读数据**：`results\service_qwen36_same_stack\focus_prefill_decode_summary.json/.csv`、`focus_prefill_decode_numbers.txt`；提取脚本`analyze_prefill_decode_focus.py`。它从两服务`*_requests.jsonl`按最终重启后时间窗、输入/输出长度精确选取PerfMetrics；原始记录保留`get_ttft/get_tpot/get_throughput/extended_perf`及MTP接受数。时间窗：Qwen3.6短decode10:54:06–09、短扫描10:54:15–29、长64K10:58:09/128K11:02:27/256K11:16:38；Qwen4短decode09:57:42–45、扫描10:24:12–34、长64K10:26:28/128K10:29:34。
- **同栈总体汇总**：`results\service_qwen36_same_stack\comparison_same_stack_summary.json/.csv`、`comparison_numbers.txt`；脚本`analyze_same_stack_comparison.py`（含客户端PerfMetrics/内存/DSH结果）。
- **同栈Qwen3.6原始**：`results\service_qwen36_same_stack\qwen36_same_stack_decode_128_64.json`、`qwen36_same_stack_prefill_sweep.json`、`qwen36_same_stack_long_64k.json`、`_128k.json`、`_256k.json`；对应日志`qwen36_ov_service.log`、`qwen36_ov_service_requests.jsonl`、`service_stdout.log`。64K另有`_nonstreamwarm.json`是较早流式warm未完成的记录，最终采用`qwen36_same_stack_long_64k.json`（10:58:09）。
- **Qwen4同栈原始**：`results\service_qwen36\qwen4_decode_128_64.json`、`qwen4_postreboot_prefill_sweep.json`、`qwen4_postreboot_long_64k.json`、`qwen4_postreboot_long_128k.json`；服务日志`results\service\qwen4_ov_service.log`和`qwen4_ov_service_requests.jsonl`。12-24最终值均在后11:00的80%额度；不要把12-23旧日志混入。
- **Qwen4 256K失败证据**：`results\service\long_256k_observations.json`、`long_256k_default_aborted.json`、`long_256k_u8.json`；12-24重试`results\service_qwen4_256k_retry\qwen4_256k_retry_20261224*.json/.log`、`qwen4_256k_retry_monitor.csv`及`summary.json`。
- **Qwen3.6 OVMS跨栈原始与工具验证**：`results\service_qwen36\qwen36_ovms_decode_128_64.json`、`qwen36_ovms_prefill_sweep.json`、`qwen36_ovms_long_64k.json/_128k.json/_256k.json`、`comparison_summary.json/.csv`、OVMS stdout/graph；`ovms_tools_result_1705.json`、`test_ovms_tools_1705.py`、`dsh_qwen36_ov_run1705.log`。
- **统一基准/内存原始**：`http_context_bench.py`、`qwen4_common.py`、`qwen4_ov_service.py`、`qwen36_same_stack_service.py`及对应ctl；内存监控CSV在对应服务日志目录。作废57%预测试`results\service_qwen36_pre_reboot_57pct\`不可混入。
- **DSH证据**：`results\service_qwen36_same_stack\dsh_qwen36_same_stack.log`、`...after_ctx262k.log`、`dsh_model_qwen36_same_stack.yml`；`results\service_qwen36\dsh_qwen36_postreboot.log`、`dsh_qwen4_postreboot.log`、`dsh_model_qwen36_ov.yml`、`results\service\dsh_model_qwen4_gpu_mtp.yml`；profile备份见§2.5/§8.1。
- **基础启停脚本**：根目录`start-qwen36-ov-gpu-mtp-nightly.cmd` / `stop-qwen36-ov-gpu-mtp-nightly.cmd` / `qwen36-ov-gpu-mtp-nightly-status.cmd`；`start-qwen4-ov-gpu-mtp.cmd` / `stop-qwen4-ov-gpu-mtp.cmd` / `qwen4-ov-gpu-mtp-status.cmd`；`start-qwen36-ovms-gpu-mtp.cmd` / `start-ovms-qwen36.cmd`。

### 10.3 最短复现流程

```powershell
# 0) 驱动更新后先查/恢复共享显存80%并真实重启（见§6.2），同一时刻只启动一个本地模型。
# 1) 复现同栈性能：启动需要测的服务（当前无常驻本地模型）
#    Qwen3.6 nightly :8085（plain text）:
D:\AI_Tools\start-qwen36-ov-gpu-mtp-nightly.cmd
#    Qwen4 nightly :8084（先停掉前一个）:
D:\AI_Tools\start-qwen4-ov-gpu-mtp.cmd
#    Qwen3.6 OVMS :8000（工具/视觉备用；MTP+tool_parser验证过）:
D:\AI_Tools\start-qwen36-ovms-gpu-mtp.cmd
# 2) 短128→64统一HTTP基准（示例Qwen3.6 nightly；server-pid由health/Get-Process取实际值）
D:\AI_Tools\ov-qwen4-venv\Scripts\python.exe -X utf8 D:\AI_Tools\qwen4-ov-bench\http_context_bench.py `
 --base-url http://127.0.0.1:8085/v1 --model-id qwen36-ov-gpu-mtp `
 --model-dir D:\AI_Tools\models\ovms\OpenVINO\Qwen3.6-35B-A3B-int4-ov `
 --kind qwen36_same_stack_decode_128_64 --targets 128 --output-tokens 64 --repeats 3 `
 --warmup-mode each --warmups 2 --warmup-tokens 4 --force-exact --server-pid <PID> `
 --out D:\AI_Tools\qwen4-ov-bench\results\service_qwen36_same_stack\repro_decode.json
#    短prefill扫描：--targets 64,128,256,512,1024,2048 --output-tokens 8 --repeats 2 --warmup-mode each --warmups 1 --warmup-tokens 4
#    长上下文：每目标先重启服务并流式warm；--repeats 1 --warmup-mode none --force-exact --output-tokens 64
#      Qwen3.6 256K: --targets 262080；Qwen4/64K/128K: --targets 65536 或131072
#    Qwen4将base-url/model-id/model-dir/service-pid换为8084/qwen4-ov-gpu-mtp/Qwen4模型目录/实际PID
# 3) 从两个服务请求日志重建PerfMetrics专项表与合并汇总：
D:\AI_Tools\ov-qwen4-venv\Scripts\python.exe -X utf8 D:\AI_Tools\qwen4-ov-bench\analyze_prefill_decode_focus.py
D:\AI_Tools\ov-qwen4-venv\Scripts\python.exe -X utf8 D:\AI_Tools\qwen4-ov-bench\analyze_same_stack_comparison.py
# 4) DSH真实连通性复核（本地已启动+实际profile+仅选模型overlay；账户provider不可用CLI localtest）
#    PONG示例overlay：results\service_qwen36_same_stack\dsh_model_qwen36_same_stack.yml（:8085）
#    OVMS工具路由overlay：results\service_qwen36\dsh_model_qwen36_ov.yml（:8000）
#    dsh localtest --patch C:\Users\liwei\.dsh\profiles\desktop\cordis.patch.yml --patch <overlay> "Reply with exactly: PONG"
```

**报告结束**：最终数据均来自2026-12-24驱动恢复后80%共享显存、同栈nightly20261222 GPU+MTP的真实测量；2026-12-25合并专项后形成本唯一完整版。当前profile默认指向本地OVMS工具路由`local-qwen36-ov`但:8000未启动；使用前按§10.3启动对应服务，勿把纯文本nightly用于需要自动执行工具的会话。运行状态快照会变化，以实际查询为准。
