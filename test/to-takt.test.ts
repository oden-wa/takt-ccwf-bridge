/**
 * ccwfToTakt / applyTaktWorkflow（cc-wf-studio workflow.json → Takt workflow YAML）のテスト。
 *
 * 受け入れ条件（タスク指示より）:
 * - fixtures/takt/*.yaml 全 8 件: taktToCcwf → ccwfToTakt の結果が
 *   parseTaktWorkflow(元).workflow と deep-equal（フィールド欠落ゼロ）
 * - 全 8 件: patch 方式（applyTaktWorkflow(元doc, 再構成結果)）の toString() が
 *   元ファイルとバイト同一（コメント・キー順保持）
 * - start ノード欠落 / start に x-takt 無しで throw
 * - x-takt 無し step ノードが skippedNodes に載り、workflow から除外される
 * - 差分がある場合の patch（該当キーだけ変わり、コメントは残る）
 * - キャンバス保存で起きる変異（id 再生成 / createdAt・updatedAt 上書き / node.name の
 *   `data.name || id` 再構築 / workflow レベルへの未知フィールド付与）を経ても
 *   roundtrip が壊れない（round-trip の正は x-takt のみという設計の回帰テスト）
 * - steps の並びは nodes 配列の出現順にのみ依存する（順序契約の固定）
 */
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { CcwfWorkflow } from '../src/ccwf-types.js';
import { loadTaktWorkflow, parseTaktWorkflow, stringifyTaktWorkflow } from '../src/takt-loader.js';
import { applyTaktWorkflow, ccwfToTakt } from '../src/to-takt.js';
import { taktToCcwf } from '../src/to-ccwf.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(__dirname, '../fixtures/takt');

/** fixtures/takt 全 8 件（実データ 7 件 + コメント保持テスト用 1 件）。 */
const ALL_FIXTURES = [
  'commented.yaml',
  'compound-eye.yaml',
  'default-draft.yaml',
  'default-mini.yaml',
  'default-peer-review.yaml',
  'default.yaml',
  'peer-review-with-fc.yaml',
  'peer-review.yaml',
];

/**
 * `ccwf canvas` での保存時に実際に起きる変異（docs/mapping.md「キャンバス保存で
 * 失われるもの」参照）を模したものを taktToCcwf の出力に適用する。
 * round-trip の正は `data["x-takt"]` のみなので、これらの変異があっても
 * ccwfToTakt / applyTaktWorkflow の結果は変わらないはず（回帰テスト用）。
 */
function simulateCanvasSave(ccwf: CcwfWorkflow): CcwfWorkflow {
  const mutated: Record<string, unknown> = {
    ...ccwf,
    id: `workflow-${Date.now()}`,
    createdAt: '2099-12-31T23:59:59.000Z',
    updatedAt: '2099-12-31T23:59:59.000Z',
    // webview の保存シリアライザは `data.name || node.id` でトップレベル name を再構築する
    nodes: ccwf.nodes.map((node) => ({
      ...node,
      name: (node.data.name as string | undefined) ?? node.id,
    })),
    // 保存時にトップレベルへ追加されうる未知フィールドの想定（ccwfToTakt が読まないことの確認用）
    subAgentFlows: [],
  };
  return mutated as unknown as CcwfWorkflow;
}

