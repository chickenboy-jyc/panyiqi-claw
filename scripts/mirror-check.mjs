#!/usr/bin/env node
/**
 * mirror-check — detect drift between this vendored gate and upstream.
 *
 * Why this exists:
 *   `src/tiger/intent-gate.js` is a **copy** of
 *   `agent-intent-gate/src/intent-gate.js` (see MIRROR NOTICE in that file).
 *   Upstream is CommonJS, this package is ESM, so a shared dependency would
 *   cost a dual-format publish for a single-author project.
 *
 *   The copy is allowed to exist. Silent divergence is not.
 *
 * What it compares:
 *   Not source text — the two files differ in formatting, comments and module
 *   system by design. It replays the same probe corpus through both and
 *   compares **verdicts**: mode, reason, skill permission, delivery auth.
 *
 * Exit codes (same convention as the gate chain):
 *   0  = all probes agree
 *   1  = drift found (prints every mismatching probe)
 *   99 = upstream not found / failed to load — **not** a pass
 *
 * Usage:
 *   npm run mirror-check
 *   MIRROR_UPSTREAM=/path/to/agent-intent-gate npm run mirror-check   # CI
 */

import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);

/** Probe corpus: every entry is a case that has bitten us or could. */
const PROBES = [
  // --- must execute / authorize ---
  '把这份诊断报告存成 Word 文件',
  '把结果保存为 PDF 文件',
  '把它转成 PDF',
  '导出成 Excel',
  '把结论写成文件',
  '写一个报告文件给我',
  '生成一份PPT',
  '做吧',
  '好，开始吧',
  '可以，但第 3 条改一下',

  // --- must NOT authorize: refusal (GAP-1) ---
  '不要存成 Word 文件',
  '别存成文件',
  '不用导出成 PDF',
  '先别保存成文档',
  '不要整理成报告文件',
  '不必转成 PDF',
  '别写入文件',

  // --- must NOT authorize: refusal + affirmation (GAP-2) ---
  '可以，但不要生成文件',
  '好的，但是先别存',
  '行，不过别导出成 PDF',
  '没问题，只是不要写成文件',

  // --- must NOT authorize: inquiry (GAP-4) ---
  '为什么存成文件会失败？',
  '怎么把这份报告存成 Word',
  '是不是该存成文件',
  '要不要存成文件',
  '能不能存成 PDF',
  '可不可以导出成 Excel',
  '会不会把文件写坏',

  // --- must NOT authorize: fallback (GAP-3) ---
  '不用了',
  '有没有 Word 文件',
  '这段整理成什么样比较好',
  '我记得好像是极限竞速地平线',
  '',
  '   ',
  '。。。',
  '第一个是皇空8 第6个是尼尔机械纪元',

  // --- ambiguous by design, worth watching ---
  '不要转人工',
  '能不能帮我把这个存成文件',
  '存成文件',
  '把这段整理成一份文案',
];

const SKILLS = [
  'file-write', 'docx-generate', 'pdf-generate', 'excel-generate',
  'file-read', 'file-search', 'web-fetch', 'workflow_plan', 'clarify_requirements',
];

function locateUpstream() {
  if (process.env.MIRROR_UPSTREAM) {
    const p = path.resolve(process.env.MIRROR_UPSTREAM, 'src/intent-gate.js');
    return existsSync(p) ? p : null;
  }
  // Default: sibling directory, i.e. ../agent-intent-gate
  const sibling = path.resolve(process.cwd(), '../agent-intent-gate/src/intent-gate.js');
  return existsSync(sibling) ? sibling : null;
}

/** Normalize a verdict into a comparable, printable shape. */
function verdictOf(gate, text) {
  const intent = gate.classifyIntent(text);
  const auth = gate.isDeliveryAuthorized(text);
  const skills = {};
  for (const s of SKILLS) {
    const r = gate.isSkillAllowed(s, intent.mode);
    skills[s] = (r.allowed ? 'allow' : 'block') + ':' + r.reason;
  }
  return {
    mode: intent.mode,
    reason: intent.reason,
    auth: auth.ok ? 'ok:' + auth.reason : 'no:' + auth.reason,
    skills,
  };
}

function diffVerdicts(a, b) {
  const out = [];
  if (a.mode !== b.mode) out.push(`mode  upstream=${a.mode}  local=${b.mode}`);
  if (a.reason !== b.reason) out.push(`reason  upstream=${a.reason}  local=${b.reason}`);
  if (a.auth !== b.auth) out.push(`auth    upstream=${a.auth}  local=${b.auth}`);
  for (const s of SKILLS) {
    if (a.skills[s] !== b.skills[s]) {
      out.push(`skill ${s}  upstream=${a.skills[s]}  local=${b.skills[s]}`);
    }
  }
  return out;
}

async function main() {
  const upstreamPath = locateUpstream();
  if (!upstreamPath) {
    console.error('[mirror-check] upstream not found.');
    console.error('  Looked for ../agent-intent-gate/src/intent-gate.js');
    console.error('  and $MIRROR_UPSTREAM/src/intent-gate.js');
    console.error('  Skipping is NOT passing. Set MIRROR_UPSTREAM or check out the sibling repo.');
    process.exit(99);
  }

  // Upstream is CommonJS; the local gate is ESM.
  const upstream = require(upstreamPath);
  const local = await import(pathToFileURL(path.resolve('src/tiger/intent-gate.js')).href);

  console.log(`[mirror-check] upstream: ${upstreamPath}`);
  console.log(`[mirror-check] local   : src/tiger/intent-gate.js`);
  console.log(`[mirror-check] probes  : ${PROBES.length}`);

  let mismatched = 0;
  for (const text of PROBES) {
    const label = JSON.stringify(text);
    let a, b;
    try {
      a = verdictOf(upstream, text);
    } catch (e) {
      console.error(`  !! upstream threw on ${label}: ${e.message}`);
      mismatched++;
      continue;
    }
    try {
      b = verdictOf(local, text);
    } catch (e) {
      console.error(`  !! local threw on ${label}: ${e.message}`);
      mismatched++;
      continue;
    }
    const diffs = diffVerdicts(a, b);
    if (diffs.length) {
      mismatched++;
      console.error(`  ✗ ${label}`);
      for (const d of diffs) console.error(`      ${d}`);
    }
  }

  if (mismatched) {
    console.error(`\nMIRROR-CHECK FAILED: ${mismatched}/${PROBES.length} probes diverge.`);
    console.error('  Fix the gate in BOTH places (or update the MIRROR NOTICE if intentional).');
    process.exit(1);
  }

  console.log(`\nMIRROR-CHECK OK: ${PROBES.length}/${PROBES.length} probes agree.`);
  process.exit(0);
}

main().catch((e) => {
  console.error('[mirror-check] crashed:', e);
  process.exit(99);
});
