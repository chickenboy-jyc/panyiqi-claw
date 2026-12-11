# 潘一琪 CLAW · Agent Kernel

> **把「能不能动手、算不算完成」从提示词搬进确定性代码。**
> 可运行 · 35/35 tests · 4/4 gates · Node 20/22 CI · 零依赖 · MIT

从生产 Agent 里抽出的可运行内核，三层：**基准冻结** / **确定性意图门 + 验收清单** / **门禁链**。
不含 Electron、DSH、数据库，也**不含任何业务数据、API Key、服务器地址**。

---

## 二十秒看懂

```bash
$ npm test
# 35 pass / 0 fail  (虎式状态机 + 门禁工具)

$ npm run gates
# passed: 4  failed: 0  incomplete: 0

$ npm run demo
# 新任务 → 只生成 pending 摘要，不执行
# 用户回"可以" → 冻结基准 → Do → 机器门禁 → Check
# Do 残缺 → blocked / incomplete
# Check 发现严重漂移 → blocked / severe_drift
```

---

## 为什么不是「一个 Agent 一把梭」

小模型单次输出不稳定：漏字段、偷偷加需求、把没验证的说成已验证。
与其要求「一次做对」，不如拆成三个**权责隔离**的轮子：

```
用户
  ↓
Pro（唯一对用户说话）
  ├─ 咨询 / 闲聊 → 直接回答
  └─ 真任务 → 需求摘要（硬规约 + 软期望）→ 等用户确认
                                    ↓ 人确认（最终决策）
                            冻结基准（versionId 锁定 + confirmedBy）
                                    ↓
                        Flash-Do（只按基准产出）
                                    ↓
                        机器门禁（能机器判的先判）
                                    ↓
                        Flash-Check（只读基准 + Do 输出）
            无/轻微漂移 → 交付
            严重漂移    → 阻断
            Do 残缺     → 阻断
```

| 轮子 | 能做什么 | 不能做什么 |
|---|---|---|
| **Pro** | 对齐需求、写摘要、生成硬/软基准 | 不执行、不写文件、不能替用户拍板 |
| **Flash-Do** | 按冻结基准产出 | 不改基准、不加基准未写的功能 |
| **Flash-Check** | 先判残缺，再做漂移差分 | 不改文件、不重新设计、不替 Do 补做 |

**关键不是「多调几次模型」，而是基准在 Do 之前冻结。**
Pro 把可核验的约束写成 `hard`，把风格偏好写成 `soft`；用户确认后，Do 和 Check 都只读这份快照。
Do 想偷偷加功能，Check 能对照 `hard.forbidden` 抓出来；Check 想放水，机器门禁已经先把能机器判的判了。

**最重要一条：Pro 是参谋，不是老板。** 没有 `confirmedBy`（人）就没有 baseline；没有 baseline，Do 不启动。

---

## 为什么门禁要单独做

门禁不是「多写几个 assert」。它要解决三个具体问题：

1. **「跑挂了」和「跑出真失败」必须分开** —— 两者都退出 1，外面就分不清该改产品还是修门禁。所以有退出码 **99（读数不完整）**。
2. **「没跑到汇总行」不能算通过** —— 99 就是这个意思。
3. **门禁自己也会退化成摆设** —— 所以要有反控（变异必须变红）、棘轮（只许降不许升）、孤儿扫描（声明了 assert 但没进链）。

```bash
npm run gates   # 跑 examples/chain.txt，给出 passed / failed / incomplete 三档读数
```

---

## 可复现的两个案例

- **AI 客服换说法就掉知识库**：问题不在模型，在召回层只做字面匹配。
  `node examples/ai-cs-paraphrase/gate.mjs` —— 同一批 12 条问法、同一份知识库、不调模型：
  naive 检索命中 **8/12**，归一化检索命中 **12/12**。
- **租户隔离漏洞定位**：先列攻击面、构造两个租户的最小请求、做差分，拿到机器证据再修；
  修完把请求写进门禁链，去掉校验就必须变红。
  `node examples/tenant-isolation/gate.mjs`

---

## 快速开始

```bash
npm test              # 虎式状态机 + 门禁工具
npm run demo          # 离线 demo：不联网、不调模型
npm run gates         # 门禁链
npm run mirror-check  # 与上游 agent-intent-gate 比对行为（0/1/99）
```

## 接入真实模型

`runTigerTurn` 不绑定供应商，注入三个函数即可：`model`（的 pro / check 两角色）、`runDo`（执行器）、`machineGate`（可选机器检查）。

`result.kind` 只有四种：`answer` / `proposal` / `delivered` / `blocked`。
`blocked` 一定带 `reason` 和 `issues`，**不把「没做完」包装成「完成」**。

---

## 设计原则

1. **先冻结，再执行**：没有 `baseline.versionId` 就不跑 Do。
2. **机器能判的不交给模型判**：类型、文件存在性、依赖、数量上限先走机器门禁。
3. **Check 只读**：看不到 Do 的对话和缓存，只看基准、机器汇总、Do 产物。
4. **三态裁决**：`delivered` / `blocked` / `error`；没有「基本可以」。
5. **没有证据 ≠ 通过**：门禁崩溃/提前退出是 99，不是 0；`markDone()` 不是证据。
6. **确认必须是人**：没有 `userId` 就不能冻结；Pro 自己的输出永远不会成为 `confirmedBy`。

---

## 已知边界

- 证据链只到 `artifacts` + `acceptance`；`artifactCustody` / `runtimeEvidence` / `evidenceQuality` 未完整回迁。
- 意图门已补回，但**不含** Electron 主进程 / 渲染层、DSH / 工具协议 / MCP 桥、业务数据库与更新服务。
- `machineGate` 只保留接口和一个 mock；生产实现接真实编译、类型检查、文件系统检查。
- 强项是「已知问题、需要确定性修复、必须防回归」的最后一公里，不是整体碾压通用基建。

### 意图门是 vendored 副本，不是依赖

`src/tiger/intent-gate.js` 是 [`agent-intent-gate`](https://github.com/chickenboy-jyc/agent-intent-gate) 的**复制**（上游 CommonJS，本包 ESM，为单人项目发双格式包不划算）。

**副本可以存在，静默漂移不行。** `npm run mirror-check` 用 40 条探针把两份实现跑一遍，比对 `mode` / `reason` / 每个技能的门禁结论 / 交付授权，任何一条不一致就红。

```bash
npm run mirror-check   # 0 = 一致；1 = 漂移；99 = 上游缺失（不是通过）
```

CI 里有独立的 `mirror-drift` job：会把上游仓库 checkout 到同级目录再比。**退出码 99 也算失败——「没跑到」从来不算「通过」。**

上游现在的对抗用例集在 `agent-intent-gate/test/adversarial.test.js`，五个 fail-open 洞（否定句被当授权、两道门打架、兜底 fail-open、文档与代码不一致、镜像漂移）都已修完并转成常驻守卫。

## 相关仓库

- [agent-intent-gate](https://github.com/chickenboy-jyc/agent-intent-gate) —— 从 `intentGate.js` 抽出的最小判据（**兄弟，不是父子**）
- [douya-claw](https://github.com/chickenboy-jyc/douya-claw) —— 上一代完整 Electron Agent 源码快照

## License

MIT
