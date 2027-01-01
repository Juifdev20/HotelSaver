import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, Share, StyleSheet, Text, TextInput, View } from "react-native";
import type { ClotureCaisse, Depense, PointDeVente, VersementCaisse } from "@hotel-chicago/types";
import {
  bonDEntree,
  bonDeSortie,
  ecartVersement,
  MODE_ESPECES,
  modesDeLHotel,
  peutFaire,
  raisonRefusModePaiement,
  type BonDeCaisse,
  LIBELLE_SOURCE_VERSEMENT,
  LIBELLE_STATUT_VERSEMENT,
  livreDeCaisse,
  mouvementsDesVersements,
  peutTenirCaisse,
  raisonRefusNouveauVersement,
  raisonRefusReceptionVersement,
  sortiesDesDepenses,
  attenduDeLaCaisse,
  ecartCloture,
  jourDeLubumbashi,
  mouvementsDesClotures,
  raisonRefusCloture,
  tableauFinancier,
} from "@hotel-chicago/regles";
import { joindrePhotoJustificatif } from "../photoJustificatif";
import { couleurs, espacements, rayons } from "../tokens";
import { EnteteMobile } from "../composants/EnteteMobile";
import { EnteteRetour } from "../composants/EnteteRetour";
import { useSession } from "../contexteSession";
import { messageErreur } from "../messagesErreur";

type Code = "USD" | "CDF";
type Onglet = "recevoir" | "payer" | "bons" | "livre" | "cloture" | "tableau" | "versements" | "entree";
type Paiement = { mode: string; reference: string };
const ESPECES: Paiement = { mode: MODE_ESPECES, reference: "" };
const donneesPaiement = (p: Paiement) => (p.mode === MODE_ESPECES ? {} : { modePaiement: p.mode, referencePaiement: p.reference.trim() });

