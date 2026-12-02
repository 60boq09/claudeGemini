# Phase 0 事前調査レポート (`docs/00_research.md`)

- **確認日**: 2026-12-01
- **調査体制**:
  1. Gemini Hydrogen（一次検索ドラフト）
  2. Claude Opus 5.5（批判的レビュー：R1〜R12 指摘・Haiku 向け検索指示書策定）
  3. Claude Haiku High（裏取り・一次ソース/ソースコード/npm レジストリ実測）
- **重要な前提**:
  - Kunos 公式の車両データ仕様書（`assettocorsa.net` / AC SDK 公式ドキュメント）は Web 上で公開一次ソースへ到達不可だった。そのため、一次ソースは **CSP 公式ドキュメント（`cup.acstuff.club` / `acc-extension-config` wiki）**、**Content Manager 作者リポジトリ（`gro-ove/actools` / `gro-ove/ac-torque-helper`）**、**npm レジストリ / MDN / GitHub 公式リリース** を中心とし、未確定の AC ネイティブ仕様・両説ある項目は推測で断定せず並記する。

---

## 1. A0: INI / LUT 共通構文・文字コード（非破壊パーサ設計の前提）

Content Manager 実装（`gro-ove/actools` の `IniFile.cs` / `LutDataFile.cs`）および CSP INIpp README の確認結果。

