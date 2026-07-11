/**
 * Phase 2-lite（オプトイン機能 2 件）のテスト。詳細は docs/phase2-assessment.md 参照。
 *
 * 機能 1: edge condition 編集の rules への同期（`ccwfToTakt(ccwf, { syncConditions: true })`）。
 *   既定 false（connections を一切読まない既存挙動）を崩さないことが最重要の回帰条件。
 * 機能 2: position レイアウトキャッシュ（`taktToCcwf(takt, { layoutFrom })`）。
 */
import { validateAIGeneratedWorkflow } from '@cc-wf-studio/core';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { CcwfConnection, CcwfNode, CcwfWorkflow } from '../src/ccwf-types.js';
import { loadTaktWorkflow, parseTaktWorkflow, stringifyTaktWorkflow } from '../src/takt-loader.js';
import type { TaktWorkflow } from '../src/takt-types.js';
import { applyTaktWorkflow, ccwfToTakt } from '../src/to-takt.js';
import { taktToCcwf } from '../src/to-ccwf.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(__dirname, '../fixtures/takt/en');

function findStepNodeId(ccwf: CcwfWorkflow, stepName: string): string {
  const node = ccwf.nodes.find(
    (n) => n.type === 'prompt' && (n.data['x-takt'] as { name?: string }).name === stepName,
  );
  if (!node) throw new Error(`prompt node for step "${stepName}" not found`);
  return node.id;
}

function withCondition(ccwf: CcwfWorkflow, connectionId: string, condition: string): CcwfWorkflow {
  return {
    ...ccwf,
    connections: ccwf.connections.map((c) => (c.id === connectionId ? { ...c, condition } : c)),
  };
}

/**
 * 実ブラウザ E2E（2026-07-06、cc-wf-studio-webview 3.34.1 / `ccwf canvas` 0.2.1）で確定した
 * 事実: キャンバス保存はロード時に `edge.data` に condition が載らないため、保存のたびに
 * **全 connection の condition を落とす**。この関数はその影響だけを模す
 * （docs/mapping.md「キャンバス保存で失われるもの」参照）。
 */
function dropAllConditions(ccwf: CcwfWorkflow): CcwfWorkflow {
  return {
    ...ccwf,
    connections: ccwf.connections.map((connection) => {
      const { condition: _condition, ...rest } = connection;
      return rest;
    }),
  };
}

/**
 * `ccwf canvas` での保存時に実際に起きる変異（docs/mapping.md「キャンバス保存で
 * 失われるもの」参照）を模したもの。test/to-takt.test.ts の同名ヘルパーと同じ内容
 * （condition 同期との組み合わせテスト専用に、このファイルにも複製する）。
 */
function simulateCanvasSave(ccwf: CcwfWorkflow): CcwfWorkflow {
  const mutated: Record<string, unknown> = {
    ...ccwf,
    id: `workflow-${Date.now()}`,
    createdAt: '2099-12-31T23:59:59.000Z',
    updatedAt: '2099-12-31T23:59:59.000Z',
    nodes: ccwf.nodes.map((node) => ({
      ...node,
      name: (node.data.name as string | undefined) ?? node.id,
    })),
    subAgentFlows: [],
  };
  return mutated as unknown as CcwfWorkflow;
}

