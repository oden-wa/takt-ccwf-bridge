/**
 * cc-wf-studio workflow.json → Takt workflow YAML 変換（canvas→takt 方向）。
 *
 * round-trip 損失ゼロが受け入れ条件:
 * takt YAML → ccwf → takt YAML で意味的等価（フィールド欠落なし）であること。
 * 未対応フィールドはノードの x-takt メタデータ経由でパススルーする（docs/mapping.md 参照）。
 */
import type { TaktWorkflow } from './takt-types.js';
import type { CcwfWorkflowFile } from './to-ccwf.js';

export function ccwfToTakt(_ccwf: CcwfWorkflowFile): TaktWorkflow {
  throw new Error('not implemented — see docs/mapping.md');
}
