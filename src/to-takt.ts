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
 *
 * Phase 2-lite 機能 1（オプトイン、既定 false）:
 * `options.syncConditions: true` のとき、キャンバスで編集された connection の
 * `condition` を x-takt の rules へ同期する。判定は `src/to-ccwf.ts` の
 * `classifyRuleEdge` を再利用し、to-ccwf のエッジ生成条件と完全に一致させる
 * （二重実装によるズレを防ぐ）。詳細は各関数の JSDoc を参照。
 *
 * 2026-07-06 実ブラウザ E2E で確定した事実（重要）: `ccwf canvas` は保存のたびに
 * **全 connection の `condition` を落とす**（ロード時に `edge.data` へ載らないため）。
 * そのため `hasUsableCondition` で「条件情報を持たない connection」を必ず除外してから
 * ペアリングする（さもないと「キャンバス保存 → --sync-conditions」だけで全 rule の
 * condition が消える事故になる）。ペアリング自体も同一遷移先内では位置（k 番目）ではなく
 * **値の完全一致を優先**し、余った 1 件同士だけを「編集された 1 本」とみなす
 * （docs/phase2-assessment.md 参照）。
 */
import { Document } from 'yaml';
import type { CcwfConnection, CcwfWorkflow } from './ccwf-types.js';
import { stringifyTaktWorkflow } from './takt-loader.js';
import type { TaktRule, TaktStep, TaktWorkflow } from './takt-types.js';
import { classifyRuleEdge, slugNodeId } from './to-ccwf.js';

export interface CcwfToTaktOptions {
  /**
   * true のとき、キャンバスで編集された connection.condition を x-takt の rules へ
   * 同期する（機能 1）。既定 false（connections を一切読まない既存挙動）。
   */
  syncConditions?: boolean;
}

/** condition 同期で実際に書き換えた rule 1 件の記録（`syncConditions: true` のときのみ非空）。 */
export interface SyncedCondition {
  step: string;
  ruleIndex: number;
  before: string;
  after: string;
}

export interface CcwfToTaktResult {
  workflow: TaktWorkflow;
  /** `data["x-takt"]` を持たず読み飛ばした（＝キャンバスで手動追加された）ノードの id。 */
  skippedNodes: string[];
  /** condition 同期で書き換えた rule の一覧（`syncConditions` 未指定/false なら常に空配列）。 */
  syncedConditions: SyncedCondition[];
}

/**
 * cc-wf-studio workflow.json を Takt workflow へ再構成する。
 *
 * @throws start ノードが無い、または start ノードに `data["x-takt"]` が無い場合
 *   （takt-ccwf-bridge が生成した workflow.json ではないと判断し、推測復元しない）
 */
export function ccwfToTakt(ccwf: CcwfWorkflow, options: CcwfToTaktOptions = {}): CcwfToTaktResult {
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

  const { steps: finalSteps, synced } =
    options.syncConditions === true ? syncConditionsFromConnections(ccwf, steps) : { steps, synced: [] };

  const workflow = {
    ...(workflowLevel as Record<string, unknown>),
    steps: finalSteps,
  } as TaktWorkflow;

  return { workflow, skippedNodes, syncedConditions: synced };
}

/**
 * step 名 → その step ノードの id を引く表を作る（x-takt.name をキーにする。
 * to-ccwf の `stepIdByName` と同じ構築ロジック）。
 */
function buildStepNodeIdByName(ccwf: CcwfWorkflow): Map<string, string> {
  const map = new Map<string, string>();
  for (const node of ccwf.nodes) {
    if (node.type === 'start' || node.type === 'end') continue;
    const xTakt = node.data['x-takt'] as TaktStep | undefined;
    if (xTakt?.name !== undefined) {
      map.set(xTakt.name, node.id);
    }
  }
  return map;
}

/**
 * rule がエッジを生成する場合の遷移先ノード id を返す（`classifyRuleEdge` を
 * connection.to と同じ「ノード id」の形へ変換したもの）。エッジを生成しない
 * rule（自己ループ等）や、next が未知 step 名の rule は undefined。
 */
function ruleTargetNodeId(
  step: TaktStep,
  rule: TaktRule,
  stepNodeIdByName: ReadonlyMap<string, string>,
): string | undefined {
  const target = classifyRuleEdge(step, rule);
  switch (target.kind) {
    case 'none':
      return undefined;
    case 'complete':
      return 'end-complete';
    case 'abort':
      return 'end-abort';
    case 'return':
      return `end-return-${slugNodeId(target.value)}`;
    case 'step':
      return stepNodeIdByName.get(target.name);
  }
}

function groupByTarget<T>(items: readonly T[], targetOf: (item: T) => string | undefined): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = targetOf(item);
    if (key === undefined) continue;
    const bucket = map.get(key);
    if (bucket) bucket.push(item);
    else map.set(key, [item]);
  }
  return map;
}

