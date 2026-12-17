#!/usr/bin/env node
// Checks that sokra-mode loads in Claude and Codex and that its links and
// cited repository paths resolve. Run from anywhere in the repository:
//   node .agents/skills/sokra-mode/scripts/check.mjs
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const skillDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = resolve(skillDir, '../../..');
const skillName = 'sokra-mode';
const failures = [];
const fail = (file, message) =>
  failures.push(`${relative(repoRoot, file)}: ${message}`);

const read = (file) => readFileSync(file, 'utf8');
const stripCode = (text) =>
  text.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
const slug = (heading) =>
  heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replace(/ /g, '-');
const anchors = (file) =>
  new Set(
    [...read(file).matchAll(/^#{1,6} +(.+)$/gm)].map((match) => slug(match[1])),
  );

// Returns the top-level frontmatter keys, with folded scalars joined.
const frontmatter = (file) => {
  const block = read(file).match(/^---\n([\s\S]*?)\n---\n/)?.[1];
  if (block === undefined) {
    fail(file, 'missing YAML frontmatter');
    return {};
  }
  const fields = {};
  let key;
  for (const line of block.split('\n')) {
    const top = line.match(/^([\w-]+): *(.*)$/);
    if (top) {
      key = top[1];
      fields[key] = top[2].replace(/^[>|]-?$/, '');
    } else if (key && line.trim()) {
      fields[key] = `${fields[key]} ${line.trim()}`.trim();
    }
  }
  return fields;
};
const expectKeys = (file, fields, allowed) => {
  for (const key of Object.keys(fields))
    if (!allowed.includes(key)) fail(file, `unexpected frontmatter key ${key}`);
};

const skillFile = join(skillDir, 'SKILL.md');
const claudeFile = join(repoRoot, '.claude/skills', skillName, 'SKILL.md');
const openaiFile = join(skillDir, 'agents/openai.yaml');
const references = readdirSync(join(skillDir, 'references'))
  .filter((name) => name.endsWith('.md'))
  .map((name) => join(skillDir, 'references', name));
const skillDocs = [skillFile, ...references];
const guides = ['AGENTS.md', 'CLAUDE.md'].map((name) => join(repoRoot, name));

// The shared skill keeps only the keys both clients read, so Codex's
// quick_validate.py accepts it.
const shared = frontmatter(skillFile);
expectKeys(skillFile, shared, ['name', 'description']);
if (shared.name !== skillName)
  fail(skillFile, `name is ${shared.name}, expected ${skillName}`);
if (!shared.description) fail(skillFile, 'missing description');
else if (shared.description.length > 1024)
  fail(
    skillFile,
    `description is ${shared.description.length} characters, over 1024`,
  );

// Codex opt-in and explicit invocation.
const openai = read(openaiFile);
if (!/^ +allow_implicit_invocation: *false$/m.test(openai))
  fail(
    openaiFile,
    'Codex opt-in needs policy.allow_implicit_invocation: false',
  );
if (!openai.includes(`$${skillName}`))
  fail(openaiFile, `default_prompt must mention $${skillName}`);

// Claude discovers only .claude/skills. Its entry carries Claude's opt-in
// flag, repeats the shared description, and points at the shared skill.
if (!existsSync(claudeFile)) {
  fail(claudeFile, 'missing Claude entry');
} else {
  const claude = frontmatter(claudeFile);
  expectKeys(claudeFile, claude, [
    'name',
    'description',
    'disable-model-invocation',
  ]);
  if (claude.name !== skillName)
    fail(claudeFile, `name is ${claude.name}, expected ${skillName}`);
  if (claude.description !== shared.description)
    fail(claudeFile, 'description differs from the shared skill');
  if (claude['disable-model-invocation'] !== 'true')
    fail(claudeFile, 'Claude opt-in needs disable-model-invocation: true');
  const pointer = read(claudeFile).match(/`\$\{CLAUDE_SKILL_DIR\}([^`]+)`/);
  if (!pointer || resolve(dirname(claudeFile), `.${pointer[1]}`) !== skillFile)
    fail(
      claudeFile,
      `must point at ${relative(repoRoot, skillFile)} through \${CLAUDE_SKILL_DIR}`,
    );
}

// Relative Markdown links and their heading anchors.
for (const file of [...skillDocs, ...guides]) {
  for (const [, target] of stripCode(read(file)).matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
    const [path, anchor] = target.split('#');
    const linked = path ? resolve(dirname(file), path) : file;
    if (!existsSync(linked)) fail(file, `broken link ${target}`);
    else if (anchor && !anchors(linked).has(anchor))
      fail(file, `missing heading for ${target}`);
  }
}

// Repository paths the skill cites in code spans.
for (const file of skillDocs) {
  for (const [, cited] of read(file).matchAll(
    /`((?:packages|apps|tools|\.agents|\.claude|\.codex)\/[^`\s]*)`/g,
  )) {
    if (/[<>*…{}]/.test(cited)) continue;
    if (!existsSync(join(repoRoot, cited)))
      fail(file, `cited path ${cited} does not exist`);
  }
}

if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log(
  `sokra-mode: ${skillDocs.length} skill files, the Claude entry, and ${guides.length} guides checked.`,
);
