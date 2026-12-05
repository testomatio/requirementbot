import { randomBytes } from 'node:crypto';
import { VERSION } from '../branding.js';

const CLOUD = 'https://cloud.langfuse.com';
const OTLP_PATH = '/api/public/otel/v1/traces';
/** A tool result can be a whole file. Long values are cut, never dropped. */
const MAX_VALUE = 100_000;

/**
 * Langfuse tracing, off unless LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY are both set.
 *
 * Spans are held in memory and shipped as one OTLP/JSON request per prompt, so tracing
 * needs no OpenTelemetry SDK in an install that mostly never turns it on.
 */
export class Langfuse {
  /** Langfuse keys and url, or null when runs are not traced. */
  static config(env = process.env) {
    const publicKey = env.LANGFUSE_PUBLIC_KEY;
    const secretKey = env.LANGFUSE_SECRET_KEY;
    if (!publicKey || !secretKey) return null;
    const baseUrl = (env.LANGFUSE_BASE_URL || env.LANGFUSE_BASEURL || env.LANGFUSE_HOST || CLOUD).replace(/\/+$/, '');
    return { publicKey, secretKey, baseUrl, sessionId: env.LANGFUSE_SESSION_ID || undefined };
  }

  /**
   * A pi extension factory that sends each prompt as a trace: an agent observation at the
   * root, a generation per model call with tokens and cost, a tool observation per tool call.
   * Returns null when tracing is off.
   */
  static extension(env = process.env) {
    const config = Langfuse.config(env);
    if (!config) return null;
    return (pi) => new Langfuse(config).attach(pi);
  }

  constructor(config) {
    this.config = config;
    this.finished = [];
    this.reported = false;
  }

  attach(pi) {
    const tools = new Map();
    let root;
    let generation;
    let context = [];

    pi.on('before_agent_start', (event, ctx) => {
      if (event.messageType !== 'user') return;
      root = this.trace(Langfuse.traceName(event.prompt), {
        input: event.prompt,
        tags: ['requirementbot'],
        sessionId: this.config.sessionId || ctx.sessionManager?.getSessionId?.(),
        metadata: Langfuse.metadata(ctx),
      });
    });

    pi.on('context', (event) => {
      context = event.messages;
    });

    pi.on('message_start', (event) => {
      if (!root || event.message.role !== 'assistant') return;
      generation = root.child('llm-generation', { type: 'generation', input: context });
    });

    pi.on('message_end', (event) => {
      const message = event.message;
      if (!generation || message.role !== 'assistant') return;
      const usage = message.usage || {};
      const cost = usage.cost || {};
      const failed = message.stopReason === 'error';
      generation.end({
        model: message.model,
        output: failed ? message.errorMessage || message.content : message.content,
        level: failed ? 'ERROR' : 'DEFAULT',
        usage: {
          input: usage.input,
          output: usage.output,
          cache_read_input_tokens: usage.cacheRead,
          cache_creation_input_tokens: usage.cacheWrite,
          total: usage.totalTokens,
        },
        cost: {
          input: cost.input,
          output: cost.output,
          cache_read_input_tokens: cost.cacheRead,
          cache_creation_input_tokens: cost.cacheWrite,
          total: cost.total,
        },
      });
      generation = undefined;
    });

    pi.on('tool_execution_start', (event) => {
      if (!root) return;
      tools.set(event.toolCallId, root.child(event.toolName, { type: 'tool', input: event.args }));
    });

    pi.on('tool_execution_end', (event) => {
      const span = tools.get(event.toolCallId);
      if (!span) return;
      span.end({ output: event.result, level: event.isError ? 'ERROR' : 'DEFAULT' });
      tools.delete(event.toolCallId);
    });

    pi.on('agent_end', (event) => {
      root?.update({ output: Langfuse.finalText(event.messages || []) });
    });

    // Retries and queued continuations are done here, and `session.prompt()` waits for it.
    pi.on('agent_settled', async () => {
      for (const span of tools.values()) span.end();
      tools.clear();
      generation?.end();
      generation = undefined;
      root?.end();
      root = undefined;
      await this.flush();
    });
  }

  /** Opens a trace of its own; everything below it hangs off this span. */
  trace(name, fields) {
    return this.open(randomBytes(16).toString('hex'), undefined, name, { type: 'agent', ...fields });
  }

