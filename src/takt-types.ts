/**
 * Takt workflow YAML (v0.48.x) の型定義。
 *
 * fixtures/takt/*.yaml（実データ）から起こした観測ベースの型を、Takt 本体の実装
 * (~/.nvm/versions/node/v22.19.0/lib/node_modules/takt/dist/core/models/
 *  workflow-schemas.js, workflow-types.d.ts, schema-base.js, mcp-schemas.js,
 *  interactive-mode.js) と突き合わせて確定させたもの。0.48.0 の dist が正
 * （~/takt のソースチェックアウトは 0.46 なので参照しない）。
 *
 * 方針: ここに列挙していないフィールドも必ず `[key: string]: unknown` 経由で
 * round-trip 時に失わない（既知フィールドの網羅より損失ゼロを優先する）。
 * 深くネストしたレアフィールド（system_inputs / effects の判別共用体等）は
 * 構造を厳密に絞り込まず緩く型付けしている（Phase 1 では x-takt passthrough で
 * 十分なため、厳密化は必要になった時点で行う）。
 */

/** facet 参照の $param 版（呼び出し元のワークフロー引数を参照）。 */
export type TaktFacetParamRef = { $param: string };
/** `args:` の値（WorkflowFacetRefValueSchema 準拠。$param は不可）。 */
export type TaktFacetRefValue = string | string[];
/** `instruction:` の値（WorkflowFacetRefOrParamSchema 準拠。配列は不可）。 */
export type TaktFacetRefOrParam = string | TaktFacetParamRef;
/** `policy:` / `knowledge:` の値（WorkflowFacetRefListOrParamSchema 準拠）。 */
export type TaktFacetRefListOrParam = string | string[] | TaktFacetParamRef;

/** MCP サーバ設定（stdio / sse / http の判別共用体。mcp-schemas.js 準拠）。 */
export interface TaktMcpStdioServer {
  type?: 'stdio';
  command: string;
  args?: string[];
  env?: Record<string, string>;
}
export interface TaktMcpSseServer {
  type: 'sse';
  url: string;
  headers?: Record<string, string>;
}
export interface TaktMcpHttpServer {
  type: 'http';
  url: string;
  headers?: Record<string, string>;
}
/**
 * 修正根拠: 旧ドラフトは `{ type, url?, command?, args? }` の単一 interface だったが、
 * mcp-schemas.js は stdio/sse/http で必須フィールドが異なる判別共用体（sse/http は url 必須・
 * headers あり、stdio は command 必須・env あり）と判明したため union に修正。
 */
export type TaktMcpServer = TaktMcpStdioServer | TaktMcpSseServer | TaktMcpHttpServer;

/**
 * 遷移ルール。
 * 修正根拠: 旧ドラフトは condition/next を必須としていたが、WorkflowRuleSchema
 * （workflow-schemas.js）は全フィールド optional + `.refine()` で
 * 「condition と when はちょうど一方が必須」を強制するだけと判明（next/return も
 * どちらも任意で、callable subworkflow の戻り値名は next ではなく return を使う）。
 */
export interface TaktRule {
  condition?: string;
  when?: string;
  next?: string;
  return?: string;
  appendix?: string;
  requires_user_input?: boolean;
  interactive_only?: boolean;
}

/** step-level output contract 1 件（schema-base.js OutputContractItemSchema 準拠）。 */
export interface TaktOutputContractEntry {
  name: string;
  format: string | TaktFacetParamRef;
  use_judge?: boolean;
  order?: string;
}

export interface TaktOutputContracts {
  report?: TaktOutputContractEntry[];
}

/** quality gate（文字列 = AI 指示、または command 実行ゲート。schema-base.js QualityGatesSchema 準拠）。 */
export interface TaktCommandQualityGate {
  type: 'command';
  name?: string;
  command: string;
  cwd?: string;
  timeout_ms?: number;
}
export type TaktQualityGate = string | TaktCommandQualityGate;

/** provider 参照。文字列 or provider block（schema-base.js ProviderReferenceSchema 準拠）。 */
export interface TaktProviderBlock {
  type: string;
  model?: string;
  network_access?: boolean;
  sandbox?: { allow_unsandboxed_commands?: boolean; excluded_commands?: string[] };
}
export type TaktProviderReference = string | TaktProviderBlock;