describe('Phase 2-lite 機能1: ccwfToTakt({ syncConditions: true })', () => {
  it('default.yaml: connection の condition 編集が該当 rule だけに反映され、他は不変', async () => {
    const { workflow: original } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const ccwf = taktToCcwf(original);

    const planId = findStepNodeId(ccwf, 'plan');
    const writeTestsId = findStepNodeId(ccwf, 'write_tests');
    const conn = ccwf.connections.find((c) => c.from === planId && c.to === writeTestsId);
    if (!conn) throw new Error('plan -> write_tests connection not found');

    const edited = withCondition(ccwf, conn.id, 'EDITED CONDITION');
    const { workflow, syncedConditions } = ccwfToTakt(edited, { syncConditions: true });

    expect(syncedConditions).toEqual([
      {
        step: 'plan',
        ruleIndex: 0,
        before: 'Requirements are clear and implementable',
        after: 'EDITED CONDITION',
      },
    ]);

    const planStep = workflow.steps.find((s) => s.name === 'plan');
    const originalPlan = original.steps.find((s) => s.name === 'plan');
    expect(planStep?.rules?.[0]?.condition).toBe('EDITED CONDITION');
    // 他の rule / 他フィールドは不変
    expect(planStep?.rules?.[1]).toEqual(originalPlan?.rules?.[1]);
    expect(planStep?.rules?.[2]).toEqual(originalPlan?.rules?.[2]);
    expect({ ...planStep, rules: undefined }).toEqual({ ...originalPlan, rules: undefined });

    // plan 以外の step は完全に不変
    const otherSteps = workflow.steps.filter((s) => s.name !== 'plan');
    const otherOriginalSteps = original.steps.filter((s) => s.name !== 'plan');
    expect(otherSteps).toEqual(otherOriginalSteps);
  });

  it('commented.yaml: applyTaktWorkflow の patch で該当 step 以外のコメントが不変', async () => {
    const originalSource = await readFile(join(FIXTURES_DIR, 'commented.yaml'), 'utf-8');
    const { doc, workflow: original } = parseTaktWorkflow(originalSource, 'commented.yaml');
    const ccwf = taktToCcwf(original);

    const planId = findStepNodeId(ccwf, 'plan');
    const draftId = findStepNodeId(ccwf, 'draft');
    const conn = ccwf.connections.find((c) => c.from === planId && c.to === draftId);
    if (!conn) throw new Error('plan -> draft connection not found');

    const edited = withCondition(ccwf, conn.id, 'EDITED');
    const { workflow } = ccwfToTakt(edited, { syncConditions: true });

    const patched = applyTaktWorkflow(doc, workflow);
    const result = stringifyTaktWorkflow(patched);

    expect(result).toContain('condition: EDITED');
    expect(result).not.toContain('condition: Requirements are clear and implementable');
    // applyTaktWorkflow の patch 粒度は step index 単位（既存設計）: 変更した plan step
    // （index 0）内部のコメントは（他フィールド編集時と同様）失われうるが、それ以外の
    // step（draft）やワークフローレベルのコメントは触られない
    expect(result).toContain('# draft は workflow_call で別ワークフローに委譲する');
    expect(result).toContain('# --- steps ここから ---');
    expect(result).toContain('# ワークフロー全体設定ブロック');
  });

  it('同一ターゲットに複数 rule（write_tests→draft ×2）: 2 本目の編集が 2 番目の rule に届く', async () => {
    const { workflow: original } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const ccwf = taktToCcwf(original);

    const writeTestsId = findStepNodeId(ccwf, 'write_tests');
    const draftId = findStepNodeId(ccwf, 'draft');
    const toDraftConns = ccwf.connections.filter((c) => c.from === writeTestsId && c.to === draftId);
    expect(toDraftConns).toHaveLength(2);

    const edited = withCondition(ccwf, toDraftConns[1]!.id, 'SECOND EDITED');
    const { workflow, syncedConditions } = ccwfToTakt(edited, { syncConditions: true });

    const originalWriteTests = original.steps.find((s) => s.name === 'write_tests');
    if (!originalWriteTests?.rules) throw new Error('write_tests rules not found');
    const draftRuleIndices = originalWriteTests.rules
      .map((rule, index) => (rule.next === 'draft' ? index : -1))
      .filter((index) => index !== -1);
    expect(draftRuleIndices).toHaveLength(2);

    const writeTestsStep = workflow.steps.find((s) => s.name === 'write_tests');
    expect(writeTestsStep?.rules?.[draftRuleIndices[0]!]?.condition).toBe(
      originalWriteTests.rules[draftRuleIndices[0]!]?.condition,
    );
    expect(writeTestsStep?.rules?.[draftRuleIndices[1]!]?.condition).toBe('SECOND EDITED');
    expect(syncedConditions).toEqual([
      { step: 'write_tests', ruleIndex: draftRuleIndices[1], before: originalWriteTests.rules[draftRuleIndices[1]!]?.condition, after: 'SECOND EDITED' },
    ]);
  });

  it('when を使う rule: when 側が更新され condition フィールドは生えない', () => {
    const workflow: TaktWorkflow = {
      name: 'when-rule-test',
      initial_step: 'a',
      steps: [{ name: 'a', rules: [{ when: 'foo', next: 'COMPLETE' }] }],
    };
    const ccwf = taktToCcwf(workflow);
    const aId = findStepNodeId(ccwf, 'a');
    const conn = ccwf.connections.find((c) => c.from === aId && c.to === 'end-complete');
    if (!conn) throw new Error('a -> end-complete connection not found');

    const edited = withCondition(ccwf, conn.id, 'bar');
    const { workflow: result, syncedConditions } = ccwfToTakt(edited, { syncConditions: true });

    const step = result.steps.find((s) => s.name === 'a');
    expect(step?.rules?.[0]?.when).toBe('bar');
    expect(step?.rules?.[0]).not.toHaveProperty('condition');
    expect(syncedConditions).toEqual([{ step: 'a', ruleIndex: 0, before: 'foo', after: 'bar' }]);
  });

  it('COMPLETE 行き edge の condition 編集が該当 rule に同期される', async () => {
    const { workflow: original } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const ccwf = taktToCcwf(original);
    const planId = findStepNodeId(ccwf, 'plan');
    const conn = ccwf.connections.find((c) => c.from === planId && c.to === 'end-complete');
    if (!conn) throw new Error('plan -> end-complete connection not found');

    const edited = withCondition(ccwf, conn.id, 'EDITED-COMPLETE');
    const { workflow } = ccwfToTakt(edited, { syncConditions: true });

    const planStep = workflow.steps.find((s) => s.name === 'plan');
    const rule = planStep?.rules?.find((r) => r.next === 'COMPLETE');
    expect(rule?.condition).toBe('EDITED-COMPLETE');
  });

  it('エッジ削除: 対応する connection が無い rule は warn して変更しない', async () => {
    const { workflow: original } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const ccwf = taktToCcwf(original);
    const planId = findStepNodeId(ccwf, 'plan');
    const abortConn = ccwf.connections.find((c) => c.from === planId && c.to === 'end-abort');
    if (!abortConn) throw new Error('plan -> end-abort connection not found');

    const withoutAbortEdge: CcwfWorkflow = {
      ...ccwf,
      connections: ccwf.connections.filter((c) => c.id !== abortConn.id),
    };

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { workflow, syncedConditions } = ccwfToTakt(withoutAbortEdge, { syncConditions: true });
      const planStep = workflow.steps.find((s) => s.name === 'plan');
      const originalPlan = original.steps.find((s) => s.name === 'plan');

      expect(planStep).toEqual(originalPlan);
      expect(syncedConditions).toEqual([]);
      expect(warnSpy).toHaveBeenCalled();
      expect(warnSpy.mock.calls.some((call) => String(call[0]).includes('plan'))).toBe(true);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('エッジ追加: 対応する rule が無い connection は warn して無視する', async () => {
    const { workflow: original } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const ccwf = taktToCcwf(original);
    const planId = findStepNodeId(ccwf, 'plan');
    const writeTestsId = findStepNodeId(ccwf, 'write_tests');

    const extraConnection: CcwfConnection = {
      id: 'extra-1',
      from: planId,
      to: writeTestsId,
      fromPort: 'output',
      toPort: 'input',
      condition: 'NEW EDGE',
    };
    const withExtra: CcwfWorkflow = { ...ccwf, connections: [...ccwf.connections, extraConnection] };

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { workflow, syncedConditions } = ccwfToTakt(withExtra, { syncConditions: true });
      const planStep = workflow.steps.find((s) => s.name === 'plan');
      const originalPlan = original.steps.find((s) => s.name === 'plan');

      expect(planStep).toEqual(originalPlan);
      expect(syncedConditions).toEqual([]);
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('self-loop rule は対応 connection が無くても warn されない（無編集 round-trip はゼロ差分・ゼロ warn）', async () => {
    const { workflow: original } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const ccwf = taktToCcwf(original);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { workflow, syncedConditions } = ccwfToTakt(ccwf, { syncConditions: true });
      expect(syncedConditions).toEqual([]);
      expect(workflow).toEqual(original);
      expect(warnSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('syncConditions 無指定（false）では connections をどう書き換えても結果が変わらない（既存挙動の回帰）', async () => {
    const { workflow: original } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const ccwf = taktToCcwf(original);
    const mutated: CcwfWorkflow = {
      ...ccwf,
      connections: ccwf.connections.map((c) =>
        c.condition !== undefined ? { ...c, condition: 'MUTATED' } : c,
      ),
    };

    const { workflow: withoutOptions, syncedConditions: syncedWithoutOptions } = ccwfToTakt(mutated);
    expect(syncedWithoutOptions).toEqual([]);
    expect(withoutOptions).toEqual(original);

    const { workflow: withFalse, syncedConditions: syncedWithFalse } = ccwfToTakt(mutated, {
      syncConditions: false,
    });
    expect(syncedWithFalse).toEqual([]);
    expect(withFalse).toEqual(original);
  });

  it('キャンバス保存の変異（id 再生成・node.name 再構築・subAgentFlows 付与）と condition 編集の組み合わせでも正しく同期される', async () => {
    const { workflow: original } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const ccwf = taktToCcwf(original);

    const planId = findStepNodeId(ccwf, 'plan');
    const writeTestsId = findStepNodeId(ccwf, 'write_tests');
    const conn = ccwf.connections.find((c) => c.from === planId && c.to === writeTestsId);
    if (!conn) throw new Error('plan -> write_tests connection not found');

    const edited = withCondition(ccwf, conn.id, 'COMBINED EDIT');
    const saved = simulateCanvasSave(edited);

    const { workflow, skippedNodes, syncedConditions } = ccwfToTakt(saved, { syncConditions: true });

    expect(skippedNodes).toEqual([]);
    expect(syncedConditions).toEqual([
      {
        step: 'plan',
        ruleIndex: 0,
        before: 'Requirements are clear and implementable',
        after: 'COMBINED EDIT',
      },
    ]);

    const planStep = workflow.steps.find((s) => s.name === 'plan');
    expect(planStep?.rules?.[0]?.condition).toBe('COMBINED EDIT');

    const otherSteps = workflow.steps.filter((s) => s.name !== 'plan');
    const otherOriginalSteps = original.steps.filter((s) => s.name !== 'plan');
    expect(otherSteps).toEqual(otherOriginalSteps);
  });

  it('補正1: 実際のキャンバス保存（全 connection の condition 欠落）+ --sync-conditions は安全な no-op', async () => {
    const { workflow: original } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const ccwf = taktToCcwf(original);
    const saved = dropAllConditions(ccwf);

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { workflow, syncedConditions } = ccwfToTakt(saved, { syncConditions: true });

      // rules は完全不変
      expect(syncedConditions).toEqual([]);
      expect(workflow).toEqual(original);

      // 個別 warn（deleted/added/ambiguous）は一切出ず、集約 warn が 1 行だけ出る
      const aggregateWarnings = warnSpy.mock.calls.filter((call) =>
        String(call[0]).includes('had no condition'),
      );
      const otherWarnings = warnSpy.mock.calls.filter(
        (call) => !String(call[0]).includes('had no condition'),
      );
      expect(aggregateWarnings).toHaveLength(1);
      expect(otherWarnings).toEqual([]);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('補正2 QA回帰: connections を逆順にして1本だけ condition 編集しても正しい rule だけ同期される（順序依存の誤同期を防ぐ）', async () => {
    const { workflow: original } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const ccwf = taktToCcwf(original);

    const writeTestsId = findStepNodeId(ccwf, 'write_tests');
    const draftId = findStepNodeId(ccwf, 'draft');
    const toDraftConns = ccwf.connections.filter((c) => c.from === writeTestsId && c.to === draftId);
    expect(toDraftConns).toHaveLength(2);
    const [connA, connB] = toDraftConns; // connA は宣言順で rule[0] 由来、connB は rule[1] 由来

    // connA だけを編集し、connB（未編集・元の値のまま）との物理的な配列順を入れ替える。
    // 旧実装（位置ベースの k 番目ペアリング）だとこの入れ替えにより、未編集の rule[1] が
    // 誤って書き換えられていた（QA が手動確認したバグ）。値一致優先ペアリングなら
    // 順序に関係なく正しい rule だけが更新されるはず。
    const editedConnA = { ...connA!, condition: 'EDITED-ONLY-CONN-A' };
    const others = ccwf.connections.filter((c) => c.id !== connA!.id && c.id !== connB!.id);
    const reordered: CcwfWorkflow = {
      ...ccwf,
      connections: [...others, connB!, editedConnA], // connB が先、editedConnA が後（宣言順と逆）
    };

    const { workflow, syncedConditions } = ccwfToTakt(reordered, { syncConditions: true });

    const originalWriteTests = original.steps.find((s) => s.name === 'write_tests');
    if (!originalWriteTests?.rules) throw new Error('write_tests rules not found');
    const draftRuleIndices = originalWriteTests.rules
      .map((rule, index) => (rule.next === 'draft' ? index : -1))
      .filter((index) => index !== -1);

    const writeTestsStep = workflow.steps.find((s) => s.name === 'write_tests');
    // rule[0]（connA に対応）だけが更新され、rule[1]（connB、未編集）は不変
    expect(writeTestsStep?.rules?.[draftRuleIndices[0]!]?.condition).toBe('EDITED-ONLY-CONN-A');
    expect(writeTestsStep?.rules?.[draftRuleIndices[1]!]?.condition).toBe(
      originalWriteTests.rules[draftRuleIndices[1]!]?.condition,
    );
    expect(syncedConditions).toEqual([
      {
        step: 'write_tests',
        ruleIndex: draftRuleIndices[0],
        before: originalWriteTests.rules[draftRuleIndices[0]!]?.condition,
        after: 'EDITED-ONLY-CONN-A',
      },
    ]);
  });

  it('補正2: 同一ターゲットで 2 本同時編集（2:2）は曖昧なため warn してグループ全体を同期しない', async () => {
    const { workflow: original } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const ccwf = taktToCcwf(original);

    const writeTestsId = findStepNodeId(ccwf, 'write_tests');
    const draftId = findStepNodeId(ccwf, 'draft');
    const toDraftConns = ccwf.connections.filter((c) => c.from === writeTestsId && c.to === draftId);
    expect(toDraftConns).toHaveLength(2);

    // 両方とも、元の値ともお互いの値とも異なる新しい値に編集する（値一致で拾えないようにする）
    const bothEdited = ccwf.connections.map((c) => {
      if (c.id === toDraftConns[0]!.id) return { ...c, condition: 'BOTH-EDITED-A' };
      if (c.id === toDraftConns[1]!.id) return { ...c, condition: 'BOTH-EDITED-B' };
      return c;
    });
    const mutated: CcwfWorkflow = { ...ccwf, connections: bothEdited };

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { workflow, syncedConditions } = ccwfToTakt(mutated, { syncConditions: true });

      const originalWriteTests = original.steps.find((s) => s.name === 'write_tests');
      const writeTestsStep = workflow.steps.find((s) => s.name === 'write_tests');
      expect(writeTestsStep).toEqual(originalWriteTests);
      expect(syncedConditions).toEqual([]);
      expect(warnSpy.mock.calls.some((call) => String(call[0]).includes('ambiguous'))).toBe(true);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('補正3: condition も when も持たない rule には when を注入せず warn して無視する', () => {
    const workflow: TaktWorkflow = {
      name: 'no-condition-rule-test',
      initial_step: 'a',
      steps: [{ name: 'a', rules: [{ return: 'need_replan' }] }],
    };
    const ccwf = taktToCcwf(workflow);
    const aId = findStepNodeId(ccwf, 'a');
    const conn = ccwf.connections.find((c) => c.from === aId && c.to === 'end-return-need_replan');
    if (!conn) throw new Error('a -> end-return-need_replan connection not found');

    // rule 自体には condition も when も無いが、キャンバス側で（何らかの理由で）
    // condition が付いてしまっているケースを想定する。
    const edited = withCondition(ccwf, conn.id, 'someone typed a condition anyway');

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { workflow: result, syncedConditions } = ccwfToTakt(edited, { syncConditions: true });

      const step = result.steps.find((s) => s.name === 'a');
      expect(step?.rules?.[0]).not.toHaveProperty('when');
      expect(step?.rules?.[0]).not.toHaveProperty('condition');
      expect(step?.rules?.[0]).toEqual({ return: 'need_replan' });
      expect(syncedConditions).toEqual([]);
      expect(warnSpy).toHaveBeenCalled();
      expect(
        warnSpy.mock.calls.some((call) => String(call[0]).includes('neither "condition" nor "when"')),
      ).toBe(true);
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe('Phase 2-lite 機能2: taktToCcwf(takt, { layoutFrom })', () => {
  it('layoutFrom の position が引き継がれ、layoutFrom に無いノードは自動レイアウト、余分なノードは無視される', async () => {
    const { workflow: original } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const firstCcwf = taktToCcwf(original);
    const planId = findStepNodeId(firstCcwf, 'plan');

    const bogusExtraNode: CcwfNode = {
      id: 'bogus-extra-node',
      type: 'prompt',
      name: 'bogus-extra-node',
      position: { x: 1, y: 1 },
      data: {},
    };

    const layoutFrom: CcwfWorkflow = {
      ...firstCcwf,
      nodes: [
        ...firstCcwf.nodes
          .filter((n) => n.id !== 'end-complete') // 意図的に欠落させる = 自動レイアウトが効くはず
          .map((n) => (n.id === planId ? { ...n, position: { x: 999, y: 888 }, style: { width: 500 } } : n)),
        bogusExtraNode,
      ],
    };

    const secondCcwf = taktToCcwf(original, { layoutFrom });

    const planNode = secondCcwf.nodes.find((n) => n.id === planId);
    expect(planNode?.position).toEqual({ x: 999, y: 888 });
    expect(planNode?.style).toEqual({ width: 500 });

    const endCompleteBefore = firstCcwf.nodes.find((n) => n.id === 'end-complete');
    const endCompleteAfter = secondCcwf.nodes.find((n) => n.id === 'end-complete');
    expect(endCompleteAfter?.position).toEqual(endCompleteBefore?.position);

    expect(secondCcwf.nodes.some((n) => n.id === 'bogus-extra-node')).toBe(false);
    expect(secondCcwf.nodes).toHaveLength(firstCcwf.nodes.length);
  });

  it('layoutFrom を使っても validate が通り、position 以外の内容は不変', async () => {
    const { workflow: original } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const firstCcwf = taktToCcwf(original);

    const layoutFrom: CcwfWorkflow = {
      ...firstCcwf,
      nodes: firstCcwf.nodes.map((n) => ({
        ...n,
        position: { x: n.position.x + 1000, y: n.position.y + 1000 },
      })),
    };

    const secondCcwf = taktToCcwf(original, { layoutFrom });
    const result = validateAIGeneratedWorkflow(secondCcwf);
    expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
    expect(result.valid).toBe(true);

    const stripPosition = (ccwf: CcwfWorkflow) => ({
      ...ccwf,
      nodes: ccwf.nodes.map(({ position: _position, ...rest }) => rest),
    });
    expect(stripPosition(secondCcwf)).toEqual(stripPosition(firstCcwf));

    for (const node of secondCcwf.nodes) {
      const before = firstCcwf.nodes.find((n) => n.id === node.id);
      expect(node.position).toEqual({ x: before!.position.x + 1000, y: before!.position.y + 1000 });
    }
  });
});
