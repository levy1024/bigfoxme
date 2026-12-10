---
title: "Ultra X7 358H 笔记本电脑，本地部署 Qwen3.6-35B-A3B 和 Qwen4-35B-A3B，后端选择 SYCL 还是 Vulkan"
published: 2026-12-10
tags:
- LLM
- 本地部署
category: AI
draft: false		# true=草稿不显示，false=公开
pinned: false		# true=置顶
image: 
---

在之前的文章中，我在 Ultra X7 358H 笔记本电脑上部署了 Qwen3.6-35B-A3B 和 Qwen4-35B-A3B，使用的都是 SYCL 作为 llama.cpp 的后端，如果后端换为 Vulkan，实际情况会如何？

## 省时间，看核心结论
- 使用 Vulkan 作为后端的预填充比 SYCL 更快，但会吃掉更多的内存空间，导致留给上下文的空间变窄。
- SYCL 和 Vulkan 在本机硬件环境下，生成速度差不多，实际体验差别不大。 
- 我曾经想试试 Strata，但无奈目前  Strata 不支持我这个 GPU（Intel Arc B390 核显）。
- 我也曾经想试试 Intel 官方的 OpenVINO，同样，目前 OpenVINO 未适配 Qwen3.6-35B-A3B 和 Qwen4-35B-A3B（官方适配的都是些更小的模型）。

下面是 AI 在本机的实测总结，使用 Deepseek Harness Desktop + Deepseek V4.1 Flash。

## 目的与结论

> 目的：验证「Vulkan 后端预填充更快」这一经验在本机是否成立，两套模型都要不要切。  
> 机器：HONOR `JGC-N` / Core Ultra X7 358H / **Intel Arc B390** / 31.55 GiB 共享内存 / Windows 11 26200  
> 日期：2026-12-10  
>  
> **结论：成立，但有一个决定性前提——Vulkan 上必须用 f16 KV，不能用 q8_0。**  
> 用 q8_0 时 Vulkan 长上下文预填充反而比 SYCL 慢 2.4 倍；换成 f16 后反超，长预填充快 2.2~2.3 倍。  
> 两套模型现已全部切到 Vulkan。  


## 测试环境

| 项 | SYCL 侧 | Vulkan 侧 |
|---|---|---|
| 引擎 | llama.cpp master 2026-12，自行编译 | **llama.cpp b13085（1.1.1-dev，2026-12-09）官方预编译包** |
| 位置 | `D:\AI_Tools\llama.cpp-2026-12\build-2026.2` | `D:\AI_Tools\llama.cpp-vulkan-b13085` |
| 工具链 | oneAPI 2026.2 | 无（不需要编译器，直接下载） |
| 设备上报 | 17677 MiB（静态属性） | **25843 MiB**（80% 额度，与实际一致） |

> 原先机器上的 Vulkan 包是 **b12292（2026-11-12）**，它能认 `qwen4exp` 架构，
> 但**加载 Qwen4 时直接失败**：`error loading vocabulary: unknown pre-tokenizer type: 'qwen4'`。
> 换到 b13085（12-09，晚于 Qwen4 发布）才正常。


## Qwen3.6-35B-A3B（UD-Q3_K_M，15.45 GiB）

### 短提示（`llama-bench -p 512 -n 128`）

| 后端 | pp512 | tg128 |
|---|---:|---:|
| SYCL 2026.2 | 418.92 | 29.95 |
| Vulkan b12292 | 1129.26 | 33.83 |
| **Vulkan b13085** | **1038.32** | **34.94** |

**Vulkan 短提示预填充快 2.5 倍，生成快 17%。**

### 长上下文（30,000 tokens 全量预填充）

协议：随机前缀打头（避免命中 KV 前缀缓存）+ 固定正文，每次内容都不同，强制真正重算。
`prompt_tokens` 均为 ~30,470。

| 后端 | KV 类型 | 预填充 | 有效吞吐 |
|---|---|---|---:|
| SYCL | q8_0 | 79.5 s / 78.0 s | **383 / 391 tok/s** |
| Vulkan | **q8_0** | 189.5 s / 194.0 s | **161 / 157 tok/s** ← **反了** |
| **Vulkan** | **f16** | **36.0 s / 35.8 s** | **847 / 851 tok/s** |

**关键发现**：Vulkan 的 **量化 KV 注意力路径极慢**，把短提示的 2.5 倍优势全部吃掉还倒亏。
换成 f16 KV 后，Vulkan 长预填充是 SYCL 的 **2.2 倍**、是自身 q8_0 版本的 **5.3 倍**。

### 256K 上下文

| 后端 | KV | 加载耗时 | 加载后可用内存 | 30K 预填充 |
|---|---|---:|---:|---:|
| SYCL | q8_0 | ~85 s | 333 MB | 349 tok/s |
| **Vulkan** | **f16** | **40 s** | **3835 MB** | **868 tok/s** |