| 項目 | 仕様・確認結果 | 出典 URL（2026-12-01 確認） | 確度 |
|---|---|---|---|
| **コメント記号（INI）** | `;` と `//` の両方がコメント（ただし `:` 直後の `//` 例: URL は除外）。行末コメントにも対応。値の途中に `;` や `//` があるとそこで値が切れる | [actools `IniFile.cs`](https://github.com/gro-ove/actools/blob/master/AcTools/DataFile/IniFile.cs), [INIpp README](https://github.com/ac-custom-shaders-patch/inipp) | 高（実装確認） |
| **値に使えない文字（ネイティブ AC）** | 標準 AC の ini 値では `[ ] ; , //` や複数行値が使えないと INIpp README に記載 | [INIpp README](https://github.com/ac-custom-shaders-patch/inipp) | 中 |
| **重複セクション・重複キー** | いずれも**後勝ち**（後のセクション・後の代入が前を上書き） | [actools `IniFile.cs`](https://github.com/gro-ove/actools/blob/master/AcTools/DataFile/IniFile.cs), [INIpp README](https://github.com/ac-custom-shaders-patch/inipp) | 高（実装確認） |
| **大文字・小文字の区別** | `IniFile.cs` は `Dictionary` に大文字小文字無視の比較子を指定しておらず区別する。キーと値は前後トリム、セクション名はトリムしない | [actools `IniFile.cs`](https://github.com/gro-ove/actools/blob/master/AcTools/DataFile/IniFile.cs) | 高（実装確認） |
| **改行コード** | `\n` 区切り。`\r` は空白扱いされるため **CRLF (`\r\n`)・LF (`\n`) の両方が動作**。ただし LUT で `\r` 単独は不正 | [actools `IniFile.cs`](https://github.com/gro-ove/actools/blob/master/AcTools/DataFile/IniFile.cs), [actools `LutDataFile.cs`](https://github.com/gro-ove/actools/blob/master/AcTools/DataFile/LutDataFile.cs) | 高（実装確認） |
| **文字コード・BOM** | `DataFileBase.Load()` は引数なし `File.ReadAllText` を使用。BOM 付き UTF-8 による先頭セクション破損の有無は Kunos 本体では確認不可。既存ファイルの編集時は **元の文字コード（UTF-8 / CP932）・BOM 有無・改行コード・末尾改行有無をそのまま保持** し（CP932 は文字単位解析→バイトオフセット対応表で ASCII 値範囲のみ置換）、v1 では新規ファイル生成は行わない | [actools `IniFile.cs`](https://github.com/gro-ove/actools/blob/master/AcTools/DataFile/IniFile.cs) | 中 |
| **LUT 構文** | `key|value` の 2 列パイプ区切り。`;` と `//` コメント（行末まで）および空行を許容。1 行に `|` が 2 つある行・単独 `\r`・先頭空白付きコメントは不正行リスクあり | [actools `LutDataFile.cs`](https://github.com/gro-ove/actools/blob/master/AcTools/DataFile/LutDataFile.cs), [CSP Suspension](https://cup.acstuff.club/docs/csp/cars/suspension) | 高（実装確認） |

### 設計への反映ルール
1. 非破壊パッチャーは元の行順序・コメント（`;` / `//`）・空行・未知キー・改行コード（CRLF/LF）をそのまま保持する。
2. キー検索時はまず元の表記（通常大文字）を優先して一致させ、元の表記を変えずに値のみを差し替える。
3. INI 値へ書き出す文字列には `;` や `//`、`[ ]` を含めないようサニタイズまたはバリデーションする。
4. 既存ファイルの書き出し時は **元の文字コード（UTF-8 / CP932）・BOM 有無・改行コード・末尾改行有無を保持** し、変更行以外のバイト列を改変しない（v1 では新規ファイル生成なし）。

---

## 2. Assetto Corsa 車両物理ファイルの調査結果（R1〜R9 の検証含む）

### 2.1 `data.acd` と展開済み `data/` フォルダの扱い（R9, A7）
- **`data.acd` の暗号化**: `data.acd` は暗号化・パックされたアーカイブであり、クライアントサイドの標準 Web アプリでは直接復号・展開できない。したがって本アプリは **Content Manager 等で展開済みの `data/` フォルダ（またはそれをまとめた ZIP）のみを入力対象** とする。
- **読み込み優先順位**:
  - コミュニティでは「`data.acd` と `data/` が両方ある場合、`data.acd` が優先され `data/` は無視されるため、`data.acd` を削除またはリネーム（例: `data.acd.bak`）する必要がある」という説が主流（ただし CM の設定で `data/` を読ませられるという言及もあり、公式一次記述は未確認）。
  - オンラインサーバー（ACSM 等）は `data.acd` 等に対してチェックサム検査を行うため、編集した `data/` はローカル検証用（`data.acd` 退避）または CM 開発者モード（*About > Version* 連打で DEV 有効化 → *Pack Data*）で再パックして使用する。
- **出典**:
  - [GTPlanet PC Mods スレッド](https://www.gtplanet.net/forum/threads/assetto-corsa-pc-mods-general-discussion.307899/)（低〜中）
  - [Emperor Servers ACSM Checksums](https://wiki.emperorservers.com/assetto-corsa-server-manager/checksums)（中）
  - [Elite Game Servers KB](https://elitegameservers.net/clientarea/knowledgebase/47/Checksum-mismatch-how-to-fix-it.html)（中）

### 2.2 `car.ini`（R1, R2, A1）

| キー | セクション | 単位 | 型・値域 | 必須か | 符号・座標規則・調査結果 | 出典 URL | 確度 |
|---|---|---|---|---|---|---|---|
| `TOTALMASS` | `[BASIC]` | kg（コミュニティ） | float | 確認不可 | 「ドライバー約 75kg を含み、燃料は含まない」とのコミュニティ記述 | [GTPlanet](https://www.gtplanet.net/forum/threads/assetto-corsa-pc-mods-general-discussion.307899/), [OverTake](https://www.overtake.gg/threads/how-racer-handles-weight-distribution.50006/) | 低 |
| `INERTIA` | `[BASIC]` | m（幅, 高さ, 長さの仮想直方体寸法とする説） | float × 3 | 確認不可 | **R1 解消（数学的軸定義の訂正）**: もし `X=幅(W), Y=高さ(H), Z=長さ(L)` の直方体なら、**X 軸回りがピッチ $\frac{1}{12}M(H^2+L^2)$、Y 軸回りがヨー $\frac{1}{12}M(W^2+L^2)$、Z 軸回りがロール $\frac{1}{12}M(W^2+H^2)$** となる（初期ドラフトのロール/ピッチ入れ替わりを修正）。※式に使われる質量が `TOTALMASS` かばね上質量か、および直方体か極慣性直接値かはコミュニティでも両説あり未確定 | [assettocorsamods.net](https://assettocorsamods.net/threads/vehicle-inertia-tensor.3107), [OverTake](https://www.overtake.gg/threads/center-of-gravity-inertia-of-rotating-car-etc.146786/) | 低（両説並記） |
| `INERTIA` | `[EXPLICIT_INERTIA]` | 確認不可（単位未確定） | float × 3 | 任意 | **R2**: changelog に「box 方式から explicit 方式へ切替可能」の記述あり。CSP の Extended Physics ページには記載なし。Kunos 本体の機能か適用バージョン・単位は公式未確認のため、アプリ上は参考計算・補助機能として慎重に扱う | [changelog (Scribd 二次)](https://www.scribd.com/document/636044240/changelog), [CSP Extended Physics](https://github.com/ac-custom-shaders-patch/acc-extension-config/wiki/Cars-%E2%80%93-Enabling-extended-physics) | 低 |
| `FUEL`, `MAX_FUEL`, `CONSUMPTION` | `[FUEL]` または `[GRAPHICS]`（実例では混在） | 確認不可 | float | 確認不可 | 実例では `[GRAPHICS]` 配下に記述された例（`FUEL=12`, `MAX_FUEL=50`）あり。セクション位置は読込元の実ファイルを尊重してパッチすべき | [assettocorsamods post 20340](https://assettocorsamods.net/goto/post?id=20340) | 低 |
| `GRAPHICS_OFFSET` | `[BASIC]` 等 | m 相当 | float × 3 | 確認不可 | 見た目車体位置のオフセット（`x, y, z`） | — | 低 |
| 車両ローカル座標系 | 全般 | m | — | — | CSP 公式ではホイール相対座標と車体座標系（原点 sprung CoG）が存在し Y 軸が上下。+Z が前か後か、+X が左か右かの明文化された一次記述は未取得 | [CSP COSMIC Suspension](https://cup.acstuff.club/docs/csp/cars/cosmic-suspension) | 確認不可（符号不明） |

### 2.3 `suspensions.ini`（R4, R5, A2）

| キー | セクション | 単位 | 型・値域 | 必須か | 符号・座標規則・調査結果 | 出典 URL | 確度 |
|---|---|---|---|---|---|---|---|
| `BASEY` | `[FRONT]` / `[REAR]` | **m** | float | 確認不可 | **R4（両説並記）**: CSP 公式は「Distance of CG from the center of the wheel in meters（通常負値、例 `-0.222`）」と定義し、式は `Rear Wheel Radius + BASEY = Rear CoG actual CG height` と記載。一方コミュニティ検索スニペットには減算式や「Y軸の高さ」とする別解釈もあり。よって GUI では **生値（m）を直接編集し、CG 高さは推定参考値（両説注意書き付き）** に留める | [CSP COSMIC Suspension](https://cup.acstuff.club/docs/csp/cars/cosmic-suspension), [OverTake BASEY](https://www.overtake.gg/threads/a-quick-survey-on-basey-of-kuno-and-mod-cars.258843/) | 高（単位・定義）/ 低（符号計算） |
| `SPRING_RATE` | `[FRONT]` / `[REAR]` | **N/m** | float | 確認不可 | ホイールレート（実バネ定数 $\times \text{MR}^2$ で算出して入力）。CSP 公式 COSMIC も `N/m` | [CSP COSMIC Suspension](https://cup.acstuff.club/docs/csp/cars/cosmic-suspension), [OverTake](https://www.overtake.gg/threads/suspension-upside-down-after-a-crash.166933/) | 中 |
| `DAMP_BUMP`, `DAMP_REBOUND`, `DAMP_FAST_*` | `[FRONT]` / `[REAR]` | **N·s/m** | float | 確認不可 | CSP 公式に「Damping: N sec/m (`DAMP_BUMP`)」と明記。ホイール基準かバネ基準かは公式未記載（フォーラムコメントはホイール基準と記載） | [CSP COSMIC Suspension](https://cup.acstuff.club/docs/csp/cars/cosmic-suspension) | 中（単位）/ 低（基準） |
| `TOE_OUT` | `[FRONT]` / `[REAR]` | **m** | float | 確認不可 | **R5**: CSP 公式は「chassis-side tie rod mount の lateral offset (m)」。別説で「steering arm の長さ (m)」。**正負の符号（+ がトーアウトかトーインか）は一次ソースで未確定** | [CSP COSMIC Suspension](https://cup.acstuff.club/docs/csp/cars/cosmic-suspension) | 中（単位）/ 確認不可（符号） |
| `WBCAR_*`, `WBTYRE_*` | `[FRONT]` / `[REAR]` | m（例示） | float × 3 | 確認不可 | **R5**: X/Y/Z の正負方向とエンジン側の左右自動ミラー規則は一次情報で未確認（CSP `HJ0_PARITY` は COSMIC 専用）。よって座標編集は詳細モードで数値の符号を保ったまま微調整できる表形式にとどめ、勝手なミラー反転ロジックを強制しない | [CSP COSMIC Suspension](https://cup.acstuff.club/docs/csp/cars/cosmic-suspension) | 確認不可 |
| `FRONT`, `REAR` | `[ARB]` | **N/m** | float | 確認不可 | 例 `100000` / `10000`。CSP 拡張 ARB では `EXTEND = 1` が必須 | [CSP Suspension](https://cup.acstuff.club/docs/csp/cars/suspension) | 中 |
| `PACKER_RANGE`, `WHEELBASE`, `CG_LOCATION`, `TRACK`, `ROD_LENGTH`, `STATIC_CAMBER` | `[BASIC]` / `[FRONT]` / `[REAR]` | m / deg 等 | float | 確認不可 | `PACKER_RANGE` はバンプストップ隙間（CSP `SEPARATE_BSH_GAPS=0` 時）。`CG_LOCATION`（前軸荷重比、例 `0.46`）や `TRACK`・`ROD_LENGTH` はコミュニティ実例のみ | [CSP Suspension](https://cup.acstuff.club/docs/csp/cars/suspension) | 中〜低 |

### 2.4 `engine.ini` / `power.lut`（R3, A3）

| キー | セクション | 単位 | 型・値域 | 必須か | 調査結果 | 出典 URL | 確度 |
|---|---|---|---|---|---|---|---|
| `power.lut` 全体 | ファイル | Nm vs RPM | `RPM|Torque` 2列 | 必須（NA/基本出力） | **R3（両説並記・重要）**: Kunos 公式回答は未到達。(a) コミュニティ（GTPlanet）では「**駆動輪（ホイール）トルク**。クランクは約15%高い」、および CM 作者の `ac-torque-helper` はエクスポート時に **`1 - 13/100`（駆動損失 13% 控除）を乗じて `power.lut` を生成**。(b) 一部投稿はクランクトルク説。**設計方針**: GUI 側で「**入力データの種類（ホイール実測値そのまま / クランク実測値から駆動損失%を自動控除して書き出し）**」を選択できるようにし、二重控除・ゼロ控除を防ぐ | [GTPlanet post-12788698](https://www.gtplanet.net/forum/threads/assetto-corsa-pc-mods-general-discussion.307899/post-12788698), [gro-ove/ac-torque-helper](https://github.com/gro-ove/ac-torque-helper) | 低〜中（両説並記） |
| `LIMITER`, `MINIMUM`, `INERTIA`, `ALTITUDE_SENSITIVITY` | `[ENGINE_DATA]` | rpm / — | int / float | 確認不可 | CSP Powertrain wiki には記載なし。`INERTIA` はコミュニティ例（`engine.ini` の `[ENGINE_DATA]` と `drivetrain.ini` の `[GEARBOX]` で配置が揺れる例あり） | [CSP Powertrain](https://github.com/ac-custom-shaders-patch/acc-extension-config/wiki/Cars-%E2%80%93-Powertrain), [参考 gist](https://gist.github.com/bradland/e598accc342debad4edeb4a571412136) | 低 |
| `RESPONSE_TIME`, `MECHANICAL_EFFICIENCY`, `IDLE_THROTTLE`, `IDLE_CUTOFF` | `[ENGINE_DATA]`（CSP） | s / 比率 / rpm | float | 任意（CSP） | CSP 拡張キー（例 `0.03`, `0.85`, `0.04`, `1800`） | [CSP Powertrain](https://github.com/ac-custom-shaders-patch/acc-extension-config/wiki/Cars-%E2%80%93-Powertrain) | 中（CSP） |
| `RPM`, `TORQUE`, `NON_LINEARITY` | `[COAST_REF]` | rpm / Nm相当 / 無次元 | float | 確認不可 | エンジンブレーキ設定（例 `RPM=7000`, `TORQUE=120`, `NON_LINEARITY=0`）。`COAST_CURVE` は `FROM_COAST_REF` / 数式 / `coast.lut` の 3 通り | [assettocorsamods post 20340](https://assettocorsamods.net/goto/post?id=20340), [GTPlanet](https://www.gtplanet.net/forum/threads/assetto-corsa-pc-mods-general-discussion.307899/) | 低 |

### 2.5 `drivetrain.ini`（A4）

| キー | セクション | 単位 | 型・値域 | 調査結果 | 出典 URL | 確度 |
|---|---|---|---|---|---|---|
| `TYPE` | `[TRACTION]` | — | `RWD` / `FWD` 等 | ICV 学生フォーミュラは原則 `RWD` | [参考 gist](https://gist.github.com/bradland/e598accc342debad4edeb4a571412136) | 中 |
| `COUNT`, `GEAR_R`, `GEAR_1..N`, `FINAL` | `[GEARS]` | 無次元比 | `GEAR_R` は負値 | **`COUNT` と `GEAR_n` の個数を必ず一致させる必要がある**（例: `COUNT=6` なら `GEAR_1`〜`GEAR_6`）。`GEAR_R` は負値（例 `-3.273`） | [参考 gist](https://gist.github.com/bradland/e598accc342debad4edeb4a571412136) | 中 |
| `CHANGE_UP_TIME`, `CHANGE_DN_TIME`, `AUTO_CUTOFF_TIME` | `[GEARBOX]` | **ms** | float | **重要表記修正**: 減少側は `CHANGE_DOWN_TIME` ではなく **`CHANGE_DN_TIME`**（単位 ms）。`SUPPORTS_SHIFTER` は `0/1` | [参考 gist](https://gist.github.com/bradland/e598accc342debad4edeb4a571412136), [TB Lab Changelog](https://www.modland.net/assetto-corsa-mods/apps/turbo-boost-lab-tuning-tool-for-assetto-corsa.html/changelog) | 中 |
| `[AUTOBLIP]`, `[AUTOCLUTCH]`, `[AUTO_SHIFTER]`, `[CLUTCH]` | 各セクション | ms / rpm / Nm | — | **表記注意**: `[AUTOBLIP]` はアンダースコアなし、`[AUTO_SHIFTER]` はアンダースコアあり。`[CLUTCH] MAX_TORQUE`（単位 Nm 推定） | [参考 gist](https://gist.github.com/bradland/e598accc342debad4edeb4a571412136) | 低 |
| `POWER`, `COAST`, `PRELOAD` | `[DIFFERENTIAL]` | 比率 (`0〜1`) / Nm（矛盾あり） | float | `POWER`/`COAST` は `0.0〜1.0`（`1.0=100%` ロック）。`PRELOAD` は実例無単位/コミュニティ Nm と矛盾 | [参考 gist](https://gist.github.com/bradland/e598accc342debad4edeb4a571412136) | 中〜低 |

### 2.6 `tyres.ini`（R6, R7, A5）

| 項目 | セクション | 仕様・調査結果 | 出典 URL | 確度 |
|---|---|---|---|---|
| **`VERSION`** | `[HEADER]` | 実例および CM 議論では **`VERSION=10`** が標準（TM7 から TM10 への移行）。11 以上の公式拡張有無は未確認 | [GTPlanet post-12838901](https://www.gtplanet.net/forum/threads/assetto-corsa-pc-mods-general-discussion.307899/post-12838901) | 低 |
| **外部 `.lut` 参照（R7）** | `[FRONT*]` / `[REAR*]` / `[THERMAL_*]` | `WEAR_CURVE`（FSAE 実車 MOD `mur-assettocorsa` で Hoosier 摩耗 LUT を使用確認）、`PERFORMANCE_CURVE`（`[THERMAL_FRONT]` 温度 vs グリップ倍率）、CSP 拡張の `CAMBER_SPRING_MULT`・`FALLOFF_LEVEL_CURVE`・`FALLOFF_SPEED_CURVE` 等が存在。**これら外部 `.lut` を含む未編集ファイルを ZIP 出力時に絶対欠落させない設計が必須** | [MUR FSAE GitLab commit](https://gitlab.eng.unimelb.edu.au/fwongkwok/mur-assettocorsa/-/commit/07ff084ffe1200666d41062774d16e39b08243f7), [CSP Tyre Physics](https://github.com/ac-custom-shaders-patch/acc-extension-config/wiki/Cars-%E2%80%93-Tyre-Physics), [CSP Tyre Thermal](https://github.com/ac-custom-shaders-patch/acc-extension-config/wiki/Cars-%E2%80%93-Tyre-Thermal-Models) | 中〜高 |
| **コンパウンド参照・差分** | `[FRONT]` / `[FRONT_n]` | v7/v10 全必須キーの網羅表・`COMPOUND_DEFAULT` `INDEX` の一次記載は未取得。実車両ファイルに存在するキー（`DX_REF`/`DY_REF` または `DX0`/`DY0`）を動的検出して編集対象にするのが安全 | [CSP Tyre Physics](https://github.com/ac-custom-shaders-patch/acc-extension-config/wiki/Cars-%E2%80%93-Tyre-Physics) | 未解決（動的検出で回避） |

### 2.7 `brakes.ini` / `setup.ini` / `ui_car.json`（R8, A6）

- **`brakes.ini`**:
  - セクション `[DATA]`: `MAX_TORQUE`（片輪側または基準トルク、例 `3000`）、`FRONT_SHARE`（比率 `0〜1`、例 `0.65`）、`COCKPIT_ADJUSTABLE`（`0/1`）、`ADJUST_STEP`（例 `0.5`）、`HANDBRAKE_TORQUE`。
  - CSP 拡張では `[_EXTENSION] ENABLE=1`, `USE_ADVANCED_SYSTEM=1`, `[DATA2] MAX_PRESSURE_SUM`（PSI）, `PEDAL_FORCE_REF`（kgf）も存在（[CSP Brakes](https://github.com/ac-custom-shaders-patch/acc-extension-config/wiki/Cars-%E2%80%93-Brakes)）。
- **`setup.ini` との干渉（R8）**:
  - 公式文書には記載がないものの、コミュニティ（OverTake / GTPlanet 報告）では **「`setup.ini` が定義されている項目では、`suspensions.ini` や `brakes.ini` の値を `setup.ini` の `MIN〜MAX` の範囲外にしても、ゲーム読込時に `setup.ini` 側の範囲・`DEFAULT` が優先される」** と報告されている（[OverTake brake thread](https://www.overtake.gg/threads/brake-feels-underpowered.152030/) 等）。
  - **設計への重大な示唆**: ベース車両の `data/` に `setup.ini` が含まれる場合、ユーザーが `suspensions.ini` 等で変更した値が `setup.ini` の `MIN〜MAX` から外れていたら **確認画面で警告アラートを表示** し（あるいは任意で `setup.ini` 連動/注意喚起し）、ゲーム上で反映されない罠を防ぐ必要がある。

---

## 3. npm 最新安定版と相互互換性（2026-12-01 実測値）

出典: `https://registry.npmjs.org/<pkg>/latest`（2026-12-01 取得）および `https://nodejs.org/en/about/previous-releases`。

| パッケージ | 最新安定版 | `engines.node` | 主な `peerDependencies` | 備考 |
|---|---|---|---|---|
| `vite` | **8.4.0** | `^20.19.0 \|\| >=22.12.0` | `esbuild ^0.27 \|\| ^0.28`, `@types/node` | Rolldown + Oxc ベース |
| `@vitejs/plugin-react` | **6.3.0** | `^20.19.0 \|\| >=22.12.0` | `vite ^8.0.0` | Vite 8 対応済み |
| `react` | **19.3.1** | `>=0.10.0` | なし | — |
| `react-dom` | **19.3.1** | なし | `react ^19.3.1` | — |
| `@types/react` | **19.3.3** | なし | `{}` | — |
| `typescript` | **7.0.2** | `>=16.20.0` | なし | 7系（互換性は実プロジェクトビルドで確認） |
| `tailwindcss` | **4.3.5** | なし | なし | — |
| `@tailwindcss/vite` | **4.3.5** | なし | `vite ^5.2.0 \|\| ^6 \|\| ^7 \|\| ^8` | Vite 8 対応済み |
| `vitest` | **5.1.2** | `^22.12.0 \|\| ^24.0.0 \|\| >=26.0.0` | `vite ^6.4.0 \|\| ^7.0.0 \|\| ^8.0.0` | Vite 8 / Node 26 対応済み |
| `jsdom` | **31.0.1** | `^22.22.2 \|\| ^24.15.0 \|\| >=26.0.0` | `@napi-rs/canvas ^1.0.13` | Node 26 対応済み |
| `@testing-library/react` | **16.3.3** | `>=18` | `react/react-dom ^18 \|\| ^19`, `@testing-library/dom ^10.0.0` | — |
| `fflate` | **0.8.3** | なし | なし | 軽量・依存なし |
| `jszip` | **3.10.2** | なし | なし | 過去 CVE（2021/2022）は 3.8.0 で修正済み範囲 |

- **ローカル Node 環境（`v26.13.0`）の確認（R12 解消）**:
  - `nodejs.org/en/about/previous-releases` により **Node 26（Lithium）は現役 LTS**（最新 `v26.14.0`）。Vite 8.4.0・Vitest 5.1.2・jsdom 31.0.1 の全 `engines.node` 要件を満たす。
- **Vite 8 移行ガイド（`https://vite.dev/guide/migration`）**:
  - `build.rollupOptions` → `build.rolldownOptions`、`manualChunks` のオブジェクト形式削除等の変更あり。通常の React + Tailwind CSS v4 構成では影響なし。
- **ZIP ライブラリ選定（`fflate` vs `jszip`）**:
  - `fflate@0.8.3` は極めて軽量（依存なし）かつ高速。ただし Windows 標準エクスプローラは ZIP の UTF-8 フラグ（bit 11）を環境により無視して CP932 扱いする場合がある（非 ASCII ファイル名の文字化け報告あり）。AC の `data/` 内ファイル名は標準すべて ASCII（`car.ini`, `power.lut` 等）のため実害は小さいが、もし非 ASCII ファイル名が含まれる場合は警告またはそのまま保持しつつ `fflate` 側で UTF-8 出力を行う。

---

## 4. ブラウザ API と GitHub Pages 仕様

### 4.1 フォルダ読込 API の制約（MDN / caniuse 確認）
- **ドラッグ＆ドロップ（`DataTransferItem.webkitGetAsEntry` / `readEntries`）**:
  - [MDN `webkitGetAsEntry`](https://developer.mozilla.org/en-US/docs/Web/API/DataTransferItem/webkitGetAsEntry): データ取得は `dragstart` / `drop` ハンドラ内でのみ可能（ハンドラ外や `await` 後に呼ぶと `null` になるため、**`drop` イベント内で同期的に全 `entry` を配列へ確保**してから非同期再帰走査すること）。
  - [MDN `readEntries`](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemDirectoryReader/readEntries): Chromium 系では 1 回の呼び出しで最大 100 件程度しか返さない場合があるため、**空配列 `[]` が返るまで `readEntries()` をループ呼び出し**する。
- **フォルダ選択ボタン（`input[webkitdirectory]`）**:
  - [MDN `webkitdirectory`](https://developer.mozilla.org/en-US/docs/Web/API/HTMLInputElement/webkitdirectory): Baseline 2025（Chrome / Edge / Firefox 50+ / Desktop Safari 11.1+ で対応）。※iOS Safari は caniuse 上で対応バージョン記載に矛盾あり、モバイルでは ZIP 選択をフォールバックとして案内する。
- **`window.showDirectoryPicker`（File System Access API）**:
  - [MDN `showDirectoryPicker`](https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker): Limited availability（Firefox / Safari 非対応）、HTTPS 必須、かつ直接書き戻しは**元データ上書き事故のリスク**があるため、**採用しない**（読込は `webkitdirectory` ＋ D&D ＋ `.zip`、書出は安全な ZIP ダウンロードに一本化）。

### 4.2 GitHub Pages デプロイ仕様
- **`base` パス（[Vite Static Deploy](https://vite.dev/guide/static-deploy)）**:
  - プロジェクトサイト（`https://<USER>.github.io/<REPO>/`）では `base: '/<REPO>/'` が推奨（ユーザー/カスタムドメインは `'/'`）。リポジトリ名に依存せずプレビューでも動かす場合、環境変数 `VITE_BASE_PATH` 等で切り替え可能にし、ローカル/相対配置にも対応できるよう設計する。
- **GitHub Actions 最新メジャー版（2026-12-01 GitHub Releases 確認）**:
  - `actions/configure-pages@v6`（v6.0.0）
  - `actions/upload-pages-artifact@v5`（v5.0.0）
  - `actions/deploy-pages@v5`（v5.0.1）
- **制約事項**:
  - GitHub Pages では COOP/COEP 等のカスタム HTTP ヘッダを設定できない（`SharedArrayBuffer` 不要の設計にするため問題なし）。
  - 本アプリは**完全クライアントサイド動作**とし、車両データを外部サーバーへ一切送信しない（チーム機密データの保護）。

---

## 5. 実車 `data.zip` の構造検証結果（2026-12-02 確認）

ユーザー提供のチーム実車 `data.zip`（全 41 ファイル）をローカル検証用スクラッチ領域で解析し、実データ固有の仕様・エッジケースを確認した（チーム機密保護のため具体数値ではなく構造的特徴のみ記載）。

1. **ZIP 階層・ファイル構成**:
   - ZIP ルート直下に `.ini` / `.lut` がフラットに格納されていた（`data/` サブディレクトリなし）。読込時はフラット構成・`data/` 付き構成の両方を吸収する必要がある。
   - 編集対象 7 ファイル以外に、空力・タイヤ摩耗/温度・スロットル/TC/ABS の `.lut` 群、カメラ・サウンド・ライト・`setup.ini`、さらには無効化バックアップファイル（`-tyres.ini`）を含む計 41 ファイルが存在。未編集ファイルの完全保持が必須。
2. **文字コード・改行・日本語コメント**:
   - 全 41 ファイルが **UTF-8（BOM なし）** であることを厳格デコードで確認。
   - 改行コードはファイルごとに混在（`car.ini`・`suspensions.ini` は **CRLF**、`engine.ini`・`power.lut`・`drivetrain.ini`・`tyres.ini`・`brakes.ini`・`setup.ini` は **LF**）。`power.lut`・`tyres.ini` は末尾改行なし。
   - `suspensions.ini` 内に **日本語コメント**（例: `;更新日...`）および **値と `;` の間の全角スペース（`\u3000`）**、さらに `car.ini` 内に **コメントアウトされた旧パラメータ行（`;TOTALMASS=...`）** が存在。パーサはコメント行を無視し、全角スペースや日本語コメントを壊さずに値のみを書き換える必要がある。
3. **各ファイルの実セクション・実キー確認**:
   - **`car.ini`**: `[HEADER]`, `[INFO] SCREEN_NAME`, `[BASIC]` (`TOTALMASS`, `INERTIA`), `[CONTROLS]` (`FFMULT`, `STEER_ASSIST`, `STEER_LOCK`, `STEER_RATIO`, `LINEAR_STEER_ROD_RATIO`), `[FUEL]` (`CONSUMPTION`, `FUEL`, `MAX_FUEL`), `[RIDE]` (`PICKUP_FRONT_HEIGHT`, `PICKUP_REAR_HEIGHT`), `[FUEL_EXT]` を確認。
   - **`suspensions.ini`**: `TYPE=DWB`、`[BASIC]` (`WHEELBASE`, `CG_LOCATION`)、`[ARB]` (`FRONT`, `REAR=0` あり)、`[FRONT]` / `[REAR]` に加え、**`[HEAVE_FRONT]`（3rd スプリング／ヒーブダンパー）セクション** が存在。バンプストップ距離キーの正確な綴りは **`BUMPSTOP_UP` / `BUMPSTOP_DN`**（アンダースコアなし、`BUMP_STOP_RATE` のみアンダースコアあり）。フロントコーナーの `DAMP_BUMP=0`（ヒーブ側でバンプ減衰を負担）など、0 値が正当なケースあり。また `BASEY` コメントに Kunos 元の注釈（`Front Wheel Radius+BASEY=front CoG`）を確認。
   - **`engine.ini` / `power.lut`**: `[HEADER]` (`POWER_CURVE=power.lut`, `COAST_CURVE=FROM_COAST_REF`), `[ENGINE_DATA]` (`ALTITUDE_SENSITIVITY`, `INERTIA`, `LIMITER`, `LIMITER_HZ`, `MINIMUM`), `[COAST_REF]` (`RPM`, `TORQUE`, `NON_LINEARITY`), `[DAMAGE]` (`RPM_THRESHOLD`, `RPM_DAMAGE_K`) を確認。`power.lut` は `0|...` 始まりの 39 点。
   - **`drivetrain.ini`**: `[TRACTION] TYPE=RWD`, `[GEARS]` (`COUNT=6`, `GEAR_R` 負値, `GEAR_1..6`, `FINAL`), `[DIFFERENTIAL]` (`POWER`, `COAST`, `PRELOAD`), `[GEARBOX]` (`CHANGE_UP_TIME`, `CHANGE_DN_TIME`, `AUTO_CUTOFF_TIME`, `SUPPORTS_SHIFTER`, `INERTIA`), `[CLUTCH] MAX_TORQUE`, `[AUTOCLUTCH]`, `[AUTOBLIP]`, `[AUTO_SHIFTER]`, `[DOWNSHIFT_PROTECTION]` を確認。
   - **`tyres.ini`**: `[HEADER] VERSION=10`, `[COMPOUND_DEFAULT] INDEX=0`, `[FRONT]` / `[REAR]` に **`DX_REF`/`DY_REF`/`FZ0`/`LS_EXPY`/`LS_EXPX` と旧 `DX0`/`DY0`/`DX1`/`DY1` の両方**が存在。外部 `.lut` として `WEAR_CURVE`（前後別ファイル）と `[THERMAL_FRONT]` / `[THERMAL_REAR]` の `PERFORMANCE_CURVE` を参照。
   - **`brakes.ini`**: `[DATA]` (`MAX_TORQUE`, `FRONT_SHARE`, `HANDBRAKE_TORQUE`, `COCKPIT_ADJUSTABLE`, `ADJUST_STEP`) を確認。
   - **`setup.ini`**: `PRESSURE_*`, `CAMBER_*`, `TOE_OUT_*`, `ARB_FRONT`/`ARB_REAR`, `DAMP_*`, `FUEL`, `FRONT_BIAS`（単位 `%`、`brakes.ini` の `0-1` と単位が異なる点に注意）, `BRAKE_POWER_MULT` の `MIN`/`MAX`/`STEP` を確認。また実ファイル内で重複セクション（`[DAMP_BUMP_LR]` の重複）が存在することも確認。

---

## 6. Phase 2 設計用ミニ調査結果（2026-12-02 Haiku 5.5 High 確認）

1. **`fflate@0.8.3` API 仕様**（出典: `registry.npmjs.org/fflate/latest`, `cdn.jsdelivr.net/npm/fflate@0.8.3/lib/index.d.ts`, `github.com/101arrowz/fflate`）
   - `unzipSync(data, { filter(file) })`: `UnzipFileInfo` は `name`, `size`, `originalSize`, `compression`（0=store, 8=deflate）を持つが、これらは中央ディレクトリの申告値であり偽装されうるため単独では ZIP ボム対策にならない。
   - ストリーミング API: `new Unzip(cb?)` → `register(UnzipInflate | AsyncUnzipInflate)` → `onfile(file)`（`file.name`, `file.compression`, `file.size?`, `file.originalSize?`, `file.ondata = (err, chunk, final) => ...`, `file.start()`, `file.terminate()`）→ `push(chunk, final)`。`start()` を呼ばないエントリは展開されない。入力をチャンク分割して `push` しつつ `ondata` で実展開バイト数を累計・上限超過時に `file.terminate()` ＋ループ中断することで、申告サイズ偽装型 ZIP ボムにも対応可能（同期 `UnzipInflate` での `terminate()` 挙動はユニットテストで実測確認する）。
   - `zipSync(data: Zippable, opts?: ZipOptions)`: `level` (0–9), `mtime?: Date | string | number` 等をサポート。
2. **`typescript@7.0.2` と `vite@8.4.0` 互換性**（出典: `devblogs.microsoft.com/typescript/announcing-typescript-7-0/`, `registry.npmjs.org/typescript/latest`）
   - `tsc` コマンドは引き続き `typescript` パッケージに含まれる。
   - TS 7 のデフォルト変更点：`strict: true`, `module: esnext`, `noUncheckedSideEffectImports: true`, **`types: []`（`@types/*` を自動読込しないため `vite/client` や `node` を明示設定が必要）**、`rootDir: "./"`。廃止オプション：`baseUrl`, `moduleResolution: node/node10/classic`, `target: es5` 等。
   - 互換性リスク時のフォールバック候補として `typescript@6.0.3` / `5.9.3` が存在。
3. **`lucide-react@1.85.0`**（出典: `registry.npmjs.org/lucide-react/latest`）
   - 最新安定版は `1.85.0`。`peerDependencies` に `react: ^16.5.1 || ^17.0.0 || ^18.0.0 || ^19.0.0` を含み、React 19 に公式対応。
4. **`fflate@0.8.3` `Inflate` クラス（生 deflate ストリーム）**（出典: `cdn.jsdelivr.net/npm/fflate@0.8.3/lib/index.d.ts`）
   - `new Inflate(cb?: FlateStreamHandler)` / `ondata: (data: Uint8Array, final: boolean) => void` / `push(chunk: Uint8Array, final?: boolean): void` を提供。中央ディレクトリから切り出した deflate ペイロードを小チャンクで逐次展開可能。
5. **CI アクション・テスト補助パッケージ実測値（2026-12-02 確認）**
   - `actions/checkout`: 最新タグ `v7.0.1`（メジャー `v7`、`github.com/actions/checkout/releases`）
   - `actions/setup-node`: 最新タグ `v7.1.0`（メジャー `v7`、v5.0.0 で node24 移行済み、`github.com/actions/setup-node/releases`）
   - `@types/react-dom`: `19.3.0`、`@types/node`: `26.6.11`、`fake-indexeddb`: `6.2.8`（`engines.node: >=18`）、`@testing-library/dom`: `10.4.2`（`engines.node: >=18`, `peerDependencies` なし）（出典: `registry.npmjs.org/<pkg>/latest`）


