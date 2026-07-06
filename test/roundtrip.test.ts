/**
 * 受け入れテスト（Phase 1 の done-means をそのままテスト化したもの）。
 * 実装が進んだら todo を外していく。
 *
 * takt → ccwf 側は test/to-ccwf.test.ts で詳細にカバーしているため、ここでは
 * done-means の文言に対応する形で薄く再確認するだけに留める。
 */
import { validateAIGeneratedWorkflow } from '@cc-wf-studio/core';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadTaktWorkflow, parseTaktWorkflow, stringifyTaktWorkflow } from '../src/takt-loader.js';
import { taktToCcwf } from '../src/to-ccwf.js';
import { applyTaktWorkflow, ccwfToTakt } from '../src/to-takt.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(__dirname, '../fixtures/takt');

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

describe('takt → ccwf', () => {
  it('converts fixtures/takt/*.yaml (all 8) to workflow.json without throwing', async () => {
    for (const file of ALL_FIXTURES) {
      const { workflow } = await loadTaktWorkflow(join(FIXTURES_DIR, file));
      expect(() => taktToCcwf(workflow)).not.toThrow();
    }
  });

  it('produces output that passes ccwf validate (validateAIGeneratedWorkflow)', async () => {
    for (const file of ALL_FIXTURES) {
      const { workflow } = await loadTaktWorkflow(join(FIXTURES_DIR, file));
      const result = validateAIGeneratedWorkflow(taktToCcwf(workflow));
      expect(result.valid, `${file}: ${JSON.stringify(result.errors)}`).toBe(true);
    }
  });

  it('turns rules condition→next into condition-carrying connections', async () => {
    const { workflow } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const ccwf = taktToCcwf(workflow);
    const withCondition = ccwf.connections.filter((c) => c.condition !== undefined);
    expect(withCondition.length).toBeGreaterThan(0);
  });

  it('turns COMPLETE / ABORT into end nodes', async () => {
    const { workflow } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const ccwf = taktToCcwf(workflow);
    expect(ccwf.nodes.find((n) => n.id === 'end-complete')).toBeDefined();
    expect(ccwf.nodes.find((n) => n.id === 'end-abort')).toBeDefined();
  });

  it('turns a kind: workflow_call step into a node carrying workflow_call info in x-takt', async () => {
    const { workflow } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const ccwf = taktToCcwf(workflow);
    const draftNode = ccwf.nodes.find(
      (n) => n.type === 'prompt' && (n.data['x-takt'] as { name?: string }).name === 'draft',
    );
    expect((draftNode?.data['x-takt'] as { kind?: string } | undefined)?.kind).toBe('workflow_call');
  });

  it('represents a parallel step as a single node (peer-review.yaml)', async () => {
    const { workflow } = await loadTaktWorkflow(join(FIXTURES_DIR, 'peer-review.yaml'));
    const ccwf = taktToCcwf(workflow);
    const promptNodes = ccwf.nodes.filter((n) => n.type === 'prompt');
    expect(promptNodes).toHaveLength(workflow.steps.length);
    const reviewersNode = promptNodes.find(
      (n) => (n.data['x-takt'] as { name?: string }).name === 'reviewers',
    );
    expect(Array.isArray((reviewersNode?.data['x-takt'] as { parallel?: unknown[] }).parallel)).toBe(true);
  });
});

describe('ccwf → takt (round-trip)', () => {
  it('takt → ccwf → takt で意味的等価（YAML を正規化比較してフィールド欠落なし）', async () => {
    for (const file of ALL_FIXTURES) {
      const originalSource = await readFile(join(FIXTURES_DIR, file), 'utf-8');
      const { doc, workflow: original } = parseTaktWorkflow(originalSource, file);

      const ccwf = taktToCcwf(original);
      const { workflow: roundtripped, skippedNodes } = ccwfToTakt(ccwf);

      // フィールド欠落ゼロ: 正規化（doc.toJS() 相当のプレーンオブジェクト）比較で完全一致
      expect(skippedNodes, file).toEqual([]);
      expect(roundtripped, file).toEqual(original);

      // コメント・キー順も保持されること（patch 方式で無変更なら元ファイルとバイト同一）
      const patched = applyTaktWorkflow(doc, roundtripped);
      expect(stringifyTaktWorkflow(patched), file).toBe(originalSource);
    }
  });

  it('未対応フィールド（provider_options / mcp_servers / output_contracts 等）がパススルーされる', async () => {
    // default.yaml の plan / write_tests step は provider_options.claude.allowed_tools /
    // mcp_servers.linear / output_contracts.report を持つ（ccwf 側に対応物が無いフィールド）。
    const { workflow: original } = await loadTaktWorkflow(join(FIXTURES_DIR, 'default.yaml'));
    const ccwf = taktToCcwf(original);
    const { workflow: roundtripped } = ccwfToTakt(ccwf);

    const originalPlan = original.steps.find((step) => step.name === 'plan');
    const roundtrippedPlan = roundtripped.steps.find((step) => step.name === 'plan');
    expect(roundtrippedPlan?.provider_options).toEqual(originalPlan?.provider_options);
    expect(roundtrippedPlan?.mcp_servers).toEqual(originalPlan?.mcp_servers);
    expect(roundtrippedPlan?.output_contracts).toEqual(originalPlan?.output_contracts);

    const originalWriteTests = original.steps.find((step) => step.name === 'write_tests');
    const roundtrippedWriteTests = roundtripped.steps.find((step) => step.name === 'write_tests');
    expect(roundtrippedWriteTests?.required_permission_mode).toBe(
      originalWriteTests?.required_permission_mode,
    );
    expect(roundtrippedWriteTests?.policy).toEqual(originalWriteTests?.policy);
  });
});
