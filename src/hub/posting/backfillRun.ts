import { ChildProcess, spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

// Runs the back-fill tools (src/tools/backfill.ts for Yapp and Gank, patreonBackfill.ts for Patreon) from the dashboard, one at a time.
// The tools already do the safe parts: oldest first, a clean failure stops the run, a send that may have gone out is recorded so it is
// never posted twice. Here a "plan" is the tool's own dry run, and "stop" asks it to stop after the post it is on (a stop file it checks
// between posts), never in the middle of one.
export type BackfillTarget = 'yapp' | 'gank' | 'patreon';
export const TARGETS: BackfillTarget[] = ['yapp', 'gank', 'patreon'];
export interface BackfillState { state: 'idle' | 'checking' | 'running' | 'done' | 'error'; to: BackfillTarget | null; message: string; lines: string[]; total: number }
export interface BackfillPlan { to: BackfillTarget; postable: number; skipped: { name: string; reason: string }[] }

const ROOT = path.join(__dirname, '..', '..', '..');
const TS_NODE = path.join(ROOT, 'node_modules', 'ts-node', 'dist', 'bin.js');
export const STOP_FILE = path.join(ROOT, 'data', 'backfill.stop');
const SCRIPT: Record<BackfillTarget, string> = { yapp: 'backfill.ts', gank: 'backfill.ts', patreon: 'patreonBackfill.ts' };

let state: BackfillState = { state: 'idle', to: null, message: '', lines: [], total: 0 };
let child: ChildProcess | null = null;
export const getBackfillState = (): BackfillState => ({ ...state, lines: [...state.lines] });
export const backfillBusy = (): boolean => state.state === 'checking' || state.state === 'running';

const toolArgs = (to: BackfillTarget, count: number, live: boolean): string[] => [
  TS_NODE, '--transpile-only', path.join(ROOT, 'src', 'tools', SCRIPT[to]),
  ...(to === 'patreon' ? [Number.isFinite(count) ? String(count) : 'all'] : [to, String(Number.isFinite(count) ? count : 1_000_000)]),
  ...(live ? ['--live'] : [])
];

// The numbers in a dry run's output. Exported so a test can hold it.
export function parsePlan(to: BackfillTarget, output: string): BackfillPlan {
  const lines = output.split(/\r?\n/);
  const skipped = lines.flatMap(line => { const m = line.match(/^skip (.+?): (.+)$/); return m ? [{ name: m[1], reason: m[2] }] : []; });
  const postable = to === 'patreon' ? Number((output.match(/would post (\d+);/) || [])[1] || 0) : lines.filter(line => line.startsWith('would post ')).length;
  return { to, postable, skipped };
}

export function planBackfill(to: BackfillTarget): Promise<BackfillPlan> {
  if (backfillBusy()) throw new Error('A back-fill is already running');
  state = { state: 'checking', to, message: 'Checking what would be copied', lines: [], total: 0 };
  return new Promise((resolve, reject) => {
    let output = '';
    const proc = spawn(process.execPath, toolArgs(to, Infinity, false), { cwd: ROOT, windowsHide: true });
    proc.stdout.on('data', data => { output += data; });
    proc.stderr.on('data', data => { output += data; });
    proc.on('error', error => { state = { state: 'idle', to: null, message: '', lines: [], total: 0 }; reject(error); });
    proc.on('close', code => {
      state = { state: 'idle', to: null, message: '', lines: [], total: 0 };
      const stopped = output.match(/^stopped: (.+)$/m);
      if (code !== 0 && stopped) reject(new Error(stopped[1]));
      else resolve(parsePlan(to, output));
    });
  });
}

export function startBackfill(to: BackfillTarget, count: number, total: number, onFinished: (ok: boolean) => void): void {
  if (backfillBusy()) throw new Error('A back-fill is already running');
  fs.rmSync(STOP_FILE, { force: true });
  state = { state: 'running', to, message: 'Starting', lines: [], total };
  const proc = spawn(process.execPath, toolArgs(to, count, true), { cwd: ROOT, windowsHide: true });
  child = proc;
  let tail = '';
  const take = (data: Buffer) => {
    tail += data;
    const parts = tail.split(/\r?\n/); tail = parts.pop() ?? '';
    for (const line of parts.filter(Boolean)) { state.lines.push(line); if (state.lines.length > 200) state.lines.shift(); state.message = line; }
  };
  proc.stdout.on('data', take);
  proc.stderr.on('data', take);
  proc.on('error', error => { state = { ...state, state: 'error', message: error.message }; child = null; onFinished(false); });
  proc.on('close', code => {
    child = null;
    fs.rmSync(STOP_FILE, { force: true });
    const stopped = [...state.lines].reverse().find(line => line.startsWith('stopped: '));
    state = { ...state, state: code === 0 ? 'done' : 'error', message: code === 0 ? (state.lines[state.lines.length - 1] ?? 'Done') : (stopped?.slice(9) ?? 'The back-fill stopped') };
    onFinished(code === 0);
  });
}

// Ask the running tool to stop after the post it is on.
export function stopBackfill(): void {
  if (state.state !== 'running') return;
  fs.mkdirSync(path.dirname(STOP_FILE), { recursive: true });
  fs.writeFileSync(STOP_FILE, '');
  state.message = 'Stopping after the post it is on';
}

export const stopRequested = (): boolean => fs.existsSync(STOP_FILE);
