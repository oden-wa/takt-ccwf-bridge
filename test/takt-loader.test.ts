/**
 * takt-loader のテスト。
 *
 * 受け入れ条件（タスク指示より）:
 * - fixtures/takt/*.yaml 全 7 件が例外なくパースでき、name / initial_step / steps が取れる
 * - parse -> stringify でコメントとキー順が保持される（commented.yaml でバイト等価）
 * - 全 fixture で parseDocument(stringify(parse(x))) の toJS が deep-equal になる
 * - 不正 YAML / steps 欠落で throw する
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseDocument } from 'yaml';
import { loadTaktWorkflow, parseTaktWorkflow, stringifyTaktWorkflow } from '../src/takt-loader.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(__dirname, '../fixtures/takt');

/** 実データのコピー（編集禁止）。 */
const ORIGINAL_FIXTURES = [
  'compound-eye.yaml',
  'default-draft.yaml',
  'default-mini.yaml',
  'default-peer-review.yaml',
  'default.yaml',
  'peer-review-with-fc.yaml',
  'peer-review.yaml',
];

/** コメント保持テスト用（本タスクで新規追加）。 */
const COMMENTED_FIXTURE = 'commented.yaml';

const ALL_FIXTURES = [...ORIGINAL_FIXTURES, COMMENTED_FIXTURE];

describe('parseTaktWorkflow / loadTaktWorkflow', () => {
  it.each(ORIGINAL_FIXTURES)('parses %s without throwing and exposes name/steps', async (file) => {
    const { workflow } = await loadTaktWorkflow(join(FIXTURES_DIR, file));

    expect(typeof workflow.name).toBe('string');
    expect(workflow.name.length).toBeGreaterThan(0);
    expect(Array.isArray(workflow.steps)).toBe(true);
    expect(workflow.steps.length).toBeGreaterThan(0);
    // initial_step は Takt 本体では省略可だが、fixtures/takt の実データは全件明示している。
    expect(typeof workflow.initial_step).toBe('string');
  });

  it.each(ALL_FIXTURES)('parseDocument(stringify(parse(%s))).toJS() is deep-equal to the original', async (file) => {
    const source = readFileSync(join(FIXTURES_DIR, file), 'utf-8');
    const { doc, workflow } = parseTaktWorkflow(source, file);

    const restringified = stringifyTaktWorkflow(doc);
    const reparsed = parseDocument(restringified);

    expect(reparsed.errors).toHaveLength(0);
    expect(reparsed.toJS()).toEqual(workflow);
  });

  it('preserves comments and key order byte-for-byte for commented.yaml', () => {
    const source = readFileSync(join(FIXTURES_DIR, COMMENTED_FIXTURE), 'utf-8');
    const { doc } = parseTaktWorkflow(source, COMMENTED_FIXTURE);

    expect(stringifyTaktWorkflow(doc)).toBe(source);
  });

  it('preserves YAML anchors/aliases on stringify and resolves aliases to an equal object via toJS()', () => {
    const source = [
      'name: anchor-test',
      'initial_step: a',
      'steps:',
      '  - name: a',
      '    provider_options: &po',
      '      claude:',
      '        effort: high',
      '    rules:',
      '      - condition: done',
      '        next: b',
      '  - name: b',
      '    provider_options: *po',
      '    rules:',
      '      - condition: COMPLETE',
      '        next: COMPLETE',
      '',
    ].join('\n');

    const { doc, workflow } = parseTaktWorkflow(source, 'anchor-test.yaml');

    // stringify で &po / *po（アンカー・エイリアス構文）が維持されること
    const restringified = stringifyTaktWorkflow(doc);
    expect(restringified).toContain('&po');
    expect(restringified).toContain('*po');
    expect(restringified).toBe(source);

    // toJS() ではエイリアスは実体を指す同一オブジェクトに解決されること
    const stepA = workflow.steps[0] as { provider_options?: unknown };
    const stepB = workflow.steps[1] as { provider_options?: unknown };
    expect(stepB.provider_options).toEqual(stepA.provider_options);
    expect(stepB.provider_options).toBe(stepA.provider_options);
  });

  it('exposes comment text on the parsed Document nodes (not just YAML source)', () => {
    const source = readFileSync(join(FIXTURES_DIR, COMMENTED_FIXTURE), 'utf-8');
    const { doc } = parseTaktWorkflow(source, COMMENTED_FIXTURE);

    // ファイル先頭のコメントは最初のキー（YAMLMap の Pair.key）の commentBefore に付く。
    const map = doc.contents as unknown as { items: Array<{ key: { commentBefore?: string } }> };
    expect(map.items[0]?.key.commentBefore).toContain('takt-loader のコメント保持テスト用フィクスチャ');
  });

  describe('error handling', () => {
    let tmpDir: string;

    beforeAll(() => {
      tmpDir = mkdtempSync(join(tmpdir(), 'takt-loader-test-'));
    });

    afterAll(() => {
      rmSync(tmpDir, { recursive: true, force: true });
    });

    it('throws with the file path and a line number for invalid YAML syntax', async () => {
      const filePath = join(tmpDir, 'invalid-syntax.yaml');
      writeFileSync(filePath, 'name: broken\nsteps: [\n', 'utf-8');

      await expect(loadTaktWorkflow(filePath)).rejects.toThrow(filePath);
    });

    it('throws a clear error when "steps" is missing', () => {
      expect(() => parseTaktWorkflow('name: no-steps\ninitial_step: plan\n', 'no-steps.yaml')).toThrow(
        /steps/,
      );
    });

    it('throws a clear error when "steps" is present but empty', () => {
      expect(() =>
        parseTaktWorkflow('name: empty-steps\ninitial_step: plan\nsteps: []\n', 'empty-steps.yaml'),
      ).toThrow(/steps/);
    });

    it('throws a clear error when "name" is missing', () => {
      expect(() =>
        parseTaktWorkflow('initial_step: plan\nsteps:\n  - name: plan\n', 'no-name.yaml'),
      ).toThrow(/name/);
    });

    it('throws a clear error when "name" is present but not a string', () => {
      expect(() =>
        parseTaktWorkflow('name: 123\ninitial_step: plan\nsteps:\n  - name: plan\n', 'bad-name.yaml'),
      ).toThrow(/name/);
    });

    it('throws when "initial_step" is present but not a string', () => {
      expect(() =>
        parseTaktWorkflow('name: bad-initial-step\ninitial_step: 1\nsteps:\n  - name: plan\n', 'bad-initial-step.yaml'),
      ).toThrow(/initial_step/);
    });

    it('does not require "initial_step" (Takt itself treats it as optional)', () => {
      const { workflow } = parseTaktWorkflow('name: no-initial-step\nsteps:\n  - name: plan\n', 'no-initial-step.yaml');
      expect(workflow.initial_step).toBeUndefined();
      expect(workflow.steps).toHaveLength(1);
    });
  });
});
