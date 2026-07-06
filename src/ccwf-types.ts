/**
 * cc-wf-studio workflow.json の型定義（変換出力側）。
 *
 * `@cc-wf-studio/core` の workflow-definition.js / validate-workflow.js の実装読解に
 * 基づく。Phase 1 で実際に生成するノード種別（start / end / prompt）と connection の
 * 形にスコープを絞っている（他のノード種別への対応は docs/mapping.md 参照）。
 *
 * 出力は `{ id, name, version, nodes, connections, ... }` を最上位に持つ workflow
 * オブジェクト単体（`fixtures/ccwf/*.json` の `{meta, workflow}` ラッパーとは異なる。
 * docs/mapping.md「出力ファイル形式」参照）。
 */

export interface CcwfPosition {
  x: number;
  y: number;
}

export interface CcwfNode {
  id: string;
  type: string;
  /** `^[a-zA-Z0-9_-]+$`（Group ノード以外は必須。validate-workflow.js#validateNodes 準拠）。 */
  name: string;
  position: CcwfPosition;
  data: Record<string, unknown>;
  /** キャンバス保存で width/height のみ残存する（docs/mapping.md 参照）。Phase 2-lite のレイアウトキャッシュ対象。 */
  style?: Record<string, unknown>;
}

export interface CcwfConnection {
  id: string;
  from: string;
  to: string;
  fromPort: string;
  toPort: string;
  /** キャンバス保存で残存する唯一の独自データ（docs/mapping.md 参照）。 */
  condition?: string;
}

export interface CcwfWorkflow {
  id: string;
  /** `^[a-z0-9_-]+$`（小文字のみ、100 文字以内）。 */
  name: string;
  description?: string;
  version: string;
  nodes: CcwfNode[];
  connections: CcwfConnection[];
  createdAt: string;
  updatedAt: string;
}
