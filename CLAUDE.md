# takt-ccwf-bridge

Takt workflow YAML と cc-wf-studio workflow.json の双方向コンバータ。
**Phase 1 のゴール: 無改造の cc-wf-studio（`ccwf preview` / VSCode 拡張）を Takt ワークフローのビジュアルビューア/エディタとして使えるようにする。** cc-wf-studio のフォークはしない（フォークは Phase 2 で価値確認後に判断）。

## 背景（2026-07-06 実現性調査の結論）

- cc-wf-studio（breaking-brake/cc-wf-studio）は VSCode 拡張=AGPL / core・cli・mcp=MIT のモノレポ。正データは独自 workflow.json で、エクスポートは一方向（スラッシュコマンド/スキル生成）。Takt 管理に必要な双方向編集は存在しない → コンバータを外付けする本プロジェクトが Phase 1
- 構造対応は良好: Takt step≒ノード、rules≒条件付きエッジ、workflow_call≒subAgentFlow、COMPLETE/ABORT≒end
- 調査の詳細は agentmemory `mem_mr8t9o1j_ec7e0ec8fa69`（`memory_recall` で "cc-wf-studio Takt" を検索）

## 最初に読むもの

1. `docs/mapping.md` — マッピング設計（実装の正）。未確定論点 3 つと最大リスク（workflow.json の未知プロパティ許容性）が書いてある
2. `src/takt-types.ts` — Takt 0.48 workflow YAML の型ドラフト（観測ベース。本体実装と要突き合わせ）
3. `test/roundtrip.test.ts` — 受け入れ条件を it.todo で列挙済み

## 実装順（推奨）

1. **スパイク（半分完了）**: `data["x-takt"]` の `ccwf validate` 通過は検証済み ✅。残りは `ccwf preview` 表示と**キャンバス保存時に strip されないか**の確認（mapping.md 参照）
2. takt-loader（yaml Document API、コメント保持）
3. to-ccwf → fixtures 全 7 件で validate 通過 → `ccwf preview` で目視
4. to-takt（round-trip、正規化 deep-equal テスト）
5. CLI 配線

## リソース

- `fixtures/takt/` — 実ワークフロー 7 件（`~/.takt/workflows/` のコピー＋builtin 2 件）。**parallel の実例は peer-review.yaml / compound-eye.yaml、workflow_call の実例は default.yaml**
- `fixtures/ccwf/` — cc-wf-studio 公式サンプル workflow.json 2 件（nodes/edges の実形式）
- `reference/cc-wf-studio/workflow-schema.json` — ccwf スキーマの正（本体リポジトリからコピー済み）
- Takt 本体: グローバル install 0.48.0（`~/.nvm/versions/node/v22.19.0/lib/node_modules/takt/dist`）。ソースチェックアウトは `~/takt`（**0.46 なので schema 差分に注意**）
- ライブデータ `~/.takt/workflows/` は**直接編集しない**（fixtures のコピーで作業する）

## コマンド

```bash
npm run typecheck && npm test        # 検証ゲート（コミット前必須）
npm run cli -- to-ccwf fixtures/takt/default.yaml
./node_modules/.bin/ccwf validate <out.json>   # npx は環境 hook と干渉するので直接 bin を叩く
./node_modules/.bin/ccwf preview <out.json>    # ブラウザでキャンバス確認
```

## 注意

- `~/.claude/skills/takt-builder` の yaml-schema.md は**ピース YAML（movements 形式）**のドキュメント。本プロジェクトの workflow YAML（steps 形式）とは別スキーマ。混同しない
- round-trip 損失ゼロが最優先。未知フィールドは必ずパススルー。「対応していないので落とす」は禁止

@.claude/active-team.md
