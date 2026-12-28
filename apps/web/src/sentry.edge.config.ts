import * as Sentry from '@sentry/nextjs'
import { MONITORING_SCRUBBERS } from '@beaconhs/safeops-brand/monitoring'
import { NO_PII_DATA_COLLECTION } from './sentry-data-collection'

const dsn = process.env.SENTRY_DSN

Sentry.init({
  dsn,
  enabled: Boolean(dsn),
  environment: process.env.SENTRY_ENVIRONMENT ?? process.env.NODE_ENV,
  release: process.env.APP_VERSION,
  dataCollection: NO_PII_DATA_COLLECTION,
  ...MONITORING_SCRUBBERS,
  tracesSampleRate: 0.02,
})
