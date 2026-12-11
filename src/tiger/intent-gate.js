/**
 * Deterministic intent + delivery-authorization gate.
 *
 * Ported from the upstream `agent-intent-gate` (a sibling of this kernel, not
 * its parent). The important case:
 *
 *   把这份诊断报告存成 Word 文件
 *
 * contains 诊断, so a naive "diagnose" classifier sends it to read-only mode and
 * the file never gets written. The rule is structural: save verb + file kind,
 * within 12 characters and without crossing a sentence boundary.
 *
 * This gate is intentionally deterministic. It runs before Pro, so Pro is not
 * the only thing deciding whether a request is an answer or a task.
 *
 * ---
 * MIRROR NOTICE — this is a vendored copy, not a dependency.
 *
 *   upstream : https://github.com/chickenboy-jyc/agent-intent-gate
 *   synced at: 2026-12-11  (upstream commit 42f0171 + GAP-3)
 *   why copy : upstream is CommonJS, this package is ESM. Publishing and
 *              maintaining a dual-format package for a single-author project
 *              costs more than it saves.
 *
 * The copy is allowed to exist. Silent divergence is not.
 * `npm run mirror-check` replays the same probe corpus against both
 * implementations and fails if any verdict differs. Drift becomes a red
 * check instead of a latent bug.
 *
 * Do not fix a gate bug in only one place.
 */

export const MODE = Object.freeze({
  QUESTION: 'QUESTION',
  DIAGNOSE: 'DIAGNOSE',
  PLAN: 'PLAN',
  EXECUTE: 'EXECUTE',
  /**
   * Fallback bucket: nothing matched.
   *
   * ⚠️ This is NOT EXECUTE. The previous version returned EXECUTE here, so
   * "不用了" / "有没有 Word 文件" / "" all received execution rights — a gate
   * whose default is open is not a gate.
   *
   * Not a hard fail-closed either: degrade to read-only + meta tools, block
   * producers, and ask for clarification. Blocking everything would kill
   * legit instructions the rules simply didn't match.
   */
  UNKNOWN: 'UNKNOWN',
});

const AUTHORIZED_MODES = new Set([MODE.EXECUTE]);
export const isExecutionAuthorized = (mode) => AUTHORIZED_MODES.has(mode);

export const READONLY_SKILLS = new Set([
  'file-read', 'file-list', 'file-search', 'doc-read',
  'image-info', 'image-ocr', 'web-fetch', 'calculator',
]);
export const META_TOOLS = new Set([
  'workflow_plan', 'request_material', 'clarify_requirements', 'pick_local_files',
]);
export const PRODUCER_SKILLS = new Set([
  'file-write', 'docx-generate', 'pdf-generate', 'ppt-generate',
  'excel-generate', 'chart-generate', 'image-generate',
]);

export function isSkillAllowed(skillName, mode) {
  const name = String(skillName || '');
  if (!name) return { allowed: false, reason: 'empty-name' };
  if (isExecutionAuthorized(mode)) return { allowed: true, reason: 'authorized' };
  if (META_TOOLS.has(name)) return { allowed: true, reason: 'meta-tool' };
  if (READONLY_SKILLS.has(name)) return { allowed: true, reason: 'readonly' };
  // GAP-3: distinguish "didn't understand" from "user said stop" —
  // the caller must ask different questions for each.
  if (mode === MODE.UNKNOWN) return { allowed: false, reason: 'needs-clarification' };
  return { allowed: false, reason: 'needs-authorization' };
}

