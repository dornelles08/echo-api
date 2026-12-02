import { buildApp } from "./app";
import { env } from "./infra/env";
import { registerBillingReconciliationJob } from "./infra/jobs/billing-reconciliation.job";
import { registerBillingToleranceJob } from "./infra/jobs/billing-tolerance.job";
import { registerCleanupExpiredFilesJob } from "./infra/jobs/cleanup-expired-files.job";

const app = await buildApp();

registerCleanupExpiredFilesJob(app.log);
registerBillingToleranceJob(app.log);
registerBillingReconciliationJob(app.log);

try {
  await app.listen({ host: "0.0.0.0", port: env.PORT });
  app.log.info(`HTTP server running on port ${env.PORT}`);
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
