import { randomUUID } from "node:crypto";
import { Upload } from "../../file/entities/Upload";
import type { UploadRepository } from "../../file/repositories/upload.repository";

export class InMemoryUploadRepository implements UploadRepository {
  public items: Upload[] = [];

  async create(upload: Upload): Promise<void> {
    this.items.push(upload);
  }

  async createAndGetId(input: {
    userId: string;
    storageKey: string;
    filename: string;
    type: "audio" | "video";
    durationSeconds: number;
  }): Promise<string> {
    const id = randomUUID();
    const upload = Upload.create(
      {
        userId: input.userId,
        storageKey: input.storageKey,
        filename: input.filename,
        type: input.type,
        durationSeconds: input.durationSeconds,
        createdAt: new Date(),
      },
      id,
    );
    this.items.push(upload);
    return id;
  }

  async findByStorageKey(storageKey: string): Promise<Upload | null> {
    return this.items.find((u) => u.storageKey === storageKey) || null;
  }

  async findById(id: string): Promise<Upload | null> {
    return this.items.find((u) => u.id === id) || null;
  }

  async consumeByUploadId(uploadId: string, userId: string): Promise<Upload | null> {
    const index = this.items.findIndex(
      (u) => u.id === uploadId && u.userId === userId && !u.consumedAt,
    );

    if (index === -1) {
      return null;
    }

    const upload = this.items[index];
    if (!upload) {
      return null;
    }
    this.items[index] = Upload.create(
      {
        userId: upload.userId,
        storageKey: upload.storageKey,
        filename: upload.filename,
        type: upload.type,
        durationSeconds: upload.durationSeconds,
        consumedAt: new Date(),
        createdAt: upload.createdAt,
      },
      upload.id,
    );

    return this.items[index];
  }

  async findUnconsumedByUserId(userId: string): Promise<Upload[]> {
    return this.items.filter((u) => u.userId === userId && !u.consumedAt);
  }
}
