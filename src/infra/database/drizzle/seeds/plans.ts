export interface PlanSeed {
  code: string;
  name: string;
  description: string;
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

/**
 * Catálogo congelado no PRD v1.2 (12/11/2026) — fonte da verdade dos planos.
 *
 * O arquivo prevalece sobre o banco: `seedPlans` cria os planos ausentes e
 * atualiza os divergentes, preservando `id` (FKs de usuários/assinaturas) e
 * os IDs da Stripe (`stripe_product_id`/`stripe_price_id`, dono é o sync).
 * Para adicionar um plano, basta acrescentar um item e rodar `pnpm db:seed`.
 *
 * Atenção: o plano padrão atribuído a novos usuários é localizado por
 * `name = "Free"` (BetterAuth/ApplyEntitlements), então `code: "free"` deve
 * manter `name: "Free"`. A coluna legada `price` (float) é derivada de
 * `priceCents` no seed — não declare preço nas duas formas.
 */
export const plansSeed: PlanSeed[] = [
  {
    code: "free",
    name: "Free",
    description: "Ideal para testar",
    priceCents: 0,
    currency: "BRL",
    billingInterval: "month",
    monthlyMinutesLimit: 30,
    allowVideoUpload: false,
    audioRetentionDays: 7,
    videoRetentionDays: 0,
    maxSummaryAttemptsPerMedia: 1,
    isActive: true,
  },
  {
    code: "starter",
    name: "Starter",
    description: "Para criadores e profissionais",
    priceCents: 2990,
    currency: "BRL",
    billingInterval: "month",
    monthlyMinutesLimit: 360,
    allowVideoUpload: false,
    audioRetentionDays: 30,
    videoRetentionDays: 0,
    maxSummaryAttemptsPerMedia: 1,
    isActive: true,
  },
  {
    code: "pro",
    name: "Pro",
    description: "Para quem trabalha com conteúdo",
    priceCents: 7990,
    currency: "BRL",
    billingInterval: "month",
    monthlyMinutesLimit: 1200,
    allowVideoUpload: true,
    audioRetentionDays: 60,
    videoRetentionDays: 15,
    maxSummaryAttemptsPerMedia: 3,
    isActive: true,
  },
  {
    code: "business",
    name: "Business",
    description: "Para times e empresas",
    priceCents: 19990,
    currency: "BRL",
    billingInterval: "month",
    monthlyMinutesLimit: 3000,
    allowVideoUpload: true,
    audioRetentionDays: 180,
    videoRetentionDays: 90,
    maxSummaryAttemptsPerMedia: 5,
    isActive: true,
  },
];
