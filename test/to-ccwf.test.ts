/**
 * taktToCcwf（Takt workflow YAML → cc-wf-studio workflow.json）のテスト。
 *
 * 受け入れ条件（タスク指示より）:
 * - fixtures/takt/*.yaml 全 7 件（commented.yaml 含む）が例外なく変換でき、
 *   `validateAIGeneratedWorkflow`（@cc-wf-studio/core）で valid になる
 * - default.yaml: rules が condition 付き connection になる／COMPLETE・ABORT が
 *   end ノードに落ちる／write_tests の自己ループエッジが無い／workflow_call step が
 *   x-takt に kind/call/args を保持する
 * - peer-review.yaml: parallel が 1 ノードに畳まれ x-takt に parallel 配列全体が
 *   残る／return が end-return-* ノードになる
 * - 全 step の x-takt が元 YAML の step と deep-equal（原文まるごと退避の検証）
 * - start ノードの x-takt に workflow_config / max_steps 等が入る
 */
import { validateAIGeneratedWorkflow } from '@cc-wf-studio/core';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { CcwfNode, CcwfWorkflow } from '../src/ccwf-types.js';
import { loadTaktWorkflow } from '../src/takt-loader.js';
import type { TaktWorkflow } from '../src/takt-types.js';
import { taktToCcwf } from '../src/to-ccwf.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(__dirname, '../fixtures/takt/en');

/** fixtures/takt 全 7 件（実データ 7 件 + コメント保持テスト用 1 件）。 */
const ALL_FIXTURES = [
  'commented.yaml',
  'compound-eye.yaml',
  'default-draft.yaml',
  'default-mini.yaml',
  'default-peer-review.yaml',
  'default.yaml',
  'peer-review.yaml',
];

function xTaktOf(node: CcwfNode): Record<string, unknown> {
  return node.data['x-takt'] as Record<string, unknown>;
}

function findStepNode(ccwf: CcwfWorkflow, stepName: string): CcwfNode {
  const node = ccwf.nodes.find((n) => n.type === 'prompt' && xTaktOf(n).name === stepName);
  if (!node) throw new Error(`prompt node for step "${stepName}" not found`);
  return node;
}

