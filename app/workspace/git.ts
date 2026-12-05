import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Project } from './projects.ts';
import { resolveInProject } from './files.ts';

/** Estado y diferencias de Git en solo lectura (§38). Nunca hace commits ni cambia ramas. */

function git(cwd: string, args: string[], timeout = 8000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      ['-c', 'core.quotepath=false', '-c', 'color.ui=false', ...args],
      { cwd, timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true, encoding: 'utf8' },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });
}

let gitVersion: Promise<string | null> | null = null;
export function detectGit(): Promise<string | null> {
  gitVersion ??= new Promise((resolve) => {
    execFile('git', ['--version'], { timeout: 5000, windowsHide: true }, (error, stdout) =>
      resolve(error ? null : String(stdout).trim().replace(/^git version\s*/, '')),
    );
  });
  return gitVersion;
}

export interface GitChange {
  path: string;
  status: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflict' | 'other';
  code: string;
}

export interface GitStatus {
  isRepo: boolean;
  branch: string | null;
  ahead: number;
  behind: number;
  changes: GitChange[];
  error?: string;
}

function classify(code: string): GitChange['status'] {
  if (code === '??') return 'untracked';
  if (code.includes('U') || code === 'AA' || code === 'DD') return 'conflict';
  if (code.includes('R')) return 'renamed';
  if (code.includes('A')) return 'added';
  if (code.includes('D')) return 'deleted';
  if (code.includes('M')) return 'modified';
  return 'other';
}

export async function gitStatus(project: Project): Promise<GitStatus> {
  const empty: GitStatus = { isRepo: false, branch: null, ahead: 0, behind: 0, changes: [] };
  if (!project.path || !fs.existsSync(path.join(project.path, '.git'))) return empty;
  try {
    const out = await git(project.path, ['status', '--porcelain=v1', '--branch', '--untracked-files=normal']);
    const lines = out.split(/\r?\n/).filter(Boolean);
    const head = lines[0]?.startsWith('## ') ? lines.shift()!.slice(3) : '';
    const branch = head.split('...')[0]?.replace(/^No commits yet on /, '') || null;
    const ahead = Number(/ahead (\d+)/.exec(head)?.[1] ?? 0);
    const behind = Number(/behind (\d+)/.exec(head)?.[1] ?? 0);
    const changes = lines.slice(0, 500).map((l) => {
      const code = l.slice(0, 2);
      const raw = l.slice(3);
      const file = raw.includes(' -> ') ? raw.split(' -> ')[1]! : raw;
      return { path: file.replace(/^"|"$/g, ''), status: classify(code), code: code.trim() };
    });
    return { isRepo: true, branch, ahead, behind, changes };
  } catch (error) {
    return { ...empty, isRepo: true, error: 'No se pudo leer el estado de Git.' + ((error as NodeJS.ErrnoException).code === 'ENOENT' ? ' Git no está instalado.' : '') };
  }
}

const MAX_DIFF = 300 * 1024;

export async function gitDiff(project: Project, rel: string): Promise<{ path: string; diff: string; truncated: boolean }> {
  const file = resolveInProject(project, rel);
  const relative = path.relative(project.path!, file).split(path.sep).join('/');
  let diff = await git(project.path!, ['diff', '--no-ext-diff', 'HEAD', '--', relative]).catch(() => '');
  if (!diff) diff = await git(project.path!, ['diff', '--no-ext-diff', '--', relative]).catch(() => '');
  if (!diff && fs.existsSync(file) && fs.statSync(file).isFile() && fs.statSync(file).size < MAX_DIFF) {
    // Archivo nuevo sin seguimiento: se muestra completo como añadido.
    const content = fs.readFileSync(file, 'utf8');
    if (!content.includes('\0')) diff = `Archivo nuevo (sin seguimiento)\n${content.split(/\r?\n/).map((l) => `+${l}`).join('\n')}`;
  }
  return { path: relative, diff: diff.slice(0, MAX_DIFF), truncated: diff.length > MAX_DIFF };
}
