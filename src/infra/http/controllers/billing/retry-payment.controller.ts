import type { FastifyReply, FastifyRequest } from "fastify";

import { makeRetryPaymentUseCase } from "../../../factories/billing/retry-payment.factory";
import { handleUseCaseError } from "../../handlers/handle-use-case-error";

export async function retryPayment(request: FastifyRequest, reply: FastifyReply) {
  const { sub: userId } = request.user;

  const result = await makeRetryPaymentUseCase().execute({ userId });

  if (result.isLeft()) {
    return handleUseCaseError(result.value, request, reply);
  }

  return reply.status(200).send(result.value);
}
