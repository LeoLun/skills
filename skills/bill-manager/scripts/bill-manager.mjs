#!/usr/bin/env node
import { appendFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

const OUTPUT_COLUMNS = [
  "交易单号",
  "交易对方",
  "交易时间",
  "交易渠道",
  "交易类型",
  "创建时间",
  "商品",
  "备注",
  "当前状态",
  "支付方式",
  "收入/支出",
  "金额(元)",
];

const CATEGORY_OPTIONS = new Set([
  "餐饮",
  "发红包",
  "服饰",
  "服务",
  "工资",
  "购物",
  "奖金",
  "交通",
  "教育",
  "酒店",
  "旅行",
  "其他",
  "生活缴费",
  "退款",
  "医疗",
  "娱乐",
  "转账",
  "房租",
  "公积金",
]);

const DIRECTIONS = new Set(["收入", "支出", "不计入收支"]);

export async function updateBillbook(billbookPath, csvFiles, options = {}) {
  if (!billbookPath) throw new Error("缺少 .billbook 路径");
  const absoluteBillbookPath = resolve(billbookPath);
  const existing = await readBillbook(absoluteBillbookPath, { allowMissing: true });
  const currentFiles = existing?.csvFiles ?? [];
  const nextFiles = mergeCsvFiles(absoluteBillbookPath, currentFiles, csvFiles);
  const changed = JSON.stringify(currentFiles) !== JSON.stringify(nextFiles) || existing?.version !== 1;
  const nextBillbook = { version: 1, csvFiles: nextFiles };

  if (changed && !options.dryRun) {
    await mkdir(dirname(absoluteBillbookPath), { recursive: true });
    await writeFile(absoluteBillbookPath, `${JSON.stringify(nextBillbook, null, 2)}\n`, "utf8");
  }

  return {
    billbookFile: absoluteBillbookPath,
    changed,
    dryRun: Boolean(options.dryRun),
    billbook: nextBillbook,
  };
}

export async function addBillRecordToBillbook(billbookPath, record, options = {}) {
  if (!billbookPath) throw new Error("缺少 .billbook 路径");
  const absoluteBillbookPath = resolve(billbookPath);
  const billbookDir = dirname(absoluteBillbookPath);
  const dataDir = options.dataDir ? resolvePathFromBillbook(billbookDir, options.dataDir) : join(billbookDir, "data");
  const row = normalizeRecord(record);
  const date = parseDateTime(row["交易时间"]);
  const outputPath = join(dataDir, `${date.year}-${String(date.month).padStart(2, "0")}.csv`);
  const existingIds = await readExistingIds(outputPath);
  const duplicate = existingIds.has(row["交易单号"]);

  if (!duplicate && !options.dryRun) {
    await appendCsvRows(outputPath, [row]);
  }

  const billbookResult = await updateBillbook(absoluteBillbookPath, [outputPath], { dryRun: options.dryRun });

  return {
    billbookFile: absoluteBillbookPath,
    outputFile: outputPath,
    transactionId: row["交易单号"],
    duplicate,
    added: !duplicate && !options.dryRun,
    dryRun: Boolean(options.dryRun),
    billbookChanged: billbookResult.changed,
    row,
  };
}

export async function importBillRecordsToBillbook(billbookPath, records, options = {}) {
  if (!Array.isArray(records)) throw new Error("导入记录必须是 JSON 数组");

  const results = [];
  for (const record of records) {
    results.push(await addBillRecordToBillbook(billbookPath, record, options));
  }

  const outputFiles = [...new Set(results.map((result) => result.outputFile))];
  return {
    billbookFile: resolve(billbookPath),
    outputFiles,
    total: results.length,
    added: results.filter((result) => result.added).length,
    duplicates: results.filter((result) => result.duplicate).length,
    dryRun: Boolean(options.dryRun),
    billbookChanged: results.some((result) => result.billbookChanged),
    results,
  };
}

async function readBillbook(billbookPath, options = {}) {
  if (!existsSync(billbookPath)) {
    if (options.allowMissing) return undefined;
    throw new Error(`.billbook 文件不存在: ${billbookPath}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(await readFile(billbookPath, "utf8"));
  } catch (error) {
    throw new Error(`.billbook JSON 解析失败: ${error.message}`);
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(".billbook 必须是 JSON 对象");
  }
  if (parsed.version !== 1) {
    throw new Error(".billbook version 必须为 1");
  }
  if (!Array.isArray(parsed.csvFiles) || parsed.csvFiles.some((item) => typeof item !== "string")) {
    throw new Error(".billbook csvFiles 必须是字符串数组");
  }
  return parsed;
}

function mergeCsvFiles(billbookPath, currentFiles, csvFiles) {
  const billbookDir = dirname(resolve(billbookPath));
  const seen = new Set();
  const merged = [];

  for (const csvFile of [...currentFiles, ...csvFiles]) {
    const normalized = normalizeCsvReference(billbookDir, csvFile);
    const key = resolvePathFromBillbook(billbookDir, normalized);
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(normalized);
    }
  }

  return merged;
}

function normalizeCsvReference(billbookDir, csvFile) {
  const text = cleanText(csvFile);
  if (!text) throw new Error("CSV 路径不能为空");
  if (isAbsolute(text)) {
    const rel = relative(billbookDir, text).replaceAll("\\", "/");
    return rel.startsWith("..") ? text : `./${rel}`;
  }
  return text.startsWith(".") ? text.replaceAll("\\", "/") : `./${text.replaceAll("\\", "/")}`;
}

function resolvePathFromBillbook(billbookDir, value) {
  return isAbsolute(value) ? value : resolve(billbookDir, value);
}

function normalizeRecord(record) {
  if (!record || typeof record !== "object" || Array.isArray(record)) {
    throw new Error("--record 必须是 JSON 对象");
  }

  const transactionTime = formatDateTime(requireDate(record.transactionTime ?? record["交易时间"]));
  const createdTime = formatDateTime(parseDateTime(record.createdTime ?? record["创建时间"] ?? transactionTime));
  const counterparty = cleanText(record.counterparty ?? record["交易对方"]);
  const item = cleanText(record.item ?? record.product ?? record["商品"] ?? record.description ?? "");
  const remark = cleanText(record.remark ?? record["备注"] ?? "");
  const category = normalizeCategory(record.category ?? record["交易类型"]);
  const direction = normalizeDirection(record.direction ?? record["收入/支出"] ?? inferDirection(`${counterparty} ${item} ${remark}`));
  const amount = normalizeAmount(record.amount ?? record["金额(元)"]);
  const paymentMethod = cleanText(record.paymentMethod ?? record["支付方式"] ?? "手动记录") || "手动记录";
  const status = cleanText(record.status ?? record["当前状态"] ?? "手动记录") || "手动记录";
  const channel = cleanText(record.channel ?? record["交易渠道"] ?? "其他") || "其他";

  if (!counterparty) throw new Error("缺少交易对方");
  if (!amount) throw new Error("缺少有效金额");

  const id = normalizeTransactionId(record.id ?? record.transactionId ?? record["交易单号"], paymentMethod, {
    transactionTime,
    counterparty,
    category,
    item,
    remark,
    paymentMethod,
    direction,
    amount,
  });

  return {
    "交易单号": id,
    "交易对方": counterparty,
    "交易时间": transactionTime,
    "交易渠道": channel,
    "交易类型": category,
    "创建时间": createdTime,
    "商品": item || category,
    "备注": remark,
    "当前状态": status,
    "支付方式": paymentMethod,
    "收入/支出": direction,
    "金额(元)": amount,
  };
}

function normalizeTransactionId(value, paymentMethod, parts) {
  const prefix = transactionIdPrefix(paymentMethod);
  const id = cleanText(value);
  if (id) return `${prefix}${id.replace(/^(?:wx|zfb|qt)-/i, "")}`;
  return generatedTransactionId(prefix, parts);
}

function transactionIdPrefix(paymentMethod) {
  const text = cleanText(paymentMethod).toLowerCase();
  if (/微信|wechat|weixin|\bwx\b/.test(text)) return "wx-";
  if (/支付宝|alipay|\bzfb\b|\bali\b/.test(text)) return "zfb-";
  return "qt-";
}

function generatedTransactionId(prefix, parts) {
  const digest = createHash("sha1")
    .update(
      [
        prefix,
        parts.transactionTime,
        parts.counterparty,
        parts.category,
        parts.item,
        parts.remark,
        parts.paymentMethod,
        parts.direction,
        parts.amount,
      ].join("|")
    )
    .digest("hex")
    .slice(0, 16);
  return `${prefix}${digest}`;
}

function normalizeCategory(value) {
  const category = cleanText(value);
  if (!category) {
    throw new Error("缺少交易类型；请先由 AI 根据交易对方、商品和备注判断分类");
  }
  if (!CATEGORY_OPTIONS.has(category)) {
    throw new Error(`交易类型必须是允许值之一，收到: ${category || "(空)"}`);
  }
  return category;
}

function normalizeDirection(value) {
  const direction = cleanText(value);
  if (!DIRECTIONS.has(direction)) {
    throw new Error(`收入/支出必须是 收入、支出 或 不计入收支，收到: ${direction || "(空)"}`);
  }
  return direction;
}

function inferDirection(text) {
  if (/收到|收款|收入|工资|奖金|退款到账/.test(text)) return "收入";
  if (/不计|报销/.test(text)) return "不计入收支";
  return "支出";
}

function normalizeAmount(value) {
  const cleaned = cleanText(value).replace(/[￥¥元,\s+]/g, "").replace(/[^\d.-]/g, "");
  if (!cleaned) return "";
  const amount = Math.abs(Number.parseFloat(cleaned));
  return Number.isFinite(amount) ? amount.toFixed(2) : "";
}

function requireDate(value) {
  const date = parseDateTime(value);
  if (!date) throw new Error("缺少有效交易时间");
  return date;
}

function parseDateTime(value) {
  if (typeof value === "object" && value?.year && value?.month && value?.day) return value;
  const text = cleanText(value).replace(/-/g, "/").replace(/\s+/g, " ");
  const match = text.match(/^(\d{2,4})[\/年](\d{1,2})[\/月](\d{1,2})日?(?:\s+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?/);
  if (!match) return null;
  let [, year, month, day, hour = "0", minute = "0", second = "0"] = match;
  if (year.length === 2) year = `20${year}`;
  return {
    year: Number(year),
    month: Number(month),
    day: Number(day),
    hour: Number(hour),
    minute: Number(minute),
    second: Number(second),
  };
}

function formatDateTime(date) {
  return `${date.year}/${date.month}/${date.day} ${pad(date.hour)}:${pad(date.minute)}:${pad(date.second)}`;
}

async function readExistingIds(outputPath) {
  if (!existsSync(outputPath)) return new Set();
  const rows = parseCsv(await readFile(outputPath, "utf8"));
  const headers = rows[0] ?? [];
  const idIndex = headers.findIndex((header) => cleanText(header) === "交易单号");
  if (idIndex === -1) return new Set();
  return new Set(rows.slice(1).map((row) => cleanText(row[idIndex])).filter(Boolean));
}

async function appendCsvRows(outputPath, rows) {
  await mkdir(dirname(outputPath), { recursive: true });
  const exists = existsSync(outputPath) && (await stat(outputPath)).size > 0;
  const headerRow = Object.fromEntries(OUTPUT_COLUMNS.map((column) => [column, column]));
  const csv = toCsvRows(exists ? rows : [headerRow, ...rows]);
  await appendFile(outputPath, `${exists ? "" : "\ufeff"}${csv}`, "utf8");
}

function toCsvRows(rows) {
  return `${rows.map((row) => OUTPUT_COLUMNS.map((column) => escapeCsv(row[column])).join(",")).join("\n")}\n`;
}

function parseCsv(content) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;

  for (let index = 0; index < content.length; index += 1) {
    const char = content[index];
    const next = content[index + 1];
    if (quoted) {
      if (char === '"' && next === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell.replace(/\r$/, ""));
      if (row.some((value) => cleanText(value))) rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += char;
    }
  }

  row.push(cell.replace(/\r$/, ""));
  if (row.some((value) => cleanText(value))) rows.push(row);
  return rows;
}

function escapeCsv(value) {
  const text = value == null ? "" : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function cleanText(value) {
  return value == null ? "" : String(value).replace(/^\ufeff/, "").trim();
}

function pad(number) {
  return String(number).padStart(2, "0");
}

function parseArgs(argv) {
  const args = {
    command: argv[0],
    billbook: "",
    csvFiles: [],
    record: "",
    records: "",
    recordsFile: "",
    dataDir: "",
    dryRun: false,
  };

  for (let index = 1; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--billbook") {
      args.billbook = argv[++index];
    } else if (arg === "--csv") {
      args.csvFiles.push(argv[++index]);
    } else if (arg === "--record") {
      args.record = argv[++index];
    } else if (arg === "--records") {
      args.records = argv[++index];
    } else if (arg === "--records-file") {
      args.recordsFile = argv[++index];
    } else if (arg === "--data-dir") {
      args.dataDir = argv[++index];
    } else if (arg === "--dry-run") {
      args.dryRun = true;
    } else {
      throw new Error(`未知参数: ${arg}`);
    }
  }

  if (!["init", "add-record", "import-records"].includes(args.command)) {
    throw new Error("命令必须是 init、add-record 或 import-records");
  }
  if (!args.billbook) throw new Error("缺少 --billbook");
  if (args.command === "init" && args.csvFiles.length === 0) throw new Error("init 需要至少一个 --csv");
  if (args.command === "add-record" && !args.record) throw new Error("add-record 缺少 --record JSON");
  if (args.command === "import-records" && !args.records && !args.recordsFile) {
    throw new Error("import-records 缺少 --records JSON 或 --records-file JSON");
  }
  return args;
}

async function readRecordsArgument(args) {
  const text = args.recordsFile
    ? await readFile(resolve(args.recordsFile), "utf8")
    : args.records;
  const parsed = JSON.parse(text);
  return Array.isArray(parsed) ? parsed : parsed?.records;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  let result;
  if (args.command === "init") {
    result = await updateBillbook(args.billbook, args.csvFiles, { dryRun: args.dryRun });
  } else if (args.command === "add-record") {
    result = await addBillRecordToBillbook(args.billbook, JSON.parse(args.record), {
      dataDir: args.dataDir,
      dryRun: args.dryRun,
    });
  } else {
    result = await importBillRecordsToBillbook(args.billbook, await readRecordsArgument(args), {
      dataDir: args.dataDir,
      dryRun: args.dryRun,
    });
  }
  console.log(JSON.stringify(result, null, 2));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
