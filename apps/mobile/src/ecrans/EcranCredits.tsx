import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Role, peutOperer, type Creance, type PaiementCreance, type PointDeVente, type SejourNonPaye } from "@hotel-chicago/types";
import {
  ancienneteJours,
  creanciers,
  creditEnRetard,
  LIBELLE_MOYEN_RELANCE,
  MOYENS_RELANCE,
  raisonRefusRelance,
  raisonRefusSeuilAlerteCredit,
  seuilAlerteCredit,
  texteRelance,
  type MoyenRelance,
  LIBELLE_STATUT_CREANCE,
  lireMontant,
  MESSAGE_PLAFOND_INVALIDE,
  raisonRefusPaiementCreance,
  raisonRefusRolePaiementCreance,
  resteDu,
  type StatutCreance,
} from "@hotel-chicago/regles";
import { construireRecuPaiementCredit, enteteHotel } from "@hotel-chicago/receipts";
import { ApercuRecu } from "../composants/ApercuRecu";
import { imprimerLignes } from "../impression/imprimante";
import { couleurs, espacements, rayons } from "../tokens";
import { EnteteMobile } from "../composants/EnteteMobile";
import { EnteteRetour } from "../composants/EnteteRetour";
import { useSession } from "../contexteSession";
import { messageErreur } from "../messagesErreur";

/**
 * Lot 5.1 : les crédits accordés aux clients (créances) — qui doit combien, depuis quand, pour quels reçus. Le comptable et le patron
 * règlent aussi le plafond de chaque comptoir (même écran que le bureau).
 */
type Onglet = "clients" | "toutes" | "paiements" | "plafonds";
type Paiement = { creance: Creance; USD: string; CDF: string; mode: "CASH" | "MOBILE_MONEY"; reference: string };

