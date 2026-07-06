#!/usr/bin/env node
/**
 * takt-ccwf CLI
 *
 *   takt-ccwf to-ccwf <takt.yaml> [-o out.json]   # Takt → workflow.json
 *   takt-ccwf to-takt <workflow.json> [-o out.yaml] # workflow.json → Takt
 *   takt-ccwf roundtrip <takt.yaml>               # 往復して差分を報告
 */
import { readFile, writeFile } from 'node:fs/promises';
import type { CcwfWorkflow } from './ccwf-types.js';
import { loadTaktWorkflow, parseTaktWorkflow, stringifyTaktWorkflow } from './takt-loader.js';
import { applyTaktWorkflow, ccwfToTakt, serializeNewTaktWorkflow } from './to-takt.js';
import { taktToCcwf } from './to-ccwf.js';

const [cmd, ...rest] = process.argv.slice(2);

/** `<input> [-o|--output <path>] [--base <path>]` を分解する。 */
function parseArgs(args: string[]): {
  input: string | undefined;
  output: string | undefined;
  base: string | undefined;
} {
  const flags: Array<{ name: string; index: number }> = [];
  for (const flagName of ['-o', '--output', '--base']) {
    const index = args.findIndex((arg) => arg === flagName);
    if (index !== -1) flags.push({ name: flagName, index });
  }

  const output = flags.find((f) => f.name === '-o' || f.name === '--output')?.index;
  const base = flags.find((f) => f.name === '--base')?.index;

  const consumedIndexes = new Set<number>();
  for (const flagIndex of [output, base]) {
    if (flagIndex !== undefined) {
      consumedIndexes.add(flagIndex);
      consumedIndexes.add(flagIndex + 1);
    }
  }

  const positional = args.filter((_, index) => !consumedIndexes.has(index));
  return {
    input: positional[0],
    output: output !== undefined ? args[output + 1] : undefined,
    base: base !== undefined ? args[base + 1] : undefined,
  };
}

/** 2 つの YAML 文字列の最初の差分行を人間可読な形で報告する。 */
function firstDifferenceReport(expected: string, actual: string): string {
  const expectedLines = expected.split('\n');
  const actualLines = actual.split('\n');
  const max = Math.max(expectedLines.length, actualLines.length);
  for (let i = 0; i < max; i += 1) {
    if (expectedLines[i] !== actualLines[i]) {
      return [
        `line ${i + 1} differs:`,
        `  expected: ${JSON.stringify(expectedLines[i] ?? '<EOF>')}`,
        `  actual:   ${JSON.stringify(actualLines[i] ?? '<EOF>')}`,
      ].join('\n');
    }
  }
  return '(no line-level textual difference found; check trailing whitespace/line-ending)';
}

async function runToCcwf(args: string[]): Promise<void> {
  const { input, output } = parseArgs(args);
  if (!input) {
    console.error('usage: takt-ccwf to-ccwf <takt.yaml> [-o out.json]');
    process.exit(1);
  }

  const { workflow } = await loadTaktWorkflow(input);
  const ccwf = taktToCcwf(workflow);
  const json = `${JSON.stringify(ccwf, null, 2)}\n`;

  if (output) {
    await writeFile(output, json, 'utf-8');
  } else {
    process.stdout.write(json);
  }
}

async function runToTakt(args: string[]): Promise<void> {
  const { input, output, base } = parseArgs(args);
  if (!input) {
    console.error('usage: takt-ccwf to-takt <workflow.json> [-o out.yaml] [--base <original.yaml>]');
    process.exit(1);
  }

  const source = await readFile(input, 'utf-8');
  const ccwf = JSON.parse(source) as CcwfWorkflow;
  const { workflow, skippedNodes } = ccwfToTakt(ccwf);

  for (const nodeId of skippedNodes) {
    console.error(`to-takt: skipped node "${nodeId}" (no data["x-takt"] — likely added on the canvas)`);
  }

  const yamlText = base
    ? stringifyTaktWorkflow(applyTaktWorkflow((await loadTaktWorkflow(base)).doc, workflow))
    : serializeNewTaktWorkflow(workflow);

  if (output) {
    await writeFile(output, yamlText, 'utf-8');
  } else {
    process.stdout.write(yamlText);
  }
}

async function runRoundtrip(args: string[]): Promise<void> {
  const [input] = args;
  if (!input) {
    console.error('usage: takt-ccwf roundtrip <takt.yaml>');
    process.exit(1);
  }

  const originalSource = await readFile(input, 'utf-8');
  const { doc, workflow } = parseTaktWorkflow(originalSource, input);

  const ccwf = taktToCcwf(workflow);
  const { workflow: roundtripped, skippedNodes } = ccwfToTakt(ccwf);

  for (const nodeId of skippedNodes) {
    console.error(`roundtrip: skipped node "${nodeId}"`);
  }

  const resultSource = stringifyTaktWorkflow(applyTaktWorkflow(doc, roundtripped));

  if (resultSource === originalSource) {
    console.log('roundtrip OK');
    return;
  }

  console.error(`roundtrip FAILED: ${input} differs after to-ccwf → to-takt`);
  console.error(firstDifferenceReport(originalSource, resultSource));
  process.exit(1);
}

async function main(): Promise<void> {
  if (cmd === 'to-ccwf') {
    await runToCcwf(rest);
    return;
  }

  if (cmd === 'to-takt') {
    await runToTakt(rest);
    return;
  }

  if (cmd === 'roundtrip') {
    await runRoundtrip(rest);
    return;
  }

  console.error('usage: takt-ccwf <to-ccwf|to-takt|roundtrip> <file> [-o out]');
  process.exit(1);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
