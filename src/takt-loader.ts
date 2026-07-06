/**
 * Takt workflow YAML ローダ。
 *
 * `yaml` パッケージ（eemeli/yaml）の Document API を使い、コメント・キー順を保持した
 * まま読み書きする。`parse()`（プレーンな JS 変換のみでコメントが飛ぶ）は使わない。
 * to-ccwf / to-takt 変換（別タスク）の土台。
 *
 * 方針: 構造チェックは最小限にとどめ、フォールバック値の補完は一切しない
 * （CLAUDE.md 行動原則）。未知フィールドは doc / workflow の両方にそのまま残る。
 */
import { readFile } from 'node:fs/promises';
import { Document, parseDocument } from 'yaml';
import type { TaktWorkflow } from './takt-types.js';

export interface ParsedTaktWorkflow {
  /** コメント・キー順を保持した yaml Document。書き戻しは stringifyTaktWorkflow に渡す。 */
  doc: Document;
  /** doc.toJS() の結果を TaktWorkflow として扱ったもの。 */
  workflow: TaktWorkflow;
}

/**
 * Takt workflow YAML 文字列をパースする。
 *
 * @param source YAML 文字列
 * @param origin エラーメッセージに含める識別子（ファイルパス等。省略時は "<string>"）
 */
export function parseTaktWorkflow(source: string, origin = '<string>'): ParsedTaktWorkflow {
  const doc = parseDocument(source);

  if (doc.errors.length > 0) {
    // parseDocument は doc.errors に対して既に prettifyError 済みなので
    // message に行番号・列番号が含まれている。
    const detail = doc.errors.map((error) => `  - ${error.message}`).join('\n');
    throw new Error(`Failed to parse Takt workflow YAML (${origin}):\n${detail}`);
  }

  const workflow = doc.toJS() as TaktWorkflow;
  assertTaktWorkflowShape(workflow, origin);

  return { doc, workflow };
}

/**
 * Takt workflow YAML ファイルを読み込んでパースする。
 */
export async function loadTaktWorkflow(filePath: string): Promise<ParsedTaktWorkflow> {
  const source = await readFile(filePath, 'utf-8');
  return parseTaktWorkflow(source, filePath);
}

/**
 * Document をコメント・キー順を保持したまま YAML 文字列へ戻す。
 *
 * `lineWidth: 0`（折り返し無効化）を明示する。yaml パッケージの `doc.toString()` は
 * デフォルト `lineWidth: 80` で "変更していないプレーンスカラーも含めて" 80 桁で
 * 再折り返しする（未変更ノードでも再ラップされる＝ノード生成の有無に依存しない
 * stringify 全体のオプション）。fixtures/takt の実データは長い日本語 1 行 description /
 * rules condition を持つため、デフォルトのままだと patch を一切当てなくても
 * `doc.toString()` が元ファイルと食い違う（実測: compound-eye.yaml 等で確認）。
 */
export function stringifyTaktWorkflow(doc: Document): string {
  return doc.toString({ lineWidth: 0 });
}

/**
 * 最小限の構造チェック。「workflow として扱えない」レベルの欠落だけを弾く。
 * デフォルト値の補完はしない — 例えば `initial_step` は Takt 本体でも省略可
 * （省略時は steps[0].name を使う。src/takt-types.ts の TaktWorkflow.initial_step の
 * コメント、および takt dist の workflowParser.js#normalizeWorkflowConfig 参照）なので、
 * ここでは「無いと動かせない」name / steps のみ必須とし、initial_step は型のみ検査する。
 */
function assertTaktWorkflowShape(value: unknown, origin: string): asserts value is TaktWorkflow {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Invalid Takt workflow YAML (${origin}): document root must be a mapping`);
  }

  const workflow = value as Record<string, unknown>;

  if (workflow.name === undefined) {
    throw new Error(`Invalid Takt workflow YAML (${origin}): missing required field "name"`);
  }
  if (typeof workflow.name !== 'string' || workflow.name.length === 0) {
    throw new Error(`Invalid Takt workflow YAML (${origin}): "name" must be a non-empty string`);
  }

  if (workflow.steps === undefined) {
    throw new Error(`Invalid Takt workflow YAML (${origin}): missing required field "steps"`);
  }
  if (!Array.isArray(workflow.steps) || workflow.steps.length === 0) {
    throw new Error(`Invalid Takt workflow YAML (${origin}): "steps" must be a non-empty array`);
  }

  if (workflow.initial_step !== undefined && typeof workflow.initial_step !== 'string') {
    throw new Error(`Invalid Takt workflow YAML (${origin}): "initial_step" must be a string when present`);
  }
}
