import { DrizzleUploadRepository } from "../../database/drizzle/repositories/drizzle-upload.repository";

export function makeUploadRepository() {
  return new DrizzleUploadRepository();
}
