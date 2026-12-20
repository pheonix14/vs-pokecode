import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

export type ShellKind = 'bash' | 'zsh' | 'fish';

export interface InstallResult {
  installed: ShellKind[];
  skipped: ShellKind[];
  pluginFiles: string[];
}

export class PluginInstaller {
  private pokeDir: string;
  private bashPluginFile: string;
  private zshPluginFile: string;
  private fishPluginFile: string;
  private bashrcFile: string;
  private zshrcFile: string;

  constructor() {
    const home = os.homedir();
    this.pokeDir = path.join(home, '.pokecode');
    this.bashPluginFile = path.join(this.pokeDir, 'pokecode.plugin.bash');
    this.zshPluginFile = path.join(this.pokeDir, 'pokecode.plugin.zsh');
    this.fishPluginFile = path.join(home, '.config', 'fish', 'conf.d', 'pokecode.fish');
    this.bashrcFile = path.join(home, '.bashrc');
    this.zshrcFile = path.join(home, '.zshrc');
    if (!fs.existsSync(this.pokeDir)) {
      fs.mkdirSync(this.pokeDir, { recursive: true });
    }
  }

  public generatePluginScript(): void {
    const bashContent = `# VS POKECODE Shell Plugin (bash)
# Spawns wild Pokemon directly in your terminal every 8 words typed!

# Ensure user-local bin is on PATH for zero-sudo installs
case ":$PATH:" in
  *":$HOME/.local/bin:"*) ;;
  *) [ -d "$HOME/.local/bin" ] && export PATH="$HOME/.local/bin:$PATH" ;;
esac

# Snapshot latest history entry on load so opening a new terminal does not double-count
if [ -z "\${_POKECODE_INIT:-}" ]; then
  _POKECODE_INIT=1
  _POKECODE_PREV_CMD=$(HISTTIMEFORMAT= history 1 2>/dev/null | sed 's/^[ ]*[0-9]*[ ]*//')
fi

_pokecode_prompt_hook() {
  local _pk_exit=$?
  local last_cmd
  last_cmd=$(HISTTIMEFORMAT= history 1 2>/dev/null | sed 's/^[ ]*[0-9]*[ ]*//')

  if [ -n "$last_cmd" ] && [ "$last_cmd" != "\${_POKECODE_PREV_CMD:-}" ]; then
    _POKECODE_PREV_CMD="$last_cmd"
    if command -v pokecode >/dev/null 2>&1; then
      pokecode hook "$last_cmd" || true
    fi
  fi
  return $_pk_exit
}

if [ -n "\${BASH_VERSION:-}" ]; then
  # Support both string and array PROMPT_COMMAND (bash 5.1+)
  if declare -p PROMPT_COMMAND 2>/dev/null | grep -q 'declare -a'; then
    _pk_found=0
    for _pk_entry in "\${PROMPT_COMMAND[@]}"; do
      [ "$_pk_entry" = "_pokecode_prompt_hook" ] && _pk_found=1
    done
    [ "$_pk_found" -eq 0 ] && PROMPT_COMMAND=("_pokecode_prompt_hook" "\${PROMPT_COMMAND[@]}")
    unset _pk_found _pk_entry
  elif [[ "\${PROMPT_COMMAND:-}" != *"_pokecode_prompt_hook"* ]]; then
    if [ -z "\${PROMPT_COMMAND:-}" ]; then
      PROMPT_COMMAND="_pokecode_prompt_hook"
    else
      PROMPT_COMMAND="_pokecode_prompt_hook; $PROMPT_COMMAND"
    fi
  fi
fi
`;
    fs.writeFileSync(this.bashPluginFile, bashContent, 'utf-8');
  }

  public generateZshPluginScript(): void {
    const zshContent = `# VS POKECODE Shell Plugin (zsh)
# Spawns wild Pokemon directly in your terminal every 8 words typed!

case ":$PATH:" in
  *":$HOME/.local/bin:"*) ;;
  *) [ -d "$HOME/.local/bin" ] && export PATH="$HOME/.local/bin:$PATH" ;;
esac

_pokecode_precmd() {
  local _pk_exit=$?
  if [ -n "\${_POKECODE_PENDING_CMD:-}" ]; then
    local _pk_cmd="$_POKECODE_PENDING_CMD"
    unset _POKECODE_PENDING_CMD
    if command -v pokecode >/dev/null 2>&1; then
      pokecode hook "$_pk_cmd" || true
    fi
  fi
  return $_pk_exit
}

_pokecode_preexec() {
  _POKECODE_PENDING_CMD="$1"
}

autoload -Uz add-zsh-hook 2>/dev/null && {
  add-zsh-hook preexec _pokecode_preexec
  add-zsh-hook precmd _pokecode_precmd
}
`;
    fs.writeFileSync(this.zshPluginFile, zshContent, 'utf-8');
  }

  public generateFishPluginScript(): void {
    const fishDir = path.dirname(this.fishPluginFile);
    if (!fs.existsSync(fishDir)) {
      fs.mkdirSync(fishDir, { recursive: true });
    }
    const fishContent = `# VS POKECODE Shell Plugin (fish)
# Spawns wild Pokemon directly in your terminal every 8 words typed!

if test -d "$HOME/.local/bin"; and not contains "$HOME/.local/bin" $PATH
  set -gx PATH "$HOME/.local/bin" $PATH
end

function _pokecode_postexec --on-event fish_postexec
  set -l _pk_exit $status
  set -l cmd "$argv"
  if test -n "$cmd"; and command -q pokecode
    pokecode hook "$cmd"; or true
  end
  return $_pk_exit
end
`;
    fs.writeFileSync(this.fishPluginFile, fishContent, 'utf-8');
  }

