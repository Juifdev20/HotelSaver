import { useEffect } from "react";

/**
 * Repères de la version de TEST (27/12/2026, `HOTELSAVER_ENV=test` à la construction) : pastille « MODE TEST » fixe en haut au centre
 * (n'occupe aucune place et ne gêne aucun clic) et titre de fenêtre « [TEST] … ». Rien en production : le composant ne rend rien.
 */
export function BandeauTest() {
  useEffect(() => {
    if (!__ENV_TEST__) return;
    // Le titre est réécrit à chaque écran : on le re-préfixe à chaque changement.
    const prefixer = () => {
      if (!document.title.startsWith("[TEST]")) document.title = `[TEST] ${document.title}`;
    };
    prefixer();
    const balise = document.querySelector("title");
    if (!balise) return;
    const observateur = new MutationObserver(prefixer);
    observateur.observe(balise, { childList: true, characterData: true, subtree: true });
    return () => observateur.disconnect();
  }, []);

  if (!__ENV_TEST__) return null;
  return (
    <div
      role="status"
      aria-label="Version de test : données fictives, aucun argent réel"
      style={{
        position: "fixed",
        top: 4,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 100000,
        pointerEvents: "none",
        background: "#FFB300",
        color: "#1B1B1B",
        fontSize: 12,
        fontWeight: 700,
        letterSpacing: 0.5,
        padding: "2px 10px",
        borderRadius: 8,
      }}
    >
      MODE TEST
    </div>
  );
}