/**
 * provider_options（プロバイダ別オプション。schema-base.js StepProviderOptionsObjectSchema 準拠）。
 * `extends` は step / workflow_config レベルの provider_options にのみ許可される
 * （WorkflowStepProviderOptionsSchema）。未知キーはパススルーする。
 */
export interface TaktProviderOptions {
  codex?: { base_url?: string; network_access?: boolean; reasoning_effort?: string };
  opencode?: { network_access?: boolean; variant?: string; allowed_tools?: string[] };
  claude?: { base_url?: string; allowed_tools?: string[]; effort?: string; sandbox?: unknown };
  claude_terminal?: {
    backend?: 'tmux';
    timeout_ms?: number;
    keep_session?: boolean;
    transcript_poll_interval_ms?: number;
  };
  copilot?: { effort?: string };
  kiro?: { agent?: string };
  extends?: string;
  [key: string]: unknown;
}

/** promotion エントリ（agent step のみ許可。workflow-schemas.js WorkflowPromotionRawSchema 準拠）。 */
export interface TaktPromotionEntry {
  at?: number;
  condition?: string;
  provider?: TaktProviderReference;
  model?: string;
  provider_options?: TaktProviderOptions;
}

/** parallel サブステップ（workflow-schemas.js ParallelSubStepRawSchema 準拠）。 */
export interface TaktParallelSubStep {
  name: string;
  persona?: string;
  persona_name?: string;
  tags?: string[];
  policy?: TaktFacetRefListOrParam;
  knowledge?: TaktFacetRefListOrParam;
  allow_git_commit?: boolean;
  mcp_servers?: Record<string, TaktMcpServer>;
  provider?: TaktProviderReference;
  model?: string;
  required_permission_mode?: string;
  provider_options?: TaktProviderOptions;
  edit?: boolean;
  instruction?: TaktFacetRefOrParam;
  rules?: TaktRule[];
  output_contracts?: TaktOutputContracts;
  quality_gates?: TaktQualityGate[];
  pass_previous_response?: boolean;
  [key: string]: unknown;
}
/**
 * 修正根拠: 旧ドラフトは TaktStep.parallel を `unknown` としていたが、
 * ParallelSubStepRawSchema（workflow-schemas.js）で実際のフィールド集合が判明したため
 * 専用 interface を追加。docs/mapping.md の方針どおり Phase 1 では中身を展開せず
 * x-takt にまるごと退避する運用は変わらない。
 */

/** arpeggio（データ駆動バッチ処理）設定。workflow-schemas.js ArpeggioConfigRawSchema 準拠。 */
export interface TaktArpeggioConfig {
  source: string;
  source_path: string;
  batch_size?: number;
  concurrency?: number;
  template: string;
  merge?: { strategy?: 'concat' | 'custom'; inline_js?: string; file?: string; separator?: string };
  max_retries?: number;
  retry_delay_ms?: number;
  output_path?: string;
}

/** team_leader（動的パート分解）設定。workflow-schemas.js TeamLeaderConfigRawSchema 準拠。 */
export interface TaktTeamLeaderConfig {
  persona?: string;
  max_parts?: number;
  max_concurrency?: number;
  max_total_parts?: number;
  refill_threshold?: number;
  timeout_ms?: number;
  inspect_tools?: string[];
  part_persona?: string;
  part_tags?: string[];
  part_allowed_tools?: string[];
  part_edit?: boolean;
  part_permission_mode?: string;
}

