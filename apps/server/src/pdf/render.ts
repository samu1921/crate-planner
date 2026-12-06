import { createHash, randomBytes } from 'node:crypto';
import { lt } from 'drizzle-orm';
import type { Locale } from '@crate-planner/domain';
import type { Actor } from '../auth/context.js';
import type { Db } from '../db/client.js';
import { renderedDocuments } from '../db/schema.js';
import { translator } from '../i18n.js';
import { writeAudit } from '../services/audit.js';
import { htmlToPdf, type HtmlFile } from './gotenberg.js';
import { loadOrderPdf } from './data.js';
import { renderOrderHtml } from './template.js';

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** ASCII-only slug for file names: "Weihnachtsfeier 2026" → "Weihnachtsfeier-2026", "Größe" → "Groesse". */
export function slugify(value: string): string {
  return value
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Renders the edition's order PDF (club-scoped) through Gotenberg. */
export async function renderOrderPdf(
  deps: { db: Db; gotenbergUrl: string },
  actor: Actor,
  editionId: string,
  locale: Locale,
): Promise<{ pdf: Buffer; filename: string }> {
  const { model, logo } = await loadOrderPdf(deps.db, actor.clubId, editionId);
  const t = translator(locale);
  const html = renderOrderHtml(model, t, locale, { logoFileName: logo?.fileName ?? null });
  const files: HtmlFile[] = logo ? [{ name: logo.fileName, contentType: logo.contentType, data: logo.data }] : [];
  const pdf = await htmlToPdf(deps.gotenbergUrl, html, files);
  const name = slugify(`${model.event.name} ${model.event.year}`) || String(model.event.year);
  return { pdf, filename: `${slugify(t('pdf.filename', { name })) || 'order'}.pdf` };
}

/**
 * Keeps the rendered bytes behind a random link. Only the token's SHA-256 is stored, so a database leak does not
 * hand out working links.
 */
export async function storeDocumentLink(
  deps: { db: Db; publicUrl: string },
  actor: Actor,
  editionId: string,
  locale: Locale,
  rendered: { pdf: Buffer; filename: string },
  ttlMinutes: number,
): Promise<{ url: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);
  await deps.db.transaction(async (tx) => {
    await tx.insert(renderedDocuments).values({
      id: hashToken(token),
      clubId: actor.clubId,
      editionId,
      locale,
      filename: rendered.filename,
      pdf: rendered.pdf,
      expiresAt,
      createdBy: actor.userId,
    });
    await writeAudit(tx, actor, 'pdf.link', editionId, { locale, filename: rendered.filename, expiresAt: expiresAt.toISOString() });
  });
  return { url: `${deps.publicUrl.replace(/\/+$/, '')}/api/documents/${token}`, expiresAt };
}

/** Deletes expired documents; returns how many. */
export async function purgeExpiredDocuments(db: Db, now: Date = new Date()): Promise<number> {
  const deleted = await db.delete(renderedDocuments).where(lt(renderedDocuments.expiresAt, now)).returning({ id: renderedDocuments.id });
  return deleted.length;
}
