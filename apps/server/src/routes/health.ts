import type { RouteModule } from './deps.js';

const PDF_CHECK_TIMEOUT_MS = 2000;

/** The PDF renderer is optional for everything except PDFs, so its absence degrades `pdf` but not the status. */
async function gotenbergReachable(gotenbergUrl: string): Promise<boolean> {
  try {
    const response = await fetch(`${gotenbergUrl}/health`, { signal: AbortSignal.timeout(PDF_CHECK_TIMEOUT_MS) });
    return response.ok;
  } catch {
    return false;
  }
}

export const healthRoutes: RouteModule = async (app, { pingDb, gotenbergUrl }) => {
  // Polled by the Docker health check every few seconds, so kept out of the info log.
  app.get('/api/health', { logLevel: 'warn' }, async (_request, reply) => {
    const [dbOk, pdfOk] = await Promise.all([pingDb(), gotenbergReachable(gotenbergUrl)]);
    return reply.code(dbOk ? 200 : 503).send({
      status: dbOk ? 'ok' : 'degraded',
      db: dbOk ? 'ok' : 'unreachable',
      pdf: pdfOk ? 'ok' : 'unavailable',
    });
  });
};
