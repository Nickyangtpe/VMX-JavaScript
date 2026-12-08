# AXR — Axiom Runtime
## Execution Architecture & Advanced JavaScript Protection Specification
**Version:** 1.0  
**Status:** Proposed Architecture  
**Target:** JavaScript Obfuscation & Runtime Protection  
**Architecture:** Graph-Native + Capsule-Based Execution

---

# 1. Project Overview

AXR（Axiom Runtime）是一套獨立設計的 JavaScript 混淆與執行架構。

它不以傳統虛擬機為基礎，也不將原始程式碼直接轉換成一般 Opcode Stream，再交由中央 Dispatcher 逐條執行。

AXR 的核心理念：

> JavaScript 程式不應被表示為一組等待解碼的虛擬指令，而應被轉換成互相依賴的計算關係，透過資料依賴、控制權交接、狀態轉換及語義運算完成執行。

AXR 的主要目標：

- 建立非傳統 VM 執行架構。
- 避免固定 Opcode、Bytecode 與中央指令分派模型。
- 降低靜態反編譯的有效性。
- 增加動態追蹤及語義還原的成本。
- 保留 JavaScript 的核心語言語義。
- 允許不同程式區域使用不同執行模型。
- 在防護強度與執行效能之間取得平衡。
- 建立可持續擴充的 Runtime Protection Framework。

AXR 並不以不可逆向作為目標，而是讓分析者無法只透過一種固定的解碼方式取得完整程式結構。

# 2. Architecture Overview

## 2.1 Overall Pipeline

```text
JavaScript Source
       |
       v
Lexical & Syntax Analysis
       |
       v
JavaScript Semantic Analyzer
       |
       v
Intermediate Semantic Model
       |
       v
Causal Graph Builder
       |
       v
Execution Architecture Generator
       |
       +--------------------------+
       |                          |
       v                          v
   Data Fabric              Control Fabric
       |                          |
       +------------+-------------+
                    |
                    v
                State Fabric
                    |
                    v
              Semantic Fabric
                    |
                    v
             Capsule Generator
                    |
                    v
             Execution Package
                    |
                    v
              AXR Runtime
                    |
                    v
             Protected Output
```

## 2.2 Core Architectural Principles

AXR 的核心執行架構避免依賴以下傳統 VM 元素：

- Traditional Opcode Set
- Sequential Bytecode Stream
- Global Program Counter
- Fixed Register Array
- Central Opcode Dispatcher
- Conventional Stack-Based Instruction Execution

但不應為了避免這些概念而犧牲 JavaScript 的語言語義。

例如，JavaScript 本身具有函數呼叫堆疊、執行上下文和 Promise Job Queue。這些語言行為仍然需要被正確實現或委派給宿主 Runtime。

AXR 不要求底層執行環境完全不存在這些概念，而是避免讓它們成為 AXR 自身的主要程式表示方式。

# 3. Semantic Frontend

Semantic Frontend 是整個 AXR 的入口。

它負責將 JavaScript Source 轉換為具有完整語義資訊的中間表示。

## 3.1 JavaScript Parser

必須建立可靠的 JavaScript Parser。

建議支援：

- ECMAScript 2020+
- ES Modules
- CommonJS（依目標環境）
- Arrow Functions
- Classes
- Destructuring
- Template Literals
- Optional Chaining
- Nullish Coalescing
- Spread / Rest
- Default Parameters
- Dynamic Import
- Async Functions
- Generators
- Private Class Fields

Parser 必須保留原始程式的語義資訊，不能只依靠文字層面的轉換。

## 3.2 Semantic Analysis

Semantic Analyzer 負責識別：

| Category | Responsibilities |
|---|---|
| Scope | Lexical Scope、Block Scope |
| Variables | let、const、var |
| Closure | Closure、Captured Variables |
| Functions | Declaration、Expression、Arrow |
| Objects | Property、Prototype、Descriptor |
| Control Flow | Branch、Loop、Return |
| Exceptions | try、catch、finally |
| Async | Promise、Await |
| Generator | yield、yield* |
| Modules | Import、Export |
| Effects | Mutation、Calls、I/O |
| Dynamic Behavior | eval、Proxy、Reflect |

