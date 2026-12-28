const fs = require("fs");
const path = require("path");

/**
 * Complète app.json : `google-services.json` (clé Firebase du projet Android, voir FIREBASE.md) est
 * déclaré SEULEMENT s'il est présent. Sans lui l'application se compile et fonctionne normalement ;
 * seules les notifications push téléphone éteint restent inactives.
 *
 * Version de TEST (27/12/2026) : `APP_VARIANT=test` (avec EXPO_PUBLIC_ENV=test, EXPO_PUBLIC_API_URL et EXPO_PUBLIC_SUPABASE_* de TEST)
 * donne une application « HotelSaver Test » d'identité propre (`com.hotelsaver.app.test`) : elle s'installe À CÔTÉ de la vraie
 * application au lieu de la remplacer, et garde ses propres données. Sans `APP_VARIANT=test`, rien ne change : l'identité de production
 * reste `com.hotelsaver.app`. Les notifications push téléphone éteint restent inactives en test : google-services.json est lié au
 * nom de paquet de production, il ferait échouer la construction du paquet de test.
 */
module.exports = ({ config }) => {
  if (process.env.APP_VARIANT === "test") {
    return {
      ...config,
      name: "HotelSaver Test",
      scheme: "hotelsaver-test",
      ios: { ...config.ios, bundleIdentifier: "com.hotelsaver.app.test" },
      android: { ...config.android, package: "com.hotelsaver.app.test" },
    };
  }
  const fichier = path.join(__dirname, "google-services.json");
  if (!fs.existsSync(fichier)) return config;
  return { ...config, android: { ...config.android, googleServicesFile: "./google-services.json" } };
};
