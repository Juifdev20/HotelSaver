import * as React from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Calculator, ChefHat, Hammer, Wallet, Warehouse } from "lucide-react-native";
import { LIBELLE_ROLE, Role, type ProfilConnecte } from "@hotel-chicago/types";
import { couleurs, espacements, rayons } from "../tokens";
import { EnteteMobile } from "../composants/EnteteMobile";

/** Ce que l'espace de chaque nouveau poste contiendra (lot 1, 31/12/2026) — même texte que le bureau (EspaceEnPreparation.tsx). */
const PROCHAINEMENT: Partial<Record<Role, { icone: typeof Hammer; texte: string }>> = {
  [Role.COMPTABLE]: { icone: Calculator, texte: "Le contrôle des journées de chaque comptoir, les prix, la validation des dépenses et les rapports." },
  [Role.CAISSIER]: { icone: Wallet, texte: "Les versements des services, les bons d'entrée et de sortie de caisse, le livre de caisse." },
  [Role.MAGASINIER]: { icone: Warehouse, texte: "Les livraisons des fournisseurs, le stock du magasin et l'approvisionnement des comptoirs." },
  [Role.RESTAURANT]: { icone: ChefHat, texte: "Les commandes de plats venues des comptoirs, leur préparation et le stock de la cuisine." },
};

/** Ce qui est déjà ouvert à ce poste (lot 2) : il ne doit pas croire que tout reste à venir. */
const DEJA_DISPONIBLE: Partial<Record<Role, string>> = {
  [Role.COMPTABLE]: "les Produits (prix, casiers, bénéfice, historique des prix), le Stock par comptoir, l'Approvisionnement (validation des prix des livraisons) et les Fournisseurs, dans « Plus ».",
  [Role.MAGASINIER]: "le Stock par comptoir, l'Approvisionnement (livraisons, envois aux comptoirs, demandes) et les Fournisseurs, dans « Plus ».",
  [Role.RESTAURANT]: "l'Approvisionnement (demander du stock au magasin, confirmer ce que vous recevez), dans « Plus ».",
};

/** Accueil d'un poste des grands hôtels dont les écrans arrivent dans les prochaines versions : jamais un écran vide ni une erreur. */
export function EspaceEnPreparation({ utilisateur }: { utilisateur: ProfilConnecte }) {
  const prochain = PROCHAINEMENT[utilisateur.role];
  const disponible = DEJA_DISPONIBLE[utilisateur.role];
  const Icone = prochain?.icone ?? Hammer;
  return (
    <View style={styles.page}>
      <EnteteMobile />
      <ScrollView contentContainerStyle={styles.contenu}>
        <View style={styles.carte} testID="espace-en-preparation">
          <Icone size={36} color={couleurs.bleu} />
          <Text style={styles.titre}>Bienvenue, {utilisateur.nom}</Text>
          <Text style={styles.sousTitre}>
            Espace {LIBELLE_ROLE[utilisateur.role]} · {utilisateur.hotelNom}
          </Text>
          <Text style={styles.texte}>Votre compte est prêt. Votre espace de travail arrive dans les prochaines mises à jour de l'application.</Text>
          {prochain && <Text style={styles.texteDiscret}>Vous y trouverez : {prochain.texte}</Text>}
          {disponible && <Text style={styles.texte}>Déjà disponible : {disponible}</Text>}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: couleurs.surface100 },
  contenu: { padding: espacements.s4, flexGrow: 1, justifyContent: "center" },
  carte: { backgroundColor: couleurs.surface200, borderRadius: rayons.lg, borderWidth: 1, borderColor: couleurs.bordure, padding: espacements.s5, alignItems: "center", gap: espacements.s2 },
  titre: { fontSize: 18, fontWeight: "700", color: couleurs.encre, textAlign: "center" },
  sousTitre: { fontSize: 14, fontWeight: "600", color: couleurs.encreAttenuee, textAlign: "center" },
  texte: { fontSize: 14, color: couleurs.encre, textAlign: "center", lineHeight: 20 },
  texteDiscret: { fontSize: 13, color: couleurs.encreAttenuee, textAlign: "center", lineHeight: 19 },
});
