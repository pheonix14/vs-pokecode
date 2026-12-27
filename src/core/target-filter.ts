import { TargetEnvironment, TargetFilterConfig } from '../types';

export type DetectedShell = 'powershell' | 'cmd' | 'bash' | 'zsh' | 'fish' | 'unknown';

export interface TerminalContext {
  shell: DetectedShell;
  inVsCodeTerminal: boolean;
}

export const TERMINAL_TARGETS: readonly TargetEnvironment[] = [
  'powershell',
  'cmd',
  'bash',
  'zsh',
  'fish',
  'vscode-terminal'
] as const;

export const ALL_TARGETS: readonly TargetEnvironment[] = [
  'powershell',
  'cmd',
  'bash',
  'zsh',
  'fish',
  'vscode-ext',
  'vscode-terminal'
] as const;

export const DEFAULT_TARGET_FILTER: TargetFilterConfig = {
  mode: 'all',
  targets: [...ALL_TARGETS]
};

const VALID_TARGET_SET = new Set<string>(ALL_TARGETS);

const TARGET_ALIASES: Record<string, TargetEnvironment[]> = {
  powershell: ['powershell'],
  ps: ['powershell'],
  ps1: ['powershell'],
  pwsh: ['powershell'],
  cmd: ['cmd'],
  'command-prompt': ['cmd'],
  cmdprompt: ['cmd'],
  bat: ['cmd'],
  bash: ['bash'],
  gitbash: ['bash'],
  'git-bash': ['bash'],
  sh: ['bash'],
  zsh: ['zsh'],
  fish: ['fish'],
  vscode: ['vscode-ext', 'vscode-terminal'],
  code: ['vscode-ext', 'vscode-terminal'],
  'vscode-ext': ['vscode-ext'],
  editor: ['vscode-ext'],
  ext: ['vscode-ext'],
  extension: ['vscode-ext'],
  'vscode-terminal': ['vscode-terminal'],
  vsterm: ['vscode-terminal'],
  'vscode-term': ['vscode-terminal'],
  terminals: [...TERMINAL_TARGETS],
  terminal: [...TERMINAL_TARGETS],
  'all-terminals': [...TERMINAL_TARGETS]
};

export class TargetFilterParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TargetFilterParseError';
  }
}

