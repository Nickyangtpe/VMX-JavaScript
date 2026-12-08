# JavaScript VM 混淆 — 評估與實作計畫

最後更新：2026-12-07
狀態：規劃中（尚未開始實作）

本文件是內部規劃文件，用於評估「以 Luau VM 混淆經驗製作 JavaScript VM 混淆器」的可行性、架構與驗收方式。使用者可見頁面不得直接引用本文件的內部名稱或未驗證數字。

---

## 1. 結論摘要

1. **可行，但不是把 Luau 引擎搬過來。** Luau VM 的 opcode 設計、常數池編碼、分派、控制流平坦化、完整性檢查等概念可以移植；JavaScript 的執行模型（prototype、closure、`this`、async/generator、module）不同，compiler 與 runtime 必須重寫。
2. **不要以 Obscura 作為產品核心。** 現有 `vendor/obscura` 是 Acorn + bytecode VM，授權僅允許個人／非商業用途；商業產品或「混淆即服務」需另行取得授權。可以保留它來保護自家網站腳本，但不能當成新產品引擎。
3. **前端解析器可用 Acorn（MIT）。** 自行開發 parser 對本專案沒有直接價值；VM、opcode、runtime 與保護層才是核心。Acorn 只負責把原始碼變成 ESTree，不參與執行。
4. **行為等價必須是第一個驗收門檻，而且必須用差分測試證明。** 任何「看起來能跑」都不算完成；必須對同一份程式在原始與混淆後比對回傳值、副作用、例外、輸出與全域狀態。
5. **安全只能是定性描述。** VM 混淆提高逆向成本，不保證無法還原；瀏覽器環境的反除錯尤其不可靠。對外不得宣稱安全分數或「無法破解」。

---

## 2. 現況評估

### 2.1 vmx-web

- Node.js + TypeScript + Express gateway，服務首頁、指南、服務不可用頁，並轉送上游 API。
- `vendor/obscura` 在建置時把 `public/home.js`、`public/tools.js` 編譯成 bytecode，並在 gateway 轉送 `/obfuscate` 時處理 inline script。
- 優點：已有「解析 → 編譯 → runtime」的管線與瀏覽器端載入經驗。
- 限制：
  - Obscura 授權不允許商業使用。
  - 其 VM 與保護層不是本專案資產，無法保證長期維護與客製。
  - 目前只用於自家腳本，沒有對外 API、選項、統計或測試語料。

### 2.2 可移植的 Luau VM 資產

| 能力 | Luau 現況 | 移植到 JS 的方式 |
| --- | --- | --- |
| Bytecode VM | 自訂 opcode、register/stack 模型 | 重新設計以 JS 值為主的 opcode；數值、字串、物件直接使用原生型別 |
| 常數池 | 編碼、分段、完整性 | 字串／常數加密池，runtime 解密後快取 |
| 控制流平坦化 | AST/區塊層 | bytecode basic block + dispatcher，較不易破壞語意 |
| 選擇性保護 | 函式/區段 | 只虛擬化指定函式，其餘保留原生 JS（效能關鍵） |
| 反除錯／反 Hook | Roblox 環境 | 瀏覽器僅能做有限檢查，需明確標示限制 |
| 環境檢查 | Roblox API | 瀏覽器可檢查 `window`、`document` 等，但不能當授權機制 |
| 完整性檢查 | 常數／產物 | 可做常數與 bytecode 雜湊，金鑰仍在執行端 |
| 分段／延遲載入 | shard/capsule | v2 再評估；瀏覽器需 `fetch`/`Blob`，增加體積與失敗模式 |

### 2.3 不可直接沿用的部分

- Luau 的 `nil`／table／metatable／coroutine 與 JS 的 `undefined`／object／prototype／Promise 語意不同。
- Luau VM 的錯誤訊息、型別轉換、整數行為不能照搬。
- Roblox 的環境檢查與 anti-hook 在瀏覽器沒有對應保證。

---

## 3. 目標與非目標

### 3.1 目標（v1）

