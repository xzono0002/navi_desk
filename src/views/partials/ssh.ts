import type { RemoteActionConfig } from '../../config.js';
import { getCachedCredentialCount, hasCachedCredential } from '../../runners/ssh.js';
import { escapeHtml } from '../html.js';
import { icon } from '../icons.js';

export function renderSshPage(actions: RemoteActionConfig[]): string {
  if (actions.length === 0) {
    return `<div class="empty-state">
      <h3>No remote SSH actions configured</h3>
      <p>Define remote commands under <code>remote_actions</code> in <code>workspace.config.yaml</code>.</p>
    </div>`;
  }

  const cachedCount = getCachedCredentialCount();
  const actionsMeta = actions.map((a) => ({
    id: a.id,
    name: a.name,
    host: a.host,
    port: a.port,
    username: a.username,
    auth: a.auth,
    hasCached: hasCachedCredential(a),
  }));

  const cardsHtml = actions
    .map((a) => {
      const cached = hasCachedCredential(a);
      const authLabel =
        a.auth === 'prompt_password'
          ? cached
            ? `<span class="badge badge-success">password cached</span>`
            : `<span class="badge badge-warning">prompt password</span>`
          : `<span class="badge badge-info">${escapeHtml(a.auth)}</span>`;

      return `<div class="card">
        <div class="card-header" style="flex-wrap: wrap;">
          <div>
            <h3 class="card-title">${escapeHtml(a.name)}</h3>
            <div class="text-xs mono muted">${escapeHtml(a.username)}@${escapeHtml(a.host)}:${a.port}</div>
          </div>
          ${authLabel}
        </div>
        ${a.description ? `<p class="text-sm muted" style="margin: 0 0 0.6rem;">${escapeHtml(a.description)}</p>` : ''}
        <div class="text-xs mono muted" style="margin-bottom: 0.75rem; background: var(--bg-base); padding: 0.4rem 0.6rem; border-radius: 6px; border: 1px solid var(--border);">
          $ ${escapeHtml(a.command)}
        </div>
        <div class="flex items-center gap-sm">
          <button type="button" class="btn btn-primary btn-sm" @click="triggerAction('${escapeHtml(a.id)}', false)">
            ${icon('play', 13)} Run Action
          </button>
          ${
            a.auth === 'prompt_password' && cached
              ? `<button type="button" class="btn btn-ghost btn-sm" @click="triggerAction('${escapeHtml(a.id)}', true)">Re-enter Password</button>`
              : ''
          }
        </div>
      </div>`;
    })
    .join('\n');

  return `<script id="ssh-meta-json" type="application/json">${JSON.stringify(actionsMeta).replace(/</g, '\\u003c')}</script>
  <div
    x-data="{
      ...createStreamViewer({ maxLines: 1000 }),
      actions: JSON.parse(document.getElementById('ssh-meta-json').textContent),
      modalOpen: false,
      selected: null,
      password: '',
      remember: false,
      errorMsg: '',
      submitting: false,
      activeName: '',
      triggerAction(actionId, forcePrompt) {
        const act = this.actions.find(x => x.id === actionId);
        if (!act) return;
        this.selected = act;
        this.errorMsg = '';
        if (act.auth === 'prompt_password' && (!act.hasCached || forcePrompt)) {
          this.password = '';
          this.remember = false;
          this.modalOpen = true;
          this.$nextTick(() => this.$refs.pwdInput?.focus());
          return;
        }
        this.executeAction(act.id, '', false);
      },
      closeModal() {
        this.modalOpen = false;
        this.password = '';
      },
      async submitPassword() {
        if (!this.selected) return;
        if (!this.password) {
          this.errorMsg = 'Please enter the SSH password.';
          return;
        }
        const pwd = this.password;
        const rem = this.remember;
        const id = this.selected.id;
        this.closeModal();
        await this.executeAction(id, pwd, rem);
      },
      async executeAction(id, password, remember) {
        this.submitting = true;
        try {
          const res = await fetch('/api/ssh/' + encodeURIComponent(id) + '/run', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password, remember })
          });
          const data = await res.json();
          if (!res.ok) {
            window.dispatchEvent(new CustomEvent('toast', { detail: { message: data.error || 'SSH execution failed', type: 'danger' } }));
            return;
          }
          if (remember && this.selected) {
            this.selected.hasCached = true;
          }
          this.activeName = data.actionName || id;
          this.connect('/api/ssh/runs/' + encodeURIComponent(data.runId) + '/stream');
        } catch (err) {
          window.dispatchEvent(new CustomEvent('toast', { detail: { message: 'Request error: ' + err.message, type: 'danger' } }));
        } finally {
          this.submitting = false;
        }
      }
    }"
    @beforeunload.window="disconnect()"
  >
    ${
      cachedCount > 0
        ? `<div class="alert alert-info flex items-center justify-between gap-md" style="flex-wrap: wrap;">
            <span><strong>${cachedCount}</strong> SSH credential${cachedCount === 1 ? '' : 's'} currently cached in memory (auto-expires after 15m, never saved to disk).</span>
            <button
              type="button"
              class="btn btn-danger btn-sm"
              hx-post="/api/ssh/clear-cache"
              hx-swap="none"
            >
              Clear Cached Credentials
            </button>
          </div>`
        : ''
    }

    <div class="grid-2">${cardsHtml}</div>

    <div class="card mt-md" x-show="activeName" style="display: none;">
      <div class="card-header" style="flex-wrap: wrap;">
        <div class="flex items-center gap-sm">
          <span class="status-dot" :class="connected ? 'dot-green' : 'dot-gray'"></span>
          <h3 class="card-title">SSH Output: <span x-text="activeName"></span></h3>
        </div>
        <div class="flex items-center gap-sm">
          <input type="search" class="input" style="width: 190px;" placeholder="Filter output..." x-model="filter" />
          <button type="button" class="btn btn-ghost btn-sm" @click="clear()">Clear</button>
        </div>
      </div>
      <div class="terminal" x-ref="terminal">
        <template x-for="(line, idx) in getFilteredLines()" :key="idx">
          <span class="terminal-line" :class="line.stream" x-text="line.text"></span>
        </template>
      </div>
    </div>

    <!-- SSH Password Prompt Modal -->
    <div class="modal-backdrop" x-show="modalOpen" style="display: none;" @keydown.escape.window="closeModal()">
      <div class="modal-card" @click.stop>
        <div class="modal-header">
          <h3 class="modal-title">SSH Authentication Required</h3>
          <button type="button" class="btn btn-ghost btn-sm" @click="closeModal()">${icon('close', 14)}</button>
        </div>
        <p class="text-sm muted" x-show="selected">
          Enter password for <code x-text="selected ? (selected.username + '@' + selected.host + ':' + selected.port) : ''"></code>
          to run <strong x-text="selected?.name"></strong>.
        </p>
        <div class="alert alert-danger" x-show="errorMsg" x-text="errorMsg"></div>

        <form @submit.prevent="submitPassword()">
          <div class="form-group">
            <label class="form-label">SSH Password</label>
            <input
              type="password"
              class="input"
              x-ref="pwdInput"
              x-model="password"
              autocomplete="current-password"
              required
              placeholder="Password (held in memory only)"
            />
          </div>
          <label class="flex items-center gap-sm text-sm muted" style="cursor: pointer; margin-bottom: 1rem;">
            <input type="checkbox" x-model="remember" />
            <span>Remember in server memory for 15 minutes (never written to disk or logs)</span>
          </label>
          <div class="flex items-center justify-between">
            <button type="button" class="btn btn-ghost" @click="closeModal()">Cancel</button>
            <button type="submit" class="btn btn-primary" :disabled="submitting">Connect &amp; Run</button>
          </div>
        </form>
      </div>
    </div>
  </div>`;
}