function dedupeTargets(targets: TargetEnvironment[]): TargetEnvironment[] {
  const seen = new Set<TargetEnvironment>();
  const out: TargetEnvironment[] = [];
  for (const t of targets) {
    if (VALID_TARGET_SET.has(t) && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

/**
 * Normalize persisted or partial TargetFilterConfig into a valid canonical shape.
 */
export function normalizeTargetFilter(raw?: Partial<TargetFilterConfig> | unknown): TargetFilterConfig {
  if (!raw || typeof raw !== 'object') {
    return { mode: 'all', targets: [...ALL_TARGETS] };
  }
  const obj = raw as { mode?: unknown; targets?: unknown };
  if (obj.mode === 'none') {
    return { mode: 'none', targets: [] };
  }
  if (obj.mode === 'all') {
    return { mode: 'all', targets: [...ALL_TARGETS] };
  }
  if (obj.mode === 'custom' && Array.isArray(obj.targets)) {
    if (obj.targets.length === 0) {
      return { mode: 'none', targets: [] };
    }
    const clean = dedupeTargets(
      obj.targets.filter((t): t is TargetEnvironment => typeof t === 'string' && VALID_TARGET_SET.has(t))
    );
    if (clean.length === 0) {
      return { mode: 'all', targets: [...ALL_TARGETS] };
    }
    if (clean.length === ALL_TARGETS.length) {
      return { mode: 'all', targets: [...ALL_TARGETS] };
    }
    return { mode: 'custom', targets: clean };
  }
  return { mode: 'all', targets: [...ALL_TARGETS] };
}

function resolveAlias(token: string): TargetEnvironment[] {
  const normalized = token.trim().toLowerCase();
  const resolved = TARGET_ALIASES[normalized];
  if (!resolved) {
    throw new TargetFilterParseError(
      `Unknown target "${token}". Valid targets: all, terminals, powershell, cmd, bash, zsh, fish, vscode, vscode-ext, vscode-terminal, none`
    );
  }
  return resolved;
}

/**
 * Parse CLI filter arguments into a canonical TargetFilterConfig.
 * Supports: all, none/off, terminals, single/comma/space-separated targets,
 * `only <targets...>`, `+<target>` / `add <target>`, and `-<target>` / `remove <target>`.
 */
export function parseTargetFilterArgs(
  rawArgs: string[],
  current?: TargetFilterConfig
): TargetFilterConfig {
  const base = normalizeTargetFilter(current);
  const tokens = rawArgs
    .flatMap(arg => arg.split(/[,\s]+/))
    .map(t => t.trim())
    .filter(Boolean);

  if (tokens.length === 0) {
    return base;
  }

  // Handle incremental `+target` / `-target` or `add` / `remove` modifiers
  const firstLower = tokens[0].toLowerCase();
  const isIncremental =
    firstLower === 'add' ||
    firstLower === 'remove' ||
    firstLower === 'rm' ||
    tokens.every(t => t.startsWith('+') || t.startsWith('-'));

  if (isIncremental) {
    const working = new Set<TargetEnvironment>(
      base.mode === 'all' ? ALL_TARGETS : base.targets
    );
    let pendingOp: 'add' | 'remove' | null = null;

    for (const tok of tokens) {
      const lower = tok.toLowerCase();
      if (lower === 'add') {
        pendingOp = 'add';
        continue;
      }
      if (lower === 'remove' || lower === 'rm') {
        pendingOp = 'remove';
        continue;
      }

      let op = pendingOp;
      let cleanTok = tok;
      if (tok.startsWith('+')) {
        op = 'add';
        cleanTok = tok.slice(1);
      } else if (tok.startsWith('-')) {
        op = 'remove';
        cleanTok = tok.slice(1);
      }

      if (!op || !cleanTok) {
        throw new TargetFilterParseError(`Invalid filter modifier "${tok}".`);
      }

      const targets = resolveAlias(cleanTok);
      for (const t of targets) {
        if (op === 'add') working.add(t);
        else working.delete(t);
      }
    }

    const next = ALL_TARGETS.filter(t => working.has(t));
    if (next.length === 0) return { mode: 'none', targets: [] };
    if (next.length === ALL_TARGETS.length) return { mode: 'all', targets: [...ALL_TARGETS] };
    return { mode: 'custom', targets: next };
  }

  // Strip optional leading `only` keyword
  const effectiveTokens = firstLower === 'only' ? tokens.slice(1) : tokens;
  if (effectiveTokens.length === 0) {
    throw new TargetFilterParseError('Specify at least one target after "only".');
  }

  if (effectiveTokens.length === 1) {
    const single = effectiveTokens[0].toLowerCase();
    if (single === 'all' || single === 'everything' || single === '*') {
      return { mode: 'all', targets: [...ALL_TARGETS] };
    }
    if (single === 'none' || single === 'off' || single === 'pause') {
      return { mode: 'none', targets: [] };
    }
  }

  const collected: TargetEnvironment[] = [];
  let hasAll = false;
  for (const tok of effectiveTokens) {
    const lower = tok.toLowerCase();
    if (lower === 'all' || lower === 'everything' || lower === '*') {
      hasAll = true;
      continue;
    }
    if (lower === 'none' || lower === 'off' || lower === 'pause') {
      throw new TargetFilterParseError('Cannot combine "none" with other targets.');
    }
    collected.push(...resolveAlias(tok));
  }

  if (hasAll) {
    return { mode: 'all', targets: [...ALL_TARGETS] };
  }

  const deduped = dedupeTargets(collected);
  if (deduped.length === ALL_TARGETS.length) {
    return { mode: 'all', targets: [...ALL_TARGETS] };
  }
  return { mode: 'custom', targets: deduped };
}

/**
 * Detect which terminal shell and host (VS Code integrated terminal vs standalone) is active.
 */
export function detectTerminalContext(
  env: Record<string, string | undefined> = process.env,
  explicitShell?: string
): TerminalContext {
  const inVsCodeTerminal = (env.TERM_PROGRAM || '').toLowerCase() === 'vscode';

  const normalizedExplicit = (explicitShell || '').trim().toLowerCase();
  if (
    normalizedExplicit === 'powershell' ||
    normalizedExplicit === 'cmd' ||
    normalizedExplicit === 'bash' ||
    normalizedExplicit === 'zsh' ||
    normalizedExplicit === 'fish'
  ) {
    return { shell: normalizedExplicit, inVsCodeTerminal };
  }
  if (normalizedExplicit === 'ps' || normalizedExplicit === 'pwsh') {
    return { shell: 'powershell', inVsCodeTerminal };
  }

  // Prefer live shell version markers before inherited env vars
  if (env.ZSH_VERSION) return { shell: 'zsh', inVsCodeTerminal };
  if (env.FISH_VERSION) return { shell: 'fish', inVsCodeTerminal };
  if (env.BASH_VERSION || env.MSYSTEM) return { shell: 'bash', inVsCodeTerminal };
  if (env.PSExecutionPolicyPreference) return { shell: 'powershell', inVsCodeTerminal };

  const pokeShell = (env.POKECODE_SHELL || '').trim().toLowerCase();
  if (
    pokeShell === 'powershell' ||
    pokeShell === 'cmd' ||
    pokeShell === 'bash' ||
    pokeShell === 'zsh' ||
    pokeShell === 'fish'
  ) {
    return { shell: pokeShell, inVsCodeTerminal };
  }

  const shellEnv = (env.SHELL || '').toLowerCase();
  if (shellEnv.includes('zsh')) return { shell: 'zsh', inVsCodeTerminal };
  if (shellEnv.includes('fish')) return { shell: 'fish', inVsCodeTerminal };
  if (shellEnv.includes('bash')) return { shell: 'bash', inVsCodeTerminal };
  if (env.POWERSHELL_DISTRIBUTION_CHANNEL) return { shell: 'powershell', inVsCodeTerminal };
  if (env.PROMPT !== undefined) return { shell: 'cmd', inVsCodeTerminal };
  if (process.platform === 'win32' && env.PSModulePath) return { shell: 'powershell', inVsCodeTerminal };

  return { shell: 'unknown', inVsCodeTerminal };
}

export function isVsCodeExtensionAllowed(filter?: Partial<TargetFilterConfig>): boolean {
  const norm = normalizeTargetFilter(filter);
  if (norm.mode === 'all') return true;
  if (norm.mode === 'none') return false;
  return norm.targets.includes('vscode-ext');
}

export function isTerminalAllowed(
  filter: Partial<TargetFilterConfig> | undefined,
  context: TerminalContext
): boolean {
  const norm = normalizeTargetFilter(filter);
  if (norm.mode === 'all') return true;
  if (norm.mode === 'none') return false;

  if (context.inVsCodeTerminal && norm.targets.includes('vscode-terminal')) {
    return true;
  }
  if (context.shell !== 'unknown' && norm.targets.includes(context.shell)) {
    return true;
  }
  return false;
}

export function formatTargetFilterSummary(filter?: Partial<TargetFilterConfig>): string {
  const norm = normalizeTargetFilter(filter);
  if (norm.mode === 'all') return 'ALL (every terminal + VS Code)';
  if (norm.mode === 'none') return 'NONE (paused everywhere)';
  return norm.targets.join(', ');
}
