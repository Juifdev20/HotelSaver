import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { PreparationFermeture } from "@hotel-chicago/api-client";
import type { ArgentFermeture, FermetureJournee, PointDeVente } from "@hotel-chicago/types";
import {
  appliquerComptage,
  aUneDifference,
  completerArgent,
  LIBELLE_STATUT_FERMETURE,
  peutRouvrirFermeture,
  pointDuVendeur,
  roleAffecteAUnPointDeVente,
  type ComptageArticle,
} from "@hotel-chicago/regles";
import { feuilleDeFiche, ficheDeFermeture, nomFichierFiche } from "@hotel-chicago/regles";
import { ouvrirClasseur } from "../exportExcel";
import { couleurs, espacements, rayons } from "../tokens";
import { EnteteMobile } from "../composants/EnteteMobile";
import { EnteteRetour } from "../composants/EnteteRetour";
import { useSession } from "../contexteSession";
import { messageErreur } from "../messagesErreur";

type Saisie = { compte: string; moisie: string; casse: string };
const DEVISES = ["CDF", "USD"] as const;
const montant = (n: number, d: "USD" | "CDF") => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${d === "USD" ? "$" : "FC"}`;
const signe = (n: number, d: "USD" | "CDF") => (n > 0 ? `+${montant(n, d)}` : montant(n, d));
const heure = (iso: string | null) => (iso ? new Date(iso).toLocaleString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "");
const nombre = (v: string): number | undefined => {
  const t = v.trim().replace(",", ".");
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};
const deux = (a: ArgentFermeture, cle: "du" | "remis" | "difference", avecSigne = false) =>
  DEVISES.filter((d) => a[d][cle] !== 0).map((d) => (avecSigne ? signe(a[d][cle], d) : montant(a[d][cle], d))).join(" + ") || "0";

/**
 * Fermer la journée (lot 3) — même écran que le bureau (EcranFermetureJournee.tsx) : la fiche se remplit seule, le vendeur ne corrige que ce
 * qui diffère, déclare la moisie et la casse, et dit combien d'espèces il remet. Marche sans connexion.
 */
export function EcranFermetureJournee({ onRetour }: { onRetour: () => void }) {
  const { client, utilisateur } = useSession();
  const vendeur = roleAffecteAUnPointDeVente(utilisateur.role);
  const peutRouvrir = peutRouvrirFermeture(utilisateur.role);
  const [onglet, setOnglet] = useState<"fermer" | "historique">(utilisateur.role === "CAISSIER" ? "historique" : "fermer");
  const [points, setPoints] = useState<PointDeVente[]>([]);
  const [pointId, setPointId] = useState(vendeur ? (pointDuVendeur(utilisateur) ?? "") : "");
  const [prep, setPrep] = useState<PreparationFermeture | null>(null);
  const [saisies, setSaisies] = useState<Record<string, Saisie>>({});
  const [especes, setEspeces] = useState<Record<string, string>>({ USD: "", CDF: "" });
  const [motif, setMotif] = useState("");
  const [fermetures, setFermetures] = useState<FermetureJournee[]>([]);
  const [ouverte, setOuverte] = useState<string | null>(null);
  const [reouverture, setReouverture] = useState<{ id: string; motif: string } | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [enEnvoi, setEnEnvoi] = useState(false);
  const [chargement, setChargement] = useState(false);

  const pointsVente = points.filter((p) => p.actif && p.type !== "MAGASIN");
  const nomPoint = (id: string) => points.find((p) => p.id === id)?.nom ?? "Point de vente";

  async function charger() {
    setChargement(true);
    setErreur(null);
    await Promise.all([
      client.listerPointsDeVente().then((liste) => {
        setPoints(liste);
        if (!vendeur && !pointId) setPointId(liste.find((p) => p.principal)?.id ?? liste.find((p) => p.actif && p.type !== "MAGASIN")?.id ?? "");
      }).catch(() => undefined),
      client.listerFermetures().then(setFermetures).catch(() => undefined),
    ]);
    setChargement(false);
  }
  function preparer() {
    if (!pointId) return;
    setPrep(null);
    setSaisies({});
    setEspeces({ USD: "", CDF: "" });
    setMotif("");
    client.preparerFermeture(pointId).then(setPrep).catch((e) => setErreur(messageErreur(e)));
  }
  useEffect(() => {
    void charger();
  }, [client]);
  useEffect(preparer, [client, pointId]);

  const comptages: ComptageArticle[] = useMemo(
    () => Object.entries(saisies).map(([produitId, s]) => ({ produitId, compte: nombre(s.compte) ?? null, moisie: nombre(s.moisie) ?? null, casse: nombre(s.casse) ?? null })),
    [saisies],
  );
  const invalide = comptages.some((c) => [c.compte, c.moisie, c.casse].some((v) => v !== null && v !== undefined && (Number.isNaN(v) || v < 0)));
  const fiche = useMemo(() => (prep ? appliquerComptage(prep.lignes, invalide ? [] : comptages).lignes : []), [prep, comptages, invalide]);
  const remises = { USD: nombre(especes.USD) ?? 0, CDF: nombre(especes.CDF) ?? 0 };
  const argent = prep ? completerArgent(prep.argent, fiche, remises) : null;
  const difference = argent ? aUneDifference(argent) : false;
  const saisir = (id: string, champ: keyof Saisie, v: string) => setSaisies((s) => ({ ...s, [id]: { ...(s[id] ?? { compte: "", moisie: "", casse: "" }), [champ]: v } }));

  async function fermer() {
    if (!prep) return;
    if (invalide) return setErreur("Les quantités comptées, la moisie et la casse ne peuvent pas être négatives.");
    if (difference && !motif.trim()) return setErreur("Il y a une différence entre l'argent remis et l'argent dû : indiquez pourquoi.");
    setEnEnvoi(true);
    setErreur(null);
    setMessage(null);
    try {
      await client.fermerJournee({
        pointDeVenteId: prep.pointDeVenteId,
        comptages: comptages.map((c) => ({
          produitId: c.produitId,
          ...(c.compte !== null && c.compte !== undefined ? { compte: c.compte } : {}),
          ...(c.moisie ? { moisie: c.moisie } : {}),
          ...(c.casse ? { casse: c.casse } : {}),
        })),
        especesUSD: remises.USD,
        especesCDF: remises.CDF,
        ...(motif.trim() ? { motif: motif.trim() } : {}),
      });
      setMessage("✓ Journée fermée. Le comptable est prévenu.");
      setOnglet("historique");
      await charger();
      preparer();
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnEnvoi(false);
    }
  }

  async function rouvrir() {
    if (!reouverture) return;
    if (!reouverture.motif.trim()) return setErreur("Indiquez pourquoi vous rouvrez cette journée.");
    setEnEnvoi(true);
    setErreur(null);
    try {
      await client.rouvrirFermeture(reouverture.id, reouverture.motif.trim());
      setMessage("✓ Journée rouverte.");
      setReouverture(null);
      await charger();
      preparer();
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnEnvoi(false);
    }
  }

  const dernieres = useMemo(() => {
    const ids = new Set<string>();
    const vus = new Set<string>();
    for (const f of fermetures) if (f.statut === "FERMEE" && !vus.has(f.pointDeVenteId)) (vus.add(f.pointDeVenteId), ids.add(f.id));
    return ids;
  }, [fermetures]);

  const puce = (actif: boolean, libelle: string, onPress: () => void) => (
    <Pressable key={libelle} style={[styles.puce, actif && styles.puceActive]} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: actif }}>
      <Text style={[styles.puceTexte, actif && styles.puceTexteActive]}>{libelle}</Text>
    </Pressable>
  );

  return (
    <View style={styles.page}>
      <EnteteMobile />
      <EnteteRetour titre="Fermer la journée" sousTitre="La fiche se remplit seule : comptez et remettez l'argent." onRetour={onRetour} />
      <ScrollView contentContainerStyle={styles.contenu} refreshControl={<RefreshControl refreshing={chargement} onRefresh={() => { void charger(); preparer(); }} />} keyboardShouldPersistTaps="handled">
        {erreur && <Text style={styles.erreur}>{erreur}</Text>}
        {message && <Text style={styles.succes}>{message}</Text>}
        <View style={styles.puces}>
          {utilisateur.role !== "CAISSIER" && puce(onglet === "fermer", "Journée en cours", () => setOnglet("fermer"))}
          {puce(onglet === "historique", "Fermetures", () => setOnglet("historique"))}
        </View>

        {onglet === "fermer" && (
          <>
            {!vendeur && pointsVente.length > 1 && <View style={styles.puces}>{pointsVente.map((p) => puce(pointId === p.id, p.nom, () => setPointId(p.id)))}</View>}
            {!prep && !erreur && <Text style={styles.detail}>Préparation de la fiche…</Text>}
            {prep && (
              <>
                <Text style={styles.detail}>
                  {nomPoint(prep.pointDeVenteId)} · depuis {heure(prep.debut)} · {prep.argent.nombreRecus} reçu(s)
                </Text>
                {prep.comptesOuverts.length > 0 && <Text style={styles.erreur}>Encaissez ou annulez d'abord : {prep.comptesOuverts.join(", ")}.</Text>}
                {fiche.length === 0 && <Text style={styles.detail}>Aucun article à compter à ce point de vente.</Text>}
                {fiche.map((l) => {
                  const s = saisies[l.produitId] ?? { compte: "", moisie: "", casse: "" };
                  return (
                    <View key={l.produitId} style={styles.carte}>
                      <View style={styles.ligneEntete}>
                        <Text style={styles.nom}>{l.nom}</Text>
                        <Text style={[styles.detail, l.ecart < 0 ? { color: couleurs.danger, fontWeight: "700" } : l.ecart > 0 ? { color: couleurs.succes } : null]}>
                          {l.ecart === 0 ? "" : l.ecart > 0 ? `+${l.ecart}` : `${l.ecart}`}
                        </Text>
                      </View>
                      <Text style={styles.detail}>
                        SI {l.si} · entrée {l.entree} · vendu {l.vente} · attendu <Text style={{ fontWeight: "700" }}>{l.sfAttendu}</Text>
                      </Text>
                      <View style={styles.ligneChamps}>
                        {(
                          [
                            ["compte", "Compté", String(l.sfCompte)],
                            ["moisie", "Moisie", "0"],
                            ["casse", "Casse", "0"],
                          ] as const
                        ).map(([champ, libelle, indice]) => (
                          <View key={champ} style={styles.champCourt}>
                            <Text style={styles.label}>{libelle}</Text>
                            <TextInput style={styles.champ} keyboardType="decimal-pad" value={s[champ]} placeholder={indice} onChangeText={(v) => saisir(l.produitId, champ, v)} accessibilityLabel={`${libelle} : ${l.nom}`} />
                          </View>
                        ))}
                      </View>
                    </View>
                  );
                })}

                {argent && (
                  <View style={styles.carte}>
                    <Text style={styles.titre}>Argent</Text>
                    {DEVISES.filter((d) => d === "CDF" || argent[d].ventes || argent[d].manquants).map((d) => (
                      <View key={d} style={{ gap: 2, marginTop: espacements.s2 }}>
                        <Text style={styles.nom}>{d === "USD" ? "Dollars" : "Francs"}</Text>
                        <Text style={styles.detail}>Espèces encaissées {montant(argent[d].especes, d)} · mobile money {montant(argent[d].mobileMoney, d)}</Text>
                        {argent[d].chambres > 0 && <Text style={styles.detail}>Sur la note d'une chambre {montant(argent[d].chambres, d)}</Text>}
                        {(argent[d].credits ?? 0) > 0 && <Text style={styles.detail}>Crédits accordés (à payer par les clients) {montant(argent[d].credits ?? 0, d)}</Text>}
                        {(argent[d].recouvrements ?? 0) > 0 && <Text style={styles.detail}>Dont crédits payés aujourd'hui {montant(argent[d].recouvrements ?? 0, d)}</Text>}
                        {argent[d].manquants > 0 && <Text style={styles.erreur}>Manquants au comptage {montant(argent[d].manquants, d)}</Text>}
                        <Text style={[styles.nom, { fontWeight: "800" }]}>Total dû {montant(argent[d].du, d)}</Text>
                        <Text style={styles.label}>Espèces remises</Text>
                        <TextInput style={styles.champ} keyboardType="decimal-pad" value={especes[d]} placeholder="0" onChangeText={(v) => setEspeces((e) => ({ ...e, [d]: v }))} accessibilityLabel={`Espèces remises en ${d === "USD" ? "dollars" : "francs"}`} />
                        <Text style={[styles.nom, argent[d].difference < 0 ? { color: couleurs.danger } : argent[d].difference > 0 ? { color: couleurs.succes } : null]}>
                          Différence {argent[d].difference === 0 ? "aucune" : signe(argent[d].difference, d)}
                        </Text>
                      </View>
                    ))}
                  </View>
                )}

                {difference && (
                  <View>
                    <Text style={styles.label}>Pourquoi cette différence ? (obligatoire)</Text>
                    <TextInput style={styles.champ} value={motif} maxLength={300} onChangeText={setMotif} placeholder="Ex. client parti sans payer" />
                  </View>
                )}
                <Pressable
                  style={[styles.bouton, (enEnvoi || prep.comptesOuverts.length > 0 || invalide) && { opacity: 0.5 }]}
                  disabled={enEnvoi || prep.comptesOuverts.length > 0 || invalide}
                  onPress={fermer}
                  accessibilityRole="button"
                >
                  <Text style={styles.boutonTexte}>{enEnvoi ? "Fermeture…" : "Fermer la journée"}</Text>
                </Pressable>
              </>
            )}
          </>
        )}

        {onglet === "historique" && (
          <>
            {fermetures.length === 0 && <Text style={styles.detail}>Aucune journée fermée pour l'instant.</Text>}
            {fermetures.map((f) => (
              <Pressable key={f.id} style={styles.carte} onPress={() => setOuverte(ouverte === f.id ? null : f.id)} accessibilityRole="button">
                <View style={styles.ligneEntete}>
                  <Text style={styles.nom}>{nomPoint(f.pointDeVenteId)}</Text>
                  <Text style={[styles.statut, { color: f.statut === "FERMEE" ? couleurs.succes : couleurs.alerte }]}>{LIBELLE_STATUT_FERMETURE[f.statut]}</Text>
                </View>
                <Text style={styles.detail}>
                  {heure(f.fin)} · {f.fermeeParNom}
                </Text>
                <Text style={styles.detail}>
                  Dû {deux(f.argent, "du")} · remis {deux(f.argent, "remis")}
                </Text>
                {aUneDifference(f.argent) && <Text style={styles.erreur}>Différence {deux(f.argent, "difference", true)}{f.motifDifference ? ` — ${f.motifDifference}` : ""}</Text>}
                {f.statut === "ROUVERTE" && <Text style={styles.erreur}>Rouverte par {f.rouverteParNom} : {f.motifReouverture}</Text>}
                {ouverte === f.id &&
                  f.lignes.map((l) => (
                    <Text key={l.produitId} style={styles.detail}>
                      {l.nom} : SI {l.si} · E {l.entree} · V {l.vente} · M {l.moisie} · C {l.casse} · SF {l.sfCompte}
                      {l.ecart ? ` · écart ${l.ecart > 0 ? "+" : ""}${l.ecart}` : ""}
                    </Text>
                  ))}
                {ouverte === f.id && (
                  <Pressable
                    style={styles.boutonSecondaire}
                    onPress={() =>
                      ouvrirClasseur(nomFichierFiche(nomPoint(f.pointDeVenteId), f), [feuilleDeFiche(ficheDeFermeture(f, utilisateur.hotelNom, nomPoint(f.pointDeVenteId)), "Fiche")]).catch((e) =>
                        setErreur(messageErreur(e)),
                      )
                    }
                    accessibilityRole="button"
                  >
                    <Text style={styles.boutonSecondaireTexte}>Ouvrir la fiche dans Excel</Text>
                  </Pressable>
                )}
                {ouverte === f.id && peutRouvrir && dernieres.has(f.id) && (
                  <Pressable style={styles.boutonSecondaire} onPress={() => setReouverture({ id: f.id, motif: "" })} accessibilityRole="button">
                    <Text style={styles.boutonSecondaireTexte}>Rouvrir cette journée</Text>
                  </Pressable>
                )}
              </Pressable>
            ))}
            {reouverture && (
              <View style={styles.carte}>
                <Text style={styles.label}>Pourquoi rouvrir ? (obligatoire)</Text>
                <TextInput style={styles.champ} value={reouverture.motif} maxLength={300} onChangeText={(v) => setReouverture({ ...reouverture, motif: v })} placeholder="Ex. comptage oublié" />
                <View style={styles.ligneChamps}>
                  <Pressable style={styles.bouton} disabled={enEnvoi} onPress={rouvrir} accessibilityRole="button">
                    <Text style={styles.boutonTexte}>Rouvrir</Text>
                  </Pressable>
                  <Pressable style={styles.boutonSecondaire} onPress={() => setReouverture(null)} accessibilityRole="button">
                    <Text style={styles.boutonSecondaireTexte}>Annuler</Text>
                  </Pressable>
                </View>
              </View>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: couleurs.surface100 },
  contenu: { padding: espacements.s4, gap: espacements.s3, paddingBottom: espacements.s7 },
  carte: { backgroundColor: couleurs.surface200, borderRadius: rayons.lg, borderWidth: 1, borderColor: couleurs.bordure, padding: espacements.s4, gap: espacements.s2 },
  titre: { fontSize: 16, fontWeight: "700", color: couleurs.encre },
  label: { fontSize: 12, fontWeight: "600", color: couleurs.encreAttenuee, marginTop: espacements.s1 },
  champ: { borderWidth: 1, borderColor: couleurs.bordure, borderRadius: rayons.sm, paddingHorizontal: espacements.s3, minHeight: 44, fontSize: 15, color: couleurs.encre, backgroundColor: couleurs.surface100 },
  champCourt: { flex: 1, minWidth: 72 },
  ligneChamps: { flexDirection: "row", gap: espacements.s2, alignItems: "flex-end" },
  ligneEntete: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: espacements.s2 },
  nom: { fontSize: 15, fontWeight: "600", color: couleurs.encre, flexShrink: 1 },
  detail: { fontSize: 13, color: couleurs.encreAttenuee },
  statut: { fontSize: 12, fontWeight: "700" },
  erreur: { color: couleurs.danger, fontSize: 13 },
  succes: { color: couleurs.succes, fontSize: 13, fontWeight: "600" },
  puces: { flexDirection: "row", flexWrap: "wrap", gap: espacements.s2 },
  puce: { minHeight: 40, paddingHorizontal: espacements.s3, borderRadius: rayons.pill ?? 999, borderWidth: 1, borderColor: couleurs.bordure, justifyContent: "center", backgroundColor: couleurs.surface100 },
  puceActive: { backgroundColor: couleurs.bleu, borderColor: couleurs.bleu },
  puceTexte: { fontSize: 13, fontWeight: "600", color: couleurs.encre },
  puceTexteActive: { color: "#fff" },
  bouton: { flexGrow: 1, minHeight: 48, paddingHorizontal: espacements.s4, borderRadius: rayons.sm, backgroundColor: couleurs.bleu, alignItems: "center", justifyContent: "center" },
  boutonTexte: { color: "#fff", fontWeight: "700", fontSize: 15 },
  boutonSecondaire: { flexGrow: 1, minHeight: 44, paddingHorizontal: espacements.s4, borderRadius: rayons.sm, borderWidth: 1, borderColor: couleurs.bordure, alignItems: "center", justifyContent: "center" },
  boutonSecondaireTexte: { color: couleurs.encre, fontWeight: "600" },
});