/** Lot 4.3 : le bon en texte, à partager (WhatsApp, SMS…) ; l'impression se fait depuis le bureau. */
function texteDuBon(bon: BonDeCaisse, hotel: string): string {
  const quand = (iso: string | null) => (iso ? new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lubumbashi" }) : "");
  return [
    `${hotel} — ${bon.titre} N° ${bon.numero ?? "provisoire"}${bon.annule ? " (ANNULÉ)" : ""}`,
    `Date : ${quand(bon.date)}`,
    `Service : ${bon.service}`,
    `${bon.genre === "ENTREE" ? "Reçu de" : "Payé à"} : ${bon.personne ?? ""}`,
    `Motif : ${bon.motif}`,
    ...bon.montants.map((m) => `Montant : ${montant(m.montant, m.devise)} (${m.lettres})`),
    `Mode : ${bon.mode}${bon.reference ? ` — n° ${bon.reference}` : ""}`,
    ...bon.signatures.map((s) => `${s.qui} : ${s.nom ? `✓ ${s.nom} ${quand(s.le)}` : "—"}`),
  ].join("\n");
}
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
  const presents = (utilisateur.rolesPresents as string[] | undefined) ?? ["PATRON", utilisateur.role];
  const tient = peutTenirCaisse(utilisateur.role, presents);
  // Lot 4.3 : le comptable (à défaut le patron) vise les bons d'entrée ; modes de paiement de l'hôtel.
  const vise = peutFaire(utilisateur.role, "CONTROLER_JOURNEE", presents);
  const modes = modesDeLHotel(utilisateur.organisation?.modesPaiement);
  const [paiementRecu, setPaiementRecu] = useState<Paiement>(ESPECES);
  const [paiementEntree, setPaiementEntree] = useState<Paiement>(ESPECES);
  const [aRegler, setARegler] = useState<{ id: string; payeA: string; paiement: Paiement } | null>(null);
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
  // Lot 4.4 : clôtures et tableau financier.
  const [clotures, setClotures] = useState<ClotureCaisse[]>([]);
  const [points, setPoints] = useState<PointDeVente[]>([]);
  const [compte, setCompte] = useState({ USD: "", CDF: "", motif: "" });
  const [periode, setPeriode] = useState<{ genre: "mois" | "jour"; point: string }>({ genre: "mois", point: "" });

  async function charger() {
    setChargement(true);
    try {
      setVersements(await client.listerVersements());
      setAPayer(await client.listerDepensesEnCours("VALIDEE").catch(() => []));
      setPayees(await client.listerDepensesEnCours("PAYEE").catch(() => []));
      setClotures(await client.listerCloturesCaisse().catch(() => []));
      setPoints(await client.listerPointsDeVente().catch(() => []));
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
  const mouvements = useMemo(() => [...mouvementsDesVersements(versements), ...sortiesDesDepenses(payees), ...mouvementsDesClotures(clotures)], [versements, payees, clotures]);
  const livre = useMemo(() => {
    const { du, au } = bornesMoisCourant();
    return livreDeCaisse(mouvements, devise, du, au);
  }, [mouvements, devise]);

  // Lot 4.4 : clôture de la caisse.
  const aujourdhui = jourDeLubumbashi(Date.now());
  const clotureDuJour = clotures.find((c) => c.jour === aujourdhui) ?? null;
  const attenduCaisse = useMemo(() => attenduDeLaCaisse(mouvements, Date.now()), [mouvements]);
  const compteSaisi = { USD: nombre(compte.USD), CDF: nombre(compte.CDF) };
  const ecartCaisse = compteSaisi.USD !== undefined && compteSaisi.CDF !== undefined && !Number.isNaN(compteSaisi.USD) && !Number.isNaN(compteSaisi.CDF)
    ? ecartCloture(attenduCaisse, { USD: compteSaisi.USD, CDF: compteSaisi.CDF })
    : null;
  async function cloturer() {
    const refus = raisonRefusCloture(attenduCaisse, { USD: Number.isNaN(compteSaisi.USD) ? -1 : (compteSaisi.USD ?? null), CDF: Number.isNaN(compteSaisi.CDF) ? -1 : (compteSaisi.CDF ?? null) }, compte.motif);
    if (refus) return setErreur(refus);
    if (await agir(() => client.cloturerCaisse({ compteUSD: compteSaisi.USD!, compteCDF: compteSaisi.CDF!, ...(compte.motif.trim() ? { motif: compte.motif.trim() } : {}) }), "✓ Caisse clôturée.")) setCompte({ USD: "", CDF: "", motif: "" });
  }

  // Lot 4.4 : tableau financier (mois en cours ou aujourd'hui).
  const tableau = useMemo(() => {
    const t = Date.parse(`${aujourdhui}T00:00:00Z`) - 2 * 3_600_000;
    const { du, au } = periode.genre === "mois" ? bornesMoisCourant() : { du: t, au: t + 86_400_000 };
    return tableauFinancier({ versements, depenses: payees, pointsDeVente: points, du, au, pointDeVenteId: periode.point || null });
  }, [versements, payees, points, periode, aujourdhui]);

  async function recevoir() {
    if (!v) return;
    const refus =
      raisonRefusReceptionVersement(attendu, { USD: Number.isNaN(saisi.USD) ? -1 : saisi.USD, CDF: Number.isNaN(saisi.CDF) ? -1 : saisi.CDF }, recu.motif) ??
      raisonRefusModePaiement(paiementRecu.mode, paiementRecu.reference, modes);
    if (refus) return setErreur(refus);
    if (await agir(() => client.recevoirVersement(v.id, { recuUSD: saisi.USD ?? 0, recuCDF: saisi.CDF ?? 0, ...(recu.motif.trim() ? { motif: recu.motif.trim() } : {}), ...donneesPaiement(paiementRecu) }), `✓ Reçu : ${deux(saisi.USD ?? 0, saisi.CDF ?? 0)}.`)) {
      setChoisi(null);
      setRecu({ USD: "", CDF: "", motif: "" });
      setPaiementRecu(ESPECES);
    }
  }

  async function payer() {
    if (!aRegler) return;
    const d = aPayer.find((x) => x.id === aRegler.id);
    if (!d) return;
    const refus = raisonRefusModePaiement(aRegler.paiement.mode, aRegler.paiement.reference, modes);
    if (refus) return setErreur(refus);
    if (await agir(() => client.payerDepense(d.id, { ...(aRegler.payeA.trim() ? { payeA: aRegler.payeA.trim() } : {}), ...donneesPaiement(aRegler.paiement) }), `✓ ${montant(Number(d.montant), d.devise as Code)} payés. Joignez la photo du reçu ci-dessous.`)) setARegler(null);
  }

  const bons = useMemo(() => {
    const liste: { id: string; bon: BonDeCaisse; versement?: VersementCaisse }[] = [
      ...versements.flatMap((x) => {
        const bon = bonDEntree(x);
        return bon ? [{ id: x.id, bon, versement: x }] : [];
      }),
      ...payees.flatMap((d) => {
        const bon = bonDeSortie(d);
        return bon ? [{ id: d.id, bon }] : [];
      }),
    ];
    return liste.sort((a, b) => (b.bon.date ?? "").localeCompare(a.bon.date ?? ""));
  }, [versements, payees]);

  async function enregistrerEntree() {
    const d = { source: entree.source, libelle: entree.libelle.trim(), remisParNom: entree.remisParNom.trim() || undefined, recuUSD: nombre(entree.USD) ?? 0, recuCDF: nombre(entree.CDF) ?? 0 };
    const refus =
      raisonRefusNouveauVersement({ ...d, recuUSD: Number.isNaN(d.recuUSD) ? -1 : d.recuUSD, recuCDF: Number.isNaN(d.recuCDF) ? -1 : d.recuCDF }) ??
      raisonRefusModePaiement(paiementEntree.mode, paiementEntree.reference, modes);
    if (refus) return setErreur(refus);
    if (await agir(() => client.creerVersement({ ...d, ...donneesPaiement(paiementEntree) }), `✓ Entrée enregistrée : ${deux(d.recuUSD, d.recuCDF)}.`)) {
      setEntree({ ...entree, libelle: "", remisParNom: "", USD: "", CDF: "" });
      setPaiementEntree(ESPECES);
    }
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
  const choixPaiement = (valeur: Paiement, changer: (p: Paiement) => void) => (
    <>
      <Text style={styles.label}>Mode de paiement</Text>
      <View style={styles.puces}>{modes.map((m) => puce(valeur.mode === m, m, () => changer({ ...valeur, mode: m })))}</View>
      {valeur.mode !== MODE_ESPECES && (
        <>
          <Text style={styles.label}>N° de transaction (obligatoire)</Text>
          <TextInput style={styles.champ} value={valeur.reference} maxLength={80} onChangeText={(t) => changer({ ...valeur, reference: t })} placeholder="Ex. code M-Pesa" />
        </>
      )}
    </>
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
          {puce(onglet === "bons", `Bons${vise && bons.some((b) => b.versement && !b.versement.viseParNom && !b.bon.annule) ? " (à viser)" : ""}`, () => setOnglet("bons"))}
          {puce(onglet === "livre", "Livre de caisse", () => setOnglet("livre"))}
          {puce(onglet === "cloture", `Clôture${tient && !clotureDuJour ? " (à faire)" : ""}`, () => setOnglet("cloture"))}
          {puce(onglet === "tableau", "Tableau financier", () => setOnglet("tableau"))}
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
                    {choixPaiement(paiementRecu, setPaiementRecu)}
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
                {aRegler?.id === d.id ? (
                  <View style={{ gap: espacements.s2 }}>
                    <Text style={styles.label}>Payé à (facultatif : sinon {d.creeParNom})</Text>
                    <TextInput style={styles.champ} value={aRegler.payeA} maxLength={120} onChangeText={(t) => setARegler({ ...aRegler, payeA: t })} placeholder="Ex. Blanchisserie Neema" />
                    {choixPaiement(aRegler.paiement, (p) => setARegler({ ...aRegler, paiement: p }))}
                    {bouton(enEnvoi ? "Enregistrement…" : "Confirmer le paiement", () => void payer(), false, enEnvoi)}
                    {bouton("Annuler", () => setARegler(null), true)}
                  </View>
                ) : (
                  bouton("Payer", () => setARegler({ id: d.id, payeA: "", paiement: ESPECES }), false, enEnvoi)
                )}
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

        {onglet === "bons" && (
          <>
            <Text style={styles.detail}>Chaque argent reçu donne un bon d'entrée, chaque dépense payée un bon de sortie. Numéro « provisoire » tant que le téléphone ne s'est pas synchronisé.</Text>
            {bons.length === 0 && <Text style={styles.detail}>Aucun bon pour l'instant.</Text>}
            {bons.slice(0, 100).map(({ id, bon, versement }) => (
              <View key={`${bon.genre}-${id}`} style={styles.carte}>
                <View style={styles.ligneEntete}>
                  <Text style={styles.nom}>{bon.numero ?? "Bon provisoire"}</Text>
                  <Text style={[styles.statut, { color: bon.annule ? couleurs.encreAttenuee : bon.genre === "ENTREE" ? couleurs.succes : couleurs.danger }]}>{bon.annule ? "Annulé" : bon.genre === "ENTREE" ? "Entrée" : "Sortie"}</Text>
                </View>
                <Text style={styles.gros}>{bon.montants.map((m) => montant(m.montant, m.devise)).join(" + ")}</Text>
                {bon.montants.map((m) => <Text key={m.devise} style={styles.petit}>{m.lettres}</Text>)}
                <Text style={styles.detail}>{bon.motif} · {bon.genre === "ENTREE" ? "reçu de" : "payé à"} {bon.personne ?? "—"}</Text>
                <Text style={styles.detail}>{bon.mode}{bon.reference ? ` n° ${bon.reference}` : ""} · {heure(bon.date)}</Text>
                <Text style={styles.petit}>Comptabilité : {bon.signatures[2].nom ? `✓ ${bon.signatures[2].nom}` : "à viser"}</Text>
                <View style={styles.puces}>
                  {vise && versement && !versement.viseParNom && !bon.annule && (versement.recuParId !== utilisateur.userId || utilisateur.role === "PATRON") &&
                    bouton("Viser", () => void agir(() => client.viserVersement(id), "✓ Bon visé."), false, enEnvoi)}
                  {bouton("Partager", () => void Share.share({ message: texteDuBon(bon, utilisateur.hotelNom) }), true)}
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
                    <Text style={styles.petit}>{heure(l.date)}{l.reference ? ` · ${l.reference}` : ""}</Text>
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

        {onglet === "cloture" && (
          <>
            {tient && !clotureDuJour && (
              <View style={styles.carte}>
                <Text style={styles.nom}>Clôturer la caisse d'aujourd'hui</Text>
                <Text style={styles.detail}>D'après le livre, la caisse doit contenir :</Text>
                <Text style={styles.gros}>{montant(attenduCaisse.CDF, "CDF")} · {montant(attenduCaisse.USD, "USD")}</Text>
                <Text style={styles.label}>Francs comptés</Text>
                <TextInput style={styles.champ} keyboardType="decimal-pad" value={compte.CDF} placeholder={String(attenduCaisse.CDF)} onChangeText={(t) => setCompte({ ...compte, CDF: t })} />
                <Text style={styles.label}>Dollars comptés</Text>
                <TextInput style={styles.champ} keyboardType="decimal-pad" value={compte.USD} placeholder={String(attenduCaisse.USD)} onChangeText={(t) => setCompte({ ...compte, USD: t })} />
                {ecartCaisse && (ecartCaisse.USD !== 0 || ecartCaisse.CDF !== 0) && (
                  <>
                    <Text style={styles.erreur}>Écart : {(["CDF", "USD"] as const).filter((d) => ecartCaisse[d]).map((d) => `${ecartCaisse[d] > 0 ? "+" : ""}${montant(ecartCaisse[d], d)}`).join(" et ")}</Text>
                    <Text style={styles.label}>Pourquoi ? (obligatoire)</Text>
                    <TextInput style={styles.champ} value={compte.motif} maxLength={300} onChangeText={(t) => setCompte({ ...compte, motif: t })} placeholder="Ex. billet faux retiré" />
                  </>
                )}
                {bouton(enEnvoi ? "Enregistrement…" : "Clôturer la caisse", () => void cloturer(), false, enEnvoi)}
                <Text style={styles.petit}>Une seule clôture par jour. Écrivez 0 s'il n'y a pas d'argent dans une devise.</Text>
              </View>
            )}
            {clotureDuJour && <Text style={styles.succes}>✓ Caisse d'aujourd'hui clôturée par {clotureDuJour.clotureParNom} ({heure(clotureDuJour.le)}).</Text>}
            {clotures.length === 0 && <Text style={styles.detail}>Aucune clôture pour l'instant.</Text>}
            {clotures.slice(0, 60).map((c) => {
              const e = { USD: Number(c.ecartUSD), CDF: Number(c.ecartCDF) };
              return (
                <View key={c.id} style={styles.carte}>
                  <View style={styles.ligneEntete}>
                    <Text style={styles.nom}>{jour(Date.parse(`${c.jour}T10:00:00Z`))}</Text>
                    <Text style={[styles.statut, { color: e.USD || e.CDF ? couleurs.danger : couleurs.succes }]}>{e.USD || e.CDF ? "Écart" : "Juste"}</Text>
                  </View>
                  <Text style={styles.detail}>Compté {deux(Number(c.compteUSD), Number(c.compteCDF))} · attendu {deux(Number(c.attenduUSD), Number(c.attenduCDF))}</Text>
                  {(e.USD !== 0 || e.CDF !== 0) && <Text style={styles.erreur}>{(["CDF", "USD"] as const).filter((d) => e[d]).map((d) => `${e[d] > 0 ? "+" : ""}${montant(e[d], d)}`).join(" et ")} — {c.motif ?? ""}</Text>}
                  <Text style={styles.petit}>{c.clotureParNom}</Text>
                </View>
              );
            })}
          </>
        )}

        {onglet === "tableau" && (
          <>
            <View style={styles.puces}>
              {puce(periode.genre === "mois", "Ce mois-ci", () => setPeriode({ ...periode, genre: "mois" }))}
              {puce(periode.genre === "jour", "Aujourd'hui", () => setPeriode({ ...periode, genre: "jour" }))}
            </View>
            <View style={styles.puces}>
              {puce(!periode.point, "Tout l'hôtel", () => setPeriode({ ...periode, point: "" }))}
              {points.filter((x) => x.type !== "MAGASIN").map((x) => puce(periode.point === x.id, x.nom, () => setPeriode({ ...periode, point: x.id })))}
            </View>
            {(["CDF", "USD"] as const).map((d) => (
              <View key={d} style={[styles.carte, { backgroundColor: couleurs.surface300 }]}>
                <Text style={styles.detail}>{d === "CDF" ? "Francs" : "Dollars"}</Text>
                <Text style={styles.detail}>Entrées {montant(tableau.totalEntrees[d], d)} · dépenses {montant(tableau.totalSorties[d], d)}</Text>
                <Text style={[styles.gros, { color: tableau.resultat[d] < 0 ? couleurs.danger : couleurs.succes }]}>Résultat : {montant(tableau.resultat[d], d)}</Text>
              </View>
            ))}
            {[
              { titre: "Entrées par source", lignes: tableau.entrees },
              ...(tableau.parPoint.length ? [{ titre: "Comptoirs et restaurant", lignes: tableau.parPoint }] : []),
              { titre: "Dépenses par département", lignes: tableau.sorties },
            ].map((bloc) => (
              <View key={bloc.titre} style={{ gap: espacements.s1 }}>
                <Text style={styles.titreJour}>{bloc.titre}</Text>
                {bloc.lignes.length === 0 && <Text style={styles.detail}>Rien sur cette période.</Text>}
                {bloc.lignes.map((l) => (
                  <View key={l.cle} style={styles.ligneLivre}>
                    <Text style={[styles.nom, { flex: 1 }]}>{l.libelle}</Text>
                    <Text style={styles.detail}>{deux(l.USD, l.CDF)}</Text>
                  </View>
                ))}
              </View>
            ))}
            <Text style={styles.petit}>Entrées : l'argent reçu par la caisse centrale. Dépenses : celles payées par la caisse. L'export Excel se fait depuis l'ordinateur.</Text>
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
            {choixPaiement(paiementEntree, setPaiementEntree)}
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
