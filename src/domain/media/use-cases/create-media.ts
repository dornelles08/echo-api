import { type Either, right } from "../../either";
import { EntityNotFoundError } from "../../errors/entity-not-found.error";
import { Media } from "../entities/Media";
import type { MediaRepository } from "../repositories/media.repository";
import type { QueueService } from "../services/queue.service";
import type { UserRepository } from "../../user/repositories/user.repository";

interface CreateMediaUseCaseRequest {
  filename: string;
  url: string;
  storageKey?: string;
  type: "video" | "audio";
  prompt?: string;
  language: string;
  duration: number;
  tags?: string[];
  userId: string;
  uploadId: string;
  // Dias de retenção da mídia (snapshot do plano no momento da criação).
  // Se não informado, será resolvido a partir do plano do usuário.
  retentionDays?: number;
}

type CreateMediaUseCaseResponse = Either<null, { media: Media }>;

export class CreateMediaUseCase {
  constructor(
    private readonly mediaRepository: MediaRepository,
    private readonly queueService: QueueService,
    private readonly userRepository: UserRepository,
  ) {}

  async execute({
    filename,
    url,
    storageKey,
    type,
    prompt,
    language,
    duration,
    tags,
    userId,
    uploadId,
    retentionDays,
  }: CreateMediaUseCaseRequest): Promise<CreateMediaUseCaseResponse> {
    // Resolve os dias de retenção a partir do plano do usuário, se não informados.
    let resolvedRetentionDays = retentionDays;
    if (resolvedRetentionDays === undefined) {
      const userWithPlan = await this.userRepository.findDetailsById(userId);
      if (!userWithPlan) {
        return right({ media: null as unknown as Media });
      }
      resolvedRetentionDays =
        type === "video"
          ? userWithPlan.plan.videoRetentionDays
          : userWithPlan.plan.audioRetentionDays;
    }

    const media = Media.create({
      filename,
      url,
      storageKey,
      type,
      prompt,
      language,
      duration,
      tags,
      userId,
      uploadId,
      retentionDays: resolvedRetentionDays,
      // Os minutos já foram debitados no upload (UploadFileUseCase).
      // Marca usageDebitedAt para que o worker não debita novamente
      // ao finalizar a transcrição (evita dupla contagem).
      usageDebitedAt: new Date(),
    });

    const createdMedia = await this.mediaRepository.create(media);

    await this.queueService.publish("media_transcription_queue", {
      mediaId: createdMedia.id,
      url: createdMedia.url,
      storageKey: createdMedia.storageKey,
    });

    return right({ media: createdMedia });
  }
}
