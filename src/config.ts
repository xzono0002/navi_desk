import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import yaml from 'js-yaml';
import { z } from 'zod';

dotenv.config();

const LinkItemSchema = z.object({
  name: z.string().min(1),
  url: z.string().default(''),
  description: z.string().optional().default(''),
  health_check: z.boolean().optional().default(false),
  icon: z.string().optional(),
});

const LinkGroupSchema = z.object({
  name: z.string().min(1),
  icon: z.string().optional().default('link'),
  links: z.array(LinkItemSchema).default([]),
});

const ContainerConfigSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  label: z.string().optional(),
  description: z.string().optional().default(''),
});

const ServiceConfigSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional().default(''),
  container: z.string().min(1),
  workdir: z.string().optional(),
  command: z.string().min(1),
  port: z.coerce.number().int().positive().optional(),
  log_file: z.string().optional(),
  env: z.record(z.string(), z.string()).optional(),
  stop_timeout_sec: z.coerce.number().int().positive().optional().default(10),
});

const RemoteActionConfigSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional().default(''),
  host: z.string().min(1),
  port: z.coerce.number().int().positive().optional().default(22),
  username: z.string().min(1),
  auth: z.enum(['prompt_password', 'key', 'agent']).optional().default('prompt_password'),
  private_key_path: z.string().optional(),
  command: z.string().min(1),
});

const ScriptInputConfigSchema = z.object({
  name: z
    .string()
    .min(1)
    .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, 'Input name must be a valid environment variable identifier'),
  label: z.string().min(1),
  type: z.enum(['text', 'number', 'password']).default('text'),
  default: z.union([z.string(), z.number()]).optional().transform((v) => (v !== undefined ? String(v) : '')),
  required: z.boolean().optional().default(false),
  placeholder: z.string().optional().default(''),
  pass_via: z.enum(['env', 'stdin']).optional().default('env'),
});

const ScriptConfigSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional().default(''),
  target: z.enum(['host', 'container']).default('host'),
  container: z.string().optional(),
  workdir: z.string().optional(),
  command: z.string().min(1),
  log_file: z.string().optional(),
  inputs: z.array(ScriptInputConfigSchema).optional().default([]),
});

const LogConfigSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  path: z.string().min(1),
  description: z.string().optional().default(''),
});

const ReadmeConfigSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  path: z.string().min(1),
  description: z.string().optional().default(''),
});

const GitProjectConfigSchema = z.object({
  id: z.union([z.string().min(1), z.number()]).transform((v) => String(v)),
  name: z.string().min(1),
});

const GitProviderTypeSchema = z.enum(['gitlab', 'github', 'bitbucket', 'gitea', 'forgejo']);

const GitProviderConfigSchema = z.object({
  id: z.string().min(1),
  type: GitProviderTypeSchema,
  name: z.string().min(1),
  base_url: z.string().optional().default(''),
  token_env: z.string().optional(),
  username: z.string().optional().default(''),
  username_env: z.string().optional(),
  projects: z.array(GitProjectConfigSchema).optional().default([]),
});

const WorkspaceConfigSchema = z.object({
  app: z
    .object({
      title: z.string().default('Navi Desk'),
      subtitle: z.string().default('Local Developer Control Plane'),
    })
    .optional()
    .default({ title: 'Navi Desk', subtitle: 'Local Developer Control Plane' }),
  link_groups: z.array(LinkGroupSchema).optional().default([]),
  containers: z.array(ContainerConfigSchema).optional().default([]),
  services: z.array(ServiceConfigSchema).optional().default([]),
  remote_actions: z.array(RemoteActionConfigSchema).optional().default([]),
  scripts: z.array(ScriptConfigSchema).optional().default([]),
  logs: z.array(LogConfigSchema).optional().default([]),
  readmes: z.array(ReadmeConfigSchema).optional().default([]),
  git: z
    .object({
      providers: z.array(GitProviderConfigSchema).optional().default([]),
    })
    .optional()
    .default({ providers: [] }),
  gitlab: z
    .object({
      projects: z.array(GitProjectConfigSchema).optional().default([]),
    })
    .optional()
    .default({ projects: [] }),
});

