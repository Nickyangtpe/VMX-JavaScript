# VMX JavaScript

將 JavaScript 編譯為位元碼虛擬機執行，並結合常數與字串加密、控制流改寫、建置期多態化、單行壓縮與變數重新命名的開源保護工具。

支援以 **Express / Node.js 中介軟體（`vmx-javascript/express`）**、**Vercel Edge Middleware（`vmx-javascript/middleware`）**、**CLI（`vmx-js`）** 與 **程式化 API（`vmx-javascript`、`vmx-javascript/lower`）** 整合至既有專案，在伺服器端或建置期自動保護傳出的 JS 檔案與 HTML inline `<script>`。

MIT License。本專案為獨立實作，未包含任何閉源產品或其他專案之程式碼。

---

## 核心特性

- **行為等價優先**：以堆疊式位元碼 VM 執行，標準庫（`Math`、`String`、`Array`、`JSON` 等）直接呼叫環境原生實作，避免語意偏差。
- **單行無明文輸出**：產出程式碼皆經單行壓縮、移除註解與所有可辨識明文字串，並將內部與外層變數全面重新命名。
- **常數與字串加密**：每次編譯產生隨機金鑰與多態執行期，字串與數值不以明文出現在輸出中。
- **控制流改寫**：將指令切分為基本區塊並打散實體順序，區塊間以動態狀態分派。
- **現代語法支援與局部保護**：透過 `protectProgram` 自動將 ES6+ 語法降級為 VM 相容格式；遇到 `async` / `await`、`class` 等無法整份虛擬化的檔案時，自動切換為局部函式保護（`partial`）並保留外層詞法作用域與 DOM 互動行為。
- **明確錯誤回報**：直接呼叫 `obfuscate` 遇到不支援語法時，會回報 `code`、`message`、`line`、`column`，不會靜默產生錯誤結果。
- **僅限建置期與伺服器端**：所有混淆邏輯僅於建置期或後端中介軟體執行，不會將混淆器或原始碼下發至瀏覽器。

---

## 安裝

```bash
npm install vmx-javascript
```

若使用本地 tarball（例如部署至無法存取上層目錄的雲端建置環境）：

```bash
npm install ./packages/vmx-javascript-0.1.0.tgz
```

---

## 快速開始

### 1. Express / Node.js 中介軟體（`vmx-javascript/express`）

直接在專案 `src/` 中掛載 `vmxMiddleware`，即可依路徑規則自動保護傳出的 HTML inline `<script>` 與 `.js` 回應，並自動處理 `onclick` 等 inline 事件匯出與 CSP hash 重算：

```ts
import express from 'express'
import { vmxMiddleware } from 'vmx-javascript/express'

const app = express()

app.use(vmxMiddleware({
  preset: 'hardened',
  // 只針對指定頁面與腳本啟用保護（支援字串、glob 與 RegExp）
  include: ['/obfuscate', '/assets/home.js', '/assets/tools.js'],
  // 排除不需要保護的頁面、API 或已壓縮資源（預設已排除 /api/* 與 *.min.js）
  exclude: ['/', '/guide', '/api/*', '*.min.js'],
  exportInlineHandlers: true,
  updateCsp: true
}))
```

### 2. Vercel Edge Middleware（`vmx-javascript/middleware`）

在 Vercel 專案根目錄建立 `middleware.js`（或透過 `npx vmx-js init --middleware` 自動產生）：

```js
import { createVercelMiddleware } from 'vmx-javascript/middleware'

export default createVercelMiddleware({
  preset: 'hardened',
  include: ['/app/*', '/assets/*.js'],
  exclude: ['/api/*', '*.min.js']
})

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)']
}
```

### 3. CLI 建置期整合（`vmx-js`）

```bash
# 1. 初始化既有 Vercel 專案（寫入 vmx.config.json 與 postbuild script）
npx vmx-js init

# 2. 或直接對指定輸出目錄執行保護
npx vmx-js protect dist --preset hardened
```

### 4. 程式化 API（`vmx-javascript` 與 `vmx-javascript/lower`）

- **`protectProgram(source, options)`**（推薦用於一般檔案與前端 bundle）：支援 ES6+ 語法降級，並於必要時自動降為局部函式保護，最後壓縮為單行輸出。
- **`obfuscate(source, options)`**：直接將支援的同步 JS 整份編譯為自我包含的 VM 單行腳本。

```js
import { obfuscate } from 'vmx-javascript'
import { protectProgram, desugarSyntax } from 'vmx-javascript/lower'

// 方式 A：自動降級現代語法並選擇 full / partial 模式
const protectedRes = protectProgram('const add = (a, b = 1) => a + b;', {
  preset: 'hardened'
})
// protectedRes => { ok: true, mode: 'full' | 'partial' | 'skipped', code, stats }

// 方式 B：直接編譯同步 JS 子集
const vmRes = obfuscate('var msg = "hello"; globalThis.out = msg;', {
  preset: 'hardened'
})
// vmRes => { code, stats }
```

`stats` 包含：`sourceBytes`、`outputBytes`、`instructions`、`blocks`、`constants`、`functions`、`compileMs`。

