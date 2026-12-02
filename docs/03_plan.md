# Phase 3 実装計画・タスク分割書 (`docs/03_plan.md`)

- **作成日**: 2026-12-02（改訂: ラウンド 2 条件付き LGTM の必須 5 点＋推奨 7 点すべて反映済み）
- **ステータス**: ユーザー承認済み（2026-12-02・Opus 5.5 コード監査は最大 3 ラウンド）
- **参照ドキュメント**: `docs/00_research.md`, `docs/01_requirements.md`（承認済み）, `docs/02_design.md`（承認済み・Vitest `*.dom.test.ts` 規約・テスト一覧同期済み）

---

## 1. 実装戦略とマイルストーン分割（依存関係順・循環依存ゼロ）

ボトムアップ順に **8 段階（M1 → M2 → M3 → M4 → M5 → M6a → M6b → M7）** へ分割する。
各マイルストーン完了時に Windows PowerShell 5.1 互換のコマンド（`npm.cmd` / `npx.cmd`、ブレース展開や `&&` 不使用）で型チェックと該当テストの全通過を確認してから次へ進む。

```mermaid
flowchart LR
  M1["M1: 基盤・CI・スモークテスト"] --> M2["M2: types / codec / paths / hash / ini / lut"]
  M2 --> M3["M3: schema / physics / validator / setup / patchApplier / diff / snapshot / preset"]
  M2 --> M4["M4: zipDirectory / archive / zipCrafter / roundtrip"]
  M3 --> M4
  M3 --> M5["M5: idb / tabSync / persistence / reducer / Context"]
  M4 --> M5
  M5 --> M6a["M6a: Layout / 共通UI / ReviewExport / SnapshotModal"]
  M6a --> M6b["M6b: 4タブ / chartGeometry / 4SVG / LutPasteModal"]
  M6b --> M7["M7: 本番ビルド / 実機検証 / Opusコード監査"]
```

---

## 2. マイルストーン別タスク・完了条件