describe('ccwfToTakt', () => {
  it.each(ALL_FIXTURES)(
    'reconstructs a TaktWorkflow deep-equal to the original for %s (taktToCcwf → ccwfToTakt)',
    async (file) => {
      const { workflow: original } = await loadTaktWorkflow(join(FIXTURES_DIR, file));
      const ccwf = taktToCcwf(original);
      const { workflow: reconstructed, skippedNodes } = ccwfToTakt(ccwf);

      expect(skippedNodes).toEqual([]);
      expect(reconstructed).toEqual(original);
    },
  );

  it.each(ALL_FIXTURES)(
    'applyTaktWorkflow on the original Document produces byte-identical output for %s (no-op patch)',
    async (file) => {
      const originalSource = await readFile(join(FIXTURES_DIR, file), 'utf-8');
      const { doc, workflow: original } = parseTaktWorkflow(originalSource, file);

      const ccwf = taktToCcwf(original);
      const { workflow: reconstructed } = ccwfToTakt(ccwf);

      const patched = applyTaktWorkflow(doc, reconstructed);
      expect(stringifyTaktWorkflow(patched)).toBe(originalSource);
    },
  );

  it.each(ALL_FIXTURES)(
    'roundtrip survives simulated canvas save for %s (id/createdAt/updatedAt/node.name/subAgentFlows mutated)',
    async (file) => {
      const originalSource = await readFile(join(FIXTURES_DIR, file), 'utf-8');
      const { doc, workflow: original } = parseTaktWorkflow(originalSource, file);

      const ccwf = taktToCcwf(original);
      const savedCcwf = simulateCanvasSave(ccwf);

      const { workflow: reconstructed, skippedNodes } = ccwfToTakt(savedCcwf);
      expect(skippedNodes, file).toEqual([]);
      expect(reconstructed, file).toEqual(original);

      const patched = applyTaktWorkflow(doc, reconstructed);
      expect(stringifyTaktWorkflow(patched), file).toBe(originalSource);
    },
  );

  it('keeps step order dictated purely by nodes array order (order contract)', async () => {
    const { workflow: original } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const ccwf = taktToCcwf(original);

    const startNode = ccwf.nodes.find((n) => n.type === 'start');
    if (!startNode) throw new Error('start node not found');
    const endNodes = ccwf.nodes.filter((n) => n.type === 'end');
    const stepNodes = ccwf.nodes.filter((n) => n.type !== 'start' && n.type !== 'end');
    expect(stepNodes.length).toBeGreaterThan(1); // reversing a single-node array wouldn't prove anything

    const reversedCcwf: CcwfWorkflow = {
      ...ccwf,
      nodes: [startNode, ...[...stepNodes].reverse(), ...endNodes],
    };

    const { workflow, skippedNodes } = ccwfToTakt(reversedCcwf);

    expect(skippedNodes).toEqual([]);
    expect(workflow.steps.map((step) => step.name)).toEqual(
      [...original.steps.map((step) => step.name)].reverse(),
    );
  });

  it('throws when the workflow has no "start" node', () => {
    const ccwf: CcwfWorkflow = {
      id: 'w1',
      name: 'no-start',
      version: '1.0.0',
      nodes: [{ id: 'a', type: 'prompt', name: 'a', position: { x: 0, y: 0 }, data: { 'x-takt': { name: 'a' } } }],
      connections: [],
      createdAt: '1970-01-01T00:00:00.000Z',
      updatedAt: '1970-01-01T00:00:00.000Z',
    };

    expect(() => ccwfToTakt(ccwf)).toThrow(/start/);
  });

  it('throws when the "start" node has no data["x-takt"]', () => {
    const ccwf: CcwfWorkflow = {
      id: 'w1',
      name: 'start-no-x-takt',
      version: '1.0.0',
      nodes: [
        { id: 'start', type: 'start', name: 'Start', position: { x: 0, y: 0 }, data: { label: 'Start' } },
        { id: 'a', type: 'prompt', name: 'a', position: { x: 0, y: 0 }, data: { 'x-takt': { name: 'a' } } },
      ],
      connections: [],
      createdAt: '1970-01-01T00:00:00.000Z',
      updatedAt: '1970-01-01T00:00:00.000Z',
    };

    expect(() => ccwfToTakt(ccwf)).toThrow(/x-takt/);
  });

  it('warns and skips a node with no data["x-takt"] (canvas-added node), recording it in skippedNodes', async () => {
    const { workflow: original } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const ccwf = taktToCcwf(original);

    // キャンバスで手動追加された想定の x-takt を持たないノードを差し込む
    ccwf.nodes.push({
      id: 'manual-node',
      type: 'prompt',
      name: 'manual-node',
      position: { x: 999, y: 999 },
      data: { label: 'manually added on canvas' },
    });

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const { workflow, skippedNodes } = ccwfToTakt(ccwf);

      expect(skippedNodes).toEqual(['manual-node']);
      expect(workflow.steps.some((step) => step.name === 'manual-node')).toBe(false);
      expect(workflow.steps).toHaveLength(original.steps.length);
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0]?.[0]).toContain('manual-node');
    } finally {
      warnSpy.mockRestore();
    }
  });

  describe('applyTaktWorkflow (patch with an actual diff)', () => {
    it('only rewrites the changed top-level key and preserves comments elsewhere', async () => {
      const originalSource = await readFile(join(FIXTURES_DIR, 'commented.yaml'), 'utf-8');
      const { doc, workflow: original } = parseTaktWorkflow(originalSource, 'commented.yaml');

      const ccwf = taktToCcwf(original);
      const { workflow: reconstructed } = ccwfToTakt(ccwf);
      const modified = { ...reconstructed, max_steps: 99 };

      const patched = applyTaktWorkflow(doc, modified);
      const result = stringifyTaktWorkflow(patched);

      expect(result).toContain('max_steps: 99');
      expect(result).not.toContain('max_steps: 30');
      // 他のコメントは触られていないこと
      expect(result).toContain('# ワークフロー名');
      expect(result).toContain('# 担当ペルソナ');
      expect(result).toContain('# --- steps ここから ---');
    });

    it('only rewrites the changed step index and preserves comments on untouched steps', async () => {
      const originalSource = await readFile(join(FIXTURES_DIR, 'commented.yaml'), 'utf-8');
      const { doc, workflow: original } = parseTaktWorkflow(originalSource, 'commented.yaml');

      const ccwf = taktToCcwf(original);
      const { workflow: reconstructed } = ccwfToTakt(ccwf);
      const modifiedSteps = reconstructed.steps.map((step, index) =>
        index === 0 ? { ...step, description: 'edited for the test' } : step,
      );
      const modified = { ...reconstructed, steps: modifiedSteps };

      const patched = applyTaktWorkflow(doc, modified);
      const result = stringifyTaktWorkflow(patched);

      expect(result).toContain('description: edited for the test');
      // 変更していない draft step 周りのコメントは残ること
      expect(result).toContain('# draft は workflow_call で別ワークフローに委譲する');
    });
  });
});
