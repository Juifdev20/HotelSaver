/**
 * Environnement de l'API : « test » (projet Supabase Hotelsaver Test, services Render *-test) ou « production »
 * (Hotelsaver Prod). Décidé par la variable APP_ENV (render.test.yaml pose APP_ENV=test) ; absente = production.
 *
 * Garde-fou (27/12/2026) : l'API refuse de DÉMARRER si l'environnement annoncé et le projet Supabase visé ne concordent pas —
 * une API de test branchée sur la base de production, ou une API de production branchée sur la base de test, ne servirait
 * jamais un seul client. Les références de projet sont visibles dans les adresses publiques : ce ne sont pas des secrets.
 */
export type Environnement = "test" | "production";

export const REFERENCE_PROD = "axeznwmwupcgmhuajvte";
export const REFERENCE_TEST = "glkmhesvmbxmryowbhkr";

type Variables = Record<string, string | undefined>;

export function environnementActuel(variables: Variables = process.env): Environnement {
  return (variables.APP_ENV ?? "").trim().toLowerCase() === "test" ? "test" : "production";
}

/** Lève une erreur (donc l'API ne démarre pas) si l'environnement et la base visée ne vont pas ensemble. */
export function verifierCoherenceEnvironnement(variables: Variables = process.env): void {
  const environnement = environnementActuel(variables);
  const adresses = `${variables.SUPABASE_URL ?? ""} ${variables.DATABASE_URL ?? ""}`;
  if (environnement === "test" && adresses.includes(REFERENCE_PROD)) {
    throw new Error("APP_ENV=test mais SUPABASE_URL / DATABASE_URL visent le projet de PRODUCTION : démarrage refusé.");
  }
  // En développement local (NODE_ENV différent de « production »), l'API utilise la base Test sans APP_ENV : permis.
  if (environnement === "production" && variables.NODE_ENV === "production" && adresses.includes(REFERENCE_TEST)) {
    throw new Error("API de production (APP_ENV absent) mais SUPABASE_URL / DATABASE_URL visent le projet de TEST : démarrage refusé. Pour une API de test, poser APP_ENV=test.");
  }
}
