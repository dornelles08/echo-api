import { fromNodeHeaders } from "better-auth/node";
import type { FastifyInstance } from "fastify";

import { auth } from "../../auth/better-auth";
import { env } from "../../env";

const AUTH_MOUNT = "/api/auth";

/**
 * Reescreve o pathname da requisição para o handler do BetterAuth quando o
 * `BETTER_AUTH_URL` público tem path (ex.: homelab sob subpath:
 * `https://homelab…/echo/api/auth`). Nesse caso o router interno do BetterAuth
 * espera o caminho completo (`/echo/api/auth/*`), mas o proxy reverso já
 * removeu o `/echo` antes de entregar a requisição aqui (`/api/auth/*`).
 * Com `BETTER_AUTH_URL` de origem pura (dev local), nada muda.
 */
export function toBetterAuthUrl(
  requestUrl: string,
  host: string | undefined,
  betterAuthUrl: string | undefined,
): string {
  const url = new URL(requestUrl, `http://${host ?? "localhost"}`);

  if (!betterAuthUrl) return url.toString();

  let externalPath: string;
  try {
    externalPath = new URL(betterAuthUrl).pathname.replace(/\/+$/, "");
  } catch {
    return url.toString();
  }

  if (!externalPath || externalPath === "/") return url.toString();

  if (url.pathname === AUTH_MOUNT || url.pathname.startsWith(`${AUTH_MOUNT}/`)) {
    url.pathname = externalPath + url.pathname.slice(AUTH_MOUNT.length);
  }

  return url.toString();
}

export async function authRoutes(app: FastifyInstance) {
  app.route({
    method: ["GET", "POST"],
    url: "/auth/*",
    async handler(request, reply) {
      try {
        const url = new URL(
          toBetterAuthUrl(request.url, request.headers.host, env.BETTER_AUTH_URL),
        );

        const headers = fromNodeHeaders(request.headers);

        const req = new Request(url.toString(), {
          method: request.method,
          headers,
          ...(request.body ? { body: JSON.stringify(request.body) } : {}),
        });

        const response = await auth.handler(req);

        reply.status(response.status);
        response.headers.forEach((value, key) => {
          reply.header(key, value);
        });

        const text = response.body ? await response.text() : null;
        return reply.send(text);
      } catch (error) {
        request.log.error(error);
        return reply.status(500).send({
          statusCode: 500,
          error: "AUTH_FAILURE",
          message: "Internal authentication error",
        });
      }
    },
  });
}
