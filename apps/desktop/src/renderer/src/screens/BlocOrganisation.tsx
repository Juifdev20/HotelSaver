import * as React from "react";
import { useEffect, useState } from "react";
import type { ClientApi } from "@hotel-chicago/api-client";
import type { UtilisateurAuthentifie } from "@hotel-chicago/types";
import { raisonRefusSeuil } from "@hotel-chicago/regles";
import { Button } from "@hotel-chicago/ui";
import { Building2 } from "lucide-react";

const MODULES = [
  { cle: "magasinActive", libelle: "Magasin central", aide: "Les livraisons arrivent au magasin, qui envoie le stock aux comptoirs." },
  { cle: "caisseCentraleActive", libelle: "Caisse centrale", aide: "Les comptoirs versent leur argent à la caisse ; chaque dépense est validée puis payée par la caisse." },
  { cle: "tablesServeursActive", libelle: "Tables et serveurs", aide: "À venir : recette par serveur et par table." },
  { cle: "locationEspacesActive", libelle: "Location d'espaces", aide: "À venir : salles, terrasse, réservations d'événements." },
] as const;
type CleModule = (typeof MODULES)[number]["cle"];

/**
 * « Organisation de l'hôtel » (lot 1, écran au lot 4.2) : le patron coche les modules des grands hôtels et fixe le seuil au-dessus duquel lui seul
 * valide une dépense ou une perte. Tout décoché = petit hôtel, rien ne change. Les écrans suivent aussi les fonctions de l'abonnement.
 */
export function BlocOrganisation({ client, utilisateur, onProfilModifie }: { client: ClientApi; utilisateur: Pick<UtilisateurAuthentifie, "organisation">; onProfilModifie?: () => void }) {
  const o = utilisateur.organisation;
  const [seuils, setSeuils] = useState({ USD: o?.seuilApprobationUSD ?? "", CDF: o?.seuilApprobationCDF ?? "" });
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  useEffect(() => setSeuils({ USD: o?.seuilApprobationUSD ?? "", CDF: o?.seuilApprobationCDF ?? "" }), [o?.seuilApprobationUSD, o?.seuilApprobationCDF]);

  async function envoyer(donnees: Parameters<ClientApi["modifierReglagesHotel"]>[0], message: string) {
    setEnCours(true);
    setErreur(null);
    setOk(null);
    try {
      await client.modifierReglagesHotel(donnees);
      setOk(message);
      onProfilModifie?.();
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Erreur inconnue.");
    } finally {
      setEnCours(false);
    }
  }

  function enregistrerSeuils() {
    const lire = (v: string) => (v.trim() === "" ? null : Number(v.trim().replace(/\s/g, "").replace(",", ".")));
    const usd = lire(String(seuils.USD));
    const cdf = lire(String(seuils.CDF));
    const refus = raisonRefusSeuil(usd) ?? raisonRefusSeuil(cdf);
    if (refus) return setErreur(refus);
    void envoyer({ seuilApprobationUSD: usd, seuilApprobationCDF: cdf }, "✓ Seuil d'approbation enregistré.");
  }

  return (
    <div className="carte-formulaire">
      <p className="hc-text-label texte-discret">Organisation de l'hôtel</p>
      <p className="hc-text-caption texte-discret">Pour un grand hôtel. Tout décoché : l'application reste celle d'un petit hôtel.</p>
      {MODULES.map((m) => {
        const actif = o?.[m.cle as CleModule] === true;
        return (
          <div key={m.cle}>
            <div className="parametres-ligne">
              <span className="parametres-ligne__icone"><Building2 size={18} aria-hidden="true" /></span>
              <span className="hc-text-body">{m.libelle} : {actif ? "activé" : "désactivé"}</span>
              <Button type="button" variant="secondary" size="sm" disabled={enCours} onClick={() => void envoyer({ [m.cle]: !actif }, `✓ ${m.libelle} ${actif ? "désactivé" : "activé"}.`)}>
                {enCours ? "…" : actif ? "Désactiver" : "Activer"}
              </Button>
            </div>
            <p className="hc-text-caption texte-discret">{m.aide}</p>
          </div>
        );
      })}
      <p className="hc-text-label" style={{ marginTop: "var(--hc-space-3)" }}>Seuil d'approbation du patron</p>
      <p className="hc-text-caption texte-discret">
        Au-dessus de ce montant, seul vous validez une dépense ou une perte ; en dessous, le comptable. Vide = pas de seuil.
      </p>
      <div className="champs-grille">
        <div className="champ">
          <label className="hc-text-label" htmlFor="seuil-usd">En dollars ($)</label>
          <input id="seuil-usd" inputMode="decimal" value={seuils.USD} onChange={(e) => setSeuils({ ...seuils, USD: e.target.value })} placeholder="Ex. 100" />
        </div>
        <div className="champ">
          <label className="hc-text-label" htmlFor="seuil-cdf">En francs (FC)</label>
          <input id="seuil-cdf" inputMode="decimal" value={seuils.CDF} onChange={(e) => setSeuils({ ...seuils, CDF: e.target.value })} placeholder="Ex. 250000" />
        </div>
      </div>
      <Button type="button" size="sm" disabled={enCours} onClick={enregistrerSeuils}>Enregistrer le seuil</Button>
      {erreur && <p role="alert" className="hc-text-body texte-erreur">{erreur}</p>}
      {ok && <p className="hc-text-body texte-succes">{ok}</p>}
    </div>
  );
}
