import type { CalendarEvent } from '../../db.js';
import { escapeHtml } from '../html.js';
import { icon } from '../icons.js';

const COLOR_SWATCHES = ['#6366f1', '#22c55e', '#f59e0b', '#ef4444', '#06b6d4', '#ec4899', '#8b5cf6'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatEventTime(ev: CalendarEvent): string {
  if (ev.all_day) return 'All day';
  const time = ev.start_at.slice(11, 16);
  const endTime = ev.end_at ? ev.end_at.slice(11, 16) : '';
  return endTime ? `${time}–${endTime}` : time || '';
}

export function renderCalendarContent(opts: {
  year: number;
  month: number; // 1-12
  monthEvents: CalendarEvent[];
  upcomingEvents: CalendarEvent[];
}): string {
  const { year, month, monthEvents, upcomingEvents } = opts;
  const firstDay = new Date(year, month - 1, 1);
  const startDow = firstDay.getDay();
  const daysInMonth = new Date(year, month, 0).getDate();

  const prevDate = new Date(year, month - 2, 1);
  const nextDate = new Date(year, month, 1);
  const prevParam = `${prevDate.getFullYear()}-${pad2(prevDate.getMonth() + 1)}`;
  const nextParam = `${nextDate.getFullYear()}-${pad2(nextDate.getMonth() + 1)}`;
  const todayIso = new Date().toISOString().slice(0, 10);
  const currentMonthParam = `${year}-${pad2(month)}`;

  // Group events by YYYY-MM-DD start date
  const eventsByDay = new Map<string, CalendarEvent[]>();
  for (const ev of monthEvents) {
    const dayKey = ev.start_at.slice(0, 10);
    const list = eventsByDay.get(dayKey) ?? [];
    list.push(ev);
    eventsByDay.set(dayKey, list);
  }

  const totalCells = Math.ceil((startDow + daysInMonth) / 7) * 7;
  const cellsHtml: string[] = [];

  for (let i = 0; i < totalCells; i++) {
    const dayOffset = i - startDow + 1;
    const cellDate = new Date(year, month - 1, dayOffset);
    const iso = `${cellDate.getFullYear()}-${pad2(cellDate.getMonth() + 1)}-${pad2(cellDate.getDate())}`;
    const isOutside = cellDate.getMonth() !== month - 1;
    const isToday = iso === todayIso;
    const dayEvents = eventsByDay.get(iso) ?? [];

    const chips = dayEvents
      .map((ev) => {
        const payload = JSON.stringify({
          id: ev.id,
          title: ev.title,
          start_at: ev.start_at.slice(0, 16),
          end_at: ev.end_at ? ev.end_at.slice(0, 16) : '',
          all_day: Boolean(ev.all_day),
          description: ev.description || '',
          color: ev.color || '#6366f1',
        }).replace(/'/g, '&#39;');
        const label = ev.all_day ? ev.title : `${ev.start_at.slice(11, 16)} ${ev.title}`;
        return `<button
          type="button"
          class="event-chip"
          style="background: ${escapeHtml(ev.color || '#6366f1')};"
          @click.stop='openEdit(${payload})'
          title="${escapeHtml(ev.title)}"
        >${escapeHtml(label)}</button>`;
      })
      .join('');

    cellsHtml.push(`<div
      class="calendar-day ${isOutside ? 'outside' : ''} ${isToday ? 'today' : ''}"
      @click="openNew('${iso}')"
    >
      <span class="calendar-day-num">${cellDate.getDate()}</span>
      ${chips}
    </div>`);
  }

  const upcomingHtml =
    upcomingEvents.length === 0
      ? `<p class="text-sm muted">No upcoming events scheduled.</p>`
      : upcomingEvents
          .map((ev) => {
            const payload = JSON.stringify({
              id: ev.id,
              title: ev.title,
              start_at: ev.start_at.slice(0, 16),
              end_at: ev.end_at ? ev.end_at.slice(0, 16) : '',
              all_day: Boolean(ev.all_day),
              description: ev.description || '',
              color: ev.color || '#6366f1',
            }).replace(/'/g, '&#39;');
            return `<div
              style="padding: 0.65rem 0.7rem; border: 1px solid var(--border); border-left: 3px solid ${escapeHtml(ev.color || '#6366f1')}; border-radius: 6px; margin-bottom: 0.55rem; cursor: pointer; background: var(--bg-base);"
              @click='openEdit(${payload})'
            >
              <div style="font-weight: 600; font-size: 0.88rem;">${escapeHtml(ev.title)}</div>
              <div class="text-xs mono muted">${escapeHtml(ev.start_at.slice(0, 10))} &middot; ${escapeHtml(formatEventTime(ev))}</div>
              ${ev.description ? `<div class="text-xs muted" style="margin-top: 0.2rem;">${escapeHtml(ev.description)}</div>` : ''}
            </div>`;
          })
          .join('');

  return `<div
    id="calendar-region"
    x-data="{
      modalOpen: false,
      isEdit: false,
      form: { id: null, title: '', start_at: '', end_at: '', all_day: false, description: '', color: '#6366f1' },
      openNew(dateIso) {
        const day = dateIso || '${todayIso}';
        this.isEdit = false;
        this.form = {
          id: null,
          title: '',
          start_at: day + 'T09:00',
          end_at: day + 'T10:00',
          all_day: false,
          description: '',
          color: '#6366f1'
        };
        this.modalOpen = true;
      },
      openEdit(ev) {
        this.isEdit = true;
        this.form = { ...ev };
        this.modalOpen = true;
      },
      closeModal() {
        this.modalOpen = false;
      }
    }"
  >
    <div class="calendar-layout">
      <div class="card">
        <div class="card-header" style="flex-wrap: wrap;">
          <div class="flex items-center gap-sm">
            <a href="/calendar?month=${prevParam}" class="btn btn-sm">&larr;</a>
            <h2 class="card-title" style="min-width: 170px; text-align: center;">${MONTH_NAMES[month - 1]} ${year}</h2>
            <a href="/calendar?month=${nextParam}" class="btn btn-sm">&rarr;</a>
            <a href="/calendar" class="btn btn-ghost btn-sm">Today</a>
          </div>
          <button type="button" class="btn btn-primary btn-sm" @click="openNew('${todayIso}')">+ New Event</button>
        </div>

        <div class="calendar-grid">
          ${WEEKDAYS.map((w) => `<div class="calendar-weekday">${w}</div>`).join('')}
          ${cellsHtml.join('')}
        </div>
      </div>

      <aside class="card">
        <h3 class="card-title" style="margin-bottom: 0.85rem;">Upcoming Agenda</h3>
        ${upcomingHtml}
      </aside>
    </div>

    <!-- Event Modal -->
    <div class="modal-backdrop" x-show="modalOpen" style="display: none;" @keydown.escape.window="closeModal()">
      <div class="modal-card" @click.stop>
        <div class="modal-header">
          <h3 class="modal-title" x-text="isEdit ? 'Edit Event' : 'New Calendar Event'"></h3>
          <button type="button" class="btn btn-ghost btn-sm" @click="closeModal()">${icon('close', 14)}</button>
        </div>

        <form
          x-bind:action="isEdit ? ('/api/calendar/' + form.id + '?month=${currentMonthParam}') : '/api/calendar?month=${currentMonthParam}'"
          method="post"
          x-bind:hx-post="isEdit ? null : '/api/calendar?month=${currentMonthParam}'"
          x-bind:hx-put="isEdit ? ('/api/calendar/' + form.id + '?month=${currentMonthParam}') : null"
          hx-target="#calendar-region"
          hx-swap="outerHTML"
          x-effect="if (modalOpen && window.htmx) htmx.process($el)"
        >
          <div class="form-group">
            <label class="form-label">Event Title</label>
            <input type="text" name="title" class="input" x-model="form.title" required placeholder="Sprint Review, Release Window..." />
          </div>

          <label class="flex items-center gap-sm text-sm muted" style="cursor: pointer; margin-bottom: 0.75rem;">
            <input type="checkbox" name="all_day" value="1" x-model="form.all_day" />
            <span>All-day event</span>
          </label>

          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Start</label>
              <input type="datetime-local" name="start_at" class="input" x-model="form.start_at" required />
            </div>
            <div class="form-group">
              <label class="form-label">End (optional)</label>
              <input type="datetime-local" name="end_at" class="input" x-model="form.end_at" />
            </div>
          </div>

          <div class="form-group">
            <label class="form-label">Color</label>
            <div class="flex items-center gap-sm">
              ${COLOR_SWATCHES.map(
                (hex) => `<button
                  type="button"
                  style="width: 24px; height: 24px; border-radius: 50%; background: ${hex}; border: 2px solid transparent; cursor: pointer;"
                  :style="form.color === '${hex}' ? 'border-color: var(--text-primary); transform: scale(1.12);' : ''"
                  @click="form.color = '${hex}'"
                ></button>`,
              ).join('')}
              <input type="hidden" name="color" :value="form.color" />
            </div>
          </div>

          <div class="form-group">
            <label class="form-label">Description</label>
            <textarea name="description" class="textarea" rows="3" x-model="form.description" placeholder="Optional notes or meeting link..."></textarea>
          </div>

          <div class="flex items-center justify-between mt-md">
            <div>
              <button
                type="button"
                class="btn btn-danger btn-sm"
                x-show="isEdit"
                x-bind:hx-delete="'/api/calendar/' + form.id + '?month=${currentMonthParam}'"
                hx-target="#calendar-region"
                hx-swap="outerHTML"
                hx-confirm="Delete this calendar event?"
                x-effect="if (modalOpen && window.htmx) htmx.process($el)"
              >
                Delete
              </button>
            </div>
            <div class="flex gap-sm">
              <button type="button" class="btn btn-ghost" @click="closeModal()">Cancel</button>
              <button type="submit" class="btn btn-primary" x-text="isEdit ? 'Save Event' : 'Create Event'"></button>
            </div>
          </div>
        </form>
      </div>
    </div>
  </div>`;
}
