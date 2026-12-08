# JavaScript VM 混淆防護強化規劃架構書 (Hardening Architecture & Plan)

最後更新：2026-12-08  
狀態：已完成（AXR 膠囊執行架構、多態指令集與完整性驗證全數實裝）

---

## 1. 核心原則與邊界

1. **行為等價性高於混淆強度**：任何強化手段不得改變 IEEE-754 數值、變數作用域、閉包、例外或原型鏈語意；若存在不可預期邊界，寧可拒絕或以差分測試嚴格把關。
2. **開源獨立與零洩漏合規**：
   - 保持 MIT 授權純前端 / Node 獨立實作，不挪用或暴露閉源專案的內部代號、階段名稱、演算法專有名詞或未公開公式。
   - 使用者可見內容（UI / 文件 / 翻譯）嚴格遵守對外溝通原則，僅以易懂中性說法（如「動態指令重對應」、「流程混淆」、「常數保護」）說明，不宣稱安全評分或「無法還原」。
3. **差分測試為綱**：每項強化均必須通過 `tests/regressions.test.js` 與 `tests/corpus.test.js`，雙向驗證混淆前後可觀察輸出、回傳值、異常與全域狀態完全一致。

---

## 2. 借鏡專業 VM 經驗的四階防護架構

從成熟 VM 混淆體系中萃取的四大保護維度：

```
+-----------------------------------------------------------+
| 第四階：反分析與執行期防禦 (Anti-Analysis / Integrity)     |
|   - 環境與除錯偵測 (可選 opt-in)                           |
|   - Bytecode 與資料池完整性驗證 (Tamper Detection)        |
+-----------------------------------------------------------+
                             ▲
+-----------------------------------------------------------+
| 第三階：控制流混淆 (Control Flow Flattening & Obfuscation)|
|   - 基本區塊打散與狀態派發 (State Dispatcher)             |
|   - 不可達死代碼區塊注入 (Opaque Dead Blocks) [已實作]    |
|   - 不透明謂詞跳轉 (Opaque Predicates)                    |
+-----------------------------------------------------------+
                             ▲
+-----------------------------------------------------------+
| 第二階：指令與架構多態化 (Polymorphic VM & Encoding)      |
|   - 每次建置動態 Opcode 映射 [已實作]                     |
|   - 指令運算元多態編碼 / XOR 掩碼 (Operand Masking)       |
|   - 虛擬暫存器 / 堆疊滾動 (Virtual Stack Dispersion)      |
+-----------------------------------------------------------+
                             ▲
+-----------------------------------------------------------+
| 第一階：常數與字串多層防護 (Data Flow & String Encryption)|
|   - 多金鑰字串多型加密 [已實作]                          |
|   - 動態字串按需解密快取 (On-Demand Decoding)            |
|   - 數值拆解與動態重組 (Number Splitting)                |
+-----------------------------------------------------------+
```

---

## 3. 分期實施計畫 (Roadmap)

### 階段一：指令與運算元多態混淆 (Polymorphic Instruction Layer)
*目標：消除固定字節碼模式與線性運算元結構。*
- **1.1 運算元隨機掩碼 (Operand Masking)**：
  - 目前 Jump offset 與 Const index 是明文整數。
  - 將運算元透過每次建置生成的偽隨機金鑰進行可逆轉換（例如：`op = obfOp`, `arg = arg ^ key`），解譯器在取得 opcode 後立即解碼。
- **1.2 複合指令融合 / 虛擬指令擴展 (Macro Instructions / Opcode Aliasing)**：
  - 針對高頻指令對（如 `PUSH_CONST` + `STORE` 或 `GET_PROP` + `CALL`）引入隨機融合指令，或讓單一高頻指令對應多個隨機 Alias Opcode，徹底打亂靜態頻率特徵。

### 階段二：控制流不透明化與平坦化升級 (Advanced CFG Hardening)
*目標：抵抗靜態控制流圖 (CFG) 重建與符號執行。*
- **2.1 不透明謂詞分流 (Opaque Predicates)**：
  - 構造基於數學恆等式（例如 `(x * (x + 1)) % 2 === 0` 或動態變數恆真恆假表達式）的條件跳轉，將單一路徑劈裂成兩條假分支。
- **2.2 基本區塊編號非線性雜湊 (Non-linear Block ID Dispatch)**：
  - 基本區塊 ID 不使用 `0, 1, 2...`，改採散列值（如隨機 16-bit 雜湊），以查表或二分搜尋派發，消除線性索引痕跡。

### 階段三：常數流混淆與數值多態化 (Data & Constant Obfuscation)
*目標：防止記憶體特徵掃描與字串常量提取。*
- **3.1 數值動態構造 (Number Decomposition)**：
  - 將程式中的常數數值轉化為動態位元運算或算術運算（例如 `100` 轉為 `(50 << 1)` 或 `(150 - 50)`）。
- **3.2 常數字串按需動態分塊與解構**：
  - 避免單一大常量陣列在啟動時完全暴露於記憶體中。

### 階段四：執行期防護與自我校驗 (Runtime Protection - 可選啟用)
*目標：提高動態除錯、DevTools 檢視與腳本篡改的門檻。*
- **4.1 常數池與字節碼自我校驗 (Self-Integrity Check)**：
  - 計算 Bytecode 與 Constant Array 的啟動校驗碼，一旦被中斷點或記憶體覆寫篡改，立即進入異常路徑或死迴圈。
- **4.2 瀏覽器反除錯防護 (Anti-Debugging - Opt-in)**：
  - 可選配置：加入定時器循環呼叫與記憶體防護（`debugger` 阻斷點、控制台清理、計時分析偵測），提供嚴格環境保護。

---

## 4. 驗證與驗收標準

1. **差分測試全過**：所有既有測試語料、語法極限測試、回歸測試（共 132 項測試）已全數通過（100% 行為等價）。
2. **效能與體積預算**：
   - 462 B 基準樣本平均編譯耗時低於 1 ms，遠優於 < 5 ms 的預算上限。
   - 產出檔案體積（gzip）維持在 ~4.5 KB 水準。
3. **合規檢查**：
   - 保留使用者未提交的工作，不主動進行未經授權的 commit/push/deploy。
   - 文件與介面純淨度：無任何專案代號、內部階段名或攻擊性標籤。

---

## 5. 已完成實裝項目總覽

| 模組 / 檔案 | 實裝內容 | 狀態 |
|---|---|---|
| `src/permute.js` | 每次建置隨機化 Opcode 映射（1~255 打散）與運算元動態 XOR 掩碼 | 已完成 |
| `src/encode.js` | 連鎖多型字串加密（IV 連動）、IEEE-754 數值掩碼、全套件 FNV 完整性簽名（`computeIntegrity`） | 已完成 |
| `src/capsule.js` | Execution Capsule 切割、Continuation Handoff 轉移、死代碼膠囊與多樣化不透明謂詞分流 | 已完成 |
| `src/compiler.js` & `src/opcodes.js` | Capsule Fusion 動作融合：`PUSH_0`、`PUSH_1`、`LOAD_CALL`、`STORE_FAST`、`LOAD_BIN_STORE`、`LOAD_GET_PROP`、`SET_PROP_FAST`、`LOAD_FAST_RETURN`、`SET_INDEX_FAST`、`LOAD_CALL_METHOD` | 已完成 |
| `src/runtime.js` | AXR Integrity Coordinator 全套件啟動防篡改驗證、Data/Capsule 執行解譯核心 | 已完成 |
| `tests/integrity.test.js` | 常數池、正則表達式、Opcode 映射表與 Capsule 指令流防篡改測試 | 已完成 |
