import * as React from "react";
import { Calculator, ChefHat, Hammer, Wallet, Warehouse } from "lucide-react";
import { LIBELLE_ROLE, Role, type ProfilConnecte } from "@hotel-chicago/types";

/** Ce que l'espace de chaque nouveau poste contiendra (lot 1, 31/12/2026) : dit simplement, pour que la personne sache ce qui arrive. */
const PROCHAINEMENT: Partial<Record<Role, { icone: typeof Hammer; texte: string }>> = {
  [Role.COMPTABLE]: { icone: Calculator, texte: "Le contrôle des journées de chaque comptoir, les prix, la validation des dépenses et les rapports." },
  [Role.CAISSIER]: { icone: Wallet, texte: "Les versements des services, les bons d'entrée et de sortie de caisse, le livre de caisse." },
  [Role.MAGASINIER]: { icone: Warehouse, texte: "Les livraisons des fournisseurs, le stock du magasin et l'approvisionnement des comptoirs." },
  [Role.RESTAURANT]: { icone: ChefHat, texte: "Les commandes de plats venues des comptoirs, leur préparation et le stock de la cuisine." },
};

/** Ce qui est déjà ouvert à ce poste (lot 2) : il ne doit pas croire que tout reste à venir. */
const DEJA_DISPONIBLE: Partial<Record<Role, string>> = {
  [Role.COMPTABLE]: "les Produits (prix, casiers, bénéfice, historique des prix), le Stock par comptoir, l'Approvisionnement (validation des prix des livraisons) et les Fournisseurs, dans le menu à gauche.",
  [Role.MAGASINIER]: "le Stock par comptoir, l'Approvisionnement (livraisons, envois aux comptoirs, demandes) et les Fournisseurs, dans le menu à gauche.",
  [Role.RESTAURANT]: "l'Approvisionnement (demander du stock au magasin, confirmer ce que vous recevez), dans le menu à gauche.",
};

/** Accueil d'un poste des grands hôtels dont les écrans arrivent dans les prochaines versions : jamais un écran vide ni une erreur. */
export function EspaceEnPreparation({ utilisateur }: { utilisateur: ProfilConnecte }) {
  const prochain = PROCHAINEMENT[utilisateur.role];
  const disponible = DEJA_DISPONIBLE[utilisateur.role];
  const Icone = prochain?.icone ?? Hammer;
  return (
    <div className="page">
      <header className="page__entete">
        <h1 className="hc-text-display-md page__titre">Bienvenue, {utilisateur.nom}</h1>
      </header>
      <div className="etat-vide" data-testid="espace-en-preparation">
        <Icone size={36} strokeWidth={1.5} aria-hidden="true" />
        <p className="hc-text-subheading">
          Espace {LIBELLE_ROLE[utilisateur.role]} · {utilisateur.hotelNom}
        </p>
        <p className="hc-text-body">Votre compte est prêt. Votre espace de travail arrive dans les prochaines mises à jour de l'application.</p>
        {disponible && <p className="hc-text-body">Déjà disponible : {disponible}</p>}
        {prochain && <p className="hc-text-body texte-discret">Vous y trouverez : {prochain.texte}</p>}
      </div>
    </div>
  );
}
