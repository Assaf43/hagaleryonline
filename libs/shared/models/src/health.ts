/** Response of GET /api/health. */
export interface HealthStatus {
  status: 'ok' | 'error';
  db: 'up' | 'down';
  /** The running build's git sha (`APP_VERSION`), on staging only (`APP_ENV=staging`). */
  release?: string;
}
