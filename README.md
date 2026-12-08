# VMX JavaScript

把 JavaScript 編譯成精簡的位元碼，並加上常數／字串加密、控制流改寫與建置期多態化的開源工具。
支援以 **CLI（`vmx-js`）** 與 **Vercel Edge Middleware（`vmx-javascript/middleware`）** 一鍵套用到任何既有 Vercel 專案，自動混淆所有傳出的網頁 JS 腳本（混淆引擎與邏輯僅供內部建置與伺服器端使用，不公開於網頁前端或外部 API）。

MIT License。這個專案是獨立實作，沒有使用任何閉源產品或其他專案的程式碼。

## 特色

- **行為等價優先**：以位元碼 VM 執行，標準庫（`Math`、`String`、`Array`、`JSON` 等）直接呼叫原生實作，不重新實作，避免語意偏差。測試以 `node:vm` 分別執行原始與保護後的程式，比對輸出、回傳值、例外與全域狀態。
- **明確拒絕不支援的語法**：遇到不支援的語法會回報錯誤碼、訊息、行與欄，不會默默產生錯誤結果。
- **常數與字串加密**：每次編譯產生隨機金鑰與多態執行期，字串與數字不以明文出現在輸出。
- **控制流改寫**：把指令切成基本區塊後打散實體順序，區塊之間只用加密狀態編號分派。
- **單一檔案輸出**：輸出是一個自我包含的腳本，不需要額外的執行期檔案。
- **自動套用到 Vercel 專案**：提供 `vmx-js` CLI（建置期自動混淆全站 `.js` 與 `.html` inline `<script>`）與 `vmx-javascript/middleware`（Vercel Edge Middleware 即時攔截所有傳出 JS／HTML 回應）。
- **後端專用保護**：混淆引擎與原始碼僅在建置端或後端執行，不公開於瀏覽器前端。

## 快速開始（作為 Vercel / Express 插件安裝）

在您的專案中 `npm install vmx-javascript`，即可在 `src/` 中直接掛載中介軟體讓網頁自動擁有 JS 混淆，或使用 CLI 在建置期處理：

### 1. 在 `src/` 中直接引用（Express / Node / Vercel Serverless）

```ts
import express from 'express'
import { vmxMiddleware } from 'vmx-javascript/express'

const app = express()

app.use(vmxMiddleware({
  preset: 'hardened',
  // 只針對特定網頁與 JS 資產啟用混淆（支援字串、glob 與 RegExp）
  include: ['/app', '/workspace/*', '/assets/*.js'],
  // 排除不需要混淆的頁面或第三方資源
  exclude: ['/home.html', '/api/*', '/assets/*.min.js'],
  // 自動為 HTML 中的 onclick 等事件處理器匯出全域函式，並重算 CSP hash
  exportInlineHandlers: true,
  updateCsp: true
}))
```

### 2. Vercel CLI 建置期整合

```bash
npm install vmx-javascript
npx vmx-js init
```

在本儲存庫開發測試：

```bash
npm install
npm test        # 173 個測試（差分、語法降級、邊界、安全防禦、Vercel / Express 插件流程）
npm run bench   # 編譯時間與體積
```

### 程式化使用

```js
import { obfuscate } from 'vmx-javascript'
import { protectProgram } from 'vmx-javascript/lower'

// 完整支援現代語法降級與局部保護
const { ok, code, mode, stats } = protectProgram('const fn = (a, b = 1) => a + b;', {
  preset: 'hardened'
})
```

`stats` 包含 `sourceBytes`、`outputBytes`、`instructions`、`blocks`、`constants`、`functions`、`compileMs`。

#### 完整選項表