必須特別處理 JavaScript 的 Hoisting、Temporal Dead Zone、Strict Mode 和 `this` 綁定。

## 3.3 Intermediate Semantic Model

不直接將 AST 節點轉換成 Opcode。

應先建立獨立的 Intermediate Semantic Model（ISM）。

ISM 至少需要包含：

- Value Identity
- Scope Identity
- Data Dependencies
- Control Dependencies
- Effect Dependencies
- Continuation Relationships
- Function Boundaries
- Exception Boundaries
- Async Boundaries
- Lifetime Information

ISM 是編譯器內部的語義表示，不應直接成為最終輸出格式。

# 4. Causal Graph Architecture

Causal Graph 是 AXR 的主要計算模型。

傳統 VM：

```text
LOAD R1, 10
LOAD R2, 20
ADD R3, R1, R2
CALL PRINT, R3
```

AXR：

```text
Value A --------+
                |
                v
          Dependency
                |
                v
          Derived Value
                |
                v
          Output Effect
```

這裡的 Graph 描述的是計算關係，而不是等待執行的指令序列。

## 4.1 Graph Node Categories

建議建立以下邏輯節點類別：

| Category | Purpose |
|---|---|
| Value Node | 表示資料值 |
| Derivation Node | 表示衍生計算 |
| Dependency Node | 表示依賴條件 |
| Effect Node | 表示副作用 |
| Continuation Node | 表示後續計算 |
| Scope Node | 表示作用域 |
| Boundary Node | 表示執行邊界 |
| Resource Node | 表示外部資源 |

這些分類是語義上的概念，不代表每個類別都需要對應一個固定 Runtime Handler。

## 4.2 Dependency Types

必須明確區分：

**Data Dependency**

某項計算需要另一項計算的結果。

**Control Dependency**

某項計算是否可以執行，取決於控制條件。

**Effect Dependency**

兩個操作之間存在不可任意調換的副作用順序。

**Lifetime Dependency**

資料必須在特定作用域或生命週期內保持有效。

**Exception Dependency**

錯誤必須按照原始 JavaScript 的異常傳遞規則處理。

## 4.3 Effect Ordering

這是 AXR 最重要的正確性要求之一。

例如：

```javascript
console.log("A");

const value = calculate();

console.log("B");
```

不能因為 `calculate()` 與某個其他運算不存在直接資料依賴，就任意重新排列副作用。

以下操作必須考慮 Effect Dependency：

- Function Calls
- Property Setters
- Proxy Traps
- Getters
- Setters
- DOM Operations
- Network Operations
- Console Operations
- Shared Object Mutation
- External API Calls

AXR 必須確保轉換前後的可觀察行為一致。

# 5. Four Core Fabrics

AXR 由四個主要 Fabric 組成。

## 5.1 Data Fabric

Data Fabric 負責管理資料與值的生命週期。

不採用傳統 VM 的固定 Register Array 作為主要資料模型。

設計方向：

- Partitioned Data Storage
- Value Identity
- Lazy Evaluation
- Data Provenance
- Scoped Data Lifetime
- Shared Reference Management
- Immutable Value Optimization
- Object Reference Tracking

### JavaScript Value Model

必須正確支援：

| Type | Requirements |
|---|---|
| undefined | 正確區分未定義值 |
| null | 獨立表示 |
| Boolean | 布林值 |
| Number | IEEE-754 |
| BigInt | 任意精度整數 |
| String | UTF-16 語義 |
| Symbol | 唯一 Symbol 身分 |
| Object | 物件參考 |
| Function | 函數物件 |
| Array | 陣列與稀疏索引 |

不能假設 JavaScript 的所有值都可以直接轉換成普通 JSON。

尤其是 BigInt、Symbol、循環引用、Function 和特殊物件。

## 5.2 Control Fabric

Control Fabric 取代傳統全域 PC 作為 AXR 的主要控制模型。

執行流程以 Continuation 與依賴關係構成。

