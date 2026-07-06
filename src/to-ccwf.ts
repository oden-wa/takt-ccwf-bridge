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
 *
 * `classifyRuleEdge` / `slugNodeId` は Phase 2-lite（`src/to-takt.ts` の condition 同期）
 * からも呼ばれる。「rule がエッジを生成するか、生成するならどの遷移先か」の判定を
 * ここで一元化し、to-ccwf のエッジ生成と to-takt の同期判定がズレないようにする。
 */
import type { CcwfConnection, CcwfNode, CcwfWorkflow } from './ccwf-types.js';
import type { TaktParallelSubStep, TaktRule, TaktStep, TaktWorkflow } from './takt-types.js';

/** `layoutFrom` で引き継ぐノード配置キャッシュ（機能 2）。 */
export interface TaktToCcwfOptions {
  /**
   * 既存の workflow.json（キャンバスでレイアウト調整済みのもの）。
   * 同じノード id があれば、その `position`（と `style` があればそれも）を生成ノードへコピーする。
   * 無い id は従来どおり自動レイアウトする。余分なノードは無視する。
   */
  layoutFrom?: CcwfWorkflow;
}

/**
 * rule がエッジを生成する場合の遷移先を判定する（to-ccwf のエッジ生成、
 * to-takt の condition 同期の両方で共有する）。
 *
 * - `return` があれば `return`（`next` は無視される）
 * - `next` 未指定、または自己ループ（`next === step.name`）なら `none`（エッジ無し）
 * - `next: COMPLETE` / `next: ABORT` はそれぞれ専用の終端種別
 * - それ以外は `next` で指定された step 名（既知か否かは呼び出し側が判定する）
 */
export type RuleEdgeTarget =
  | { kind: 'none' }
  | { kind: 'complete' }
  | { kind: 'abort' }
  | { kind: 'return'; value: string }
  | { kind: 'step'; name: string };

