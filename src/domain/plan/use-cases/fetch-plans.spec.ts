import { beforeEach, describe, expect, it } from "vitest";

import {
  InMemoryPlanRepository,
  InMemoryUserRepository,
  makePlanFactory,
  makeUserFactory,
} from "../../test";
import { FetchPlansUseCase } from "./fetch-plans";

describe("Fetch Plans Use Case", () => {
  let planRepository: InMemoryPlanRepository;
  let userRepository: InMemoryUserRepository;
  let sut: FetchPlansUseCase;

  beforeEach(() => {
    planRepository = new InMemoryPlanRepository();
    userRepository = new InMemoryUserRepository(planRepository);
    sut = new FetchPlansUseCase(planRepository, userRepository);
  });

  it("should fetch all plans", async () => {
    await planRepository.create(makePlanFactory());
    await planRepository.create(makePlanFactory());
    await planRepository.create(makePlanFactory());
    await planRepository.create(makePlanFactory());

    const user = await makeUserFactory();
    await userRepository.create(user);

    const result = await sut.execute({ userId: user.id });

    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.plans).toHaveLength(4);
    }
  });

  it("should return an empty list when there are no plans", async () => {
    const user = await makeUserFactory();
    await userRepository.create(user);

    const result = await sut.execute({ userId: user.id });

    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.plans).toEqual([]);
    }
  });

  it("should filter plans by isActive", async () => {
    await planRepository.create(makePlanFactory({ name: "Free", isActive: true }));
    await planRepository.create(makePlanFactory({ name: "Legacy", isActive: false }));

    const user = await makeUserFactory();
    await userRepository.create(user);

    const result = await sut.execute({ userId: user.id, isActive: true });

    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.plans.map((plan) => plan.name)).toEqual(["Free"]);
    }
  });

  it("should filter plans by name", async () => {
    await planRepository.create(makePlanFactory({ name: "Free" }));
    await planRepository.create(makePlanFactory({ name: "Pro" }));

    const user = await makeUserFactory();
    await userRepository.create(user);

    const result = await sut.execute({ userId: user.id, name: "Pro" });

    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.plans.map((plan) => plan.name)).toEqual(["Pro"]);
    }
  });

  it("should return an empty list when no plan matches the filters", async () => {
    await planRepository.create(makePlanFactory({ name: "Free", isActive: true }));

    const user = await makeUserFactory();
    await userRepository.create(user);

    const result = await sut.execute({ userId: user.id, name: "Does Not Exist" });

    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.plans).toEqual([]);
    }
  });

  it("should order plans by monthly minutes limit", async () => {
    await planRepository.create(makePlanFactory({ name: "Business", monthlyMinutesLimit: 3000 }));
    await planRepository.create(makePlanFactory({ name: "Free", monthlyMinutesLimit: 30 }));
    await planRepository.create(makePlanFactory({ name: "Pro", monthlyMinutesLimit: 1200 }));

    const user = await makeUserFactory();
    await userRepository.create(user);

    const result = await sut.execute({ userId: user.id });

    expect(result.isRight()).toBe(true);
    if (result.isRight()) {
      expect(result.value.plans.map((plan) => plan.name)).toEqual(["Free", "Pro", "Business"]);
    }
  });

  describe("Ilimitado plan visibility", () => {
    async function createUnlimitedPlan() {
      await planRepository.create(
        makePlanFactory({ name: "Ilimitado", monthlyMinutesLimit: 999999 }),
      );
      const all = await planRepository.findAll({});
      return all.find((p) => p.name === "Ilimitado")!;
    }

    it("should hide Ilimitado plan when user does not have it and env is not dev", async () => {
      await createUnlimitedPlan();
      await planRepository.create(makePlanFactory({ name: "Free" }));
      await planRepository.create(makePlanFactory({ name: "Pro" }));

      const user = await makeUserFactory({ planId: "nonexistent-plan-id" });
      await userRepository.create(user);

      const result = await sut.execute({ userId: user.id });

      expect(result.isRight()).toBe(true);
      if (result.isRight()) {
        const names = result.value.plans.map((plan) => plan.name);
        expect(names).not.toContain("Ilimitado");
      }
    });

    it("should show Ilimitado plan when user has it as current plan", async () => {
      const unlimitedPlan = await createUnlimitedPlan();
      await planRepository.create(makePlanFactory({ name: "Free" }));

      const user = await makeUserFactory({ planId: unlimitedPlan.id });
      await userRepository.create(user);

      const result = await sut.execute({ userId: user.id });

      expect(result.isRight()).toBe(true);
      if (result.isRight()) {
        const names = result.value.plans.map((plan) => plan.name);
        expect(names).toContain("Ilimitado");
      }
    });

    it("should show Ilimitado plan when user does not have it but env is dev", async () => {
      await createUnlimitedPlan();
      await planRepository.create(makePlanFactory({ name: "Free" }));

      const user = await makeUserFactory({ planId: "nonexistent-plan-id" });
      await userRepository.create(user);

      const result = await sut.execute({ userId: user.id, isDev: true });

      expect(result.isRight()).toBe(true);
      if (result.isRight()) {
        const names = result.value.plans.map((plan) => plan.name);
        expect(names).toContain("Ilimitado");
      }
    });
  });
});
