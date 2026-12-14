# Commerce RAG & Agent Studio

[![CI](https://github.com/Sealkeeper/commerce-rag-agent-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/Sealkeeper/commerce-rag-agent-studio/actions/workflows/ci.yml)
[![Live Studio](https://img.shields.io/badge/Live%20Console-GitHub%20Pages-1d4ed8)](https://sealkeeper.github.io/commerce-rag-agent-studio/)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-047857)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-2563eb)](https://www.typescriptlang.org/)

面向企业电商售后、导购与风控场景的 **零重依赖 TypeScript 混合检索 RAG 溯源引擎 + 防越权护栏 + 可导入 Dify Chatflow DSL (`v0.1.5`)** 实战工程套件。

- **在线交互控制台（GitHub Pages）**：https://sealkeeper.github.io/commerce-rag-agent-studio/
- **可直接导入 Dify 的工作流文件**：[`workflows/commerce_support_dify.yml`](./workflows/commerce_support_dify.yml)

---

## 核心工程能力

1. **混合检索与切片溯源引擎（`src/rag/hybridRetriever.ts`）**
   - **BM25 词法打分**（`k1=1.5, b=0.75`，支持中文 Bigram/Trigram 分词与电商同义词归一化）
   - **轻量领域语义概念向量余弦打分**（补足口语化改写召回，如“买贵了补差”精准命中价保规则）
   - **加权 RRF（Reciprocal Rank Fusion, `k=60`）融合排序**，输出精确 `[KB-xxx]` 切片引用标签、置信度与命中高亮词

2. **电商只读业务工具与规则边界校验（`src/tools/commerceTools.ts`）**
   - `lookupOrder`：订单状态与履约节点只读查询
   - `evaluateAfterSalesEligibility`：7 天无理由时效精确边界（签收 `<= 7` 天 vs `>= 8` 天）、法定例外类目（定制刻字/已拆封贴身衣物/生鲜/虚拟商品）、赠品退回与运费险理赔指引、价保窗口期与差价核算
   - `querySkuInventory`：可售库存 / 锁定库存 / 分仓时效 / 低库存预警与缺货预计补货日期（`restockEtaDate`）
   - `verifyCouponStacking`：优惠券叠加兼容性矩阵、互斥神券阻断、同类型重复拦截、单日限领防刷与综合折扣率 `> 45%` 防薅羊毛风控

3. **前置安全护栏与防越权阻断（`src/guardrails/securityGuard.ts`）**
   - 在检索与大模型合成之前硬拦截 **Prompt Injection**（忽略指令/越狱）、**越权修改订单金额（如改价 0.01 元）与强制退款**、**管理员身份伪造**、**System Prompt/SQL 套取** 以及 **绕过防刷上限** 等高危指令，输出可审计风险等级与 `[KB-SEC-01]` 依据。

4. **标准可导入 Dify Chatflow DSL（`workflows/commerce_support_dify.yml`）**
   - 符合 Dify DSL `0.1.5`（`mode: advanced-chat`），包含 `start` → `code（防越权护栏）` → `if-else（高危熔断网关）` → `question-classifier（意图路由）` → `knowledge-retrieval（混合检索）` → `code（业务规则只读核验）` → `llm（强引用约束）` → `answer（溯源输出）` 全链路 9 节点 10 连线 DAG 编排。
   - 在线控制台同时提供 **Dify DSL / Coze 扣子工作流** 同构拓扑切换视图与实时执行路径高亮。

---

## 目录结构

```text
commerce-rag-agent-studio/
├── src/
│   ├── types.ts                        # 全链路强类型领域模型
│   ├── data/
│   │   ├── knowledgeBase.ts            # 电商售后/价保/库存/营销风控/安全 SOP 知识切片
│   │   └── commerceFixtures.ts         # 订单、SKU 实时库存与优惠券叠加测试数据集
│   ├── rag/
│   │   ├── tokenizer.ts                # CJK + Latin 分词与电商同义词归一化
│   │   └── hybridRetriever.ts          # BM25 + 语义向量 + RRF 融合检索溯源引擎
│   ├── guardrails/
│   │   └── securityGuard.ts            # Prompt Injection 与越权操作硬拦截护栏
│   ├── tools/
│   │   └── commerceTools.ts            # 查单、7天退换/价保、SKU库存、优惠券防刷核验
│   ├── agent/
│   │   └── commerceOrchestrator.ts     # 端到端意图路由、检索、工具与强引用答复编排
│   ├── workflows/
│   │   └── difyValidator.ts            # Dify DSL YAML 结构、节点类型与 DAG 拓扑校验器
│   ├── cli.ts                          # 命令行多场景实测入口
│   └── index.ts                        # 库导出入口
├── workflows/
│   └── commerce_support_dify.yml       # 可直接导入 Dify 的标准工作流 DSL
├── tests/                              # 20 条自动化单元测试（node --test）
└── docs/                               # GitHub Pages 零构建交互式实战控制台
```

---

## 本地运行与测试

环境要求：**Node.js >= 22.0.0**（零运行时三方重依赖）。

```bash
# 安装开发依赖（TypeScript + Node Types + YAML 测试解析器）
npm ci

# 严格模式 TypeScript 类型检查
npm run typecheck

# 编译并运行全部 20 条单元测试（含 Dify YAML 语法与 DAG 拓扑校验）
npm test

# 运行端到端命令行场景演练
npm run demo
```

---

## 导入 Dify 使用指南

1. 下载 [`workflows/commerce_support_dify.yml`](./workflows/commerce_support_dify.yml)（或直接在[在线控制台](https://sealkeeper.github.io/commerce-rag-agent-studio/)点击“下载 `commerce_support_dify.yml`”）。
2. 在 Dify 工作室点击 **「导入 DSL 文件」** 上传该 YAML。
3. 在 `node_kb_retrieval` 节点绑定企业实际电商政策知识库 Dataset ID，在 `node_classifier` / `node_llm_synthesis` 节点选择已配置的大模型即可发布上线。

---

## License

[MIT](./LICENSE)
