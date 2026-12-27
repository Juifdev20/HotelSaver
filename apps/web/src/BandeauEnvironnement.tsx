import { useEffect, useState } from "react";
import { configuration } from "./config";

/**
 * Bandeau d'environnement (27/12/2026). Sur un site de TEST (VITE_ENV=test, posé par render.test.yaml) : « MODE TEST ».
 * Sur n'importe quel site : si l'API annonce un autre environnement que le site (ex. site de test branché sur l'API de
 * production), un bandeau rouge prévient. En production normale, rien n'est affiché. Aucun blocage hors ligne : si l'API ne répond pas,
 * on n'affiche simplement pas d'alerte de cohérence.
 */
const ENVIRONNEMENT_SITE = import.meta.env.VITE_ENV === "test" ? "test" : "production";

const STYLE_BASE = {
  position: "sticky" as const,
  top: 0,
  zIndex: 10000,
  padding: "8px 12px",
  textAlign: "center" as const,
  fontSize: "14px",
  fontWeight: 600,
  lineHeight: 1.35,
};

export function BandeauEnvironnement() {
  const [environnementApi, setEnvironnementApi] = useState<string | null>(null);

  useEffect(() => {
    // Titre d'onglet « [TEST] … » : l'application réécrit le titre à chaque écran, on le re-préfixe à chaque changement.
    let observateur: MutationObserver | null = null;
    if (ENVIRONNEMENT_SITE === "test") {
      const prefixer = () => {
        if (!document.title.startsWith("[TEST]")) document.title = `[TEST] ${document.title}`;
      };
      prefixer();
      const balise = document.querySelector("title");
      if (balise) {
        observateur = new MutationObserver(prefixer);
        observateur.observe(balise, { childList: true, characterData: true, subtree: true });
      }
    }
    let annule = false;
    fetch(`${configuration.apiUrl.replace(/\/+$/, "")}/health`)
      .then((reponse) => (reponse.ok ? reponse.json() : null))
      .then((json) => {
        if (!annule && typeof json?.environnement === "string") setEnvironnementApi(json.environnement);
      })
      .catch(() => {
        /* hors ligne ou API en veille : pas d'alerte, le site continue de fonctionner */
      });
    return () => {
      annule = true;
      observateur?.disconnect();
    };
  }, []);

  if (environnementApi !== null && environnementApi !== ENVIRONNEMENT_SITE) {
    return (
      <div role="alert" style={{ ...STYLE_BASE, background: "#b00020", color: "#fff" }}>
        ATTENTION : ce site est en mode « {ENVIRONNEMENT_SITE} » mais l'API répond « {environnementApi} ». N'y saisissez aucune donnée réelle.
      </div>
    );
  }
  if (ENVIRONNEMENT_SITE === "test") {
    return (
      <div role="status" style={{ ...STYLE_BASE, background: "#ffb300", color: "#1b1b1b" }}>
        MODE TEST — données fictives, aucun argent réel.
      </div>
    );
  }
  return null;
}
