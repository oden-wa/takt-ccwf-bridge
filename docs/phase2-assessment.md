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
| ノード移動（position） | 保存される | 無視（YAML に対応物なし） | ◯ `.ccwf.json` をレイアウトキャッシュとして保持し、to-ccwf に既存 JSON から position をマージするオプションを足せば可（Phase 2-lite 機能 2 で実装済み） |
| edge の condition 編集 | **保存で落ちる**（訂正: 2026-07-06 実ブラウザ E2E で確定。旧記述「残存する（スパイク確定）」は誤り。ロード時に `edge.data` へ condition が載らないため、次の保存で実質全損する。詳細は下記の但し書きと `docs/mapping.md` 参照） | 無視（x-takt の rules が正） | △ connections と x-takt rules の差分を検出して rules へ同期する「Phase 2-lite」は converter 単体で実装済みだが、**現行の `ccwf canvas` では同期の実トリガーが無い**（下記の但し書き参照）。空 condition は安全側で無視するガードを入れてあるため、実害（誤って condition を消す事故）は起きない |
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

### condition 同期機能（Phase 2-lite 機能 1）の前提に関する但し書き（2026-07-06 実ブラウザ E2E で追記）

現行の `ccwf canvas`（cc-wf-studio-webview 3.34.1 / `ccwf canvas` 0.2.1）は次の 2 点が確定している:

1. **保存で connection の condition が落ちる**（ロード時に `edge.data` へ載らないため、次の保存で
   実質全損する。保存側シリアライザ自体は condition を書く実装だが、ロード欠落により無意味になる）
2. **CLI canvas はそもそもエッジ自体を描画しない**（公式サンプルでも edge 数 0 — experimental な
   実装状態のため、そもそも「キャンバスで connection の条件を編集する」操作自体が現状できない）

**VSCode 拡張（breaking-brake.cc-wf-studio 3.35.1）も実機検証済み（2026-07-06）**:

- 拡張が同梱する webview バンドル（main2.js）は CLI 同梱のものと**バイト同一**。condition を落とすのは
  webview 内 zustand ストアのロード処理（connections → edges 変換で `data` を作らない箇所が 5 箇所）であり、
  拡張ホスト側の保存も `JSON.stringify(workflow)` をそのまま書くだけなので、**拡張でも condition は保存で全損する**
  （実機で Load → Save → 全 13 connection の condition が null になることを確認）
- ただし **CLI canvas と異なりエッジは正常に描画される**（表示品質は拡張の方が上。実機確認）
- x-takt・ノード名は拡張保存でも無傷。拡張保存後の JSON から `to-takt --base` で**元 YAML へバイト同一復元**、
  `--sync-conditions` も空 condition ガードにより安全な no-op（集約 warn 1 行のみ）を実機確認

したがって、`ccwfToTakt({ syncConditions: true })` の**実際のトリガー**は次のいずれかに限られる:

- workflow.json を直接手編集して connection.condition を変更するケース（CLI での検証・自動化向け）
- 将来 webview のロード処理（connections → edges 変換での condition 欠落）が修正された cc-wf-studio

このため機能 1 は「保存後の JSON にそのまま適用しても壊れない」という安全性（空 condition を
同期対象から除外するガード。`docs/mapping.md` 参照）を最優先の設計要件とした。`ccwf canvas` /
VSCode 拡張のどちらを日常運用に使う場合も、condition 同期は当面「安全な no-op」として振る舞う
（実害はないが、実益も webview のロード欠落が upstream で修正されるまでは限定的）。

### 運用の最終結論（2026-07-06、CLI + VSCode 拡張の両方を実機検証済み）

- **ビューアとしての運用は成立**: 閲覧は `ccwf preview`（エッジ+条件表示あり）または VSCode 拡張
  （エッジ描画あり）。レイアウト調整は拡張/canvas で保存し `--layout` で引き継げる
- **「キャンバスで意味のある編集 → Takt へ反映」は現行バージョンでは不成立**: step 内容の編集 UI なし、
  condition はロード欠落で保存全損、追加ノードは Takt へ写せない。編集は YAML 直編集が正
- どの経路で保存しても **Takt YAML は壊れない**（x-takt 残存・バイト同一復元・sync ガード）
- 状況を変える最小の一手は **upstream への修正提案**（webview の connections → edges 変換で
  `data.condition` を保持する 1 行修正 + エッジ condition 編集 UI）。フォークは引き続き不要