/**
 * connection が「condition の情報を持つ」と言えるか（undefined / null / 空文字列は情報なし）。
 *
 * 2026-07-06 実ブラウザ E2E（cc-wf-studio-webview 3.34.1 / `ccwf canvas` 0.2.1）で確定:
 * キャンバス保存はロード時に `edge.data` へ condition が載らないため、保存のたびに
 * 全 connection の `condition` を落とす（docs/mapping.md 参照）。これを「情報なし」として
 * 同期対象から除外しないと、「キャンバス保存 → --sync-conditions」だけで全 rule の
 * condition が空文字列相当に同期される事故が起きる。
 */
function hasUsableCondition(connection: CcwfConnection): boolean {
  return (connection.condition ?? '') !== '';
}

type RuleWithIndex = { rule: TaktRule; ruleIndex: number };

/**
 * キャンバスで編集された connection.condition を x-takt の rules へ同期する（機能 1）。
 *
 * 各 step について「to-ccwf がエッジを生成したはずの rules」（`classifyRuleEdge` 判定、
 * 宣言順）と、その step ノードからの出力 connections を、遷移先ノード id ごとにグループ化する。
 * グループ内のペアリングは次の優先順位（詳細は各分岐のコメント）:
 *
 * 1. condition が空の connection しか無いグループ（キャンバス保存で全 condition が
 *    欠落したケース）は丸ごとスキップする（個別 warn はせず、件数だけ関数末尾で集約 warn）。
 * 2. 残りの connection について、まず「rule の condition ?? when と値が完全一致するもの」
 *    同士を宣言順にペアリングする（編集されていない組を先に確定させる）。
 * 3. 値一致でペアにならなかった残りが rule 1 件・connection 1 件ちょうどなら、それを
 *    「編集された 1 本」とみなしてペアリングする。
 * 4. 残りが複数対複数（両側とも 1 件より多い）の場合はどちらがどちらに対応するか
 *    決定できないため、ambiguous として warn しグループ全体を同期しない。
 * 5. 上記のどちらでもなく片側だけが余る場合は、エッジの削除（rule 側が余る）・
 *    追加（connection 側が余る）とみなし、rule ごと / connection ごとに warn する。
 *
 * ペアの condition が異なれば rule 側を更新する（`condition` を持つ rule は `condition` を、
 * `when` しか持たない rule は `when` を更新）。ただし condition も when も持たない rule
 * （スキーマ上は本来どちらか必須だが、念のため防御する）には勝手に `when` を注入せず
 * warn して無視する。x-takt 由来の step オブジェクトはミューテートせず、変更があった
 * step だけ複製する。
 */
function syncConditionsFromConnections(
  ccwf: CcwfWorkflow,
  steps: readonly TaktStep[],
): { steps: TaktStep[]; synced: SyncedCondition[] } {
  const stepNodeIdByName = buildStepNodeIdByName(ccwf);
  const synced: SyncedCondition[] = [];
  let noConditionConnectionCount = 0;

  const updatedSteps = steps.map((step) => {
    const ownNodeId = stepNodeIdByName.get(step.name);
    if (ownNodeId === undefined || step.rules === undefined || step.rules.length === 0) {
      return step;
    }

    const rulesWithIndex: RuleWithIndex[] = step.rules.map((rule, ruleIndex) => ({ rule, ruleIndex }));
    const rulesByTarget = groupByTarget(rulesWithIndex, ({ rule }) =>
      ruleTargetNodeId(step, rule, stepNodeIdByName),
    );

    const outgoingConnections = ccwf.connections.filter((connection) => connection.from === ownNodeId);
    const rawConnectionsByTarget = groupByTarget(outgoingConnections, (connection) => connection.to);

    const targetKeys = new Set([...rulesByTarget.keys(), ...rawConnectionsByTarget.keys()]);

    let mutatedRules: TaktRule[] = step.rules;
    let hasChange = false;
    const ensureMutableRules = (): TaktRule[] => {
      if (!hasChange) {
        mutatedRules = [...step.rules!];
        hasChange = true;
      }
      return mutatedRules;
    };

    for (const targetKey of targetKeys) {
      const ruleGroup = rulesByTarget.get(targetKey) ?? [];
      const rawConnectionGroup = rawConnectionsByTarget.get(targetKey) ?? [];
      const usableConnectionGroup = rawConnectionGroup.filter(hasUsableCondition);
      noConditionConnectionCount += rawConnectionGroup.length - usableConnectionGroup.length;

      if (rawConnectionGroup.length > 0 && usableConnectionGroup.length === 0) {
        // 1. このターゲットの connection は存在するが、全て condition 情報を持たない
        // （キャンバス保存で condition が落ちたケース）。個別 warn はせず何もしない。
        continue;
      }

      const pairs = pairRulesWithConnections(step, targetKey, ruleGroup, usableConnectionGroup);

      for (const { rule, ruleIndex, connection } of pairs) {
        const desired = connection.condition;
        if (desired === undefined) continue; // usableConnectionGroup 由来なので通常は起きない
        const current = rule.condition ?? rule.when;
        if (desired === current) continue;

        if (rule.condition === undefined && rule.when === undefined) {
          // condition も when も持たない rule（スキーマ上は不正だが防御的に扱う）:
          // 勝手に when を生やさない（CLAUDE.md「フォールバック実装を勝手に追加しない」）。
          console.warn(
            `ccwfToTakt: step "${step.name}" rule[${ruleIndex}] has neither "condition" nor "when"; ` +
              'refusing to synthesize "when" from the canvas edit. Ignoring it.',
          );
          continue;
        }

        const updatedRule: TaktRule = { ...rule };
        if (rule.condition !== undefined) {
          updatedRule.condition = desired;
        } else {
          updatedRule.when = desired;
        }
        ensureMutableRules()[ruleIndex] = updatedRule;
        synced.push({ step: step.name, ruleIndex, before: current ?? '', after: desired });
      }
    }

    return hasChange ? { ...step, rules: mutatedRules } : step;
  });

  if (noConditionConnectionCount > 0) {
    console.warn(
      `to-takt: ${noConditionConnectionCount} connection(s) had no condition ` +
        '(canvas save drops them); skipped',
    );
  }

  return { steps: updatedSteps, synced };
}