支援：

- Conditional Branching
- Looping
- Function Return
- Break / Continue
- Nested Control Flow
- Exception Transfer
- Async Continuation
- Generator Suspension

例如：

```javascript
if (condition) {
    executeA();
} else {
    executeB();
}

executeC();
```

AXR 將兩個分支建模為互斥的後續計算路徑，並在適當位置匯合。

必須保留：

- 分支執行順序。
- 條件求值次數。
- 副作用順序。
- Return 語義。
- Exception 傳遞。

不可將控制流程簡化成單純的函數呼叫鏈。

## 5.3 State Fabric

State Fabric 負責管理 Runtime 狀態。

避免建立一個包含所有資訊的巨大 VMContext。

建議拆分為：

| State Domain | Responsibilities |
|---|---|
| Data State | 資料與參考 |
| Control State | 延續與控制權 |
| Scope State | 作用域與閉包 |
| Effect State | 副作用 |
| Lifetime State | 資料生命週期 |
| Exception State | 異常傳遞 |
| Async State | 非同步執行 |
| Module State | 模組環境 |

不同 State Domain 透過明確的契約協作。

不應讓所有狀態都能被任何 Capsule 任意讀取或修改。

## 5.4 Semantic Fabric

Semantic Fabric 負責實現 JavaScript 的語言行為。

這部分不能只支援基本算術。

必須考慮：

- Type Conversion
- Equality
- Relational Comparison
- Arithmetic
- Bitwise Operations
- Property Access
- Property Assignment
- Property Deletion
- Function Invocation
- Constructor Invocation
- Prototype Resolution
- Property Descriptors
- Symbol Operations
- Iteration Protocol
- Iterator Protocol
- Exception Semantics

特別注意 JavaScript 的隱式型別轉換、`this`、原型鏈和 Proxy 行為。

不可直接使用簡化版 JavaScript 語義替代 ECMAScript 行為。

# 6. Execution Capsule

Execution Capsule 是 AXR 的實際計算單位。

它不是傳統 Basic Block，也不是 Opcode Group。

Capsule 可以包含多個具有資料依賴關係的計算，並且擁有獨立的輸入、輸出和控制交接條件。

## 6.1 Capsule Characteristics

- Multiple Input Dependencies
- Multiple Output Values
- Internal Computation Fusion
- Independent Lifetime
- Optional Continuation
- Effect-Aware Execution
- Different Internal Representations
- Different Execution Granularity

## 6.2 Capsule Fusion

例如：

```javascript
const a = x + 10;
const b = a * 2;
const c = b - 5;
```

可以融合成：

```text
Input Dependencies
        |
        v
   Capsule Region
        |
        v
   Derived Outputs
```

Fusion 的主要目標：

- 減少 Runtime 排程成本。
- 降低中間資料存取次數。
- 減少可辨識的獨立計算結構。
- 改善執行效率。

但 Fusion 不得跨越具有重要語義影響的邊界。

例如可能觸發 Getter、Proxy Trap、函數副作用或異常的運算。

## 6.3 Capsule Diversity

不同 Capsule 不應強制使用完全一致的內部表示。

可以採用：

- Fused Computation
- Dependency Evaluation
- Continuation-Based Execution
- Native JavaScript Delegation
- Specialized Semantic Evaluation

但所有模式都必須符合共同的語義契約。

# 7. Continuation Handoff

Continuation Handoff 是 AXR 的控制權交接機制。

傳統 VM：

```text
Read Instruction
Execute Instruction
Increment PC
Repeat
```

AXR：

```text
Computation Completed
        |
        v
Resolve Dependencies
        |
        v
Validate Conditions
        |
        v
Select Continuation
        |
        v
Transfer Execution Ownership
```

## 7.1 Continuation Types

| Type | Purpose |
|---|---|
| Sequential | 一般後續計算 |
| Conditional | 條件分支 |
| Return | 函數返回 |
| Exception | 異常處理 |
| Async | 非同步延續 |
| Generator | 暫停與恢復 |
| Loop | 迴圈延續 |

