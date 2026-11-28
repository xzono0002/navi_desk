# Navi Desk (`navi_desk`)

A lightweight, local-only, 100% config-driven **developer control plane** built with **Node.js + TypeScript + Hono + HTMX + Alpine.js + SQLite** — zero frontend build pipelines.

![Navi Desk Preview](./assets/branding/NaviDesk.png)

## Features

- **Launchpad:** Categorized link cards loaded from `workspace.config.yaml` with SVG group/item icons, live search, and asynchronous reachability health checks (supports self-signed internal TLS certs and IPv4/IPv6 `*.localhost` fallback).
- **Docker Containers & Long-Running Services:** Live `docker inspect` container status + Start/Stop/Restart controls, plus safe PID/PGID-tracked `docker exec` service management (`SIGTERM` → `SIGINT` → `SIGKILL` fallback) and ring-buffered SSE live output streaming.
- **Parameterized Script Runner:** Dynamic form modals (`text`, `number`, `password`) for host or container scripts with reactive run status badges, a **Live Output** viewer, and automatic secret masking.
- **Remote SSH Actions:** Execute remote SSH commands via `ssh2` (Linux & Windows OpenSSH) with on-demand password prompt modals, optional 15-minute in-memory credential cache (never written to disk), and live SSE output streaming.
- **Logs & README Viewer:** Live log tailing and `fs.watch` SSE streaming with keyword filtering, plus a tabbed local Markdown README renderer.
- **Multi-Provider Git Dashboard:** Supports unlimited configured accounts/instances across **GitLab** (cloud & self-hosted), **GitHub** (cloud & Enterprise), **Bitbucket Cloud**, **Gitea**, and **Forgejo**. Shows personal Work Items / Issues (created by or assigned to you), Assigned to Me, Open PRs / MRs, Notifications / To-Dos, a combined or per-provider SVG Contribution Graph + Activity Feed, and one-click **Add to To-Do**.
- **Personal Workspace:** SQLite-backed To-Do List (`tbl_todos`), SQLite-backed Monthly Calendar & Agenda (`tbl_calendar_events`), and plain Markdown Notes with YAML frontmatter stored in `./data/notes/*.md`.
- **Multi-Theme UI (Zero Build Tools):** Switch themes live from the sidebar footer (persisted in `localStorage` with FOUC prevention) plus an optional subtle CRT scanline overlay toggle:
  - `wired-dusk` *(default)* — Cozy pastel goth dark (twilight plum, lavender, dusty rose, phosphor mint)
  - `wired-dawn` — Cozy pastel goth light (warm lavender parchment & deep plum ink)
  - `macchiato` — Modern cozy slate dark (periwinkle, soft pink, mint)
  - `daylight` — Clean modern light (crisp slate & indigo)

---

## Quick Start

