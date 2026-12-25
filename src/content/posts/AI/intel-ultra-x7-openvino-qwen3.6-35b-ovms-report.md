---
title: "Ultra X7 358H 笔记本电脑，OpenVINO Qwen3.6-35B-A3B-int4-ov + OVMS 本机验证报告"
published: 2026-12-23
tags:
- LLM
- 本地部署
category: AI
draft: false		# true=草稿不显示，false=公开
pinned: false		# true=置顶
image: 
---


## 结论

**成功。** 在 31.5 GB 内存的 Windows 机器上，OVMS + OpenVINO 后端成功加载并运行 Qwen3.6-35B-A3B-int4-ov，推理、流式、工具调用均正常。
这与此前 GGUF 走 OpenVINO 后端崩溃的结果不同——**IR 格式 + OVMS 是可行路径**。

该服务已同时接入 **WorkBuddy** 与 **DeepSeek Harness**（两个客户端都是直连 OpenAI 兼容端点，见下文相应小节）。

## 环境

| 项 | 值 |
|---|---|
| Python venv | `D:\AI_Tools\ov-venv` |
| 依赖 | openvino 2026.5.1、openvino-genai 2026.5.1.0、transformers 5.2.0、optimum-intel、huggingface_hub、modelscope |
| OVMS | weekly 版，`D:\AI_Tools\Intel\ovms-weekly\ovms\ovms.exe` |
| 模型 | `D:\AI_Tools\models\ovms\OpenVINO\Qwen3.6-35B-A3B-int4-ov`（OVMS pull 自动下载，约 19.4 GB） |
| 设备 | GPU（Arc B390 核显，OVMS 自动选择） |
| 显存/内存 | OVMS 进程约 19 GB，系统可用约 4 GB（复测：19.14 GB / 3.99 GB） |

## 启动命令

```bat
cd /d D:\AI_Tools\Intel\ovms-weekly\ovms
set HF_ENDPOINT=https://hf-mirror.com
ovms.exe --rest_port 8000 --source_model OpenVINO/Qwen3.6-35B-A3B-int4-ov --model_repository_path "D:\AI_Tools\models\ovms"
```

模型已下载到本地，正常启动时不会再联网。首次加载约 30 秒。

**一键启动**：已封装为 `D:\AI_Tools\start-ovms-qwen36.cmd`，双击即可运行（含路径/模型/端口检查与端口占用提示）。保持窗口开启即服务运行，关闭窗口即停止。

**统一切换**：`D:\AI_Tools\switch-model.cmd ovms` 也会拉起同一个服务（先杀掉 llama-server/ovms，再启动并轮询到 READY），与 qwen36/qwen4/qwen38/bonsai 走同一套切换流程，实测见下文 DSH 接入一节。

## 接口

- 接口地址：`http://127.0.0.1:8000/v1`
- 模型 ID：`OpenVINO/Qwen3.6-35B-A3B-int4-ov`
- `/v1/models`：正常，max_model_len=262144
- `/v1/chat/completions`：正常，支持 stream、tools（function calling）
- API Key：本地服务不校验，任意值

## 模板修改（重要）

模型自带聊天模板默认开启思考模式（Qwen3 reasoning parser），会导致 content 为空、回复被思考过程占满。
已修改 `chat_template.jinja`，**改为默认关闭思考、显式传 `enable_thinking:true` 才开启**：

```
{%- if enable_thinking is defined and enable_thinking is true %}
    {{- '<think>\n' }}
{%- else %}
    {{- '<think>\n\n</think>\n\n' }}
{%- endif %}
```

原模板备份为 `chat_template.jinja.bak`。修改后已重启验证，直接调用即可拿到干净回复。

## 实测结果

| 测试项 | 结果 |
|---|---|
| 普通对话（无特殊参数） | ✅ "我是通义千问，由阿里云开发的大型语言模型。" 0.8s |
| 流式输出 stream=true | ✅ content 逐块返回，正常 [DONE] |
| 工具调用 tools | ✅ 正确输出 tool_calls，finish_reason=tool_calls |
| 速度 | 短回复约 40-45 tok/s（GPU） |

## WorkBuddy 接入配置

设置 → 模型 → 自定义模型 → 添加模型：
- 接口地址：`http://127.0.0.1:8000/v1`
- 模型 ID：`OpenVINO/Qwen3.6-35B-A3B-int4-ov`
- API Key：任意值（如 `local`）
- 能力标记：可开启工具调用；图片输入已实测可用（红方块图 → "红色"），可勾选视觉能力

注意：OVMS 服务需保持运行，WorkBuddy 才能调用；重启机器后需重新执行上面的启动命令（可做成 .cmd 快捷方式）。

## DeepSeek Harness 接入

**可以接入，已接通并实测。** OVMS 暴露的是标准 OpenAI Chat Completions，DSH 侧用的是 `@deepseek-ai/dsh-llm-pi-ai` 适配器（`api: openai-completions`）——与本机 :8080–:8083 那几条 llama.cpp 路由是同一条代码路径，因此不需要改代码、不需要装插件，只加一条路由。

### 配置（二选一）

