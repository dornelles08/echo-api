import { type Either, right } from "../../either";
import type { UserRepository } from "../../user/repositories/user.repository";
import type { Plan } from "../entities";
import type { PlanRepository } from "../repositories";

interface FetchPlanRequest {
  userId: string;
  isActive?: boolean;
  name?: string;
  isDev?: boolean;
}

type FetchPlanResponse = Either<
  null,
  {
    plans: Plan[];
  }
>;

export class FetchPlansUseCase {
  constructor(
    private planRepository: PlanRepository,
    private userRepository: UserRepository,
  ) {}

  async execute({
    userId,
    isActive,
    name,
    isDev = false,
  }: FetchPlanRequest): Promise<FetchPlanResponse> {
    const plans = await this.planRepository.findAll({ isActive, name });

    // O plano "Ilimitado" só é visível se:
    // 1. Estiver rodando em ambiente de desenvolvimento, ou
    // 2. O usuário já possuir esse plano como seu plano atual.
    if (!isDev) {
      const user = await this.userRepository.findById(userId);

      if (user === null) {
        return right({
          plans: plans.filter((plan) => plan.name !== "Ilimitado"),
        });
      }

      const currentPlan = await this.planRepository.findById(user.planId);
      const isUnlimited = currentPlan?.name === "Ilimitado";

      if (!isUnlimited) {
        return right({
          plans: plans.filter((plan) => plan.name !== "Ilimitado"),
        });
      }
    }

    return right({ plans });
  }
}
