# takt-ccwf-bridge

[Takt](https://github.com/nrslib/takt) のワークフロー YAML を [cc-wf-studio](https://github.com/breaking-brake/cc-wf-studio) の workflow.json と相互変換し、無改造の cc-wf-studio を Takt ワークフローのビジュアルエディタとして使うためのコンバータ。

```
takt YAML ──to-ccwf──▶ workflow.json ──▶ ccwf preview / VSCode 拡張で編集
takt YAML ◀─to-takt── workflow.json ◀──┘
```

- 設計: [docs/mapping.md](docs/mapping.md)
- 開発コンテキスト: [CLAUDE.md](CLAUDE.md)

## Status

Phase 1 準備完了（スケルトン＋fixtures＋設計ドキュメント）。変換ロジックは未実装。
