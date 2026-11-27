import { findLogEntryIdForPath, type ScriptConfig } from '../../config.js';
import { getScriptRuntimeSummary } from '../../runners/scripts.js';
import { escapeHtml } from '../html.js';
import { icon } from '../icons.js';

export function renderScriptsPage(scripts: ScriptConfig[]): string {
  if (scripts.length === 0) {
    return `<div class="empty-state">
      <h3>No parameterized scripts configured</h3>
      <p>Define host or container scripts under <code>scripts</code> in <code>workspace.config.yaml</code>.</p>
    </div>`;
  }

  // Serialize safe metadata only (no secrets, just schema for Alpine modal)
  const scriptsMeta = scripts.map((s) => {
    const summary = getScriptRuntimeSummary(s.id);
    return {
      id: s.id,
      name: s.name,
      description: s.description,
      target: s.target,
      container: s.container || '',
      logFile: s.log_file || '',
      logId: findLogEntryIdForPath(s.log_file) || '',
      latestRunId: summary.runId,
      status: summary.status,
      exitCode: summary.exitCode,
      lineCount: summary.lineCount,
      inputs: s.inputs.map((i) => ({
        name: i.name,
        label: i.label,
        type: i.type,
        default: i.default,
        required: i.required,
        placeholder: i.placeholder,
      })),
    };
  });

  const cardsHtml = scripts
    .map((s, idx) => {
      const targetBadge =
        s.target === 'container'
          ? `<span class="badge badge-info mono">container:${escapeHtml(s.container || '?')}</span>`
          : `<span class="badge badge-neutral mono">host</span>`;

      const inputCount =
        s.inputs.length > 0
          ? `<span class="badge badge-neutral">${s.inputs.length} input${s.inputs.length === 1 ? '' : 's'}</span>`
          : `<span class="badge badge-neutral">no inputs</span>`;

      const reactiveStatusBadge = `
        <span class="badge badge-warning" x-show="scripts[${idx}].status === 'running'" x-cloak>
          <span class="status-dot dot-amber"></span>running
        </span>
        <span class="badge badge-success" x-show="scripts[${idx}].status === 'completed'" x-cloak>
          <span class="status-dot dot-green"></span>exit 0
        </span>
        <span class="badge badge-danger" x-show="scripts[${idx}].status === 'failed'" x-cloak>
          <span class="status-dot dot-red"></span><span x-text="'exit ' + (scripts[${idx}].exitCode ?? 1)"></span>
        </span>
      `;

      return `<div class="card">
        <div class="card-header" style="flex-wrap: wrap;">
          <h3 class="card-title">${escapeHtml(s.name)}</h3>
          <div class="flex items-center gap-sm">${reactiveStatusBadge}${targetBadge}${inputCount}</div>
        </div>
        ${s.description ? `<p class="text-sm muted" style="margin: 0 0 0.65rem;">${escapeHtml(s.description)}</p>` : ''}
        <div class="text-xs mono muted" style="margin-bottom: 0.75rem; background: var(--bg-base); padding: 0.4rem 0.6rem; border-radius: 6px; border: 1px solid var(--border);">
          $ ${escapeHtml(s.command)}
        </div>
        <div class="flex items-center justify-between gap-sm" style="flex-wrap: wrap;">
          <button type="button" class="btn btn-primary btn-sm" @click="openModal('${escapeHtml(s.id)}')">
            ${icon('play', 13)} Configure &amp; Run
          </button>
          <div class="flex items-center gap-sm">
            <button
              type="button"
              class="btn btn-sm"
              @click="openLiveOutput('${escapeHtml(s.id)}')"
            >
              ${icon('terminal', 13)} Live Output<span x-show="scripts[${idx}].lineCount > 0" x-text="' (' + scripts[${idx}].lineCount + ')'"></span>
            </button>
            ${(() => {
              const logId = findLogEntryIdForPath(s.log_file);
              return logId
                ? `<a href="/logs?id=${encodeURIComponent(logId)}" class="btn btn-ghost btn-sm">Log File</a>`
                : '';
            })()}
          </div>
        </div>
      </div>`;
    })
    .join('\n');

  return `<script id="scripts-meta-json" type="application/json">${JSON.stringify(scriptsMeta).replace(/</g, '\\u003c')}</script>
  <div
    x-data="{
      ...createStreamViewer({ maxLines: 1500 }),
      scripts: JSON.parse(document.getElementById('scripts-meta-json').textContent),
      modalOpen: false,
      selectedScript: null,
      formValues: {},
      formError: '',
      submitting: false,
      activeRunName: '',
      activeRunLogId: '',
      openModal(scriptId) {
        const s = this.scripts.find(x => x.id === scriptId);
        if (!s) return;
        this.selectedScript = s;
        this.formValues = {};
        for (const inp of s.inputs) {
          this.formValues[inp.name] = inp.type === 'password' ? '' : (inp.default || '');
        }
        this.formError = '';
        this.modalOpen = true;
      },
      closeModal() {
        this.modalOpen = false;
        this.formValues = {};
      },
      connectScriptStream(scriptObj, streamUrl) {
        let received = 0;
        this.connect(streamUrl, {
          onLine: () => {
            received++;
            if (received > scriptObj.lineCount) {
              scriptObj.lineCount = received;
            }
          },
          onStatus: (payload) => {
            if (payload && payload.done && payload.exitCode !== undefined && payload.exitCode !== null) {
              scriptObj.exitCode = payload.exitCode;
              scriptObj.status = payload.exitCode === 0 ? 'completed' : 'failed';
            }
          }
        });
      },
      openLiveOutput(scriptId) {
        const s = this.scripts.find(x => x.id === scriptId);
        if (!s) return;
        this.activeRunName = s.name;
        this.activeRunLogId = s.logId;
        const streamUrl = s.latestRunId
          ? '/api/scripts/runs/' + encodeURIComponent(s.latestRunId) + '/stream'
          : '/api/scripts/' + encodeURIComponent(s.id) + '/stream';
        this.connectScriptStream(s, streamUrl);
      },
      closeOutput() {
        this.disconnect();
        this.activeRunName = '';
        this.activeRunLogId = '';
      },
      async submitScript() {
        if (!this.selectedScript) return;
        this.submitting = true;
        this.formError = '';
        try {
          const res = await fetch('/api/scripts/' + encodeURIComponent(this.selectedScript.id) + '/run', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ inputs: this.formValues })
          });
          const data = await res.json();
          if (!res.ok) {
            this.formError = data.error || 'Failed to run script';
            return;
          }
          const targetScript = this.selectedScript;
          targetScript.latestRunId = data.runId;
          targetScript.status = 'running';
          targetScript.exitCode = null;
          targetScript.lineCount = 0;
          this.activeRunName = targetScript.name;
          this.activeRunLogId = targetScript.logId;
          this.closeModal();
          this.connectScriptStream(targetScript, '/api/scripts/runs/' + encodeURIComponent(data.runId) + '/stream');
        } catch (err) {
          this.formError = 'Request failed: ' + err.message;
        } finally {
          this.submitting = false;
        }
      }
    }"
    @beforeunload.window="disconnect()"
  >
    <div class="grid-2">${cardsHtml}</div>

    <!-- Execution Output -->
    <div class="card mt-md" x-show="activeRunName" x-cloak>
      <div class="card-header" style="flex-wrap: wrap;">
        <div class="flex items-center gap-sm">
          <span class="status-dot" :class="connected ? 'dot-green' : 'dot-gray'"></span>
          <h3 class="card-title">Live Output: <span x-text="activeRunName"></span></h3>
        </div>
        <div class="flex items-center gap-sm" style="flex-wrap: wrap;">
          <input type="search" class="input" style="width: 190px;" placeholder="Filter output..." x-model="filter" />
          <label class="flex items-center gap-sm text-xs muted">
            <input type="checkbox" x-model="autoScroll" /> Auto-scroll
          </label>
          <a
            x-show="activeRunLogId"
            :href="'/logs?id=' + encodeURIComponent(activeRunLogId)"
            class="btn btn-ghost btn-sm"
          >
            Open Log File
          </a>
          <button type="button" class="btn btn-ghost btn-sm" @click="clear()">Clear</button>
          <button type="button" class="btn btn-ghost btn-sm" @click="closeOutput()">Close</button>
        </div>
      </div>
      <div class="terminal" x-ref="terminal">
        <template x-if="getFilteredLines().length === 0">
          <span class="muted">Waiting for script output...</span>
        </template>
        <template x-for="(line, idx) in getFilteredLines()" :key="idx">
          <span class="terminal-line" :class="line.stream" x-text="line.text"></span>
        </template>
      </div>
    </div>

    <!-- Parameter Modal -->
    <div class="modal-backdrop" x-show="modalOpen" style="display: none;" @keydown.escape.window="closeModal()">
      <div class="modal-card" @click.stop>
        <div class="modal-header">
          <h3 class="modal-title" x-text="selectedScript ? selectedScript.name : 'Run Script'"></h3>
          <button type="button" class="btn btn-ghost btn-sm" @click="closeModal()">${icon('close', 14)}</button>
        </div>

        <p class="text-sm muted" x-show="selectedScript && selectedScript.description" x-text="selectedScript?.description"></p>

        <div class="alert alert-danger" x-show="formError" x-text="formError"></div>

        <form @submit.prevent="submitScript()">
          <template x-if="selectedScript && selectedScript.inputs.length === 0">
            <p class="text-sm muted">This script takes no parameters. Click Run to start execution.</p>
          </template>

          <template x-for="field in (selectedScript?.inputs || [])" :key="field.name">
            <div class="form-group">
              <label class="form-label">
                <span x-text="field.label"></span>
                <span class="text-xs mono muted" x-text="' (' + field.name + ')'"></span>
                <span x-show="field.required" style="color: var(--danger);">*</span>
              </label>
              <input
                class="input"
                :type="field.type"
                :required="field.required"
                :placeholder="field.placeholder || ''"
                :autocomplete="field.type === 'password' ? 'new-password' : 'off'"
                x-model="formValues[field.name]"
              />
              <span class="text-xs muted" x-show="field.type === 'password'">
                Passed via ephemeral environment variable / stdin only; masked from logs and UI output.
              </span>
            </div>
          </template>

          <div class="flex items-center justify-between mt-md">
            <button type="button" class="btn btn-ghost" @click="closeModal()">Cancel</button>
            <button type="submit" class="btn btn-primary" :disabled="submitting">
              <span x-text="submitting ? 'Starting...' : 'Run Script'"></span>
            </button>
          </div>
        </form>
      </div>
    </div>
  </div>`;
}
