import fs from 'node:fs';
import path from 'node:path';
import matter from 'gray-matter';
import { ensureDataDirs, NOTES_DIR } from '../db.js';

export interface NoteSummary {
  slug: string;
  title: string;
  tags: string[];
  updatedAt: string;
  excerpt: string;
}

export interface NoteDetail extends NoteSummary {
  content: string;
  rawFile: string;
}

function slugify(input: string): string {
  const cleaned = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned || `note-${Date.now()}`;
}

function resolveNotePath(slug: string): string | null {
  if (!/^[a-zA-Z0-9_-]+$/.test(slug)) {
    return null;
  }
  ensureDataDirs();
  const full = path.resolve(NOTES_DIR, `${slug}.md`);
  if (!full.startsWith(NOTES_DIR + path.sep)) {
    return null;
  }
  return full;
}

function normalizeTags(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((t) => String(t).trim())
      .filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
  }
  return [];
}

function parseNoteFile(slug: string, filePath: string): NoteDetail {
  const rawFile = fs.readFileSync(filePath, 'utf-8');
  const stat = fs.statSync(filePath);
  const parsed = matter(rawFile);
  const data = parsed.data as Record<string, unknown>;

  const title = typeof data.title === 'string' && data.title.trim() ? data.title.trim() : slug;
  const tags = normalizeTags(data.tags);
  const updatedAt =
    typeof data.updated_at === 'string' && data.updated_at.trim()
      ? data.updated_at.trim()
      : stat.mtime.toISOString();

  const excerpt = parsed.content
    .replace(/[#>*`_\-\[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);

  return {
    slug,
    title,
    tags,
    updatedAt,
    excerpt,
    content: parsed.content.replace(/^\r?\n/, ''),
    rawFile,
  };
}

export function listNotes(filter?: { q?: string; tag?: string }): NoteSummary[] {
  ensureDataDirs();
  const files = fs.readdirSync(NOTES_DIR).filter((f) => f.endsWith('.md'));
  const notes: NoteSummary[] = [];

  for (const file of files) {
    const slug = file.slice(0, -3);
    const full = resolveNotePath(slug);
    if (!full) continue;
    try {
      const detail = parseNoteFile(slug, full);
      notes.push({
        slug: detail.slug,
        title: detail.title,
        tags: detail.tags,
        updatedAt: detail.updatedAt,
        excerpt: detail.excerpt,
      });
    } catch {
      // Skip unreadable file
    }
  }

  let filtered = notes;
  if (filter?.tag && filter.tag.trim()) {
    const wanted = filter.tag.trim().toLowerCase();
    filtered = filtered.filter((n) => n.tags.some((t) => t.toLowerCase() === wanted));
  }
  if (filter?.q && filter.q.trim()) {
    const q = filter.q.trim().toLowerCase();
    filtered = filtered.filter(
      (n) =>
        n.title.toLowerCase().includes(q) ||
        n.tags.some((t) => t.toLowerCase().includes(q)) ||
        n.excerpt.toLowerCase().includes(q),
    );
  }

  filtered.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return filtered;
}

export function listAllNoteTags(): string[] {
  const notes = listNotes();
  const tags = new Set<string>();
  for (const n of notes) {
    for (const t of n.tags) {
      tags.add(t);
    }
  }
  return Array.from(tags).sort((a, b) => a.localeCompare(b));
}

export function getNote(slug: string): NoteDetail | null {
  const full = resolveNotePath(slug);
  if (!full || !fs.existsSync(full)) return null;
  return parseNoteFile(slug, full);
}

export function createNote(input: { title: string; tags?: string[] | string; content?: string }): NoteDetail {
  ensureDataDirs();
  const title = input.title.trim() || 'Untitled Note';
  const baseSlug = slugify(title);
  let slug = baseSlug;
  let counter = 1;
  while (fs.existsSync(path.join(NOTES_DIR, `${slug}.md`))) {
    slug = `${baseSlug}-${counter++}`;
  }
  return saveNote(slug, {
    title,
    tags: input.tags ?? [],
    content: input.content ?? '',
  })!;
}

export function saveNote(
  slug: string,
  input: { title: string; tags?: string[] | string; content: string },
): NoteDetail | null {
  const full = resolveNotePath(slug);
  if (!full) return null;

  const title = input.title.trim() || slug;
  const tags = normalizeTags(input.tags);
  const updatedAt = new Date().toISOString();

  const fileContents = matter.stringify(input.content, {
    title,
    tags,
    updated_at: updatedAt,
  });

  fs.writeFileSync(full, fileContents, 'utf-8');
  return parseNoteFile(slug, full);
}

export function deleteNote(slug: string): boolean {
  const full = resolveNotePath(slug);
  if (!full || !fs.existsSync(full)) return false;
  fs.unlinkSync(full);
  return true;
}
