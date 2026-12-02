import { CreateMediaUseCase } from "../../../domain/media/use-cases/create-media";
import { DrizzleMediaRepository } from "../../database/drizzle/repositories/drizzle-media.repository";
import { DrizzleUserRepository } from "../../database/drizzle/repositories/drizzle-user.repository";
import { RedisQueueService } from "../../service/redis-queue.service";

export function makeCreateMediaUseCase() {
  const mediaRepository = new DrizzleMediaRepository();
  const userRepository = new DrizzleUserRepository();
  const queueService = new RedisQueueService();

  return new CreateMediaUseCase(mediaRepository, queueService, userRepository);
}
