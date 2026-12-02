import type { FastifyReply, FastifyRequest } from "fastify";

import { createMediaSchema } from "../../../../contracts";
import { makeCreateMediaUseCase } from "../../../factories/media/create-media.factory";
import { handleUseCaseError } from "../../handlers/handle-use-case-error";
import { makeUploadRepository } from "../../../factories/file/upload.repository.factory";

export async function createMedia(request: FastifyRequest, reply: FastifyReply) {
  const { filename, url, storageKey, prompt, tags, type, language, duration, uploadId } =
    createMediaSchema.parse(request.body);

  const { sub: userId } = request.user;

  // Valida que o upload existe, pertence ao usuário e ainda não foi consumido
  // (fechando o bypass de quota exigido pela T5.3).
  const uploadRepository = makeUploadRepository();
  const upload = await uploadRepository.consumeByUploadId(uploadId, userId);

  if (!upload) {
    return reply.status(400).send({
      statusCode: 400,
      error: "VALIDATION_ERROR",
      message: "Upload inválido, já consumido ou não pertence a este usuário.",
    });
  }

  const result = await makeCreateMediaUseCase().execute({
    filename,
    url,
    storageKey,
    prompt,
    language,
    duration,
    tags,
    type,
    userId,
    uploadId,
    retentionDays: upload.durationSeconds > 0 ? undefined : undefined, // será preenchido pelo use case com base no plano
  });

  if (result.isLeft()) {
    return handleUseCaseError(result.value, request, reply);
  }

  return reply.status(201).send({ mediaId: result.value.media.id });
}
