# Phase 2 価値判断（2026-07-06）

Phase 1 完了時点での「cc-wf-studio をフォークするか」の判断材料と結論。
実運用テスト（`~/.takt/workflows/` 実データ 5 件 + 実ブラウザ E2E）の結果に基づく。

## 実運用テストの結果

- 実データ 5 件すべて: to-ccwf → `ccwf validate` OK、`roundtrip` バイト同一 OK
- 実ブラウザ E2E（`ccwf canvas`）: ノード追加 → Save（workflow id 再生成を含む実保存）→
  `to-takt --base` で**元 YAML とバイト同一に復元**。追加ノードは warn + skippedNodes で報告
- つまり **Phase 1 のゴール「無改造 cc-wf-studio をビューアとして使い、保存を経ても Takt YAML が壊れない」は実データで成立**

## 編集経路ごとの現状と Phase 2 での選択肢

| キャンバス上の編集 | 保存での挙動 | 現状の to-takt | フォーク無しで対応可能か |
|---|---|---|---|
| ノード移動（position） | 保存される | 無視（YAML に対応物なし） | ◯ `.ccwf.json` をレイアウトキャッシュとして保持し、to-ccwf に既存 JSON から position をマージするオプションを足せば可 |
| edge の condition 編集 | **残存する**（スパイク確定） | 無視（x-takt の rules が正） | ◯ connections と x-takt rules の差分を検出して rules へ同期する「Phase 2-lite」が converter 単体で実装可能 |
| edge の追加・削除 | 残存する | 無視 | △ 追加 edge → 新 rule の合成は可能だが condition しか情報がない（requires_user_input 等は表現不能） |
| ノード追加 | 残存する（x-takt なし） | warn + skip | ✕ prompt ノードの free text と Takt の instruction（ファセット参照キー）が意味的に非対応。損失なしで step 化できない |
| step 内容（persona / policy / rules 詳細）の編集 | x-takt は素通し（UI が無い） | — | ✕ x-takt を編集できる UI が必要 = webview 改修 = **フォーク（AGPL）または upstream 貢献が必須** |

## 結論（推奨）

**フォークは見送り。Phase 2 は必要になった編集経路から converter 単体で段階的に足す。**

1. まず Phase 1 の成果物を日常のビューアとして使い、「キャンバスで何を編集したくなるか」の実需を観察する
2. 実需が出た場合の優先順（コスト対効果順）:
   - **Phase 2-lite（フォーク不要）**: edge condition 編集の rules への同期 / position のレイアウトキャッシュ
   - **フォーク or upstream**: x-takt（persona 等）のプロパティ編集 UI。ここまで要るなら
     cc-wf-studio 本体に「拡張プロパティエディタ」を upstream 提案する方が AGPL フォーク維持より安い可能性が高い
3. フォークを正当化する条件: 「Takt ワークフローの**作成・大改修**を GUI でやりたい」という実需が出たとき。
   閲覧＋微修正の範囲なら Phase 1 + Phase 2-lite で足りる

## 備考

- 追加ノードの扱い（warn + skip）は意図した仕様（`docs/mapping.md` 参照）。キャンバスで
  ノードを足しても Takt YAML は壊れず、単に反映されないだけ
- 実データ運用時の推奨フロー: `to-ccwf` の出力 JSON は使い捨てにせず保持すると、
  キャンバス上のレイアウト調整が次回以降も活きる（Phase 2-lite の position マージ実装まではファイル保持で代用）
