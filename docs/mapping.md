# Takt workflow YAML ⇄ cc-wf-studio workflow.json マッピング設計

Phase 1 の設計ドキュメント。実装はこのマッピングを正とする。
（2026-07-06 の実現性調査に基づくドラフト。実装中に判明した事実で随時更新すること）

## 前提バージョン

- Takt: **0.48.0**（`npm -g`、`takt --version` で確認済み）。workflow YAML は `steps` / `initial_step` / `max_steps` 形式
  - 注意: `~/.claude/skills/takt-builder/references/yaml-schema.md` は **ピース YAML**（`movements` 形式）のドキュメントであり、本プロジェクトが扱う `~/.takt/workflows/*.yaml` とは別物。混同しない
- cc-wf-studio: `@cc-wf-studio/core` 0.3.0。スキーマの正は `reference/cc-wf-studio/workflow-schema.json`（schemaVersion 1.0.0、supportedNodeTypes 12 種、maxNodes 100）

## 基本マッピング

| Takt | cc-wf-studio | 備考 |
|---|---|---|
| workflow（ファイル全体） | `workflow` オブジェクト | name / description は素直に対応 |
| `initial_step` | `start` ノード → 初手 step へのエッジ | start は 1 個必須 |
| step（通常） | ノード 1 個（後述の種別選択） | |
| `rules[]`（condition → next） | 出力エッジ＋条件表現（後述の論点 1） | Takt の分岐は step 内蔵。ccwf は ifElse/switch が独立ノード |
| `next: COMPLETE` | `end` ノードへのエッジ | end は複数可 |
| `next: ABORT` | 別の `end` ノード（label=ABORT）へのエッジ | COMPLETE と区別できるよう label で識別 |
| `kind: workflow_call` + `call:` | `subAgentFlow` ノード | `args` はプロパティへ |
| `parallel:` を持つ step | `group` ノード＋内部ノード、または単一ノード＋メタデータ（論点 2） | fixtures: peer-review.yaml, compound-eye.yaml |
| `requires_user_input: true` のルール | `askUserQuestion` ノード経由、またはエッジ属性（論点 1 に従属） | |

終端ルール（`next: COMPLETE` / `next: ABORT` / `return: <X>`）を一切持たない Takt ワークフローは、
to-ccwf 変換自体は例外を出さずに成功するが、生成物には `end` ノードが 1 つも含まれないため
`ccwf validate`（`validateAIGeneratedWorkflow`）は `MISSING_END_NODE` で失敗する。これは意図した
仕様であり、コンバータが合成の end ノードを補って辻褄を合わせることはしない（CLAUDE.md の行動
原則「フォールバック実装を勝手に追加しない」に従う）。実際の Takt ワークフローは必ずいずれかの
終端ルールを持つため、この経路は Phase 1 のスコープ外として扱う（`test/to-ccwf.test.ts` の
ad-hoc ワークフローで固定済み）。

## Takt 固有フィールドの扱い（ccwf 側に対応物がないもの）

`persona` / `policy` / `knowledge` / `instruction` / `output_contracts` / `provider_options` /
`mcp_servers` / `tags` / `edit` / `required_permission_mode` / `workflow_config` など。

**方針: ノードの拡張プロパティ `data["x-takt"]` に原文のまま格納してパススルーする。**
キャンバス上での編集は Phase 1 のスコープ外（表示できれば十分）。ccwf → takt 変換時に
`x-takt` を展開して書き戻すことで round-trip の損失をゼロにする。

- ✅ **検証済み（2026-07-06）**: `node.data["x-takt"]` に任意オブジェクトを入れても `ccwf validate` は通る
  （prompt ノードに persona/policy/provider_options を注入して確認）
- ✅ **検証済み（2026-07-06）**: `ccwf preview` で x-takt 入り workflow.json が正常表示される
  （実ブラウザで目視確認。`migrateWorkflow()` は現状 identity 関数、`ccwf render` の Mermaid 変換も正常）
- ✅ **検証済み（2026-07-06）**: **キャンバス保存で `node.data["x-takt"]` は strip されない**。
  `ccwf canvas` の実ブラウザ E2E（Save クリック → ファイル diff）でバイト同一の残存を確認。
  webview（cc-wf-studio-webview 3.34.1）の保存シリアライザは `data: node.data` を丸ごと渡し、
  CLI サーバ側も `JSON.stringify(save.workflow)` をそのまま書くため、サイドカー方式は不要

### キャンバス保存で失われるもの（E2E + バンドル解析で確定、2026-07-06）

保存シリアライザ（webview 内 `generateWorkflow`）はトップレベルを固定キーで**再構築**するため、
x-takt を置いてよいのは **node.data 内のみ**。以下は保存のたびに変化・消失する:

| 対象 | 挙動 | コンバータへの制約 |
|---|---|---|
| workflow `id` | `workflow-${Date.now()}` で毎回再生成 | round-trip は id に依存しない |
| workflow `createdAt` / `updatedAt` | 保存時刻で上書き | 同上（比較時は無視する） |
| workflow トップレベルの独自フィールド | 固定キー再構築のため**消える** | トップレベルに x-takt を置かない（start ノードの data に置く） |
| node トップレベル `name` | `data.name \|\| node.id` で再構築 | **step 名は node.id と data.name の両方に置く**（E2E で 'plan' → 'step-plan' に化けるのを確認） |
| node `style` | width/height のみ残存 | style に依存しない |
| edge（connection）の `condition` **含む**全データ | **保存で落ちる**（訂正: 2026-07-06 実ブラウザ E2E で確定。cc-wf-studio-webview 3.34.1 / `ccwf canvas` 0.2.1。ロード時に `edge.data` へ condition が載らないため、保存側シリアライザは condition を書く実装だが、次の保存では読み込めておらず実質全損する。加えて CLI canvas はそもそもエッジ自体を描画しない＝公式サンプルでも 0 本描画。旧記述「condition は保存でも残存する」は誤りだった） | edge の condition をキャンバス編集の入力として信頼しない。`ccwfToTakt({ syncConditions: true })`（Phase 2-lite 機能 1）は condition が空/未定義の connection を「情報なし」として同期対象から除外し、rules を不変に保つ（安全側フォールバック） |