---

## API 與選項參考

### 套件匯出路徑（Package Exports）

| 匯出路徑 | 主要匯出內容 |
| --- | --- |
| `vmx-javascript` | `obfuscate`, `parse`, `ObfuscationError`, `protectProgram`, `desugarSyntax`, `vmxMiddleware`, `createExpressMiddleware`, `createVercelMiddleware`, `protectHtmlInline`, `updateHtmlCsp`, `escapeScriptClose` |
| `vmx-javascript/lower` | `protectProgram`, `desugarSyntax` |
| `vmx-javascript/express` | `vmxMiddleware`, `createExpressMiddleware`, `createVercelMiddleware`, `protectHtmlInline`, `updateHtmlCsp`, `escapeScriptClose` |
| `vmx-javascript/middleware` | `createVercelMiddleware`, `createExpressMiddleware`, `vmxMiddleware`, `protectHtmlInline`, `updateHtmlCsp`, `escapeScriptClose` |
| `vmx-javascript/protect` | `protectDirectory`, `detectOutputDir`, `loadProjectConfig`, `initProject` |

完整 TypeScript 型別定義位於 `src/index.d.ts`。

### 核心保護選項（`VmxObfuscateOptions`）

| 選項 | 型別 | 預設值 | 說明 |
| --- | --- | --- | --- |
| `preset` | `'standard' \| 'hardened' \| 'paranoid'` | `'hardened'` | 保護檔次預設組合 |
| `controlFlow` | `boolean` | `true` | 啟用基本區塊切分、打散與動態分派 |
| `permuteOpcodes` | `boolean` | `true` | 啟用建置期 VM 指令碼置換與遮罩 |
| `superInstructions` | `boolean` | `true` (`hardened`) | 啟用高頻指令融合以減少分派開銷 |
| `runtimeGuard` | `boolean` | `false` | 啟用執行期除錯與計時異常檢查（異常時使金鑰失效） |
| `stripTopLevel` | `boolean` | `false` | 將頂層 `var` 與函式名稱從常數池剝離為數值符號 |
| `bindDomains` | `string[]` | `undefined` | 網域白名單（如 `['app.example.com', '*.example.com']`），非授權網域靜默中止 |
| `cleanIframeSnapshot` | `boolean` | `false` | 在瀏覽器建立臨時隱藏 `<iframe>` 取得未受污染的原生物件參照 |
| `seed` | `string` | `undefined` | 外部動態種子（混入金鑰衍生，產物不含明文種子） |
| `seedGlobal` | `string` | `undefined` | 執行期讀取動態種子的全域變數名稱（例如 `'__VMX_SEED__'`） |

### 各 Preset 檔次差異

- **`standard`**：啟用控制流改寫與指令碼置換，適合重視體積與相容性的基礎保護。
- **`hardened`（預設）**：額外啟用高頻指令融合與區塊狀態滾動解密，兼顧防護深度與執行效能。
- **`paranoid`**：額外啟用 `runtimeGuard` 與 `stripTopLevel`，適合高敏感核心邏輯。

### 中介軟體選項（`VmxMiddlewareOptions`）

繼承上述所有 `VmxObfuscateOptions`，並支援以下路由與回應處理選項：

| 選項 | 型別 | 預設值 | 說明 |
| --- | --- | --- | --- |
| `include` | `PathRule \| PathRule[]` | `undefined` | 指定要保護的路徑（支援字串、glob 如 `/app/*`、`RegExp` 或 `(pathname, req) => boolean`）；未指定時保護所有符合類型的路徑 |
| `exclude` | `PathRule \| PathRule[]` | `['/api/*', '*.min.js']` | 排除不處理的路徑（`exclude` 優先於 `include`） |
| `includeHtml` | `boolean` | `true` | 是否處理 HTML 內的 inline `<script>` |
| `includeJs` | `boolean` | `true` | 是否處理 `.js` / `.mjs` / `.cjs` 回應 |
| `exportInlineHandlers` | `boolean` | `true` | 自動偵測 HTML 屬性中的 inline 事件處理器（如 `onclick="fn()"`），於保護後掛回 `window` 以維持運作 |
| `updateCsp` | `boolean` | `true` | 若回應含 `Content-Security-Policy` header，自動重算並更新 `script-src` 的 `'sha256-...'` hash |
| `alwaysSetCsp` | `boolean` | `false` | 即使原本回應無 CSP header，也主動寫入包含 script hash 的 CSP |
| `maxFileKb` | `number` | `2048` | 超過此大小（KB）的回應將略過不處理 |
| `cacheSize` | `number` | `100` | 伺服器端編譯快取筆數上限 |

### 伺服器動態種子整合範例

```js
// 1. 建置端 / SSR：以單次挑戰值或短效 Token 作為 seed（產物中無明文種子）
const res = obfuscate(sourceCode, { seed: sessionToken, seedGlobal: '__APP_SEED__' })

// 2. 客戶端：由後端動態注入頁面（未指定 seedGlobal 時則作為第二參數傳入）
// <script>window.__APP_SEED__ = ${JSON.stringify(sessionToken)};</script>
```

