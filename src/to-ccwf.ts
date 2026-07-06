/**
 * Takt workflow YAML → cc-wf-studio workflow.json 変換（takt→canvas 方向）。
 *
 * 設計は docs/mapping.md を正とする。実装前に必ず読むこと。
 * 出力は `ccwf validate`（`validateAIGeneratedWorkflow`）を通ること（受け入れ条件）。
 *
 * 変換方針の要点（詳細は docs/mapping.md）:
 * - 全 step は種別を問わず単一の prompt ノードに落とす（workflow_call / parallel も同様）。
 * - step オブジェクト原文まるごとを `data["x-takt"]` に退避する。これが round-trip の唯一の正。
 *   `data.label` / `data.prompt` は表示専用で round-trip の正にはしない。
 * - rules は step 直下のもの（parallel サブステップ内・loop_monitors 内は対象外）だけを
 *   connection（`condition` フィールドのみ）に変換する。
 * - `next === 自ステップ名` の自己ループは SELF_CONNECTION 回避のためエッジ化しない。
 * - `next` が未知 step 名の場合はエッジを作らず console.warn するだけに留める
 *   （「対応していないので落とす」の禁止は x-takt パススルーには適用されるが、
 *   壊れた遷移まで無理にエッジ化はしない）。
 */
import type { CcwfConnection, CcwfNode, CcwfWorkflow } from './ccwf-types.js';
import type { TaktRule, TaktStep, TaktWorkflow } from './takt-types.js';

/** 決定的な出力にするための固定タイムスタンプ（キャンバス保存で上書きされる値なので中身に意味はない）。 */
const FIXED_TIMESTAMP = '1970-01-01T00:00:00.000Z';

/** step ノードの列幅。end ノードはこの列の 1 つ先に配置する。 */
const STEP_COLUMN_WIDTH = 300;
/** end ノードを縦に散らす際の 1 段あたりの y オフセット。 */
const END_COLUMN_Y_STEP = 175;

/** 予約済みノード id（start 系と end 系）。step id 割り当て時に衝突を避ける。 */
const RESERVED_EXACT_NODE_IDS = new Set(['start', 'end-complete', 'end-abort']);

function isReservedNodeId(id: string): boolean {
  return RESERVED_EXACT_NODE_IDS.has(id) || id.startsWith('end-return-');
}

/** ノード id / node.name（`^[a-zA-Z0-9_-]+$`）用の slug。大文字は保持する。 */
function slugNodeId(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '-');
}

/** workflow name（`^[a-z0-9_-]+$`、小文字のみ）用の slug。 */
function slugWorkflowName(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9_-]/g, '-');
}

/**
 * step 名から一意な node id を割り当てるアロケータを作る。
 * 重複 step 名、および予約 id（start / end-complete / end-abort / end-return-*）との
 * 衝突時は `-2`, `-3`, ... を付与する。
 */
function createStepIdAllocator(): (stepName: string) => string {
  const used = new Set<string>();
  return (stepName: string): string => {
    const base = slugNodeId(stepName);
    let candidate = base;
    let suffix = 2;
    while (used.has(candidate) || isReservedNodeId(candidate)) {
      candidate = `${base}-${suffix}`;
      suffix += 1;
    }
    used.add(candidate);
    return candidate;
  };
}

/** end ノードの y 座標。0, +175, -175, +350, -350, ... と交互に散らす。 */
function endNodeY(creationIndex: number): number {
  if (creationIndex === 0) return 0;
  const sign = creationIndex % 2 === 1 ? 1 : -1;
  const magnitude = Math.ceil(creationIndex / 2) * END_COLUMN_Y_STEP;
  return sign * magnitude;
}

function stepLabel(step: TaktStep): string {
  if (step.kind === 'workflow_call') {
    return `⤷ ${step.call ?? ''} (workflow_call)`;
  }
  if (Array.isArray(step.parallel)) {
    return `⇉ ${step.name} (${step.parallel.length} parallel)`;
  }
  return step.name;
}

/**
 * 表示専用の prompt 文字列を作る。round-trip の正にはしない（正は `data["x-takt"]`）。
 * instruction が参照キー文字列ならそのまま使い、無ければ persona キーか description の
 * 1 行目にフォールバックする。
 */
function stepPrompt(step: TaktStep): string {
  if (typeof step.instruction === 'string') {
    return step.instruction;
  }
  if (typeof step.persona === 'string') {
    return step.persona;
  }
  if (typeof step.description === 'string') {
    return step.description.split('\n')[0] ?? '';
  }
  return '';
}

