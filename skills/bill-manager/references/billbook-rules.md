# Billbook Rules

## File Format

`.billbook` is a JSON file:

```json
{
  "version": 1,
  "csvFiles": [
    "./data/2026-01.csv"
  ]
}
```

- `version` must be `1`.
- `csvFiles` must be an array of strings.
- Relative CSV paths resolve from the `.billbook` file directory.
- Keep paths stable and relative when the CSV file is inside the `.billbook` directory tree.

## Execution

- Use `scripts/bill-manager.mjs` for all writes to `.billbook` and monthly CSV files.
- Do not create one-off import scripts for bill imports. Convert source bills to record JSON data, then call `import-records`.

## CSV Columns

Write columns in this exact order:

`交易单号`, `交易对方`, `交易时间`, `交易渠道`, `交易类型`, `创建时间`, `商品`, `备注`, `当前状态`, `支付方式`, `收入/支出`, `金额(元)`

## Defaults

- `交易渠道`: `其他`
- `创建时间`: same as `交易时间` unless explicitly provided
- `当前状态`: `手动记录`
- `支付方式`: `手动记录` unless the user says WeChat, Alipay, bank card, cash, etc.
- `收入/支出`: infer from wording; default to `支出` for paid/spent/bought/缴纳, `收入` for received/salary/bonus/refund income.
- `金额(元)`: keep two decimal places.

## Transaction IDs

- Generated or normalized `交易单号` must be prefixed by payment method.
- WeChat / 微信支付: `wx-`
- Alipay / 支付宝: `zfb-`
- Other methods: `qt-`
- Include payment method in the generated digest input so otherwise similar records from different channels do not share the same order number.

## Date Rules

- Route the output file by transaction date month: `data/YYYY-MM.csv` by default.
- Interpret `26 年` as `2026 年`.
- If a date has no time, use `00:00:00`.
- If the user gives only a month/day and the current year is available from context, use the current year.
- Ask before writing if the year cannot be inferred safely.

## Category Selection

Allowed categories:

`餐饮`, `发红包`, `服饰`, `服务`, `工资`, `购物`, `奖金`, `交通`, `教育`, `酒店`, `旅行`, `其他`, `生活缴费`, `退款`, `医疗`, `娱乐`, `转账`, `房租`, `公积金`

- Choose one allowed category for each record before calling the script.
- Do not apply a fixed keyword-to-category table. Use the full transaction context: counterparty, item/product name, remark, payment scene, direction, and the user's original wording.
- Prefer the category that best describes the actual consumption or income purpose, not merely the broad payment channel.
- Use `其他` only when the context is genuinely insufficient after considering all available fields.
- Ask one concise clarification question before writing if several categories remain plausible and the choice would materially affect later analysis.