export type LinkItem = z.infer<typeof LinkItemSchema>;
export type LinkGroup = z.infer<typeof LinkGroupSchema>;
export type ContainerConfig = z.infer<typeof ContainerConfigSchema>;
export type ServiceConfig = z.infer<typeof ServiceConfigSchema>;
export type RemoteActionConfig = z.infer<typeof RemoteActionConfigSchema>;
export type ScriptInputConfig = z.infer<typeof ScriptInputConfigSchema>;
export type ScriptConfig = z.infer<typeof ScriptConfigSchema>;
export type LogConfig = z.infer<typeof LogConfigSchema>;
export type ReadmeConfig = z.infer<typeof ReadmeConfigSchema>;
export type GitProjectConfig = z.infer<typeof GitProjectConfigSchema>;
export type GitProviderType = z.infer<typeof GitProviderTypeSchema>;
export type GitProviderConfig = z.infer<typeof GitProviderConfigSchema>;
export type GitLabProjectConfig = GitProjectConfig;
export type WorkspaceConfig = z.infer<typeof WorkspaceConfigSchema>;

export interface LoadedConfigState {
  config: WorkspaceConfig;
  configPath: string;
  missing: boolean;
  error: string | null;
  missingEnvVars: string[];
  loadedAt: string;
}

export interface ServerEnv {
  host: string;
  port: number;
  workspaceDir: string;
  gitlabBaseUrl: string;
  gitlabToken: string;
  gitlabUsername: string;
}

export function getServerEnv(): ServerEnv {
  const portRaw = process.env.PORT ?? '3030';
  const parsedPort = Number.parseInt(portRaw, 10);
  return {
    host: process.env.HOST?.trim() || '127.0.0.1',
    port: Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3030,
    workspaceDir: process.env.WORKSPACE_DIR?.trim() || process.cwd(),
    gitlabBaseUrl: (process.env.GITLAB_BASE_URL ?? '').trim().replace(/\/+$/, ''),
    gitlabToken: (process.env.GITLAB_TOKEN ?? '').trim(),
    gitlabUsername: (process.env.GITLAB_USERNAME ?? '').trim(),
  };
}

const ENV_PLACEHOLDER_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;

function interpolateValue(value: unknown, missingVars: Set<string>): unknown {
  if (typeof value === 'string') {
    return value.replace(ENV_PLACEHOLDER_RE, (_match, varName: string, fallback?: string) => {
      const envVal = process.env[varName];
      if (envVal !== undefined && envVal !== '') {
        return envVal;
      }
      if (fallback !== undefined) {
        return fallback;
      }
      missingVars.add(varName);
      return '';
    });
  }
  if (Array.isArray(value)) {
    return value.map((item) => interpolateValue(item, missingVars));
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = interpolateValue(v, missingVars);
    }
    return out;
  }
  return value;
}

const EMPTY_CONFIG: WorkspaceConfig = WorkspaceConfigSchema.parse({});

let currentState: LoadedConfigState | null = null;

