# Phase 2 基本設計・詳細設計書 (`docs/02_design.md`)

- **作成日**: 2026-12-02（改訂: ラウンド 3 M1〜M6 ＋詳細指摘 1〜9 すべて反映済み）
- **ステータス**: ユーザー承認待ち（Claude Opus 5.5 ラウンド 3 完了・全必須修正反映済み）
- **参照ドキュメント**: `docs/00_research.md`, `docs/01_requirements.md`（承認済み・整合改訂 5 点は Phase 2 承認時にあわせてユーザー再確認予定）

---

## 1. アーキテクチャ概要・技術スタック・配布構成

### 1.1 システムアーキテクチャ
完全クライアントサイド SPA として構築し、ファイル解析・非破壊パッチ・物理計算・ZIP 生成のすべてをブラウザ内で完結させる。外部 CDN・外部 API 通信を一切行わず、本番ビルド HTML の `<head>` 先頭へ厳格な CSP（`connect-src 'none'`）を注入して **NFR-01 を機械的に保証** する。

```mermaid
flowchart TB
  subgraph UI["UI Layer (React 19 + Tailwind CSS v4 / System Fonts)"]
    Header["Header (Mode Toggle / Save Status / Clear All)"]
    Tabs["5 Tabs (Body / Susp / Power / Tyre&Brake / Review&Export)"]
    Viz["Custom SVG Visualizations (CG / DWB 2D / PowerCurve / ShiftChart)"]
    Modals["Modals (Import / Paste LUT / Snapshot / Confirm)"]
  end

  subgraph State["State Layer (Split State & Dispatch Contexts + Reducer)"]
    Store["WorkspaceStateContext / WorkspaceDispatchContext"]
    Derived["Lazy Overlay Selectors (Base+Patch Overlay; Byte Patching Only on Review/Export)"]
  end

  subgraph Core["Core Domain Layer (Pure TypeScript, Zero DOM/React Deps, Vitest node env)"]
    Codec["codec.ts (ignoreBOM UTF-8/CP932 + NUL拒否 + Char<->Byte + spliceBytes)"]
    Ini["iniPatcher.ts (Comment-First INI Parser + Vector3/Gear Patcher + 自己検証)"]
    Lut["lutPatcher.ts (LutDataFile準拠 + 駆動損失非破壊変換 + 再構成 + 貼付パーサ)"]
    Schema["schema.ts (ParamDef 完全マスター定義表 & 丸め・厳格数値パーサ)"]
    Diff["diff.ts (Structured Diff + Reconstruct Table Diff + CP932 安全プレビュー)"]
    Physics["physics.ts (MOI / MR / Ride Freq / Damping / Shift / 再現性グリップ同期)"]
    Validator["validator.ts & setupChecker.ts"]
    ZipDir["zipDirectory.ts (CD主導 EOCD/ZIP64/0x7075/CP437表/範囲重複検証 + CRC32)"]
    Archive["archive.ts (File.slice LFH照合 + 4KB Inflate + Folder Walk + zipSync level 0/1)"]
    Hash["hash.ts (UTF-8バイト順ソート + uint64BE + SHA-256 baseHash & fileHashes)"]
    Snapshot["snapshot.ts (厳格構造検証 + ParamDefホワイトリスト + fileHashes照合)"]
    Preset["preset.ts (汎用架空 FSAE ICV サンプルデータ)"]
  end

  subgraph Storage["Storage & Sync Layer (Opt-in Only, Default OFF)"]
    IDB["idb.ts (CAS Revision + 単一TXベース置換 + onversionchange + DB復活防止)"]
    Sync["tabSync.ts (BroadcastChannel: CLEAR_ALL / STORAGE_DISCARDED / PERSIST_MODE_CHANGED / SAVED_REVISION / BASE_REPLACED)"]
  end

  UI --> State
  State --> Core
  State --> Storage
```

### 1.2 採用技術スタック（`docs/00_research.md` §3・§6 実測準拠）

| 区分 | パッケージ | バージョン方針 | 備考 |
|---|---|---|---|
| UI | `react`, `react-dom` | `^19.3.1` | State / Dispatch Context 分割で再描画局所化 |
| アイコン | `lucide-react` | `^1.85.0` | React 19 公式対応 |
| ZIP | `fflate` | `^0.8.3` | 読込は `Inflate`（4 KB チャンク生 deflate 展開）、書出は `zipSync`（未編集 `level: 0`・編集済テキスト `level: 1` で Worker/`blob:` 不要） |
| ビルド | `vite`, `@vitejs/plugin-react` | `^8.4.0`, `^6.3.0` | Node 26 LTS 対応 |
| CSS | `tailwindcss`, `@tailwindcss/vite` | `^4.3.5` | システムフォント（Yu Gothic UI / Hiragino Sans / Meiryo）使用・外部 CDN 禁止 |
| 型チェック | `typescript`, `@types/react`, `@types/react-dom`, `@types/node` | `^7.0.2`, `^19.3.3`, `^19.3.0`, `^26.6.11` | `app` / `test` / `node` 3 分割 tsconfig。万一 TS 7 互換問題時は `typescript@6.0.3` へフォールバック |
| テスト | `vitest`, `jsdom`, `@testing-library/react`, `@testing-library/dom`, `fake-indexeddb` | `^5.1.2`, `^31.0.1`, `^16.3.3`, `^10.0.0`（※Phase 3 着手時に最新実測）, `^6.2.8` | Vitest 5 `test.projects` で `core (node)` と `dom (jsdom + fake-indexeddb)` を明示分離 |

### 1.3 NFR-01（外部通信ゼロ）・`file://` 案内・tsconfig・CI 設計
- **本番 CSP（`<head>` 先頭注入・`blob:` Worker 不要・`modulePreload.polyfill: false`）**:
  - Vite ビルド専用プラグイン（`apply: 'build'`, `transformIndexHtml` with `injectTo: 'head-prepend'`）により以下を本番 `index.html` の先頭へ挿入する（`fflate` の Worker を使わないため `worker-src` も `'none'` でロック可能）：
    ```html
    <meta http-equiv="Content-Security-Policy"
      content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'self'; form-action 'none';" />
    ```
  - `vite.config.ts` で **`build: { modulePreload: { polyfill: false } }`** を設定する（Vite の modulePreload polyfill は `fetch` を用いるため、`connect-src 'none'` 環境での予期せぬブロックを回避）。
  - ビルド成果物 `dist/index.html` に CSP が存在し、外部 URL（`http://`, `https://`）へのリソース参照が 0 件であることを、ビルド後専用検証スクリプト `scripts/verify-dist.mjs`（`npm run verify:dist`）で検証する（Vitest のビルド前実行対象には含めない）。
- **`file://` 直開き・非 Secure Context 対策**:
  - `file://` では ES モジュールスクリプト自体が CORS で実行されないため、`index.html` 内に静的な `<div id="boot-fallback">`（「このアプリは Web サーバー（GitHub Pages の https:// または http://localhost）から開いてください。HTML ファイルを直接ダブルクリックしても動作しません」）を配置する。通常起動時のチラつきを防ぐため、CSS アニメーション（`opacity: 0` → `1.5s` 遅延後に `opacity: 1`）で遅延表示し、`src/main.tsx` の起動直後に要素を `remove()` する。
  - さらに起動後、`!window.isSecureContext || !globalThis.crypto?.subtle` の場合は「HTTPS または localhost で開いてください（ハッシュ検証機能が利用できません）」バナーを表示する。
- **`tsconfig` 3 分割構成（`composite` 廃止・`npm run typecheck` 一本化）**:
  - `npm run typecheck` で `tsc -p tsconfig.app.json --noEmit && tsc -p tsconfig.test.json --noEmit && tsc -p tsconfig.node.json --noEmit` を実行し、余計な `.d.ts` を生成せず厳密に型検証する。
  - `tsconfig.app.json`: `target: "ES2022"`, `lib: ["ES2022", "DOM", "DOM.Iterable"]`, `module: "ESNext"`, `moduleResolution: "bundler"`, `jsx: "react-jsx"`, `strict: true`, `isolatedModules: true`, `verbatimModuleSyntax: true`, `noEmit: true`, `types: ["vite/client"]`, `include: ["src"]`, `exclude: ["src/__tests__"]`
  - `tsconfig.test.json`: `target: "ES2022"`, `lib: ["ES2022", "DOM", "DOM.Iterable"]`, `module: "ESNext"`, `moduleResolution: "bundler"`, `jsx: "react-jsx"`, `strict: true`, `isolatedModules: true`, `verbatimModuleSyntax: true`, `noEmit: true`, `types: ["node", "vite/client"]`（TS 7 `noUncheckedSideEffectImports` による CSS import エラー防止）, `include: ["src"]`
  - `tsconfig.node.json`: `target: "ES2022"`, `lib: ["ES2023"]`, `module: "ESNext"`, `moduleResolution: "bundler"`, `strict: true`, `isolatedModules: true`, `verbatimModuleSyntax: true`, `noEmit: true`, `types: ["node"]`, `include: ["vite.config.ts"]`
