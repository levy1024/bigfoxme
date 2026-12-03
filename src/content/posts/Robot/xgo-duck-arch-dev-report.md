---
title: " XGO-Duck 机器鸭：架构解剖、开发路径与进阶玩法"
published: 2026-11-28
tags:
- 机器人
- XGO-Duck
- MicroDuck
- 机器鸭
category: 机器人
draft: false			# true=草稿不显示，false=公开
pinned: false		# true=置顶
image: 
---

XGO-Duck 是陆吾智能基于 Pollen Robotics 的 MicroDuck 改造而成的开源桌面级双足机器人，定位是具身智能实验平台而非开箱即用的玩具。

在之前的文章[《我的 XGO-Duck 机器鸭终于运行起来了，并可以完成预置的大部分动作，其中遇到的问题，记录一下》](#post:xgo-duck-get-started-record)中，记录了机器鸭基本运行起来的过程，那是对照官网上的上手步骤，一步步傻瓜式地照葫芦画瓢出来的。而对整个项目的全貌以及技术性问题，是完全没有了解。

后续如果要进一步解决遇到的问题、尝试更多玩法，我需要知道关于项目的更多的东西。于是，我便让 AI 给我输出了这份文档。

XGO-Duck 官网：[https://www.xgorobot.com/duck.html](https://www.xgorobot.com/duck.html)  

![xgo-duck-main](/images/posts/robot/xgo-duck-main.jpg)

注：以下内容来源于千问桌面客户端，并使用了其 “深度调研” 的技能。

报告按架构解剖、开发路径、进阶玩法三个阶段展开，重点放在这个平台与四足平台的结构差异上。

核心信息：

1. 架构核心是频率解耦：Linux 端 50Hz 跑 ONNX 策略，STM32U585 以 100Hz 控制舵机总线，因为双足稳定性取决于控制周期确定，而不是频率高。
2. 15 个 HD1910M 串口舵机带磁编码反馈、扭矩 12 kg·cm，策略只输出 14 个运动关节，嘴部 ID34 单独做表情，把表达与平衡分开。
3. 开发路径的关键是三类标定：舵机编号修正逻辑寻址、中位校准修正机械偏差、IMU 标定修正安装姿态，故障必须按 ID、螺丝、标定、IMU、KP/KD 顺序排查，不能靠试走纠正。
4. 进阶玩法的核心是 mjlab 加 PPO 的训练栈：速度、起身、地面拾取的平面版本已接入运行端，坐站切换、踢球、前滚翻需自改运行时；ONNX 必须用官方脚本导出，归一化参数固化在图里，手动转换必定失败。
5. 官方套件 2,328 元不含音视频与 ToF，社区 EasyDuck 用泰山派可压到 1,500 元左右；硬约束是 3C 以上电池、2A 过流阈值、定期查舵机温度。

## 摘要

本报告从架构、开发路径与进阶玩法三条主线展开。

架构上的核心判断是"频率解耦优于单芯片集成"。平台采用上位机推理加下位机实时控制的双核异构结构，Linux 端以 50Hz 跑 ONNX 策略，STM32U585 以 100Hz 执行舵机总线读写与 IMU 采集，两者通过 Arduino Bridge 衔接。这样做的原因不是控制频率越高越好，而是控制周期必须确定：策略推理耗时浮动会让关节指令时间戳抖动，直接破坏双足动态平衡。15 个 HD1910M 串口总线舵机带磁编码反馈，扭矩 12 kg·cm，策略只输出 14 个运动关节角度，嘴部 ID34 单独做表情。

开发路径的关键是"先标定后运动"。舵机编号、关节中位校准、IMU 标定三类误差来源不同，缺一不可；故障排查须按 ID 与安装位置、螺丝干涉、重新标定、IMU、KP 与 KD 的顺序，不能靠反复试走纠正姿态。六步流程中 KP=5、KD=10、过流阈值 2A 是经验证的基线。

进阶玩法的核心是开放的强化学习栈。mjlab（MuJoCo Warp）加 PPO 已注册多类任务模板，速度、起身、地面拾取的平面版本已接入运行端，坐站切换、踢球、前滚翻需自改运行时。ONNX 必须用官方脚本导出，因为归一化参数要固化进图，手动转换会导致真机推理失败。

成本上官方套件 2,328 元不含音视频与 ToF，社区 EasyDuck 方案用泰山派可压到 1,500 元左右。三项硬约束是 3C 以上高倍率电池、2A 过流阈值、定期查舵机温度；许可证分三段，3D 模型限非商业，运行时许可证未统一声明。

## 1. 项目定位：一只被产品化的开源双足实验平台

XGO-Duck 的独特之处在于它把"强化学习论文里的双足策略"压缩进了一台能放在书桌上的机器鸭，并且把从结构件到训练脚本的全链路都开放了。它由陆吾智能（Luwu Dynamics）基于 Pollen Robotics 的 MicroDuck 项目改造而成[oshwhub.com](https://oshwhub.com/li-chuang-kai-fa-ban/project_xyaqiktm)，因此其技术血统并非凭空设计，而是一次开源原型的产品化再造。理解这一点很重要，因为它决定了这个平台的性质：它带着学术原型的开放性，同时又接受了消费级产品的结构收敛，两者的张力贯穿了后面所有的工程细节。

### 1.1 从 MicroDuck 到 XGO-Duck：开源血统带来的双面性

改造自 MicroDuck 意味着 XGO-Duck 继承了原型阶段的技术选择，也继承了原型的取舍逻辑。原型追求的是"能验证算法"，产品追求的是"能稳定交付"，XGO-Duck 落在了两者之间：它开放了训练代码、机载运行时与 3D 结构件，但没有把电子套件做成完全免配置的成品。最直接的证据是，基础电子套件售价 2,328 元，却未预装音视频模块与 ToF 模块，用户需要自行完成 15 个舵机的编号、装配与校准，出厂状态下不具备视觉识别能力，也不具备自主导航能力[xgorobot.com](https://www.xgorobot.com/duck.html)。

这不是缺点披露，而是定位声明。一台需要用户亲手给 15 个舵机编号并逐个标定的机器鸭，从一开始就把用户假定为开发者而非消费者。对开发者，这个"必须动手"的门槛换来的是对每一层链路的完全知情权：你知道每个关节的 ID、知道标定值存在哪里、知道策略文件放在哪个目录、知道改奖励函数之后要重新导出 ONNX。对只想让机器鸭走两步的用户，这套流程是纯粹的成本，因此选型判断的第一道分水岭不是预算，而是"你愿不愿意碰底层"。

### 1.2 平台能力边界：它明确不做什么

一个成熟的技术判断要先界定否定项。XGO-Duck 出厂状态不具备视觉识别与自主导航[xgorobot.com](https://www.xgorobot.com/duck.html)，这个边界在硬件层面就有物理依据：基础套件不含摄像头与 ToF 测距模块，扩展板只预留了音频接口与 Qwiic I²C 接口供后期加装。即便加装 VL53L5CX ToF 模块，它能提供的是前方距离用于限速避障，仍然不支持自主导航或悬崖检测。换言之，这个平台的感知能力上限是"防撞"，不是"认路"。

这个边界同样解释了为什么它的进阶方向集中在运动控制而非感知决策。双足行走本身就是控制难题，把算力与工程预算全部投入步态生成，是这类小体积平台唯一合理的选择。如果研究方向是 SLAM 或视觉导航，四足平台或轮式底盘会是更合适的载体，因为双足的动态平衡会持续消耗控制带宽，留给感知的资源所剩无几。

### 1.3 三条成本路线

预算弹性在这个项目上体现得很具体，官方套件、社区替代与选配加装构成三条清晰的路。

**表1：XGO-Duck 的三条成本路线**

| 路线 | 核心配置 | 成本 | 适用场景 |
| :--- | :--- | :--- | :--- |
| 官方基础电子套件 | Arduino UNO Q 主控、15 个 HD1910M 舵机、结构件，不含音视频与 ToF | 2,328 元[xgorobot.com](https://www.xgorobot.com/duck.html) | 需要官方运行时与训练栈完整支持 |
| 选配加装 | 200 万像素 1080P 摄像头、麦克风、双扬声器、VL53L5CX ToF | 349 元（官方淘宝店铺） | 需要网页视频流、语音交互、限速避障[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-overview) |
| 社区复刻 EasyDuck | 泰山派 1M（RK3566）主控、LSM6DSV16X IMU、HD-1910-C001 舵机 | 整机约 1,500 元[oshwhub.com](https://oshwhub.com/li-chuang-kai-fa-ban/project_xyaqiktm) | Arduino UNO Q 缺货或压缩预算 |

三条路线的差价不在执行器，而在主控与通信架构。官方路线买的是 Arduino UNO Q 的 Bridge 机制与官方运行时的一致性，EasyDuck 用泰山派直接串口与 I²C 连接外设，省掉了 Bridge 这一层[oshwhub.com](https://oshwhub.com/li-chuang-kai-fa-ban/project_xyaqiktm)。省下的钱对应的是适配工作量：EasyDuck 需要自行处理通信层，虽然社区已经整理了包含网页控制、手柄操作、音效与部署工具的软件包，并可直接复用 XGO-Duck 的训练模型[oshwhub.com](https://oshwhub.com/li-chuang-kai-fa-ban/project_xyaqiktm)，但问题排查时你面对的是两套代码的交叉地带，而不是单一官方支持面。

## 2. 架构解剖：50Hz 推理与 100Hz 控制的频率解耦

XGO-Duck 采用上位机推理加下位机实时控制的双核异构架构，通过 Arduino Bridge 实现高低频任务的解耦。这套设计让强化学习策略在 Linux 端以 50Hz 稳定推理，同时底层电机控制与传感器采集能以 100Hz 运行，从而支撑双足行走的动态平衡[xgorobot.com](https://www.xgorobot.com/duck.html)。这个数字对比是整份架构分析的核心，因为双足机器人的稳定性不取决于控制频率有多高，而取决于控制频率有多确定。

### 2.1 为什么必须把 50Hz 与 100Hz 分开

把推理与控制放在同一颗芯片上，是这类平台最常见的架构错误。强化学习策略的前向推理是一个变长任务：它受模型规模、内存带宽、操作系统调度影响，单次耗时会在几十毫秒内浮动；而舵机总线的读写是一个确定任务：它必须在固定周期内完成，否则关节角度更新的时间戳就会抖动。一旦时间戳抖动，IMU 反馈与控制输出之间的相位关系就失真，双足的动态平衡会立刻表现为机身晃动加剧，而不是缓慢变差。

因此这套架构的实质是把"不确定的计算"和"确定的时序"物理隔离。Linux 端跑 Python 应用、网页服务与 ONNX 策略推理[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-overview)，允许它有调度抖动；STM32U585 负责舵机总线通信、IMU 数据采集与 Bridge 指令转发[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-overview)，以 100Hz 循环执行舵机总线读写并把状态回传上位机，保证时序确定。这个分工与单芯片方案相比多了一块 MCU 的成本，换来的是控制周期的可预测性，对双足平台而言这笔交易是必须做的。

值得补充的是输出维度上的一个细节：运行端每周期输出 14 个运动关节的目标角度，嘴部舵机 ID34 单独控制[xgorobot.com](https://www.xgorobot.com/duck.html)。也就是说 15 个舵机里只有 14 个进入策略输出，第 15 个被排除在运动控制环之外当表情执行器。这个设计很聪明，它把"表达"与"平衡"彻底分开，避免嘴部动作干扰步态的整定。

### 2.2 硬件规格全景

**表2：XGO-Duck 核心硬件规格**

| 组件类别 | 具体型号与参数 | 功能说明 |
| :--- | :--- | :--- |
| 主控模组 | Arduino UNO Q，2GB 内存[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-overview) | Linux 主机，运行 Python 应用、网页服务与 ONNX 策略推理 |
| 下位机 MCU | STM32U585[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-overview) | 舵机总线通信、IMU 采集、Bridge 指令转发 |
| 关节执行器 | 15 × Feetech HD1910M 串口总线舵机，扭矩 12 kg·cm，磁编码反馈[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-overview) | 双腿 10 个、头颈 4 个、嘴部 1 个 |
| 姿态传感器 | QMI8658A 六轴 IMU[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-overview) | 加速度与角速度数据，参与运动状态估计 |
| 测距模块 | VL53L5CX 8×8 ToF，选配[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-overview) | 经 Qwiic 接另一条 I²C 总线，提供前方距离用于限速 |
| 音视频模组 | 200 万像素 1080P 摄像头、麦克风、双扬声器 8Ω/3W、补光灯，选配[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-overview) | 网页视频流、语音交互、环境感知 |
| 电源系统 | 8.4V 18650 电池组，容量大于 3500mAh，放电倍率大于 3C；XH2.54 接口，DC5521 充电器[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-specifications) | 综合续航约 1 小时 |
| 结构件 | V5 版本 3D 打印件，脚底与嘴部用 TPU 软料 | 支持行走模式与滑行模式，滑行需配无动力轮 |

这张表里最容易被低估的是执行器的反馈类型。15 个舵机全部为串口总线舵机，带磁编码反馈[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-overview)，这与普通 PWM 舵机有本质区别：磁编码让关节角度可读，因此策略的观测向量里可以包含真实关节位置，而不是只能依赖开环指令值。强化学习训练时的关节观测与真机关节反馈必须同源，否则仿真里学到的策略到了真机会因为观测分布偏移而失效。扭矩 12 kg·cm 是一个克制但合理的数值，对一台桌面级双足机器人，过大的扭矩意味着更重的机身与更高的电流尖峰，反而恶化平衡。

电源部分是整机最脆弱的一环。8.4V 18650 电池组要求容量大于 3500mAh、放电倍率大于 3C[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-specifications)，综合续航约 1 小时。这个续航数字背后是双足平台的固有矛盾：平衡控制需要持续的高频力矩修正，电流消耗远高于静态站立，因此续航不可能靠软件优化显著提升，只能靠电池容量与更换机制。

### 2.3 三仓库软件分层与网页控制台

软件侧拆成三个独立仓库，分别对应硬件层、运行时与训练端。机载运行时仓库负责在 Linux 端加载 ONNX 策略文件，以 50Hz 接收浏览器与手柄指令、IMU 数据和关节反馈，输出关节目标角度[xgorobot.com](https://www.xgorobot.com/duck.html)；训练仓库基于 mjlab 与 PPO 提供任务模板与导出脚本[GitHub](https://github.com/LuwuDynamics/xgoduck_rl)；硬件仓库收纳结构件与电子设计。这种"硬件、运行时、训练"三分法的好处是版本可以独立演进，代价是三者的接口约定必须严格对齐，尤其是观测向量的顺序与归一化参数，一旦错位就会表现为"模型能跑但动作全错"。

网页控制台是这个项目在易用性上做得最到位的一环。它不需要安装 App，通过浏览器访问设备 IP 的 9527 端口即可进行双摇杆遥控、舵机设置、零位校准、状态监控与前向避障开关控制[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-control)。把这个能力放在浏览器里而非原生 App，对开发者的实际价值是调试路径极短：改完固件重启设备，刷新页面就能验证，不需要重新打包分发。它也承担了标定入口的角色，后面第三章的所有标定动作都在这个页面完成。

AI 语音服务是 Linux 上的独立进程，负责处理唤醒词并连接云端账号，语音下达的动作指令受当前运动模式与标定状态约束[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-overview)。这句约束条件值得单独强调：语音指令不是无条件的动作触发器，它会先检查机器人当前处于什么模式、是否已完成标定。这是防误触的必要设计，因为语音识别的误唤醒率远高于按键，若不做状态门控，一句误识别就可能让正在行走的机器鸭执行起身或翻滚。

### 2.4 舵机总线拓扑与 ID 分配

15 个舵机通过单线半双工串口总线并联，依靠唯一 ID 寻址，这种拓扑的布线成本极低，但要求 ID 分配有严格规律，否则单个舵机故障时的定位会变得极其困难。

**表3：15 个舵机的 ID 分配**

| 部位 | ID 区间 | 数量 |
| :--- | :--- | :--- |
| 左腿 | 10–14 | 5 |
| 右腿 | 20–24 | 5 |
| 头颈与嘴部 | 30–34 | 5 |

其中 ID30 为颈部俯仰，ID34 为嘴部开合。这套编号规则的设计意图是让 ID 的高位对应身体部位，个位对应该部位内的关节序号，因此看到一个 ID 为 23 的舵机报错，立刻知道是右腿第 4 个关节，不需要翻接线图。

物理层上有一个精妙的细节：扩展板使用双路三态缓冲器（例如 74LVC2G241）实现 UART 双线到单线的收发切换，TX_Enable 引脚控制方向，默认下拉进入接收模式以避免冲突[oshwhub.com](https://oshwhub.com/li-chuang-kai-fa-ban/project_xyaqiktm)。这个默认下拉是关键，它保证在上电复位、MCU 引脚处于高阻态的瞬间，总线处于接收状态而不是驱动状态。若默认状态是驱动，上电瞬间多个器件同时往单线总线上推电平，会出现总线争用，轻则通信异常，重则损坏收发器。这种"默认安全"的设计思路，与后面标定流程里"必须先卸力再标定"是同一种工程哲学。

## 3. 开发路径：标定不是准备步骤，而是开发的一部分

XGO-Duck 的开发流程严格遵循"先标定后运动"的原则，舵机编号、关节中位校准与 IMU 标定是三个独立且不可跳过的步骤，任何一步缺失都会导致策略失效或硬件损坏。这三个步骤之所以不能合并，是因为它们修正的是三类完全不同的误差：编号修正的是逻辑寻址，中位校准修正的是机械装配偏差，IMU 标定修正的是传感器安装姿态偏差。三者叠加才构成一个"仿真与真机在同一坐标系里"的前提。

### 3.1 六步搭建标准流程

1. 核对套件与打印。清点物料，使用 V5 结构件打印 PLA 骨架，脚底与嘴部必须使用 TPU 软料。软硬搭配不是美观考虑，脚底承担落地冲击、嘴部承担碰撞缓冲，硬质材料在这两处会直接把冲击传到舵机齿轮上。
2. 开发板联网。通过网页或 AI 辅助方式完成 UNO Q 的系统安装、Wi-Fi 配置并获取 IP 地址。
3. 舵机编号与设置。逐个连接舵机至扩展板，在 Service Setup 页面扫描并修改 ID，设置 KP=5、KD=10，确认过流保护阈值为 2A[哔哩哔哩](https://www.bilibili.com/video/BV1Yhxk6GEwV)。
4. 整机装配与接线。按腿部到身体再到头部的顺序组装，注意 M2×6 沉头自攻螺丝与 M3×16 圆头机丝的使用区分，避免夹线。
5. 标定与第一次行走。依次执行 15 个舵机统一中位标定、ID30 颈部单独标定、IMU 标定、默认姿势检查、地面低速试走。
6. 绑定与验收。完成账号绑定，逐项测试声音、画面、ToF 测距及语音交互功能[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-overview)。

这六步里第 3 步和第 5 步是耗时大头，也是失败集中区。第 3 步的 KP=5、KD=10 与 2A 过流阈值[哔哩哔哩](https://www.bilibili.com/video/BV1Yhxk6GEwV) 是一组互相耦合的参数：KP 决定位置环的刚度，KD 决定阻尼，过流阈值则是安全底线。调高 KP 能让关节更"硬"，但堵转电流随之上升，2A 阈值会频繁触发保护；调低 KP 会让关节变"软"，双足支撑相会塌陷。官方给出的组合是经过验证的起点，不建议在首次装配时改动。

### 3.2 三类标定的技术要点

统一标定的操作前提是所有舵机卸力，需借助标定架或双手扶稳，按图示摆位后点击保存，摆位要求是双腿闭合、后掰贴躯干、头部下压合嘴[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-guide-07)。卸力这一步不可省，因为在舵机通电锁定的状态下强行掰动关节，等于用外力对抗位置环输出，电流会瞬间冲高。

IMU 标定必须在舵机完全卸力状态下进行，采样时保持页面在前台，程序会自动丢弃晃动样本，最多重试 10 次；陀螺仪零偏上限为 100°/s，超限需检查安装[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-guide-07)。这里有两个容易被忽略的设计细节：页面必须在前台，说明采样依赖浏览器的定时器精度，切到后台会被节流；零偏上限 100°/s 是一个异常判据，正常安装的 IMU 零偏远低于此，若超限说明传感器装歪了或根本没固定，此时继续标定只会把错误固化成基准。

故障排查的顺序被明确限定为：舵机 ID 与安装位置、螺丝干涉、重新统一标定、IMU 标定、KP 与 KD 参数[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-guide-07)。这个顺序是按"误差放大倍数"排的：ID 与安装位置错了，后面所有标定都是在错误基础上做修正，误差被逐级放大；而 KP 与 KD 排在最后，是因为它只影响动态响应，不影响静态基准。资料同时给出一条明确禁令：切勿直接进入行走来纠正异常姿态[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-guide-07)。这条禁令针对的是一种典型的新手行为，看到机器鸭走歪就反复试走并手动掰正，结果是把机械偏差与策略输出混在一起，再也分不清问题出在哪一层。

### 3.3 EasyDuck：社区复刻的三处关键替换

EasyDuck 方案针对 Arduino UNO Q 缺货或成本问题而生，硬件上做了三处替换：主控换为泰山派 1M（RK3566），IMU 换为 LSM6DSV16X（支持内置 SFLP 姿态融合），舵机兼容 HD-1910-C001，整机成本可控制在 1,500 元左右[oshwhub.com](https://oshwhub.com/li-chuang-kai-fa-ban/project_xyaqiktm)。

三处替换的技术含义各不相同。主控替换改变的是通信架构，泰山派直接通过串口和 I²C 连接外设，不需要 UNO Q 的 Bridge 机制[oshwhub.com](https://oshwhub.com/li-chuang-kai-fa-ban/project_xyaqiktm)，这简化了链路但也移除了官方运行时的抽象层，意味着运行时代码需要适配。IMU 替换改变的是姿态解算的落点，LSM6DSV16X 内置 SFLP 姿态融合，把四元数解算从 MCU 搬到了传感器内部，好处是减轻 STM32 负担，风险是融合参数不再由你控制，与官方 IMU 的噪声特性不一致时，训练时的观测归一化需要重做。舵机兼容性替换看似最无害，实际影响最大：资料明确指出训练模型已针对自身结构和飞特舵机做了专属适配，更换舵机型号会导致原有策略失效，必须重新建模训练[aiddithome.com](https://www.aiddithome.com/p/d5c4056bea4c2.html)。因此用 EasyDuck 复刻时直接复用 XGO-Duck 的训练模型[oshwhub.com](https://oshwhub.com/li-chuang-kai-fa-ban/project_xyaqiktm) 这件事，在舵机型号一致的前提下成立，型号一换就要重新训练。

## 4. 进阶玩法：从预训练策略到自定义任务

XGO-Duck 的真正潜力在于其开放的强化学习训练栈。官方提供的预训练策略仅覆盖基础场景，开发者可通过自定义奖励函数和任务模板，训练出适应特定地形或动作的新策略。这句话点明了这个平台的价值分层：买硬件买到的是执行器与结构，真正的能力上限由训练栈决定。

### 4.1 mjlab 训练栈与任务模板

训练仓库基于 mjlab（MuJoCo Warp）与 PPO 算法，任务模板均针对 XGO-Duck 的 MJCF 模型与 HLS1910 执行器做了适配[GitHub](https://github.com/LuwuDynamics/xgoduck_rl)。选择 MuJoCo Warp 作为仿真后端是一个有意味的技术决策：MuJoCo 的接触模型精度在腿足机器人领域被广泛验证，Warp 则提供了 GPU 加速，两者结合让单机也能跑起数千环境的并行采样。

**表4：已注册的训练任务模板**

| 任务名称 | 地形 | 实验目录 | 运行端接入状态 |
| :--- | :--- | :--- | :--- |
| Mjlab-Velocity-Flat-XgoDuck | 平面 | xgoduck_velocity | 已接入 |
| Mjlab-Velocity-Rough-XgoDuck | 粗糙 | xgoduck_velocity | 未标注 |
| Mjlab-StandUp-Flat-XgoDuck | 平面 | xgoduck_standup | 已接入 |
| Mjlab-StandUp-Rough-XgoDuck | 粗糙 | xgoduck_standup | 未标注 |
| Mjlab-RollerStandUp-Flat-XgoDuck | 平面 | xgoduck_roller_standup | 未标注 |
| Mjlab-GroundPick-Flat-XgoDuck | 平面 | xgoduck_ground_pick | 已接入 |
| Mjlab-GroundPick-Rough-XgoDuck | 粗糙 | xgoduck_ground_pick | 未标注 |
| Mjlab-SitStand-Flat/Rough-XgoDuck | 平面与粗糙 | xgoduck_sitstand | 未接入 |
| Mjlab-BallKick-Flat-XgoDuck | 平面 | xgoduck_ball_kick_right | 未接入 |
| Mjlab-BallKick-Left-Flat-XgoDuck | 平面 | xgoduck_ball_kick_left | 未接入 |
| Mjlab-Roulade-Flat-XgoDuck | 平面 | xgoduck_roulade | 未接入 |
| Mjlab-Velocity-Swizzle-XgoDuck | 平面 | xgoduck_velocity_swizzle | 未接入 |

这张表透露了任务设计的三个层次。速度类任务（Velocity）是基础运动能力，分为平地与崎岖两种地形，另有 Swizzle 变体做混合扰动行走。起身类任务（StandUp、RollerStandUp）解决的是失败恢复，这是双足平台的刚需，因为双足摔倒的概率远高于四足，没有自恢复能力的平台在实验中会不断被打断。操作类任务（GroundPick、BallKick）与特技类任务（Roulade 前滚翻、SitStand 坐站切换）是能力展示，价值在于证明这套训练栈能覆盖非行走的复杂动作序列。

"运行端接入状态"这一列比任务名称更有决策价值。Velocity、StandUp、GroundPick 三类的平面版本已接入运行端，意味着训练完能直接在真机跑通；而 SitStand、BallKick、Roulade 与 Swizzle 标注为未接入，说明这些策略训练出来了，但官方运行时还没有为它们准备加载与切换逻辑。想玩这些动作，需要自己改运行时，这是从"用平台"跨到"改平台"的分界点。

### 4.2 从训练到真机的五步流程

1. 环境准备。需要 NVIDIA CUDA GPU、Python 3.12 与 uv 工具链；ARM 设备首次同步需设置 UV_HTTP_TIMEOUT=600[GitHub](https://github.com/LuwuDynamics/xgoduck_rl)。这个超时设置是实现细节，但它暴露了一个真实痛点：在 ARM 设备上首次拉取依赖会因编译耗时而超时，这不是网络问题而是本地构建时间问题。
2. 启动训练。执行 uv run train 并指定任务名，环境并行数设为 4096，日志与 checkpoint 保存在 logs/rsl_rl/ 下对应实验目录[GitHub](https://github.com/LuwuDynamics/xgoduck_rl)。4096 这个并行数说明训练规模被设计成单卡可承受，对个人开发者是友好信号。
3. 仿真预览。使用 uv run play 加载最新模型验证效果，可通过参数指定 checkpoint 文件[GitHub](https://github.com/LuwuDynamics/xgoduck_rl)。这一步不能跳过，它用极低成本筛掉明显失败的训练，避免把有问题的模型部署到真机再排查。
4. ONNX 导出。必须使用官方脚本 scripts/export.py，该脚本会把观测归一化参数固化到 ONNX 图中，手动转换会导致真机推理失败[GitHub](https://github.com/LuwuDynamics/xgoduck_rl)。这是整条链路上最容易致命的陷阱，原因在下一节展开。
5. 真机部署。把导出的 ONNX 文件放入 UNO Q 的 Linux 端指定目录，重启运行时即可加载新策略[xgorobot.com](https://www.xgorobot.com/duck.html)。

第 4 步的归一化问题是 Sim-to-Real 的经典坑。强化学习训练时，观测向量通常按训练集的均值与方差做归一化，这些统计量保存在训练配置里而非模型权重里。若手工用通用工具做 ONNX 转换，模型只带走了网络权重，归一化参数丢失，真机推理时输入的观测量级与训练时相差数倍，策略输出会完全失序。官方脚本把这些参数"固化进图"，等于把归一化变成模型的一部分，从而保证仿真与真机的输入分布一致。理解这一点之后，"必须用官方脚本"就不再是一条需要盲从的规定，而是一条可以自己验证的工程约束。

### 4.3 Sim-to-Real 鸿沟的真实成本

资料给出了一条最该被提前告知的警告：训练模型已针对自身结构和飞特舵机做了专属适配，更换舵机型号、修改腿部重量或调整关节结构后，原有策略将失效，必须重新建模训练[aiddithome.com](https://www.aiddithome.com/p/d5c4056bea4c2.html)。这句话的技术含量在于它列出了三类触发条件，而这三类覆盖了几乎所有硬件改造意图。

换舵机型号改变的是执行器的力矩曲线与响应延迟，策略在训练时学到的"给这个角度指令、关节会在这么多毫秒后到达"这条隐式模型失效。改腿部重量改变的是动力学参数中的质量分布与转动惯量，这会直接改变维持平衡所需的力矩，策略学到的前馈项全部偏掉。改关节结构改变的是运动学链，连观测向量的语义都变了。三者之中，只有重量微调可能通过域随机化勉强容忍，其余两类在工程上等同于重做。

这条警告的实际含义是：把 XGO-Duck 当作"可自由改造的硬件平台"是一种误读。它的可改造性在软件层，硬件层的任何改动都要以重新训练为代价。反过来说，这也给了一个正向指引：若想验证新的结构设想，正确做法是在 MJCF 模型里先改，仿真验证通过后再动真机，而不是先焊再试。

### 4.4 零门槛体验与扩展边界

对还没有硬件但想理解这套系统的人，陆吾智能提供了基于 MuJoCo 的在线模拟器 sim.luwudynamics.ai，无需本地 GPU 即可在浏览器中体验强化学习控制与跌倒恢复[uc.cn](https://mparticle.uc.cn/video.html?xss_item_id=15011069154318314988)。这个入口的价值常被低估：它让"策略长什么样、为什么摔倒后能自己起来"变成可视化经验，而不是论文里的曲线。在决定是否购买硬件之前，用模拟器建立直觉是最低成本的前置调研。

硬件扩展的边界相对清晰。基础套件预留了音频接口与 Qwiic I²C 接口，可自行加装 VL53L5CX ToF 模块实现前向速度限制，但不支持自主导航或悬崖检测。这两个"不支持"值得分开理解：自主导航需要定位与建图，缺的是算法与算力，不是接口；悬崖检测在原理上只需要一个向下的测距，硬件上可行，但官方运行时没有为它预留控制逻辑与安全策略，因此加装了模块也不会自动获得这个能力。这提示了一个通用的扩展判断方法：接口存在不等于能力存在，能力需要运行时配合。

## 5. 风险与合规：三个容易被忽略的边界

### 5.1 硬件层面的三项硬约束

电池是第一项。双足平衡会产生剧烈电流尖峰，必须使用放电倍率大于等于 3C 的高倍率 18650 电芯，普通电池可能导致欠压保护或损坏舵机[aiddithome.com](https://www.aiddithome.com/p/95a9d4363d99b.html)。这里的因果链很短但后果很重：平衡控制的高频力矩修正让电流呈脉冲式波动，普通电芯的内阻较大，脉冲负载下电压跌落会先触发保护板断电，瞬间失去支撑的双足机器人会直接摔倒；若保护板响应慢，跌落电压叠加堵转电流，舵机线圈过热的风险随之上升。

过流保护是第二项。网页端提供过流保护设置，建议阈值设为 2A 以防止堵转烧毁[哔哩哔哩](https://www.bilibili.com/video/BV1Yhxk6GEwV)。2A 这个数值与 HD1910M 的 12 kg·cm 扭矩是匹配的：正常行走时电流远低于此，一旦堵转（例如脚被卡住）电流会迅速冲高，2A 的阈值能在齿轮损坏前切断输出。

散热是第三项。长时间运行后应暂停检查舵机温度。这条建议朴素但必要，因为 15 个舵机密集布置在狭小的躯干与腿部空间内，热量没有有效散逸路径，温升会持续累积，而舵机的扭矩输出随温度上升而衰减，表现为"跑久了腿变软"，若继续运行则进入热保护。

### 5.2 许可证的三段差异

这个项目的许可证不是单一协议，而是按仓库分别声明的，这是二次开发前必须核对的合规点。

**表5：三个仓库的许可证差异**

| 对象 | 许可证 | 使用限制 |
| :--- | :--- | :--- |
| 训练代码 | Apache 2.0 | 可用于商业项目，需保留声明 |
| 运行时仓库与 ONNX 策略 | 尚未声明统一许可证 | 状态不明，二次分发前需向官方确认 |
| 3D 模型 | CC BY-SA-NC | 仅限非商业用途 |

这个结构里最需要警惕的是第二行：运行时仓库与 ONNX 策略未声明统一许可证，意味着"能不能商用、能不能再分发"在法律上处于未定状态，而不是"默认可以"。很多开发者会默认认为开源项目的运行时也是宽松许可，这里恰恰不是。第三行的 CC BY-SA-NC 限制最直接：3D 模型仅限非商业用途，若想把机器鸭做成产品外壳，需要另行获得授权。Apache 2.0 覆盖的训练代码反而是三段中最宽松的一段。

## 6. 选型判断与行动建议

### 6.1 三类用户的分岔选择

算法研究者应当直接选官方套件，理由是训练栈与运行时的接口由官方维护，ONNX 导出脚本的归一化固化逻辑只在官方链路下被验证过。省下的 800 余元差价（2,328 元与 1,500 元之差）在遇到"模型能跑但动作全错"这类问题时，会以数天的排查时间还回去。

预算敏感的复刻者可以走 EasyDuck，但要把三处替换的代价算进去：主控换成泰山派意味着自建通信层，IMU 换成 LSM6DSV16X 意味着姿态融合参数不由自己掌控，舵机型号一旦偏离 HD-1910 系列，训练模型必须重训。EasyDuck 适合已经理解这套系统、只是想把成本压到 1,500 元左右的人，不适合作为第一次接触的平台。

教育场景则要先接受一个事实：这台机器鸭出厂不具备视觉识别与自主导航[xgorobot.com](https://www.xgorobot.com/duck.html)，15 个舵机的编号、装配与校准需要自行完成[xgorobot.com](https://www.xgorobot.com/duck.html)。若教学目标是"让学生理解强化学习如何变成真实运动"，这套流程恰好是课程内容；若教学目标是"演示一台会走路的机器人"，则会陷入漫长的装配与标定。

### 6.2 行动清单

第一步，用模拟器建立直觉。在 sim.luwudynamics.ai 上体验强化学习控制与跌倒恢复[uc.cn](https://mparticle.uc.cn/video.html?xss_item_id=15011069154318314988)，确认自己对"策略控制"这件事的兴趣是否真实存在。判断标准是能否说出策略在什么情况下会失败。

第二步，硬件定型与装配。按六步流程执行，重点是把第 3 步的 KP=5、KD=10 与 2A 过流阈值[哔哩哔哩](https://www.bilibili.com/video/BV1Yhxk6GEwV) 设为基线，不擅自改动。判断标准是能在地面低速走直线，且起身动作不触发过流保护。

第三步，完成三类标定。统一标定、ID30 颈部单独标定、IMU 标定依次执行，IMU 标定时保持页面在前台并静置，确认零偏未超 100°/s[xgorobot.com](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-guide-07)。这一步不通过就不要进入训练，否则后面所有实验的基线都是错的。

第四步，跑通一次完整的训练与部署闭环。选 Mjlab-Velocity-Flat-XgoDuck 这个已接入运行端的任务，用 4096 环境并行训练，仿真预览通过后用官方脚本导出 ONNX，放入 UNO Q 指定目录重启运行时[GitHub](https://github.com/LuwuDynamics/xgoduck_rl)。这一步的产出不是更好的步态，而是你对整条链路的掌控感。

第五步，在已接入运行端的任务之外找增量。三个已接入的方向是速度、起身、地面拾取；未接入的坐站切换、踢球、前滚翻需要自己改运行时才能加载。想做出别人没有的东西，改造运行时是绕不开的一步，而这也正是这个平台把源码开出来的意义。

最后给一个判断。XGO-Duck 不是一台性能强悍的双足机器人，1 小时续航、12 kg·cm 扭矩、不支持自主导航，任何一项放在商业双足产品面前都不突出。它的价值在于把双足强化学习的完整闭环压缩到了一个能放在桌面上、能在一张显卡上训练、能用浏览器调试的尺度。对想做具身智能但又不想被硬件工程拖住的人，这个尺度的意义大于参数。但如果你的目标是做一台能自己认路、能识别人脸的机器鸭，那需要的是另一套硬件架构，这台机器在设计上就没打算做那件事。

## 核心参考文献

· [LuwuDynamics/xgoduck_rl](https://github.com/LuwuDynamics/xgoduck_rl)  
· [XGO-Duck 产品概述 - 陆吾Wiki](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-overview)  
· [微型双足机器人 - EasyDuck - 立…](https://oshwhub.com/li-chuang-kai-fa-ban/project_xyaqiktm)  
· [XGO-Duck 双足机器鸭｜整机套件开…](https://www.xgorobot.com/duck.html)  
· [整机规格· XGO-Duck - 陆吾Wiki](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-specifications)  
· [05 · 标定与第一次行走· XGO-Duck…](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-guide-07)  
· [XGO-Duck机器鸭是什么——能训练吗…](https://www.aiddithome.com/p/d5c4056bea4c2.html)  
· [做了个机器鸭，快来复刻！ - 立创…](https://www.szlcsc.com/info/16887.html)  
· [开机、行走与动作· XGO-Duck - Wi…](https://wiki.xgorobot.com/xgo/kb/xgo-duck/duck-control)  
· [低价复刻 Microduck 教程｜XGO-Du…](https://www.bilibili.com/video/BV1Yhxk6GEwV)  
· [微型双足机器人 - EasyDuck - 立…](https://oshwhub.com/li-chuang-kai-fa-ban/project_xyaqiktm?jlc_vid=QwVYBVZSQgJYVwIDRFJfAVFVQgVXUgUCQ1gNVVNfTwcxVlNfQ1RZUl1RRFlXVjtWKAkaExQVTU5BCBcOAAkbBUoFGAw=&jspm=hub.hm.tj.gf1)  
· [MuJoCo中运行和导出ONNX模型原创](https://blog.csdn.net/suny8088/article/details/164399074)  
· [零门槛！浏览器直接玩机器人强化…](https://mparticle.uc.cn/video.html?xss_item_id=15011069154318314988)  
· [Microduck 机器鸭国内购买全攻略…](https://www.aiddithome.com/p/95a9d4363d99b.html)  