| 選項 | 型別 | 預設值 | 說明 |
| --- | --- | --- | --- |
| `preset` | `string` | `'hardened'` | 保護檔次：`'standard'`、`'hardened'` 或 `'paranoid'` |
| `controlFlow` | `boolean` | `true` | 是否啟用 CFF 基本區塊切分、亂序與動態分派 |
| `permuteOpcodes` | `boolean` | `true` | 是否啟用建置期 VM 指令碼置換與混淆遮罩 |
| `superInstructions` | `boolean` | `true` (hardened) | 是否啟用高頻指令融合（Super-instructions） |
| `runtimeGuard` | `boolean` | `false` | 是否啟用除錯與計時異常偵測防護（偵測異常時靜默腐敗金鑰） |
| `stripTopLevel` | `boolean` | `false` | 是否將頂層 `var` 與函式名稱從常數池剝離為數值符號 |
| `bindDomains` | `string[]` | `undefined` | 網域白名單（例如 `['app.example.com', '*.example.com']`），非授權網域靜默中止 |
| `cleanIframeSnapshot` | `boolean` | `false` | 在瀏覽器中建立臨時隱藏 `<iframe>` 取得純淨原生物件快照（繞過主頁面 Hook） |
| `seed` | `string` | `undefined` | 外部 Session Seed（混入金鑰衍生，產物不含明文種子） |
| `seedGlobal` | `string` | `undefined` | 執行期提供種子的全域變數名稱（例如 `'__VMX_SEED__'`） |

#### 各 Preset 檔次差異

- **`standard`**：啟用控制流改寫與指令碼置換，適合注重輸出體積與相容性的基礎保護。
- **`hardened`（預設）**：額外啟用超指令融合與鏈式區塊狀態滾動解密，兼顧防逆向深度與執行速度。
- **`paranoid`**：額外啟用執行期計時防護（`runtimeGuard`）與頂層識別字剝離（`stripTopLevel`），適合高敏感核心邏輯。

錯誤物件：

| 欄位 | 說明 |
| --- | --- |
| `code` | `PARSE_ERROR` / `UNSUPPORTED_SYNTAX` / `INVALID_INPUT` |
| `message` | 給使用者看的訊息 |
| `line` / `column` | 1-based 行、0-based 欄 |

## 套用到既有 Vercel 專案（自動混淆所有網頁 JS）

詳見 [`Docs/Vercel-Integration-Guide.md`](./Docs/Vercel-Integration-Guide.md)：

```bash
# 安裝依賴（套件名或相對路徑）
npm install --save-dev vmx-javascript
# 或本機聯調路徑：npm install --save-dev ./path/to/vmx-javascript

npx vmx-js init --middleware
npm run build   # postbuild 自動執行 vmx-js protect，middleware.js 自動攔截傳出回應
```

### 外部動態種子與網域綁定整合範例

在目標專案的 `vmx.config.json` 或建置指令中加入網域白名單與防護設定：

```json
{
  "preset": "hardened",
  "bindDomains": ["my-app.vercel.app", "*.my-company.com"],
  "cleanIframeSnapshot": true
}
```

若需綁定後端單次挑戰值或短效 Session Token（Server Challenge Binding）：
```js
// 1. 建置端 / SSR：以單次挑戰值或短效 Token 作為 seed 混入 DK_env（產物中無明文種子）
const res = obfuscate(sourceCode, { seed: sessionToken, seedGlobal: '__APP_SEED__' })

// 2. 客戶端：由後端動態注入 HTML 或由前端呼叫處傳入（未指定 seedGlobal 則於 runtime(data, token) 傳遞）
// <script>window.__APP_SEED__ = ${JSON.stringify(sessionToken)};</script>
```

> **安全注意**：`seed` 僅作為動態挑戰值／短效 Token 使用，**切勿傳入永久性伺服器私鑰或資料庫金鑰**，因為該值執行時需由執行環境提供。未指定 `seedGlobal` 時，需在呼叫產物函式時直接作為第二參數傳入：`protectedApp(seed)`。

## 內部專用原則（不對外公開）

- 本專案**不對外提供 `/api/obfuscate` 公開端點**，亦不在 `public/` 下發 `obfuscator.js` 或混淆器原始碼。
- 所有混淆邏輯僅於建置期（`vmx-js protect`）或目標專案的 Vercel Edge Middleware（`createVercelMiddleware`）內部執行。

## 支援範圍

