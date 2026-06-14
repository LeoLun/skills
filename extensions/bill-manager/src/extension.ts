import * as path from "node:path";
import * as vscode from "vscode";

type Billbook = {
  version: 1;
  csvFiles: string[];
};

type BillData = {
  index: {
    bill_list: string[];
  };
  files: Record<string, string>;
};

class BillbookDocument implements vscode.CustomDocument {
  constructor(public readonly uri: vscode.Uri) {}

  dispose(): void {}
}

class BillbookEditorProvider implements vscode.CustomReadonlyEditorProvider<BillbookDocument> {
  public static readonly viewType = "billManager.billbook";

  private readonly panels = new Map<string, vscode.WebviewPanel>();

  constructor(private readonly context: vscode.ExtensionContext) {}

  openCustomDocument(uri: vscode.Uri): BillbookDocument {
    return new BillbookDocument(uri);
  }

  async resolveCustomEditor(
    document: BillbookDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken,
  ): Promise<void> {
    const key = document.uri.toString();
    this.panels.set(key, webviewPanel);

    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, "media")],
    };

    webviewPanel.onDidDispose(() => {
      this.panels.delete(key);
    });

    await this.render(document.uri, webviewPanel);
  }

  async open(uri: vscode.Uri): Promise<void> {
    await vscode.commands.executeCommand("vscode.openWith", uri, BillbookEditorProvider.viewType);
  }

  async refreshActive(): Promise<void> {
    const activePanel = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    if (activePanel instanceof vscode.TabInputCustom && activePanel.viewType === BillbookEditorProvider.viewType) {
      const panel = this.panels.get(activePanel.uri.toString());
      if (panel) {
        await this.render(activePanel.uri, panel);
        return;
      }
    }

    if (this.panels.size === 1) {
      const [uriText, panel] = Array.from(this.panels.entries())[0];
      await this.render(vscode.Uri.parse(uriText), panel);
      return;
    }

    void vscode.window.showInformationMessage("Open a .billbook dashboard before refreshing.");
  }

  private async render(billbookUri: vscode.Uri, panel: vscode.WebviewPanel): Promise<void> {
    const nonce = getNonce();
    const result = await loadBillData(billbookUri);

    if (result.error) {
      void vscode.window.showErrorMessage(result.error);
    }

    panel.title = `${path.basename(billbookUri.fsPath)} Dashboard`;
    panel.webview.html = await this.getHtml(panel.webview, nonce, result.data, result.error);
  }

  private async getHtml(
    webview: vscode.Webview,
    nonce: string,
    data: BillData,
    error: string,
  ): Promise<string> {
    const mediaUri = vscode.Uri.joinPath(this.context.extensionUri, "media");
    const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaUri, "assets", "style.css"));
    const interUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaUri, "assets", "inter.css"));
    const vueUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaUri, "assets", "vue.global.prod.js"));
    const echartsUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaUri, "assets", "echarts.min.js"));
    const appUri = webview.asWebviewUri(vscode.Uri.joinPath(mediaUri, "assets", "app.js"));
    const csp = [
      "default-src 'none'",
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource}`,
      `img-src ${webview.cspSource} data:`,
      `script-src ${webview.cspSource} 'nonce-${nonce}' 'unsafe-eval'`,
    ].join("; ");

    return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="${escapeHtml(csp)}" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>账单管理系统</title>
    <link rel="stylesheet" href="${interUri}" />
    <link rel="stylesheet" href="${styleUri}" />
  </head>
  <body>
    <div id="app">
      <main class="billing-dashboard">
        <div class="status-banner">账单仪表盘正在启动...</div>
      </main>
    </div>
    <script nonce="${nonce}">window.BILL_DATA = ${jsonForScript(data)}; window.BILL_DATA_ERROR = ${jsonForScript(error)};</script>
    <script nonce="${nonce}" src="${vueUri}"></script>
    <script nonce="${nonce}" src="${echartsUri}"></script>
    <script nonce="${nonce}" src="${appUri}"></script>
  </body>
</html>`;
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const provider = new BillbookEditorProvider(context);

  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider(BillbookEditorProvider.viewType, provider, {
      supportsMultipleEditorsPerDocument: false,
    }),
    vscode.commands.registerCommand("billManager.openBillbook", async (uri?: vscode.Uri) => {
      const target = uri ?? vscode.window.activeTextEditor?.document.uri;
      if (!target || path.extname(target.fsPath) !== ".billbook") {
        void vscode.window.showErrorMessage("Open or select a .billbook file first.");
        return;
      }
      await provider.open(target);
    }),
    vscode.commands.registerCommand("billManager.refresh", async () => {
      await provider.refreshActive();
    }),
  );
}

export function deactivate(): void {}

async function loadBillData(billbookUri: vscode.Uri): Promise<{ data: BillData; error: string }> {
  const empty = { index: { bill_list: [] }, files: {} };
  let billbook: Billbook;

  try {
    billbook = parseBillbook(await readTextFile(billbookUri));
  } catch (error) {
    return { data: empty, error: error instanceof Error ? error.message : "Failed to read .billbook file." };
  }

  if (billbook.csvFiles.length === 0) {
    return { data: empty, error: ".billbook csvFiles is empty." };
  }

  const billbookDir = path.dirname(billbookUri.fsPath);
  const files: Record<string, string> = {};
  const missing: string[] = [];

  for (const csvFile of billbook.csvFiles) {
    const csvPath = path.isAbsolute(csvFile) ? csvFile : path.resolve(billbookDir, csvFile);
    try {
      files[csvFile] = await readTextFile(vscode.Uri.file(csvPath));
    } catch {
      missing.push(csvFile);
    }
  }

  const data = {
    index: {
      bill_list: billbook.csvFiles,
    },
    files,
  };
  const error = missing.length > 0 ? `Missing CSV file(s): ${missing.join(", ")}` : "";
  return { data, error };
}

function parseBillbook(text: string): Billbook {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`.billbook JSON parse failed: ${error instanceof Error ? error.message : "unknown error"}`);
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(".billbook must be a JSON object.");
  }

  const candidate = parsed as Partial<Billbook>;
  if (candidate.version !== 1) {
    throw new Error(".billbook version must be 1.");
  }
  if (!Array.isArray(candidate.csvFiles) || candidate.csvFiles.some((item) => typeof item !== "string")) {
    throw new Error(".billbook csvFiles must be a string array.");
  }

  return {
    version: 1,
    csvFiles: candidate.csvFiles,
  };
}

async function readTextFile(uri: vscode.Uri): Promise<string> {
  const bytes = await vscode.workspace.fs.readFile(uri);
  return new TextDecoder("utf-8").decode(bytes);
}

function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function getNonce(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let text = "";
  for (let index = 0; index < 32; index += 1) {
    text += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return text;
}
