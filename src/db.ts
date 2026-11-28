import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

export type TodoPriority = 'low' | 'medium' | 'high';

export interface TodoItem {
  id: number;
  title: string;
  is_done: number;
  priority: TodoPriority;
  due_date: string | null;
  gitlab_url: string | null;
  created_at: string;
}

export interface CreateTodoInput {
  title: string;
  priority?: TodoPriority;
  due_date?: string | null;
  gitlab_url?: string | null;
}

export interface UpdateTodoInput {
  title?: string;
  is_done?: number;
  priority?: TodoPriority;
  due_date?: string | null;
  gitlab_url?: string | null;
}

export interface CalendarEvent {
  id: number;
  title: string;
  start_at: string;
  end_at: string | null;
  all_day: number;
  description: string | null;
  color: string;
  created_at: string;
}

export interface CreateCalendarEventInput {
  title: string;
  start_at: string;
  end_at?: string | null;
  all_day?: boolean;
  description?: string | null;
  color?: string;
}

export interface UpdateCalendarEventInput {
  title?: string;
  start_at?: string;
  end_at?: string | null;
  all_day?: boolean;
  description?: string | null;
  color?: string;
}

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const NOTES_DIR = path.join(DATA_DIR, 'notes');
export const DB_PATH = path.join(DATA_DIR, 'workspace.db');

let dbInstance: DatabaseSync | null = null;

export function ensureDataDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(NOTES_DIR, { recursive: true });
}

