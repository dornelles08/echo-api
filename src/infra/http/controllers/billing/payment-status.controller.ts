import type { FastifyReply, FastifyRequest } from "fastify";

import { makePaymentStatusUseCase } from "../../../factories/billing/payment-status.factory";
import { handleUseCaseError } from "../../handlers/handle-use-case-error";

export async function paymentStatus(request: FastifyRequest, reply: FastifyReply) {
  const { sub: userId } = request.user;

  const result = await makePaymentStatusUseCase().execute({ userId });

  if (result.isLeft()) {
    return handleUseCaseError(result.value, request, reply);
  }

  return reply.status(200).send(result.value);
}