export function loadWorkspaceConfig(
  configPath = path.resolve(process.cwd(), 'workspace.config.yaml'),
  opts?: { reloadEnv?: boolean },
): LoadedConfigState {
  // On explicit reload, re-read .env with override: true so edits to .env take effect without restarting
  dotenv.config({ override: Boolean(opts?.reloadEnv) });

  if (!fs.existsSync(configPath)) {
    const message = [
      '',
      '========================================================================',
      '  workspace.config.yaml not found!',
      '  Copy the example config to get started:',
      '    cp workspace.config.example.yaml workspace.config.yaml',
      '    cp .env.sample .env',
      '  Then customize workspace.config.yaml and .env for your environment.',
      '========================================================================',
      '',
    ].join('\n');
    console.warn(message);

    currentState = {
      config: EMPTY_CONFIG,
      configPath,
      missing: true,
      error: null,
      missingEnvVars: [],
      loadedAt: new Date().toISOString(),
    };
    return currentState;
  }

  try {
    const rawText = fs.readFileSync(configPath, 'utf-8');
    const parsedYaml = yaml.load(rawText) ?? {};
    const missingEnvVars = new Set<string>();
    const interpolated = interpolateValue(parsedYaml, missingEnvVars);
    const validated = WorkspaceConfigSchema.parse(interpolated);

    if (missingEnvVars.size > 0) {
      console.warn(
        `[config] Unset environment variables referenced in workspace.config.yaml: ${Array.from(missingEnvVars).join(', ')}`,
      );
    }

    currentState = {
      config: validated,
      configPath,
      missing: false,
      error: null,
      missingEnvVars: Array.from(missingEnvVars),
      loadedAt: new Date().toISOString(),
    };
    return currentState;
  } catch (err) {
    const errorMsg =
      err instanceof z.ZodError
        ? err.issues.map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`).join('; ')
        : err instanceof Error
          ? err.message
          : String(err);

    console.error(`[config] Failed to parse workspace.config.yaml: ${errorMsg}`);

    currentState = {
      config: EMPTY_CONFIG,
      configPath,
      missing: false,
      error: errorMsg,
      missingEnvVars: [],
      loadedAt: new Date().toISOString(),
    };
    return currentState;
  }
}

export function getConfigState(): LoadedConfigState {
  if (!currentState) {
    return loadWorkspaceConfig();
  }
  return currentState;
}

export function getConfig(): WorkspaceConfig {
  return getConfigState().config;
}

export interface ResolvedLogEntry {
  id: string;
  name: string;
  path: string;
  description: string;
  source: 'config' | 'service' | 'script';
}

export function getAllLogEntries(config: WorkspaceConfig = getConfig()): ResolvedLogEntry[] {
  const entries: ResolvedLogEntry[] = [];
  const seenIds = new Set<string>();
  const seenPaths = new Set<string>();

  for (const log of config.logs) {
    if (!log.path.trim()) continue;
    const resolved = path.resolve(log.path);
    seenIds.add(log.id);
    seenPaths.add(resolved);
    entries.push({
      id: log.id,
      name: log.name,
      path: resolved,
      description: log.description,
      source: 'config',
    });
  }

  for (const svc of config.services) {
    if (!svc.log_file || !svc.log_file.trim()) continue;
    const resolved = path.resolve(svc.log_file);
    if (seenPaths.has(resolved)) continue;
    const id = seenIds.has(`svc-${svc.id}`) ? `svc-${svc.id}-${entries.length}` : `svc-${svc.id}`;
    seenIds.add(id);
    seenPaths.add(resolved);
    entries.push({
      id,
      name: `${svc.name} (Service)`,
      path: resolved,
      description: svc.description || `Log output for service ${svc.name}`,
      source: 'service',
    });
  }

  for (const script of config.scripts) {
    if (!script.log_file || !script.log_file.trim()) continue;
    const resolved = path.resolve(script.log_file);
    if (seenPaths.has(resolved)) continue;
    const id = seenIds.has(`script-${script.id}`) ? `script-${script.id}-${entries.length}` : `script-${script.id}`;
    seenIds.add(id);
    seenPaths.add(resolved);
    entries.push({
      id,
      name: `${script.name} (Script)`,
      path: resolved,
      description: script.description || `Log output for script ${script.name}`,
      source: 'script',
    });
  }

  return entries;
}

export function findLogEntryIdForPath(
  filePath: string | undefined,
  config: WorkspaceConfig = getConfig(),
): string | null {
  if (!filePath || !filePath.trim()) return null;
  const resolved = path.resolve(filePath);
  const found = getAllLogEntries(config).find((entry) => entry.path === resolved);
  return found?.id ?? null;
}
