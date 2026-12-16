import { pgClient } from ".";
import { seedPlans } from "./seeds/seed-plans";
import { summaryTemplatesSeed } from "./seeds/summary-templates";

/**
 * Seed idempotente: planos (fonte da verdade em `seeds/plans.ts`) e templates
 * de resumo. Usa `DATABASE_URL` do ambiente (via `pgClient`/`env`) — nenhuma
 * conexão fixa. Rodar após as migrations: `pnpm db:migrate && pnpm db:seed`.
 */
async function seed() {
  console.log("Seeding plans...");
  const results = await seedPlans(pgClient);
  for (const result of results) {
    const suffix = result.adoptedByName ? " (linha legada adotada por nome)" : "";
    console.log(`  ${result.code}: ${result.outcome}${suffix}`);
  }

  console.log("Seeding summary templates...");
  for (const template of summaryTemplatesSeed) {
    await pgClient`
      INSERT INTO summary_templates (label, description, prompt)
      VALUES (${template.label}, ${template.description}, ${template.prompt})
      ON CONFLICT (label) DO NOTHING
    `;
  }

  console.log(
    `Seeded ${results.length} plans and ${summaryTemplatesSeed.length} summary templates.`,
  );
}

seed()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await pgClient.end();
  });
