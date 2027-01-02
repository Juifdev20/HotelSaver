import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { ClientApi } from "@hotel-chicago/api-client";
import { StatutLigne, type PointDeVente } from "@hotel-chicago/types";
import { provenanceCommande } from "@hotel-chicago/regles";
import { ChefHat, Clock, RefreshCw } from "lucide-react-native";
import { couleurs, espacements, rayons } from "../tokens";
import { EnteteMobile } from "../composants/EnteteMobile";
import { EnteteRetour } from "../composants/EnteteRetour";
import { messageErreur } from "../messagesErreur";

interface LigneCuisine {
  id: string;
  produit: { nom: string };
  sousCompte: { nom: string };
  quantite: number;
  statut: StatutLigne;
  createdAt: string;
  note?: string | null;
}

interface GroupeCuisine {
  compteId: string;
  tableOuNom: string;
  ouvertLe: string;
  /** Lot 6.1 : comptoir qui a commandé (null = principal) et origine (« SITE_PUBLIC »). */
  pointDeVenteId?: string | null;
  origine?: string | null;
  lignes: LigneCuisine[];
}

function dureeDepuis(iso: string, maintenant: number): string {
  const diff = Math.floor((maintenant - new Date(iso).getTime()) / 1000);
  if (diff < 60) return `${diff}s`;
  if (diff < 3600) return `${Math.floor(diff / 60)}min`;
  return `${Math.floor(diff / 3600)}h${Math.floor((diff % 3600) / 60).toString().padStart(2, "0")}`;
}

export interface EcranCuisineProps {
  client: ClientApi;
  onRetour: () => void;
  /** Tap sur l'en-tête d'une commande : ouvre le détail complet du compte. */
  onOuvrirCompte?: (compteId: string) => void;
  /** Affiché dans « En cours › En cuisine » (12/11/2026) : sans en-tête ni bouton Retour, l'écran qui l'accueille les fournit. */
  integre?: boolean;
}

/**
 * Écran de cuisine mobile (KDS — Kitchen Display System).
 * Affiche les lignes EN_ATTENTE et EN_PREPARATION groupées par table.
 * Actualisation automatique toutes les 10 secondes.
 */