## 7.2 Async Continuation

JavaScript 的非同步模型必須被納入核心設計。

例如：

```javascript
async function execute() {
    const first = await loadFirst();
    const second = await loadSecond();

    return first + second;
}
```

AXR 必須保留：

- Promise Resolution。
- Promise Rejection。
- Await Suspension。
- Resume Continuation。
- Microtask Scheduling。
- Exception Propagation。

不能將 Async/Await 單純轉換成一般同步函數。

## 7.3 Generator Continuation

必須支援：

```javascript
function* generate() {
    yield 1;
    yield 2;
    return 3;
}
```

Generator 必須保留：

- Suspension。
- Resume。
- Yielded Values。
- Return Values。
- Generator State。
- Nested Yield Delegation。

# 8. JavaScript Compatibility Specification

JavaScript 相容性是 AXR 的主要技術難點。

不能只支援一般函數、變數和算術運算。

以下是建議的功能範圍。

## 8.1 Language Core

| Feature | Priority |
|---|---|
| var / let / const | Critical |
| Lexical Scope | Critical |
| Closure | Critical |
| Hoisting | Critical |
| TDZ | Critical |
| Arrow Functions | Critical |
| this Binding | Critical |
| Rest / Spread | High |
| Destructuring | High |
| Template Literals | High |
| Optional Chaining | High |
| Nullish Coalescing | High |
| Classes | High |
| Private Fields | High |

## 8.2 Object System

必須支援：

- Object References
- Prototype Chain
- Property Descriptors
- Getters / Setters
- Computed Properties
- Symbol Properties
- Object.create
- Object.defineProperty
- Reflect
- Proxy

Proxy 和 Getter 可能在屬性存取時產生副作用。

因此不能任意快取所有屬性讀取結果。

## 8.3 Function System

必須支援：

- Function Declaration
- Function Expression
- Arrow Function
- Named Function Expression
- Recursive Functions
- Closures
- Bound Functions
- Constructor Calls
- Rest Parameters
- Default Parameters
- Arguments Object
- this Binding
- New Target

必須正確處理普通函數與 Arrow Function 的差異。

## 8.4 Asynchronous System

必須支援：

- Promise
- Async Functions
- Await
- Async Generators
- Async Iterators
- Microtask Ordering
- Promise Rejection
- Promise Chaining

必須保留 JavaScript Event Loop 與 Microtask 的可觀察順序。

## 8.5 Exception System

支援：

```javascript
try {
    execute();
} catch (error) {
    handle(error);
} finally {
    cleanup();
}
```

必須正確處理：

- Throw
- Catch
- Finally
- Nested Exceptions
- Return Inside Finally
- Break / Continue Across Finally
- Async Exceptions
- Promise Rejections

## 8.6 Module System

根據目標部署環境支援：

- ES Modules
- Static Import
- Named Export
- Default Export
- Dynamic Import
- Module Scope
- Module Initialization Order
- Circular Dependencies

模組轉換必須保留原始初始化及匯入語義。

## 8.7 Dynamic JavaScript Features

以下功能需要獨立相容性策略：

| Feature | Recommended Handling |
|---|---|
| eval | Native Delegation / Restricted Mode |
| Function Constructor | Native Delegation / Restricted Mode |
| Proxy | Semantic Delegation |
| Reflect | Native Delegation |
| WeakMap | Native Delegation |
| WeakSet | Native Delegation |
| WeakRef | Native Delegation |
| FinalizationRegistry | Native Delegation |
| SharedArrayBuffer | Restricted / Specialized |
| Atomics | Specialized Handling |
| WebAssembly | External Runtime |
| DOM | Host Environment Integration |

不能假設所有動態 JavaScript 都能安全地轉換成固定 Graph。

對於無法靜態分析的程式碼，必須採用明確的保留、委派或拒絕策略。

# 9. Execution Package

AXR 不輸出傳統 Bytecode Array。

最終產物為 Execution Package。

建議包含：

