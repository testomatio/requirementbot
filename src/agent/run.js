import chalk from 'chalk';
import { brand, log, muted } from '../branding.js';
import { createSession } from './session.js';

/**
 * Run one task non-interactively. Progress goes to stderr, the final answer to stdout.
 * Further prompts in `followUps` run in the same session after the first one finishes.
 * @param {string} prompt
 * @param {{ cwd: string, model?: string, thinking?: string, mcp?: boolean, session?: boolean, verbose?: boolean, quiet?: boolean, followUps?: (() => Promise<string|undefined>)[] }} options
 * @returns {Promise<string>} the final assistant text
 */
export async function runAgent(prompt, options) {
  const { session } = await createSession(options);
  if (!options.quiet) log(`model ${muted(`${session.model?.provider}/${session.model?.id}`)}`);

  let failed;
  const unsubscribe = session.subscribe((event) => {
    if (event.type === 'tool_execution_start' && !options.quiet) printTool(event, options.verbose);
    if (event.type === 'tool_execution_end' && event.isError && options.verbose) process.stderr.write(chalk.red(`  ✗ ${event.toolName} failed\n`));
    if (event.type === 'message_update' && options.verbose && event.assistantMessageEvent.type === 'text_delta') {
      process.stderr.write(muted(event.assistantMessageEvent.delta));
    }
    if (event.type === 'message_end' && event.message?.role === 'assistant' && !event.parentToolCallId) {
      failed = event.message.stopReason === 'error' ? event.message.errorMessage || 'model request failed' : undefined;
    }
    if (event.type === 'auto_retry_start' && !options.quiet) log(muted(`retrying after error (${event.attempt})`));
  });

  const interrupt = () => session.abort();
  process.once('SIGINT', interrupt);
  try {
    await session.prompt(prompt);
    for (const next of options.followUps || []) {
      if (failed) break;
      const text = await next(session.getLastAssistantText());
      if (text) await session.prompt(text);
    }
  } finally {
    process.off('SIGINT', interrupt);
    unsubscribe();
  }

  const text = session.getLastAssistantText() || '';
  session.dispose();
  if (failed) throw new Error(failed);
  return text;
}

function printTool(event, verbose) {
  const prefix = event.parentToolCallId ? '    ' : '  ';
  process.stderr.write(`${prefix}${brand('›')} ${event.toolName} ${muted(describeArgs(event.toolName, event.args, verbose))}\n`);
}

function describeArgs(tool, args = {}, verbose) {
  const raw = args.path || args.file_path || args.command || args.agent || args.task || args.code || args.query || '';
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
  const line = text.split('\n')[0];
  if (verbose) return text;
  return line.length > 100 ? `${line.slice(0, 97)}...` : line;
}