- 在瀏覽器執行現代 JavaScript（ES2020 子集），混淆前後**可觀察行為完全一致**。
- 提供核心 VM 虛擬化、常數／字串加密、控制流改寫。
- 整合到 vmx-web：新頁面 + `POST /api/js-obfuscate`，回傳程式碼與誠實的統計。
- 有效能與體積預算，並以量測腳本持續驗證。
- 對不支援的語法**明確失敗**（含位置），不得默默產生錯誤結果。

### 3.2 非目標（v1）

- 不支援 `eval`、`with`、`Function` 建構子、直接改寫 `arguments` 物件等無法靜態分析的用法。
- 不支援 ES module（`import`/`export`）、class、async/await、generator、decorator；列為 v2。
- 不保證能抵抗資源充足的逆向工程。
- 不重新實作 `Math`、`String`、`Array`、`JSON`、`Promise` 等標準庫；VM 直接呼叫原生實作，這是等價性與體積的關鍵。
- 不提供伺服器端 Node.js 執行環境（v1 只保證瀏覽器；Node 可作為測試環境）。

---

## 4. 四支柱設計

### 4.1 行為等價（最高優先）

**原則：編譯器寧可拒絕，也不要猜。**

- 靜態驗證器在編譯前檢查語法子集；遇到不支援的節點就回報 `line:column` 與原因。
- VM 只負責控制流、區域變數、運算子與呼叫；所有宿主物件與標準庫呼叫都回到原生 JS。
- 必須保留的語意清單：
  - 數值：IEEE-754、`NaN`、`-0`、`Infinity`、`Number` 與字串轉換。
  - 比較：`==` 的型別轉換表、`===`、`Object.is` 差異。
  - `this`：方法呼叫、`call`/`apply`/`bind`、箭頭函式的詞法 `this`。
  - 作用域：`var` hoisting、`let`/`const` TDZ、closure/upvalue。
  - 屬性：prototype chain、getter/setter、`in`、`delete`、属性描述子。
  - 例外：`throw`/`try`/`catch`/`finally` 的展開順序。
  - 迭代：`for-of`、spread、destructuring 的 iterator protocol（v1.1）。
  - 短求值：`&&`、`||`、`??`、`?:`、optional chaining（v1.1）。
  - 函式：參數預設值、rest、`arguments`（唯讀使用）、遞迴。
- 不支援但必須明確拒絕：`eval`、`with`、`new Function`、動態 `import()`、`debugger` 以外的宿主注入。

### 4.2 效能

VM 解譯一定比原生慢；目標是把差距控制在可接受範圍，並提供「選擇性保護」讓使用者只虛擬化敏感函式。

設計手段：

- register 與常數池使用 `Float64Array`／`Int32Array`，避免每條指令配置物件。
- 主迴圈用單一 `switch` 分派，保持 monomorphic；避免在熱路徑使用 closure、`try/catch`、字串 key 查找。
- 常見模式給專用 opcode（區域變數讀寫、屬性讀寫、二元運算、呼叫）。
- 屬性存取加 inline cache（以物件 shape 為 key），減少重複的 prototype 查找。
- 呼叫原生函式時避免 `apply` 配置陣列；參數數量固定時走直接呼叫。
- 選擇性保護：未被保護的函式保持原生 JS，只有被選取的函式進入 VM。
- 量測方式：固定語料、暖機後取中位數、同時記錄 startup 與 steady-state。

**目標（尚未量測，實作後以量測值取代）：**

- 代表性腳本 steady-state 執行時間 ≤ 原生 5 倍。
- 10 KB 腳本啟動（解析 + 解密 + 首次執行）≤ 50 ms（桌面瀏覽器）。
- 若未達標，優先調整 opcode 與 IC，不放寬等價性測試。

### 4.3 體積

- runtime 以精簡、可 minify 的單一 IIFE 輸出；不引入框架。
- 常數池去重、字串表共用；opcode 用 varint 或固定寬度壓縮。
- 預設不輸出 source map；除錯模式可選擇產生（僅供使用者本機）。
- 傳輸層由伺服器／CDN 提供 Brotli/gzip；文件同時標示原始與壓縮後大小。
- 選擇性保護可顯著降低體積。

