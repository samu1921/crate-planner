import { ApiError } from '../errors.js';

export interface HtmlFile {
  /** Bare file name; the HTML references it exactly like this */
  name: string;
  contentType: string;
  data: Buffer;
}

const TIMEOUT_MS = 20_000;

/** A4 without margins: the template pads the page itself, so what you see in the screenshot is what prints. */
const A4_FIELDS: Record<string, string> = {
  paperWidth: '210mm',
  paperHeight: '297mm',
  marginTop: '0',
  marginBottom: '0',
  marginLeft: '0',
  marginRight: '0',
  printBackground: 'true',
  preferCssPageSize: 'true',
};

/** PNG preview viewport: A4 at 96 dpi */
const SCREENSHOT_FIELDS: Record<string, string> = { width: '794', height: '1123', format: 'png', clip: 'false' };

async function post(gotenbergUrl: string, route: string, fields: Record<string, string>, html: string, files: readonly HtmlFile[]): Promise<Buffer> {
  const form = new FormData();
  form.append('files', new Blob([html], { type: 'text/html' }), 'index.html');
  for (const file of files) form.append('files', new Blob([new Uint8Array(file.data)], { type: file.contentType }), file.name);
  for (const [name, value] of Object.entries(fields)) form.append(name, value);

  let response: Response;
  try {
    response = await fetch(`${gotenbergUrl.replace(/\/+$/, '')}${route}`, { method: 'POST', body: form, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    throw new ApiError(502, 'pdfRendererUnavailable', { reason: error instanceof Error ? error.name : 'unknown' });
  }
  if (!response.ok) throw new ApiError(502, 'pdfRendererUnavailable', { status: response.status });
  return Buffer.from(await response.arrayBuffer());
}

/** HTML (+ attached assets) → one A4 PDF through Gotenberg's Chromium route. */
export const htmlToPdf = (gotenbergUrl: string, html: string, files: readonly HtmlFile[] = []) =>
  post(gotenbergUrl, '/forms/chromium/convert/html', A4_FIELDS, html, files);

/** HTML → PNG, for design review (not used by the app). */
export const htmlToPng = (gotenbergUrl: string, html: string, files: readonly HtmlFile[] = []) =>
  post(gotenbergUrl, '/forms/chromium/screenshot/html', SCREENSHOT_FIELDS, html, files);