- **Vitest 5 環境分離（`vite.config.ts` `test.projects`）**:
  - Vitest 5 では `environmentMatchGlobs` ではなく `test.projects` を使用し、① `{ test: { name: 'core', environment: 'node', include: ['src/__tests__/*.test.ts'], exclude: ['src/__tests__/{folderWalk,idb,tabSync}.test.ts'] } }` と ② `{ test: { name: 'dom', environment: 'jsdom', setupFiles: ['fake-indexeddb/auto'], include: ['src/__tests__/{folderWalk,idb,tabSync}.test.ts', 'src/__tests__/*.test.tsx'] } }` の 2 プロジェクトに明示分離する。
- **GitHub Pages CI（`.nvmrc` = `26` + `.github/workflows/deploy.yml`）**:
  - `permissions: { contents: read, pages: write, id-token: write }`
  - `concurrency: { group: 'pages', cancel-in-progress: false }`（公式スターター準拠：進行中デプロイを中断しない）
  - `jobs.deploy`:
    - `environment: { name: github-pages, url: ${{ steps.deployment.outputs.page_url }} }`
    - `actions/checkout@v7` → `actions/setup-node@v7`（`node-version-file: '.nvmrc'`, `cache: 'npm'`） → `npm ci` → `npm run typecheck` → `npx vitest run` → `id: pages` で **`actions/configure-pages@v6` をビルド前に実行** → `VITE_BASE_PATH="${{ steps.pages.outputs.base_path }}" npm run build`（`vite.config.ts` 側で `base_path` が空なら `'/'`、末尾 `/` がなければ付与して正規化し、カスタムドメイン `'/'`・プロジェクトページ `'/<repo>/'` の双方で `//` にならないよう保証） → **`npm run verify:dist`**（ビルド成果物 `dist/index.html` の CSP・外部 URL 0 件検証） → `actions/upload-pages-artifact@v5`（`path: './dist'`） → `id: deployment` で `actions/deploy-pages@v5`。

---

## 2. ディレクトリ・モジュール構成とテスト一覧

- `src/core/`: 純粋 TypeScript（`types.ts`, `codec.ts`, `iniPatcher.ts`, `lutPatcher.ts`, `schema.ts`, `diff.ts`, `physics.ts`, `validator.ts`, `setupChecker.ts`, `zipDirectory.ts`, `archive.ts`, `hash.ts`, `snapshot.ts`, `preset.ts`）
- `src/storage/`: `idb.ts`, `tabSync.ts`
- `src/state/`: `workspaceReducer.ts`, `WorkspaceContext.tsx`
- `src/components/`: `layout/` (`Header`, `TabNav`, `Banners`), `common/` (`ParamField`, `Vector3Field`, `ImportDropZone`, `ConfirmModal`), `charts/` (`CgSideViewSvg`, `WishboneFrontViewSvg`, `PowerCurveSvg`, `ShiftChartSvg`), `tabs/` (`BodyTab`, `SuspensionTab`, `PowertrainTab`, `TyreBrakeTab`, `ReviewExportTab`), `modals/` (`LutPasteModal`, `SnapshotModal`)
- `src/__tests__/`:
  - **Node 環境テスト（`environment: 'node'`）**:
    1. `codec.test.ts`（二重 BOM・NUL 拒否・CP932 生バイト `表=95 5C`/`ソ=83 5C`/`ポ=83 7C`・`spliceBytes` 優先順位＆非 ASCII 拒否）
    2. `iniPatcher.test.ts`（コメント先行 `FOO ;old=1`・重複セクション全置換・先頭セクション前キー無視・空値 `KEY= ;c`・ベクトル成分パッチ・科学表記桁数・ギア増減/末尾改行なし削除/重複行削除/欠番ガード/自己検証）
    3. `lutPatcher.test.ts`（`LutDataFile` 準拠パース・行パッチ・`preamble`/`postamble` 保持・駆動損失非破壊変換・`row-patch→reconstruct` 統合・No-Op・Excel 貼付パーサ `1,500`・ヘッダ/途中非数値エラー）
    4. `schema.test.ts`（全 `ParamDef` の `toUi`/`toFile` 往復・桁数・動的セクション解決・`isEnabled` 述語）
    5. `diff.test.ts`（INI 差分・`COUNT` 差分・ギア行追加/削除/例外フラグ・LUT 再構成並列テーブル差分・CP932 プレビュー）
    6. `zipDirectory.test.ts`（CD/LFH 不一致・ZIP64・bit3・暗号化・ZIP スリップ・範囲重複ボム・CRC32 破損・CP437 表・Extra `0x7075`・NFD 保持・親 `Icon\r` 許容 vs `data` 内拒否・`__proto__` ファイル名）
    7. `archive.test.ts`（4 KB チャンク ZIP ボム中断・親 100MB `.kn5` 非読込スキップ・Windows `\` 区切り ZIP・出力ファイル名サニタイズ・書き出し前自己検証）
    8. `hash.test.ts`（UTF-8 バイト順ソート・NFC 正規化・uint64BE・フォルダ読込と ZIP 読込の `baseHash` 完全一致）
    9. `physics.test.ts`（慣性往復・三角不等式・固有振動数・バンプ/リバウンド別減衰比・ヒーブ参考値・再現性グリップ同期＆カウンター例 `0.95 / 1.234 × 1.013`・**ランダム倍率 M 10,000 回試行で常に `synced` 維持**）
    10. `validator.test.ts`（`user-edit` vs `base-data`・キー間横断・LUT `x` 列のみ重複判定・ASCII→非 ASCII 警告）
    11. `setupChecker.test.ts`（`SHOW_CLICKS !== 0` 自動スキップ・`MIN`/`MAX` 欠落・デコード不可スキップ・LF/RF 展開・`epsilon=1e-6`・変更前後分離）
    12. `snapshot.test.ts`（`__proto__` 拒否・1 MB 上限・ホワイトリスト外キー隔離・**回帰テスト：vector3 パッチ＋200 行 LUT 受理**・`baseHash` / `fileHashes` 不一致・二重控除ガード）
    13. `roundtrip.test.ts`（匿名化 41 ファイル無編集 100% バイト一致・1 キー編集 1 行差分・NFR-04 性能スモークテスト：ローカル `< 1000ms`、CI 共有ランナー環境 `process.env.CI` では `< 3000ms` へ閾値緩和）
    14. `workspaceReducer.test.ts`（`dirtySource`・ギア復元＆`k>count` パッチ破棄・駆動損失取消・グリップリセット再同期）
  - **jsdom 環境テスト（`environment: 'jsdom'` + `fake-indexeddb/auto`）**:
    15. `folderWalk.test.ts`（`readEntries` 100 件分割ループ・深さ 16 上限・`File.size` 事前 50MB/500 件上限・単体 `data.acd` / `car.ini` 拒否）
    16. `idb.test.ts`（CAS 競合・単一 TX ベース置換・`onversionchange`・既定 OFF 時 DB 未作成・**削除と自動保存待機の競合で DB 復活しないこと**・`oldVersion === 0` 消失通知・`QuotaExceededError` フォールバック）
    17. `tabSync.test.ts`（`CLEAR_ALL` / `STORAGE_DISCARDED` / `PERSIST_MODE_CHANGED`（別車両不一致時の確認ガード含む） / `SAVED_REVISION` / `BASE_REPLACED`）
    18. `uiAcceptance.test.tsx`（AC-03-1 モード切替での値保持・AC-05-1 編集エラー時のダウンロードボタン無効化・元データ異常時の書出許容）
  - **ビルド後検証スクリプト（`scripts/verify-dist.mjs` / `npm run verify:dist`）**:
    19. `dist/index.html` に `<meta http-equiv="Content-Security-Policy">` が先頭存在し、外部 URL（`http://`, `https://`）参照が 0 件であることを検証。

---

## 3. 主要データ構造（`src/core/types.ts`）

### 3.1 コア型・パッチ型・スナップショット型
- すべての動的辞書（`FilePatches.iniValues` の作業マップ、`Zippable`、Reducer 内部キャッシュ）は `Object.create(null)` または `Map` を用い、プロトタイプ汚染および `__proto__` ファイル名欠落を防止する。

