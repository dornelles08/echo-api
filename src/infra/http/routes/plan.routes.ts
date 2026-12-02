import type { FastifyInstance } from "fastify";

import { fetchPlans } from "../controllers/plan/fetch-plans.controller";
import { verifySession } from "../middlewares/verify-session";

export async function planRoutes(app: FastifyInstance) {
  app.get("/", { onRequest: [verifySession] }, fetchPlans);
}
