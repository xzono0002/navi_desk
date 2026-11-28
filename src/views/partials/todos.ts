import type { TodoItem } from '../../db.js';
import { escapeHtml, safeUrl } from '../html.js';
import { icon } from '../icons.js';

export interface TodoFilterState {
  status: 'all' | 'open' | 'done';
  priority: 'all' | 'low' | 'medium' | 'high';
  q: string;
}

export function renderSidebarTodoCountOob(openCount: number): string {
  return `<span id="sidebar-todo-count" hx-swap-oob="true">${openCount > 0 ? openCount : ''}</span>`;
}

function renderPriorityBadge(priority: TodoItem['priority']): string {
  if (priority === 'high') return `<span class="badge badge-danger">high</span>`;
  if (priority === 'medium') return `<span class="badge badge-warning">medium</span>`;
  return `<span class="badge badge-neutral">low</span>`;
}

function detectGitLabel(url: string): string {
  const lower = url.toLowerCase();
  if (lower.includes('github.com') || lower.includes('github.')) return 'GitHub';
  if (lower.includes('gitlab.com') || lower.includes('gitlab.') || lower.includes('/-/')) return 'GitLab';
  if (lower.includes('bitbucket.org') || lower.includes('bitbucket.')) return 'Bitbucket';
  if (lower.includes('codeberg.org')) return 'Codeberg';
  return 'Git';
}