> **安全提醒**：`seed` 僅適用於動態挑戰值或短效 Session Token，**切勿傳入永久性伺服器私鑰或資料庫金鑰**，因為該值在瀏覽器執行時必須能被取得。

---

## CLI 指令參考（`vmx-js`）

```text
Usage:
  vmx-js protect [dir] [options]   保護目錄內所有 .js/.mjs/.cjs 與 .html inline <script>
  vmx-js init [options]            初始化既有專案（產生 vmx.config.json 與 postbuild）
```

常用選項：
- `--out <dir>`：將保護後的產物輸出至指定目錄（保留原始檔案）
- `--preset <name>`：`standard` | `hardened`（預設）| `paranoid`
- `--bind-domains <list>`：逗號分隔的允許網域清單
- `--clean-iframe`：啟用瀏覽器隱藏 iframe 原生物件快照
- `--runtime-guard`：啟用執行期計時檢查
- `--strip-top-level`：剝離頂層變數與函式名稱
- `--exclude <glob>`：排除符合 glob 的檔案（可重複指定）
- `--max-kb <number>`：略過大於 N KB 的檔案（預設 `512`）
- `--no-html`：不處理 `.html` 內的 inline `<script>`
- `--middleware`：配合 `vmx-js init` 額外產生 Vercel `middleware.js`
- `--force`、`--strict`、`--dry-run`、`--json`

---

## 語法支援範圍與降級策略

### `obfuscate`（整份 VM 編譯）
支援同步的 JavaScript 子集：
- `var` / `let` / `const`、區塊作用域、提升（hoisting）與 TDZ 行為
- 函式宣告／運算式／箭頭函式、閉包、遞迴、`arguments`、`this`、`new`、`prototype`
- `if`、`while`、`do-while`、`for`、`switch`、`break`、`continue`、`try` / `catch` / `finally` / `throw`
- 物件與陣列字面量、成員存取、呼叫、`delete`、`in`、`instanceof`
- 算術、位元、比較、邏輯、`??`、三元、複合指定、`++` / `--`、樣板字串、正規表達式

遇到不支援語法會擲出 `ObfuscationError`（`code` 為 `PARSE_ERROR`、`UNSUPPORTED_SYNTAX` 或 `INVALID_INPUT`）。

### `protectProgram`（自動降級與局部保護）
- **自動降級（`desugarSyntax`）**：將箭頭函式、預設參數、解構賦值、展開／其餘參數、`for-of`、`for-in`、`class`（視情況）、邏輯指定（`&&=` / `||=` / `??=`）、選用鏈（`?.`）等轉換為 VM 相容語法後整份編譯（`mode: 'full'`）。
- **局部保護（`mode: 'partial'`）**：若檔案包含無法整份虛擬化的結構（如頂層 `async` / `await` 或特殊語法），會自動將可支援的具名函式個別編譯為 VM 函式，並建立外層詞法作用域橋接與單行壓縮，確保程式語意與 DOM 互動正常運作。

---

## 效能與安全性說明

### 效能樣本
以下為單一機器上執行 `npm run bench` 的歷史樣本（462 B 原始碼、20 次平均、`hardened` 檔次）：
- 編譯時間：約 2.0 ms
- 輸出大小：約 27.2 KB（gzip 約 7.8 KB）

實際體積與耗時依程式碼大小與保護檔次而異；程式主體越大，固定執行期所佔比例越低。

### 安全性邊界
- 本工具旨在提高靜態閱讀與逆向分析的門檻（常數加密、控制流打散、單行壓縮與變數重新命名），**不保證無法被還原**。
- 在客戶端執行的 JavaScript 最終仍會於執行環境中被執行與觀察；請勿在前端程式碼中存放伺服器端機密資料。
- 本文件不提供任何量化的安全性評分或保證。

---

## 開發與測試

```bash
npm install
npm test        # 執行 175 項測試（差分語意、語法降級、局部保護、安全防禦、Express / Vercel 插件流程）
npm run bench   # 執行編譯時間與體積基準
```

## 專案結構

```text
bin/vmx-js.js            CLI 工具（init / protect）
scripts/                 基準測試與開發腳本
src/index.js             對外主進入點與編譯管線
src/index.d.ts           TypeScript 型別宣告
src/lower.js             語法降級（desugarSyntax）與局部保護（protectProgram）
src/parser.js            Acorn 解析與支援範圍驗證
src/compiler.js          ESTree 轉位元碼編譯器
src/capsule.js           基本區塊切分、打散與動態分派
src/permute.js           指令碼置換與區塊狀態加密
src/runtime.js           堆疊式 VM 執行期與環境防護
src/runtime-poly.js      建置期執行期多態化
src/encode.js            常數加密與資料編碼
src/protect.js           專案目錄掃描保護與初始化
src/vercel-middleware.js Express 與 Vercel Edge Middleware 實作
tests/                   完整自動化測試套件
```

## 授權

MIT，見 `LICENSE`。語法解析使用 [Acorn](https://github.com/acornjs/acorn)（MIT），單行壓縮與識別字重新命名使用 [esbuild](https://esbuild.github.io/)（MIT）。