export function taktToCcwf(takt: TaktWorkflow): CcwfWorkflow {
  const { steps, ...workflowRest } = takt;

  // --- 1. step → prompt ノード ---
  const allocateStepId = createStepIdAllocator();
  const stepIdByName = new Map<string, string>();
  const stepNodes: CcwfNode[] = steps.map((step, index) => {
    const id = allocateStepId(step.name);
    stepIdByName.set(step.name, id);
    return {
      id,
      type: 'prompt',
      name: id,
      position: { x: STEP_COLUMN_WIDTH * (index + 1), y: 0 },
      data: {
        label: stepLabel(step),
        name: id,
        prompt: stepPrompt(step),
        'x-takt': step,
      },
    };
  });

  // --- 2. start ノード（steps を除く workflow レベル全フィールドを x-takt に退避） ---
  const startNode: CcwfNode = {
    id: 'start',
    type: 'start',
    name: 'Start',
    position: { x: 0, y: 0 },
    data: {
      label: 'Start',
      'x-takt': workflowRest,
    },
  };

  // --- 3. end ノード（参照されたものだけ遅延生成） ---
  const endNodesById = new Map<string, CcwfNode>();
  const endColumnX = STEP_COLUMN_WIDTH * (steps.length + 1);

  function ensureEndNode(id: string, name: string): string {
    if (!endNodesById.has(id)) {
      const creationIndex = endNodesById.size;
      endNodesById.set(id, {
        id,
        type: 'end',
        name,
        position: { x: endColumnX, y: endNodeY(creationIndex) },
        data: { label: name },
      });
    }
    return id;
  }

  // --- 4. connections（表示専用。宣言順で c1, c2, ... と決定的に採番） ---
  const connections: CcwfConnection[] = [];
  let connectionCounter = 1;

  function pushConnection(from: string, to: string, condition: string | undefined): void {
    connections.push({
      id: `c${connectionCounter++}`,
      from,
      to,
      fromPort: 'output',
      toPort: 'input',
      ...(condition !== undefined ? { condition } : {}),
    });
  }

  function resolveRuleConnection(step: TaktStep, fromId: string, rule: TaktRule): void {
    const condition = rule.condition ?? rule.when;

    if (rule.return !== undefined) {
      const returnName = slugNodeId(rule.return);
      const endId = ensureEndNode(`end-return-${returnName}`, returnName);
      pushConnection(fromId, endId, condition);
      return;
    }

    if (rule.next === undefined || rule.next === step.name) {
      // next 未指定、または自己ループ（next === 自ステップ名）。
      // 後者は SELF_CONNECTION 回避のためエッジを生成しない（例: default.yaml write_tests）。
      return;
    }

    if (rule.next === 'COMPLETE') {
      pushConnection(fromId, ensureEndNode('end-complete', 'COMPLETE'), condition);
      return;
    }

    if (rule.next === 'ABORT') {
      pushConnection(fromId, ensureEndNode('end-abort', 'ABORT'), condition);
      return;
    }

    const toId = stepIdByName.get(rule.next);
    if (toId === undefined) {
      console.warn(
        `taktToCcwf: step "${step.name}" の rule が未知の step "${rule.next}" を next に指定しています。エッジは生成しません。`,
      );
      return;
    }
    pushConnection(fromId, toId, condition);
  }

  // start → initial step
  const initialStepName = takt.initial_step ?? steps[0]?.name;
  if (initialStepName === undefined) {
    throw new Error('taktToCcwf: workflow has no steps to use as the initial step');
  }
  const initialStepId = stepIdByName.get(initialStepName);
  if (initialStepId === undefined) {
    throw new Error(`taktToCcwf: initial_step "${initialStepName}" does not match any step name`);
  }
  pushConnection('start', initialStepId, undefined);

  // step 直下の rules（parallel サブステップ内・loop_monitors 内は対象外）
  for (const step of steps) {
    const fromId = stepIdByName.get(step.name);
    if (fromId === undefined) continue; // unreachable: 上のループで必ず割り当て済み
    for (const rule of step.rules ?? []) {
      resolveRuleConnection(step, fromId, rule);
    }
  }

  return {
    id: `takt-${takt.name}`,
    name: slugWorkflowName(takt.name),
    ...(takt.description !== undefined ? { description: takt.description } : {}),
    version: '1.0.0',
    nodes: [startNode, ...stepNodes, ...endNodesById.values()],
    connections,
    createdAt: FIXED_TIMESTAMP,
    updatedAt: FIXED_TIMESTAMP,
  };
}