| Component | Purpose |
|---|---|
| Capsule Definitions | 計算區域 |
| Dependency Relations | 資料依賴 |
| Continuation Relations | 後續執行關係 |
| State Descriptors | 狀態描述 |
| Semantic Resources | 語義資源 |
| Function Metadata | 函數資訊 |
| Module Metadata | 模組資訊 |
| Integrity Metadata | 完整性資訊 |
| Runtime Resources | Runtime 需要的資源 |

## 9.1 Package Representation

不同 Capsule 可以採用不同的序列化布局。

不要求所有內容都存放在一個統一的 Array。

但必須建立明確的版本管理及解碼契約。

建議：

- Versioned Package Format
- Section-Level Metadata
- Function-Level Boundaries
- Independent Resource Sections
- Integrity Manifest
- Runtime Compatibility Metadata

## 9.2 Build Randomization

每次 Build 可以產生不同的內部表示。

建議具備：

- Per-Build Structural Variation
- Per-Function Representation Variation
- Capsule Layout Variation
- Metadata Layout Variation
- Independent Resource Encoding

隨機化必須可重現，以便 Debug、Regression Testing 和 Build Recovery。

不得依賴隨機化取代真正的結構保護。

# 10. Advanced Protection Architecture

這是 AXR 與一般 JavaScript 混淆器拉開差距的主要部分。

## 10.1 Structural Protection

目標：增加靜態分析成本。

建議：

- Multiple Internal Representations
- Capsule Fusion
- Function Splitting
- Control Flow Transformation
- Dependency Transformation
- Semantic Representation Variation
- Function-Level Structural Diversity

避免每個函數都產生相同的內部結構。

## 10.2 Data Protection

目標：降低常量與資料結構被直接提取的可能性。

建議：

- Lazy Constant Resolution
- Partitioned Constant Storage
- Function-Level Resource Isolation
- Data Lifetime Management
- Selective Runtime Materialization
- Sensitive Data Exposure Reduction

必須注意：執行時仍然需要使用明文資料，因此不能宣稱客戶端資料永遠不會被擷取。

## 10.3 Runtime Integrity Protection

目標：偵測執行環境及保護資源遭到修改的情況。

建議：

- Package Integrity Validation
- Capsule Integrity Validation
- Resource Integrity Validation
- Runtime Configuration Validation
- Critical State Consistency Checks
- Unexpected Mutation Detection

Integrity Metadata 應由可信任的 Build Pipeline 產生。

不要將一般雜湊驗證視為可以抵抗攻擊者修改整個 Runtime 的絕對保證。

## 10.4 Dynamic Analysis Resistance

目標：提高動態分析成本。

建議：

- Execution Boundary Isolation
- Reduced Intermediate Exposure
- Selective Runtime Materialization
- Minimal Public Runtime Metadata
- Controlled Host API Access
- Runtime State Validation

必須承認：攻擊者可以觀察函數呼叫、修改宿主環境、攔截資料及追蹤執行結果。

防護設計應降低一次性還原的價值，而不是假設可以完全阻止觀察。

## 10.5 Tamper Protection

建議偵測：

- Package Modification
- Unexpected Resource Replacement
- Invalid Runtime State
- Unexpected Execution Boundary Changes
- Unsupported Runtime Configuration

發現異常時，依照安全策略選擇：

- Abort Execution
- Reject Invalid Package
- Disable Affected Protected Region
- Return Controlled Error

不應以破壞宿主環境或影響其他應用程式的方式處理異常。

# 11. Runtime Architecture

AXR Runtime 負責協調不同 Fabric 和 Execution Capsule。

建議分成：

```text
AXR Runtime
    |
    +-- Data Coordinator
    |
    +-- Control Coordinator
    |
    +-- State Coordinator
    |
    +-- Semantic Coordinator
    |
    +-- Capsule Coordinator
    |
    +-- Continuation Coordinator
    |
    +-- Integrity Coordinator
    |
    +-- Host Environment Adapter
```

## 11.1 Host Environment Adapter

這是 JavaScript 版本特別重要的部分。

AXR 需要與宿主 JavaScript Runtime 互動。

支援目標：

