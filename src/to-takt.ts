/**
 * cc-wf-studio workflow.json → Takt workflow YAML 変換（ccwf→takt 方向）。
 *
 * 設計は docs/mapping.md / CLAUDE.md を正とする。実装前に必ず読むこと。
 *
 * 変換方針の要点:
 * - round-trip の正は `data["x-takt"]` のみ。connections / end ノード / position /
 *   label / prompt / workflow.id / version / createdAt / updatedAt は一切読まない
 *   （to-ccwf が表示用に決定的生成するものであり、逆変換の入力にしない）。
 * - `start` ノードの `data["x-takt"]` をそのまま workflow レベルへ展開する。
 * - `start` / `end` 以外のノードを nodes 配列の出現順のまま steps として並べる
 *   （to-ccwf は宣言順にノードを出すため、順序はそのまま保存されている）。
 * - `data["x-takt"]` を持たないノード（キャンバスで手動追加されたもの）は
 *   console.warn した上で読み飛ばす（キャンバス編集は Phase 1 スコープ外。
 *   「黙って落とす」にならないよう戻り値の `skippedNodes` にも記録する）。
 * - start に x-takt が無い、または start ノード自体が無い workflow.json は
 *   takt-ccwf-bridge 産ではないとみなし、推測復元せずに throw する。
 */
import { Document } from 'yaml';
import type { CcwfWorkflow } from './ccwf-types.js';
import { stringifyTaktWorkflow } from './takt-loader.js';
import type { TaktStep, TaktWorkflow } from './takt-types.js';

export interface CcwfToTaktResult {
  workflow: TaktWorkflow;
  /** `data["x-takt"]` を持たず読み飛ばした（＝キャンバスで手動追加された）ノードの id。 */
  skippedNodes: string[];
}

/**
 * cc-wf-studio workflow.json を Takt workflow へ再構成する。
 *
 * @throws start ノードが無い、または start ノードに `data["x-takt"]` が無い場合
 *   （takt-ccwf-bridge が生成した workflow.json ではないと判断し、推測復元しない）
 */
export function ccwfToTakt(ccwf: CcwfWorkflow): CcwfToTaktResult {
  const startNode = ccwf.nodes.find((node) => node.type === 'start');
  if (startNode === undefined) {
    throw new Error('ccwfToTakt: workflow has no "start" node — not a takt-ccwf-bridge output');
  }

  const workflowLevel = startNode.data['x-takt'];
  if (workflowLevel === undefined) {
    throw new Error(
      'ccwfToTakt: "start" node has no data["x-takt"] — not a takt-ccwf-bridge output ' +
        '(round-trip source of truth is missing)',
    );
  }

  const skippedNodes: string[] = [];
  const steps: TaktStep[] = [];

  for (const node of ccwf.nodes) {
    if (node.type === 'start' || node.type === 'end') continue;

    const xTakt = node.data['x-takt'];
    if (xTakt === undefined) {
      console.warn(
        `ccwfToTakt: node "${node.id}" has no data["x-takt"] (likely added on the canvas). ` +
          'Skipping it — canvas edits are out of Phase 1 scope.',
      );
      skippedNodes.push(node.id);
      continue;
    }

    steps.push(xTakt as TaktStep);
  }

  const workflow = {
    ...(workflowLevel as Record<string, unknown>),
    steps,
  } as TaktWorkflow;

  return { workflow, skippedNodes };
}

/**
 * 元 Document（`parseTaktWorkflow` が返すもの）に再構成結果を差分適用する（patch 方式）。
 *
 * トップレベルキー単位で `doc.toJS()` と `workflow` を比較し、変化したキーだけ
 * `doc.setIn` で置き換える。`steps` はさらに配列 index 単位で比較・置換する
 * （丸ごと置換すると steps 内の全コメントが飛ぶため）。差分がゼロなら doc は
 * 一切変更されず、`doc.toString()` は元のシリアライズ結果と一致する。
 *
 * @param doc 破壊的に更新される（呼び出し側で使い回さない前提）。
 * @returns 引数と同じ doc（チェーン用）。
 */
export function applyTaktWorkflow(doc: Document, workflow: TaktWorkflow): Document {
  const original = doc.toJS() as Record<string, unknown>;
  const next = workflow as unknown as Record<string, unknown>;

  const topLevelKeys = new Set([...Object.keys(original), ...Object.keys(next)]);
  for (const key of topLevelKeys) {
    if (key === 'steps') continue; // steps は index 単位で別処理する（下記 patchSteps）

    if (!(key in next)) {
      doc.deleteIn([key]);
      continue;
    }
    if (!deepEqual(original[key], next[key])) {
      doc.setIn([key], doc.createNode(next[key]));
    }
  }

  patchSteps(
    doc,
    Array.isArray(original.steps) ? original.steps : [],
    Array.isArray(next.steps) ? (next.steps as unknown[]) : [],
  );

  return doc;
}

/**
 * steps 配列を index 単位で差分適用する。増減時（例: skippedNodes でノードが減った場合）は
 * 配列ごと置換する（Phase 1 では通常起きない想定）。丸ごと置換は steps 内の全コメントを
 * 消してしまうため、黙って落とさないよう console.warn する。
 */
function patchSteps(doc: Document, originalSteps: unknown[], nextSteps: unknown[]): void {
  if (originalSteps.length !== nextSteps.length) {
    console.warn(
      `applyTaktWorkflow: steps length changed (${originalSteps.length} → ${nextSteps.length}). ` +
        'Replacing the whole "steps" array — comments inside steps will be lost.',
    );
    doc.setIn(['steps'], doc.createNode(nextSteps));
    return;
  }

  for (let index = 0; index < nextSteps.length; index += 1) {
    if (!deepEqual(originalSteps[index], nextSteps[index])) {
      doc.setIn(['steps', index], doc.createNode(nextSteps[index]));
    }
  }
}

/** JSON 互換値（YAML パース結果）向けの構造的 deep-equal。オブジェクトのキー順序は無視する。 */
function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return a === b;

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    return a.every((item, index) => deepEqual(item, b[index]));
  }

  if (typeof a === 'object' && typeof b === 'object') {
    const aRecord = a as Record<string, unknown>;
    const bRecord = b as Record<string, unknown>;
    const aKeys = Object.keys(aRecord);
    const bKeys = Object.keys(bRecord);
    if (aKeys.length !== bKeys.length) return false;
    return aKeys.every(
      (key) => Object.prototype.hasOwnProperty.call(bRecord, key) && deepEqual(aRecord[key], bRecord[key]),
    );
  }

  return false;
}

/**
 * 元 Document が無い場合の新規シリアライズ（コメントなし）。
 *
 * `stringifyTaktWorkflow`（`src/takt-loader.ts`）経由にして `lineWidth: 0` を確実に
 * 効かせる（`doc.toString()` を素で呼ぶと 80 桁で再折り返しされ、patch 経路と
 * 挙動が食い違うため。docs/mapping.md の yaml パッケージの罠を参照）。
 */
export function serializeNewTaktWorkflow(workflow: TaktWorkflow): string {
  return stringifyTaktWorkflow(new Document(workflow));
}