const NO_EXEC_PATTERNS = [
  /**
   * GAP-1: the verb list must cover **save verbs**.
   * The old list was 动手/改/做/写/执行/部署/动/生成, so "不要存成 Word 文件"
   * slipped past the negation check and was then caught by ARTIFACT_SAVE_RE —
   * reading a refusal as an instruction, the worst failure mode for this gate.
   *
   * Bare 「转」 is deliberately excluded: "不要转人工" means keep going, not stop.
   * Only the save-shaped forms 转成 / 转为 are included.
   */
  new RegExp(
    '(?:先别|不要|别|不用|无需|不必)(?:去)?(?:' +
      '保存成|保存为|保存到|另存为|另存|导出成|导出为|导出到|' +
      '整理成|输出成|输出为|输出到|转成|转为|写入|写成|做成|' +
      '存成|存为|存到|保存|导出|存|' +
      '动手|改|做|写|执行|部署|动|生成' +
      ')',
  ),
  /(?:只|先)(?:回答我|告诉我|说说|讲讲)/,
];
const EXEC_PATTERNS = [
  /(?:帮我|给我|替我|麻烦你?|请你?)(?:做|写|生成|改|修|导出|存|保存|整理|建|搭|跑|执行|部署)/,
  /(?:执行|开始做|动手|去做|搞定|改好|修好|完成它)/,
];
const TRUE_INQUIRY_RE = /(为什么|为何|什么|啥|怎么|如何|怎样|哪里|哪个|哪一|是不是|是否|算不算|对不对|有没|要不要|能不能|能不能够|可不可以|会不会)/;
const DIAGNOSE_PATTERNS = [
  /(查一下|查下|排查|诊断|定位|分析|看一下|看看)/,
  /(为什么|原因|怎么造成|什么导致的)/,
];
const PLAN_PATTERNS = [
  /(方案|建议|思路|计划|怎么改|如何改|选哪个|有什么办法)/,
];
const QUESTION_PATTERNS = [
  /[？?]\s*$/,
  /(吗|呢)\s*[？?]?\s*$/,
  /(什么是|是什么意思|能不能|可不可以|会不会)/,
];

/** Save verb + file kind, at most 12 chars apart, no sentence break. */
export const SAVE_VERB_RE = /(?:存成|存为|保存成|保存为|另存为|存到|保存到|写到|写入|写成|导出成|导出为|导出到|输出成|输出为|输出到|整理成|做成|转成)/;
export const FILE_KIND_RE = /(?:文件|文档|报告|表格|文案|清单|方案|总结|Word|word|DOCX|docx|PDF|pdf|Excel|excel|XLSX|xlsx|PPT|ppt|PPTX|pptx|TXT|txt|Markdown|markdown|md|图片|照片|截图|\.[a-z0-9]{2,5})/;
export const ARTIFACT_SAVE_RE = new RegExp(SAVE_VERB_RE.source + '[^。！？?]{0,12}' + FILE_KIND_RE.source);

/**
 * @param {string} userText
 * @returns {{mode:string, reason:string, signals:string[]}}
 */
export function classifyIntent(userText) {
  const text = String(userText == null ? '' : userText).trim();
  // GAP-3: an empty turn granting execution rights is the most absurd failure
  // mode for this kind of gate — saying nothing means "you may act"?
  if (!text) return { mode: MODE.UNKNOWN, reason: 'empty-input', signals: [] };

  if (NO_EXEC_PATTERNS.some((re) => re.test(text))) {
    const diag = DIAGNOSE_PATTERNS.some((re) => re.test(text));
    return { mode: diag ? MODE.DIAGNOSE : MODE.QUESTION, reason: 'explicit-no-execute', signals: [] };
  }

  const exec = EXEC_PATTERNS.filter((re) => re.test(text)).map(String);
  if (exec.length) return { mode: MODE.EXECUTE, reason: 'explicit-execute', signals: exec };

  // Must run before the diagnose branch: "把诊断报告存成 Word" contains 诊断.
  if (!TRUE_INQUIRY_RE.test(text) && ARTIFACT_SAVE_RE.test(text)) {
    return { mode: MODE.EXECUTE, reason: 'artifact-save', signals: [String(ARTIFACT_SAVE_RE)] };
  }

  if (DIAGNOSE_PATTERNS.some((re) => re.test(text))) {
    return { mode: MODE.DIAGNOSE, reason: 'diagnose', signals: [] };
  }
  if (PLAN_PATTERNS.some((re) => re.test(text))) {
    return { mode: MODE.PLAN, reason: 'plan', signals: [] };
  }
  if (QUESTION_PATTERNS.some((re) => re.test(text))) {
    return { mode: MODE.QUESTION, reason: 'question', signals: [] };
  }
  // GAP-3: UNKNOWN, not EXECUTE. Previously the fallback granted execution
  // rights to anything the rules didn't match. A gate defaults to closed.
  return { mode: MODE.UNKNOWN, reason: 'fallback-unknown', signals: [] };
}

/**
 * Reasons that count as **evidence** of authorization.
 * `fallback-unknown` / `empty-input` are deliberately excluded: they mean
 * "nothing matched", not "the user told me to".
 */