### M1: プロジェクト基盤・ビルド・CI・スモークテスト
- **作成・更新ファイル**:
  - `.nvmrc`（`26`）、`.gitattributes`（`* text=auto eol=lf`、`*.zip binary` で Windows 自動 CRLF 化を防止）
  - `.gitignore` 更新（実データ誤コミット防止のため `*.zip` と `local-data/` を追記）
  - `package.json`（依存は `docs/02_design.md` §1.2 の実測ベース `^` 指定とし、**`package-lock.json` で厳密固定**。`scripts`: `"dev": "vite"`, `"build": "vite build"`, `"preview": "vite preview"`, `"typecheck": "node scripts/typecheck.mjs"`, `"test": "vitest run"`, `"verify:dist": "node scripts/verify-dist.mjs"`, `"verify:all": "node scripts/verify-all.mjs"`）
  - `package-lock.json`（`npm.cmd install` により生成・CI の `npm ci` および `setup-node` キャッシュ必須成果物）
  - `tsconfig.app.json`, `tsconfig.test.json`（`types: ["node", "vite/client"]`）, `tsconfig.node.json`（いずれも `composite` なし、`isolatedModules`/`verbatimModuleSyntax`/`strict` 明示）
  - `vite.config.ts`（`base` 正規化、`apply: 'build'` の `head-prepend` CSP プラグイン、`build.modulePreload.polyfill: false`、Vitest 5 `test.projects` 統一規約）：
    - `core`: `{ extends: true, test: { name: 'core', environment: 'node', include: ['src/__tests__/*.test.ts'], exclude: ['src/__tests__/*.dom.test.ts'] } }`
    - `dom`: `{ extends: true, test: { name: 'dom', environment: 'jsdom', setupFiles: ['fake-indexeddb/auto', 'src/__tests__/setupDom.ts'], include: ['src/__tests__/*.dom.test.ts', 'src/__tests__/*.test.tsx'] } }`（※Node 26 組み込み `localStorage` と衝突した場合は `execArgv: ['--no-experimental-webstorage']` を設定）
  - `index.html`（システム日本語フォント、外部 URL 0 件、`#boot-fallback` CSS 1.5s 遅延表示）
  - `src/index.css`, `src/main.tsx`（`#boot-fallback` 即時 `remove()`）, `src/App.tsx`（最小スモーク初期画面）
  - `src/__tests__/setupDom.ts`（`afterEach(cleanup)` 明示、必要に応じて `URL.createObjectURL` / `revokeObjectURL` スタブ）
  - `src/__tests__/smoke.core.test.ts`（`core` プロジェクト疎通確認）
  - `src/__tests__/smoke.dom.test.ts`（`dom` プロジェクト疎通確認：`crypto.subtle`, `localStorage`（Node 26 との衝突なし確認）, `indexedDB` (`fake-indexeddb` を **`vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })`** 下で `open/put/get` 完走確認), `BroadcastChannel`（`afterEach` で `close()`）, `File.prototype.arrayBuffer`, `window.isSecureContext` の実動作を検証）
  - `scripts/typecheck.mjs`, `scripts/verify-all.mjs`（Windows CVE-2024-27980 の `EINVAL` を回避するため `spawn('npm.cmd')` を使わず、`createRequire` で各パッケージの `package.json` の `bin` から絶対パスを解決し、JS なら `spawnSync(process.execPath, [binPath, ...args])`、ネイティブバイナリ（TS 7 ネイティブ等）なら直接 `spawnSync(binPath, args)` で実行し、`status` / `error` / `signal` の 3 者を厳密判定する）
  - `scripts/verify-dist.mjs`（① `dist/index.html` の `<head>` 先頭に CSP `<meta>` が存在すること、② ファイル種別ごとの外部通信 0 件検査：HTML は w3.org 名前空間 URI（`svg`/`xhtml`/`mathml`/`xlink`）以外の `https?://` を全面禁止、CSS は `url(` と `@import` の `https?://` を禁止、JS は `import(` / `fetch(` / `new Worker(` / `importScripts(` 内の絶対 `https?://` URL を禁止し React エラー URL 文字列等の誤検知を防ぐ）
  - `.github/workflows/deploy.yml`（`environment: github-pages`, `cancel-in-progress: false`, `checkout@v7`, `setup-node@v7`, `npm ci`, `npm run typecheck`, `npx vitest run`, `configure-pages@v6` 先行、`VITE_BASE_PATH` 注入ビルド、`npm run verify:dist`, `upload-pages-artifact@v5`, `deploy-pages@v5`）
- **完了条件**:
  - `npm.cmd install`（初回のみ） → `npm.cmd run verify:all` が終了コード 0（スモークテスト 2 本通過含む）。
  - ※TS `7.0.2` でツール非互換が出た場合のみ、この時点で `typescript@6.0.3` へ切り替えて確認。