**目標（尚未量測）：**

- runtime gzip ≤ 12 KB。
- 4 KB 原始碼 + runtime 的輸出 ≤ 原始碼 3.5 倍（總量，gzip 後）。
- 小於 1 KB 的腳本不建議使用 VM（頁面需提示）。

### 4.4 安全

**誠實原則：只描述設計作用，不給分數、不保證。**

- 保護層：
  1. bytecode 化：原始碼字串不直接出現在產物。
  2. 常數／字串加密：每次建置隨機金鑰，runtime 解密後快取。
  3. 控制流改寫：basic block 打散 + dispatcher，降低可讀性。
  4. 識別碼重命名與死碼（可選）。
  5. 完整性檢查（可選）：常數池與 bytecode 雜湊。
  6. 環境檢查（可選）：只做相容性提示，不當授權。
- 明確限制：
  - 金鑰與 runtime 都在客戶端，資源充足的攻擊者仍可還原。
  - 瀏覽器反除錯不可靠，可能造成誤判或效能問題，預設關閉。
  - 不得對外宣稱「無法破解」、「軍規級」或任何未量測的安全等級。

---

## 5. 架構

```
瀏覽器 /js 頁面
   │  POST /api/js-obfuscate  { source, options }
   ▼
vmx-web gateway
   ├─ 大小/速率限制、UTF-8 驗證、不記錄原始碼
   ├─ Acorn 解析 → ESTree（MIT）
   ├─ 支援子集驗證（不支援即拒絕，附位置）
   ├─ AST 前置處理（識別碼、死碼、選擇性範圍）
   ├─ Bytecode compiler（自有 opcode/常數池）
   ├─ Bytecode 保護（常數加密、控制流平坦化）
   ├─ Runtime emitter（解密器 + 解譯器 + 進入點）
   └─ 回應 { code, stats }
```

- 解析器：Acorn（MIT），只產生 ESTree。
- 編譯器與 runtime：本專案自有，放在 `src/js-vm/`。
- 前端：`components/js.html` + `public/js-obfuscator.js`，沿用現有視覺與雙語切換。
- 路由：`GET /js`、`POST /api/js-obfuscate`；不改動首頁既有版面與測試鎖定的 class。
- 不新增公開選項名稱前先確認；頁面使用產品語言（例如「字串保護」「控制流保護」），不顯示內部 opcode 或階段代號。

---

## 6. v1 支援範圍

### 6.1 支援

- 程式與函式：function declaration/expression、箭頭函式（同步）、遞迴、closure。
- 變數：`var`、`let`、`const`。
- 控制流：`if/else`、`while`、`do/while`、`for(;;)`、`switch`、`break`、`continue`、`return`。
- 例外：`throw`、`try/catch/finally`。
- 運算式：數值／字串／布林／`null`／`undefined`、樣板字串、陣列、物件（資料屬性）、成員存取、呼叫、`new`、一元／二元／邏輯／三元、賦值與複合賦值、遞增遞減、逗號、`typeof`、`instanceof`、`in`、`delete`、`void`。
- 正規表達式 literal（交給原生 `RegExp`）。

### 6.2 v1.1

- `for-of`／`for-in`、spread/rest、destructuring、optional chaining、`??`、`Object.is` 相關測試。
- 選擇性保護範圍（函式層級）。

### 6.3 v2

- `class`、async/await、generator、ES module、dynamic import。
- 更完整的完整性與環境檢查。
- 分段載入（若體積與相容性可接受）。

---

## 7. 驗證與量測

### 7.1 差分測試（必要）

- 每個案例同時在兩個獨立的 `node:vm` context 執行：原始碼與混淆後程式碼。
- 比對：回傳值、`console` 輸出、擲出的例外型別與訊息、全域變數快照、計時以外的副作用。
- 測試語料：
  - 手寫案例：運算子、作用域、closure、`this`、例外、迭代、屬性。
  - 自動生成：隨機算術／控制流程式，固定種子可重現。
  - test262 子集：只選 v1 支援的語法與語意；以通過率為門檻，不挑案例。