const montant = (n: number, d: "USD" | "CDF") => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} ${d === "USD" ? "$" : "FC"}`;
const deux = (usd: number, cdf: number) => [cdf ? montant(cdf, "CDF") : "", usd ? montant(usd, "USD") : ""].filter(Boolean).join(" + ") || "0";
const quand = (iso: string) => new Date(iso).toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lubumbashi" });
const jours = (n: number) => (n === 0 ? "aujourd'hui" : n === 1 ? "depuis 1 jour" : `depuis ${n} jours`);
const cleClient = (c: Creance) => c.clientId ?? `tel:${c.clientTelephone}`;
const VOIENT_SEJOURS: string[] = [Role.COMPTABLE, Role.CAISSIER, Role.PATRON, Role.RECEPTIONNISTE];

export function EcranCredits({ onRetour }: { onRetour: () => void }) {
  const { client, utilisateur } = useSession();
  const reglePlafond = utilisateur.role === Role.COMPTABLE || utilisateur.role === Role.PATRON;
  const [creances, setCreances] = useState<Creance[]>([]);
  const [paiements, setPaiements] = useState<PaiementCreance[]>([]);
  const [paiement, setPaiement] = useState<Paiement | null>(null);
  const [recu, setRecu] = useState<{ paiement: PaiementCreance; creance: Creance } | null>(null);
  const recoitPaiement = (c: Creance) => c.statut === "OUVERTE" && peutOperer(utilisateur) && raisonRefusRolePaiementCreance(utilisateur.role, utilisateur, c.pointDeVenteId) === null;
  const [points, setPoints] = useState<PointDeVente[]>([]);
  const [saisie, setSaisie] = useState<Record<string, { USD: string; CDF: string }>>({});
  const [onglet, setOnglet] = useState<Onglet>("clients");
  const [ouvert, setOuvert] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [chargement, setChargement] = useState(false);
  const [enEnvoi, setEnEnvoi] = useState(false);
  // Lot 5.3 : délai d'alerte (null = jamais en retard), relance en cours de saisie, séjours partis sans payer.
  const [seuil, setSeuil] = useState<number | null>(seuilAlerteCredit(undefined));
  const [saisieSeuil, setSaisieSeuil] = useState("");
  const [relance, setRelance] = useState<{ creance: Creance; moyen: MoyenRelance; note: string } | null>(null);
  const [sejours, setSejours] = useState<SejourNonPaye[]>([]);
  const relancePermise = (c: Creance) => raisonRefusRelance(utilisateur.role, utilisateur, c, "APPEL") === null;

  async function charger() {
    setChargement(true);
    setErreur(null);
    try {
      const [liste, recus, reglages] = await Promise.all([client.listerCreances(), client.listerPaiementsCreances(), client.lireReglagesCredits().catch(() => null)]);
      setCreances(liste);
      setPaiements(recus);
      if (reglages) {
        setSeuil(reglages.joursAlerteCredit);
        setSaisieSeuil(reglages.joursAlerteCredit === null ? "" : String(reglages.joursAlerteCredit));
      }
      if (VOIENT_SEJOURS.includes(utilisateur.role)) setSejours(await client.listerSejoursNonPayes().catch(() => []));
      if (reglePlafond) {
        const liste = (await client.listerPointsDeVente()).filter((p) => p.type !== "MAGASIN" && p.actif);
        setPoints(liste);
        setSaisie(Object.fromEntries(liste.map((p) => [p.id, { USD: p.plafondCreditUSD ?? "", CDF: p.plafondCreditCDF ?? "" }])));
      }
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setChargement(false);
    }
  }

  useEffect(() => {
    void charger();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client]);

  const maintenant = Date.now();
  const lignes = useMemo(() => creanciers(creances.map((c) => ({ ...c, clientId: cleClient(c) })), maintenant), [creances]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = lignes.reduce((t, l) => ({ USD: t.USD + l.du.USD, CDF: t.CDF + l.du.CDF }), { USD: 0, CDF: 0 });

  async function enregistrerPlafond(p: PointDeVente) {
    const s = saisie[p.id] ?? { USD: "", CDF: "" };
    const lire = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".").replace(/\s/g, "")));
    const usd = lire(s.USD), cdf = lire(s.CDF);
    if ((usd !== null && !(usd >= 0)) || (cdf !== null && !(cdf >= 0))) {
      setErreur(MESSAGE_PLAFOND_INVALIDE);
      return;
    }
    setEnEnvoi(true);
    setErreur(null);
    try {
      await client.modifierPlafondCredit(p.id, { plafondCreditUSD: usd, plafondCreditCDF: cdf });
      setMessage(`Plafond de « ${p.nom} » enregistré.`);
      await charger();
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnEnvoi(false);
    }
  }

  function ouvrirPaiement(c: Creance) {
    const r = resteDu(c);
    setRecu(null);
    setMessage(null);
    setErreur(null);
    setPaiement({ creance: c, USD: r.USD ? String(r.USD) : "", CDF: r.CDF ? String(r.CDF) : "", mode: "CASH", reference: "" });
  }

  async function enregistrerPaiement() {
    if (!paiement) return;
    const lire = (v: string, d: "USD" | "CDF") => {
      if (v.trim() === "") return 0;
      const l = lireMontant(v, d as never, { max: 1_000_000_000 });
      return l.ok ? l.valeur : NaN;
    };
    const montant = { USD: lire(paiement.USD, "USD"), CDF: lire(paiement.CDF, "CDF") };
    const refus = raisonRefusPaiementCreance(paiement.creance, montant, paiement.mode);
    if (refus) return setErreur(refus);
    if (paiement.mode === "MOBILE_MONEY" && !paiement.reference.trim()) return setErreur("Indiquez le n° de la transaction Mobile Money.");
    setEnEnvoi(true);
    setErreur(null);
    try {
      const p = await client.payerCreance(paiement.creance.id, {
        montantUSD: montant.USD || undefined,
        montantCDF: montant.CDF || undefined,
        modePaiement: paiement.mode,
        ...(paiement.mode === "MOBILE_MONEY" ? { referencePaiement: paiement.reference.trim() } : {}),
      });
      setRecu({ paiement: p, creance: paiement.creance });
      setPaiement(null);
      setMessage(Number(p.resteUSD) || Number(p.resteCDF) ? "Paiement enregistré. Il compte dans la recette d'aujourd'hui." : "Crédit soldé. Le paiement compte dans la recette d'aujourd'hui.");
      await charger();
    } catch (e) {
      setErreur(messageErreur(e));
    } finally {
      setEnEnvoi(false);
    }
  }

  async function imprimerRecu() {
    if (!recu) return;
    try {
      await imprimerLignes(construireRecuPaiementCredit(recu.paiement, recu.creance, enteteHotel(utilisateur)));
      setMessage("Reçu envoyé à l'imprimante.");
    } catch (e) {
      setErreur(messageErreur(e));
    }
  }

  const puce = (actif: boolean, texte: string, onPress: () => void) => (
    <Pressable key={texte} style={[styles.puce, actif && styles.puceActive]} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: actif }}>
      <Text style={[styles.puceTexte, actif && styles.puceTexteActive]}>{texte}</Text>
    </Pressable>
  );

  async function enregistrerRelance() {
    if (!relance) return;
    setErreur(null);
    try {
      await client.relancerCreance(relance.creance.id, { moyen: relance.moyen, ...(relance.note.trim() ? { note: relance.note.trim() } : {}) });
      setMessage(`Relance de ${relance.creance.clientNom} notée.`);
      setRelance(null);
      await charger();
    } catch (e) {
      setErreur(messageErreur(e));
    }
  }

  /** Appeler ou écrire au client ouvre l'application du téléphone, puis propose de noter la relance sur son plus vieux crédit. */
  function contacter(clientId: string, telephone: string, moyen: "APPEL" | "SMS") {
    const ouvertes = creances.filter((c) => c.statut === "OUVERTE" && cleClient(c) === clientId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const plusVieux = ouvertes[0];
    if (moyen === "APPEL") void Linking.openURL(`tel:${telephone}`);
    else {
      const du = ouvertes.reduce((t, c) => ({ USD: t.USD + resteDu(c).USD, CDF: t.CDF + resteDu(c).CDF }), { USD: 0, CDF: 0 });
      const corps = texteRelance({ nom: plusVieux?.clientNom ?? "", hotel: utilisateur.hotelNom ?? "", du });
      void Linking.openURL(`sms:${telephone}?body=${encodeURIComponent(corps)}`);
    }
    if (plusVieux && relancePermise(plusVieux)) setRelance({ creance: plusVieux, moyen, note: "" });
  }

  async function enregistrerSeuil() {
    const j = saisieSeuil.trim() === "" ? null : Number(saisieSeuil.trim());
    const refus = raisonRefusSeuilAlerteCredit(j);
    if (refus) return setErreur(refus);
    setErreur(null);
    try {
      const r = await client.modifierReglagesCredits({ joursAlerteCredit: j });
      setSeuil(r.joursAlerteCredit);
      setMessage(r.joursAlerteCredit === null ? "Plus d'alerte pour les crédits anciens." : `Alerte au comptable et au patron après ${r.joursAlerteCredit} jours.`);
    } catch (e) {
      setErreur(messageErreur(e));
    }
  }

  const carteCreance = (c: Creance) => {
    const r = resteDu(c);
    return (
      <View key={c.id} style={styles.sousCarte}>
        <View style={styles.ligneEntete}>
          <Text style={styles.nom}>{c.libelle}</Text>
          <Text style={styles.statut}>{LIBELLE_STATUT_CREANCE[c.statut as StatutCreance] ?? c.statut}</Text>
        </View>
        <Text style={styles.detail}>
          {quand(c.createdAt)}
          {c.statut === "OUVERTE" ? ` · ${jours(ancienneteJours(c.createdAt, maintenant))}` : ""} · accordé par {c.accordeeParNom ?? "—"}
        </Text>
        {creditEnRetard(c, seuil, maintenant) && <Text style={styles.erreur}>En retard : à relancer</Text>}
        {c.nombreRelances ? <Text style={styles.detail}>Relancé {c.nombreRelances} fois{c.derniereRelanceLe ? `, la dernière le ${quand(c.derniereRelanceLe)}` : ""}</Text> : null}
        <Text style={styles.detail}>
          Montant {deux(Number(c.montantUSD), Number(c.montantCDF))} · reste <Text style={styles.fort}>{deux(r.USD, r.CDF)}</Text>
        </Text>
        {recoitPaiement(c) && (
          <Pressable style={styles.bouton} onPress={() => ouvrirPaiement(c)} accessibilityRole="button">
            <Text style={styles.boutonTexte}>Recevoir un paiement</Text>
          </Pressable>
        )}
        {relancePermise(c) && (
          <Pressable style={styles.boutonSecondaire} onPress={() => setRelance({ creance: c, moyen: "VISITE", note: "" })} accessibilityRole="button">
            <Text style={styles.boutonSecondaireTexte}>Noter une relance</Text>
          </Pressable>
        )}
      </View>
    );
  };

  return (
    <View style={styles.page}>
      <EnteteMobile />
      <EnteteRetour titre="Crédits" sousTitre="Ce que les clients doivent encore." onRetour={onRetour} />
      <ScrollView contentContainerStyle={styles.contenu} refreshControl={<RefreshControl refreshing={chargement} onRefresh={() => void charger()} />} keyboardShouldPersistTaps="handled">
        {erreur && <Text style={styles.erreur}>{erreur}</Text>}
        {message && <Text style={styles.succes}>{message}</Text>}
        <View style={styles.puces}>
          {puce(onglet === "clients", `À payer${lignes.length ? ` (${lignes.length})` : ""}`, () => setOnglet("clients"))}
          {puce(onglet === "toutes", "Tous les crédits", () => setOnglet("toutes"))}
          {puce(onglet === "paiements", "Paiements reçus", () => setOnglet("paiements"))}
          {reglePlafond && puce(onglet === "plafonds", "Réglages", () => setOnglet("plafonds"))}
        </View>

        {paiement && (
          <View style={styles.carte}>
            <Text style={styles.nom}>Paiement de {paiement.creance.clientNom}</Text>
            <Text style={styles.detail}>
              {paiement.creance.libelle} · reste {deux(resteDu(paiement.creance).USD, resteDu(paiement.creance).CDF)}. L'argent entre dans la recette d'aujourd'hui.
            </Text>
            {(["USD", "CDF"] as const)
              .filter((d) => resteDu(paiement.creance)[d] > 0)
              .map((d) => (
                <View key={d}>
                  <Text style={styles.label}>Payé en {d === "USD" ? "dollars" : "francs"}</Text>
                  <TextInput style={styles.champ} value={paiement[d]} onChangeText={(v) => setPaiement({ ...paiement, [d]: v })} keyboardType="numeric" accessibilityLabel={`Montant payé en ${d === "USD" ? "dollars" : "francs"}`} />
                </View>
              ))}
            <View style={styles.puces}>
              {puce(paiement.mode === "CASH", "Espèces", () => setPaiement({ ...paiement, mode: "CASH" }))}
              {puce(paiement.mode === "MOBILE_MONEY", "Mobile money", () => setPaiement({ ...paiement, mode: "MOBILE_MONEY" }))}
            </View>
            {paiement.mode === "MOBILE_MONEY" && (
              <>
                <Text style={styles.label}>N° de la transaction</Text>
                <TextInput style={styles.champ} value={paiement.reference} onChangeText={(v) => setPaiement({ ...paiement, reference: v })} maxLength={60} accessibilityLabel="Numéro de la transaction Mobile Money" />
              </>
            )}
            <Pressable style={styles.bouton} onPress={() => void enregistrerPaiement()} disabled={enEnvoi} accessibilityRole="button">
              <Text style={styles.boutonTexte}>Enregistrer le paiement</Text>
            </Pressable>
            <Pressable style={styles.boutonSecondaire} onPress={() => setPaiement(null)} accessibilityRole="button">
              <Text style={styles.boutonSecondaireTexte}>Annuler</Text>
            </Pressable>
          </View>
        )}

        {relance && (
          <View style={styles.carte}>
            <Text style={styles.nom}>Relance de {relance.creance.clientNom}</Text>
            <Text style={styles.detail}>{relance.creance.libelle}</Text>
            <View style={styles.puces}>{MOYENS_RELANCE.map((m) => puce(relance.moyen === m, LIBELLE_MOYEN_RELANCE[m], () => setRelance({ ...relance, moyen: m })))}</View>
            <Text style={styles.label}>Ce que le client a répondu (facultatif)</Text>
            <TextInput style={styles.champ} value={relance.note} onChangeText={(v) => setRelance({ ...relance, note: v })} maxLength={300} placeholder="Ex. il passe payer samedi" placeholderTextColor={couleurs.encreFaible} accessibilityLabel="Réponse du client" />
            <Pressable style={styles.bouton} onPress={() => void enregistrerRelance()} accessibilityRole="button">
              <Text style={styles.boutonTexte}>Enregistrer la relance</Text>
            </Pressable>
            <Pressable style={styles.boutonSecondaire} onPress={() => setRelance(null)} accessibilityRole="button">
              <Text style={styles.boutonSecondaireTexte}>Plus tard</Text>
            </Pressable>
          </View>
        )}

        {recu && (
          <View style={styles.carte}>
            <ApercuRecu lignes={construireRecuPaiementCredit(recu.paiement, recu.creance, enteteHotel(utilisateur))} />
            <Pressable style={styles.boutonSecondaire} onPress={() => void imprimerRecu()} accessibilityRole="button">
              <Text style={styles.boutonSecondaireTexte}>Imprimer le reçu</Text>
            </Pressable>
            <Pressable style={styles.boutonSecondaire} onPress={() => setRecu(null)} accessibilityRole="button">
              <Text style={styles.boutonSecondaireTexte}>Fermer</Text>
            </Pressable>
          </View>
        )}

        {onglet === "paiements" &&
          (paiements.length === 0 ? (
            <Text style={styles.detail}>Aucun paiement de crédit reçu pour l'instant.</Text>
          ) : (
            paiements.map((p) => {
              const c = creances.find((x) => x.id === p.creanceId);
              return (
                <Pressable key={p.id} style={styles.carte} onPress={() => c && setRecu({ paiement: p, creance: c })} accessibilityRole="button">
                  <View style={styles.ligneEntete}>
                    <Text style={styles.nom}>{p.clientNom}</Text>
                    <Text style={styles.fort}>{deux(Number(p.montantUSD), Number(p.montantCDF))}</Text>
                  </View>
                  <Text style={styles.detail}>
                    {quand(p.le)} · {p.modePaiement === "CASH" ? "espèces" : `mobile money${p.referencePaiement ? ` ${p.referencePaiement}` : ""}`} · reçu par {p.recuParNom}
                  </Text>
                  <Text style={styles.detail}>{Number(p.resteUSD) || Number(p.resteCDF) ? `Reste ${deux(Number(p.resteUSD), Number(p.resteCDF))}` : "Crédit soldé"}</Text>
                </Pressable>
              );
            })
          ))}

        {onglet === "clients" &&
          (lignes.length === 0 ? (
            <View style={styles.carte}>
              <Text style={styles.nom}>Aucun client ne doit d'argent.</Text>
              <Text style={styles.detail}>Un crédit se donne à l'encaissement d'une table : choisissez « Crédit » et saisissez le nom et le téléphone du client.</Text>
            </View>
          ) : (
            <>
              <View style={styles.carte}>
                <Text style={styles.detail}>Total à recevoir</Text>
                <Text style={styles.gros}>{deux(total.USD, total.CDF)}</Text>
              </View>
              {lignes.map((l) => (
                <View key={l.clientId} style={styles.carte}>
                  <Pressable onPress={() => setOuvert(ouvert === l.clientId ? null : l.clientId)} accessibilityRole="button" accessibilityLabel={`${l.nom}, doit ${deux(l.du.USD, l.du.CDF)}`}>
                    <View style={styles.ligneEntete}>
                      <Text style={styles.nom}>{l.nom}</Text>
                      <Text style={styles.fort}>{deux(l.du.USD, l.du.CDF)}</Text>
                    </View>
                    <Text style={styles.detail}>
                      {l.telephone} · {l.nombre} reçu{l.nombre > 1 ? "s" : ""} · {jours(l.plusAncienne)}
                    </Text>
                    {seuil !== null && l.plusAncienne > seuil && <Text style={styles.erreur}>En retard : à relancer</Text>}
                  </Pressable>
                  <View style={styles.puces}>
                    <Pressable style={[styles.boutonSecondaire, { flex: 1 }]} onPress={() => contacter(l.clientId, l.telephone, "APPEL")} accessibilityRole="button">
                      <Text style={styles.boutonSecondaireTexte}>Appeler</Text>
                    </Pressable>
                    <Pressable style={[styles.boutonSecondaire, { flex: 1 }]} onPress={() => contacter(l.clientId, l.telephone, "SMS")} accessibilityRole="button">
                      <Text style={styles.boutonSecondaireTexte}>Envoyer un SMS</Text>
                    </Pressable>
                  </View>
                  {ouvert === l.clientId && creances.filter((c) => c.statut === "OUVERTE" && cleClient(c) === l.clientId).map(carteCreance)}
                </View>
              ))}
            </>
          ))}

        {onglet === "clients" && sejours.length > 0 && (
          <>
            <Text style={styles.titreSection}>Séjours partis sans payer</Text>
            <Text style={styles.detail}>Le reste s'encaisse à la réception (Séjours › « Encaisser le séjour »), le jour où le client paie.</Text>
            {sejours.map((s) => (
              <View key={s.reservationId} style={styles.carte}>
                <View style={styles.ligneEntete}>
                  <Text style={styles.nom}>{s.nom}</Text>
                  <Text style={styles.fort}>{deux(s.du.USD, s.du.CDF)}</Text>
                </View>
                <Text style={styles.detail}>
                  Chambre {s.chambre} · parti {jours(s.depuis)}
                  {s.telephone ? ` · ${s.telephone}` : ""}
                </Text>
                {seuil !== null && s.depuis > seuil && <Text style={styles.erreur}>En retard : à relancer</Text>}
                {s.telephone ? (
                  <Pressable style={styles.boutonSecondaire} onPress={() => void Linking.openURL(`tel:${s.telephone}`)} accessibilityRole="button">
                    <Text style={styles.boutonSecondaireTexte}>Appeler</Text>
                  </Pressable>
                ) : null}
              </View>
            ))}
          </>
        )}

        {onglet === "toutes" && (creances.length === 0 ? <Text style={styles.detail}>Aucun crédit pour l'instant.</Text> : creances.map(carteCreance))}

        {onglet === "plafonds" && reglePlafond && (
          <>
            <View style={styles.carte}>
              <Text style={styles.nom}>Alerte des crédits anciens</Text>
              <Text style={styles.detail}>Le comptable et le patron sont prévenus (une fois par crédit, à 8 h) quand un crédit attend depuis plus de ce nombre de jours. Vide = jamais.</Text>
              <TextInput style={styles.champ} value={saisieSeuil} onChangeText={setSaisieSeuil} keyboardType="numeric" placeholder="Jamais" placeholderTextColor={couleurs.encreFaible} accessibilityLabel="Nombre de jours avant l'alerte" />
              <Pressable style={styles.bouton} onPress={() => void enregistrerSeuil()} accessibilityRole="button">
                <Text style={styles.boutonTexte}>Enregistrer</Text>
              </Pressable>
            </View>
            <Text style={styles.detail}>Le plafond est ce qu'un même client peut devoir au total à un comptoir. Laissez vide pour ne fixer aucun plafond.</Text>
            {points.map((p) => (
              <View key={p.id} style={styles.carte}>
                <Text style={styles.nom}>{p.nom}</Text>
                {(["USD", "CDF"] as const).map((d) => (
                  <View key={d}>
                    <Text style={styles.label}>Plafond en {d === "USD" ? "dollars" : "francs"}</Text>
                    <TextInput
                      style={styles.champ}
                      value={saisie[p.id]?.[d] ?? ""}
                      onChangeText={(v) => setSaisie({ ...saisie, [p.id]: { ...(saisie[p.id] ?? { USD: "", CDF: "" }), [d]: v } })}
                      placeholder="Aucun"
                      placeholderTextColor={couleurs.encreFaible}
                      keyboardType="numeric"
                      accessibilityLabel={`Plafond de ${p.nom} en ${d === "USD" ? "dollars" : "francs"}`}
                    />
                  </View>
                ))}
                <Pressable style={styles.bouton} onPress={() => void enregistrerPlafond(p)} disabled={enEnvoi} accessibilityRole="button">
                  <Text style={styles.boutonTexte}>Enregistrer</Text>
                </Pressable>
              </View>
            ))}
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
  sousCarte: { borderTopWidth: 1, borderColor: couleurs.bordure, paddingTop: espacements.s2, gap: 2 },
  label: { fontSize: 12, fontWeight: "600", color: couleurs.encreAttenuee, marginTop: espacements.s1 },
  champ: { borderWidth: 1, borderColor: couleurs.bordure, borderRadius: rayons.sm, paddingHorizontal: espacements.s3, minHeight: 44, fontSize: 15, color: couleurs.encre, backgroundColor: couleurs.surface100 },
  ligneEntete: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: espacements.s2 },
  nom: { fontSize: 15, fontWeight: "600", color: couleurs.encre, flexShrink: 1 },
  fort: { fontSize: 15, fontWeight: "800", color: couleurs.encre },
  titreSection: { fontSize: 16, fontWeight: "700", color: couleurs.encre, marginTop: espacements.s3 },
  gros: { fontSize: 20, fontWeight: "800", color: couleurs.encre },
  detail: { fontSize: 13, color: couleurs.encreAttenuee },
  statut: { fontSize: 12, fontWeight: "700", color: couleurs.encreAttenuee },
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