```ts
export type EditMode = 'easy' | 'detail';
export type TabId = 'body' | 'suspension' | 'powertrain' | 'tyreBrake' | 'review';
export type ZipLayout = 'with-data-folder' | 'flat';
export type DetectedEncoding = 'utf-8' | 'shift_jis' | 'unsupported';
export type EolStyle = '\r\n' | '\n';
export type PersistMode = 'off' | 'on' | 'paused' | 'memory-fallback';

export const AC_WHITESPACE_RE = /[ \t\r\u3000]/;

export interface ByteReplacement {
  byteStart: number;
  byteEnd: number;
  /** 同一 byteStart のゼロ長挿入が重複した際の決定的順序（昇順） */
  priority: number;
  replacement: Uint8Array;
}

export type IniFieldPatch =
  | string
  | { kind: 'vector3'; parts: [string | null, string | null, string | null] };

export interface FilePatches {
  /** fileName -> sectionName -> keyName -> IniFieldPatch（ParamDef 解決可能キーのみ。COUNT は含めない） */
  iniValues: Record<string, Record<string, Record<string, IniFieldPatch>>>;
  /** base と同段数かつ addedGears 空になった場合は undefined へ正規化 */
  gearsOverride?: {
    count: number;
    addedGears: Record<number, string>;
  };
  lutEdit?: {
    /** 解決された実ファイルの normalizedPath */
    fileName: string;
    mode: 'row-patch' | 'reconstruct';
    /** row-patch 時: 元 rowIndex -> 入力値（控除前）。未変更列は undefined */
    rowEdits?: Record<number, { x?: string; y?: string }>;
    /** reconstruct 時: 入力全行（控除前） */
    reconstructedRows?: Array<{ x: string; y: string }>;
    /** 駆動損失控除率 (%)。null/undefined は控除なし。出力時のみ y * (1 - pct/100) 適用 */
    drivetrainLossPct?: number | null;
  };
}

/** エクスポート JSON 形式（FR-06-4 準拠：フィールド名 filePatches、ベース本体なし） */
export interface SnapshotExportJson {
  schemaVersion: 1;
  baseHash: string;
  fileHashes: Record<string, string>;
  name: string;
  memo: string;
  updatedAt: string;
  filePatches: FilePatches;
}

/** IndexedDB 内部保存用（エクスポート JSON には id を出さない） */
export interface StoredSnapshot extends SnapshotExportJson {
  id: string;
}

export interface VectorAxisMeta {
  labelJa: string;
  unitUi: string;
  unitFile: string;
}

export interface ParamDef {
  id: string;
  tab: Exclude<TabId, 'review'>;
  group: string;
  mode: EditMode;
  file: string;
  resolveSection: (ctx: ParamContext) => string | null;
  key: string;
  /** GEAR_1..N のような動的キー用（未指定時は key を使用） */
  resolveKey?: (ctx: ParamContext) => string[];
  kind: 'number' | 'integer' | 'vector3' | 'string' | 'boolean01' | 'enum';
  labelJa: string;
  unitUi: string;
  unitFile: string;
  vectorAxes?: [VectorAxisMeta, VectorAxisMeta, VectorAxisMeta];
  toUi?: (fileVal: number) => number;
  toFile?: (uiVal: number) => number;
  schemaDecimals: number;
  hardMin?: number;
  hardMax?: number;
  hardMinExclusive?: boolean;
  hardMaxExclusive?: boolean;
  softMin?: number;
  softMax?: number;
  isEnabled?: (ctx: ParamContext) => { enabled: boolean; reasonJa?: string };
  enumOptions?: Array<{ value: string; labelJa: string }>;
  tooltipJa: string;
  cautionJa?: string;
}
```

### 3.2 Diff モデル（`src/core/diff.ts`）
```ts
export type DiffEntry =
  | {
      kind: 'ini-key';
      file: string;
      section: string;
      key: string;
      labelJa: string;
      beforeRaw: string;
      afterRaw: string;
      beforeDisplay: string;
      afterDisplay: string;
    }
  | {
      kind: 'gear-count';
      file: 'drivetrain.ini';
      beforeCount: number;
      afterCount: number;
    }
  | {
      kind: 'gear-line';
      file: 'drivetrain.ini';
      action: 'added' | 'deleted';
      gearNumber: number;
      beforeRaw?: string;
      afterRaw?: string;
      eofNewlineException?: boolean;
      /** リセット操作の意味: added は COUNT を減らして削除、deleted は COUNT を元段数へ戻して元行復元 */
    }
  | {
      kind: 'lut-row'; // row-patch モード専用（ファイル書込実効値を表示）
      file: string;
      rowIndex: number;
      beforeX: string;
      beforeY: string;
      afterX: string;
      afterY: string;
    }
  | {
      kind: 'lut-reconstruct-table'; // reconstruct モード専用（変更前・変更後テーブル並列表示、リセットは LUT 全体単位）
      file: string;
      beforeRows: Array<{ x: string; y: string }>;
      afterRows: Array<{ x: string; y: string }>;
      droppedCommentsCount: number;
      droppedBlankOrMalformedCount: number;
      drivetrainLossPct: number | null;
    }
  | {
      kind: 'lut-loss-meta'; // row-patch で駆動損失控除適用時
      file: string;
      drivetrainLossPct: number;
    };
```

---

## 4. コアアルゴリズム詳細設計

### 4.1 `codec.ts`（エンコーディング・`charToByte`・`spliceBytes`）
- **BOM 判定と `ignoreBOM: true`**: 先頭 3B `EF BB BF` のみを自前検出し、デコードは常に `new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })`（二重 BOM でも 3B ずれゼロ）。`body.includes(0x00)` は即 `'unsupported'`。
- **CP932 O(n) 走査**: `TextDecoder('shift_jis', { fatal: true, ignoreBOM: true })` 成功後、先頭バイト `0x81–0x9F` / `0xE0–0xFC` は 2B、それ以外は 1B として同期走査し、最後に `textIdx === text.length && pos === bytes.length` をアサート（不一致時は安全側 `'unsupported'`）。
- **`majorityEol` 既定値**: ファイル内改行数が 0 件、または CRLF 数と LF 数が同数の場合は `'\r\n'` を採用する。
- **`spliceBytes(original, replacements, encoding)`**:
  - `encoding === 'shift_jis'` で非 ASCII バイト（`> 0x7F`）を含む `replacement` を渡された場合は例外送出。
  - 全置換種別に `priority` を明示割り当て：`10` = 空値挿入（長さ 0）、`20` = 既存値の置換／行削除、`30` = 末尾追加行挿入（長さ 0）。同一 `byteStart` では長さ 0 の空値挿入が必ず先行するよう `(byteStart ASC, priority ASC)` でソートし、`prev.byteEnd <= curr.byteStart` をアサートする。

### 4.2 `iniPatcher.ts`（コメント先行・厳格数値・ギア増減・書き出し前自己検証）
- **重複セクション・先頭キー（`actools IniFile.cs` 一次確認準拠）**:
  - 最初の `[SECTION]` より前に現れるキー行は無視し、編集対象に含めない（非破壊保持）。
  - 同名セクションが再出現した場合は **セクション全体を後勝ちで置き換え**（先の同名セクション内のキーは破棄し `duplicateSections` へ警告記録）。`allEntriesInActiveSection` は最後に確定した同名セクション内の全キー出現行のみを保持する。
- **コメント先行判定**: 行全体から最初に `;` または直前が `:` でない `//` を探して `codePart` を切り出し、その範囲内でのみ `[SECTION]` や `KEY = VALUE` を解析する（`FOO ;old=1` 誤認防止）。
- **空値の空白割当規則**: `KEY=` の直後からコメント開始手前まですべて `[ \t\r\u3000]` の場合（空値）、その空白すべてをコメント前ギャップ（`trailing`）へ割り当て、`eqGapAfter = ''`・`valByteStart = valByteEnd = charToByte[eqIndex + 1]` とする。したがって `KEY= ;c` へ `10` を書き込むと必ず `KEY=10 ;c` となる。
- **厳格数値パーサ＆単一 `formatDecimal` 関数（`Number()` 単独禁止）**:
  - 全経路（INI・LUT・貼付・スナップショット）で `STRICT_NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/` による検証を必須とし、`Number.isFinite(n) && Math.abs(n) < 1e15` を満たさない値は不正とする（`''`, `' '`, `'0x10'`, `'.'`, `'e5'`, `'Infinity'` をすべて排除）。
  - スカラー数値キーの元値が不正数値の場合も編集不可＋`base-data` 警告とする。`kind === 'integer'` の項目で元値が小数（例 `12000.5`）だった場合は読込時警告を出しつつ `number` 相当として編集可能にする。
  - 数値書式化は全モジュール共通の単一関数 `formatDecimal(value, digits)` に統一し、`toFixed(digits)` から小数末尾ゼロと末尾 `.` を除去したうえで **`-0` は必ず `"0"` へ正規化** する。
  - 桁数算出は正規表現マッチグループから `Math.max(0, (frac?.length ?? 0) - Number(exp ?? 0))` とする。
