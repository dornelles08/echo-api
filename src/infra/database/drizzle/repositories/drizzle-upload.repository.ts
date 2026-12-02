import { and, eq, isNull } from "drizzle-orm";

import { Upload } from "../../../../domain/file/entities/Upload";
import type { UploadRepository } from "../../../../domain/file/repositories/upload.repository";
import { UploadMapper } from "../mappers/upload.mapper";
import { uploads } from "../schema";
import { db } from "..";

export class DrizzleUploadRepository implements UploadRepository {
  async create(upload: Upload): Promise<void> {
    await db.insert(uploads).values(UploadMapper.toPersistence(upload));
  }

  async createAndGetId(input: {
    userId: string;
    storageKey: string;
    filename: string;
    type: "audio" | "video";
    durationSeconds: number;
  }): Promise<string> {
    const [row] = await db
      .insert(uploads)
      .values({
        userId: input.userId,
        storageKey: input.storageKey,
        filename: input.filename,
        type: input.type,
        durationSeconds: input.durationSeconds,
        createdAt: new Date(),
      })
      .returning({ id: uploads.id });

    if (!row) {
      throw new Error("Failed to create upload record");
    }

    return row.id;
  }

  async findByStorageKey(storageKey: string): Promise<Upload | null> {
    const [row] = await db
      .select()
      .from(uploads)
      .where(eq(uploads.storageKey, storageKey))
      .limit(1);

    return row ? UploadMapper.toDomain(row) : null;
  }

  async findById(id: string): Promise<Upload | null> {
    const [row] = await db
      .select()
      .from(uploads)
      .where(eq(uploads.id, id))
      .limit(1);

    return row ? UploadMapper.toDomain(row) : null;
  }

  async consumeByUploadId(uploadId: string, userId: string): Promise<Upload | null> {
    const existing = await this.findById(uploadId);

    if (!existing || existing.userId !== userId || existing.consumedAt) {
      return null;
    }

    const [updatedRow] = await db
      .update(uploads)
      .set({ consumedAt: new Date() })
      .where(
        and(eq(uploads.id, uploadId), isNull(uploads.consumedAt)),
      )
      .returning();

    return updatedRow ? UploadMapper.toDomain(updatedRow) : null;
  }

  async findUnconsumedByUserId(userId: string): Promise<Upload[]> {
    const rows = await db
      .select()
      .from(uploads)
      .where(and(eq(uploads.userId, userId), isNull(uploads.consumedAt)))
      .orderBy(uploads.createdAt);

    return rows.map(UploadMapper.toDomain);
  }
}