describe('taktToCcwf', () => {
  it.each(ALL_FIXTURES)('converts %s without throwing', async (file) => {
    const { workflow } = await loadTaktWorkflow(join(FIXTURES_DIR, file));
    expect(() => taktToCcwf(workflow)).not.toThrow();
  });

  it.each(ALL_FIXTURES)('produces output valid per validateAIGeneratedWorkflow (%s)', async (file) => {
    const { workflow } = await loadTaktWorkflow(join(FIXTURES_DIR, file));
    const ccwf = taktToCcwf(workflow);
    const result = validateAIGeneratedWorkflow(ccwf);
    expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it.each(ALL_FIXTURES)('keeps every step verbatim in data["x-takt"] (%s)', async (file) => {
    const { workflow } = await loadTaktWorkflow(join(FIXTURES_DIR, file));
    const ccwf = taktToCcwf(workflow);
    const promptNodes = ccwf.nodes.filter((n) => n.type === 'prompt');
    expect(promptNodes).toHaveLength(workflow.steps.length);

    for (const step of workflow.steps) {
      const node = findStepNode(ccwf, step.name);
      expect(xTaktOf(node)).toEqual(step);
    }
  });

  describe('default.yaml', () => {
    it('turns rules into condition-carrying connections, folds COMPLETE/ABORT into end nodes, and skips the write_tests self-loop', async () => {
      const { workflow } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
      const ccwf = taktToCcwf(workflow);

      const planId = findStepNode(ccwf, 'plan').id;
      const writeTestsId = findStepNode(ccwf, 'write_tests').id;

      const planToWriteTests = ccwf.connections.find((c) => c.from === planId && c.to === writeTestsId);
      expect(planToWriteTests?.condition).toBe('Requirements are clear and implementable');

      expect(ccwf.nodes.find((n) => n.id === 'end-complete')).toBeDefined();
      expect(ccwf.nodes.find((n) => n.id === 'end-abort')).toBeDefined();

      // write_tests には `next: write_tests` の自己ループ rule があるが、エッジ化されないこと
      const selfLoop = ccwf.connections.find((c) => c.from === writeTestsId && c.to === writeTestsId);
      expect(selfLoop).toBeUndefined();
    });

    it('keeps kind/call/args for the workflow_call step in x-takt', async () => {
      const { workflow } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
      const ccwf = taktToCcwf(workflow);

      const draftXTakt = xTaktOf(findStepNode(ccwf, 'draft'));
      expect(draftXTakt.kind).toBe('workflow_call');
      expect(draftXTakt.call).toBe('default-draft');
      expect(draftXTakt.args).toEqual({ impl_instruction: 'implement-after-tests' });
    });

    it('renders a human-readable digest into data.prompt for write_tests (rules + self-loop annotation)', async () => {
      const { workflow } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
      const ccwf = taktToCcwf(workflow);

      const prompt = findStepNode(ccwf, 'write_tests').data.prompt;
      expect(prompt).toContain('Tests written successfully → draft');
      expect(prompt).toContain('自ループ');
    });

    it('renders workflow_call header and args into data.prompt for draft', async () => {
      const { workflow } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
      const ccwf = taktToCcwf(workflow);

      const prompt = findStepNode(ccwf, 'draft').data.prompt;
      expect(prompt).toContain('⤷ workflow_call: default-draft');
      expect(prompt).toContain('args: impl_instruction=implement-after-tests');
    });
  });

  describe('peer-review.yaml', () => {
    it('collapses the parallel step into a single node carrying the whole parallel array in x-takt', async () => {
      const { workflow } = await loadTaktWorkflow(join(FIXTURES_DIR, 'peer-review.yaml'));
      const ccwf = taktToCcwf(workflow);

      const promptNodes = ccwf.nodes.filter((n) => n.type === 'prompt');
      expect(promptNodes).toHaveLength(workflow.steps.length);

      const reviewersXTakt = xTaktOf(findStepNode(ccwf, 'reviewers'));
      expect(Array.isArray(reviewersXTakt.parallel)).toBe(true);
      expect(reviewersXTakt.parallel).toHaveLength(6);
    });

    it('turns a `return` rule into an end-return-* node', async () => {
      const { workflow } = await loadTaktWorkflow(join(FIXTURES_DIR, 'peer-review.yaml'));
      const ccwf = taktToCcwf(workflow);

      const endReturnNode = ccwf.nodes.find((n) => n.id.startsWith('end-return-'));
      expect(endReturnNode).toBeDefined();
      expect(endReturnNode?.id).toBe('end-return-need_replan');
      expect(endReturnNode?.name).toBe('need_replan');

      // fix / escalate-fix はどちらも return: need_replan を持つので同じ end ノードに合流する
      const incoming = ccwf.connections.filter((c) => c.to === endReturnNode?.id);
      expect(incoming.length).toBeGreaterThanOrEqual(2);
    });

    it('renders a parallel digest with a sub-step line per reviewer into data.prompt', async () => {
      const { workflow } = await loadTaktWorkflow(join(FIXTURES_DIR, 'peer-review.yaml'));
      const ccwf = taktToCcwf(workflow);

      const prompt = findStepNode(ccwf, 'reviewers').data.prompt;
      expect(prompt).toContain('⇉ parallel (6):');
      expect(prompt).toContain('- arch-review');
      expect(prompt).toContain('- ai-antipattern-review-2nd');
    });
  });

  it('carries workflow-level config (workflow_config / max_steps) into the start node\'s x-takt', async () => {
    const { workflow } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const ccwf = taktToCcwf(workflow);

    const startNode = ccwf.nodes.find((n) => n.id === 'start');
    expect(startNode).toBeDefined();
    const startXTakt = xTaktOf(startNode!);
    expect(startXTakt.workflow_config).toEqual(workflow.workflow_config);
    expect(startXTakt.max_steps).toBe(30);
    expect(startXTakt).not.toHaveProperty('steps');
  });

  describe('edge cases (ad-hoc TaktWorkflow, not covered by fixtures)', () => {
    it('does not turn a `next` inside a parallel sub-step rule into a top-level connection', () => {
      // fixtures/takt の parallel サブステップ rules は next を持たない（approved/needs_fix の
      // ような素通しの条件のみ）ため、next 付きの場合の挙動が未検証だった。
      const workflow: TaktWorkflow = {
        name: 'parallel-substep-next-test',
        initial_step: 'reviewers',
        steps: [
          {
            name: 'reviewers',
            parallel: [
              {
                name: 'sub-a',
                rules: [{ condition: 'approved', next: 'fix' }],
              },
            ],
            rules: [{ condition: 'all done', next: 'COMPLETE' }],
          },
          {
            name: 'fix',
            rules: [{ condition: 'done', next: 'COMPLETE' }],
          },
        ],
      };

      const ccwf = taktToCcwf(workflow);
      const reviewersId = findStepNode(ccwf, 'reviewers').id;
      const fixId = findStepNode(ccwf, 'fix').id;

      // reviewers → fix のエッジは存在してはいけない（サブステップ rule の next は無視される）
      expect(ccwf.connections.find((c) => c.from === reviewersId && c.to === fixId)).toBeUndefined();
      // 期待される connection は start→reviewers, reviewers→end-complete, fix→end-complete の 3 本のみ
      expect(ccwf.connections).toHaveLength(3);
    });

    it('renders $param-ref objects inside policy/knowledge lists as JSON, not [object Object]', () => {
      const workflow: TaktWorkflow = {
        name: 'facet-list-param-ref-test',
        initial_step: 's',
        steps: [
          {
            name: 's',
            policy: [{ $param: 'pol' }] as unknown as string[],
            knowledge: ['architecture', { $param: 'k' }] as unknown as string[],
            rules: [{ when: 'x', next: 'COMPLETE' }],
          },
        ],
      };

      const ccwf = taktToCcwf(workflow);
      const prompt = findStepNode(ccwf, 's').data.prompt;

      expect(prompt).not.toContain('[object Object]');
      expect(prompt).toContain('{"$param":"pol"}');
      expect(prompt).toContain('architecture, {"$param":"k"}');
    });

    it('does not synthesize an end node when a workflow has no terminal rule (COMPLETE/ABORT/return) — fixed as spec, no fallback', () => {
      // プロジェクト原則: フォールバック実装を勝手に追加しない。実 Takt ワークフローは
      // 必ず終端ルールを持つため、このケースは Phase 1 スコープ外として MISSING_END_NODE を
      // そのまま返す（docs/mapping.md 参照）。
      const workflow: TaktWorkflow = {
        name: 'no-terminal-rules',
        initial_step: 'only-step',
        steps: [{ name: 'only-step' }],
      };

      const ccwf = taktToCcwf(workflow);
      expect(ccwf.nodes.some((n) => n.type === 'end')).toBe(false);

      const result = validateAIGeneratedWorkflow(ccwf);
      expect(result.valid).toBe(false);
      expect(result.errors.map((e) => e.code)).toContain('MISSING_END_NODE');
    });
  });
});