export function renderTodoList(todos: TodoItem[], filter: TodoFilterState): string {
  if (todos.length === 0) {
    return `<div class="empty-state">
      <p style="margin: 0;">No to-do items match the current filter.</p>
    </div>`;
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const queryParams = `status=${encodeURIComponent(filter.status)}&priority=${encodeURIComponent(filter.priority)}&q=${encodeURIComponent(filter.q)}`;

  return todos
    .map((t) => {
      const isDone = Boolean(t.is_done);
      const isOverdue = !isDone && Boolean(t.due_date && t.due_date < todayIso);
      const dueBadge = t.due_date
        ? `<span class="badge ${isOverdue ? 'badge-danger' : 'badge-neutral'} mono" title="${isOverdue ? 'Overdue' : 'Due date'}">${icon('calendar', 12)} ${escapeHtml(t.due_date)}</span>`
        : '';

      const gitlabLink = t.gitlab_url
        ? `<a href="${escapeHtml(safeUrl(t.gitlab_url))}" target="_blank" rel="noopener noreferrer" class="badge badge-info" title="Open linked Git issue/PR">${icon('gitlab', 12)} ${escapeHtml(detectGitLabel(t.gitlab_url))} ${icon('external', 11)}</a>`
        : '';

      const itemPayload = JSON.stringify({
        id: t.id,
        title: t.title,
        priority: t.priority,
        due_date: t.due_date || '',
        gitlab_url: t.gitlab_url || '',
      }).replace(/'/g, '&#39;');

      return `<div class="todo-item ${isDone ? 'is-done' : ''}" id="todo-row-${t.id}">
        <input
          type="checkbox"
          ${isDone ? 'checked' : ''}
          style="width: 17px; height: 17px; cursor: pointer;"
          hx-post="/api/todos/${t.id}/toggle?${queryParams}"
          hx-target="#todo-list-region"
          hx-swap="innerHTML"
        />
        <div class="todo-title">${escapeHtml(t.title)}</div>
        <div class="todo-meta">
          ${renderPriorityBadge(t.priority)}
          ${dueBadge}
          ${gitlabLink}
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            @click='openEdit(${itemPayload})'
            title="Edit"
          >
            Edit
          </button>
          <button
            type="button"
            class="btn btn-danger btn-sm"
            hx-delete="/api/todos/${t.id}?${queryParams}"
            hx-target="#todo-list-region"
            hx-swap="innerHTML"
            hx-confirm="Delete this to-do item?"
            title="Delete"
          >
            ${icon('close', 13)}
          </button>
        </div>
      </div>`;
    })
    .join('\n');
}

export function renderTodosPage(todos: TodoItem[], filter: TodoFilterState): string {
  return `<div
    x-data="{
      editOpen: false,
      editItem: { id: null, title: '', priority: 'medium', due_date: '', gitlab_url: '' },
      openEdit(item) {
        this.editItem = { ...item };
        this.editOpen = true;
      },
      closeEdit() {
        this.editOpen = false;
      }
    }"
  >
    <!-- Add To-Do Card -->
    <div class="card" style="margin-bottom: 1.15rem;">
      <form
        hx-post="/api/todos"
        hx-target="#todo-list-region"
        hx-swap="innerHTML"
        hx-on::after-request="if(event.detail.successful) this.reset()"
      >
        <input type="hidden" name="filter_status" value="${escapeHtml(filter.status)}" />
        <input type="hidden" name="filter_priority" value="${escapeHtml(filter.priority)}" />
        <div class="form-row">
          <div style="flex: 3; min-width: 240px;">
            <input type="text" name="title" class="input full-width" placeholder="Add a new to-do task..." required />
          </div>
          <div style="flex: 0.9; min-width: 120px;">
            <select name="priority" class="select full-width">
              <option value="high">High priority</option>
              <option value="medium" selected>Medium priority</option>
              <option value="low">Low priority</option>
            </select>
          </div>
          <div style="flex: 1; min-width: 145px;">
            <input type="date" name="due_date" class="input full-width" title="Due date" />
          </div>
          <div style="flex: 1.5; min-width: 180px;">
            <input type="url" name="gitlab_url" class="input full-width" placeholder="Optional Git Issue / PR URL" />
          </div>
          <div style="flex: 0 0 auto;">
            <button type="submit" class="btn btn-primary">+ Add To-Do</button>
          </div>
        </div>
      </form>
    </div>

    <!-- Filters -->
    <form
      id="todo-filter-form"
      class="flex items-center justify-between gap-sm"
      style="margin-bottom: 0.9rem; flex-wrap: wrap;"
      hx-get="/api/todos/list"
      hx-target="#todo-list-region"
      hx-swap="innerHTML"
      hx-trigger="change, keyup delay:250ms from:input[name='q']"
    >
      <div class="flex items-center gap-sm">
        <select name="status" class="select">
          <option value="open" ${filter.status === 'open' ? 'selected' : ''}>Open</option>
          <option value="all" ${filter.status === 'all' ? 'selected' : ''}>All</option>
          <option value="done" ${filter.status === 'done' ? 'selected' : ''}>Done</option>
        </select>
        <select name="priority" class="select">
          <option value="all" ${filter.priority === 'all' ? 'selected' : ''}>All Priorities</option>
          <option value="high" ${filter.priority === 'high' ? 'selected' : ''}>High</option>
          <option value="medium" ${filter.priority === 'medium' ? 'selected' : ''}>Medium</option>
          <option value="low" ${filter.priority === 'low' ? 'selected' : ''}>Low</option>
        </select>
      </div>
      <input
        type="search"
        name="q"
        value="${escapeHtml(filter.q)}"
        class="input"
        style="max-width: 280px; width: 100%;"
        placeholder="Search to-dos..."
      />
    </form>

    <!-- List Region -->
    <div id="todo-list-region">
      ${renderTodoList(todos, filter)}
    </div>

    <!-- Edit Modal -->
    <div class="modal-backdrop" x-show="editOpen" style="display: none;" @keydown.escape.window="closeEdit()">
      <div class="modal-card" @click.stop>
        <div class="modal-header">
          <h3 class="modal-title">Edit To-Do</h3>
          <button type="button" class="btn btn-ghost btn-sm" @click="closeEdit()">${icon('close', 14)}</button>
        </div>
        <form
          x-bind:hx-put="'/api/todos/' + editItem.id"
          hx-target="#todo-list-region"
          hx-swap="innerHTML"
          hx-include="#todo-filter-form"
          @submit="setTimeout(() => closeEdit(), 60)"
          x-effect="if (editOpen && window.htmx) htmx.process($el)"
        >
          <div class="form-group">
            <label class="form-label">Title</label>
            <input type="text" name="title" class="input" x-model="editItem.title" required />
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Priority</label>
              <select name="priority" class="select" x-model="editItem.priority">
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">Due Date</label>
              <input type="date" name="due_date" class="input" x-model="editItem.due_date" />
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Git Issue / PR URL</label>
            <input type="url" name="gitlab_url" class="input" x-model="editItem.gitlab_url" placeholder="https://..." />
          </div>
          <div class="flex items-center justify-between mt-md">
            <button type="button" class="btn btn-ghost" @click="closeEdit()">Cancel</button>
            <button type="submit" class="btn btn-primary">Save Changes</button>
          </div>
        </form>
      </div>
    </div>
  </div>`;
}