**Requirements:** Node.js **24+ (LTS)** *(uses Node's built-in `node:sqlite` — zero native C++ addon compilation required)*

### Guided Setup (Recommended)

```bash
git clone https://github.com/xzono0002/navi_desk.git navi_desk
cd navi_desk
npm run setup
```

`npm run setup` automatically:

1. Checks your Node.js version (`>= 24`)
2. Runs `npm install` and `npm run build`
3. Copies `.env.sample` → `.env` and `workspace.config.example.yaml` → `workspace.config.yaml` (without overwriting existing files)
4. Offers to install and start Navi Desk as a **background user service** that auto-starts on login

Open [http://127.0.0.1:3030](http://127.0.0.1:3030) in your browser.

> **Tip — Live Reload:** Whenever you edit `.env` or `workspace.config.yaml`, click **Reload Config** in the bottom-left sidebar to apply changes immediately without restarting the server.

### Manual Setup (Optional)

```bash
npm install
cp .env.sample .env
cp workspace.config.example.yaml workspace.config.yaml
npm run dev       # Development mode (auto-restarts on code changes)
# or:
npm run build && npm start
```

---

## Running in the Background (`npm run service`)

Navi Desk is designed to run directly on your host machine (rather than inside Docker) so it can natively control host Docker containers, read local logs/READMEs, run host scripts, and health-check `localhost` / `*.localhost` endpoints without Docker-in-Docker networking issues.

Use the built-in background service manager so you never have to run `npm start` manually:

```bash
npm run service:install      # Build (if needed), install, and start on login
npm run service:status       # Check if Navi Desk is running
npm run service:restart      # Restart after pulling updates + rebuilding
npm run service:stop         # Stop the background service
npm run service:start        # Start the background service
npm run service:logs         # View recent logs (append `-- -f` to follow live)
npm run service:uninstall    # Stop and remove the background service
```

*(You can also run `npm run service -- <command>`, e.g. `npm run service -- status` or `npm run service -- logs -f`.)*

### Platform Details

- **Linux:** Installs a rootless `systemd --user` unit at `~/.config/systemd/user/navi-desk.service` using your exact Node binary path (works cleanly with `nvm`, `fnm`, and `volta`).
- **macOS:** Installs a `launchd` LaunchAgent at `~/Library/LaunchAgents/dev.navidesk.plist`.
- **Windows / WSL (without systemd):** Automatically prints the equivalent `pm2` setup commands (`pm2 start dist/server.js --name navi-desk && pm2 save`).

### Updating After `git pull`

```bash
git pull
npm install
npm run build
npm run service:restart
```

---

## Configuration Guide

Navi Desk separates **secrets & machine-specific values** (`.env`) from **workspace structure** (`workspace.config.yaml`). Neither file is committed to Git.

### 1. Editing `.env`

Start from `.env.sample` and fill in your local values:

```env
# Server binding (keep 127.0.0.1 for local-only access)
HOST=127.0.0.1
PORT=3030

# Host filesystem path to your repos/logs (used by Logs & READMEs on the host)
WORKSPACE_DIR=/home/youruser/projects

# Optional: if your dev container mounts repos at a different path (e.g. /workspace),
# you can define separate variables such as LOCAL_WORKSPACE_DIR=/home/youruser/projects
# and reference whichever fits each path in workspace.config.yaml.

# Private/internal URLs referenced via ${VAR_NAME} in workspace.config.yaml
DEV_APP_URL=http://localhost:5173
API_DOCS_URL=http://localhost:5000/swagger
STAGING_URL=https://staging.example.internal

# Remote SSH defaults (used by remote_actions)
SSH_HOST=192.168.1.100
SSH_PORT=22
SSH_USER=developer

# GitLab Integration (Personal Access Token with `read_api` scope)
GITLAB_BASE_URL=https://gitlab.example.com
GITLAB_TOKEN=glpat-your-personal-access-token
GITLAB_USERNAME=your-gitlab-username
```

**Rules for `.env`:**

- Define **any custom variable names** you want (e.g. `LOCAL_GATEWAY_URL`, `KIBANA_URL`, `JENKINS_DEV_URL`) and reference them in `workspace.config.yaml` with `${VAR_NAME}`.
- Provide inline fallbacks in `workspace.config.yaml` using `${VAR_NAME:-fallback_value}`.
- Never put SSH passwords in `.env`—use `auth: "prompt_password"` so passwords are prompted on demand and held strictly in memory.
- If a variable referenced in `workspace.config.yaml` is missing or empty in `.env`, Navi Desk still boots cleanly and displays an info banner listing the exact unset variable names.

---

### 2. Editing `workspace.config.yaml`

Start from `workspace.config.example.yaml`. Every top-level section is optional—remove or leave empty (`[]`) any module you don't use.

#### App Branding (`app`)

```yaml
app:
  title: "Navi Desk"
  subtitle: "Local Developer Control Plane"
```

#### A. Launchpad Links (`link_groups`)

Group bookmarks into categorized cards. Set `health_check: true` to asynchronously check reachability (`GET` headers only, self-signed TLS certs allowed, `2xx`/`3xx`/`401`/`403` treated as **Up**).

Supported `icon` names (on both groups and individual links): `rocket`, `globe`, `git-branch`, `server`, `database`, `link`, `terminal`, `code`, `book`, `shield`, `lock`, `key`, `cloud`, `wrench`, `activity`, `folder`, `layers`, `box`, `zap`, `logs`, `notes`, `todos`, `calendar`.

```yaml
link_groups:
  - name: "Local Development"
    icon: "rocket"
    links:
      - name: "Frontend Dev Server"
        url: "${DEV_APP_URL}"
        description: "Local web frontend"
        icon: "layers"              # Optional per-link icon
        health_check: true
      - name: "GitLab Repo"
        url: "${GITLAB_BASE_URL}/my-group/my-repo"
        description: "Combine ${ENV_VAR} with static path suffixes"
        health_check: false
```

#### B1. Docker Containers (`containers`)

Manage local Docker containers via `docker inspect` / `start` / `stop` / `restart`.

```yaml
containers:
  - id: "app-dev"           # Unique slug used in UI/routes
    name: "my-app-dev"      # Exact Docker container name (`docker ps --format '{{.Names}}'`)
    label: "App Dev"        # Display title on the card
    description: "Main development container"
```

#### B2. Long-Running Services (`services`)

Run dev servers inside a Docker container via `docker exec` with container-side PID/PGID tracking and live SSE output streaming.

```yaml
services:
  - id: "backend-api"
    name: "Backend API"
    description: "Starts the API with hot reload"
    container: "my-app-dev"        # Exact Docker container name
    workdir: "/workspace/api"      # Path INSIDE the container
    command: 'dotnet run --project Api --urls "https://0.0.0.0:5000"'
    port: 5000                     # Optional display badge
    log_file: "${WORKSPACE_DIR}/api/Logs/api.log" # Optional HOST path for the "Log File" viewer shortcut (read-only)
    stop_timeout_sec: 10           # Optional graceful stop wait before SIGKILL (default: 10)
    env:                           # Optional extra env vars injected into docker exec
      DOTNET_CLI_DO_NOT_USE_MSBUILD_SERVER: "1"
```

> **Host vs. Container Paths:** `workdir` runs inside the container (e.g., `/workspace/api`), while `log_file` is opened **read-only on the host** by the Log Viewer (e.g., `${WORKSPACE_DIR}/api/Logs/api.log`). Navi Desk never writes to `log_file`.

#### C. Remote SSH Actions (`remote_actions`)

Run commands on remote Linux or Windows (OpenSSH) servers via `ssh2`.

```yaml
remote_actions:
  - id: "check-remote-service"
    name: "Check Remote Service"
    description: "Queries service status on remote host"
    host: "${SSH_HOST}"
    port: "${SSH_PORT}"
    username: "${SSH_USER}"
    auth: "prompt_password"        # prompt_password | key | agent
    # private_key_path: "/home/user/.ssh/id_ed25519"  # Required only when auth: key
    command: "sc query MyServiceName"
```

#### D. Parameterized Scripts (`scripts`)

Generate an interactive form modal for host or container scripts. Input values are injected as ephemeral environment variables (or piped via `stdin` when `pass_via: "stdin"`). Inputs with `type: "password"` are masked from UI output and never passed in CLI arguments.

```yaml
scripts:
  - id: "db-migrate"
    name: "Run Database Migrations"
    description: "Runs migration script inside the dev container"
    target: "container"            # host | container
    container: "my-app-dev"        # Required when target: container
    workdir: "/workspace/api"      # Container path (or host path if target: host)
    command: './scripts/migrate.sh --env "$TARGET_ENV"'
    log_file: "${WORKSPACE_DIR}/api/migrate.log"  # Optional read-only link to Log Viewer
    inputs:
      - name: "TARGET_ENV"         # Must be a valid env var name: [A-Za-z_][A-Za-z0-9_]*
        label: "Target Environment"
        type: "text"               # text | number | password
        default: "development"
        required: true
      - name: "DB_PASSWORD"
        label: "Database Password"
        type: "password"
        required: true
        placeholder: "Passed via ephemeral env var only"
        # pass_via: "env"          # env (default) | stdin
```

#### E. Logs & READMEs (`logs`, `readmes`)

Both sections read files from your **host** filesystem. Any `log_file` configured on `services` or `scripts` is automatically included in the Log Viewer (deduplicated by resolved path).

```yaml
logs:
  - id: "app-log"
    name: "Application Log"
    path: "${WORKSPACE_DIR}/my-app/logs/app.log"
    description: "Main application runtime log"

readmes:
  - id: "navi-desk"
    name: "Navi Desk README"
    path: "./README.md"
    description: "Local documentation"
  - id: "backend-readme"
    name: "Backend README"
    path: "${WORKSPACE_DIR}/my-app/README.md"
    description: "Backend setup notes"
```

#### F. Multi-Provider Git Dashboard (`git.providers`)

Add as many accounts or self-hosted instances as you need (`gitlab`, `github`, `bitbucket`, `gitea`, `forgejo`). Each entry references its token by environment variable **name** (`token_env`) so secrets stay strictly in `.env`. When 5+ providers are configured, the UI automatically switches from pills to a compact provider dropdown alongside an **All Configured Providers** aggregated view.

```yaml
git:
  providers:
    - id: "work-gitlab"
      type: "gitlab"               # gitlab | github | bitbucket | gitea | forgejo
      name: "Work GitLab"
      base_url: "${GITLAB_BASE_URL}"
      token_env: "GITLAB_TOKEN"    # Env var name in .env (use distinct names per account, e.g. GITLAB_CLIENT_B_TOKEN)
      username: "${GITLAB_USERNAME}"
      projects:
        - id: "group/project-one"  # Full path with namespace OR numeric project ID
          name: "Project One"
    - id: "personal-github"
      type: "github"
      name: "Personal GitHub"
      token_env: "GITHUB_TOKEN"
      username: "${GITHUB_USERNAME}"
      projects:
        - id: "owner/navi_desk"
          name: "Navi Desk"
    - id: "client-bitbucket"
      type: "bitbucket"
      name: "Client Bitbucket"
      token_env: "BITBUCKET_TOKEN"
      username: "${BITBUCKET_USERNAME}"
      projects:
        - id: "workspace/repo"
          name: "Client Service"
    - id: "selfhosted-gitea"
      type: "gitea"                # or "forgejo"
      name: "Self-Hosted Gitea"
      base_url: "https://git.example.internal"
      token_env: "GITEA_TOKEN"
      username: "${GITEA_USERNAME}"
      projects:
        - id: "org/repo"
          name: "Internal Tool"
```

> **Backwards Compatibility:** Existing configs using the legacy top-level `gitlab.projects` block + `GITLAB_BASE_URL` / `GITLAB_TOKEN` / `GITLAB_USERNAME` continue to work automatically with no changes required.

---

## Personal Productivity Data

All personal data is stored locally under `./data/` (created automatically on first boot and gitignored):

- `./data/workspace.db` — SQLite database containing `tbl_todos` and `tbl_calendar_events`.
- `./data/notes/*.md` — Plain Markdown files with YAML frontmatter (`title`, `tags`, `updated_at`).

---

## Security Notes

- Binds strictly to `127.0.0.1` by default (`HOST` / `PORT` in `.env`).
- Never exposes `.env` secrets, Git provider tokens, or SSH passwords to browser JavaScript.
- Optional SSH password caching stays strictly in server RAM with a 15-minute TTL and a one-click **Clear Cached Credentials** button.

---

## License

Licensed under the [MIT License](./LICENSE).
