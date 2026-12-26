import { relative } from 'node:path';
import { Agent } from '../agent/agent.js';
import { Prompt } from '../agent/prompt.js';
import { banner, brand, log, muted, warn } from '../branding.js';
import { TreeFile } from '../tree-file.js';
import { Command } from './command.js';

/** A command that runs the agent. Adds the model options and the generate → check → fix loop. */
export class AgentCommand extends Command {
  static configure(cmd) {
    return cmd
      .option('-m, --model <provider/id>', 'model to use, e.g. anthropic/claude-sonnet-5-5')
      .option('--prompt <text>', 'extra instructions for the agent (also REQUIREMENTBOT_PROMPT)')
      .option('--thinking <level>', 'thinking level: off, minimal, low, medium, high')
      .option('--no-mcp', 'do not connect MCP servers')
      .option('--session', 'keep the agent session in .requirementbot/sessions')
      .option('-v, --verbose', 'stream the agent output');
  }

  /** The agent for the selected model. */
  async agent(options, extra = {}) {
    return new Agent({
      cwd: this.cwd,
      model: options.model || this.config.model,
      prompt: options.prompt,
      thinking: options.thinking,
      mcp: options.mcp,
      session: options.session,
      verbose: options.verbose,
      ...extra,
    });
  }

  /** Path as the agent should see it: relative to the working directory. */
  rel(path) {
    return relative(this.cwd, path) || '.';
  }

  /**
   * Run a generating prompt, check the produced tree once, and send the agent back to fix
   * missing sections. Prints the agent's report to stdout.
   * @param {Prompt} prompt
   * @param {{ tree: string, kind?: 'source'|'product-mismatches'|'composed', sources?: string[], view?: string }} target
   */
  async generate(prompt, options, { tree, kind = 'source', sources = [], view }) {
    process.stderr.write(`${banner()}\n\n`);
    const answer = await (await this.agent(options)).run(prompt, {
      followUps: [async () => {
        const problems = this.requirements.validate(tree, kind, sources, view);
        if (!problems.length) return undefined;
        warn(`${problems.length} structure problem(s) found, asking the agent to fix them`);
        return new Prompt('fix', { problems: Prompt.list(problems.slice(0, 80)) });
      }],
    });
    this.requirements.writeIndex(this.tree?.view || new TreeFile(this.requirements.root).view);
    process.stdout.write(`${answer.trim()}\n`);
    const remaining = this.requirements.validate(tree, kind, sources, view);
    if (remaining.length) {
      warn(`${remaining.length} structure problem(s) remain:`);
      for (const problem of remaining.slice(0, 20)) process.stderr.write(`  ${muted(problem)}\n`);
    }
    log(`Requirements in ${brand(this.rel(tree))}`);
  }
}
