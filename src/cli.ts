#!/usr/bin/env node
/**
 * takt-ccwf CLI（スタブ）
 *
 *   takt-ccwf to-ccwf <takt.yaml> [-o out.json]   # Takt → workflow.json
 *   takt-ccwf to-takt <workflow.json> [-o out.yaml] # workflow.json → Takt
 *   takt-ccwf roundtrip <takt.yaml>               # 往復して差分を報告
 */
const [cmd] = process.argv.slice(2);

if (!cmd || !['to-ccwf', 'to-takt', 'roundtrip'].includes(cmd)) {
  console.error('usage: takt-ccwf <to-ccwf|to-takt|roundtrip> <file> [-o out]');
  process.exit(1);
}

console.error(`${cmd}: not implemented yet — see docs/mapping.md`);
process.exit(1);