- **ギア段数 `COUNT` 増減**:
  - 元ファイルに `COUNT` がない、または `GEAR_1..baseCount` に欠番がある場合は、段数 +/- UI を無効化（`base-data` 警告表示）。
  - 段数を減らした際は、**`k > count` となった `GEAR_k` の `iniValues['drivetrain.ini']['GEARS']['GEAR_k']` パッチおよび `addedGears[k]` を即時破棄**する（これにより再増加時に AC-02-3 どおり元のベース行が復元され、孤立パッチも残らない）。
  - 減少後または復元後に `count === baseCount && Object.keys(addedGears).length === 0` となったら `gearsOverride` を `undefined` へ正規化。
  - 新規追加ギア（`baseCount < k <= count`）の未入力状態は **`addedGears` にキーが存在しない** ことで統一表現する（バリデータが未入力エラーとして検出）。
  - 削除行が末尾改行なしの最終行を含む場合は、直前残存行の `lineContentByteEnd` から EOF まで削除して末尾改行なしを維持（Diff に `eofNewlineException: true` 明示）。
  - 追加アンカーは削除されない最大の既存 `GEAR_j`（なければ `COUNT` 行）とし、`=` 前後空白と改行コードを継承。
- **書き出し前自己検証（NFR-05 安全弁・INI＋LUT 共通）**:
  - ZIP 生成直前に各編集済み INI および LUT の出力バイト列を再パースし、① INI はパッチした全キーの値が意図した書式文字列と一致し、元ファイルとの行差分がパッチ対象行＋ギア追加/削除行（および末尾改行例外時の直前行）のみであること、② LUT は `row-patch` なら対象行以外のバイト不変、`reconstruct` なら再パース結果が意図した全 `(x, y)` 行列と一致することを検証。不一致時はダウンロードをブロックし内部整合エラーを表示する。

### 4.3 `lutPatcher.ts`（駆動損失マトリクス・再構成・Excel 貼付）
- **参照解決**: `engine.ini` `[HEADER] POWER_CURVE`（未指定時は `'power.lut'`）を `dataset.files` から完全一致 → 大文字小文字無視一致で検索し、見つかった実ファイルの `normalizedPath` を `lutEdit.fileName` とする（大小文字ずれは警告、ファイル欠落時はトルクカーブ編集パネル無効化＋警告）。
- **駆動損失モデル・UI・Diff 確定表（必須 2 解消）**:

| 状態 (`drivetrainLossPct`) | テーブル表示・編集列 | SVG グラフ表示 | 書出値・Diff 表示 | RPM 重複エラー対象 |
|---|---|---|---|---|
| `null`（控除なし・既定） | `RPM`（編集可）｜`トルク [Nm]`（編集可）｜`出力 [PS/kW]`（算出） | 実線：出力曲線 | `inputY` | `row-patch` 時は `x` を編集した行のみ / `reconstruct` 時は全行 |
| 数値（例 `13%`） | `RPM`（編集可）｜`入力（クランク）[Nm]`（編集可）｜`書出（ホイール実効）[Nm]`（読取専用 = `inputY × (1 - pct/100)`）｜`出力 [PS/kW]`（実効基準） | 実線：実効ホイール値 / 破線：入力クランク値 | `effectiveY`（ファイル書込実値）＋控除率表示 | `row-patch` 時は `x` を編集した行のみ（`y` 変換で既存重複を昇格させない） / `reconstruct` 時は全行 |

- **`row-patch → reconstruct` 統合規則**: 行追加・削除・手動ソート・貼付で `reconstruct` へ遷移する際、`baseRows` へ既存 `rowEdits` をすべてマージした控除前配列を `reconstructedRows` として確定し、`rowEdits` を破棄する（`drivetrainLossPct` は維持）。
- **LUT No-Op 規則**: `row-patch` で書式化後の `(formattedX, formattedY)` が元行 `(rawX, rawY)` と完全一致すれば該当 `rowEdits[rowIndex]` を除去し、全 `rowEdits` 空かつ `drivetrainLossPct == null` なら `lutEdit = undefined` に正規化。
- **再構成時の保持規則（FR-02-3 ①〜⑤ 準拠）**:
  - ① `preamble`（先頭コメント・空行、末尾 `\n` 欠如時は `majorityEol` 補完）と `postamble`（最終データ行以降のコメント・空行）を保持。
  - ② 改行コードは元ファイルの `majorityEol` を採用。
  - ③ 末尾改行の有無（`hasTrailingNewline`）を保持（`postamble` が空のとき `hasTrailingNewline === true` なら末尾に `majorityEol` を付与、`false` なら付与しない）。
  - ④ 区切り空白スタイルは元データ行の多数派（`|` または ` | `）を保持。未変更行は**数値トークンの元表記（`origRow.rawX`, `origRow.rawY`）のみを再利用**し、区切りは多数派スタイルで再生成する（消失する行間コメント・インラインコメント・行間空行・不正行の総数を `lut-reconstruct-table` Diff に明示）。
  - ⑤ 単独 `\r` や字下げコメントを一切出力しない。
- **Excel / CSV / TSV 貼付**: 全角数字・記号（`０-９．,，－−｜；\u3000`）を半角化 → ブロック全体で区切りを 1 回決定（`\t` → `|` → `;` → `,` → 空白）→ 区切りが `,` 以外のときは引用符なし 3 桁区切りカンマ `^\d{1,3}(,\d{3})+(\.\d+)?$` を除去（`,` 区切り時はクォート内のみ除去）→ 先頭の非数値行（最大 2 行）のみヘッダとしてスキップし、データ開始後の非数値行は**行番号付きエラー**を返す → 単位換算（`Nm` / `kgf·m × 9.80665` / `lb·ft × 1.355818`）。

### 4.4 `zipDirectory.ts`・`archive.ts`・`hash.ts`（中央ディレクトリ主導・境界検証・CP437）
- **EOCD / ZIP64 / 中央ディレクトリ境界検証**:
  - `File.slice()` の戻り値は毎回 `buf.byteLength === expectedLen` を検証（範囲外サイレント切り詰め防止）。
  - EOCD 末尾 65,557B 探索 → 分割 ZIP（`disk !== 0`）拒否 → ZIP64 EOCD Locator / ZIP64 EOCD / Extra `0x0001` 解析（`MAX_SAFE_INTEGER` 超過拒否）→ **`cdOffset + cdSize === eocdOrZip64Offset`** を検証。
  - 総エントリ `<= 10,000`、CD `<= 16 MB`。
- **ファイル名デコード**:
  - ① Extra Field `0x7075`（Info-ZIP Unicode Path）が存在し **`version === 1` かつ `crc32(rawNameBytes) === extra.nameCrc32`** なら UTF-8 採用 → ② `gpFlag & 0x0800` なら厳格 UTF-8 → ③ 純 ASCII → ④ 厳格 UTF-8 → ⑤ 厳格 CP932（警告） → ⑥ **自前 256 要素 CP437 テーブル**で変換（`TextDecoder('ibm437')` は使わない）。
