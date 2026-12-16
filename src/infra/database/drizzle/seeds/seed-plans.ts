import type postgres from "postgres";

import { type PlanSeed, plansSeed } from "./plans";

export type PlanSeedOutcome = "created" | "updated" | "unchanged";

export interface PlanSeedResult {
  code: string;
  outcome: PlanSeedOutcome;
  /** Linha pré-existente localizada por `name` (legada, com `code` vazio/divergente). */
  adoptedByName: boolean;
}

interface PlanRow {
  id: string;
  code: string;
  name: string;
  description: string;
  price: number;
  priceCents: number;
  currency: string;
  billingInterval: string;
  monthlyMinutesLimit: number;
  allowVideoUpload: boolean;
  audioRetentionDays: number;
  videoRetentionDays: number;
  maxSummaryAttemptsPerMedia: number;
  isActive: boolean;
}

function isDivergent(row: PlanRow, plan: PlanSeed): boolean {
  return (
    row.code !== plan.code ||
    row.name !== plan.name ||
    row.description !== plan.description ||
    // `price` é a coluna legada (float); a fonte de verdade é `priceCents`.
    Math.round(row.price * 100) !== plan.priceCents ||
    row.priceCents !== plan.priceCents ||
    row.currency !== plan.currency ||
    row.billingInterval !== plan.billingInterval ||
    row.monthlyMinutesLimit !== plan.monthlyMinutesLimit ||
    row.allowVideoUpload !== plan.allowVideoUpload ||
    row.audioRetentionDays !== plan.audioRetentionDays ||
    row.videoRetentionDays !== plan.videoRetentionDays ||
    row.maxSummaryAttemptsPerMedia !== plan.maxSummaryAttemptsPerMedia ||
    row.isActive !== plan.isActive
  );
}

/**
 * Garante que os planos de `plans` existam no banco, atualizando divergentes.
 *
 * Idempotente e seguro para rodar de novo: nunca apaga/recria linhas (o `id`
 * é FK de `users.plan_id` e `subscriptions.plan_id`) e nunca toca em
 * `stripe_product_id`/`stripe_price_id` — esses pertencem ao sync da Stripe.
 * A definição em memória (`plansSeed`) é a fonte da verdade.
 */
export async function seedPlans(
  sql: postgres.Sql,
  plans: readonly PlanSeed[] = plansSeed,
): Promise<PlanSeedResult[]> {
  return sql.begin(async (tx) => {
    const results: PlanSeedResult[] = [];

    for (const plan of plans) {
      const price = plan.priceCents / 100;

      const [byCode] = await tx<PlanRow[]>`
        SELECT id, code, name, description, price,
               price_cents AS "priceCents", currency,
               billing_interval AS "billingInterval",
               monthly_minutes_limit AS "monthlyMinutesLimit",
               allow_video_upload AS "allowVideoUpload",
               audio_retention_days AS "audioRetentionDays",
               video_retention_days AS "videoRetentionDays",
               max_summary_attempts_per_media AS "maxSummaryAttemptsPerMedia",
               is_active AS "isActive"
        FROM plans WHERE code = ${plan.code} LIMIT 1
      `;
      let byName: PlanRow | undefined;
      if (!byCode) {
        [byName] = await tx<PlanRow[]>`
          SELECT id, code, name, description, price,
                 price_cents AS "priceCents", currency,
                 billing_interval AS "billingInterval",
                 monthly_minutes_limit AS "monthlyMinutesLimit",
                 allow_video_upload AS "allowVideoUpload",
                 audio_retention_days AS "audioRetentionDays",
                 video_retention_days AS "videoRetentionDays",
                 max_summary_attempts_per_media AS "maxSummaryAttemptsPerMedia",
                 is_active AS "isActive"
          FROM plans WHERE name = ${plan.name} LIMIT 1
        `;
      }
      const existing = byCode ?? byName;

      if (!existing) {
        await tx`
          INSERT INTO plans (
            code, name, description, price, price_cents, currency, billing_interval,
            monthly_minutes_limit, allow_video_upload,
            audio_retention_days, video_retention_days, max_summary_attempts_per_media, is_active
          )
          VALUES (
            ${plan.code}, ${plan.name}, ${plan.description}, ${price}, ${plan.priceCents},
            ${plan.currency}, ${plan.billingInterval}, ${plan.monthlyMinutesLimit},
            ${plan.allowVideoUpload}, ${plan.audioRetentionDays}, ${plan.videoRetentionDays},
            ${plan.maxSummaryAttemptsPerMedia}, ${plan.isActive}
          )
        `;
        results.push({ code: plan.code, outcome: "created", adoptedByName: false });
        continue;
      }

      const adoptedByName = !byCode;
      if (!isDivergent(existing, plan)) {
        results.push({ code: plan.code, outcome: "unchanged", adoptedByName });
        continue;
      }

      await tx`
        UPDATE plans SET
          code = ${plan.code},
          name = ${plan.name},
          description = ${plan.description},
          price = ${price},
          price_cents = ${plan.priceCents},
          currency = ${plan.currency},
          billing_interval = ${plan.billingInterval},
          monthly_minutes_limit = ${plan.monthlyMinutesLimit},
          allow_video_upload = ${plan.allowVideoUpload},
          audio_retention_days = ${plan.audioRetentionDays},
          video_retention_days = ${plan.videoRetentionDays},
          max_summary_attempts_per_media = ${plan.maxSummaryAttemptsPerMedia},
          is_active = ${plan.isActive},
          updated_at = now()
        WHERE id = ${existing.id}
      `;
      results.push({ code: plan.code, outcome: "updated", adoptedByName });
    }

    return results;
  });
}