- Browser
- Node.js
- Electron
- Web Worker
- Dedicated Worker
- Shared Worker（依部署需求）

必須將 Host API 與內部執行模型分離。

例如：

- Console
- Timers
- Fetch
- DOM
- Storage
- Event APIs
- Module APIs

不得假設所有環境都具有相同的 Global Object。

# 12. Execution Performance Strategy

AXR 不應對所有程式碼使用最高強度的動態執行方式。

建議採用三種執行粒度。

## Level 1 — Fused Execution

**Performance Priority**

適用：

- 簡單算術
- 純函數
- 局部計算
- 無副作用運算

特性：

- 多個運算融合。
- 降低 Runtime 協調成本。
- 減少中間資料建立。

## Level 2 — Dependency Execution

**Balanced**

適用：

- 複雜資料依賴
- 一般控制流程
- Closure
- 物件操作

特性：

- 使用依賴關係。
- 採用獨立 Capsule。
- 保留控制權交接。

## Level 3 — Dynamic Execution

**Protection Priority**

適用：

- 關鍵演算法
- 高價值商業邏輯
- 重要資料處理
- 需要更高結構保護的區域

特性：

- 使用更複雜的內部表示。
- 增加執行區域的獨立性。
- 降低中間表示暴露。

## 12.1 Adaptive Selection

| Program Region | Execution Strategy |
|---|---|
| Simple Arithmetic | Fused |
| Pure Functions | Fused |
| Complex Dependencies | Dependency |
| Conditional Branches | Dependency + Continuation |
| Frequent Function Calls | Fused + Scope |
| Async Functions | Async Continuation |
| Critical Algorithms | Dynamic |
| External Side Effects | Effect-Aware |
| Dynamic JavaScript | Native Delegation |

效能優化必須以 Benchmark 為依據。

不應為了增加混淆程度，讓每個普通運算都經過昂貴的 Runtime 協調。

# 13. Compiler Optimization

AXR Compiler 必須具備獨立的最佳化階段。

建議包含：

- Dead Computation Elimination
- Constant Folding
- Safe Expression Simplification
- Capsule Fusion
- Dependency Simplification
- Scope Optimization
- Lifetime Optimization
- Safe Common Subexpression Elimination
- Control Flow Simplification

所有最佳化必須遵守 JavaScript 的可觀察語義。

例如：

```javascript
const result = object.value;
```

不能在不確定的情況下將 `object.value` 永久快取。

因為它可能涉及：

- Getter
- Proxy
- Dynamic Mutation
- Prototype Changes

最佳化器必須能辨識這些風險。

# 14. Security Threat Model

AXR 必須針對實際的逆向方式進行測試。

## 14.1 Static Analysis

攻擊者可能：

- 提取最終 JavaScript。
- 分析 Package 結構。
- 還原字串及常量。
- 重建 Capsule 關係。
- 分析函數邊界。
- 重建控制流程。

防護方向：

- 多種內部表示。
- 函數級結構差異。
- 分區資源。
- 降低固定結構特徵。
- 減少可直接還原的中間資料。

## 14.2 Dynamic Analysis

攻擊者可能：

- 使用 Debugger。
- Hook 函數呼叫。
- 追蹤物件存取。
- 攔截 Host API。
- 觀察 Runtime 狀態。
- 擷取解密後的資料。

防護方向：

- 減少中間資料暴露。
- 降低固定執行模式。
- 保護重要執行邊界。
- 驗證關鍵 Runtime 狀態。

## 14.3 Runtime Tampering

攻擊者可能：

- 修改 Runtime。
- 替換 Package。
- 修改執行資源。
- 攔截完整性檢查。
- 修改函數返回值。

防護方向：

- Build Manifest。
- 資源完整性驗證。
- 執行狀態一致性驗證。
- 受控 Host API。

## 14.4 Fundamental Security Limitation

AXR 是客戶端保護系統。

因此：

1. 執行所需的程式邏輯最終必須在客戶端可用。
2. Runtime 可以被觀察。
3. 解密後的資料可能被擷取。
4. 完整性檢查可能被修改。
5. 原始語義可能透過輸入輸出行為被推斷。

