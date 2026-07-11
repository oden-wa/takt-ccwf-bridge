# takt-ccwf-bridge

[English](README.md)

[Takt](https://github.com/nrslib/takt) のワークフロー YAML を
[cc-wf-studio](https://github.com/breaking-brake/cc-wf-studio) の `workflow.json` へ
変換し、無改造の cc-wf-studio（`ccwf preview` / VSCode 拡張）で Takt ワークフローを
ビュー・レイアウトできるようにする。

```
takt YAML ──to-ccwf──▶ workflow.json ──▶ ccwf preview / VSCode 拡張（閲覧・レイアウト）
```

`to-takt`（JSON → YAML）コマンドも存在するが、これは検証用途および手編集した JSON を
プログラム的に反映するためのもの。**「キャンバスで編集して Takt へ書き戻す」という
使い方はサポートしていない** — [既知の制約](#既知の制約)を参照。

## インストール

```bash
npm install -g takt-ccwf-bridge   # または npx takt-ccwf-bridge で都度実行
```

Node.js >= 20 が必要です。

## 使い方

```bash
# Takt YAML → cc-wf-studio workflow.json（主要な、サポート対象の変換方向）
takt-ccwf to-ccwf my-workflow.yaml -o my-workflow.ccwf.json

# 既存のキャンバスレイアウト（position 等）を引き継ぐ
takt-ccwf to-ccwf my-workflow.yaml --layout previous.ccwf.json
```

cc-wf-studio で結果をプレビューする:

```bash
npx @cc-wf-studio/cli preview my-workflow.ccwf.json
```

`to-takt` / `roundtrip` も存在する（JSON → YAML、patch 方式、無変更ならバイト同一）が、
これは検証用途・手編集 JSON の反映用であり、キャンバス編集の書き戻しではない —
[既知の制約](#既知の制約)を参照:

```bash
takt-ccwf to-takt my-workflow.ccwf.json --base my-workflow.yaml -o my-workflow.yaml
takt-ccwf to-takt my-workflow.ccwf.json --base my-workflow.yaml --sync-conditions
takt-ccwf roundtrip my-workflow.yaml
```

## 動作確認

[examples/](examples/) に変換済みサンプルを同梱しているので、自分で変換しなくても
まずプレビューを試せる:

```bash
npx @cc-wf-studio/cli preview examples/default.ccwf.json       # シンプルなフロー + workflow_call
npx @cc-wf-studio/cli preview examples/peer-review.ccwf.json   # 並列ブランチ
```

ブラウザでキャンバスが開き、Takt の各 step 名のノード、`rules` の条件ごとの edge、
`COMPLETE`/`ABORT` の end ノードが表示される — これは自分のワークフローを
`to-ccwf` した場合と同じ見え方になる。`examples/*.ccwf.json` は
[fixtures/takt/en/default.yaml](fixtures/takt/en/default.yaml) と
[fixtures/takt/en/peer-review.yaml](fixtures/takt/en/peer-review.yaml) から
以下のコマンドで生成したもの:

```bash
takt-ccwf to-ccwf fixtures/takt/en/default.yaml -o examples/default.ccwf.json
takt-ccwf to-ccwf fixtures/takt/en/peer-review.yaml -o examples/peer-review.ccwf.json
```

## 対応バージョン

以下のバージョンで開発・動作確認している:

- [Takt](https://github.com/nrslib/takt) `0.51.0`（最新安定版。`fixtures/takt/` は
  この版に同梱されるワークフロー YAML とバイト完全一致）。`src/takt-types.ts` は元々
  `0.48.0` を元にスキーマを起こしたが、この間でワークフロー YAML フォーマットに
  変更はない
- [cc-wf-studio](https://github.com/breaking-brake/cc-wf-studio) `core@0.3.0` /
  `cli@0.2.1`、workflow schema `1.0.0`
  （[reference/cc-wf-studio/workflow-schema.json](reference/cc-wf-studio/workflow-schema.json)）
- cc-wf-studio VSCode 拡張 `3.35.1`（[既知の制約](#既知の制約)に記載のキャンバス保存
  挙動の検証に使用）

Takt のワークフロー YAML フォーマットは正式にバージョニングされておらず、両プロジェクト
とも開発中のため、より新しい Takt / cc-wf-studio では正しく変換できない可能性がある。
スキーマの不一致に遭遇した場合は、Takt のバージョン（`takt --version`）と失敗した
YAML を添えて issue を立ててほしい。

## 設計

- 各 Takt step はノードの `x-takt` フィールドへ原文のまま埋め込まれる —
  **round-trip の正は `x-takt` であり、connections は表示専用**
- `to-takt` は元の YAML ドキュメントへ patch として差分適用するため、無変更なワーク
  フローはバイト同一で round-trip する（コメント・キー順を含む）
- 未知フィールドは常にパススルーし、「非対応なので落とす」ことはしない

詳細な設計は [docs/mapping.md](docs/mapping.md) を参照。

## 既知の制約

- **「キャンバスで編集して Takt へ書き戻す」フローは機能しない。** cc-wf-studio
  キャンバスからの保存は edge の condition を全て失う（cc-wf-studio
  CLI と VSCode 拡張 3.35.1 の両方で実機確認済み）。キャンバスはビューア・レイアウト
  用途として扱い、ワークフローのロジックは YAML を直接編集すること。
  `--sync-conditions` は手編集した JSON や、将来この挙動が修正された upstream
  バージョンに対してのみ有効
- ノード名はキャンバス保存時に再構築され、非 ASCII のワークフロー名は cc-wf-studio
  では受け付けられない。詳細は [docs/mapping.md](docs/mapping.md) のロス表を参照

## 開発

```bash
npm install
npm run typecheck && npm test
npm run cli -- to-ccwf fixtures/takt/en/default.yaml
```

[fixtures/takt/](fixtures/takt/) 配下のテストフィクスチャは
[Takt](https://github.com/nrslib/takt)（MIT）に同梱される組み込みワークフロー集の
コピーです。
[reference/cc-wf-studio/workflow-schema.json](reference/cc-wf-studio/workflow-schema.json)
は [cc-wf-studio](https://github.com/breaking-brake/cc-wf-studio)（MIT、`core`
パッケージ由来）からのコピーです。

## ライセンス

[MIT](LICENSE)
