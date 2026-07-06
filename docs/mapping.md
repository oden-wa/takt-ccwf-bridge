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

## Takt 固有フィールドの扱い（ccwf 側に対応物がないもの）

`persona` / `policy` / `knowledge` / `instruction` / `output_contracts` / `provider_options` /
`mcp_servers` / `tags` / `edit` / `required_permission_mode` / `workflow_config` など。

**方針: ノードの拡張プロパティ `data["x-takt"]` に原文のまま格納してパススルーする。**
キャンバス上での編集は Phase 1 のスコープ外（表示できれば十分）。ccwf → takt 変換時に
`x-takt` を展開して書き戻すことで round-trip の損失をゼロにする。

- ✅ **検証済み（2026-07-06）**: `node.data["x-takt"]` に任意オブジェクトを入れても `ccwf validate` は通る
  （prompt ノードに persona/policy/provider_options を注入して確認）
- ⚠️ 残確認: VSCode 拡張のキャンバスで**保存したときに** x-takt が strip されないか（zustand ストア → シリアライズ経路）。
  strip される場合はサイドカーファイル（`<name>.takt-meta.json`）方式にフォールバック

## 未確定の設計論点（実装時に決める）

1. **rules の表現**: 案 A = step ノードから直接 N 本の条件付きエッジ（edge label に condition）。
   案 B = step ノードの後ろに `switch` ノードを自動挿入し、その分岐エッジにする。
   ccwf のスキーマ上エッジに任意 label を持てるかで決まる。キャンバスでの見やすさは B、round-trip の単純さは A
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

## 出力ファイル形式（検証済み 2026-07-06）

`ccwf validate` はトップレベルに `id` / `name` / `version` / `nodes` / `edges` を期待する。
`fixtures/ccwf/*.json` の `{meta, workflow}` ラッパーは**公式サンプル集専用の形式**であり、
コンバータの出力は**アンラップした workflow オブジェクト単体**とすること。

## 検証コマンド

`@cc-wf-studio/cli` は devDependency 導入済み（`npx` は環境の hook と干渉するため `./node_modules/.bin/ccwf` を使う）。

```bash
./node_modules/.bin/ccwf validate <out.json>   # 変換結果の検証
./node_modules/.bin/ccwf preview <out.json>    # ブラウザでキャンバス表示（Phase 1 のゴール確認）
takt --help                                     # takt 側の検証コマンド有無は要確認
```