  open(traceId, parentSpanId, name, fields) {
    const spanId = randomBytes(8).toString('hex');
    const startTimeUnixNano = Langfuse.nanos();
    let current = fields;
    let ended = false;
    return {
      child: (childName, childFields) => this.open(traceId, spanId, childName, childFields),
      update: (extra) => { current = { ...current, ...extra }; },
      end: (extra) => {
        if (ended) return;
        ended = true;
        current = { ...current, ...extra };
        this.finished.push({
          traceId,
          spanId,
          parentSpanId,
          name,
          kind: 1,
          startTimeUnixNano,
          endTimeUnixNano: Langfuse.nanos(),
          attributes: Langfuse.attributes(name, current, !parentSpanId),
          status: {},
        });
      },
    };
  }

  async flush() {
    if (!this.finished.length) return;
    const spans = this.finished.splice(0);
    const auth = Buffer.from(`${this.config.publicKey}:${this.config.secretKey}`).toString('base64');
    const response = await fetch(`${this.config.baseUrl}${OTLP_PATH}`, {
      method: 'POST',
      headers: { authorization: `Basic ${auth}`, 'content-type': 'application/json' },
      body: JSON.stringify(Langfuse.payload(spans)),
    }).catch((err) => err);
    if (response instanceof Error) return this.warn(response.message);
    if (!response.ok) this.warn(`${this.config.baseUrl} answered ${response.status}`);
  }

  /** A trace must never take the run down, and one line is enough: a bad key fails every flush. */
  warn(message) {
    if (this.reported) return;
    this.reported = true;
    process.stderr.write(`  langfuse: ${message}\n`);
  }

  static payload(spans) {
    return {
      resourceSpans: [{
        resource: { attributes: [Langfuse.attribute('service.name', 'requirementbot')] },
        scopeSpans: [{ scope: { name: 'requirementbot', version: VERSION }, spans }],
      }],
    };
  }

  static attributes(name, fields, root) {
    const out = [];
    const push = (key, value) => {
      if (value !== undefined && value !== null) out.push(Langfuse.attribute(key, Langfuse.serialize(value)));
    };
    push('langfuse.observation.type', fields.type);
    push('langfuse.observation.input', fields.input);
    push('langfuse.observation.output', fields.output);
    push('langfuse.observation.model.name', fields.model);
    push('langfuse.observation.usage_details', fields.usage);
    push('langfuse.observation.cost_details', fields.cost);
    push('langfuse.observation.metadata', fields.metadata);
    push('langfuse.observation.level', fields.level);
    if (!root) return out;
    push('langfuse.trace.name', name);
    push('langfuse.trace.input', fields.input);
    push('langfuse.trace.output', fields.output);
    push('langfuse.trace.tags', fields.tags);
    push('langfuse.trace.metadata', fields.metadata);
    push('langfuse.session.id', fields.sessionId);
    return out;
  }

  static attribute(key, value) {
    return { key, value: { stringValue: value } };
  }

  static serialize(value) {
    let text;
    try {
      text = typeof value === 'string' ? value : JSON.stringify(value) ?? '';
    } catch {
      text = String(value);
    }
    if (text.length <= MAX_VALUE) return text;
    return `${text.slice(0, MAX_VALUE)}… (${text.length - MAX_VALUE} more)`;
  }

  static metadata(ctx) {
    const value = { cwd: ctx.cwd, version: VERSION };
    if (ctx.model) value.model = `${ctx.model.provider}/${ctx.model.id}`;
    return value;
  }

  /** The trace is named after the task: the first line after any expanded `<skill>` block or comment. */
  static traceName(prompt) {
    let task = String(prompt || '');
    const skillEnd = task.lastIndexOf('</skill>');
    if (skillEnd !== -1) task = task.slice(skillEnd + '</skill>'.length);
    const line = task.replace(/<!--[\s\S]*?-->/g, '').split('\n').map((l) => l.trim()).find(Boolean);
    if (!line) return 'requirementbot run';
    return line.length <= 80 ? line : `${line.slice(0, 80)}…`;
  }

  static finalText(messages) {
    for (let i = messages.length - 1; i >= 0; i--) {
      const message = messages[i];
      if (message?.role !== 'assistant') continue;
      if (typeof message.content === 'string') return message.content;
      if (Array.isArray(message.content)) return message.content.filter((p) => p?.type === 'text').map((p) => p.text).join('\n');
      return undefined;
    }
    return undefined;
  }

  static nanos() {
    return `${Date.now()}000000`;
  }
}
