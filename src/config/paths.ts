import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";

export interface PathEnv {
  [key: string]: string | undefined;
  HOME?: string;
  XDG_CONFIG_HOME?: string;
  XDG_DATA_HOME?: string;
  CLEVERFIT_CONFIG?: string;
  CLEVERFIT_DATA_DIR?: string;
}

export function homeDirectory(env: PathEnv): string {
  return env.HOME && env.HOME.length > 0 ? env.HOME : homedir();
}

export function xdgConfigHome(env: PathEnv): string {
  return env.XDG_CONFIG_HOME && env.XDG_CONFIG_HOME.length > 0
    ? env.XDG_CONFIG_HOME
    : resolve(homeDirectory(env), ".config");
}

export function xdgDataHome(env: PathEnv): string {
  return env.XDG_DATA_HOME && env.XDG_DATA_HOME.length > 0
    ? env.XDG_DATA_HOME
    : resolve(homeDirectory(env), ".local", "share");
}

export function expandPath(value: string, cwd: string, env: PathEnv): string {
  let expanded = value;
  if (expanded === "~") expanded = homeDirectory(env);
  else if (expanded.startsWith("~/")) expanded = resolve(homeDirectory(env), expanded.slice(2));
  expanded = expanded.replace(/\$\{([A-Z0-9_]+)\}/g, (match, name: string) => env[name] ?? match);
  expanded = expanded.replace(/\$([A-Z0-9_]+)/g, (match, name: string) => env[name] ?? match);
  return isAbsolute(expanded) ? expanded : resolve(cwd, expanded);
}

export function configDirectory(env: PathEnv): string {
  return resolve(xdgConfigHome(env), "cleverfit");
}

export function defaultConfigFile(env: PathEnv): string {
  return resolve(configDirectory(env), "config.yaml");
}

export function defaultEnvFile(env: PathEnv): string {
  return resolve(configDirectory(env), ".env");
}

export function defaultDataDir(env: PathEnv): string {
  return resolve(xdgDataHome(env), "cleverfit");
}
