// Minimalist 1.6px-stroke inline SVG icons inheriting currentColor (zero external dependencies)

export type IconName =
  | 'launchpad'
  | 'containers'
  | 'scripts'
  | 'ssh'
  | 'logs'
  | 'readmes'
  | 'gitlab'
  | 'todos'
  | 'notes'
  | 'calendar'
  | 'play'
  | 'stop'
  | 'refresh'
  | 'terminal'
  | 'close'
  | 'external'
  | 'rocket'
  | 'globe'
  | 'link'
  | 'database'
  | 'shield'
  | 'lock'
  | 'cloud'
  | 'code'
  | 'wrench'
  | 'activity'
  | 'folder'
  | 'layers'
  | 'zap'
  | 'key';

const PATHS: Record<IconName, string> = {
  launchpad:
    '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  containers:
    '<path d="M12 2.5 3.5 7v10L12 21.5l8.5-4.5V7L12 2.5Z"/><path d="M3.5 7 12 11.5 20.5 7"/><path d="M12 11.5v10"/>',
  scripts:
    '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
  ssh:
    '<rect x="2.5" y="4" width="19" height="6" rx="1.5"/><rect x="2.5" y="14" width="19" height="6" rx="1.5"/><circle cx="6.5" cy="7" r="0.9" fill="currentColor" stroke="none"/><circle cx="6.5" cy="17" r="0.9" fill="currentColor" stroke="none"/>',
  logs:
    '<path d="M14 2.5H6a2 2 0 0 0-2 2v15a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8.5Z"/><polyline points="14 2.5 14 8.5 20 8.5"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/>',
  readmes:
    '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2.5H20v19H6.5A2.5 2.5 0 0 1 4 19v-14A2.5 2.5 0 0 1 6.5 2.5Z"/>',
  gitlab:
    '<circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M6 8.5v7"/><path d="M18 8.5c0 4-3 5.5-9.5 5.5"/>',
  todos:
    '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><polyline points="8 12.2 10.8 15 16.2 9.5"/>',
  notes:
    '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  calendar:
    '<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><line x1="16" y1="2.5" x2="16" y2="6.5"/><line x1="8" y1="2.5" x2="8" y2="6.5"/><line x1="3" y1="10" x2="21" y2="10"/>',
  play:
    '<polygon points="6 4 20 12 6 20 6 4"/>',
  stop:
    '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  refresh:
    '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/>',
  terminal:
    '<rect x="2.5" y="4" width="19" height="16" rx="2.5"/><polyline points="7 9.5 10 12 7 14.5"/><line x1="12.5" y1="14.5" x2="17" y2="14.5"/>',
  close:
    '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  external:
    '<path d="M14 4h6v6"/><path d="M10 14 20 4"/><path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5"/>',
  rocket:
    '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09Z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2Z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
  globe:
    '<circle cx="12" cy="12" r="9.5"/><line x1="2.5" y1="12" x2="21.5" y2="12"/><path d="M12 2.5a14.5 14.5 0 0 1 0 19 14.5 14.5 0 0 1 0-19Z"/>',
  link:
    '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  database:
    '<ellipse cx="12" cy="5.5" rx="8.5" ry="3"/><path d="M3.5 5.5v13c0 1.66 3.8 3 8.5 3s8.5-1.34 8.5-3v-13"/><path d="M3.5 12c0 1.66 3.8 3 8.5 3s8.5-1.34 8.5-3"/>',
  shield:
    '<path d="M12 2.5 4.5 5.8v5.7c0 5 3.2 8.7 7.5 10 4.3-1.3 7.5-5 7.5-10V5.8L12 2.5Z"/>',
  lock:
    '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  cloud:
    '<path d="M17.5 19H7a4.5 4.5 0 0 1-.5-8.97A6 6 0 0 1 18.2 9a4 4 0 0 1-.7 10Z"/>',
  code:
    '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  wrench:
    '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76Z"/>',
  activity:
    '<polyline points="22 12 18 12 15 20 9 4 6 12 2 12"/>',
  folder:
    '<path d="M3 7a2 2 0 0 1 2-2h4.5l2 2.5H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z"/>',
  layers:
    '<polygon points="12 2.5 2.5 7.5 12 12.5 21.5 7.5 12 2.5"/><polyline points="2.5 12.5 12 17.5 21.5 12.5"/><polyline points="2.5 17.5 12 22 21.5 17.5"/>',
  zap:
    '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  key:
    '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
};

const ALIASES: Record<string, IconName> = {
  'git-branch': 'gitlab',
  git: 'gitlab',
  repo: 'gitlab',
  server: 'ssh',
  servers: 'ssh',
  host: 'ssh',
  db: 'database',
  sql: 'database',
  redis: 'database',
  book: 'readmes',
  docs: 'readmes',
  doc: 'readmes',
  box: 'containers',
  docker: 'containers',
  container: 'containers',
  tools: 'wrench',
  tool: 'wrench',
  monitor: 'activity',
  metrics: 'activity',
  health: 'activity',
  log: 'logs',
  file: 'logs',
  note: 'notes',
  todo: 'todos',
  check: 'todos',
  security: 'shield',
  auth: 'key',
  password: 'lock',
  web: 'globe',
  env: 'globe',
  dev: 'rocket',
  local: 'rocket',
  app: 'layers',
  api: 'code',
};

export function icon(name: IconName, size = 15): string {
  return `<svg class="ui-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;
}

export function renderNamedIcon(rawName?: string, size = 15): string {
  const key = (rawName || '').trim().toLowerCase();
  if (!key) return icon('link', size);
  if (key in PATHS) {
    return icon(key as IconName, size);
  }
  const mapped = ALIASES[key];
  return icon(mapped ?? 'link', size);
}