真正敏感的 API 金鑰、授權決策和商業機密，不應只依賴客戶端混淆保護。

應由可信任的伺服器端處理。

# 15. Testing & Validation

AXR 必須建立完整的測試系統。

## 15.1 Semantic Compatibility

每個測試案例都必須比較：

```text
Original JavaScript
        |
        v
Native Execution Result
        |
        v
AXR Compilation
        |
        v
Protected Execution Result
        |
        v
Behavior Comparison
```

比較項目：

- Return Values
- Exceptions
- Object Mutations
- Function Call Order
- Property Access Order
- Promise Resolution
- Microtask Ordering
- Generator Results
- Module Behavior

## 15.2 Differential Testing

將原始程式與 AXR 輸出放在相同環境執行。

檢查：

- 輸出是否一致。
- 錯誤是否一致。
- 副作用順序是否一致。
- 非同步結果是否一致。
- 邊界條件是否一致。

## 15.3 Fuzz Testing

針對以下語義建立自動測試：

- Nested Closures
- Recursive Functions
- Complex Destructuring
- Prototype Mutation
- Proxy Traps
- Async Exceptions
- Generator Suspension
- Dynamic Property Access
- TDZ
- Hoisting
- Strict Mode

## 15.4 Reverse Engineering Benchmark

建立專門的逆向測試工具。

測試項目：

| Test | Measurement |
|---|---|
| Static Recovery | 還原程式語義所需時間 |
| Constant Extraction | 常量提取難度 |
| Graph Recovery | 依賴關係還原程度 |
| Control Recovery | 控制流程還原程度 |
| Dynamic Tracing | 動態追蹤成本 |
| Function Recovery | 函數語義還原程度 |
| Runtime Tampering | 篡改偵測能力 |

不要只以輸出程式碼的長度或可讀性衡量保護效果。

# 16. Development Roadmap

建議分成八個階段。

## Phase 1 — JavaScript Semantic Frontend

**Highest Priority**

- JavaScript Parser
- AST Analysis
- Scope Analysis
- Closure Analysis
- Control Flow Analysis
- Effect Analysis
- Semantic Intermediate Model

交付目標：

能夠正確分析 JavaScript 程式的主要語義。

## Phase 2 — Causal Graph Builder

- Data Dependencies
- Control Dependencies
- Effect Dependencies
- Exception Dependencies
- Lifetime Dependencies

交付目標：

將 ISM 轉換成具有完整依賴關係的 Graph。

## Phase 3 — Execution Capsule

- Capsule Generation
- Input / Output Contracts
- Capsule Fusion
- Execution Boundaries
- Internal Representation Diversity

交付目標：

建立可獨立執行的計算區域。

## Phase 4 — AXR Runtime

- Data Fabric
- Control Fabric
- State Fabric
- Semantic Fabric
- Host Environment Adapter

交付目標：

建立能執行基本 JavaScript 程式的 Runtime。

## Phase 5 — Continuation System

- Conditional Continuation
- Function Return
- Exception Transfer
- Async Continuation
- Generator Suspension

交付目標：

完整處理控制權交接及非同步執行。

## Phase 6 — JavaScript Compatibility

- Object Semantics
- Prototype System
- Proxy
- Reflect
- Classes
- Modules
- Promise
- Generator
- Dynamic Feature Handling

交付目標：

建立明確且可測試的 JavaScript 相容性範圍。

## Phase 7 — Advanced Protection

- Structural Variation
- Per-Function Representation
- Capsule Fusion
- Data Protection
- Integrity Validation
- Runtime Tamper Detection

交付目標：

完成正式的 AXR Protection Pipeline。

## Phase 8 — Optimization & Release

- Performance Benchmark
- Memory Optimization
- Compatibility Testing
- Regression Testing
- Browser Testing
- Node.js Testing
- Production Build System

交付目標：

形成可以正式使用的 JavaScript 混淆引擎。

# 17. Recommended Project Structure

建議使用模組化架構：