const DELIVERY_AUTH_REASONS = new Set(['explicit-execute', 'artifact-save']);
const CREATION_QUANTIFIER_RE = /(?:写|生成|制作|做|画|创建|新建|搭建|出|整理|输出)(?:一个|一份|一张|一套|一篇|一版|个|份|张|套|篇|版)/;
const IMPERATIVE_YIXIA_RE = /(?:跑|试|执行|调|改|弄|搞|处理|做|写|生成|画|建|搭|装|部署|上传|打包)(?:一下|下)/;
const AFFIRM_WORDS = new Set([
  '好', '好的', '可以', '可以了', '行', '行吧', '嗯', '对', '是的', '没问题', '同意',
  '做吧', '开始', '开始吧', '干吧', '去吧', '搞吧', '动手', '开工', '继续', '接着来',
  'ok', 'okay',
]);
const AFFIRM_THEN_REQUEST_RE = /^(?:可以|好|行|没问题|同意|嗯)(?:但|不过|只是|另外|同时|顺便|然后)/;

function squash(text) {
  return String(text == null ? '' : text)
    .replace(/[\s，,。.!！?？~～、；;："'“”‘’…—-]/g, '')
    .toLowerCase();
}

export function isAffirmative(text) {
  const t = squash(text);
  if (!t) return false;
  if (AFFIRM_WORDS.has(t)) return true;
  if (AFFIRM_THEN_REQUEST_RE.test(t)) return true;
  for (const w of AFFIRM_WORDS) {
    if (w.length >= t.length) continue;
    if (t.indexOf(w) !== 0) continue;
    if (AFFIRM_WORDS.has(t.slice(w.length))) return true;
  }
  return false;
}

/**
 * Is this turn allowed to create a new artifact?
 * `fallback-unknown` is deliberately not authorized: it means "nothing matched".
 *
 * GAP-2: a refusal must be honored before an affirmation.
 * "可以，但不要生成文件" is classified as explicit-no-execute by the intent gate,
 * yet `isAffirmative` below would wave it through because it starts with 可以 —
 * two gates reading two different facts and contradicting each other.
 * This is the same root cause as the intent/delivery deadlock, just reversed.
 * Refusal first. No exceptions.
 */
export function isDeliveryAuthorized(userText) {
  const text = String(userText == null ? '' : userText);
  if (!text.trim()) return { ok: false, reason: 'empty-input' };
  const intent = classifyIntent(text);

  if (intent.reason === 'explicit-no-execute') {
    return { ok: false, reason: 'explicit-no-execute' };
  }

  if (DELIVERY_AUTH_REASONS.has(intent.reason)) return { ok: true, reason: intent.reason };
  if (isAffirmative(text)) return { ok: true, reason: 'affirmative' };
  if (CREATION_QUANTIFIER_RE.test(text)) return { ok: true, reason: 'creation-with-quantifier' };
  if (IMPERATIVE_YIXIA_RE.test(text)) return { ok: true, reason: 'imperative-with-yixia' };
  return { ok: false, reason: intent.reason };
}

/**
 * New-artifact authorization gate. Only producer skills, only when the target
 * does not already exist, and only once per task.
 */
export function planAuthGate(opts) {
  const o = opts || {};
  const name = String(o.skillName || '');
  const pass = (reason) => ({ blocked: false, reason, target: '', directive: '' });
  if (!PRODUCER_SKILLS.has(name)) return pass('not-producer-skill');
  if (o.pathExists === true) return pass('overwrite-existing');
  if (o.alreadyBlocked === true) return pass('already-blocked-once');
  if (o.alreadyGranted === true) return pass('granted-by-answer');

  const auth = isDeliveryAuthorized(o.userText);
  if (auth.ok) return pass('authorized:' + auth.reason);

  const target = String(o.target == null ? '' : o.target);
  return {
    blocked: true,
    reason: 'no-delivery-auth:' + auth.reason,
    target,
    directive:
      '【没有创建文件】这一轮用户说的是「' + String(o.userText || '').slice(0, 120) + '」，' +
      '既没有动作要求，也没有明确点头。若确实该出一份文件，问一句「要我现在整理成文件吗？」然后停下等回复；' +
      '用户回「可以 / 做吧」后下一轮直接做。禁止换个技能名或换个路径重试。',
  };
}
