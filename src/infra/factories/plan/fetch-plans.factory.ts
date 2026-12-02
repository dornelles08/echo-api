import { FetchPlansUseCase } from "../../../domain/plan/use-cases/fetch-plans";
import { DrizzlePlanRepository } from "../../database/drizzle/repositories/drizzle-plan.repository";
import { DrizzleUserRepository } from "../../database/drizzle/repositories/drizzle-user.repository";

export function makeFetchPlansUseCase() {
  return new FetchPlansUseCase(new DrizzlePlanRepository(), new DrizzleUserRepository());
}