/**
 * 1 つの遷移先グループ内で rule と connection をペアリングする（上記 `syncConditionsFromConnections`
 * の手順 2〜5）。ペアにならなかった rule / connection は console.warn するだけで放置する。
 */
function pairRulesWithConnections(
  step: TaktStep,
  targetKey: string,
  ruleGroup: readonly RuleWithIndex[],
  connectionGroup: readonly CcwfConnection[],
): Array<{ rule: TaktRule; ruleIndex: number; connection: CcwfConnection }> {
  const usedRuleIndexes = new Set<number>();
  const usedConnectionIndexes = new Set<number>();
  const pairs: Array<{ rule: TaktRule; ruleIndex: number; connection: CcwfConnection }> = [];

  // 2. まず condition の値が完全一致するもの同士を宣言順にペアリングする（変更なしペア）。
  for (let ri = 0; ri < ruleGroup.length; ri += 1) {
    const currentValue = ruleGroup[ri]!.rule.condition ?? ruleGroup[ri]!.rule.when;
    for (let ci = 0; ci < connectionGroup.length; ci += 1) {
      if (usedConnectionIndexes.has(ci)) continue;
      if (connectionGroup[ci]!.condition === currentValue) {
        pairs.push({ ...ruleGroup[ri]!, connection: connectionGroup[ci]! });
        usedRuleIndexes.add(ri);
        usedConnectionIndexes.add(ci);
        break;
      }
    }
  }

  const leftoverRules = ruleGroup.filter((_, i) => !usedRuleIndexes.has(i));
  const leftoverConnections = connectionGroup.filter((_, i) => !usedConnectionIndexes.has(i));

  if (leftoverRules.length === 0 && leftoverConnections.length === 0) {
    return pairs;
  }

  // 3. 値一致でペアにならなかった残りが 1 件ずつなら「編集された 1 本」とみなす。
  if (leftoverRules.length === 1 && leftoverConnections.length === 1) {
    pairs.push({ ...leftoverRules[0]!, connection: leftoverConnections[0]! });
    return pairs;
  }

  // 4. 両側とも 1 件より多く残る場合はどちらがどちらに対応するか決定できない。
  if (leftoverRules.length > 0 && leftoverConnections.length > 0) {
    console.warn(
      `ccwfToTakt: step "${step.name}" has an ambiguous condition mapping for target "${targetKey}" ` +
        `(${leftoverRules.length} candidate rule(s) vs ${leftoverConnections.length} candidate ` +
        'connection(s) remain after exact-match pairing). Skipping this group — rules are left unchanged.',
    );
    return pairs;
  }

  // 5. 片側だけが余る場合はエッジの削除・追加とみなす。
  for (const entry of leftoverRules) {
    console.warn(
      `ccwfToTakt: step "${step.name}" rule[${entry.ruleIndex}] has no matching connection ` +
        '(likely deleted on the canvas). Leaving the rule unchanged.',
    );
  }
  for (const connection of leftoverConnections) {
    console.warn(
      `ccwfToTakt: step "${step.name}" connection "${connection.id}" has no matching rule ` +
        '(likely added on the canvas). Ignoring it.',
    );
  }
  return pairs;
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