### M2: 基盤純粋モジュール（`types` / `codec` / `paths` / `hash` / `iniPatcher` / `lutPatcher`）
- **作成ファイル**:
  - `src/core/types.ts`（他の `src/core/*` を一切 import しない末端型定義。`ParamContext`, `DatasetFileEntry`, `CarDataset`, `DecodedTextFile`, `ByteReplacement`, `IniKeySpan`, `IniParsedDocument`, `LutRowSpan`, `LutParsedDocument`, `IniFieldPatch`, `FilePatches`, `SnapshotExportJson`, `StoredSnapshot`, `ParamDef`, `DiffEntry`, `FilePreviewModel`, `ValidationIssue`, `PersistMode` を定義）
  - `src/core/codec.ts`（自前 BOM 検出＋`ignoreBOM: true`、NUL 拒否、CP932 O(n) 走査＋終端アサート、`majorityEol` 既定 `\r\n`、`spliceBytes(original, replacements, encoding)`（`priority: 10/20/30` ＆ CP932 非 ASCII 拒否）、`parseStrictNumber`, `countSignificantDecimals`, 単一 `formatDecimal`（`-0 → "0"`））
  - `src/core/paths.ts`（共通パス正規化・検証モジュール：`\`→`/`、OS ゴミ先行除外、`..`/`.`/空セグメント/先頭 `/`/ドライブレター/制御文字/`:` 判定、NFC 正規化、ZIP 出力ファイル名のコードポイント 64 文字サニタイズ）
  - `src/core/hash.ts`（UTF-8 バイト列辞書順ソート＋`uint64BE` 連結 SHA-256 `computeBaseHash` および個別 `computeFileHash`）
  - `src/core/iniPatcher.ts`（コメント先行解析 `FOO ;old=1`、先頭セクション前キー無視、重複セクション全置換、`KEY= ;c` 空値空白割当、`vector3` 成分パッチ、ギア段数 `COUNT` 増減・重複 `GEAR_k` 全削除・欠番ガード・末尾改行なし追加/削除例外、書き出し前自己検証 `verifyPatchedIni`）
  - `src/core/lutPatcher.ts`（`POWER_CURVE` 解決、`LutDataFile` 準拠パース、行パッチ・`preamble`/`postamble` 保持再構成・未変更数値トークン再利用・単独 `\r`/字下げコメント非出力、駆動損失非破壊変換、`row-patch→reconstruct` 統合、LUT No-Op 規則、Excel/CSV/TSV 貼付パーサ、書き出し前自己検証 `verifyPatchedLut`）
  - `src/__tests__/fixtures/anonymizedFsae.ts`（改行 `\r\n`・`\n`・`\u3000` をすべて明示エスケープ記述、生複数行テンプレート禁止。実車構造 41 ファイル構成を架空数値で再現）
  - `src/__tests__/fixtures/cp932Fixtures.ts`（生バイト列構築：`表=0x95,0x5C` / `ソ=0x83,0x5C` / `ポ=0x83,0x7C` / `能=0x94,0x5C`）
  - テスト（`core`）: `codec.test.ts`, `paths.test.ts`, `hash.test.ts`, `iniPatcher.test.ts`, `lutPatcher.test.ts`
- **完了条件**: `npm.cmd run typecheck` および `npx.cmd vitest run --project core codec paths hash iniPatcher lutPatcher` 全通過。

### M3: ドメイン層（`schema` / `physics` / `validator` / `setupChecker` / `patchApplier` / `diff` / `snapshot` / `preset`）
- **作成ファイル**:
  - `src/core/schema.ts`（付録 A 全 `ParamDef`＋LUT 定義、`resolveFuel`, `resolveTyreF/R`, `resolveKey`, `isEnabled`、`convertUiInputToFilePatch`）
  - `src/core/physics.ts`（`cuboidToMoi`/`moiToCuboid`、コイル×MR²・`lb/in` 換算、コーナーばね上質量・ライド固有振動数・バンプ/リバウンド別減衰比・ヒーブ参考値、シフト線図、PS/kW 換算、再現性グリップ同期 `deriveGripSyncState`＆代表キー経由書込 `computeSyncedGripValues`）
  - `src/core/validator.ts`（`user-edit` vs `base-data` 分離、キー間横断、LUT `x` 列重複 vs `reconstruct` 全行重複、禁止文字、LUT 点数 `< 2`、最大 RPM `< LIMITER` 警告、文字列 `,` 警告、追加ギア未入力エラー、ASCII→非 ASCII 警告、CP932 非 ASCII エラー、外部 `.lut` 参照（`POWER_CURVE`/`WEAR_CURVE`/`PERFORMANCE_CURVE`）の存在確認＆大小文字ずれ警告）
  - `src/core/setupChecker.ts`（`SHOW_CLICKS !== 0` 自動スキップ、`MIN`/`MAX` 欠落・デコード不可スキップ、LF/RF・LR/RR 展開、`FRONT_SHARE×100` `epsilon=1e-6`、変更前後分離）
  - `src/core/patchApplier.ts`（React 非依存の統合適用エンジン `applyFilePatches(dataset, filePatches)`＋自己検証）
  - `src/core/diff.ts`（`buildDiffEntries`, `buildFilePreviews`, `DiffEntry` 再エクスポート、CP932 安全プレビュー）
  - `src/core/snapshot.ts`（1 MB 上限、7 キー完全一致、`Object.hasOwn`＋`__proto__` 拒否、`Object.create(null)`、`ParamDef` ホワイトリスト、LUT 1,000 行上限、`fileHashes` 照合による `rowEdits` 隔離＆二重控除ガード、エクスポート JSON から内部 `id` 除外）
  - `src/core/preset.ts`（汎用架空 FSAE ICV サンプル一式・試用専用）
  - テスト（`core`）: `schema.test.ts`, `physics.test.ts`（シード付き PRNG 10,000 回グリップ同期、失敗時シード出力）, `validator.test.ts`, `setupChecker.test.ts`, `patchApplier.test.ts`, `diff.test.ts`, `snapshot.test.ts`（vector3＋200 行 LUT 回帰テスト・往復・`id` 非含有）, `preset.test.ts`
- **完了条件**: `npm.cmd run typecheck` および `npx.cmd vitest run --project core schema physics validator setupChecker patchApplier diff snapshot preset` 全通過。

### M4: 安全なアーカイブ入出力（ZIP 中央ディレクトリ主導・フォルダ走査・ラウンドトリップ）
- **作成ファイル**:
  - `src/core/zipDirectory.ts`（IEEE CRC32 テーブル、自前 256 要素 CP437 テーブル、EOCD 末尾 65,557B、分割 ZIP 拒否、ZIP64 EOCD/Locator/Extra `0x0001`、Extra `0x7075` `version===1`+CRC32、`cdOffset+cdSize===eocdOffset`、`File.slice` 長検証、物理区間重複検査）
  - `src/core/archive.ts`（`File.slice` ローカルヘッダ生ファイル名照合＋4 KB チャンク `fflate.Inflate`＋事前確保 `Uint8Array`＋CRC32 検証、method 0 サイズ一致、Deflate64 案内、`NotReadableError`・`loadGeneration` キャンセル、環境非依存のフォルダ走査コア、`Object.create(null)`＋`fflate.zipSync` `level: 0/1` 両形式＋`applyFilePatches` 自己検証）
  - `src/__tests__/fixtures/zipCrafter.ts`（手動バイナリ ZIP 構築ヘルパー）
  - テスト: `zipDirectory.test.ts`, `archive.test.ts`（親 100 MB `.kn5` 区間への `slice`/`arrayBuffer` 非呼出スパイ検証、2 出力形式エントリ名、フォルダ vs ZIP `baseHash` 一致、`NotReadableError`/`loadGeneration`）, `roundtrip.test.ts`（匿名化 41 ファイル両出力形式 100% バイト一致、1 キー編集 1 行差分、**50 ファイル／合計 1 MB 合成データによる NFR-04 性能計測：ウォームアップ 1 回破棄＋3 回中央値**で読込・再計算・ZIP 生成それぞれローカル `< 1000ms` / CI `< 3000ms`）, `localRealZip.test.ts`（`describe.runIf(Boolean(process.env.LOCAL_REAL_DATA_ZIP))`、Node `fs.openAsBlob()` で実車 `data.zip` の無編集 100% バイト一致＆1 キー編集検証。既定スキップ・実車数値をログやスナップショットへ出力しない）, `folderWalk.dom.test.ts`（`dom`：`readEntries` 100 件分割ループ・深さ 16・親フォルダのモック 100 MB `.kn5` に対し `file()`/`arrayBuffer()` が呼ばれないこと・`data` 内 `File.size` 上限・単体ドロップ拒否）
- **完了条件**: `npm.cmd run typecheck` および `npx.cmd vitest run zipDirectory archive roundtrip folderWalk` 全通過。

### M5: ブラウザ永続化コントローラ（IndexedDB CAS）・複数タブ同期・React 状態管理
- **作成ファイル**:
  - `src/storage/idb.ts`（`fsae-ac-editor-v1`、既定 OFF 時 `open()` 不呼出、`onupgradeneeded` DB 復活防止、全接続 `onversionchange`、単一 TX ベース置換、CAS `revision` 検証、`oldVersion===0` 消失検知、`onblocked` 通知）
  - `src/storage/tabSync.ts`（`BroadcastChannel('fsae-ac-editor-sync')` 5 種メッセージ送受信＋確実な `close()`）
  - `src/storage/persistence.ts`（React 非依存の永続化コントローラ：自動保存デバウンスタイマー、§5 の 5 種メッセージ×状態遷移表、起動時 4 パターン、ON→OFF 2 択、削除 4 ステップ手順、`PERSIST_MODE_CHANGED('on')` 別車両不一致 2 択ガード、`QuotaExceededError`/`SecurityError` メモリフォールバック）
  - `src/state/workspaceReducer.ts`（`dirtySource`、No-Op 判定＆整数丸め表示値、個別/全/ギア/LUT リセット、ギア `COUNT` 減少時 `k>count` パッチ破棄＆`undefined` 正規化、駆動損失適用/取消、グリップ同期書込＆リセット再同期、読込失敗時状態非破壊、`CLEAR_ALL` 受信時初期プリセット復元）
  - `src/state/WorkspaceContext.tsx`（薄い React 接続層：`WorkspaceStateContext` / `WorkspaceDispatchContext` 分割、メモリオーバーレイ Selector、Review/Export 時遅延バイト生成、`beforeunload`、`persistence.ts` バインド）
  - テスト: `workspaceReducer.test.ts`（`core`）＋ `idb.dom.test.ts`, `tabSync.dom.test.ts`, **`persistence.dom.test.ts`**（`dom`：`toFake: ['setTimeout', 'clearTimeout', 'Date']`、テスト毎 `new IDBFactory()`、スパイによる `QuotaExceededError`/`SecurityError` 注入、削除 vs 自動保存待機レースで DB 復活ゼロ、起動 4 パターン、5 種メッセージ遷移＆`PERSIST_MODE_CHANGED('on')` 別車両不一致ガード、`afterEach` 全チャネル `close()`）
- **完了条件**: `npm.cmd run typecheck` および `npx.cmd vitest run workspaceReducer idb tabSync persistence` 全通過。

### M6a: レイアウト・共通 UI・確認/書き出し画面・スナップショットモーダル
- **作成ファイル**:
  - `src/components/layout/`: `Header.tsx`, `TabNav.tsx`, `Banners.tsx`
  - `src/components/common/`: `ParamField.tsx`, `Vector3Field.tsx`, `ImportDropZone.tsx`, `ConfirmModal.tsx`
  - `src/components/tabs/ReviewExportTab.tsx`
  - `src/components/modals/SnapshotModal.tsx`
  - `src/App.tsx`（M6a 結合）
  - テスト: `src/__tests__/uiAcceptance.test.tsx`（M6a 段階では **`ParamField` 単体描画＋reducer への直接 dispatch 注入** により検証：AC-03-1 モード切替値保持、AC-05-1 編集エラー時 `button.disabled === true`・元データ異常時 `button.disabled === false`、AC-05-2 `setup.ini` 参考警告、FR-01-2 試用サンプルバナー、FR-05-3 個別/全リセット、FR-05-4 出力形式連動ガイド切替、NFR-02 ツールチップ＆未定義グレー表示、大文字小文字重複ファイル名警告、編集中上書き確認ダイアログ、AC-06-3 JSON インポート確認前自動上書き防止）
- **完了条件**: `npm.cmd run typecheck` および `npx.cmd vitest run uiAcceptance` 全通過。

### M6b: 4 編集タブ・純粋グラフ座標計算・4 種 SVG 可視化・Excel 貼付モーダル
- **作成ファイル**:
  - `src/core/chartGeometry.ts`（React/DOM 非依存の SVG 座標・軸目盛り・ポリライン計算：`getBBox`/`ResizeObserver` 不使用）
  - `src/components/charts/`: `CgSideViewSvg.tsx`, `WishboneFrontViewSvg.tsx`, `PowerCurveSvg.tsx`, `ShiftChartSvg.tsx`
  - `src/components/modals/LutPasteModal.tsx`
  - `src/components/tabs/`: `BodyTab.tsx`, `SuspensionTab.tsx`, `PowertrainTab.tsx`, `TyreBrakeTab.tsx`
  - `src/App.tsx`（全 5 タブ本結合）
  - テスト: `src/__tests__/chartGeometry.test.ts`（`core`）＋ `uiAcceptance.test.tsx` 拡充（M6a の直接 dispatch テストを **実際の 4 タブ操作へ置換・統合** し、全 4 タブのかんたん/詳細両モード描画確認、および **AC-04-1：匿名化フィクスチャ読込後に 4 タブ主要項目を実操作編集し SVG および物理指標 DOM が更新されること（ローカル `< 1000ms`, CI `< 3000ms`）** を検証）
- **完了条件**: `npm.cmd run verify:all` 全通過（既定実行 25 テストスイート全通過＋ビルド＋CSP 検証）。

### M7: 最終実機検証・本番プレビュー E2E・Opus 5.5 コード監査・README 整備
- **実施項目**:
  1. `npm.cmd run verify:all` の完全通過を確認。
  2. **実車 `data.zip` ローカル専用バイト一致検証**: `$env:LOCAL_REAL_DATA_ZIP='<スクラッチ内data.zipパス>'; npx.cmd vitest run --project core localRealZip` を実行し、実車 41 ファイル無編集 100% バイト一致＆1 キー編集 1 行差分を検証（数値はログ出力しない）。
  3. **本番ビルド実ブラウザ確認（Windows 環境：Chrome / Edge / Firefox（通常窓＋プライベート窓での IndexedDB フォールバック）で確認。※Desktop Safari は Windows 実機不可のため未検証、モバイル `.zip` フォールバックは DevTools エミュレーションのみ・実機未検証として最終報告に明記）**:
     - `VITE_BASE_PATH=/claudeGemini/` でビルド＋`vite preview` 起動し、サブパス配信で表示・アセット読込が崩れないこと
     - 試用プリセット→4 タブ編集→全 4 種 SVG 更新→実車 `data.zip` 読込→Diff/`setup.ini` 警告→ZIP & JSON ダウンロードが CSP 違反 0 件・Network 外部通信 0 件・コンソールエラー 0 件で動作すること
     - DevTools で NFR-04（読込・再計算・ZIP 生成 `< 1s`）を実測
     - 実ブラウザ 2 タブで AC-06-1（全消去の他タブ連動・IndexedDB 空確認）／AC-06-2（同時編集競合バナー）、保存 OFF 未保存変更ありでの `beforeunload`、ON→OFF 時の消去確認ダイアログを確認
     - `dist/index.html` を `file://` で直接開き 1.5 秒後に `#boot-fallback` が表示されること、平文 HTTP（LAN IP）で非 Secure Context バナーが表示されること
  4. **Claude Opus 5.5（`xhigh`）による Phase 4 コード監査**: `docs/00_research.md`, `docs/01_requirements.md`, `docs/02_design.md` と実装コード全体を突き合わせて監査し、指摘を修正・再検証。
  5. **`README.md` の UTF-8 全面書き直し**: 既存 `README.md`（UTF-16LE BOM 付き・34 バイト）を追記ではなく **UTF-8（BOM なし・LF）で全面書き直し**、アプリ概要・ローカル起動・GitHub Pages 初回設定手順（リポジトリ Settings → Pages → Source を **GitHub Actions** へ設定するユーザー事前作業）を記載。
  6. ※Git 運用ルールに従い、M1〜M7 中は勝手に `git add`/`commit`/`push` を行わない（M1 の骨組み段階で意図せず公開デプロイされることも防止）。