- 任何不一致都視為阻斷性失敗；不得以「罕見」為由跳過。

### 7.2 瀏覽器驗證

- 以實際瀏覽器載入 `/js`，用真實輸入編譯並執行產物。
- 檢查 console 錯誤、CSP、下載內容、雙語版面與窄螢幕。
- 瀏覽器矩陣依可用環境執行；未測的瀏覽器必須標示「尚未驗證」。

### 7.3 效能與體積量測

- `Scripts/bench-js-vm.mjs`：固定語料、暖機、多次取中位數，輸出 JSON 收據。
- 每次變更使用新的收據目錄，不覆寫舊結果。
- 文件只引用收據中的數字，不手動填寫。

---

## 8. 階段計畫與驗收

> 工期為估算，實作後以實際進度更新。

### P0 — 契約與測試骨架（1–2 天）

- 定義 v1 支援／拒絕語法清單。
- 建立差分測試 harness 與量測腳本骨架。
- 建立「不支援語法必須明確失敗」的測試。
- 驗收：harness 能正確判定相同／不同；尚無混淆器。

### P1 — 編譯器與 VM 核心（1–2 週）

- 實作 ESTree → bytecode compiler 與 runtime 解譯器。
- 先支援：數值／字串、變數、`if/while/for`、函式與 closure、呼叫、成員存取、陣列／物件、`return/break/continue`、例外。
- 驗收：v1 手寫語料 100% 等價；不支援語法 100% 明確拒絕。

### P2 — 保護層與最佳化（1 週）

- 常數／字串加密、識別碼重命名、控制流平坦化、死碼。
- 效能調校（typed array、IC、opcode 特化）。
- 驗收：等價性維持 100%；效能與體積達標或提出調整方案。

### P3 — API 與頁面（3–5 天）

- `POST /api/js-obfuscate`：大小限制、UTF-8、錯誤格式、不記錄內容。
- `/js` 頁面：輸入、選項、統計、下載、雙語、CSP。
- 驗收：伺服器測試、瀏覽器實測、無 console 錯誤。

### P4 — 強化與擴大涵蓋（1–2 週）

- test262 子集、更多語意案例、瀏覽器矩陣。
- 選擇性保護、完整性檢查（可選）。
- 文件與部署說明。
- 驗收：等價性與效能收據齊全；未驗證項目明確列出。

### P5 — 產品化（後續）

- CLI、版本化、API 文件、速率限制與部署建議。
- 是否商業化與授權策略另行確認。

---

## 9. 風險

| 風險 | 影響 | 對策 |
| --- | --- | --- |
| JS 語意長尾（`this`、prototype、TDZ、例外） | 行為不一致 | 差分測試、test262 子集、寧可拒絕 |
| 效能不如預期 | 產品不可用 | 選擇性保護、IC、opcode 特化、量測驅動 |
| 體積過大 | 前端載入變慢 | 精簡 runtime、去重、壓縮、選擇性保護 |
| 安全宣稱過度 | 信任與法律風險 | 只做定性描述、公開限制 |
| 授權 | 無法商業化 | 不使用 Obscura 作為核心；Acorn 為 MIT |
| 維護成本 | 長期負擔 | 契約測試、版本化、清楚的支援範圍 |

---

## 10. 待確認

1. 是否同意 v1 採「支援子集 + 明確拒絕」策略，而不是硬編譯全部語法？
2. 是否同意將 Acorn（MIT）作為解析器，VM 與 runtime 自行實作？
3. 新頁面的入口位置（首頁導覽、指南頁或直接網址）？首頁目前有原版版面鎖定測試，需先確認是否調整。
4. v1 是否只保證瀏覽器，Node.js 僅作為測試環境？
5. 是否要在 P2 就加入完整性檢查，或留到 P4？
