#!/usr/bin/env node
import { join } from 'node:path';
import { homedir } from 'node:os';
import { existsSync } from 'node:fs';

// Provider keys can live in a .env next to the project; variables already set in the shell win.
if (existsSync('.env')) process.loadEnvFile('.env');

// pi and pi-subagents resolve their agent dir from this variable; keep requirementbot state out of ~/.pi.
process.env.PI_CODING_AGENT_DIR ||= join(process.env.REQUIREMENTBOT_HOME || join(homedir(), '.requirementbot'), 'agent');

process.stdout.on('error', (err) => {
  if (err.code === 'EPIPE') process.exit(0);
  throw err;
});

const { main } = await import('../src/cli.js');
await main(process.argv);

// MCP servers and extension timers keep the event loop alive; a CLI run is over once main returns.
process.stdout.write('', () => process.exit(process.exitCode ?? 0));
