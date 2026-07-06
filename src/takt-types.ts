/**
 * Takt workflow YAML (v0.48.x) の型定義ドラフト。
 *
 * fixtures/takt/*.yaml（実データ）から起こした観測ベースの型。
 * 実装開始時に Takt 本体のローダ実装
 * (~/.nvm/versions/node/v22.19.0/lib/node_modules/takt/dist、
 *  ソースは ~/takt/src ※チェックアウトは 0.46 なので差分注意)
 * と突き合わせて確定させること。
 *
 * 方針: ここに列挙していないフィールドも必ず `passthrough` に退避して
 * round-trip で失わない（既知フィールドの網羅より損失ゼロを優先する）。
 */

/** 遷移ルール。condition は自然言語または COMPLETE/ABORT 等の予約値。 */
export interface TaktRule {
  condition: string;
  next: string; // step 名 | COMPLETE | ABORT
  appendix?: string;
  requires_user_input?: boolean;
  interactive_only?: boolean;
}

export interface TaktOutputContractEntry {
  name?: string;
  format?: string;
  label?: string;
  path?: string;
}

export interface TaktMcpServer {
  type: 'stdio' | 'sse' | 'http';
  url?: string;
  command?: string;
  args?: string[];
}

/** 通常 step。persona/policy/knowledge/instruction はファセットのキー参照。 */
export interface TaktStep {
  name: string;
  kind?: 'workflow_call'; // 省略時は通常 step
  tags?: string[];
  edit?: boolean;
  persona?: string;
  policy?: string | string[];
  knowledge?: string | string[];
  instruction?: string;
  required_permission_mode?: string;
  provider?: string;
  provider_options?: Record<string, unknown>;
  mcp_servers?: Record<string, TaktMcpServer>;
  rules?: TaktRule[];
  output_contracts?: { report?: TaktOutputContractEntry[] };
  /** kind: workflow_call のとき */
  call?: string;
  args?: Record<string, unknown>;
  /** parallel step のとき（peer-review.yaml 参照） */
  parallel?: unknown;
  /** 未知フィールドのパススルー */
  [key: string]: unknown;
}

export interface TaktWorkflow {
  name: string;
  description?: string;
  max_steps?: number;
  initial_step: string;
  workflow_config?: Record<string, unknown>;
  steps: TaktStep[];
  [key: string]: unknown;
}