f16 KV 让 256K 的缓存涨到约 5.4 GiB，但 Qwen3.6 只有 10 层 KV，**仍然装得下且余量更大**。

### 生成与端到端

| 项 | SYCL | Vulkan f16 |
|---|---:|---:|
| 生成（稳态） | 25.2~25.4 tok/s | **34.8~34.9 tok/s** |
| DSH 完整 agent 回合（"Reply with exactly: PONG"） | 31.8 s | **12.1 s** |


## Qwen4-35B-A3B（UD-IQ3_XXS + mmproj Q8，26.75 GiB）

### q8_0 KV 会让进程直接崩掉

第一次在 Vulkan 上带 `--cache-type-k q8_0 --cache-type-v q8_0` 加载 Qwen4，
**进程在 `loading model` 之后直接退出，日志里没有任何报错行**（不是正常的 OOM 拒绝）。
一开始误判为"Vulkan 不支持 Qwen4 的算子"，实际是量化 KV 路径的问题。

**去掉 KV 量化（回到 f16）后一次加载成功。**

### 实测对比

| 项 | SYCL q8_0 KV | **Vulkan f16 KV** | 变化 |
|---|---:|---:|---:|
| 加载（256K 声明） | ~90 s | **64 s** | 快 29% |
| 生成（稳态） | 25.2~25.4 tok/s | **28.2~28.3 tok/s** | **+12%** |
| 30K 预填充 | 349 tok/s | **560~636 tok/s** | **+60~82%** |
| 视觉转录 | ✅ | ✅ 完全一致 | — |

视觉用的是 `mmproj-Q8_0-ggmlorg.gguf`，切后端后转录结果逐字相同（`QWEN4 VISION OK` / `serial A7-3391`）。

### 代价：内存余量明显变小

f16 KV 把 Qwen4 的缓存翻倍（256K 时约 5.4 GiB）。实测：

| 配置 | 30K 上下文时可用内存 |
|---|---:|
| SYCL + q8 KV，256K 声明 | 397~803 MB |
| **Vulkan + f16 KV，256K 声明** | **31 MB** |

31 MB 是危险水位。因此 **Qwen4 的默认上下文从 262144 下调到 131072**，
DSH 侧 `contextWindow` 同步改为 131072。

> 如果确实需要 >100K 的超长上下文，Qwen4 应该回退到 SYCL + q8 KV
> （那条路径实测能吃到 204,771 tokens）。两条路都留着，用 `llama-server-qwen4.cmd`（SYCL）
> 或 `llama-server-qwen4-vulkan.cmd`（Vulkan）切换。


## 结论与配置

### 该用哪个

| 场景 | 选择 |
|---|---|
| 日常交互、短提示、编码助手 | **Vulkan + f16 KV**（短提示快 2.5 倍，生成快 12~17%） |
| 长文档一次性预填充 | **Vulkan + f16 KV**（30K 快 2.2 倍） |
| Qwen4 需要 >100K 上下文 | SYCL + q8 KV（唯一能撑到 20 万 token 的组合） |

**不要用 Vulkan + q8_0 KV**——它同时丢掉了短提示优势和长上下文能力，还让 Qwen4 加载崩溃。

### 最终落地

| 模型 | 端口 | 启动器 | 后端 | 上下文 | KV |
|---|---|---|---|---|---|
| Qwen3.6-35B-A3B | 8081 | `llama-server-vulkan.cmd` | Vulkan b13085 | 262144 | f16 |
| Qwen4-35B-A3B + 视觉 | 8083 | `llama-server-qwen4-vulkan.cmd` | Vulkan b13085 | 131072 | f16 |
| （回退）Qwen4 超长上下文 | 8083 | `llama-server-qwen4.cmd` | SYCL 2026.2 | 262144 | q8_0 |

`switch-model.cmd qwen36` / `qwen4` 已指向 Vulkan 版本。

### 验证记录

- 两个模型均通过 `/v1/models` + 实际出词验证
- Qwen3.6 经 DSH 完整 agent 回合：exit 0，12.1 s，返回 `PONG`
- 进程加载模块确认：`ggml-vulkan.dll`（b13085）+ `vulkan-1.dll`
- Qwen4 视觉转录与 SYCL 版逐字一致


## 踩到的两个坑（方法论）

1. **KV 前缀缓存会让长上下文测速完全失真。**
   第一次做"唯一化"时把随机标记加在**末尾**，前 30K 完全相同 → 缓存命中，预填充只花 0.2 s /
   6.9 s，读数毫无意义。**随机内容必须放在开头。**

2. **必须区分"冷启动"和"稳态"。**
   加载后第一个请求会因 engram 缺页严重掉速（Qwen4 见过 4.15 tok/s、甚至 0.10 tok/s）。
   本报告所有对比均在**预热后**测量，且至少两次取一致值。

*本报告所有数字均为本机实测
