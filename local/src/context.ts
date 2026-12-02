// What the commands share: exit codes, the error that carries one, the I/O a run gets, and the context a command
// receives. In its own file so main.ts (the command table) and render.ts can both use it.
import type { Browser } from 'playwright-core';
import type { ModelEntry } from '@/models/catalogue';
import type { LocalServer } from './server';

export const EXIT = {
  ok: 0,
  other: 1,
  args: 2,
  notInstalled: 3,
  download: 4,
  image: 5, // render
  browser: 6, // render
  memory: 7, // render
} as const;
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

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
  /** Tests replace how `render` starts a browser (otherwise playwright-core: Chrome, Edge, headless shell). */
  launchBrowser?: (channel: string | undefined, args: string[]) => Promise<Browser>;
}

export interface Ctx {
  io: Io;
  json: boolean;
  out: (doc: object) => void;
  /** A log line on stderr: JSON with --json, text otherwise. */
  log: (event: Record<string, unknown> & { message?: string }) => void;
}