---

## 3. 変更・新規作成ファイル一覧（総括）

| 区分 | ファイル数 | ファイルパス |
|---|---|---|
| 設定・CI・検証スクリプト | 13 | `.nvmrc`, `.gitattributes`, `package.json`, `package-lock.json`, `tsconfig.app.json`, `tsconfig.test.json`, `tsconfig.node.json`, `vite.config.ts`, `index.html`, `scripts/typecheck.mjs`, `scripts/verify-dist.mjs`, `scripts/verify-all.mjs`, `.github/workflows/deploy.yml` |
| エントリ・スタイル | 3 | `src/main.tsx`, `src/index.css`, `src/App.tsx` |
| コアドメイン（`src/core/`） | 17 | `types.ts`, `codec.ts`, `paths.ts`, `hash.ts`, `iniPatcher.ts`, `lutPatcher.ts`, `schema.ts`, `physics.ts`, `chartGeometry.ts`, `validator.ts`, `setupChecker.ts`, `patchApplier.ts`, `diff.ts`, `zipDirectory.ts`, `archive.ts`, `snapshot.ts`, `preset.ts` |
| 永続化・状態（`src/storage/`, `src/state/`） | 5 | `storage/idb.ts`, `storage/tabSync.ts`, `storage/persistence.ts`, `state/workspaceReducer.ts`, `state/WorkspaceContext.tsx` |
| UI コンポーネント（`src/components/`） | 18 | `layout/{Header,TabNav,Banners}.tsx`, `common/{ParamField,Vector3Field,ImportDropZone,ConfirmModal}.tsx`, `charts/{CgSideViewSvg,WishboneFrontViewSvg,PowerCurveSvg,ShiftChartSvg}.tsx`, `tabs/{BodyTab,SuspensionTab,PowertrainTab,TyreBrakeTab,ReviewExportTab}.tsx`, `modals/{LutPasteModal,SnapshotModal}.tsx` |
| テスト・フィクスチャ・設定（`src/__tests__/`） | 30 | `setupDom.ts`, `fixtures/{anonymizedFsae,cp932Fixtures,zipCrafter}.ts` + `core` テスト 20 本（`smoke.core`, `codec`, `paths`, `hash`, `iniPatcher`, `lutPatcher`, `schema`, `physics`, `chartGeometry`, `validator`, `setupChecker`, `patchApplier`, `diff`, `snapshot`, `preset`, `zipDirectory`, `archive`, `roundtrip`, `workspaceReducer`, `localRealZip`（※既定スキップ））+ `dom` テスト 6 本（`smoke.dom`, `folderWalk.dom`, `idb.dom`, `tabSync.dom`, `persistence.dom`, `uiAcceptance`） |
| 既存ファイル更新 | 2 | `.gitignore`（`*.zip`, `local-data/` 追記）、`README.md`（UTF-16LE → UTF-8 全面書き直し。※`GEMINI.md` は変更なし） |