  public installToBashrc(): boolean {
    this.generatePluginScript();

    // Create ~/.bashrc if missing only when bash is the user's shell
    const userShell = (process.env.SHELL || '').toLowerCase();
    if (!fs.existsSync(this.bashrcFile)) {
      if (userShell.includes('bash')) {
        fs.writeFileSync(this.bashrcFile, '', 'utf-8');
      } else {
        return false;
      }
    }

    const bashrc = fs.readFileSync(this.bashrcFile, 'utf-8');
    const sourceLine = `\n# VS POKECODE Terminal Plugin (spawns wild Pokemon every 8 words)\n[ -f "$HOME/.pokecode/pokecode.plugin.bash" ] && source "$HOME/.pokecode/pokecode.plugin.bash"\n`;

    if (!bashrc.includes('pokecode.plugin.bash')) {
      fs.appendFileSync(this.bashrcFile, sourceLine, 'utf-8');
      return true;
    }
    return false;
  }

  public installToZshrc(): boolean {
    this.generateZshPluginScript();

    const userShell = (process.env.SHELL || '').toLowerCase();
    if (!fs.existsSync(this.zshrcFile)) {
      if (userShell.includes('zsh')) {
        fs.writeFileSync(this.zshrcFile, '', 'utf-8');
      } else {
        return false;
      }
    }

    const zshrc = fs.readFileSync(this.zshrcFile, 'utf-8');
    const sourceLine = `\n# VS POKECODE Terminal Plugin (spawns wild Pokemon every 8 words)\n[ -f "$HOME/.pokecode/pokecode.plugin.zsh" ] && source "$HOME/.pokecode/pokecode.plugin.zsh"\n`;

    if (!zshrc.includes('pokecode.plugin.zsh')) {
      fs.appendFileSync(this.zshrcFile, sourceLine, 'utf-8');
      return true;
    }
    return false;
  }

  public installToFish(): boolean {
    const userShell = (process.env.SHELL || '').toLowerCase();
    const fishConfigDir = path.join(os.homedir(), '.config', 'fish');
    if (!fs.existsSync(fishConfigDir) && !userShell.includes('fish')) {
      return false;
    }
    this.generateFishPluginScript();
    return true;
  }

  /**
   * Auto-install hooks for all detected shells (bash, zsh, fish), or a specific shell.
   */
  public installAll(target: 'auto' | ShellKind = 'auto'): InstallResult {
    const installed: ShellKind[] = [];
    const skipped: ShellKind[] = [];
    const pluginFiles: string[] = [];
    const userShell = (process.env.SHELL || '').toLowerCase();

    const tryBash = target === 'bash' || (target === 'auto' && (fs.existsSync(this.bashrcFile) || userShell.includes('bash')));
    const tryZsh = target === 'zsh' || (target === 'auto' && (fs.existsSync(this.zshrcFile) || userShell.includes('zsh')));
    const tryFish = target === 'fish' || (target === 'auto' && (fs.existsSync(path.join(os.homedir(), '.config', 'fish')) || userShell.includes('fish')));

    if (tryBash) {
      if (target === 'bash' && !fs.existsSync(this.bashrcFile)) {
        fs.writeFileSync(this.bashrcFile, '', 'utf-8');
      }
      this.installToBashrc();
      installed.push('bash');
      pluginFiles.push(this.bashPluginFile);
    } else {
      skipped.push('bash');
    }

    if (tryZsh) {
      if (target === 'zsh' && !fs.existsSync(this.zshrcFile)) {
        fs.writeFileSync(this.zshrcFile, '', 'utf-8');
      }
      this.installToZshrc();
      installed.push('zsh');
      pluginFiles.push(this.zshPluginFile);
    } else {
      skipped.push('zsh');
    }

    if (tryFish) {
      this.generateFishPluginScript();
      installed.push('fish');
      pluginFiles.push(this.fishPluginFile);
    } else {
      skipped.push('fish');
    }

    return { installed, skipped, pluginFiles };
  }

  public uninstallFromBashrc(): void {
    if (fs.existsSync(this.bashrcFile)) {
      let bashrc = fs.readFileSync(this.bashrcFile, 'utf-8');
      bashrc = bashrc.replace(/\n?# VS POKECODE Terminal Plugin[^\n]*\n[^\n]*pokecode\.plugin\.bash"[^\n]*\n?/g, '\n');
      fs.writeFileSync(this.bashrcFile, bashrc, 'utf-8');
    }
    if (fs.existsSync(this.zshrcFile)) {
      let zshrc = fs.readFileSync(this.zshrcFile, 'utf-8');
      zshrc = zshrc.replace(/\n?# VS POKECODE Terminal Plugin[^\n]*\n[^\n]*pokecode\.plugin\.zsh"[^\n]*\n?/g, '\n');
      fs.writeFileSync(this.zshrcFile, zshrc, 'utf-8');
    }
    if (fs.existsSync(this.fishPluginFile)) {
      try {
        fs.unlinkSync(this.fishPluginFile);
      } catch (_) {}
    }
  }

  public getStatus(): Record<ShellKind, boolean> {
    const hasBash =
      fs.existsSync(this.bashrcFile) &&
      fs.readFileSync(this.bashrcFile, 'utf-8').includes('pokecode.plugin.bash');
    const hasZsh =
      fs.existsSync(this.zshrcFile) &&
      fs.readFileSync(this.zshrcFile, 'utf-8').includes('pokecode.plugin.zsh');
    const hasFish = fs.existsSync(this.fishPluginFile);
    return { bash: hasBash, zsh: hasZsh, fish: hasFish };
  }
}
