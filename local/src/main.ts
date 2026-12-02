// The CLI's commands (docs/spec/local.md §9). Agent friendly: with --json, stdout holds exactly one JSON document
// with a schemaVersion (an error included) and everything else goes to stderr as JSON lines; exit codes are stable
// and listed in --help; no prompts. `render` (unit P2) adds a command here and lives in render.ts.
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { ModelEntry } from '@/models/catalogue';
import pkg from '../package.json' with { type: 'json' };
import { looksDoc, looksReference, looksTable } from './looks';
import { startServer, type LocalServer } from './server';
import { DownloadFailed, createDiskStore, homeDir, modelsDir } from './store';

export const EXIT = {
  ok: 0,
  other: 1,
  args: 2,
  notInstalled: 3,
  download: 4,
  image: 5, // render (P2)
  browser: 6, // render (P2)
  memory: 7, // render (P2)
} as const;
type ExitCode = (typeof EXIT)[keyof typeof EXIT];

export class CliError extends Error {
  constructor(
    readonly code: ExitCode,
    message: string,
  ) {
    super(message);
  }
}

export interface Io {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  /** stderr is a terminal: progress redraws one line. */
  tty?: boolean;
  env: Record<string, string | undefined>;
  /** The VITE_LOCAL app build that `serve` serves. */
  dist: string;
  /** Tests stub Hugging Face. */
  fetch?: typeof fetch;
  /** Tests pass a catalogue of small files. */
  catalogue?: readonly ModelEntry[];
  /** Tests get the running server, to talk to it and close it. */
  onServe?: (server: LocalServer) => void;
}

const OPTIONS = {
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean' },
  json: { type: 'boolean' },
  port: { type: 'string' },
  open: { type: 'boolean' },
} as const;
type Values = {
  [K in keyof typeof OPTIONS]?: (typeof OPTIONS)[K]['type'] extends 'string' ? string : boolean;
};

interface Command {
  usage: string;
  summary: string;
  /** Options besides --help and --json. */
  options?: (keyof typeof OPTIONS)[];
  args: string[];
  run: (ctx: Ctx, args: string[], values: Values) => Promise<void>;
}

interface Ctx {
  io: Io;
  json: boolean;
  out: (doc: object) => void;
  /** A log line on stderr: JSON with --json, text otherwise. */
  log: (event: Record<string, unknown> & { message?: string }) => void;
}

const EXIT_HELP = `Exit codes:
  0  ok
  1  anything else
  2  bad arguments (unknown command, option, look or model)
  3  model not installed
  4  download failed
  5  image not readable (render)
  6  no browser found (render)
  7  out of memory (render)`;

const ENV_HELP = `Models live in ~/.depth-atlas/models/<id>/<revision>/<file>; DEPTH_ATLAS_HOME moves everything.`;

const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

function store(ctx: Ctx) {
  return createDiskStore({
    root: modelsDir(homeDir(ctx.io.env)),
    fetch: ctx.io.fetch,
    catalogue: ctx.io.catalogue,
  });
}

/** The catalogue entry an argument names, or exit 2 listing the ids. */
function modelArg(ctx: Ctx, id: string): ModelEntry {
  const s = store(ctx);
  const model = s.entry(id);
  if (!model)
    throw new CliError(EXIT.args, `unknown model ${id}; one of: ${s.catalogue.map((m) => m.id).join(', ')}`);
  return model;
}