**方式 A：profile patch** — 写入 `C:\Users\liwei\.dsh\profiles\desktop\cordis.patch.yml` 的 `llm-pi-ai` 段，与既有四条路由并列：

```yaml
      local-qwen36-ov:
        displayName: Qwen3.6-35B-A3B (OpenVINO OVMS :8000)
        api: openai-completions
        baseURL: http://127.0.0.1:8000/v1
        headers:
          Authorization: Bearer local
        models:
          - id: OpenVINO/Qwen3.6-35B-A3B-int4-ov
            name: Qwen3.6-35B-A3B INT4 (OVMS)
            contextWindow: 131072
            maxTokens: 8192
            input: [text, image]
```

DSH 的 HMR 监听 profile patch（写入稳定 2 秒后触发重载），所以**不需要重启**，模型选择器里会直接出现「Qwen3.6-35B-A3B (OpenVINO OVMS :8000)」。

**方式 B：GUI** — 设置 → Models → 添加模型提供商 → 自定义模型 API：Provider ID 用小写连字符（如 `local-ovms`），端点 `http://127.0.0.1:8000/v1`，协议选 OpenAI Chat Completions，API 密钥填任意非空值（`local`），再点「获取可用模型」即可自动带出模型 id 与容量。两种方式等价，`cordis.patch.yml` 仍是唯一事实源。

### 实测数据

| 测试项 | 结果 |
|---|---|
| `GET /v1/models` | ✅ 返回 `OpenVINO/Qwen3.6-35B-A3B-int4-ov`，`max_model_len=262144` |
| 中文流式（UTF-8 + SSE + `[DONE]`） | ✅ 0.85 s |
| `tools` + `tool_choice:auto` | ✅ `finish_reason=tool_calls`，参数 `{"path":"D:\\AI_Tools\\README.md"}` |
| `stream_options:{include_usage:true}` | ✅ 末块带 usage，DSH 的 token 计量能对账 |
| 图片输入 | ✅ 红方块图 → "红色"（视觉能力属实，故声明 `input: [text, image]`） |
| 解码速度 | 40.9 tok/s（300 tokens / 7.33 s） |
| 预填充 | 7020 token 长 prompt 约 3.5 s |
| 显存/内存 | OVMS 进程 19.14 GB，系统可用 3.99 GB |
| **DSH → OVMS 真调用** | ✅ 以 `provider: local-qwen36-ov` 起 3 个 subagent，返回 `OVMS-OK` / `42` / `Alibaba`；OVMS 日志同秒出现请求（`14:38:46`、`14:39:10`），确认请求确实打到本机 OVMS |

`switch-model.cmd ovms` 实测：已在服务时 `[reuse]` 立即返回；冷启动到 READY 22.8 s；ovms → qwen36 20.5 s；qwen36 → ovms 30.4 s（均为杀掉旧进程 + 加载 + 轮询就绪的总时间）。

五条本地路由的压缩预算复算（阈值 = `min(W*0.8, W - maxTokens - 65536)`）：qwen38 与 bonsai 49152、qwen36 与 ovms 57344、qwen4 188416，全部满足「阈值 + 输出上限 ≤ 服务窗口」，余量均为正。

### 三个必须知道的点

1. **`Authorization` 不能省**。pi-ai 的 OpenAI 兼容客户端强制要求该头，即使本地服务不校验。要么在 patch 里写 `headers`，要么在 Models 页密钥框填任意值。
2. **`contextWindow` 写 131072，不能写 65536**。`dsh-compaction-basic` 的压力阈值是 `min(W*0.8, W - maxTokens - 65536)`，`W` 必须严格大于 `maxTokens + 65536`，否则自动压缩在算式阶段就抛 `TargetPressureConfigError`。

   同一处坑已顺手修掉：`local-qwen38`、`local-bonsai` 原为 `W=65536`、`maxTokens=16384`，余量为负（每次自动压缩必抛），现已统一改为 `W=131072`。对 `-c 65536` 的服务，131072 正是上下两个约束的交汇值——下界 `W > maxTokens + 65536`，上界 `(W - maxTokens - 65536) + maxTokens ≤ 65536`——压缩阈值落在 49152，加 16K 输出上限正好等于服务端的 65536 窗口。真正的窗口溢出仍可自愈：DSH 会走 forced compaction 分支。
3. **一次只能跑一个服务**。OVMS 常驻 19.14 GB，比 llama.cpp 的 15–16 GB 更重，`switch-model.cmd` 已把两者纳入同一次「先杀后启」的流程。

另有一个坑：从 DSH 的受限沙箱（workspace-write）里启动 OVMS 会失败——它在启动时会往模型目录回写 `graph.pbtxt`，报 `Unable to open file: ...\graph.pbtxt`。日常用 `start-ovms-qwen36.cmd` 或 `switch-model.cmd ovms` 从普通控制台启动即可。

## 与 Qwen4 的对比

Qwen4-35B-A3B-int4-ov 仍需 2027 nightly + OVMS weekly，且 INT4 IR 约 40 GB，本机内存不足，不建议尝试。
本方案（Qwen3.6）是当前本机唯一可落地的 OpenVINO 35B 路径。
