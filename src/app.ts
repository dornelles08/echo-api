import fastifyCompress from "@fastify/compress";
import fastifyCookie from "@fastify/cookie";
import fastifyCors from "@fastify/cors";
import fastifyHelmet from "@fastify/helmet";
import multipart from "@fastify/multipart";
import fastifyRateLimit from "@fastify/rate-limit";
import * as Sentry from "@sentry/node";
import fastify, { type FastifyError } from "fastify";

import { corsOrigins, env, isCorsOriginAllowed } from "./infra/env";
import { handleError } from "./infra/http/error-handler";
import traceIdMiddleware from "./infra/http/middlewares/trace-id.middleware";
import { authRoutes } from "./infra/http/routes/auth.routes";
import { authLogoutRoutes } from "./infra/http/routes/auth-logout.route";
import { authProvidersRoutes } from "./infra/http/routes/auth-providers.route";
import { billingRoutes } from "./infra/http/routes/billing.routes";
import { fileRoutes } from "./infra/http/routes/file.routes";
import { mediaRoutes } from "./infra/http/routes/media.routes";
import { planRoutes } from "./infra/http/routes/plan.routes";
import { stripeWebhookRoutes } from "./infra/http/routes/stripe-webhook.route";
import { summaryTemplateRoutes } from "./infra/http/routes/summary-template.routes";
import { tagRoutes } from "./infra/http/routes/tag.routes";
import { userRoutes } from "./infra/http/routes/user.routes";
import { checkHealth } from "./infra/libs/health";
import { createLogger } from "./infra/libs/logger";
import { isSentryEnabled } from "./infra/libs/sentry";

export async function buildApp() {
  const app = fastify({
    loggerInstance: env.NODE_ENV !== "test" ? createLogger("echo-api") : undefined,
    // Atrás do nginx do homelab (única entrada em prod): honrar X-Forwarded-For
    // para o rate-limit por IP enxergar o cliente real, não o IP do proxy.
    // Seguro porque a porta 3333 não é publicada (compose prod usa `expose`).
    trustProxy: true,
  });

  if (isSentryEnabled) {
    Sentry.setupFastifyErrorHandler(app);
  }

  app.setErrorHandler<FastifyError>((error, request, reply) => {
    return handleError(error, request, reply);
  });

  await app.register(traceIdMiddleware);

  await app.register(multipart, {
    limits: {
      fileSize: 500 * 1024 * 1024,
    },
  });

  await app.register(fastifyCors, {
    origin:
      env.NODE_ENV === "dev"
        ? true
        : (origin, callback) => callback(null, isCorsOriginAllowed(origin, corsOrigins)),
    credentials: true,
    methods: ["GET", "HEAD", "PUT", "PATCH", "POST", "DELETE", "OPTIONS"],
    allowedHeaders: ["Authorization", "Content-Type", "X-Trace-ID"],
  });

  // Rate limiting global: 60 requisições por minuto por IP. Rotas de auth
  // podem receber um limite ainda mais rígido se necessário.
  await app.register(fastifyRateLimit, {
    max: 60,
    timeWindow: 60 * 1000,
    allowList: [], // em produção, considerar permitir IPs internos/proxies
  });

  await app.register(fastifyCompress, {
    threshold: 1024, // comprimir acima de 1 KB
  });

  await app.register(fastifyHelmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        connectSrc: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  });
  await app.register(fastifyCookie);

  await app.register(
    async (apiApp) => {
      await apiApp.register(fileRoutes, { prefix: "/files" });
      await apiApp.register(mediaRoutes, { prefix: "/medias" });
      await apiApp.register(userRoutes);
      await apiApp.register(authProvidersRoutes);
      await apiApp.register(authRoutes);
      await apiApp.register(authLogoutRoutes);
      await apiApp.register(tagRoutes, { prefix: "/tags" });
      await apiApp.register(summaryTemplateRoutes);
      await apiApp.register(planRoutes, { prefix: "/plans" });
      await apiApp.register(stripeWebhookRoutes);
      await apiApp.register(billingRoutes);

      apiApp.get("/health", async () => {
        const report = await checkHealth();
        return report;
      });
    },
    { prefix: "/api" },
  );

  return app;
}
