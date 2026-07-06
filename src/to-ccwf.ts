/**
 * Takt workflow YAML → cc-wf-studio workflow.json 変換（takt→canvas 方向）。
 *
 * 設計は docs/mapping.md を正とする。実装前に必ず読むこと。
 * 出力は `ccwf validate` を通ること（受け入れ条件）。
 */
import type { TaktWorkflow } from './takt-types.js';

export interface CcwfWorkflowFile {
  meta?: Record<string, unknown>;
  workflow: {
    id: string;
    name: string;
    version: string;
    nodes: unknown[];
    edges: unknown[];
    [key: string]: unknown;
  };
}

export function taktToCcwf(_takt: TaktWorkflow): CcwfWorkflowFile {
  throw new Error('not implemented — see docs/mapping.md');
}
