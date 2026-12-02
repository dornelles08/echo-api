import type { Upload } from "../entities/Upload";

export interface UploadRepository {
  create(upload: Upload): Promise<void>;
  createAndGetId(input: {
    userId: string;
    storageKey: string;
    filename: string;
    type: "audio" | "video";
    durationSeconds: number;
  }): Promise<string>;
  findById(id: string): Promise<Upload | null>;
  findByStorageKey(storageKey: string): Promise<Upload | null>;
  /**
   * Marca o upload como consumido (consumedAt), verificando que pertence ao
   * usuário e ainda não foi consumido. Usado por POST /medias para fechar o
   * bypass de quota (T5.3). Recebe o uploadId do upload.
   */
  consumeByUploadId(uploadId: string, userId: string): Promise<Upload | null>;
  findUnconsumedByUserId(userId: string): Promise<Upload[]>;
}