```text
AXR/
|
+-- Compiler/
|   |
|   +-- Parser/
|   +-- Semantic/
|   +-- Scope/
|   +-- Analysis/
|   +-- Intermediate/
|   +-- Graph/
|   +-- Capsule/
|   +-- Optimization/
|   +-- Protection/
|   +-- Package/
|
+-- Runtime/
|   |
|   +-- Data/
|   +-- Control/
|   +-- State/
|   +-- Semantic/
|   +-- Continuation/
|   +-- Capsule/
|   +-- Async/
|   +-- Integrity/
|   +-- Host/
|
+-- Compatibility/
|   |
|   +-- ECMAScript/
|   +-- Browser/
|   +-- NodeJS/
|   +-- Modules/
|
+-- Testing/
|   |
|   +-- Semantic/
|   +-- Differential/
|   +-- Fuzz/
|   +-- Performance/
|   +-- ReverseEngineering/
|
+-- Examples/
|
+-- Documentation/
|
+-- Build/
```

Compiler、Runtime 和 Compatibility 必須保持清楚的模組邊界。

# 18. Critical Engineering Requirements

以下規則應作為 AXR 開發期間不可隨意違反的架構要求。

### Requirement 1 — No Traditional VM Core

不得將整個架構退化成一般 Opcode Interpreter。

### Requirement 2 — Semantic Correctness First

不能為了混淆而改變 JavaScript 的可觀察行為。

### Requirement 3 — No Universal Representation

不同 Capsule 不必採用完全一致的內部表示。

### Requirement 4 — Effect-Aware Execution

任何運算重排都必須考慮副作用。

### Requirement 5 — Native Compatibility

無法安全轉換的 JavaScript 功能必須採用明確的委派或限制策略。

### Requirement 6 — Performance-Aware Protection

不要讓所有程式區域都承受最高防護成本。

### Requirement 7 — Measurable Security

所有防護功能都必須有對應測試，不能只依賴理論上的複雜度。

### Requirement 8 — Modular Runtime

各 Fabric 必須具有清楚的責任範圍及執行契約。

# 19. Final Architecture Definition

# AXR
## AXIOM RUNTIME

**A Non-Instruction-Based JavaScript Execution Architecture**

Core Features:

- Graph-Native Execution
- Capsule-Based Computation
- Causal Dependency Resolution
- Distributed Execution State
- Continuation-Based Control Flow
- Semantic-Aware Execution
- Effect-Aware Computation
- Multiple Internal Representations
- Adaptive Execution Granularity
- Runtime Integrity Protection

Architectural Principles:

- No Traditional Opcode Set
- No Sequential Bytecode Stream
- No Fixed Register Array
- No Global Program Counter as the Core Execution Model
- No Central Opcode Dispatcher
- No Single Universal Execution Representation

Target Language:

**JavaScript / ECMAScript**

Target Environments:

- Browser
- Node.js
- Electron
- Web Worker

Primary Objective:

建立一套與傳統 VM 有明顯架構差異的 JavaScript 保護系統，讓程式的計算、控制流程、資料依賴與執行狀態分布在不同的執行區域中。

AXR 不應只是將 Opcode 改名成 Node、將 PC 改名成 State，或將 Bytecode Array 改成 Graph Array。

它必須從 Compiler、Intermediate Representation 到 Runtime 都採用一致的非傳統執行模型。

---

# 20. Final Development Direction

第一版不應立即追求完整 JavaScript 相容性及最高防護強度。

正確順序應該是：

1. 先完成 JavaScript Semantic Model。
2. 再完成 Causal Graph。
3. 建立 Capsule 執行契約。
4. 完成基本 Runtime。
5. 驗證 Closure、Scope 和 Effect 的正確性。
6. 加入 Continuation。
7. 擴充 Promise、Generator 及 Object Semantics。
8. 最後加入多態化與 Runtime Protection。

**最終技術定位：**

AXR = Graph-Native + Capsule-Based + Semantic-Aware JavaScript Runtime.

核心不是讓傳統 VM 變得更複雜，而是建立一套不同的程式表示與執行架構。

**End of Specification.**