保存時バリデーション（webview 側）: workflow 名・ノード名（`data.name`）は `^[a-zA-Z0-9_-]+$` かつ
ノード名 50 文字以内。**日本語のワークフロー名/ステップ名は保存できない** → 変換時に ASCII slug 化し、
原文は x-takt に保持する

## 未確定の設計論点（実装時に決める）

1. **rules の表現**: 案 A = step ノードから直接 N 本の条件付きエッジ（connection の `condition` フィールドに条件文）。
   案 B = step ノードの後ろに `switch` ノードを自動挿入し、その分岐エッジにする。
   → **2026-07-06 時点の記述（誤り。同日中に訂正）**: connection は `condition` フィールドを持て、
   キャンバス保存でも残存すると記載していたが、**同日の実ブラウザ E2E（cc-wf-studio-webview 3.34.1 /
   `ccwf canvas` 0.2.1）で誤りと判明**。ロード時に `edge.data` へ condition が載らないため、保存の
   たびに condition を含む connection の全データが実質的に落ちる（CLI canvas はエッジ自体も描画しない
   experimental 機能）。案 A（condition フィールドでの表現）自体は据え置くが、これは**表示専用**であり
   キャンバス編集の入力として信頼できない。`requires_user_input` 等 condition に収まらない属性は
   引き続き step 側の x-takt（rules 原文）に持たせる。condition 編集の同期（Phase 2-lite 機能 1）は
   空 condition を安全側で無視するガードを必須とする（docs/phase2-assessment.md 参照）
2. **parallel の表現**: `group` ノードに展開すると見た目は良いが round-trip が複雑。
   Phase 1 は「単一ノード＋ x-takt に parallel 定義丸ごと」で開始し、表示改善は後回しで良い
3. **step ノードの種別**: 全 step を `subAgent` ノードにするか `prompt` ノードにするか。
   persona を持つ step は `subAgent`（agentDefinition にファセットキーを記載）が意味的に近い

## Round-trip 戦略

- パースは `yaml` パッケージ（eemeli/yaml）の Document API を使い、**コメント・キー順を保持**する
- takt → ccwf → takt の書き戻しは「元 Document に差分を適用する」方式を目指す
  （新規シリアライズだとコメントが飛ぶ。元 YAML が手元にある前提なので patch 方式が可能）
- 受け入れ条件: `fixtures/takt/*.yaml` 全 7 件で
  1. to-ccwf が例外なく変換でき、変換結果が `npx @cc-wf-studio/cli validate` を通る
  2. roundtrip で意味的等価（正規化 YAML の deep-equal）
  3. コメントが保持される（default.yaml にはコメントは少ないが、テスト用にコメント入り fixture を追加すること）

**完了 ✅ 2026-07-06**: `src/to-takt.ts` の `ccwfToTakt` / `applyTaktWorkflow` で実装済み。
patch は「トップレベルキー単位、steps は配列 index 単位」で `doc.toJS()` と再構成結果を
比較し、差分があるキー/index だけ `doc.setIn(path, doc.createNode(value))` する。全 8
fixture（`npm run cli -- roundtrip <file>`）で無変更 patch が元ファイルとバイト同一。

### yaml パッケージの罠（`doc.toString()` のデフォルト `lineWidth: 80`）

`doc.toString()` はデフォルトで **未変更のプレーンスカラーも含めて** 80 桁で再折り返しする
（`createNode` で新規生成したノードに限った話ではなく、stringify 全体のオプション）。
`fixtures/takt/compound-eye.yaml` 等は 80 桁を超える 1 行の日本語/英語 description・rules
condition を持つため、**patch を一切当てなくても** `parseDocument(src).toString()` が元
ファイルと食い違う（実測で確認）。`stringifyTaktWorkflow`（`src/takt-loader.ts`）を
`doc.toString({ lineWidth: 0 })`（折り返し無効化）に修正して解消した。patch 方式の
byte-identical 判定を書くときはこのオプション込みの stringify 関数を必ず経由すること
（生の `doc.toString()` を直接呼ぶと再現しない差分に悩まされる）。

## 出力ファイル形式（検証済み 2026-07-06）

`ccwf validate` はトップレベルに `id` / `name` / `version` / `nodes` / `connections` を期待する
（エッジのキー名は `edges` ではなく **`connections`**。各要素は `{id, from, to, fromPort, toPort, condition?}`。
webview 内部の React Flow 表現だけが `edges` で、永続形式は `connections`）。
workflow `name` はスキーマ上 `^[a-z0-9_-]+$`（小文字のみ・100 文字以内）。
`fixtures/ccwf/*.json` の `{meta, workflow}` ラッパーは**公式サンプル集専用の形式**であり、
コンバータの出力は**アンラップした workflow オブジェクト単体**とすること。

## 検証コマンド

`@cc-wf-studio/cli` は devDependency 導入済み（`npx` は環境の hook と干渉するため `./node_modules/.bin/ccwf` を使う）。

```bash
./node_modules/.bin/ccwf validate <out.json>   # 変換結果の検証
./node_modules/.bin/ccwf preview <out.json>    # ブラウザでキャンバス表示（Phase 1 のゴール確認）
takt --help                                     # takt 側の検証コマンド有無は要確認
```