export function initDb(dbPath: string = DB_PATH): DatabaseSync {
  if (dbInstance) return dbInstance;

  ensureDataDirs();
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS tbl_todos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      is_done INTEGER NOT NULL DEFAULT 0,
      priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
      due_date TEXT NULL,
      gitlab_url TEXT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS tbl_calendar_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      start_at TEXT NOT NULL,
      end_at TEXT NULL,
      all_day INTEGER NOT NULL DEFAULT 0,
      description TEXT NULL,
      color TEXT DEFAULT '#6366f1',
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_todos_status_priority ON tbl_todos (is_done, priority, due_date);
    CREATE INDEX IF NOT EXISTS idx_calendar_start ON tbl_calendar_events (start_at);
  `);

  dbInstance = db;
  return db;
}

export function getDb(): DatabaseSync {
  return dbInstance ?? initDb();
}

// ============================================================================
// tbl_todos queries
// ============================================================================

export function listTodos(filter?: {
  status?: 'all' | 'open' | 'done';
  priority?: 'all' | TodoPriority;
  q?: string;
}): TodoItem[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: SQLInputValue[] = [];

  if (filter?.status === 'open') {
    clauses.push('is_done = 0');
  } else if (filter?.status === 'done') {
    clauses.push('is_done = 1');
  }

  if (filter?.priority && filter.priority !== 'all') {
    clauses.push('priority = ?');
    params.push(filter.priority);
  }

  if (filter?.q && filter.q.trim()) {
    clauses.push('title LIKE ?');
    params.push(`%${filter.q.trim()}%`);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const sql = `
    SELECT id, title, is_done, priority, due_date, gitlab_url, created_at
    FROM tbl_todos
    ${where}
    ORDER BY
      is_done ASC,
      CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END ASC,
      CASE WHEN due_date IS NULL OR due_date = '' THEN 1 ELSE 0 END ASC,
      due_date ASC,
      id DESC
  `;
  return db.prepare(sql).all(...params) as unknown as TodoItem[];
}

export function getTodoById(id: number): TodoItem | undefined {
  const db = getDb();
  return db
    .prepare('SELECT id, title, is_done, priority, due_date, gitlab_url, created_at FROM tbl_todos WHERE id = ?')
    .get(id) as unknown as TodoItem | undefined;
}

export function countOpenTodos(): number {
  const db = getDb();
  const row = db.prepare('SELECT COUNT(*) as cnt FROM tbl_todos WHERE is_done = 0').get() as unknown as { cnt: number } | undefined;
  return Number(row?.cnt ?? 0);
}

export function createTodo(input: CreateTodoInput): TodoItem {
  const db = getDb();
  const title = input.title.trim();
  const priority: TodoPriority =
    input.priority === 'low' || input.priority === 'high' ? input.priority : 'medium';
  const dueDate = input.due_date?.trim() || null;
  const gitlabUrl = input.gitlab_url?.trim() || null;

  const info = db
    .prepare(
      'INSERT INTO tbl_todos (title, priority, due_date, gitlab_url) VALUES (?, ?, ?, ?)',
    )
    .run(title, priority, dueDate, gitlabUrl);

  return getTodoById(Number(info.lastInsertRowid))!;
}

export function toggleTodo(id: number): TodoItem | undefined {
  const db = getDb();
  db.prepare('UPDATE tbl_todos SET is_done = CASE WHEN is_done = 0 THEN 1 ELSE 0 END WHERE id = ?').run(id);
  return getTodoById(id);
}

export function updateTodo(id: number, input: UpdateTodoInput): TodoItem | undefined {
  const existing = getTodoById(id);
  if (!existing) return undefined;

  const title = input.title !== undefined ? input.title.trim() : existing.title;
  const isDone = input.is_done !== undefined ? (input.is_done ? 1 : 0) : existing.is_done;
  const priority: TodoPriority =
    input.priority === 'low' || input.priority === 'medium' || input.priority === 'high'
      ? input.priority
      : existing.priority;
  const dueDate = input.due_date !== undefined ? input.due_date?.trim() || null : existing.due_date;
  const gitlabUrl = input.gitlab_url !== undefined ? input.gitlab_url?.trim() || null : existing.gitlab_url;

  getDb()
    .prepare(
      'UPDATE tbl_todos SET title = ?, is_done = ?, priority = ?, due_date = ?, gitlab_url = ? WHERE id = ?',
    )
    .run(title, isDone, priority, dueDate, gitlabUrl, id);

  return getTodoById(id);
}

export function deleteTodo(id: number): boolean {
  const info = getDb().prepare('DELETE FROM tbl_todos WHERE id = ?').run(id);
  return Number(info.changes) > 0;
}

// ============================================================================
// tbl_calendar_events queries
// ============================================================================

export function listCalendarEvents(range?: { start?: string; end?: string }): CalendarEvent[] {
  const db = getDb();
  const clauses: string[] = [];
  const params: SQLInputValue[] = [];

  if (range?.start) {
    clauses.push('(start_at >= ? OR (end_at IS NOT NULL AND end_at >= ?))');
    params.push(range.start, range.start);
  }
  if (range?.end) {
    clauses.push('start_at <= ?');
    params.push(range.end);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return db
    .prepare(
      `SELECT id, title, start_at, end_at, all_day, description, color, created_at
       FROM tbl_calendar_events
       ${where}
       ORDER BY start_at ASC, id ASC`,
    )
    .all(...params) as unknown as CalendarEvent[];
}

export function listUpcomingEvents(fromIso: string, limit = 15): CalendarEvent[] {
  const db = getDb();
  return db
    .prepare(
      `SELECT id, title, start_at, end_at, all_day, description, color, created_at
       FROM tbl_calendar_events
       WHERE start_at >= ? OR (end_at IS NOT NULL AND end_at >= ?)
       ORDER BY start_at ASC, id ASC
       LIMIT ?`,
    )
    .all(fromIso, fromIso, limit) as unknown as CalendarEvent[];
}

export function getCalendarEventById(id: number): CalendarEvent | undefined {
  return getDb()
    .prepare(
      'SELECT id, title, start_at, end_at, all_day, description, color, created_at FROM tbl_calendar_events WHERE id = ?',
    )
    .get(id) as unknown as CalendarEvent | undefined;
}

export function createCalendarEvent(input: CreateCalendarEventInput): CalendarEvent {
  const title = input.title.trim();
  const startAt = input.start_at.trim();
  const endAt = input.end_at?.trim() || null;
  const allDay = input.all_day ? 1 : 0;
  const description = input.description?.trim() || null;
  const color = /^#[0-9a-fA-F]{6}$/.test(input.color ?? '') ? input.color! : '#6366f1';

  const info = getDb()
    .prepare(
      `INSERT INTO tbl_calendar_events (title, start_at, end_at, all_day, description, color)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(title, startAt, endAt, allDay, description, color);

  return getCalendarEventById(Number(info.lastInsertRowid))!;
}

export function updateCalendarEvent(id: number, input: UpdateCalendarEventInput): CalendarEvent | undefined {
  const existing = getCalendarEventById(id);
  if (!existing) return undefined;

  const title = input.title !== undefined ? input.title.trim() : existing.title;
  const startAt = input.start_at !== undefined ? input.start_at.trim() : existing.start_at;
  const endAt = input.end_at !== undefined ? input.end_at?.trim() || null : existing.end_at;
  const allDay = input.all_day !== undefined ? (input.all_day ? 1 : 0) : existing.all_day;
  const description = input.description !== undefined ? input.description?.trim() || null : existing.description;
  const color =
    input.color !== undefined && /^#[0-9a-fA-F]{6}$/.test(input.color) ? input.color : existing.color;

  getDb()
    .prepare(
      `UPDATE tbl_calendar_events
       SET title = ?, start_at = ?, end_at = ?, all_day = ?, description = ?, color = ?
       WHERE id = ?`,
    )
    .run(title, startAt, endAt, allDay, description, color, id);

  return getCalendarEventById(id);
}

export function deleteCalendarEvent(id: number): boolean {
  const info = getDb().prepare('DELETE FROM tbl_calendar_events WHERE id = ?').run(id);
  return Number(info.changes) > 0;
}
