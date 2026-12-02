import { AppError } from "./app-error";

export class InvalidMediaDurationError extends AppError {
  constructor(message = "Não foi possível determinar a duração do arquivo de mídia") {
    super(message, 400, "INVALID_MEDIA_DURATION");
  }
}