- **パス検証順序（親フォルダ誤拒否防止）**:
  1. `\` → `/` 正規化。ディレクトリエントリ除外。
  2. アーカイブ全体で即拒否: `..` / `.` / 空セグメント、先頭 `/`、ドライブレター（`/^[a-zA-Z]:/`）、Unix symlink（`((extAttr >>> 16) & 0xF000) === 0xA000`）。
  3. **OS ゴミ除外を文字種チェックより先に実行**（`__MACOSX/**`, `Thumbs.db`, `desktop.ini`, `.DS_Store`, `Icon\r`）。
  4. `car.ini` 一意特定（0 件・2 件以上エラー、単体 `data.acd` 専用案内）。
  5. **`data` ルート内のエントリのみ**に対して、制御文字 `[\x00-\x1f\x7f]`・任意セグメント内 `:`（NTFS ADS）・完全重複/NFC 衝突を拒否し、大文字小文字重複に警告。件数 `<= 500`・申告非圧縮合計 `<= 50 MB` を確認。
- **Stage 2 抽出＆ZIP ボム完全防御**:
  - 全対象エントリの物理区間 `[localHeaderOffset, dataOffset + compressedSize)` について、① `dataOffset = localHeaderOffset + 30 + localNameLen + localExtraLen`、② `dataOffset + compressedSize <= cdOffset`、③ **エントリ間で物理区間が一切重ならないこと** を検証。
  - ローカルヘッダでシグネチャ・暗号化ビット 0・`localMethod === cd.method`・`localRawNameBytes` 完全一致を確認。圧縮方式 `9`（Deflate64）には専用エラー文言「Deflate64 圧縮には未対応です。Windows 標準 ZIP 圧縮等で再圧縮してください」を表示。
  - **`method === 0`（stored）**: **`cd.compressedSize === cd.uncompressedSize`** を検証し、ペイロード長一致・累計 `<= 50 MB`・IEEE CRC32 一致を確認。
  - **`method === 8`（deflate）**: `out = new Uint8Array(cd.uncompressedSize)` を事前確保し、`new fflate.Inflate` へ 4 KB チャンクで `push`（`try/catch` で破損 ZIP エラー捕捉）。`written > cd.uncompressedSize || totalBytes > 50 MB` で即ループ中断。展開後 `written === cd.uncompressedSize` かつ自前 IEEE CRC32 一致を検証。
  - ZIP 読込・フォルダ読込ともに `NotReadableError` を捕捉し、ループ内で `loadGeneration` を確認して古い読込を破棄。
- **フォルダ読込・単体ファイルドロップ**:
  - 走査上限：総エントリ `10,000`・深さ `16`。`data` ルート確定後、`arrayBuffer()` 読込前に `File.size` 合計 `<= 50 MB`・件数 `<= 500` を検証。
  - 単体 `data.acd` → 暗号化案内、その他単体非 ZIP ファイル（例: `car.ini` 単体）→ 「展開済み `data` フォルダまたは `.zip` を選択してください」エラー。
- **ZIP 書出＆ファイル名サニタイズ**:
  - 格納辞書は `Object.create(null)` で構築（`__proto__` 欠落防止）。`fflate.zipSync` を未編集 `[bytes, { level: 0 }]`・編集済 `[bytes, { level: 1 }]` で実行（高速＆Worker/`blob:` 不要）。
  - ファイル名サニタイズ: `[\\/:*?"<>|\x00-\x1f\x7f]` → `_`、前後空白＆末尾 `.` 除去、Windows 予約名（`CON/PRN/AUX/NUL/COM1-9/LPT1-9`）は先頭 `car_` 付与、空なら `fsae_data`、**コードポイント単位（`Array.from(s).slice(0, 64).join('')`）で 64 文字上限**（サロゲートペア分断防止）、`_${YYYYMMDD_HHmm}.zip` 付与。
- **`baseHash`（`src/core/hash.ts`）**:
  - 相対パスを POSIX `/`・Unicode NFC 正規化し、**UTF-8 バイト列の辞書順比較**（`compareUint8Array`）でソート。`utf8(path) + 0x00 + uint64BE(bytes.byteLength) + bytes` を連結して SHA-256 算出。各ファイル単体の SHA-256 も `fileHashes` に保持。

### 4.5 タイヤグリップ再現性同期（必須 5 ＋ M2 解消・`src/core/physics.ts`）
- **配置確定**: 選択中コンパウンドの **フロント（`[FRONT(_n)]`）とリア（`[REAR(_n)]`）それぞれ独立** に「縦グリップ倍率」「横グリップ倍率」スライダーを配置する。
- **対象キー**: 縦 = 存在する非ゼロ `{DX_REF, DX0}`、横 = 存在する非ゼロ `{DY_REF, DY0}`（`DX1`/`DY1` は荷重感度勾配のため詳細モード専用）。
- **スライダー操作時の書き込み順序（M2 確定・誤 `diverged` 防止）**:
  1. グループ内の非ゼロ既存キーのうち書き出し桁数 `d_p` 最大（同点時は `|orig_p|` 最大）の代表キー $p$ に対し、`current_p = formatDecimal(orig_p * M, d_p)` を算出して書き込む。
  2. 代表キーの丸め後実効倍率 `m = Number(current_p) / orig_p` を求める。
  3. グループ内の他全非ゼロキー $i$ に対し、判定と同一の関数・計算経路で `current_i = formatDecimal(orig_i * m, d_i)` を算出して書き込む（これにより任意の `M` で 100% 再現性が成立する）。
- **再現性判定**:
  1. 代表キー $p$ から `m = Number(currentRaw_p) / orig_p` を算出。
  2. 全非ゼロ既存キー $i$ について `formatDecimal(orig_i * m, d_i) === currentRaw_i` が成り立てば **`{ status: 'synced', mult: m }`**、1 つでも不一致なら **`{ status: 'diverged' }`**（「個別編集済み（詳細モードで設定中）」表示＋同期スライダー無効化）。
- **リセットで再同期**: 対象軸・対象方向のキー群（例: `[FRONT]` の `DX_REF`, `DX0`）の `iniValues` パッチを一括削除して `100%`（元値）へ戻す。

### 4.6 スナップショット厳格構造検証・互換性判定（M1 必須 1 解消・`src/core/snapshot.ts`）
汎用的な深さ 5 / 総キー数 500 制限は廃止し、`SnapshotExportJson` 専用の厳格スキーマ検証関数を実装する（ベース生ファイル本体は一切含めない）。
1. **サイズ・JSON・プロトタイプ汚染防御**:
   - 入力バイトサイズ **1 MB 上限**。JSON 解析後、すべての階層で `Object.hasOwn` を用い、`__proto__` / `constructor` / `prototype` キーを含むオブジェクトは即エラー拒否。内部マップは `Object.create(null)` で構築。
2. **トップレベル完全一致検査**:
   - キー集合が `{ schemaVersion, baseHash, fileHashes, name, memo, updatedAt, filePatches }` の **7 キー完全一致** であること（未知キー・欠落キーは拒否）。
   - `schemaVersion === 1`（2 以上は「このアプリでは開けない新しい形式です」と拒否）。
   - `baseHash`: `/^[0-9a-f]{64}$/`。
   - `name`: 文字列（1〜100 文字）、`memo`: 文字列（0〜1,000 文字）、`updatedAt`: ISO 8601 形式かつ有効日時。
   - `fileHashes`: 500 件以下の辞書。各キーは §4.4 と同一の `data` 内相対パス規則を満たし、値は `/^[0-9a-f]{64}$/`。
3. **`filePatches` 厳格検証と適用可否分類（AC-06-3）**:
   - **`iniValues`**:
     - 各 `(file, section, key)` を現在のベースデータ上の全 `ParamDef`（動的セクション `FRONT_n` / `REAR_n` / `[FUEL]` / `[GRAPHICS]` および動的キー `GEAR_1..N` を含む、ただし `COUNT` は除外）で解決できるか照合し、解決不能な項目（`[HEADER] VERSION` 等）や元ファイルにキーが存在しない項目は **`inapplicable`** に隔離する（絶対に適用しない）。
     - 値の型・形式を `ParamDef.kind` ごとに検証（数値・整数は `STRICT_NUMBER_RE` & `|v| < 1e15`、`vector3` は `{ kind: 'vector3', parts }` で `parts.length === 3` かつ各非 null 要素が `STRICT_NUMBER_RE`、文字列は禁止文字なし・CP932 非 ASCII 禁止）。不正値を含む項目はエラーまたは適用不可として隔離。
   - **`gearsOverride`**:
     - `count` は整数で `1..8`（現在ベースが 9 段以上なら `1..baseCount` 可）。
     - `addedGears` の各キー `k` は `/^\d+$/` かつ `baseCount < Number(k) <= count`、値は正の `STRICT_NUMBER_RE` 文字列（空文字 `""` が入っていた場合は未入力扱い＝キーなしへ正規化）。
     - `iniValues` 内に `Number(k) > count` となる `GEAR_k` が含まれていた場合は矛盾項目として **`inapplicable`** に分類する。
   - **`lutEdit`**:
     - `mode === 'row-patch'` 時は `rowEdits` のみ許可（`reconstructedRows` 併存はエラー）、`mode === 'reconstruct'` 時は `reconstructedRows` のみ許可（`rowEdits` 併存はエラー）。
     - `rowEdits` の各キーは `/^\d+$/` かつ `< baseLutRows.length`、`reconstructedRows` は **最大 1,000 行**（全 `x`, `y` が `STRICT_NUMBER_RE` かつ `>= 0`）。
     - `drivetrainLossPct` は `null`/`undefined`、または有限数値かつ **`0 < pct <= 50`**。
     - **LUT 行番号ずれ防止**: `fileHashes[lutFile]` が現在ベースの実 LUT ファイルハッシュと不一致の場合、`mode === 'row-patch'` の `rowEdits` は **`inapplicable`** に分類する。
     - **二重控除ガード**: `drivetrainLossPct != null` かつ `fileHashes[lutFile]` が現在ベースと不一致の場合、「控除済みの書き出しデータをベースにしている可能性があります（二重控除防止）」と警告表示し、**インポート確認画面での控除率適用チェックボックスを既定 OFF** にする。
4. **確認適用フロー**: `baseHash` 一致/不一致・適用可能件数・適用不可一覧・二重控除ガード選択肢をプレビューモーダルで提示し、ユーザー承認後にのみ Reducer へ適用する。

---

## 5. 複数タブ・永続化の状態遷移設計（必須 3 ＋ M6 解消・`src/storage/`）

- 対象ブラウザはすべて `BroadcastChannel` 対応のため `storage` イベントフォールバックは採用しない（`typeof BroadcastChannel !== 'undefined'` ガード付き）。
- `fsae_ac_persist_mode`（`localStorage` 単一フラグ）: 未設定 = `'off'`、`'on'` = 自動保存 ON、`'paused'` = データ残留のまま自動保存停止。
- **起動時**:
  - `'off'` なら `indexedDB.open()` を一切呼ばない。
  - `'paused'` なら自動復元せずヘッダーに「ブラウザに過去データあり（復元 / 消去）」バッジを表示。
  - `'on'` のみ DB を開いて復元する（`autosave.baseHash === base.baseHash` 必須）。**ただしフラグが `'on'` なのに DB が空（`onupgradeneeded` で `oldVersion === 0`、例: Safari ITP の 7 日自動削除）だった場合は、FR-06-1 準拠の「ブラウザの仕様等により前回保存データが消去されたため、初期状態で開始しました」通知バナーを表示する。**
- **DB 復活防止の 3 重防御**:
  1. 削除実行手順: ① `localStorage.removeItem('fsae_ac_persist_mode')` → ② `BroadcastChannel.postMessage(...)` → ③ `db.close()` → ④ `indexedDB.deleteDatabase('fsae-ac-editor-v1')`（`onblocked` 時は他タブを閉じる案内表示）。
  2. 全接続の `db.onversionchange`: 待機中自動保存タイマー破棄 → `persistenceMode = 'off'` 降格 → `db.close()`。
  3. `open()` の `onupgradeneeded`: `event.oldVersion === 0 && localStorage.getItem('fsae_ac_persist_mode') !== 'on'` なら `tx.abort()` して DB 新規作成を中止。
- **原子性と CAS**: `currentBase` 差し替え＋`currentAutosave` リセットは単一 `readwrite` TX で実行。全書込は `revision` CAS 検証付き。自動保存は `persistenceMode === 'on' && dirtySource === 'user' && syncConflict === null` のみ発火。
- **競合バナー選択肢**: ①「最新を読み直す」（`dirtySource: 'sync'` で再読込・連鎖なし）、②「このタブの内容で上書き保存」（確認のうえ `expectedRevision = remote.revision` で CAS 上書き）、③「自動保存を停止して作業続行」（このタブをメモリ専用へ降格）。
- **IDB 例外フォールバック**: `open` 失敗・`QuotaExceededError`・`InvalidStateError`・`SecurityError` 時は自動で `persistenceMode = 'memory-fallback'` へ切替し、`beforeunload` 有効化＋警告バナー表示。

### メッセージ種別 × 受信タブの状態 → 処理マトリクス

| 受信メッセージ | 受信タブ状態: `on`（自動保存 ON） | 受信タブ状態: `off` / `paused` / `memory-fallback` |
|---|---|---|
| `CLEAR_ALL`（全消去ボタン） | 待機タイマー破棄 → `db.close()` → `persistenceMode = 'off'` → **メモリ状態・パッチ・スナップショット一覧を初期プリセットへ全クリア**＋通知 | 待機タイマー破棄 → `db.close()` → `persistenceMode = 'off'` → **メモリ状態・パッチ・スナップショット一覧を初期プリセットへ全クリア**＋通知 |
| `STORAGE_DISCARDED`（ON→OFF 消去あり） | 待機タイマー破棄 → `db.close()` → `persistenceMode = 'off'`（**メモリ上の編集中作業は保持**、`beforeunload` 有効化＋通知） | `db.close()` → `persistenceMode = 'off'`（メモリ作業保持＋過去データバッジ消去） |
| `PERSIST_MODE_CHANGED`（`newMode`, `baseHash?`） | `newMode !== 'on'` なら待機タイマー破棄、`persistenceMode = newMode` に同期 | `newMode !== 'on'` はそのまま同期。**`newMode === 'on'` の場合は自タブの `dataset.baseHash` と DB 側 `baseHash` を比較し、一致時のみ `'on'` へ同期。不一致時は自動有効化せず、2 択バナー（「このタブの車両で DB を上書きして ON」／「このタブは OFF のまま続行」）を表示**（別車両への誤パッチ書込防止） |
| `SAVED_REVISION`（`revision`, `baseHash`） | `revision > myRevision` なら待機タイマー破棄 → `syncConflict` バナー表示（自動保存停止） | 無視（メモリ運用中） |
| `BASE_REPLACED`（`revision`, `baseHash`） | 待機タイマー破棄 → `syncConflict`（別車両に置換された旨）バナー表示（自動保存停止） | 無視（メモリ運用中） |

---

## 6. 付録 A: パラメータ定義マスター表（`src/core/schema.ts` 実体・必須 4 解消）

※すべての数値項目に共通ハード上限 `|val| < 1e15` を適用。`schemaDecimals` はファイル単位での基準桁数（書出時は `Math.max(origDecimals, schemaDecimals)`）。動的セクション関数: `resolveFuel(key)` = `car.ini` で `[FUEL]` に `key` があれば `[FUEL]`、なければ `[GRAPHICS]`；`resolveTyreF` / `resolveTyreR` = 選択中コンパウンド `0 → FRONT/REAR`, `n → FRONT_n/REAR_n`。

### Tab 1: 車体・重量・慣性（`body`）
| id | file | section | key | kind | UI単位⇄ファイル単位 | schemaDecimals | hard 範囲 (ファイル単位) | soft 範囲 (ファイル単位) | mode | 備考・有効条件 |
|---|---|---|---|---|---|---|---|---|---|---|
| `car.mass` | `car.ini` | `[BASIC]` | `TOTALMASS` | number | kg ⇄ kg | 1 | `> 0` | `150..450` | easy | ドライバー込・燃料抜とされる注記 |
| `susp.wheelbase` | `suspensions.ini` | `[BASIC]` | `WHEELBASE` | number | mm ⇄ m (`×1000 / ÷1000`) | 4 | `> 0` | `1.3..2.2` | easy | — |
| `susp.cg_location` | `suspensions.ini` | `[BASIC]` | `CG_LOCATION` | number | % ⇄ ratio (`×100 / ÷100`) | 4 | `0..1` | `0.30..0.65` | easy | 前軸荷重比とされる注記 |
| `car.fuel` | `car.ini` | `resolveFuel('FUEL')` | `FUEL` | number | L ⇄ L | 2 | `>= 0`（かつ `<= MAX_FUEL`） | `0..100` | easy | — |
| `car.max_fuel` | `car.ini` | `resolveFuel('MAX_FUEL')` | `MAX_FUEL` | number | L ⇄ L | 2 | `> 0` | `2..120` | easy | — |
| `car.steer_lock` | `car.ini` | `[CONTROLS]` | `STEER_LOCK` | number | deg ⇄ deg | 1 | `> 0` | `90..540` | easy | — |
| `car.steer_ratio` | `car.ini` | `[CONTROLS]` | `STEER_RATIO` | number | 比 ⇄ 比 | 2 | `> 0` | `2..25` | easy | — |
| `car.inertia` | `car.ini` | `[BASIC]` | `INERTIA` | vector3 | `[幅W(m), 高H(m), 長L(m)]` | 3 | 各成分 `> 0` | 各 `0.2..6.0` | detail | 慣性モーメント相互換算補助付き |
| `car.screen_name` | `car.ini` | `[INFO]` | `SCREEN_NAME` | string | 文字列 | 0 | 禁止文字なし | `,` 警告 | detail | ASCII→非ASCII警告 / CP932禁止 |
| `car.linear_steer` | `car.ini` | `[CONTROLS]` | `LINEAR_STEER_ROD_RATIO` | number | m/rad相当 ⇄ 同 | 6 | `> 0` | `0.0001..0.05` | detail | — |
| `car.ffmult` | `car.ini` | `[CONTROLS]` | `FFMULT` | number | 倍率 ⇄ 倍率 | 3 | `>= 0` | `0.5..10` | detail | — |
| `car.steer_assist` | `car.ini` | `[CONTROLS]` | `STEER_ASSIST` | number | 倍率 ⇄ 倍率 | 3 | `>= 0` | `0..2` | detail | — |
| `car.consumption` | `car.ini` | `resolveFuel('CONSUMPTION')` | `CONSUMPTION` | number | 係数 ⇄ 係数 | 6 | `>= 0` | `0..0.02` | detail | — |
| `car.pickup_f` / `car.pickup_r` | `car.ini` | `[RIDE]` | `PICKUP_FRONT_HEIGHT` / `PICKUP_REAR_HEIGHT` | number | mm ⇄ m | 4 | `-2..2` | `-0.5..0.5` | detail | — |

### Tab 2: サスペンション・アライメント（`suspension`・対象ファイル `suspensions.ini`）
| id | section | key | kind | UI単位⇄ファイル単位 | schemaDecimals | hard 範囲 (ファイル単位) | soft 範囲 (ファイル単位) | mode | 有効条件 |
|---|---|---|---|---|---|---|---|---|---|
| `susp.arb_f` / `susp.arb_r` | `[ARB]` | `FRONT` / `REAR` | number | N/mm ⇄ N/m (`÷1000 / ×1000`) | 2 | `>= 0` | `0..300000` | easy | — |
| `susp.f_track` / `r_track` | `[FRONT]` / `[REAR]` | `TRACK` | number | mm ⇄ m | 4 | `> 0` | `0.9..1.6` | easy | — |
| `susp.f_spring` / `r_spring` | `[FRONT]` / `[REAR]` | `SPRING_RATE` | number | N/mm ⇄ N/m | 1 | `> 0` | `10000..200000` | easy | コイル×MR²電卓補助付き |
| `susp.f_rod` / `r_rod` | `[FRONT]` / `[REAR]` | `ROD_LENGTH` | number | mm ⇄ m | 4 | `-0.5..0.5` | `-0.1..0.1` | easy | ACコメント基準注記 |
| `susp.f_camber` / `r_camber` | `[FRONT]` / `[REAR]` | `STATIC_CAMBER` | number | deg ⇄ deg | 2 | `-15..15` | `-5..1` | easy | — |
| `susp.f_damp_*` / `r_damp_*` | `[FRONT]` / `[REAR]` | `DAMP_BUMP`, `DAMP_REBOUND`, `DAMP_FAST_BUMP`, `DAMP_FAST_REBOUND` | number | N·s/m ⇄ 同 | 1 | `>= 0` | `0..20000` | easy | `0` 許容（ヒーブ分担対応） |
| `susp.f_toe` / `r_toe` | `[FRONT]` / `[REAR]` | `TOE_OUT` | number | mm ⇄ m | 5 | `-0.1..0.1` | `-0.01..0.01` | detail | 符号未確定注記 |
| `susp.f_basey` / `r_basey` | `[FRONT]` / `[REAR]` | `BASEY` | number | m ⇄ m | 4 | `-1..1` | `-0.5..0.5` | detail | CG式両説注記 |
| `susp.f_hub` / `r_hub` | `[FRONT]` / `[REAR]` | `HUB_MASS` | number | kg ⇄ kg | 2 | `>= 0` | `2..30` | detail | — |
| `susp.f_prog` / `r_prog` | `[FRONT]` / `[REAR]` | `PROGRESSIVE_SPRING_RATE` | number | N/m/m ⇄ 同 | 1 | `>= 0` | `0..500000` | detail | — |
| `susp.f_bs_rate` / `r_bs_rate` | `[FRONT]` / `[REAR]` | `BUMP_STOP_RATE` | number | N/mm ⇄ N/m | 1 | `>= 0` | `0..500000` | detail | — |
| `susp.f_bs_up/dn` / `r_bs_up/dn` | `[FRONT]` / `[REAR]` | `BUMPSTOP_UP`, `BUMPSTOP_DN` | number | mm ⇄ m | 4 | `>= 0` | `0..0.15` | detail | — |
| `susp.f_packer` / `r_packer` | `[FRONT]` / `[REAR]` | `PACKER_RANGE` | number | mm ⇄ m | 4 | `>= 0` | `0..0.2` | detail | — |
| `susp.f_thresh_*` / `r_thresh_*` | `[FRONT]` / `[REAR]` | `DAMP_FAST_BUMPTHRESHOLD`, `DAMP_FAST_REBOUNDTHRESHOLD` | number | m/s ⇄ m/s | 4 | `>= 0` | `0..0.5` | detail | — |
| `susp.heave_f_*` / `heave_r_*` | `[HEAVE_FRONT]` / `[HEAVE_REAR]` | `ROD_LENGTH`, `SPRING_RATE`, `PROGRESSIVE_SPRING_RATE`, `BUMP_STOP_RATE`, `BUMPSTOP_UP`, `BUMPSTOP_DN`, `PACKER_RANGE`, `DAMP_BUMP`, `DAMP_FAST_BUMP`, `DAMP_FAST_BUMPTHRESHOLD`, `DAMP_REBOUND`, `DAMP_FAST_REBOUND`, `DAMP_FAST_REBOUNDTHRESHOLD` | number | 各コーナーと同単位 | 各コーナーと同桁 | `>= 0`（`ROD_LENGTH` のみ `-0.5..0.5`） | 各コーナー準拠 | detail | セクション存在時のみ表示 |
| `susp.f_wb_*` / `r_wb_*` | `[FRONT]` / `[REAR]` | `WBCAR_TOP_FRONT`, `WBCAR_TOP_REAR`, `WBCAR_BOTTOM_FRONT`, `WBCAR_BOTTOM_REAR`, `WBTYRE_TOP`, `WBTYRE_BOTTOM`, `WBCAR_STEER`, `WBTYRE_STEER` | vector3 | `[X(m), Y(m), Z(m)]` | 4 | 各 `-3..3` | 各 `-1.5..1.5` | detail | **`TYPE === 'DWB'` 時のみ表示**（非 DWB は非表示＋理由明示） |

### Tab 3: パワーユニット・駆動系（`powertrain`）
| id | file | section | key | kind | UI単位⇄ファイル単位 | schemaDecimals | hard 範囲 (ファイル単位) | soft 範囲 (ファイル単位) | mode |
|---|---|---|---|---|---|---|---|---|---|
| `eng.limiter` | `engine.ini` | `[ENGINE_DATA]` | `LIMITER` | integer | rpm ⇄ rpm | 0 | `> 0`（かつ `> MINIMUM`） | `5000..18000` | easy |
| `eng.minimum` | `engine.ini` | `[ENGINE_DATA]` | `MINIMUM` | integer | rpm ⇄ rpm | 0 | `>= 0`（かつ `< LIMITER`） | `500..4000` | easy |
| `eng.coast_torque` | `engine.ini` | `[COAST_REF]` | `TORQUE` | number | Nm ⇄ Nm | 2 | `>= 0` | `0..200` | easy |
| `eng.inertia` | `engine.ini` | `[ENGINE_DATA]` | `INERTIA` | number | kg·m²相当 ⇄ 同 | 4 | `> 0` | `0.002..0.2` | detail |
| `eng.limiter_hz` | `engine.ini` | `[ENGINE_DATA]` | `LIMITER_HZ` | integer | Hz ⇄ Hz | 0 | `>= 0` | `10..100` | detail |
| `eng.altitude` | `engine.ini` | `[ENGINE_DATA]` | `ALTITUDE_SENSITIVITY` | number | 係数 ⇄ 係数 | 3 | `>= 0` | `0..1` | detail |
| `eng.coast_rpm` | `engine.ini` | `[COAST_REF]` | `RPM` | integer | rpm ⇄ rpm | 0 | `> 0` | `3000..18000` | detail |
| `eng.coast_nl` | `engine.ini` | `[COAST_REF]` | `NON_LINEARITY` | number | 係数 ⇄ 係数 | 3 | `0..1` | `0..1` | detail |
| `eng.dmg_rpm` | `engine.ini` | `[DAMAGE]` | `RPM_THRESHOLD` | integer | rpm ⇄ rpm | 0 | `> 0` | `6000..20000` | detail |
| `eng.dmg_k` | `engine.ini` | `[DAMAGE]` | `RPM_DAMAGE_K` | number | 係数 ⇄ 係数 | 3 | `>= 0` | `0..50` | detail |
| `dt.gear_r` | `drivetrain.ini` | `[GEARS]` | `GEAR_R` | number | 比 ⇄ 比 | 3 | **`< 0`** | `-6..-0.5` | easy |
| `dt.gear_n` | `drivetrain.ini` | `[GEARS]` | `GEAR_1`..`GEAR_N` | number | 比 ⇄ 比 | 3 | `> 0` | `0.5..6.0` | easy |
| `dt.final` | `drivetrain.ini` | `[GEARS]` | `FINAL` | number | 比 ⇄ 比 | 3 | `> 0` | `1.5..12.0` | easy |
| `dt.diff_power` / `diff_coast` | `drivetrain.ini` | `[DIFFERENTIAL]` | `POWER` / `COAST` | number | % ⇄ ratio (`×100 / ÷100`) | 3 | `0..1` | `0..1` | easy |
| `dt.diff_preload` | `drivetrain.ini` | `[DIFFERENTIAL]` | `PRELOAD` | number | Nm相当 ⇄ 同 | 2 | `>= 0` | `0..200` | easy |
| `dt.traction` | `drivetrain.ini` | `[TRACTION]` | `TYPE` | enum | `RWD/FWD/AWD/AWD2` | 0 | enum 一致 | — | detail |
| `dt.up_time` / `dn_time` / `cutoff` | `drivetrain.ini` | `[GEARBOX]` | `CHANGE_UP_TIME`, `CHANGE_DN_TIME`, `AUTO_CUTOFF_TIME` | integer | ms ⇄ ms | 0 | `>= 0` | `0..500` | detail |
| `dt.shifter` | `drivetrain.ini` | `[GEARBOX]` | `SUPPORTS_SHIFTER` | boolean01 | ON/OFF ⇄ 1/0 | 0 | `0` または `1` | — | detail |
| `dt.gb_inertia` | `drivetrain.ini` | `[GEARBOX]` | `INERTIA` | number | 係数 ⇄ 係数 | 4 | `>= 0` | `0..0.2` | detail |
| `dt.clutch_tq` | `drivetrain.ini` | `[CLUTCH]` | `MAX_TORQUE` | number | Nm ⇄ Nm | 1 | `> 0` | `50..2000` | detail |
| `dt.as_up` / `as_dn` | `drivetrain.ini` | `[AUTO_SHIFTER]` | `UP` / `DOWN` | integer | rpm ⇄ rpm | 0 | `>= 0` | `1000..18000` | detail |
| `dt.dsp_active` / `dsp_overrev` | `drivetrain.ini` | `[DOWNSHIFT_PROTECTION]` | `ACTIVE` (boolean01) / `OVERREV` (integer) | boolean01 / integer | ON/OFF / rpm | 0 | `0\|1` / `>= 0` | `0..2000` | detail |

### Tab 4: タイヤ・ブレーキ（`tyreBrake`）
| id | file | section | key | kind | UI単位⇄ファイル単位 | schemaDecimals | hard 範囲 (ファイル単位) | soft 範囲 (ファイル単位) | mode |
|---|---|---|---|---|---|---|---|---|---|
| `tyre.f_name` / `r_name` | `tyres.ini` | `resolveTyreF` / `resolveTyreR` | `NAME` | string | 文字列 | 0 | 禁止文字なし | `,` 警告 | easy |
| `tyre.f_width` / `r_width` | `tyres.ini` | `resolveTyreF` / `resolveTyreR` | `WIDTH` | number | mm ⇄ m | 4 | `> 0` | `0.12..0.35` | easy |
| `tyre.f_radius` / `r_radius` | `tyres.ini` | `resolveTyreF` / `resolveTyreR` | `RADIUS` | number | mm ⇄ m（外径併記） | 4 | `> 0`（かつ `> RIM_RADIUS`） | `0.18..0.35` | easy |
| `tyre.f_rate` / `r_rate` | `tyres.ini` | `resolveTyreF` / `resolveTyreR` | `RATE` | number | N/mm ⇄ N/m | 1 | `> 0` | `30000..300000` | easy |
| `tyre.f_damp` / `r_damp` | `tyres.ini` | `resolveTyreF` / `resolveTyreR` | `DAMP` | number | N·s/m ⇄ 同 | 1 | `>= 0` | `50..2500` | easy |
| `tyre.f_p_static` / `r_p_static` | `tyres.ini` | `resolveTyreF` / `resolveTyreR` | `PRESSURE_STATIC` | number | psi ⇄ psi | 1 | `> 0` | `4..40` | easy |
| `tyre.f_p_ideal` / `r_p_ideal` | `tyres.ini` | `resolveTyreF` / `resolveTyreR` | `PRESSURE_IDEAL` | number | psi ⇄ psi | 1 | `> 0` | `6..45` | easy |
| `tyre.f_dx_ref` / `r_dx_ref` / `dy_ref` | `tyres.ini` | `resolveTyreF` / `resolveTyreR` | `DX_REF`, `DY_REF` | number | 係数 ⇄ 係数 | 4 | `> 0` | `0.5..3.0` | detail（easyは倍率同期UI） |
| `tyre.f_dx0` / `r_dx0` / `dy0` | `tyres.ini` | `resolveTyreF` / `resolveTyreR` | `DX0`, `DY0` | number | 係数 ⇄ 係数 | 4 | `> 0` | `0.5..3.0` | detail（easyは倍率同期UI） |
| `tyre.f_rim` / `r_rim` | `tyres.ini` | `resolveTyreF` / `resolveTyreR` | `RIM_RADIUS` | number | mm ⇄ m | 4 | `> 0`（かつ `< RADIUS`） | `0.10..0.25` | detail |
| `tyre.f_ang_inertia` / `r_ang_inertia` | `tyres.ini` | `resolveTyreF` / `resolveTyreR` | `ANGULAR_INERTIA` | number | kg·m² ⇄ 同 | 4 | `> 0` | `0.02..2.0` | detail |
| `tyre.f_fz0` / `r_fz0` | `tyres.ini` | `resolveTyreF` / `resolveTyreR` | `FZ0` | number | N ⇄ N | 1 | `> 0` | `300..5000` | detail |
| `tyre.f_ls_x/y` / `r_ls_x/y` | `tyres.ini` | `resolveTyreF` / `resolveTyreR` | `LS_EXPX`, `LS_EXPY` | number | 指数 ⇄ 指数 | 4 | `> 0` | `0.3..1.2` | detail |
| `tyre.f_dx1/dy1` / `r_dx1/dy1` | `tyres.ini` | `resolveTyreF` / `resolveTyreR` | `DX1`, `DY1` | number | 係数 ⇄ 係数 | 5 | `-1..1` | `-0.2..0.1` | detail |
| `tyre.f_camber_gain` / `dcamber_0/1` | `tyres.ini` | `resolveTyreF` / `resolveTyreR` | `CAMBER_GAIN`, `DCAMBER_0`, `DCAMBER_1` | number | 係数 ⇄ 係数 | 4 | `-100..100` | — | detail |
| `tyre.f_fla/falloff` / `r_*` | `tyres.ini` | `resolveTyreF` / `resolveTyreR` | `FRICTION_LIMIT_ANGLE`, `FALLOFF_LEVEL`, `FALLOFF_SPEED` | number | deg / 係数 | 3 | `>= 0` | — | detail |
| `tyre.f_p_gain` / `r_p_gain` | `tyres.ini` | `resolveTyreF` / `resolveTyreR` | `PRESSURE_SPRING_GAIN`, `PRESSURE_D_GAIN` | number | N/m/psi / 係数 | 5 | `>= 0` | — | detail |
| `brk.max_torque` | `brakes.ini` | `[DATA]` | `MAX_TORQUE` | number | Nm ⇄ Nm | 1 | `> 0` | `100..5000` | easy |
| `brk.front_share` | `brakes.ini` | `[DATA]` | `FRONT_SHARE` | number | % ⇄ ratio (`×100 / ÷100`) | 4 | `0..1` | `0.30..0.90` | easy |
| `brk.cockpit_adj` | `brakes.ini` | `[DATA]` | `COCKPIT_ADJUSTABLE` | boolean01 | ON/OFF ⇄ 1/0 | 0 | `0\|1` | — | easy |
| `brk.adj_step` | `brakes.ini` | `[DATA]` | `ADJUST_STEP` | number | step ⇄ step | 2 | `>= 0` | `0.1..5.0` | easy |
| `brk.handbrake` | `brakes.ini` | `[DATA]` | `HANDBRAKE_TORQUE` | number | Nm ⇄ Nm | 1 | `>= 0` | `0..3000` | detail |

### LUT 項目定義（`POWER_CURVE` 参照 `.lut`・`powertrain` タブ）
| id | 対象 | 項目 | kind | UI単位⇄ファイル単位 | schemaDecimals | hard 範囲 | soft 範囲 | mode | 備考 |
|---|---|---|---|---|---|---|---|---|---|
| `lut.rpm` | `POWER_CURVE` LUT | `x`（回転数） | number | rpm ⇄ rpm | 0（小数入力時は元桁数と 2 の大きい方上限） | `>= 0`（かつ重複禁止） | `0..20000` | easy | 点数 2 以上・最大 1,000 行 |
| `lut.torque` | `POWER_CURVE` LUT | `y`（トルク） | number | Nm ⇄ Nm（貼付時は `kgf·m` / `lb·ft` 換算可） | 2 | `>= 0` | `0..500` | easy | 駆動損失控除適用時は実効値 `y*(1-pct/100)` 書出 |
| `lut.loss_pct` | `lutEdit` メタ | `drivetrainLossPct` | number | % ⇄ % | 1 | `0 < pct <= 50`（または `null`） | `5..25` | easy | 既定候補 `13%`・1 回適用/取消可 |
