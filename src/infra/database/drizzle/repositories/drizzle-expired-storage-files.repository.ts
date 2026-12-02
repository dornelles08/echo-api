import { and, eq, isNotNull, sql } from "drizzle-orm";

import type {
  ExpiredStorageFile,
  ExpiredStorageFilesRepository,
} from "../../../../domain/file/repositories/expired-storage-files.repository";
import { db } from "..";
import { medias } from "../schema";

export class DrizzleExpiredStorageFilesRepository implements ExpiredStorageFilesRepository {
  async findExpired(now: Date): Promise<ExpiredStorageFile[]> {
    // Usa o snapshot de retention_days da mídia (gravação em create-media),
    // não o plano atual do usuário. Assim downgrade/suspensão não apagam
    // arquivos já contratados (T5.5).
    const nowIso = now.toISOString();
    const rows = await db
      .select({ id: medias.id, storageKey: medias.storageKey })
      .from(medias)
      .where(
        and(
          isNotNull(medias.storageKey),
          isNotNull(medias.retentionDays),
          sql`${medias.createdAt} + make_interval(days => ${medias.retentionDays}) <= ${nowIso}`,
        ),
      );

    return rows.flatMap((row) =>
      row.storageKey ? [{ id: row.id, storageKey: row.storageKey }] : [],
    );
  }

  async clearStorageKey(id: string): Promise<void> {
    await db.update(medias).set({ storageKey: null, url: "" }).where(eq(medias.id, id));
  }
}