const COMMANDS: Record<string, Command> = {
  looks: {
    usage: 'looks [--json]',
    summary:
      'List the looks with their params and presets (with --json: everything the app knows about them).',
    args: [],
    run: async (ctx) => (ctx.json ? ctx.out(looksDoc()) : ctx.io.stdout(`${looksTable()}\n`)),
  },

  'models list': {
    usage: 'models list [--json]',
    summary: 'List the models with size, licence, tier and their state on disk.',
    args: [],
    run: async (ctx) => {
      const s = store(ctx);
      const doc = await s.list();
      const models = s.catalogue.map((m, i) => ({
        ...doc.models[i],
        task: m.task,
        label: m.label,
        summary: m.summary,
        tier: m.tier,
        licence: m.licence,
        upstream: m.upstream,
      }));
      if (ctx.json) return ctx.out({ schemaVersion: 1, dir: s.root, usedBytes: doc.usedBytes, models });
      const w = Math.max(...models.map((m) => m.id.length));
      const rows = models.map(
        (m) =>
          `${m.id.padEnd(w)}  ${m.task.padEnd(11)}  ${m.tier.padEnd(12)}  ${mb(m.bytes).padStart(9)}  ` +
          `${m.licence.spdx.padEnd(10)}  ${m.state}`,
      );
      ctx.io.stdout(`${rows.join('\n')}\n\nIn ${s.root}: ${mb(doc.usedBytes)}\n`);
    },
  },

  'models pull': {
    usage: 'models pull <id> [--json]',
    summary:
      'Download every file of a model from Hugging Face (resumes an interrupted download; checks sha256).',
    args: ['id'],
    run: async (ctx, [id]) => {
      const model = modelArg(ctx, id);
      const s = store(ctx);
      let last = 0;
      try {
        await s.pull(model, (p) => {
          const now = Date.now();
          if (p.loaded < p.total && p.loaded > 0 && now - last < 250) return; // a few lines a second at most
          last = now;
          const pct = p.total ? Math.floor((100 * p.loaded) / p.total) : 100;
          if (ctx.json) ctx.log({ event: 'progress', model: model.id, ...p });
          else if (ctx.io.tty) ctx.io.stderr(`\r${p.file}: ${pct}% of ${mb(p.total)}  `);
          else if (p.loaded === p.total) ctx.io.stderr(`${p.file}: ${mb(p.total)}\n`);
        });
      } catch (e) {
        if (ctx.io.tty && !ctx.json) ctx.io.stderr('\n');
        const reason = e instanceof DownloadFailed ? ` (${e.reason})` : '';
        throw new CliError(EXIT.download, `${model.id}: download failed${reason}: ${(e as Error).message}`);
      }
      if (ctx.io.tty && !ctx.json) ctx.io.stderr('\n');
      const files = s
        .filesOf(model)
        .map(({ file, path }) => ({ path, bytes: file.bytes, sha256: file.sha256 }));
      if (ctx.json) return ctx.out({ schemaVersion: 1, model: model.id, dir: join(s.root, model.id), files });
      ctx.io.stdout(
        `${model.id}: ready, ${mb(files.reduce((n, f) => n + f.bytes, 0))} in ${join(s.root, model.id)}\n`,
      );
    },
  },

  'models rm': {
    usage: 'models rm <id> [--json]',
    summary: "Delete a model's files.",
    args: ['id'],
    run: async (ctx, [id]) => {
      const model = modelArg(ctx, id);
      const s = store(ctx);
      const dir = join(s.root, model.id);
      if (!(await s.remove(model))) throw new CliError(EXIT.notInstalled, `${model.id} is not installed`);
      if (ctx.json) return ctx.out({ schemaVersion: 1, model: model.id, removed: dir });
      ctx.io.stdout(`${model.id}: removed ${dir}\n`);
    },
  },

  serve: {
    usage: 'serve [--port 5390] [--open] [--json]',
    summary: 'Serve the app on 127.0.0.1 with the models on disk, until stopped (Ctrl-C).',
    options: ['port', 'open'],
    args: [],
    run: async (ctx, _args, values) => {
      const port = Number(values.port ?? 5390);
      if (!/^\d+$/.test(values.port ?? '5390') || port > 65535)
        throw new CliError(EXIT.args, `--port must be 0..65535, got ${values.port}`);
      const server = await startServer({
        port,
        dist: ctx.io.dist,
        store: store(ctx),
        log: (line) => ctx.log({ event: 'server', message: line }),
      }).catch((e: NodeJS.ErrnoException) => {
        const why = e.code === 'EADDRINUSE' ? `port ${port} is in use (try --port)` : e.message;
        throw new CliError(EXIT.other, `serve: ${why}`);
      });
      if (ctx.json) ctx.out({ schemaVersion: 1, url: server.url });
      else ctx.io.stdout(`Depth Atlas: ${server.url}\n`);
      if (values.open) openBrowser(ctx, server.url);
      ctx.io.onServe?.(server);
      await server.closed;
    },
  },
};