支援同步的現代 JavaScript 子集：

- `var` / `let` / `const`、區塊作用域、hoisting、TDZ、暫時性死區錯誤
- 函式宣告／函式運算式／箭頭函式、閉包、遞迴、`arguments`、`this`、`new`、`prototype`
- `if` / `while` / `do-while` / `for` / `switch`（含 fallthrough）/ `break` / `continue`
- `try` / `catch` / `finally` / `throw`
- 物件與陣列字面量、成員存取、呼叫、`delete`、`in`、`instanceof`
- 算術、位元、比較、邏輯、`??`、三元、複合指定、`++` / `--`
- 樣板字串、正規表達式
- 嚴格模式與非嚴格模式的差異（`this` 綁定、未宣告變數的指定行為）

目前**不支援**（會明確拒絕）：`eval`、`with`、`Function` 建構子、`class`、
`async` / `await`、generator、ES module、解構、展開／其餘參數、預設參數、
`for-in` / `for-of`、選用鏈、標記樣板、`new.target`、標籤語句、
邏輯指定（`&&=`、`||=`、`??=`）、BigInt。

已知的行為差異（都在邊緣情況）：

- `arguments` 是真正的陣列，不是類陣列物件。
- 非嚴格模式 `delete` 一個變數會回傳 `true`（原生回傳 `false`）。
- 正規表達式常值每次求值都建立新物件，這點與原生一致；但 `source` / `flags` 之外的自訂屬性不會保留。

## 效能與體積

尚未進行大規模量測。以下是 `npm run bench` 的樣本（462 B 原始碼、20 次平均，preset: `hardened`）：

| 項目 | 數值 |
| --- | --- |
| 編譯時間 | 約 2.0 ms |
| 輸出大小 | 約 27.2 KB |
| 輸出 gzip | 約 7.8 KB |

#### 執行期運算開銷（Runtime Overhead）

在單執行緒數值迴圈運算基準下，原生 V8 執行 vs 各保護檔次耗時比較：

| 檔次 | 執行時間 | 相對原生耗時比 | 適用情境 |
| --- | --- | --- | --- |
| 原生 (Native) | ~1.1 ms | 1.0x | 原始碼未保護基準 |
| `standard` | ~19.5 ms | ~17.7x | 著重產物大小與基礎防護 |
| `hardened` | ~18.5 ms | ~16.8x | 預設檔次，超指令融合降低分派耗時 |
| `paranoid` | ~18.5 ms | ~16.8x | 核心認證、授權校驗等高敏感邏輯 |

固定成本主要來自多態 VM 執行期與防護機制本身。程式越大，比例越低。
這些數字是單一機器上的樣本，不是保證，也不是安全性評分。

## 安全性說明

保護會提高閱讀與還原的成本（常數不透明、控制流不直觀、沒有原始識別字字串），
但**不保證無法還原**。金鑰與執行期都在客戶端，具備 JavaScript 執行能力的環境
最終都能取得執行期行為。這不是加密產品，也不提供安全等級或分數。

## 專案結構

```
api/                     內部健康檢查端點（不公開混淆 API）
bin/vmx-js.js            CLI 工具（init / protect）
public/                  純靜態介面（不含混淆引擎原始碼）
scripts/                 建置與量測腳本
src/parser.js            Acorn 解析與支援範圍驗證
src/compiler.js          ESTree → 位元碼
src/capsule.js           基本區塊切分、打散與不透明謂詞
src/permute.js           指令碼置換與區塊內鏈式狀態加密
src/runtime.js           堆疊式 VM 與環境鏈防護
src/runtime-poly.js      建置期執行期多態化
src/encode.js            常數加密與輸出編碼
src/protect.js           全站 JS / HTML 掃描混淆與專案整合
src/vercel-middleware.js Vercel Edge Middleware 傳出回應攔截混淆
src/index.js             對外 API
tests/                   差分測試、邊界測試、防禦與整合測試
```

## 授權

MIT，見 `LICENSE`。解析器使用 [Acorn](https://github.com/acornjs/acorn)（MIT）。