export function EcranCuisine({ client, onRetour, onOuvrirCompte, integre = false }: EcranCuisineProps) {
  const [groupes, setGroupes] = useState<GroupeCuisine[]>([]);
  const [chargement, setChargement] = useState(true);
  const [erreur, setErreur] = useState<string | null>(null);
  // Échec d'un changement de statut (« Prendre en charge », « Prêt ») : à dire, la cuisine croirait sinon le plat signalé.
  const [erreurAction, setErreurAction] = useState<string | null>(null);
  const [maintenant, setMaintenant] = useState(() => Date.now());
  const [enCours, setEnCours] = useState<Set<string>>(new Set());
  // Lot 6.1 : noms des comptoirs, pour dire à la cuisine qui a commandé (lus une fois ; sans eux, rien ne s'affiche).
  const [points, setPoints] = useState<PointDeVente[]>([]);
  useEffect(() => {
    client.listerPointsDeVente().then(setPoints).catch(() => undefined);
  }, [client]);

  const charger = useCallback(
    (silencieux = false) => {
      if (!silencieux) setChargement(true);
      client
        .lignesPourCuisine()
        .then((data) => {
          setGroupes(data as GroupeCuisine[]);
          setErreur(null);
        })
        // Les commandes déjà affichées restent à l'écran : on signale seulement que la liste n'est plus à jour.
        .catch((e: unknown) => setErreur(messageErreur(e, "La liste des commandes n'a pas pu être actualisée.")))
        .finally(() => setChargement(false));
    },
    [client]
  );

  useEffect(() => { charger(); }, [charger]);

  // Actualisation automatique toutes les 10 secondes
  useEffect(() => {
    const id = setInterval(() => charger(true), 10_000);
    return () => clearInterval(id);
  }, [charger]);

  // Horloge pour les timers (toutes les 5 secondes)
  useEffect(() => {
    const id = setInterval(() => setMaintenant(Date.now()), 5_000);
    return () => clearInterval(id);
  }, []);

  async function avancerStatut(ligneId: string, statut: StatutLigne) {
    setEnCours((prev) => new Set(prev).add(ligneId));
    setErreurAction(null);
    try {
      await client.majStatutLigne(ligneId, statut);
      charger(true);
    } catch (e) {
      setErreurAction(messageErreur(e, "Le statut du plat n'a pas pu être changé. Réessayez."));
    } finally {
      setEnCours((prev) => {
        const next = new Set(prev);
        next.delete(ligneId);
        return next;
      });
    }
  }

  const attente = groupes.flatMap((g) => g.lignes).filter((l) => l.statut === StatutLigne.EN_ATTENTE).length;
  const enPrep = groupes.flatMap((g) => g.lignes).filter((l) => l.statut === StatutLigne.EN_PREPARATION).length;

  return (
    <View style={styles.page}>
      {!integre && <EnteteMobile />}
      {!integre && <EnteteRetour
        titre="Cuisine"
        sousTitre={
          attente === 0 && enPrep === 0 && !chargement ? "Aucune commande active." : undefined
        }
        onRetour={onRetour}
        action={
          <Pressable style={styles.boutonRafraichir} onPress={() => charger()} accessibilityRole="button" accessibilityLabel="Actualiser les commandes">
            <RefreshCw size={18} color={couleurs.encre} />
          </Pressable>
        }
      />}

      {(attente > 0 || enPrep > 0) && (
        <View style={styles.compteurs}>
          {attente > 0 && (
            <View style={[styles.badge, styles.badgeAttente]}>
              <Text style={[styles.badgeTexte, styles.badgeAttenteTexte]}>{attente} en attente</Text>
            </View>
          )}
          {enPrep > 0 && (
            <View style={[styles.badge, styles.badgePrep]}>
              <Text style={[styles.badgeTexte, styles.badgePrepTexte]}>{enPrep} en préparation</Text>
            </View>
          )}
        </View>
      )}

      {erreur && (
        <Text style={styles.erreur} accessibilityRole="alert">
          {erreur}
          {groupes.length > 0 ? " Les commandes affichées peuvent ne pas être à jour." : ""}
        </Text>
      )}
      {erreurAction && (
        <Text style={styles.erreur} accessibilityRole="alert">
          {erreurAction}
        </Text>
      )}

      {chargement && groupes.length === 0 && (
        <View style={styles.videConteneur}>
          <ActivityIndicator color={couleurs.bleu} />
          <Text style={styles.videTitre}>Chargement…</Text>
        </View>
      )}

      {!chargement && groupes.length === 0 && (
        <View style={styles.videConteneur}>
          <ChefHat size={48} color={couleurs.succes} />
          <Text style={styles.videTitre}>Cuisine à jour</Text>
          <Text style={styles.videDescription}>Aucun plat en attente. Quand un plat est commandé, il apparaît ici automatiquement.</Text>
          <View style={styles.explication}>
            <Text style={styles.explicationTitre}>À QUOI SERT LA CUISINE ?</Text>
            {["Le serveur ajoute un plat à une table.", "La cuisine le voit ici et le prend en charge.", "« Prêt » : le serveur le sert au client."].map((t, i) => (
              <View key={t} style={styles.explicationLigne}>
                <View style={styles.explicationNumero}>
                  <Text style={styles.explicationNumeroTexte}>{i + 1}</Text>
                </View>
                <Text style={styles.explicationTexte}>{t}</Text>
              </View>
            ))}
            <Text style={styles.explicationPied}>Pas de cuisine séparée (vente au comptoir) ? Réglages › Suivi cuisine : désactivez, et cet onglet disparaît.</Text>
          </View>
        </View>
      )}

      {groupes.length > 0 && (
        <View style={styles.aideBandeau}>
          <Text style={styles.aideBandeauTexte}>
            <Text style={{ fontWeight: "800" }}>Comment ça marche : </Text>les plats commandés arrivent ici. La cuisine les prend en charge, puis touche « Prêt » : le serveur peut servir.
          </Text>
        </View>
      )}

      <FlatList
        data={groupes}
        keyExtractor={(g) => g.compteId}
        contentContainerStyle={styles.liste}
        renderItem={({ item: groupe }) => {
          const plusAncienne = groupe.lignes[0]?.createdAt ?? groupe.ouvertLe;
          const diffMin = Math.floor((maintenant - new Date(plusAncienne).getTime()) / 60_000);
          const urgente = diffMin >= 15;
          const alerte = diffMin >= 8;
          return (
            <View
              style={[
                styles.carte,
                urgente ? styles.carteUrgente : alerte ? styles.carteAlerte : undefined,
              ]}
            >
              <Pressable
                style={styles.carteEntete}
                onPress={() => onOuvrirCompte?.(groupe.compteId)}
                accessibilityRole="button"
                accessibilityLabel={`Ouvrir le compte ${groupe.tableOuNom}`}
              >
                <View style={{ flex: 1 }}>
                  <Text style={styles.carteTable}>{groupe.tableOuNom}</Text>
                  {provenanceCommande(groupe, points) && <Text style={styles.carteProvenance}>{provenanceCommande(groupe, points)}</Text>}
                </View>
                <View style={styles.carteTimer}>
                  <Clock size={12} color={urgente ? couleurs.danger : couleurs.encreAttenuee} />
                  <Text style={[styles.carteTimerTexte, urgente && styles.carteTimerUrgent]}>
                    {dureeDepuis(plusAncienne, maintenant)}
                  </Text>
                  {onOuvrirCompte && <Text style={styles.carteChevron}>›</Text>}
                </View>
              </Pressable>

              {groupe.lignes.map((ligne) => {
                const occupee = enCours.has(ligne.id);
                const enAttente = ligne.statut === StatutLigne.EN_ATTENTE;
                return (
                  <View
                    key={ligne.id}
                    style={[styles.ligne, enAttente ? styles.ligneAttente : styles.lignePreparation]}
                  >
                    <View style={styles.ligneInfo}>
                      <Text style={styles.ligneNom}>
                        {ligne.quantite > 1 && (
                          <Text style={styles.ligneQte}>{ligne.quantite}× </Text>
                        )}
                        {ligne.produit.nom}
                      </Text>
                      {!!ligne.sousCompte.nom && (
                        <Text style={styles.lignePour}>pour {ligne.sousCompte.nom}</Text>
                      )}
                      {!!ligne.note && (
                        <Text style={styles.ligneNote}>{ligne.note}</Text>
                      )}
                    </View>
                    <Pressable
                      style={[styles.boutonStatut, enAttente ? styles.boutonPrendre : styles.boutonPret]}
                      onPress={() =>
                        avancerStatut(ligne.id, enAttente ? StatutLigne.EN_PREPARATION : StatutLigne.PRET)
                      }
                      disabled={occupee}
                      accessibilityRole="button"
                      accessibilityLabel={`${enAttente ? "Prendre en charge" : "Marquer prêt"} : ${ligne.quantite} ${ligne.produit.nom}, ${groupe.tableOuNom}`}
                      accessibilityState={{ disabled: occupee, busy: occupee }}
                    >
                      {occupee ? (
                        <ActivityIndicator size="small" color="#fff" />
                      ) : (
                        <Text style={styles.boutonStatutTexte}>
                          {enAttente ? "Prendre en charge" : "Prêt ✓"}
                        </Text>
                      )}
                    </Pressable>
                  </View>
                );
              })}
            </View>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: couleurs.surface100 },

  entete: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingHorizontal: espacements.s4,
    paddingVertical: espacements.s3,
    borderBottomWidth: 1,
    borderBottomColor: couleurs.bordure,
    backgroundColor: couleurs.surface200,
    gap: espacements.s3,
  },
  titre: { fontSize: 20, fontWeight: "700", color: couleurs.encre },
  sousTitre: { fontSize: 13, color: couleurs.encreAttenuee, marginTop: 2 },
  compteurs: { flexDirection: "row", gap: espacements.s2, marginTop: 4, flexWrap: "wrap" },
  badge: { borderRadius: rayons.pill, paddingHorizontal: espacements.s2, paddingVertical: 2, borderWidth: 1 },
  badgeAttente: { backgroundColor: couleurs.alerteClair, borderColor: couleurs.alerte },
  badgeAttenteTexte: { color: couleurs.alerte },
  badgePrep: { backgroundColor: couleurs.bleuClair, borderColor: couleurs.bleu },
  badgePrepTexte: { color: couleurs.bleu },
  badgeTexte: { fontSize: 12, fontWeight: "700" },

  enteteActions: { flexDirection: "row", gap: espacements.s2, alignItems: "center" },
  boutonRetour: {
    borderWidth: 1, borderColor: couleurs.bordure, borderRadius: rayons.sm,
    paddingHorizontal: espacements.s3, minHeight: 44, justifyContent: "center",
    backgroundColor: couleurs.surface100,
  },
  boutonRetourTexte: { fontSize: 13, fontWeight: "600", color: couleurs.encre },
  boutonRafraichir: {
    width: 44, height: 44, borderRadius: rayons.sm,
    borderWidth: 1, borderColor: couleurs.bordure,
    alignItems: "center", justifyContent: "center",
    backgroundColor: couleurs.surface100,
  },

  erreur: { color: couleurs.danger, fontSize: 13, padding: espacements.s4 },
  aideBandeau: { marginHorizontal: espacements.s4, marginTop: espacements.s2, padding: espacements.s3, borderRadius: rayons.md, backgroundColor: couleurs.bleuClair },
  aideBandeauTexte: { fontSize: 12.5, color: couleurs.bleu, lineHeight: 18 },
  explication: { alignSelf: "stretch", marginTop: espacements.s5, padding: espacements.s3, gap: espacements.s2, borderRadius: rayons.lg, borderWidth: 1, borderColor: couleurs.bordure, backgroundColor: couleurs.surface200 },
  explicationTitre: { fontSize: 12, fontWeight: "800", letterSpacing: 0.6, color: couleurs.encreAttenuee },
  explicationLigne: { flexDirection: "row", alignItems: "center", gap: espacements.s3 },
  explicationNumero: { width: 26, height: 26, borderRadius: 13, backgroundColor: couleurs.bleu, alignItems: "center", justifyContent: "center" },
  explicationNumeroTexte: { color: "#fff", fontWeight: "800", fontSize: 13 },
  explicationTexte: { flex: 1, fontSize: 14, color: couleurs.encre },
  explicationPied: { fontSize: 12.5, color: couleurs.encreAttenuee, marginTop: espacements.s2, lineHeight: 18 },
  liste: { padding: espacements.s4, gap: espacements.s4, paddingBottom: 40 },

  videConteneur: { flex: 1, alignItems: "center", justifyContent: "center", gap: espacements.s2, padding: espacements.s7 },
  videTitre: { fontSize: 17, fontWeight: "700", color: couleurs.encre },
  videDescription: { fontSize: 14, color: couleurs.encreAttenuee, textAlign: "center" },

  carte: {
    backgroundColor: couleurs.surface200,
    borderRadius: rayons.lg,
    borderWidth: 1,
    borderColor: couleurs.bordure,
    overflow: "hidden",
  },
  carteAlerte: { borderColor: couleurs.alerte, borderWidth: 2 },
  carteUrgente: { borderColor: couleurs.danger, borderWidth: 2 },
  carteEntete: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: espacements.s4,
    paddingVertical: espacements.s3,
    borderBottomWidth: 1,
    borderBottomColor: couleurs.bordure,
    backgroundColor: couleurs.surface300,
  },
  carteProvenance: { fontSize: 13, fontWeight: "600", color: couleurs.bleu, marginTop: 2 },
  carteTable: { fontSize: 16, fontWeight: "700", color: couleurs.encre },
  carteTimer: { flexDirection: "row", alignItems: "center", gap: 4 },
  carteTimerTexte: { fontSize: 13, color: couleurs.encreAttenuee },
  carteTimerUrgent: { color: couleurs.danger, fontWeight: "700" },
  carteChevron: { fontSize: 18, color: couleurs.encreFaible, marginLeft: 4 },

  ligne: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: espacements.s4,
    paddingVertical: espacements.s3,
    borderBottomWidth: 1,
    borderBottomColor: couleurs.bordure,
    gap: espacements.s3,
  },
  ligneAttente: { backgroundColor: couleurs.surface200 },
  lignePreparation: { backgroundColor: couleurs.alerteClair },
  ligneInfo: { flex: 1, gap: 2 },
  ligneNom: { fontSize: 15, fontWeight: "600", color: couleurs.encre },
  ligneQte: { fontWeight: "700", color: couleurs.bleu },
  lignePour: { fontSize: 12, color: couleurs.encreAttenuee },
  ligneNote: { fontSize: 12, color: couleurs.alerte, fontStyle: "italic" },

  boutonStatut: {
    borderRadius: rayons.sm,
    paddingHorizontal: espacements.s3,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    minWidth: 100,
  },
  boutonPrendre: { backgroundColor: couleurs.bleu },
  boutonPret: { backgroundColor: couleurs.succes },
  boutonStatutTexte: { color: "#fff", fontSize: 12, fontWeight: "700" },
});
