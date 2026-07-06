/**
 * 受け入れテスト（Phase 1 の done-means をそのままテスト化したもの）。
 * 実装が進んだら todo を外していく。
 */
import { describe, it } from 'vitest';

describe('takt → ccwf', () => {
  it.todo('fixtures/takt/*.yaml 全件が例外なく workflow.json に変換できる');
  it.todo('変換結果が ccwf validate を通る');
  it.todo('rules の condition→next が条件付きエッジとして表現される');
  it.todo('COMPLETE / ABORT が end ノードに落ちる');
  it.todo('kind: workflow_call が subAgentFlow 相当のノードになる');
  it.todo('parallel step が表現される（peer-review.yaml）');
});

describe('ccwf → takt (round-trip)', () => {
  it.todo('takt → ccwf → takt で意味的等価（YAML を正規化比較してフィールド欠落なし）');
  it.todo('未対応フィールド（provider_options / mcp_servers / output_contracts 等）がパススルーされる');
});
