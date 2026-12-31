import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { Depense, VersementCaisse } from "@hotel-chicago/types";
import {
  ecartVersement,
  LIBELLE_SOURCE_VERSEMENT,
  LIBELLE_STATUT_VERSEMENT,
  livreDeCaisse,
  mouvementsDesVersements,
  peutTenirCaisse,
  raisonRefusNouveauVersement,
  raisonRefusReceptionVersement,
  sortiesDesDepenses,
} from "@hotel-chicago/regles";
import { joindrePhotoJustificatif } from "../photoJustificatif";
import { couleurs, espacements, rayons } from "../tokens";
import { EnteteMobile } from "../composants/EnteteMobile";
import { EnteteRetour } from "../composants/EnteteRetour";
import { useSession } from "../contexteSession";
import { messageErreur } from "../messagesErreur";

type Code = "USD" | "CDF";
type Onglet = "recevoir" | "payer" | "livre" | "versements" | "entree";
const montant = (n: number, d: Code) => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${d === "USD" ? "$" : "FC"}`;
const deux = (usd: number, cdf: number) => [cdf ? montant(cdf, "CDF") : "", usd ? montant(usd, "USD") : ""].filter(Boolean).join(" + ") || "0";
const heure = (iso: string | number | null) =>
  iso === null ? "" : new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lubumbashi" });
const jour = (t: number) => new Date(t).toLocaleDateString("fr-FR", { weekday: "short", day: "2-digit", month: "2-digit", timeZone: "Africa/Lubumbashi" });
const nombre = (v: string): number | undefined => {
  const t = v.trim().replace(/\s/g, "").replace(",", ".");
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};
const bornesMoisCourant = () => {
  const m = new Date(Date.now() + 2 * 3_600_000);
  return { du: Date.UTC(m.getUTCFullYear(), m.getUTCMonth(), 1) - 2 * 3_600_000, au: Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1) - 2 * 3_600_000 };
};

/** Caisse centrale (lot 4.1) — même écran que le bureau (EcranCaisseCentrale.tsx) ; marche sans connexion. */
export function EcranCaisseCentrale({ onRetour }: { onRetour: () => void }) {
  const { client, utilisateur } = useSession();
  const tient = peutTenirCaisse(utilisateur.role, (utilisateur.rolesPresents as string[] | undefined) ?? ["PATRON", utilisateur.role]);
  const [onglet, setOnglet] = useState<Onglet>(tient ? "recevoir" : "livre");
  const [versements, setVersements] = useState<VersementCaisse[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [chargement, setChargement] = useState(false);
  const [enEnvoi, setEnEnvoi] = useState(false);
  const [choisi, setChoisi] = useState<string | null>(null);
  const [recu, setRecu] = useState({ USD: "", CDF: "", motif: "" });
  const [annulation, setAnnulation] = useState<{ id: string; motif: string } | null>(null);
  const [devise, setDevise] = useState<Code>("CDF");
  const [entree, setEntree] = useState({ source: "RECEPTION" as "RECEPTION" | "ESPACE" | "AUTRE", libelle: "", remisParNom: "", USD: "", CDF: "" });

  // Lot 4.2 : dépenses validées (à payer) et payées par la caisse (sorties du livre).
  const [aPayer, setAPayer] = useState<Depense[]>([]);
  const [payees, setPayees] = useState<Depense[]>([]);

  async function charger() {
    setChargement(true);
    try {
      setVersements(await client.listerVersements());
      setAPayer(await client.listerDepensesEnCours("VALIDEE").catch(() => []));
      setPayees(await client.listerDepensesEnCours("PAYEE").catch(() => []));
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setChargement(false);
    }
  }
  useEffect(() => {
    void charger();
    const t = setInterval(() => void charger(), 30_000);
    return () => clearInterval(t);
  }, [client]);

  async function agir(action: () => Promise<unknown>, ok: string) {
    setEnEnvoi(true);
    setErreur(null);
    setMessage(null);
    try {
      await action();
      setMessage(ok);
      await charger();
      return true;
    } catch (e) {
      setErreur(messageErreur(e));
      return false;
    } finally {
      setEnEnvoi(false);
    }
  }

  const aRecevoir = versements.filter((v) => v.statut === "A_RECEVOIR");
  const v = aRecevoir.find((x) => x.id === choisi) ?? null;
  const attendu = v ? { USD: Number(v.attenduUSD), CDF: Number(v.attenduCDF) } : { USD: 0, CDF: 0 };
  const saisi = { USD: recu.USD.trim() ? nombre(recu.USD) : attendu.USD, CDF: recu.CDF.trim() ? nombre(recu.CDF) : attendu.CDF };
  const ecart = ecartVersement(attendu, { USD: saisi.USD ?? 0, CDF: saisi.CDF ?? 0 });
  const aEcart = ecart.USD !== 0 || ecart.CDF !== 0;
  const livre = useMemo(() => {
    const { du, au } = bornesMoisCourant();
    return livreDeCaisse([...mouvementsDesVersements(versements), ...sortiesDesDepenses(payees)], devise, du, au);
  }, [versements, payees, devise]);

  async function recevoir() {
    if (!v) return;
    const refus = raisonRefusReceptionVersement(attendu, { USD: Number.isNaN(saisi.USD) ? -1 : saisi.USD, CDF: Number.isNaN(saisi.CDF) ? -1 : saisi.CDF }, recu.motif);
    if (refus) return setErreur(refus);
    if (await agir(() => client.recevoirVersement(v.id, { recuUSD: saisi.USD ?? 0, recuCDF: saisi.CDF ?? 0, ...(recu.motif.trim() ? { motif: recu.motif.trim() } : {}) }), `✓ Reçu : ${deux(saisi.USD ?? 0, saisi.CDF ?? 0)}.`)) {
      setChoisi(null);
      setRecu({ USD: "", CDF: "", motif: "" });
    }
  }

  async function enregistrerEntree() {
    const d = { source: entree.source, libelle: entree.libelle.trim(), remisParNom: entree.remisParNom.trim() || undefined, recuUSD: nombre(entree.USD) ?? 0, recuCDF: nombre(entree.CDF) ?? 0 };
    const refus = raisonRefusNouveauVersement({ ...d, recuUSD: Number.isNaN(d.recuUSD) ? -1 : d.recuUSD, recuCDF: Number.isNaN(d.recuCDF) ? -1 : d.recuCDF });
    if (refus) return setErreur(refus);
    if (await agir(() => client.creerVersement(d), `✓ Entrée enregistrée : ${deux(d.recuUSD, d.recuCDF)}.`)) setEntree({ ...entree, libelle: "", remisParNom: "", USD: "", CDF: "" });
  }

  const puce = (actif: boolean, libelle: string, onPress: () => void) => (
    <Pressable key={libelle} style={[styles.puce, actif && styles.puceActive]} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: actif }}>
      <Text style={[styles.puceTexte, actif && styles.puceTexteActive]}>{libelle}</Text>
    </Pressable>
  );
  const bouton = (libelle: string, onPress: () => void, secondaire = false, desactive = false) => (
    <Pressable style={[secondaire ? styles.boutonSecondaire : styles.bouton, desactive && { opacity: 0.5 }]} disabled={desactive} onPress={onPress} accessibilityRole="button">
      <Text style={secondaire ? styles.boutonSecondaireTexte : styles.boutonTexte}>{libelle}</Text>
    </Pressable>
  );

  return (
    <View style={styles.page}>
      <EnteteMobile />
      <EnteteRetour titre="Caisse centrale" sousTitre="L'argent des comptoirs et des services." onRetour={onRetour} />
      <ScrollView contentContainerStyle={styles.contenu} refreshControl={<RefreshControl refreshing={chargement} onRefresh={() => void charger()} />} keyboardShouldPersistTaps="handled">
        {erreur && <Text style={styles.erreur}>{erreur}</Text>}
        {message && <Text style={styles.succes}>{message}</Text>}
        <View style={styles.puces}>
          {tient && puce(onglet === "recevoir", `À recevoir${aRecevoir.length ? ` (${aRecevoir.length})` : ""}`, () => setOnglet("recevoir"))}
          {tient && puce(onglet === "payer", `À payer${aPayer.length ? ` (${aPayer.length})` : ""}`, () => setOnglet("payer"))}
          {puce(onglet === "livre", "Livre de caisse", () => setOnglet("livre"))}
          {puce(onglet === "versements", "Versements", () => setOnglet("versements"))}
          {tient && puce(onglet === "entree", "Nouvelle entrée", () => setOnglet("entree"))}
        </View>

        {onglet === "recevoir" && (
          <>
            {aRecevoir.length === 0 && <Text style={styles.detail}>Aucun argent en attente. Quand un comptoir ferme sa journée, ce qu'il doit remettre apparaît ici.</Text>}
            {aRecevoir.map((x) => (
              <View key={x.id} style={styles.carte}>
                <Pressable onPress={() => { setChoisi(choisi === x.id ? null : x.id); setRecu({ USD: "", CDF: "", motif: "" }); }} accessibilityRole="button">
                  <Text style={styles.nom}>{x.libelle}</Text>
                  <Text style={styles.gros}>{deux(Number(x.attenduUSD), Number(x.attenduCDF))}</Text>
                  <Text style={styles.detail}>{x.remisParNom ?? ""} · {heure(x.createdAt)}</Text>
                </Pressable>
                {choisi === x.id && (
                  <View style={{ gap: espacements.s2 }}>
                    <Text style={styles.detail}>Comptez les billets. Case vide = montant annoncé exact.</Text>
                    {(["CDF", "USD"] as const).filter((d) => d === "CDF" || attendu.USD > 0).map((d) => (
                      <View key={d}>
                        <Text style={styles.label}>{d === "CDF" ? "Francs comptés" : "Dollars comptés"}</Text>
                        <TextInput style={styles.champ} keyboardType="decimal-pad" value={recu[d]} placeholder={String(attendu[d])} onChangeText={(t) => setRecu({ ...recu, [d]: t })} />
                      </View>
                    ))}
                    {aEcart && (
                      <>
                        <Text style={styles.erreur}>Écart : {(["CDF", "USD"] as const).filter((d) => ecart[d]).map((d) => `${ecart[d] > 0 ? "+" : ""}${montant(ecart[d], d)}`).join(" et ")}</Text>
                        <Text style={styles.label}>Pourquoi ? (obligatoire)</Text>
                        <TextInput style={styles.champ} value={recu.motif} maxLength={300} onChangeText={(t) => setRecu({ ...recu, motif: t })} placeholder="Ex. billet déchiré refusé" />
                      </>
                    )}
                    {bouton(enEnvoi ? "Enregistrement…" : "Confirmer la réception", recevoir, false, enEnvoi)}
                  </View>
                )}
              </View>
            ))}
          </>
        )}

        {onglet === "payer" && (
          <>
            {aPayer.length === 0 && <Text style={styles.detail}>Aucune dépense à payer. Elle apparaît ici quand le comptable (ou le patron) l'a validée.</Text>}
            {aPayer.map((d) => (
              <View key={d.id} style={styles.carte}>
                <Text style={styles.nom}>{d.motif}</Text>
                <Text style={styles.gros}>{montant(Number(d.montant), d.devise as Code)}</Text>
                <Text style={styles.detail}>Demandée par {d.creeParNom} · validée par {d.valideParNom ?? "—"}</Text>
                {bouton(enEnvoi ? "Enregistrement…" : "Payer", () => void agir(() => client.payerDepense(d.id), `✓ ${montant(Number(d.montant), d.devise as Code)} payés. Joignez la photo du reçu ci-dessous.`), false, enEnvoi)}
              </View>
            ))}
            {payees.filter((d) => !d.justificatif).length > 0 && <Text style={styles.titreJour}>Payées sans pièce justificative</Text>}
            {payees.filter((d) => !d.justificatif).slice(-20).reverse().map((d) => (
              <View key={d.id} style={styles.carte}>
                <Text style={styles.nom}>{d.motif} · {montant(Number(d.montant), d.devise as Code)}</Text>
                <Text style={styles.petit}>Payée {heure(d.payeeLe ?? null)} — photo de la facture ou du reçu (connexion nécessaire)</Text>
                <View style={styles.puces}>
                  {bouton("Prendre la photo", () => void agir(async () => { if (!(await joindrePhotoJustificatif(client, d.id, true))) throw new Error("Aucune photo choisie."); }, "✓ Pièce justificative jointe."), true, enEnvoi)}
                  {bouton("Galerie", () => void agir(async () => { if (!(await joindrePhotoJustificatif(client, d.id, false))) throw new Error("Aucune photo choisie."); }, "✓ Pièce justificative jointe."), true, enEnvoi)}
                </View>
              </View>
            ))}
          </>
        )}

        {onglet === "livre" && (
          <>
            <View style={styles.puces}>
              {puce(devise === "CDF", "Francs", () => setDevise("CDF"))}
              {puce(devise === "USD", "Dollars", () => setDevise("USD"))}
            </View>
            <View style={[styles.carte, { backgroundColor: couleurs.surface300 }]}>
              <Text style={styles.detail}>Ce mois-ci</Text>
              <Text style={styles.gros}>Solde : {montant(livre.soldeFinal, devise)}</Text>
              <Text style={styles.detail}>Entrées {montant(livre.totalEntrees, devise)} · sorties {montant(livre.totalSorties, devise)}</Text>
            </View>
            {livre.lignes.length === 0 && <Text style={styles.detail}>Rien n'est entré ni sorti en {devise === "CDF" ? "francs" : "dollars"} ce mois-ci.</Text>}
            {livre.lignes.map((l, i) =>
              l.genre === "MOUVEMENT" ? (
                <View key={i} style={styles.ligneLivre}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.nom}>{l.libelle}</Text>
                    <Text style={styles.petit}>{heure(l.date)}</Text>
                  </View>
                  <View style={{ alignItems: "flex-end" }}>
                    <Text style={[styles.nom, { color: l.entree ? couleurs.succes : couleurs.danger }]}>{l.entree ? `+${montant(l.entree, devise)}` : `−${montant(l.sortie ?? 0, devise)}`}</Text>
                    <Text style={styles.petit}>solde {montant(l.solde, devise)}</Text>
                  </View>
                </View>
              ) : (
                <Text key={i} style={styles.titreJour}>
                  {l.genre === "SOLDE_A_NOUVEAU" ? `${jour(l.jour)} · solde à nouveau ${montant(l.solde, devise)}` : `Total du jour : +${montant(l.entree ?? 0, devise)} / −${montant(l.sortie ?? 0, devise)}`}
                </Text>
              ),
            )}
          </>
        )}

        {onglet === "versements" && (
          <>
            {versements.length === 0 && <Text style={styles.detail}>Aucun versement pour l'instant.</Text>}
            {versements.map((x) => (
              <View key={x.id} style={styles.carte}>
                <View style={styles.ligneEntete}>
                  <Text style={styles.nom}>{x.libelle}</Text>
                  <Text style={[styles.statut, { color: x.statut === "RECU" ? couleurs.succes : x.statut === "ANNULE" ? couleurs.encreAttenuee : couleurs.alerte }]}>{LIBELLE_STATUT_VERSEMENT[x.statut]}</Text>
                </View>
                <Text style={styles.detail}>{LIBELLE_SOURCE_VERSEMENT[x.source]} · {heure(x.recuLe ?? x.createdAt)}</Text>
                <Text style={styles.detail}>Annoncé {deux(Number(x.attenduUSD), Number(x.attenduCDF))}{x.statut === "RECU" ? ` · reçu ${deux(Number(x.recuUSD ?? 0), Number(x.recuCDF ?? 0))}` : ""}</Text>
                {x.motifEcart && <Text style={styles.erreur}>Écart : {x.motifEcart}</Text>}
                {tient && x.statut === "RECU" && (annulation?.id === x.id ? (
                  <View style={{ gap: espacements.s2 }}>
                    <Text style={styles.label}>Pourquoi annuler ? (obligatoire)</Text>
                    <TextInput style={styles.champ} value={annulation.motif} maxLength={300} onChangeText={(t) => setAnnulation({ id: x.id, motif: t })} />
                    {bouton("Annuler la réception", async () => { if (await agir(() => client.annulerReceptionVersement(x.id, annulation.motif.trim()), "✓ Réception annulée.")) setAnnulation(null); }, false, enEnvoi || !annulation.motif.trim())}
                  </View>
                ) : (
                  bouton("Annuler la réception", () => setAnnulation({ id: x.id, motif: "" }), true)
                ))}
              </View>
            ))}
          </>
        )}

        {onglet === "entree" && (
          <View style={styles.carte}>
            <Text style={styles.detail}>Argent qui ne vient pas d'une fermeture de comptoir : logement, location d'une salle, autre.</Text>
            <View style={styles.puces}>{(["RECEPTION", "ESPACE", "AUTRE"] as const).map((s) => puce(entree.source === s, LIBELLE_SOURCE_VERSEMENT[s], () => setEntree({ ...entree, source: s })))}</View>
            <Text style={styles.label}>Libellé</Text>
            <TextInput style={styles.champ} value={entree.libelle} maxLength={200} onChangeText={(t) => setEntree({ ...entree, libelle: t })} placeholder="Ex. Recette logement du 31/12" />
            <Text style={styles.label}>Remis par (facultatif)</Text>
            <TextInput style={styles.champ} value={entree.remisParNom} maxLength={120} onChangeText={(t) => setEntree({ ...entree, remisParNom: t })} />
            <Text style={styles.label}>Francs reçus</Text>
            <TextInput style={styles.champ} keyboardType="decimal-pad" value={entree.CDF} placeholder="0" onChangeText={(t) => setEntree({ ...entree, CDF: t })} />
            <Text style={styles.label}>Dollars reçus</Text>
            <TextInput style={styles.champ} keyboardType="decimal-pad" value={entree.USD} placeholder="0" onChangeText={(t) => setEntree({ ...entree, USD: t })} />
            {bouton(enEnvoi ? "Enregistrement…" : "Enregistrer l'entrée", enregistrerEntree, false, enEnvoi)}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: couleurs.surface100 },
  contenu: { padding: espacements.s4, gap: espacements.s3, paddingBottom: espacements.s7 },
  carte: { backgroundColor: couleurs.surface200, borderRadius: rayons.lg, borderWidth: 1, borderColor: couleurs.bordure, padding: espacements.s4, gap: espacements.s2 },
  label: { fontSize: 12, fontWeight: "600", color: couleurs.encreAttenuee, marginTop: espacements.s1 },
  champ: { borderWidth: 1, borderColor: couleurs.bordure, borderRadius: rayons.sm, paddingHorizontal: espacements.s3, minHeight: 44, fontSize: 15, color: couleurs.encre, backgroundColor: couleurs.surface100 },
  ligneEntete: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: espacements.s2 },
  ligneLivre: { flexDirection: "row", gap: espacements.s2, paddingVertical: espacements.s2, borderBottomWidth: 1, borderColor: couleurs.bordure },
  titreJour: { fontSize: 13, fontWeight: "700", color: couleurs.encre, marginTop: espacements.s2 },
  nom: { fontSize: 15, fontWeight: "600", color: couleurs.encre, flexShrink: 1 },
  gros: { fontSize: 20, fontWeight: "800", color: couleurs.encre },
  detail: { fontSize: 13, color: couleurs.encreAttenuee },
  petit: { fontSize: 11, color: couleurs.encreAttenuee },
  statut: { fontSize: 12, fontWeight: "700" },
  erreur: { color: couleurs.danger, fontSize: 13 },
  succes: { color: couleurs.succes, fontSize: 13, fontWeight: "600" },
  puces: { flexDirection: "row", flexWrap: "wrap", gap: espacements.s2 },
  puce: { minHeight: 40, paddingHorizontal: espacements.s3, borderRadius: rayons.pill, borderWidth: 1, borderColor: couleurs.bordure, justifyContent: "center", backgroundColor: couleurs.surface100 },
  puceActive: { backgroundColor: couleurs.bleu, borderColor: couleurs.bleu },
  puceTexte: { fontSize: 13, fontWeight: "600", color: couleurs.encre },
  puceTexteActive: { color: "#fff" },
  bouton: { minHeight: 48, paddingHorizontal: espacements.s4, borderRadius: rayons.sm, backgroundColor: couleurs.bleu, alignItems: "center", justifyContent: "center", marginTop: espacements.s2 },
  boutonTexte: { color: "#fff", fontWeight: "700", fontSize: 15 },
  boutonSecondaire: { minHeight: 44, paddingHorizontal: espacements.s4, borderRadius: rayons.sm, borderWidth: 1, borderColor: couleurs.bordure, alignItems: "center", justifyContent: "center" },
  boutonSecondaireTexte: { color: couleurs.encre, fontWeight: "600" },
});