/** 通常 step。persona/policy/knowledge/instruction はファセットのキー参照 or $param。 */
export interface TaktStep {
  name: string;
  description?: string;
  /**
   * 'system' step は `kind: system` か `mode: system` のどちらか一方でのみ表現される
   * （両方同時指定は不可。fixtures では未使用だがスキーマ上有効）。
   */
  kind?: 'agent' | 'system' | 'workflow_call';
  mode?: 'system';
  /** kind: workflow_call のとき必須 */
  call?: string;
  overrides?: { provider?: TaktProviderReference; model?: string; provider_options?: TaktProviderOptions };
  args?: Record<string, TaktFacetRefValue>;
  session?: 'continue' | 'refresh';
  tags?: string[];
  edit?: boolean;
  persona?: string;
  persona_name?: string;
  policy?: TaktFacetRefListOrParam;
  knowledge?: TaktFacetRefListOrParam;
  allow_git_commit?: boolean;
  instruction?: TaktFacetRefOrParam;
  required_permission_mode?: string;
  provider?: TaktProviderReference;
  model?: string;
  promotion?: TaktPromotionEntry[];
  provider_options?: TaktProviderOptions;
  mcp_servers?: Record<string, TaktMcpServer>;
  delay_before_ms?: number;
  structured_output?: { schema_ref: string };
  /** system step 専用の入力宣言（判別共用体。fixtures では未使用のため緩く型付け）。 */
  system_inputs?: Array<Record<string, unknown>>;
  /** system step 専用の副作用宣言（判別共用体。fixtures では未使用のため緩く型付け）。 */
  effects?: Array<Record<string, unknown>>;
  rules?: TaktRule[];
  output_contracts?: TaktOutputContracts;
  quality_gates?: TaktQualityGate[];
  pass_previous_response?: boolean;
  /** parallel step のとき（peer-review.yaml / compound-eye.yaml 参照） */
  parallel?: TaktParallelSubStep[];
  concurrency?: number;
  arpeggio?: TaktArpeggioConfig;
  team_leader?: TaktTeamLeaderConfig;
  /** 未知フィールドのパススルー */
  [key: string]: unknown;
}

/** loop monitor（cycle 検知時に judge を挟んでルート分岐）。workflow-schemas.js LoopMonitorSchema 準拠。 */
export interface TaktLoopMonitorRule {
  condition: string;
  next: string;
}
export interface TaktLoopMonitorJudge {
  persona?: string;
  provider?: TaktProviderReference;
  model?: string;
  instruction?: string;
  rules: TaktLoopMonitorRule[];
}
export interface TaktLoopMonitor {
  cycle: string[];
  threshold?: number;
  judge: TaktLoopMonitorJudge;
}

/** finding_contract（Finding Contract 機能。workflow-schemas.js FindingContractConfigRawSchema 準拠）。 */
export interface TaktFindingContract {
  ledger_path: string;
  raw_findings_path: string;
  manager: { persona: string; instruction: string; output_contract: string };
}

/** callable subworkflow 宣言（workflow_call から呼ばれる側。WorkflowSubworkflowRawSchema 準拠）。 */
export interface TaktSubworkflowParam {
  type: 'facet_ref' | 'facet_ref[]';
  facet_kind: 'knowledge' | 'policy' | 'instruction' | 'report_format';
  default?: TaktFacetRefValue;
}
export interface TaktSubworkflow {
  callable?: boolean;
  visibility?: 'internal';
  returns?: string[];
  params?: Record<string, TaktSubworkflowParam>;
}

/** ワークフロー全体設定（`workflow_config:` ブロック。WorkflowProviderOptionsWithExtendsSchema 準拠）。 */
export interface TaktWorkflowConfigBlock {
  provider?: TaktProviderReference;
  model?: string;
  provider_options?: TaktProviderOptions;
  runtime?: { prepare?: string[] };
  [key: string]: unknown;
}

export interface TaktWorkflow {
  name: string;
  description?: string;
  subworkflow?: TaktSubworkflow;
  finding_contract?: TaktFindingContract;
  workflow_config?: TaktWorkflowConfigBlock;
  rate_limit_fallback?: { switch_chain?: Array<{ provider: string; model?: string }> };
  schemas?: Record<string, string>;
  personas?: Record<string, string>;
  policies?: Record<string, string>;
  knowledge?: Record<string, string>;
  instructions?: Record<string, string>;
  report_formats?: Record<string, string>;
  max_steps?: number | 'infinite';
  /**
   * 修正根拠: 旧ドラフトは必須としていたが、WorkflowConfigRawSchema は
   * `initial_step: z.string().optional()` であり、workflowParser.js の
   * normalizeWorkflowConfig で `parsed.initial_step ?? steps[0].name` と
   * デフォルト解決している（= 省略可）と判明したため optional に修正。
   * fixtures/takt の全 7 件は明示指定しているが、コンバータ側は省略ケースも
   * 受理できなければならない。
   */
  initial_step?: string;
  steps: TaktStep[];
  loop_monitors?: TaktLoopMonitor[];
  /** interactive-mode.js INTERACTIVE_MODES 準拠。 */
  interactive_mode?: 'assistant' | 'persona' | 'quiet' | 'passthrough';
  [key: string]: unknown;
}
