import type { NoteDetail, NoteSummary } from '../../services/notes.js';
import { escapeHtml, formatRelativeDate, renderMarkdown } from '../html.js';

export function renderNoteListItems(notes: NoteSummary[], activeSlug?: string): string {
  if (notes.length === 0) {
    return `<div class="text-sm muted" style="padding: 1rem 0.25rem; text-align: center;">
      No notes found. Click <strong>+ New Note</strong> to create one in <code>./data/notes/</code>.
    </div>`;
  }

  return notes
    .map((n) => {
      const isActive = n.slug === activeSlug;
      const tagsHtml = n.tags
        .slice(0, 3)
        .map((t) => `<span class="badge badge-rose" style="font-size: 0.68rem;">#${escapeHtml(t)}</span>`)
        .join(' ');
      return `<button
        type="button"
        class="note-list-item ${isActive ? 'active' : ''}"
        hx-get="/api/notes/${encodeURIComponent(n.slug)}"
        hx-target="#note-editor-pane"
        hx-swap="innerHTML"
        hx-push-url="/notes?slug=${encodeURIComponent(n.slug)}"
      >
        <div style="font-weight: 600; font-size: 0.9rem; margin-bottom: 0.15rem;">${escapeHtml(n.title)}</div>
        <div class="text-xs muted" style="margin-bottom: 0.3rem;">${escapeHtml(formatRelativeDate(n.updatedAt))} &middot; <span class="mono">${escapeHtml(n.slug)}.md</span></div>
        ${tagsHtml ? `<div class="flex gap-sm" style="flex-wrap: wrap;">${tagsHtml}</div>` : ''}
      </button>`;
    })
    .join('\n');
}

export function renderNoteEditorPane(note: NoteDetail | null): string {
  if (!note) {
    return `<div class="empty-state" style="height: 100%; display: flex; flex-direction: column; justify-content: center;">
      <h3>Select or create a Markdown note</h3>
      <p>Notes are stored as plain <code>.md</code> files with YAML frontmatter inside <code>./data/notes/</code>.</p>
    </div>`;
  }

  const renderedPreview = renderMarkdown(note.content);

  return `<div
    class="card"
    x-data="{
      mode: 'split',
      dirty: false
    }"
  >
    <form
      hx-put="/api/notes/${encodeURIComponent(note.slug)}"
      hx-target="#note-editor-pane"
      hx-swap="innerHTML"
    >
      <div class="flex items-center justify-between gap-sm" style="margin-bottom: 0.85rem; flex-wrap: wrap;">
        <div class="text-xs mono muted">./data/notes/${escapeHtml(note.slug)}.md &middot; updated ${escapeHtml(formatRelativeDate(note.updatedAt))}</div>
        <div class="flex items-center gap-sm">
          <div class="flex" style="border: 1px solid var(--border); border-radius: var(--radius-sm); overflow: hidden;">
            <button type="button" class="btn btn-sm" style="border: none; border-radius: 0;" :class="mode === 'edit' ? 'btn-primary' : 'btn-ghost'" @click="mode = 'edit'">Raw</button>
            <button type="button" class="btn btn-sm" style="border: none; border-radius: 0;" :class="mode === 'split' ? 'btn-primary' : 'btn-ghost'" @click="mode = 'split'">Split</button>
            <button type="button" class="btn btn-sm" style="border: none; border-radius: 0;" :class="mode === 'preview' ? 'btn-primary' : 'btn-ghost'" @click="mode = 'preview'">Preview</button>
          </div>
          <button type="submit" class="btn btn-primary btn-sm">
            Save Note
          </button>
          <button
            type="button"
            class="btn btn-danger btn-sm"
            hx-delete="/api/notes/${encodeURIComponent(note.slug)}"
            hx-target="#note-editor-pane"
            hx-swap="innerHTML"
            hx-confirm="Permanently delete ${escapeHtml(note.slug)}.md?"
          >
            Delete
          </button>
        </div>
      </div>

      <div class="form-row" style="margin-bottom: 0.75rem;">
        <div style="flex: 2;">
          <input
            type="text"
            name="title"
            value="${escapeHtml(note.title)}"
            class="input full-width"
            placeholder="Note title"
            required
            @input="dirty = true"
          />
        </div>
        <div style="flex: 1.4;">
          <input
            type="text"
            name="tags"
            value="${escapeHtml(note.tags.join(', '))}"
            class="input full-width"
            placeholder="Tags (comma-separated, e.g. dev, ops)"
            @input="dirty = true"
          />
        </div>
      </div>

      <div :class="mode === 'split' ? 'notes-editor-split' : ''">
        <div x-show="mode === 'edit' || mode === 'split'">
          <textarea
            name="content"
            class="textarea"
            rows="20"
            placeholder="Write Markdown here..."
            @input="dirty = true"
            hx-post="/api/notes/preview"
            hx-trigger="keyup changed delay:350ms"
            hx-target="#note-live-preview"
            hx-swap="innerHTML"
          >${escapeHtml(note.content)}</textarea>
        </div>
        <div
          x-show="mode === 'preview' || mode === 'split'"
          id="note-live-preview"
          class="prose"
          style="background: var(--bg-base); border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 0.85rem 1rem; min-height: 360px; max-height: 540px; overflow: auto;"
        >
          ${renderedPreview || '<p class="muted">Preview will appear here...</p>'}
        </div>
      </div>
    </form>
  </div>`;
}

export function renderNotesPage(opts: {
  notes: NoteSummary[];
  allTags: string[];
  activeNote: NoteDetail | null;
  q: string;
  tag: string;
}): string {
  const tagChips = opts.allTags
    .map((t) => {
      const active = t.toLowerCase() === opts.tag.toLowerCase();
      return `<a
        href="/notes?tag=${active ? '' : encodeURIComponent(t)}${opts.q ? `&q=${encodeURIComponent(opts.q)}` : ''}"
        class="badge ${active ? 'badge-info' : 'badge-neutral'}"
      >#${escapeHtml(t)}</a>`;
    })
    .join(' ');

  return `<div class="notes-layout">
    <aside class="notes-sidebar">
      <form
        hx-post="/api/notes"
        hx-target="#note-editor-pane"
        hx-swap="innerHTML"
        class="flex gap-sm"
      >
        <input type="text" name="title" class="input" style="flex: 1; min-width: 0;" placeholder="New note title..." />
        <button type="submit" class="btn btn-primary btn-sm">+ New</button>
      </form>

      <input
        type="search"
        name="q"
        value="${escapeHtml(opts.q)}"
        class="input full-width"
        placeholder="Filter notes by title or tag..."
        hx-get="/api/notes/list?tag=${encodeURIComponent(opts.tag)}&active=${encodeURIComponent(opts.activeNote?.slug ?? '')}"
        hx-trigger="keyup changed delay:200ms, search"
        hx-target="#notes-list-container"
        hx-swap="innerHTML"
      />

      ${
        tagChips
          ? `<div class="flex gap-sm" style="flex-wrap: wrap;">
              ${opts.tag ? `<a href="/notes" class="badge badge-warning">Clear tag</a>` : ''}
              ${tagChips}
            </div>`
          : ''
      }

      <div id="notes-list-container" style="overflow-y: auto; flex: 1;">
        ${renderNoteListItems(opts.notes, opts.activeNote?.slug)}
      </div>
    </aside>

    <section id="note-editor-pane">
      ${renderNoteEditorPane(opts.activeNote)}
    </section>
  </div>`;
}