---

## 4. 要件・受入基準トレーサビリティマトリクス（全件網羅）

| 要件 / 受入基準 | 担当モジュール | テスト / 検証手段 |
|---|---|---|
| **FR-01-1 / AC-01-1**（41 ファイル両出力形式 100% バイト一致） | `zipDirectory.ts`, `archive.ts`, `codec.ts` | `roundtrip.test.ts` + M7 `localRealZip.test.ts` |
| **FR-01-1 / AC-01-2**（不正入力・ZIP スリップ拒否・失敗時状態維持・Windows `\` ZIP） | `zipDirectory.ts`, `archive.ts`, `workspaceReducer.ts` | `zipDirectory.test.ts`, `archive.test.ts`, `workspaceReducer.test.ts` |
| **FR-01-1 / AC-01-3**（親 100MB `.kn5` 非読込・`data` 内 50MB/500 件・親 `data.acd` 通知・編集中上書き確認） | `zipDirectory.ts`, `archive.ts`, `ImportDropZone.tsx` | `archive.test.ts`, `folderWalk.dom.test.ts`（スパイ検証）, `uiAcceptance.test.tsx` |
| **FR-01-2**（試用サンプル内蔵＆3D モデル非含有バナー） | `preset.ts`, `Banners.tsx` | `preset.test.ts`, `uiAcceptance.test.tsx` |
| **FR-01-3**（全ファイル非破壊・UTF-8/CP932 保持・外部 `.lut` 存在/大小文字警告・大小文字重複ファイル名警告） | `codec.ts`, `archive.ts`, `validator.ts` | `codec.test.ts`, `validator.test.ts`, `roundtrip.test.ts`, `uiAcceptance.test.tsx` |
| **FR-01-4**（`data/` 入り／フラット 2 形式・サニタイズ＋日時ファイル名） | `paths.ts`, `archive.ts`, `ReviewExportTab.tsx` | `paths.test.ts`, `archive.test.ts`, `roundtrip.test.ts` |
| **FR-02-1 / AC-02-1, AC-02-2**（UTF-8/CP932 1 キー編集バイト不変・No-Op・丸め値表示） | `codec.ts`, `iniPatcher.ts`, `schema.ts` | `codec.test.ts`, `iniPatcher.test.ts`, `schema.test.ts`, `workspaceReducer.test.ts` |
| **FR-02-2 / AC-02-3**（欠落キー非追記・ギア `COUNT` 増減/復元/末尾改行例外） | `iniPatcher.ts`, `workspaceReducer.ts` | `iniPatcher.test.ts`, `workspaceReducer.test.ts`, `validator.test.ts` |
| **FR-02-3 / AC-02-4**（`POWER_CURVE` 解決・LUT 行パッチ・再構成・駆動損失・貼付） | `lutPatcher.ts` | `lutPatcher.test.ts`, `diff.test.ts` |
| **FR-03 / AC-03-1**（かんたん/詳細モード切替での値維持） | `Header.tsx`, `WorkspaceContext.tsx` | `uiAcceptance.test.tsx` |
| **FR-04 / AC-04-1**（4 タブ編集・全 4 SVG グラフ・物理指標・10,000 回グリップ同期） | `schema.ts`, `physics.ts`, `chartGeometry.ts`, `tabs/*`, `charts/*` | `schema.test.ts`, `physics.test.ts`, `chartGeometry.test.ts`, `uiAcceptance.test.tsx` |
| **FR-05-1 / AC-05-1**（編集エラー書出ブロック vs 元データ異常許容） | `validator.ts`, `ReviewExportTab.tsx` | `validator.test.ts`, `uiAcceptance.test.tsx` |
| **FR-05-2 / AC-05-2**（`setup.ini` 参考チェック・`SHOW_CLICKS !== 0` 除外・変更前後分離） | `setupChecker.ts`, `ReviewExportTab.tsx` | `setupChecker.test.ts`, `uiAcceptance.test.tsx` |
| **FR-05-3**（構造化 Diff・個別/全/ギア/LUT リセット・CP932 生プレビュー） | `diff.ts`, `workspaceReducer.ts`, `ReviewExportTab.tsx` | `diff.test.ts`, `workspaceReducer.test.ts`, `uiAcceptance.test.tsx` |
| **FR-05-4**（出力形式連動 AC 反映手順ガイド・`data.acd` 退避/Pack Data 注意） | `ReviewExportTab.tsx` | `uiAcceptance.test.tsx` + M7 実ブラウザ目視 |
| **FR-06-1, FR-06-3 / AC-06-1, AC-06-2**（既定 OFF・起動 4 パターン・DB 復活防止・全消去 2 タブ目クリア・競合検知） | `idb.ts`, `tabSync.ts`, `persistence.ts` | `idb.dom.test.ts`, `tabSync.dom.test.ts`, `persistence.dom.test.ts` + M7 実 2 タブ |
| **FR-06-2**（決定論的 SHA-256 `baseHash`・フォルダ vs ZIP 一致） | `paths.ts`, `hash.ts` | `hash.test.ts`, `archive.test.ts` |
| **FR-06-4 / AC-06-3**（JSON 差分限定・`id` 非含有・`baseHash`/`fileHashes` 不一致・確認前自動上書き防止・二重控除ガード） | `snapshot.ts`, `SnapshotModal.tsx` | `snapshot.test.ts`, `uiAcceptance.test.tsx` |
| **NFR-01**（外部通信 0 件・本番 `head-prepend` CSP） | `vite.config.ts`, `index.html` | `scripts/verify-dist.mjs` + M7 DevTools Network |
| **NFR-02**（日本語 UI・ツールチップ・未定義表示・ライトテーマ） | `components/**` | `uiAcceptance.test.tsx` + M7 実ブラウザ確認 |
| **NFR-03**（主要ブラウザ対応・GitHub Pages サブパス配信・`file://`/非 Secure 案内） | `vite.config.ts`, `index.html`, `Banners.tsx` | M7 Chrome/Edge/Firefox（通常＋プライベート）実機確認（※Safari・モバイル実機は未検証と明記） |
| **NFR-04**（50 ファイル / 1 MB で読込・再計算・ZIP 生成各 `< 1s`） | `archive.ts`, `patchApplier.ts`, `WorkspaceContext.tsx` | `roundtrip.test.ts`（50 ファイル/1 MB・中央値計測）+ M7 DevTools 実測 |
| **NFR-05**（無編集バイト一致・1 キー 1 行差分・書き出し前自己検証） | `patchApplier.ts`, `iniPatcher.ts`, `lutPatcher.ts` | `patchApplier.test.ts`, `roundtrip.test.ts` |
| **NFR-06**（宣言的 `ParamDef` スキーマ分離・純粋 Core 層） | `schema.ts`, `src/core/*` | `schema.test.ts`, `tsconfig`・Vitest `core` 独立実行 |