export function classifyRuleEdge(step: TaktStep, rule: TaktRule): RuleEdgeTarget {
  if (rule.return !== undefined) {
    return { kind: 'return', value: rule.return };
  }
  if (rule.next === undefined || rule.next === step.name) {
    return { kind: 'none' };
  }
  if (rule.next === 'COMPLETE') {
    return { kind: 'complete' };
  }
  if (rule.next === 'ABORT') {
    return { kind: 'abort' };
  }
  return { kind: 'step', name: rule.next };
}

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
export function slugNodeId(value: string): string {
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

/** `data.prompt` の maxLength（`reference/cc-wf-studio/workflow-schema.json` の prompt ノード定義）。 */
const PROMPT_MAX_LENGTH = 10000;

/** `policy` / `knowledge` のような facet-ref-list-or-param 値をカンマ区切り文字列にする。 */
function facetListToText(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) {
    return value.map((v) => (typeof v === 'string' ? v : JSON.stringify(v))).join(', ');
  }
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

/** `instruction` のような facet-ref-or-param 値を 1 語のテキストにする。 */
function facetRefToText(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

/** `args` / `overrides` のようなプレーンオブジェクトを `k=v, k=v` 形式にする。 */
function objectToKeyValueText(obj: Record<string, unknown> | undefined): string | undefined {
  if (obj === undefined) return undefined;
  const keys = Object.keys(obj);
  if (keys.length === 0) return undefined;
  return keys
    .map((key) => {
      const value = obj[key];
      const text = typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : JSON.stringify(value);
      return `${key}=${text}`;
    })
    .join(', ');
}

/** オブジェクトのキー名だけをカンマ区切りにする（値は出さない。`overrides` / `mcp_servers` 用）。 */
function objectKeysToText(obj: Record<string, unknown> | undefined): string | undefined {
  if (obj === undefined) return undefined;
  const keys = Object.keys(obj);
  if (keys.length === 0) return undefined;
  return keys.join(', ');
}

/** `field: value` 形式のパーツを `|` で結合した 1 行を作る（値が無いパーツは省く）。 */
function joinFields(parts: Array<string | undefined>): string | undefined {
  const filtered = parts.filter((part): part is string => part !== undefined);
  if (filtered.length === 0) return undefined;
  return filtered.join(' | ');
}

/** parallel サブステップ 1 件の要約（call / name / persona の優先順で最初に見つかったもの）。 */
function parallelSubStepDigest(sub: TaktParallelSubStep): string {
  const call = (sub as { call?: unknown }).call;
  if (typeof call === 'string') {
    return `⤷ ${call}`;
  }
  if (typeof sub.name === 'string' && sub.name.length > 0) {
    return sub.name;
  }
  if (typeof sub.persona === 'string') {
    return sub.persona;
  }
  return '(no name)';
}

/** step ヘッダ部（役割・種別のサマリ）を組み立てる。 */
function stepHeaderLines(step: TaktStep): string[] {
  const lines: string[] = [];

  if (typeof step.description === 'string' && step.description.length > 0) {
    lines.push(step.description.split('\n')[0] ?? '');
  }

  if (step.kind === 'workflow_call') {
    lines.push(`⤷ workflow_call: ${step.call ?? ''}`);
    const args = objectToKeyValueText(step.args);
    if (args !== undefined) lines.push(`args: ${args}`);
    const overrides = objectKeysToText(step.overrides as Record<string, unknown> | undefined);
    if (overrides !== undefined) lines.push(`overrides: ${overrides}`);
    return lines;
  }

  if (Array.isArray(step.parallel)) {
    lines.push(`⇉ parallel (${step.parallel.length}):`);
    for (const sub of step.parallel) {
      lines.push(`  - ${parallelSubStepDigest(sub)}`);
    }
    return lines;
  }

  const personaLine = joinFields([
    step.persona !== undefined ? `persona: ${facetRefToText(step.persona)}` : undefined,
    step.policy !== undefined ? `policy: ${facetListToText(step.policy)}` : undefined,
  ]);
  if (personaLine !== undefined) lines.push(personaLine);

  if (step.knowledge !== undefined) {
    lines.push(`knowledge: ${facetListToText(step.knowledge)}`);
  }

  const instructionLine = joinFields([
    step.instruction !== undefined ? `instruction: ${facetRefToText(step.instruction)}` : undefined,
    step.edit !== undefined ? `edit: ${step.edit}` : undefined,
  ]);
  if (instructionLine !== undefined) lines.push(instructionLine);

  if (step.provider !== undefined) {
    lines.push(`provider: ${typeof step.provider === 'string' ? step.provider : JSON.stringify(step.provider)}`);
  }
  if (step.required_permission_mode !== undefined) {
    lines.push(`required_permission_mode: ${step.required_permission_mode}`);
  }
  const mcpServers = objectKeysToText(step.mcp_servers as Record<string, unknown> | undefined);
  if (mcpServers !== undefined) {
    lines.push(`mcp_servers: ${mcpServers}`);
  }

  return lines;
}

/** rule 1 件の注記（自ループ／要ユーザー入力／対話時のみ／appendix あり）。無ければ undefined。 */
function ruleAnnotation(step: TaktStep, rule: TaktRule): string | undefined {
  const notes: string[] = [];
  // classifyRuleEdge は自己ループ（next === 自ステップ名）を 'none'（エッジ抑制）と判定するため、
  // ここでは rule.next を直接見て「自ステップへ遷移する rule」かどうかを判定する。
  if (rule.next !== undefined && rule.next === step.name) {
    notes.push('自ループ');
  }
  if (rule.requires_user_input === true) {
    notes.push('要ユーザー入力');
  }
  if (rule.interactive_only === true) {
    notes.push('対話時のみ');
  }
  if (rule.appendix !== undefined) {
    notes.push('appendix あり');
  }
  if (notes.length === 0) return undefined;
  return `（${notes.join('、')}）`;
}

/** rule 1 件の遷移先テキスト（`classifyRuleEdge` と表示ロジックを共有）。 */
function ruleTargetText(step: TaktStep, rule: TaktRule): string {
  // 自己ループは classifyRuleEdge では 'none' 判定（エッジ抑制のため）だが、
  // ダイジェスト上は「自ステップへ遷移する rule」として見せたいので next をそのまま使う。
  if (rule.return !== undefined) {
    return `return: ${rule.return}`;
  }
  if (rule.next !== undefined) {
    return rule.next;
  }
  return '(遷移先なし)';
}

/** step の rules 部（`rules:` 見出し + 番号付き行）。rules が無ければ undefined。 */
function stepRulesLines(step: TaktStep): string[] | undefined {
  const rules = step.rules;
  if (rules === undefined || rules.length === 0) return undefined;

  const lines = ['rules:'];
  rules.forEach((rule, index) => {
    const condition = rule.condition ?? rule.when ?? '(無条件)';
    const annotation = ruleAnnotation(step, rule);
    const suffix = annotation !== undefined ? ` ${annotation}` : '';
    lines.push(`  ${index + 1}. ${condition} → ${ruleTargetText(step, rule)}${suffix}`);
  });
  return lines;
}

/** step の output_contracts 部（`report: name (format), ...`）。無ければ undefined。 */
function stepOutputContractsLine(step: TaktStep): string | undefined {
  const report = step.output_contracts?.report;
  if (report === undefined || report.length === 0) return undefined;
  const entries = report
    .map((entry) => `${entry.name} (${typeof entry.format === 'string' ? entry.format : JSON.stringify(entry.format)})`)
    .join(', ');
  return `report: ${entries}`;
}

/**
 * 人間可読な表示専用の prompt 文字列を作る。round-trip の正にはしない（正は `data["x-takt"]`）。
 * ヘッダ部（persona/instruction/workflow_call/parallel 等のサマリ） → rules 部 → output_contracts 部
 * の順に組み立てる。同一入力に対しては常に同一文字列を返す（決定的）。
 * schema の maxLength（10000）を超える場合は末尾を `…` で切り詰める。
 */
function stepPrompt(step: TaktStep): string {
  const blocks: string[] = [];

  const headerLines = stepHeaderLines(step);
  if (headerLines.length > 0) {
    blocks.push(headerLines.join('\n'));
  }

  const rulesLines = stepRulesLines(step);
  if (rulesLines !== undefined) {
    blocks.push(rulesLines.join('\n'));
  }

  const outputContractsLine = stepOutputContractsLine(step);
  if (outputContractsLine !== undefined) {
    blocks.push(outputContractsLine);
  }

  const digest = blocks.join('\n\n');
  if (digest.length <= PROMPT_MAX_LENGTH) return digest;
  return `${digest.slice(0, PROMPT_MAX_LENGTH - 1)}…`;
}

/**
 * `options.layoutFrom` のノードを id で引けるようにしたキャッシュを適用する（機能 2）。
 * 同じ id のノードがあれば `position`（と `style` があれば）を上書きする。無ければそのまま。
 */
function applyLayoutCache(node: CcwfNode, layoutById: ReadonlyMap<string, CcwfNode>): CcwfNode {
  const cached = layoutById.get(node.id);
  if (cached === undefined) return node;
  return {
    ...node,
    position: cached.position,
    ...(cached.style !== undefined ? { style: cached.style } : {}),
  };
}

export function taktToCcwf(takt: TaktWorkflow, options: TaktToCcwfOptions = {}): CcwfWorkflow {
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
    const target = classifyRuleEdge(step, rule);

    switch (target.kind) {
      case 'none':
        // next 未指定、または自己ループ（next === 自ステップ名）。
        // 後者は SELF_CONNECTION 回避のためエッジを生成しない（例: default.yaml write_tests）。
        return;
      case 'return': {
        const returnName = slugNodeId(target.value);
        pushConnection(fromId, ensureEndNode(`end-return-${returnName}`, returnName), condition);
        return;
      }
      case 'complete':
        pushConnection(fromId, ensureEndNode('end-complete', 'COMPLETE'), condition);
        return;
      case 'abort':
        pushConnection(fromId, ensureEndNode('end-abort', 'ABORT'), condition);
        return;
      case 'step': {
        const toId = stepIdByName.get(target.name);
        if (toId === undefined) {
          console.warn(
            `taktToCcwf: step "${step.name}" の rule が未知の step "${target.name}" を next に指定しています。エッジは生成しません。`,
          );
          return;
        }
        pushConnection(fromId, toId, condition);
        return;
      }
    }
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

  // --- 5. レイアウトキャッシュ適用（機能 2。layoutFrom 未指定なら no-op） ---
  const layoutById = new Map((options.layoutFrom?.nodes ?? []).map((node) => [node.id, node]));
  const nodes = [startNode, ...stepNodes, ...endNodesById.values()].map((node) =>
    applyLayoutCache(node, layoutById),
  );

  return {
    id: `takt-${takt.name}`,
    name: slugWorkflowName(takt.name),
    ...(takt.description !== undefined ? { description: takt.description } : {}),
    version: '1.0.0',
    nodes,
    connections,
    createdAt: FIXED_TIMESTAMP,
    updatedAt: FIXED_TIMESTAMP,
  };
}