/** Opens the URL in the default browser; a failure only logs, the server keeps running. */
function openBrowser(ctx: Ctx, url: string) {
  const [cmd, ...args] =
    process.platform === 'darwin'
      ? ['open', url]
      : process.platform === 'win32'
        ? ['cmd', '/c', 'start', '""', url]
        : ['xdg-open', url];
  spawn(cmd, args, { stdio: 'ignore', detached: true })
    .on('error', (e) => ctx.log({ event: 'open', message: `could not open a browser: ${e.message}` }))
    .unref();
}

function help(name?: string): string {
  const usage = (c: Command) => `  depth-atlas ${c.usage}\n      ${c.summary}`;
  const head = name
    ? `Usage:\n${usage(COMMANDS[name])}`
    : `Depth Atlas ${pkg.version}: the app on your machine, with models on disk, and a CLI.\n\nUsage:\n${Object.values(
        COMMANDS,
      )
        .map(usage)
        .join('\n')}\n\nEvery command takes --json (one JSON document on stdout, logs on stderr) and --help.`;
  return `${head}\n\n${EXIT_HELP}\n\n${ENV_HELP}\n\n${looksReference()}\n`;
}

/** Runs one command line; resolves with the exit code. Never throws. */
export async function run(argv: string[], io: Io): Promise<number> {
  const json = argv.includes('--json');
  const ctx: Ctx = {
    io,
    json,
    out: (doc) => io.stdout(`${JSON.stringify(doc, null, 2)}\n`),
    log: (event) =>
      io.stderr(json ? `${JSON.stringify(event)}\n` : `${event.message ?? JSON.stringify(event)}\n`),
  };
  // with --json, help is one document too
  const printHelp = (text: string) => (json ? ctx.out({ schemaVersion: 1, help: text }) : io.stdout(text));
  try {
    let parsed;
    try {
      parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
    } catch (e) {
      throw new CliError(EXIT.args, (e as Error).message);
    }
    const { values, positionals } = parsed as { values: Values; positionals: string[] };
    if (values.version) {
      if (json) ctx.out({ schemaVersion: 1, version: pkg.version });
      else io.stdout(`${pkg.version}\n`);
      return EXIT.ok;
    }
    const [first, second] = positionals;
    const name = first === 'models' ? (second ? `models ${second}` : undefined) : first;
    if (!first || (first === 'models' && !second && values.help)) {
      printHelp(help());
      return EXIT.ok;
    }
    const command = name ? COMMANDS[name] : undefined;
    if (!command) throw new CliError(EXIT.args, `unknown command: ${positionals.slice(0, 2).join(' ')}`);
    if (values.help) {
      printHelp(help(name));
      return EXIT.ok;
    }
    const given = (Object.keys(values) as (keyof Values)[]).filter((k) => k !== 'json');
    const extra = given.find((k) => !command.options?.includes(k));
    if (extra) throw new CliError(EXIT.args, `${name} does not take --${extra}`);
    const args = positionals.slice(name!.split(' ').length);
    if (args.length !== command.args.length)
      throw new CliError(EXIT.args, `usage: depth-atlas ${command.usage}`);
    await command.run(ctx, args, values);
    return EXIT.ok;
  } catch (e) {
    const code = e instanceof CliError ? e.code : EXIT.other;
    const message = e instanceof Error ? e.message : String(e);
    if (json) ctx.out({ schemaVersion: 1, error: { code, message } });
    else io.stderr(`depth-atlas: ${message}\n`);
    return code;
  }
}
