import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createAgentSession,
  createCodemodeExtension,
  createMcpExtension,
  createToolSearchExtension,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import { agentDir, PACKAGE_DIR, projectDir, SKILLS_DIR } from '../config.js';

const PREFERRED_MODELS = [
  /^anthropic\/claude-sonnet/,
  /^anthropic\/claude-opus/,
  /^openrouter\/anthropic\/claude-sonnet/,
  /^openrouter\/anthropic\/claude-opus/,
  /^openai\/gpt-5/,
  /^google\/gemini-.*pro/,
];

const SYSTEM_RULES = `
# requirementbot

You are requirementbot by Testomat.io. You turn code, issues and documentation into product requirements written as markdown.

- Run non-interactively. Nobody can answer questions: never ask the user anything and never wait for input. Make a reasonable decision, and record open questions in the output folder's README under "Open questions".
- Sources (code, issue dumps, docs) are read-only. Write only inside the output folder you are given.
- Follow the requested skill exactly: read its SKILL.md and its references before writing files.
- Name areas and features from the product and user's perspective.
- Finish with a short report: what was written, where to start, open questions.
`;

const MDQ_CONTEXT = `
When you need to inspect, validate, or edit structured Markdown, use \`mdq-cli\` selectors instead of parsing or rewriting the document manually; run \`mdq-cli --help\` for the available query and edit options.

Examples:
- \`mdq-cli 'section("Impact")' page.md\` prints a section; exit code 1 when it is missing.
- \`mdq-cli --count 'section("Behaviors") item' page.md\` counts behaviors.
- \`mdq-cli 'section("Sources") table' --json page.md\` reads a table as JSON.
- \`mdq-cli 'section("Open questions") list' --add-item 'Text' --in-place README.md\` appends a list item.
`;

/**
 * Create a non-interactive pi session with requirementbot branding, bundled skills,
 * subagents and MCP.
 * @param {{ cwd: string, model?: string, thinking?: string, mcp?: boolean, session?: boolean }} options
 */
export async function createSession({ cwd, model, thinking, mcp = true, session: persist = false }) {
  const dir = agentDir();
  mkdirSync(dir, { recursive: true });
  prependPath(mdqShimDir(dir));

  const extensionFactories = [createCodemodeExtension(), createToolSearchExtension()];
  if (mcp) extensionFactories.push(createMcpExtension({ loadConfig: () => loadMcpServers(dir, cwd) }));

  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir: dir,
    additionalSkillPaths: [SKILLS_DIR],
    additionalExtensionPaths: [packageRoot('pi-subagents')],
    extensionFactories,
    skillsOverride: ({ skills, diagnostics }) => ({ skills: skills.filter((skill) => isOwnSkill(skill, cwd)), diagnostics }),
    systemPromptOverride: (base) => base?.replace('operating inside pi, a coding agent harness', 'operating as requirementbot, a requirements agent by Testomat.io'),
    appendSystemPromptOverride: () => [SYSTEM_RULES],
    agentsFilesOverride: ({ agentsFiles }) => ({ agentsFiles: [...agentsFiles, { path: join(PACKAGE_DIR, 'MDQ.md'), content: MDQ_CONTEXT }] }),
  });
  await resourceLoader.reload();

  const modelRuntime = await ModelRuntime.create({ authPath: join(dir, 'auth.json'), modelsPath: join(dir, 'models.json') });
  const settingsManager = SettingsManager.inMemory({
    compaction: { enabled: true },
    retry: { enabled: true, maxRetries: 3 },
  });

  const { session } = await createAgentSession({
    cwd,
    agentDir: dir,
    model: await resolveModel(modelRuntime, model),
    thinkingLevel: thinking,
    modelRuntime,
    resourceLoader,
    settingsManager,
    sessionManager: persist ? SessionManager.create(cwd, join(projectDir(cwd), 'sessions')) : SessionManager.inMemory(cwd),
  });
  await session.bindExtensions({});
  return { session, resourceLoader, modelRuntime };
}

/** Models that have credentials configured, as `provider/id`. */
export async function listModels() {
  const dir = agentDir();
  const runtime = await ModelRuntime.create({ authPath: join(dir, 'auth.json'), modelsPath: join(dir, 'models.json') });
  return (await runtime.getAvailable()).map((m) => `${m.provider}/${m.id}`);
}

async function resolveModel(runtime, spec) {
  if (spec) {
    const slash = spec.indexOf('/');
    if (slash < 0) throw new Error(`Model must be "provider/id", got "${spec}"`);
    const found = runtime.getModel(spec.slice(0, slash), spec.slice(slash + 1));
    if (!found) throw new Error(`Unknown model "${spec}". Run "requirementbot models" to list available models.`);
    return found;
  }
  const available = await runtime.getAvailable();
  if (!available.length) {
    throw new Error('No model credentials found. Set ANTHROPIC_API_KEY, OPENAI_API_KEY, OPENROUTER_API_KEY or another provider key.');
  }
  for (const pattern of PREFERRED_MODELS) {
    const match = available.filter((m) => !m.id.includes(':') && pattern.test(`${m.provider}/${m.id}`)).sort(byNewest)[0];
    if (match) return match;
  }
  return available[0];
}

function byNewest(a, b) {
  return b.id.localeCompare(a.id, undefined, { numeric: true });
}

function isOwnSkill(skill, cwd) {
  const file = skill.filePath;
  return [SKILLS_DIR, packageRoot('pi-subagents'), cwd].some((root) => file.startsWith(root + sep));
}

function loadMcpServers(dir, cwd) {
  const servers = new Map();
  const errors = [];
  let autoEnableCodemode;
  for (const [path, scope] of [[join(dir, 'mcp.json'), 'global'], [join(projectDir(cwd), 'mcp.json'), 'project']]) {
    if (!existsSync(path)) continue;
    try {
      const data = JSON.parse(readFileSync(path, 'utf8'));
      if (data.autoEnableCodemode !== undefined) autoEnableCodemode = data.autoEnableCodemode;
      for (const [name, config] of Object.entries(data.mcpServers || {})) {
        servers.set(name, { name, config, source: path, scope });
      }
    } catch (err) {
      errors.push(`${path}: ${err.message}`);
    }
  }
  return { servers: [...servers.values()], autoEnableCodemode, errors, projectConfig: join(projectDir(cwd), 'mcp.json') };
}

/** Writes `mdq-cli` and `mdq` launchers so the bash tool can run mdq however the package was installed. */
function mdqShimDir(dir) {
  const binDir = join(dir, 'bin');
  mkdirSync(binDir, { recursive: true });
  const script = join(packageRoot('mdq-cli'), 'bin', 'mdq.js');
  for (const name of ['mdq-cli', 'mdq']) {
    const path = join(binDir, name);
    writeFileSync(path, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
    chmodSync(path, 0o755);
  }
  return binDir;
}

function prependPath(dir) {
  const parts = (process.env.PATH || '').split(':');
  if (!parts.includes(dir)) process.env.PATH = [dir, ...parts].join(':');
}

export function packageRoot(name) {
  let dir = dirname(fileURLToPath(import.meta.resolve(name)));
  while (!existsSync(join(dir, 'package.json')) || JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).name !== name) {
    const parent = dirname(dir);
    if (parent === dir) throw new Error(`Cannot find package ${name}`);
    dir = parent;
  }
  return dir;
}
