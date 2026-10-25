import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { Command } from 'commander';
import matter from 'gray-matter';
import { checkPrompt, fixPrompt, fromCodePrompt, fromDocsPrompt, fromIssuesPrompt, reportPrompt } from './agent/prompts.js';
import { runAgent } from './agent/run.js';
import { listModels } from './agent/session.js';
import { banner, brand, fail, log, muted, VERSION, warn } from './branding.js';
import { cacheDir, loadConfig, outputDir, saveConfig, SKILLS_DIR } from './config.js';
import { resetDir, slugify } from './files.js';
import { findCatalogs, writeIndex } from './index-page.js';
import { markdownFiles, queryFiles, validateTree } from './markdown.js';
import { SOURCES, sourceName } from './sources/index.js';
import { resolveDestination, TRANSPORTS } from './transports/index.js';

export async function main(argv) {
  const program = new Command('requirementbot')
    .description(`${banner()}\n\nGenerate requirements as markdown from code, issues and docs, and sync them to Git, GitHub, Confluence and Notion.`)
    .version(VERSION, '-V, --version')
    .option('-o, --output <dir>', 'requirements folder (default: "requirements" or config)')
    .showHelpAfterError();

  const agentOptions = (cmd) => cmd
    .option('-m, --model <provider/id>', 'model to use, e.g. anthropic/claude-sonnet-5-5')
    .option('--thinking <level>', 'thinking level: off, minimal, low, medium, high')
    .option('--no-mcp', 'do not connect MCP servers')
    .option('--session', 'keep the agent session in .requirementbot/sessions')
    .option('-v, --verbose', 'stream the agent output');

  agentOptions(program.command('generate:from-code').argument('[path]', 'repository to read', '.'))
    .description('build requirements from source code (wiki-from-code skill)')
    .action((path, opts) => fromCode('build', path, opts));

  agentOptions(program.command('update:from-code').argument('[path]', 'repository to read', '.'))
    .description('update requirements after code changes since the last baseline commit')
    .action((path, opts) => fromCode('update', path, opts));

  agentOptions(program.command('generate:from-issues'))
    .description('build requirements from connected issue trackers (GitHub, Jira)')
    .option('-s, --source <name>', 'only this connected source')
    .action((opts) => fromIssues('build', opts));

  agentOptions(program.command('update:from-issues'))
    .description('update requirements with issues changed since the last fetch')
    .option('-s, --source <name>', 'only this connected source')
    .action((opts) => fromIssues('update', opts));

  agentOptions(program.command('generate:from-docs').argument('[path]', 'local docs folder; connected Confluence/Notion sources when omitted'))
    .description('build requirements from user documentation')
    .action((path, opts) => fromDocs('build', path, opts));

  agentOptions(program.command('update:from-docs').argument('[path]', 'local docs folder; connected Confluence/Notion sources when omitted'))
    .description('update requirements from changed user documentation')
    .action((path, opts) => fromDocs('update', path, opts));

  agentOptions(program.command('check'))
    .description('compare code, issues and docs requirements and record mismatches (detect-product-mismatches skill)')
    .option('--update', 'only re-check what changed since the last check')
    .action((opts) => check(opts));

  agentOptions(program.command('report').argument('<question...>', 'what to report, e.g. "all High priority mismatches"'))
    .description('answer a question about the requirements with a brief markdown report')
    .option('-f, --file <path>', 'also save the report to a file')
    .action((words, opts) => report(words.join(' '), opts));

  program.command('query')
    .argument('<selector>', 'mdq selector, e.g. \'section("Impact") paragraph[0]\'')
    .argument('[files...]', 'markdown files or folders (default: requirements folder)')
    .description('query requirements markdown with mdq selectors (no AI)')
    .option('-j, --json', 'tables as JSON rows')
    .option('-c, --count', 'print match counts only')
    .action(query);

  program.command('connect')
    .argument('<source>', 'github:<repo url> · jira:<site>/<PROJECT> · confluence:<SPACE>[/<pageId>] · notion:<page id>')
    .description('connect an issue tracker or docs space as a requirements source')
    .option('--name <name>', 'source name (default derived from the target)')
    .option('--state <state>', 'GitHub: issue state (open, closed, all)', 'closed')
    .option('--labels <labels>', 'GitHub: comma-separated labels')
    .option('--state-reason <reason>', 'GitHub: only closed issues with this reason, e.g. completed')
    .option('--jql <jql>', 'Jira: JQL query (default: project issues in Done status)')
    .option('--limit <n>', 'maximum issues to fetch')
    .option('--comments', 'include issue comments')
    .action(connect);

  program.command('disconnect').argument('<name>', 'source name').description('remove a connected source').action(disconnect);
  program.command('sources').description('list connected sources').action(sources);

  program.command('push')
    .argument('[destination]', 'git:<url>[#branch] · github:<repo>[#base] · confluence:<SPACE>[/<pageId>] · notion:<page id>')
    .description('push the requirements folder to a destination')
    .option('-p, --path <dir>', 'git/github: folder inside the repository', 'requirements')
    .option('--message <text>', 'git/github: commit message and PR title', 'Update requirements')
    .option('--title-prefix <text>', 'confluence: prefix for page titles (titles are unique per space)', '')
    .option('--dry-run', 'show what would change without writing')
    .action((dest, opts) => transfer('push', dest, opts));

  program.command('pull')
    .argument('[destination]', 'git:<url>[#branch] · github:<repo>[#base] · confluence:<SPACE>[/<pageId>] · notion:<page id>')
    .description('pull requirements from a destination into the requirements folder')
    .option('-p, --path <dir>', 'git/github: folder inside the repository', 'requirements')
    .option('--dry-run', 'show what would change without writing')
    .action((dest, opts) => transfer('pull', dest, opts));

  program.command('skills').description('list bundled skills').action(skills);
  program.command('models').description('list models with configured credentials').action(async () => {
    for (const model of await listModels()) process.stdout.write(`${model}\n`);
  });

  if (argv.length <= 2) {
    program.outputHelp();
    return;
  }

  try {
    await program.parseAsync(argv);
  } catch (err) {
    fail(err.message);
    if (process.env.DEBUG) console.error(err);
    process.exitCode = 1;
  }

  function context() {
    const cwd = process.cwd();
    const config = loadConfig(cwd);
    if (program.opts().output) config.output = program.opts().output;
    return { cwd, config, output: outputDir(config, cwd) };
  }

  function agentRunOptions(opts, cwd, config) {
    return { cwd, model: opts.model || process.env.REQUIREMENTBOT_MODEL || config.model, thinking: opts.thinking, mcp: opts.mcp, session: opts.session, verbose: opts.verbose };
  }

  /** Run a generating prompt, then check the produced tree once and ask the agent to fix structural problems. */
  async function generate(prompt, { cwd, config, output, opts, trees, kind }) {
    process.stderr.write(`${banner()}\n\n`);
    const text = await runAgent(prompt, {
      ...agentRunOptions(opts, cwd, config),
      followUps: [async () => {
        const problems = trees.flatMap((dir) => validateTree(dir, { kind }));
        if (!problems.length) return undefined;
        warn(`${problems.length} structure problem(s) found, asking the agent to fix them`);
        return fixPrompt(problems.slice(0, 80));
      }],
    });
    const remaining = trees.flatMap((dir) => validateTree(dir, { kind }));
    writeIndex(output);
    process.stdout.write(`${text.trim()}\n`);
    if (remaining.length) {
      warn(`${remaining.length} structure problem(s) remain:`);
      for (const p of remaining.slice(0, 20)) process.stderr.write(`  ${muted(p)}\n`);
    }
    log(`Requirements in ${brand(output)}`);
  }

  async function fromCode(mode, path, opts) {
    const { cwd, config, output } = context();
    const repo = resolve(cwd, path);
    const target = join(output, 'code');
    await generate(fromCodePrompt({ mode, repo, output: target, cwd }), { cwd, config, output, opts, trees: [target] });
  }

  async function fromIssues(mode, opts) {
    const { cwd, config, output } = context();
    const selected = connectedSources(config, 'issues', opts.source);
    const list = [];
    for (const [name, source] of selected) {
      const dir = join(cacheDir(cwd), name);
      const since = mode === 'update' ? source.lastFetch : undefined;
      if (!since) resetDir(dir);
      const startedAt = new Date().toISOString();
      log(`Fetching ${name} ${muted(source.target)}`);
      const count = await SOURCES[source.kind].fetch(source.target, source.scope || {}, dir, { since });
      log(`${count} issue(s) ${since ? `changed since ${since}` : 'in scope'}`);
      source.lastFetch = startedAt;
      list.push({ name, kind: source.kind, dir, scope: source.scope, since });
    }
    saveConfig(config, cwd);
    const prompt = fromIssuesPrompt({ mode, sources: list, output: join(output, 'issues'), cwd });
    await generate(prompt, { cwd, config, output, opts, trees: list.map((s) => join(output, 'issues', s.name)) });
  }

  async function fromDocs(mode, path, opts) {
    const { cwd, config, output } = context();
    const docs = [];
    if (path) {
      docs.push({ name: slugify(basename(resolve(cwd, path))), dir: resolve(cwd, path) });
    } else {
      for (const [name, source] of connectedSources(config, 'docs')) {
        const dir = join(cacheDir(cwd), name);
        log(`Fetching ${name} ${muted(source.target)}`);
        resetDir(dir);
        await SOURCES[source.kind].fetch(source.target, source.scope || {}, dir);
        docs.push({ name, dir });
      }
    }
    for (const doc of docs) {
      const target = join(output, 'docs', doc.name);
      await generate(fromDocsPrompt({ mode, docs: doc.dir, name: doc.name, output: target, cwd }), { cwd, config, output, opts, trees: [target] });
    }
  }

  async function check(opts) {
    const { cwd, config, output } = context();
    const catalogs = findCatalogs(output);
    if (catalogs.length < 2) throw new Error(`Need at least two cataloged sources in ${output} (found ${catalogs.length}). Run generate:from-code and generate:from-issues or generate:from-docs first.`);
    const target = join(output, 'mismatches');
    const mode = opts.update && existsSync(target) ? 'update' : 'build';
    await generate(checkPrompt({ mode, catalogs, output: target, cwd }), { cwd, config, output, opts, trees: [target], kind: 'product-mismatches' });
  }

  async function report(question, opts) {
    const { cwd, config, output } = context();
    if (!existsSync(output)) throw new Error(`No requirements in ${output}. Generate them first.`);
    const text = await runAgent(reportPrompt({ question, output, cwd }), { ...agentRunOptions(opts, cwd, config), quiet: !opts.verbose });
    process.stdout.write(`${text.trim()}\n`);
    if (opts.file) writeFileSync(resolve(cwd, opts.file), `${text.trim()}\n`);
  }

  function query(selector, files, opts) {
    const { cwd, output } = context();
    const targets = (files.length ? files.map((f) => resolve(cwd, f)) : [output]).flatMap(markdownFiles);
    const matches = queryFiles(selector, targets, { json: opts.json, cwd });
    if (opts.count) {
      for (const m of matches) process.stdout.write(`${m.count}\t${m.file}\n`);
      process.stdout.write(`${matches.reduce((n, m) => n + m.count, 0)}\ttotal\n`);
    } else if (opts.json) {
      process.stdout.write(`${JSON.stringify(matches.map(({ file, rows, text }) => ({ file, rows: rows?.length ? rows : undefined, text })), null, 2)}\n`);
    } else {
      for (const m of matches) process.stdout.write(`${brand(`── ${m.file}`)}\n${m.text.trim()}\n\n`);
    }
    if (!matches.length) process.exitCode = 1;
  }

  async function connect(target, opts) {
    const { cwd, config } = context();
    const colon = target.indexOf(':');
    const kind = target.slice(0, colon).toLowerCase();
    const value = target.slice(colon + 1);
    const source = SOURCES[kind];
    if (colon < 0 || !source || !value) throw new Error(`Use one of: ${Object.keys(SOURCES).map((k) => `${k}:<target>`).join(', ')}`);
    const scope = { ...source.defaultScope };
    for (const key of ['state', 'labels', 'stateReason', 'jql', 'limit', 'comments']) {
      if (opts[key] !== undefined && key in scope) scope[key] = opts[key];
    }
    if (opts.stateReason) scope.stateReason = opts.stateReason;
    if (scope.limit !== undefined) scope.limit = Number(scope.limit);
    const name = opts.name || sourceName(kind, value);
    const info = await source.validate(value);
    config.sources[name] = { kind, target: value, scope };
    saveConfig(config, cwd);
    log(`Connected ${brand(name)} → ${info}`);
    if (Object.keys(scope).length) log(`Scope ${muted(JSON.stringify(scope))}`);
    log(`Next: requirementbot ${source.type === 'issues' ? 'generate:from-issues' : 'generate:from-docs'}`);
  }

  function disconnect(name) {
    const { cwd, config } = context();
    if (!config.sources[name]) throw new Error(`No source named "${name}"`);
    delete config.sources[name];
    saveConfig(config, cwd);
    log(`Disconnected ${name}`);
  }

  function sources() {
    const { config } = context();
    const entries = Object.entries(config.sources);
    if (!entries.length) return log('No sources connected. Try: requirementbot connect github:<repo url>');
    for (const [name, s] of entries) {
      process.stdout.write(`${brand(name)}  ${s.kind}:${s.target}  ${muted(JSON.stringify(s.scope || {}))}${s.lastFetch ? muted(`  fetched ${s.lastFetch}`) : ''}\n`);
    }
  }

  async function transfer(direction, value, opts) {
    const { cwd, config, output } = context();
    const dest = resolveDestination(value, config);
    if (direction === 'push' && !existsSync(output)) throw new Error(`Nothing to push: ${output} does not exist`);
    log(`${direction === 'push' ? 'Pushing' : 'Pulling'} ${muted(output)} ${direction === 'push' ? '→' : '←'} ${dest.kind}:${dest.target}`);
    await TRANSPORTS[dest.kind][direction](output, dest, opts);
    if (opts.dryRun) return;
    config.destination = `${dest.kind}:${dest.target}`;
    config.destinations = { ...config.destinations, [dest.kind]: dest.target };
    saveConfig(config, cwd);
  }

  function skills() {
    for (const name of readdirSync(SKILLS_DIR).sort()) {
      const file = join(SKILLS_DIR, name, 'SKILL.md');
      if (!existsSync(file)) continue;
      const { data } = matter(readFileSync(file, 'utf8'));
      const description = String(data.description || '').split('\n')[0].trim();
      process.stdout.write(`${brand(data.name || name)}\n  ${muted(description)}\n`);
    }
  }
}

function connectedSources(config, type, only) {
  const entries = Object.entries(config.sources).filter(([name, s]) => SOURCES[s.kind]?.type === type && (!only || name === only));
  if (!entries.length) {
    const hint = type === 'issues' ? 'connect github:<repo url> or connect jira:<site>/<PROJECT>' : 'connect confluence:<SPACE>/<pageId> or connect notion:<page id>, or pass a docs folder';
    throw new Error(`No ${type} sources${only ? ` named "${only}"` : ''} connected. Run: requirementbot ${hint}`);
  }
  return entries;
}
