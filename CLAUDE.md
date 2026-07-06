# takt-ccwf-bridge

Takt workflow YAML と cc-wf-studio workflow.json の双方向コンバータ。
**Phase 1 のゴール: 無改造の cc-wf-studio（`ccwf preview` / VSCode 拡張）を Takt ワークフローのビジュアルビューア/エディタとして使えるようにする。** cc-wf-studio のフォークはしない（フォークは Phase 2 で価値確認後に判断）。

**Phase 1 は完了（2026-07-06）。実データ 5 件 + 実ブラウザ E2E で検証済み。**
Phase 2（フォーク判断）は**見送り**が結論 — 判断材料は `docs/phase2-assessment.md` を参照。

**Phase 2-lite も実装済み（2026-07-06）**: `to-takt --sync-conditions`（connection の condition 編集を
x-takt rules へ同期。空 condition ガード付き＝キャンバス保存後の JSON に掛けても安全な no-op）と
`to-ccwf --layout <既存.json>`（position/style のレイアウトキャッシュ引き継ぎ）。
**重要な確定事実（実 E2E、CLI + VSCode 拡張 3.35.1 の両方で検証済み）**: キャンバス保存は
connection の condition を全て落とす（webview 内ストアのロード欠落。拡張も同一バンドルで同挙動を
実機確認）。エッジ描画は拡張では正常、CLI canvas では 0 本。「キャンバスで意味のある編集 → Takt
反映」は現行バージョンでは不成立で、編集は YAML 直編集が正・キャンバスはビューア + レイアウト用途。
condition 同期の実トリガーは JSON 手編集 / 将来の upstream 修正版に限られる。
詳細は `docs/phase2-assessment.md` の「運用の最終結論」参照。

## 背景（2026-07-06 実現性調査の結論）

- cc-wf-studio（breaking-brake/cc-wf-studio）は VSCode 拡張=AGPL / core・cli・mcp=MIT のモノレポ。正データは独自 workflow.json で、エクスポートは一方向（スラッシュコマンド/スキル生成）。Takt 管理に必要な双方向編集は存在しない → コンバータを外付けする本プロジェクトが Phase 1
- 構造対応は良好: Takt step≒ノード、rules≒条件付きエッジ、workflow_call≒subAgentFlow、COMPLETE/ABORT≒end
- 調査の詳細は agentmemory `mem_mr8t9o1j_ec7e0ec8fa69`（`memory_recall` で "cc-wf-studio Takt" を検索）

## 最初に読むもの

1. `docs/mapping.md` — マッピング設計（実装の正）。最大リスク（x-takt の保存時 strip）は**解消済み**。「キャンバス保存で失われるもの」の表がコンバータの制約一覧
2. `src/takt-types.ts` — Takt 0.48 workflow YAML の型ドラフト（観測ベース。本体実装と要突き合わせ）
3. `test/roundtrip.test.ts` — 受け入れ条件を it.todo で列挙済み

## 実装順（推奨）

1. **スパイク（完了 ✅ 2026-07-06）**: validate 通過・`ccwf preview` 表示・キャンバス保存での x-takt 残存をすべて確認済み（`ccwf canvas` 実ブラウザ E2E）。保存で失われるもの（workflow id 再生成、node.name 再構築、edge の condition 以外、日本語名 NG）は mapping.md の表を参照。再現用 fixture: `fixtures/spike/x-takt-passthrough.json`
2. **takt-loader（完了 ✅ 2026-07-06）**: `src/takt-loader.ts`。yaml Document API でコメント・キー順保持。takt 0.48 実スキーマと型突き合わせ済み（initial_step は optional、rules は condition XOR when + return あり）
3. **to-ccwf（完了 ✅ 2026-07-06）**: `src/to-ccwf.ts`。全 step → prompt ノード＋x-takt に原文丸ごと、workflow レベルは start ノードの x-takt へ。rules → connection（condition のみ、self-loop はエッジ抑制＝SELF_CONNECTION 回避）、COMPLETE/ABORT/return → end ノード。fixtures 全 8 件（commented.yaml 含む）validate 通過・preview 目視済み。CLI `to-ccwf` 配線済み。**round-trip の正は x-takt であり connections は表示専用**（to-takt は connections を読まない設計）
4. **to-takt（完了 ✅ 2026-07-06）**: `src/to-takt.ts`。`ccwfToTakt` は start ノードの
   x-takt を workflow レベルへ展開し、start/end 以外のノードを出現順に steps として
   並べる（connections / position / label 等は一切読まない）。`applyTaktWorkflow` は
   元 Document へトップレベルキー単位・steps は index 単位で差分適用する patch 方式
   （無変更なら doc.toString() が元ファイルとバイト同一）。fixtures 全 8 件で
   taktToCcwf→ccwfToTakt が deep-equal、patch が byte-identical であることをテスト済み
5. **CLI 配線（完了 ✅ 2026-07-06）**: `to-ccwf` / `to-takt <workflow.json> [-o out] [--base <yaml>]` /
   `roundtrip <takt.yaml>` の全コマンド配線済み。全 8 fixture で `roundtrip` が OK（バイト同一判定）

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
