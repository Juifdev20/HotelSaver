// Installateur Windows du bureau (18/10/2026) : `pnpm --filter @hotel-chicago/desktop empaqueter`.
//
// 1. Construit l'application avec l'adresse de l'API et le projet Supabase de PRODUCTION (modifiables par variables
//    d'environnement, voir .env.example). Le processus principal regroupe toutes ses dépendances (electron.vite.config.ts).
// 2. Prépare un dossier propre (hors du dépôt, dans le dossier temporaire) : out/, resources/ et un package.json minimal, SANS dépendances — rien du
//    monorepo ni de node_modules n'entre dans l'installateur.
// 3. electron-builder fabrique l'installateur NSIS dans release/ : HotelSaver-Setup-<version>.exe.
//
// 4. Mises à jour intégrées (11/11/2026) : `publish` fait écrire `resources/app-update.yml` dans l'application (où chercher les nouvelles versions : les releases
//    GitHub) et `latest.yml` dans release/ à côté de l'installateur. À la publication d'une release, joindre l'installateur, SON `.blockmap` ET `latest.yml`
//    (l'application installée lit latest.yml : sans lui, elle ne verrait jamais la nouvelle version). Rien n'est envoyé par ce script (`publish: "never"`).
//
// Non signé pour l'instant (pas de certificat de signature de code) : Windows SmartScreen affiche « Windows a protégé
// votre ordinateur » au premier lancement → « Informations complémentaires » → « Exécuter quand même ».
const { execSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const RACINE = path.join(__dirname, "..");
// Hors du monorepo : electron-builder cherche les node_modules du projet avec le gestionnaire de paquets détecté, et
// `pnpm list` échoue dans un dossier du dépôt qui n'est pas un paquet du workspace.
const ETAPE = path.join(os.tmpdir(), "hotelsaver-bureau");
const SORTIE = path.join(RACINE, "release");
const paquet = require(path.join(RACINE, "package.json"));
const versionElectron = require(require.resolve("electron/package.json", { paths: [RACINE] })).version;

const PRODUCTION = {
  MAIN_VITE_API_URL: "https://hotelsaver-api.onrender.com",
  MAIN_VITE_SUPABASE_URL: "https://axeznwmwupcgmhuajvte.supabase.co",
  MAIN_VITE_SUPABASE_ANON_KEY:
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImF4ZXpud213dXBjZ21odWFqdnRlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTIyNjc4NTQsImV4cCI6MjEwNzg0Mzg1NH0.I8rPaUk91q7uh6WCHIhLINH6F0MqeuFepszsrM8zDGY",
};
// Une valeur déjà présente dans l'environnement l'emporte (ex. construire un installateur branché sur Test).
const env = { ...process.env };

// Version de TEST (27/12/2026) : `HOTELSAVER_ENV=test` + les trois adresses de TEST ci-dessous, obligatoirement. L'application s'appelle
// « HotelSaver Test », a un identifiant et un dossier de données propres (elle s'installe À CÔTÉ de la vraie), n'a aucune mise à jour intégrée
// (la dernière release GitHub est la production) et affiche un bandeau « MODE TEST ». Les valeurs de production par défaut sont REFUSÉES ici.
//   $env:HOTELSAVER_ENV='test'; $env:MAIN_VITE_API_URL='https://hotelsaver-api-test.onrender.com'
//   $env:MAIN_VITE_SUPABASE_URL='https://glkmhesvmbxmryowbhkr.supabase.co'; $env:MAIN_VITE_SUPABASE_ANON_KEY='<clé anon de TEST>'
const TEST = process.env.HOTELSAVER_ENV === "test";
const NOM_PRODUIT = TEST ? "HotelSaver Test" : "HotelSaver";
const REF_PROD = "axeznwmwupcgmhuajvte";
const REF_TEST = "glkmhesvmbxmryowbhkr";
if (TEST) {
  for (const cle of Object.keys(PRODUCTION)) {
    if (!process.env[cle]) throw new Error(`ARRÊT (version de test) : ${cle} doit être défini explicitement, jamais la valeur de production par défaut.`);
  }
  const adresses = `${env.MAIN_VITE_API_URL} ${env.MAIN_VITE_SUPABASE_URL} ${env.MAIN_VITE_SUPABASE_ANON_KEY}`;
  if (adresses.includes(REF_PROD) || /\/\/hotelsaver-api\.onrender\.com/.test(env.MAIN_VITE_API_URL)) {
    throw new Error("ARRÊT (version de test) : une des adresses vise la PRODUCTION (projet Supabase ou API). Utilisez celles de Test.");
  }
} else {
  for (const cle of Object.keys(PRODUCTION)) env[cle] = process.env[cle] || PRODUCTION[cle];
  if (`${env.MAIN_VITE_API_URL} ${env.MAIN_VITE_SUPABASE_URL}`.includes(REF_TEST) || /api-test/.test(env.MAIN_VITE_API_URL)) {
    console.warn("ATTENTION : cet installateur a l'identité de PRODUCTION mais vise les adresses de TEST. Pour un installateur de test, définir HOTELSAVER_ENV=test.");
  }
}

/** Texte des conditions d'utilisation en vigueur (GET /public/conditions), ou la copie du dépôt si l'API ne répond pas. */
async function lireConditions(urlApi) {
  try {
    const reponse = await fetch(`${urlApi}/public/conditions`, { signal: AbortSignal.timeout(60_000) });
    if (!reponse.ok) throw new Error(`HTTP ${reponse.status}`);
    const { version, texte } = await reponse.json();
    console.log(`Conditions d'utilisation : version ${version} (API).`);
    return texte;
  } catch (e) {
    console.warn(`\n⚠ Conditions d'utilisation non lues sur l'API (${e.message}) : copie du dépôt resources/conditions.txt.\n`);
    return fs.readFileSync(path.join(RACINE, "resources/conditions.txt"), "utf8");
  }
}

async function main() {
  console.log(`API : ${env.MAIN_VITE_API_URL}\nSupabase : ${env.MAIN_VITE_SUPABASE_URL}\n`);
  // electron-vite lancé par Node directement, pas par npx : sous Windows, npx calcule mal le chemin de son raccourci
  // quand le dossier du projet contient un espace (« Mes projets »).
  const binElectronVite = path.join(
    path.dirname(require.resolve("electron-vite/package.json", { paths: [RACINE] })),
    require(require.resolve("electron-vite/package.json", { paths: [RACINE] })).bin["electron-vite"],
  );
  execSync(`"${process.execPath}" "${binElectronVite}" build`, { cwd: RACINE, env, stdio: "inherit" });

  const principal = fs.readFileSync(path.join(RACINE, "out/main/index.js"), "utf8");
  if (!principal.includes(env.MAIN_VITE_API_URL)) throw new Error("L'adresse de l'API n'est pas dans le build : arrêt.");

  fs.rmSync(ETAPE, { recursive: true, force: true });
  fs.mkdirSync(ETAPE, { recursive: true });
  fs.cpSync(path.join(RACINE, "out"), path.join(ETAPE, "out"), { recursive: true });
  fs.cpSync(path.join(RACINE, "resources"), path.join(ETAPE, "resources"), { recursive: true });
  // Conditions d'utilisation à accepter dans l'installateur (19/10/2026) : la version publiée dans le super-admin, lue sur
  // l'API au moment de la construction ; à défaut, la copie du dépôt (resources/conditions.txt). UTF-8 avec BOM : sans lui,
  // NSIS lit le fichier dans la page de code Windows et les accents sont illisibles.
  const conditions = await lireConditions(env.MAIN_VITE_API_URL);
  fs.writeFileSync(path.join(ETAPE, "conditions-utilisation.txt"), "﻿" + conditions.replace(/\r?\n/g, "\r\n"));
  fs.writeFileSync(
    path.join(ETAPE, "package.json"),
    JSON.stringify(
      {
        name: TEST ? "hotelsaver-test" : "hotelsaver",
        productName: NOM_PRODUIT,
        version: paquet.version,
        description: "HotelSaver — gestion hôtelière (réception, cafétaria, abonnement)",
        author: "HotelSaver",
        main: "out/main/index.js",
      },
      null,
      2,
    ),
  );

  // Lancé par « pnpm empaqueter » : sans ceci electron-builder croit à un projet pnpm et lance `pnpm list` dans le dossier
  // préparé (sans dépendances) — il retombe alors sur npm, qui ne trouve rien à embarquer, comme voulu.
  delete process.env.npm_config_user_agent;
  delete process.env.npm_execpath;
  const { build, Platform } = require("electron-builder");
  const fichiers = await build({
    targets: Platform.WINDOWS.createTarget(["nsis"], 1 /* x64 */),
    projectDir: ETAPE,
    publish: "never",
    config: {
      appId: TEST ? "com.hotelsaver.bureau.test" : "com.hotelsaver.bureau",
      productName: NOM_PRODUIT,
      copyright: `© ${new Date().getFullYear()} HotelSaver`,
      electronVersion: versionElectron,
      npmRebuild: false,
      asar: true,
      directories: { output: SORTIE },
      files: ["out/**/*", "resources/**/*", "package.json"],
      // Les conditions acceptées restent lisibles dans le dossier d'installation.
      extraFiles: [{ from: "conditions-utilisation.txt", to: "Conditions d'utilisation.txt" }],
      win: { icon: "resources/icon.ico", artifactName: TEST ? "HotelSaver-Test-Setup-${version}.${ext}" : "HotelSaver-Setup-${version}.${ext}" },
      // Où l'application installée cherche les mises à jour : les releases publiques du dépôt (là où le site pointe déjà).
      // Version de TEST : aucune adresse de mise à jour n'est écrite dans l'application (sinon elle proposerait la production).
      ...(TEST ? {} : { publish: [{ provider: "github", owner: "Juifdev20", repo: "HotelSaver", releaseType: "release" }] }),
      // Étapes (19/10/2026) : Bienvenue → Conditions d'utilisation (« J'accepte » obligatoire) → Pour qui → Dossier →
      // Installation → Terminé (case « Lancer HotelSaver »).
      nsis: {
        include: "resources/installer.nsh",
        license: "conditions-utilisation.txt",
        runAfterFinish: true,
        oneClick: false,
        perMachine: false,
        allowToChangeInstallationDirectory: true,
        createDesktopShortcut: true,
        createStartMenuShortcut: true,
        shortcutName: NOM_PRODUIT,
        installerIcon: "resources/icon.ico",
        uninstallerIcon: "resources/icon.ico",
        uninstallDisplayName: NOM_PRODUIT,
        language: "1036",
      },
    },
  });
  console.log("\nInstallateur :", fichiers.filter((f) => f.endsWith(".exe")).join(", "));
  // Version de test : pas de mise à jour intégrée, donc pas de latest.yml (rien à joindre : jamais de release).
  if (TEST) return;
  const latest = path.join(SORTIE, "latest.yml");
  if (!fs.existsSync(latest)) throw new Error("latest.yml n'a pas été produit : les mises à jour intégrées ne verraient pas cette version.");
  console.log("À joindre à la release GitHub :", [...fichiers.filter((f) => /\.(exe|blockmap)$/.test(f)), latest].join("\n  "));
}

main().catch((e) => {
  console.error("\nÉchec :", e.message);
  process.exit(1);
});
