---
name: bill-manager
description: 创建和维护本地账单管理工作簿（.billbook）及其标准月度 CSV 数据。当 Codex 需要为账单仪表盘初始化 .billbook 文件、把自然语言账单说明或外部账单流水批量导入指定账单工作簿、按交易日期写入 YYYY-MM.csv、更新 .billbook 中的 csvFiles 清单、或让 VS Code 账单插件可打开这些账单数据时使用。
---

# 账单管理

## 工作流程

当用户要求创建账单管理文件、添加账单记录，或为 VS Code 账单插件准备数据时，使用此技能。

1. 明确 `.billbook` 路径；如果用户未指定，默认在当前项目创建 `bills.billbook`。
2. 添加记录前，将用户自然语言解析为结构化记录。必须由 AI 结合交易对方、商品、备注、支付场景和用户原话为每一条记录选择分类；如果年份、日期、金额、交易对方、分类或收支方向不明确，写入前先问一个简洁问题。
3. 按 `references/billbook-rules.md` 规范化字段、分类候选、日期和路径。
4. 使用 `scripts/bill-manager.mjs` 创建/更新 `.billbook`、追加单条记录或批量导入记录。不要创建一次性导入脚本（例如 `scripts/import-*.py`、`import-*.js`）；用户要求预览时添加 `--dry-run`。
5. 报告 `.billbook` 文件、目标 CSV 文件、记录是新增还是因重复跳过，以及 `.billbook` 清单是否更新。

## .billbook 格式

`.billbook` 文件必须是 JSON：

```json
{
  "version": 1,
  "csvFiles": [
    "./data/2026-01.csv"
  ]
}
```

相对 CSV 路径以 `.billbook` 所在目录为基准。脚本会把同目录或子目录内的绝对路径归一化为相对路径。

## 创建或更新账单工作簿

从项目根目录运行：

```bash
node ./skills/bill-manager/scripts/bill-manager.mjs init --billbook ./bills.billbook --csv ./data/2026-01.csv
```

可以传入多个 `--csv`。已有路径会去重保留。

## 新增账单记录

向 `--record` 传入 JSON 对象：

```bash
node ./skills/bill-manager/scripts/bill-manager.mjs add-record --billbook ./bills.billbook --record '{"transactionTime":"2026/4/15 00:00:00","counterparty":"房东","category":"房租","item":"4月房租","paymentMethod":"微信支付","direction":"支出","amount":2300}'
```

默认写入 `.billbook` 同级目录下的 `data/YYYY-MM.csv`。如需指定数据目录，传入 `--data-dir ./records`；相对路径仍以 `.billbook` 所在目录为基准。

`category` / `交易类型` 必须在调用脚本前由 AI 判断并写入记录 JSON；脚本只校验分类是否属于允许值，不按关键词或固定规则自动分类。

## 批量导入账单记录

导入微信、支付宝、银行等账单流水时，不要生成新的导入脚本。先把流水解析为记录 JSON 数组，再调用内置脚本：

```bash
node ./skills/bill-manager/scripts/bill-manager.mjs import-records --billbook ./bills.billbook --records-file ./records.json
```

也可以直接传入 JSON 数组：

```bash
node ./skills/bill-manager/scripts/bill-manager.mjs import-records --billbook ./bills.billbook --records '[{"transactionTime":"2026/5/1 12:00:00","counterparty":"商户","category":"餐饮","paymentMethod":"微信支付","direction":"支出","amount":28.5}]'
```

批量导入仍由脚本负责写入月度 CSV、生成带支付方式前缀的 `交易单号`、跳过重复记录并更新 `.billbook` 的 `csvFiles` 清单。

## 记录 JSON

最小输入：

```json
{
  "transactionTime": "2026/4/15 00:00:00",
  "counterparty": "房东",
  "category": "房租",
  "paymentMethod": "微信支付",
  "amount": 2300
}
```

常用字段：

- `transactionTime` 或 `交易时间`
- `counterparty` 或 `交易对方`
- `category` 或 `交易类型`
- `item` 或 `商品`
- `remark` 或 `备注`
- `paymentMethod` 或 `支付方式`
- `direction` 或 `收入/支出`
- `amount` 或 `金额(元)`

## 输出结构

CSV 始终写入以下列：

`交易单号`, `交易对方`, `交易时间`, `交易渠道`, `交易类型`, `创建时间`, `商品`, `备注`, `当前状态`, `支付方式`, `收入/支出`, `金额(元)`

新文件使用带 BOM 的 UTF-8。自动生成的 `交易单号` 按支付方式加前缀：微信支付为 `wx-<sha1 digest>`，支付宝为 `zfb-<sha1 digest>`，其他支付方式为 `qt-<sha1 digest>`；重复执行同一记录会被跳过。
