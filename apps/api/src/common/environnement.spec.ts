import { environnementActuel, verifierCoherenceEnvironnement, REFERENCE_PROD, REFERENCE_TEST } from "./environnement";

describe("environnement de l'API", () => {
  it("est « test » seulement si APP_ENV=test, sinon « production »", () => {
    expect(environnementActuel({ APP_ENV: "test" })).toBe("test");
    expect(environnementActuel({ APP_ENV: " TEST " })).toBe("test");
    expect(environnementActuel({})).toBe("production");
    expect(environnementActuel({ APP_ENV: "prod" })).toBe("production");
  });

  it("refuse une API de test branchée sur la production (adresse Supabase ou base)", () => {
    expect(() => verifierCoherenceEnvironnement({ APP_ENV: "test", SUPABASE_URL: `https://${REFERENCE_PROD}.supabase.co` })).toThrow(/PRODUCTION/);
    expect(() => verifierCoherenceEnvironnement({ APP_ENV: "test", DATABASE_URL: `postgresql://postgres.${REFERENCE_PROD}:x@h:6543/postgres` })).toThrow(/PRODUCTION/);
  });

  it("refuse une API de production (NODE_ENV=production, sans APP_ENV) branchée sur la base de test", () => {
    expect(() => verifierCoherenceEnvironnement({ NODE_ENV: "production", SUPABASE_URL: `https://${REFERENCE_TEST}.supabase.co` })).toThrow(/TEST/);
  });

  it("accepte les associations correctes et le développement local sur la base de test", () => {
    expect(() => verifierCoherenceEnvironnement({ APP_ENV: "test", NODE_ENV: "production", SUPABASE_URL: `https://${REFERENCE_TEST}.supabase.co` })).not.toThrow();
    expect(() => verifierCoherenceEnvironnement({ NODE_ENV: "production", SUPABASE_URL: `https://${REFERENCE_PROD}.supabase.co` })).not.toThrow();
    expect(() => verifierCoherenceEnvironnement({ NODE_ENV: "development", SUPABASE_URL: `https://${REFERENCE_TEST}.supabase.co` })).not.toThrow();
  });
});
