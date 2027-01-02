import * as React from "react";
import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { CalendarDays } from "lucide-react-native";
import type { CatalogueEspaces, ReservationEspace } from "@hotel-chicago/types";
import {
  LIBELLE_ETAT_PAIEMENT_ESPACE,
  MODE_ESPECES,
  decalerJour,
  instantLubumbashi,
  jourEtHeureLubumbashi,
  libellePeriode,
  libelleTarif,
  lireTarifs,
  modesDeLHotel,
  periodeDepuisSaisie,
  peutFaire,
  peutTenirCaisse,
  prixLocation,
  raisonRefusAjustement,
  raisonRefusModePaiement,
  raisonRefusPaiementEspace,
  raisonRefusReservation,
  semaineDe,
} from "@hotel-chicago/regles";
import { couleurs, espacements, rayons } from "../tokens";
import { useSession } from "../contexteSession";
import { messageErreur } from "../messagesErreur";
import { SelecteurDate } from "../composants/SelecteurDate";

type Devise = "USD" | "CDF";
const montant = (n: number, d: Devise) => `${n.toLocaleString("fr-FR", { minimumFractionDigits: d === "USD" ? 2 : 0, maximumFractionDigits: d === "USD" ? 2 : 0 })} ${d}`;
const heure = (iso: string) => jourEtHeureLubumbashi(iso).heure;
const aujourdhui = () => jourEtHeureLubumbashi(new Date()).jour;
const jourLong = (jour: string) => new Date(`${jour}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const lireNombre = (t: string) => Number(t.trim().replace(/\s/g, "").replace(",", "."));

interface Saisie {
  espaceId: string;
  typeActiviteId: string;
  clientNom: string;
  clientTelephone: string;
  jour: string;
  heureDebut: string;
  heureFin: string;
  invites: string;
  optionIds: string[];
  convenu: string;
  motif: string;
  note: string;
}

/** Lot 7.2 — même écran que le bureau (ReservationsEspaces.tsx) : calendrier de la semaine, réservation, encaissement par la caisse, annulation. */
export function ReservationsEspaces({ catalogue }: { catalogue: CatalogueEspaces }) {
  const { client, utilisateur } = useSession();
  const presents = (utilisateur.rolesPresents as string[] | undefined) ?? ["PATRON", utilisateur.role];
  const reserve = peutFaire(utilisateur.role, "RESERVER_ESPACE", presents);
  const tientCaisse = peutTenirCaisse(utilisateur.role, presents);
  const modes = modesDeLHotel(utilisateur.organisation?.modesPaiement);

  const [lundi, setLundi] = useState(() => semaineDe(aujourdhui())[0]);
  const [liste, setListe] = useState<ReservationEspace[] | null>(null);
  const [choisie, setChoisie] = useState<ReservationEspace | null>(null);
  const [saisie, setSaisie] = useState<Saisie | null>(null);
  const [paiement, setPaiement] = useState<{ montant: string; mode: string; reference: string } | null>(null);
  const [motifAnnulation, setMotifAnnulation] = useState<string | null>(null);
  const [enEnvoi, setEnEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function charger() {
    client
      .listerReservationsEspaces({ du: instantLubumbashi(lundi, 0).toISOString(), au: instantLubumbashi(decalerJour(lundi, 7), 0).toISOString() })
      .then((l) => {
        setListe(l);
        setChoisie((c) => (c ? l.find((r) => r.id === c.id) ?? c : null));
      })
      .catch((e: unknown) => setErreur(messageErreur(e, "Les réservations n'ont pas pu être chargées.")));
  }
  useEffect(charger, [client, lundi]);

  async function executer<T>(action: () => Promise<T>, succes: (r: T) => string): Promise<T | null> {
    setEnEnvoi(true);
    setErreur(null);
    setMessage(null);
    try {
      const r = await action();
      setMessage(succes(r));
      charger();
      return r;
    } catch (e) {
      setErreur(messageErreur(e, "L'opération n'a pas pu être faite. Réessayez."));
      return null;
    } finally {
      setEnEnvoi(false);
    }
  }

  const jours = useMemo(
    () =>
      semaineDe(lundi).map((jour) => {
        const debut = instantLubumbashi(jour, 0);
        const fin = instantLubumbashi(decalerJour(jour, 1), 0);
        return { jour, reservations: (liste ?? []).filter((r) => new Date(r.debut) < fin && new Date(r.fin) > debut) };
      }),
    [liste, lundi]
  );

  const espacesActifs = catalogue.espaces.filter((e) => e.actif && e.tarifs.length > 0);
  const espace = saisie ? catalogue.espaces.find((e) => e.id === saisie.espaceId) : undefined;
  const tarifs = espace ? lireTarifs(espace.tarifs) : [];
  const tarif = saisie ? tarifs.find((t) => t.typeActiviteId === saisie.typeActiviteId) : undefined;
  const periode = saisie ? periodeDepuisSaisie(saisie.jour, saisie.heureDebut, saisie.heureFin) : null;
  const optionsPossibles = catalogue.options.filter((o) => o.actif && (!tarif || o.devise === tarif.devise));
  const detail =
    saisie && tarif && periode
      ? prixLocation(
          tarif,
          { ...periode, invites: Number(saisie.invites) || 0 },
          optionsPossibles.filter((o) => saisie.optionIds.includes(o.id)).map((o) => ({ id: o.id, nom: o.nom, prix: Number(o.prix), devise: o.devise, parInvite: o.parInvite })),
          catalogue.acomptePourcent
        )
      : null;
  const nomActivite = (id: string) => catalogue.activites.find((a) => a.id === id)?.nom ?? "—";

  function nouvelle() {
    const e = espacesActifs[0];
    setSaisie({ espaceId: e?.id ?? "", typeActiviteId: e?.tarifs[0]?.typeActiviteId ?? "", clientNom: "", clientTelephone: "", jour: aujourdhui(), heureDebut: "16:00", heureFin: "23:00", invites: "", optionIds: [], convenu: "", motif: "", note: "" });
    setChoisie(null);
    setErreur(null);
    setMessage(null);
  }

  async function reserver() {
    if (!saisie || !espace) return setErreur("Choisissez l'espace.");
    if (!periode) return setErreur("Indiquez le jour et les heures (ex. 16:00 et 23:00).");
    if (!tarif) return setErreur("Cet espace n'a pas de prix pour cette activité : fixez-le d'abord dans la grille de tarifs.");
    const invites = saisie.invites.trim() ? lireNombre(saisie.invites) : 0;
    const refus = raisonRefusReservation({ clientNom: saisie.clientNom, debut: periode.debut, fin: periode.fin, invites, capacite: espace.capacite, espaceNom: espace.nom });
    if (refus) return setErreur(refus);
    const convenu = saisie.convenu.trim() ? lireNombre(saisie.convenu) : null;
    const refusPrix = detail ? raisonRefusAjustement(detail.total, convenu, saisie.motif) : null;
    if (refusPrix) return setErreur(refusPrix);
    const r = await executer(
      () =>
        client.reserverEspace({
          espaceId: espace.id, typeActiviteId: saisie.typeActiviteId, clientNom: saisie.clientNom.trim(), clientTelephone: saisie.clientTelephone.trim() || null,
          debut: periode.debut.toISOString(), fin: periode.fin.toISOString(), invites,
          optionIds: saisie.optionIds.filter((id) => optionsPossibles.some((o) => o.id === id)),
          montantConvenu: convenu, motifAjustement: saisie.motif.trim() || null, note: saisie.note.trim() || null,
        }),
      (x) => `« ${x.espaceNom} » réservé pour ${x.clientNom}.${x.acompteDu > 0 ? ` Acompte à encaisser : ${montant(x.acompteDu, x.devise)}.` : ""}`
    );
    if (r) {
      setSaisie(null);
      setLundi(semaineDe(jourEtHeureLubumbashi(r.debut).jour)[0]);
      setChoisie(r);
    }
  }

  async function encaisser() {
    if (!choisie || !paiement) return;
    const m = lireNombre(paiement.montant);
    const refus = raisonRefusPaiementEspace(m, choisie.reste, choisie.devise) ?? raisonRefusModePaiement(paiement.mode, paiement.reference, modes);
    if (refus) return setErreur(refus);
    const r = await executer(
      () => client.payerReservationEspace(choisie.id, { montant: m, ...(paiement.mode === MODE_ESPECES ? {} : { modePaiement: paiement.mode, referencePaiement: paiement.reference.trim() }) }),
      (x) => {
        const bon = x.paiements[x.paiements.length - 1]?.numeroBon;
        return `${montant(m, x.devise)} encaissés${bon ? ` — bon d'entrée ${bon} (dans « Caisse centrale »)` : ""}.`;
      }
    );
    if (r) {
      setChoisie(r);
      setPaiement(null);
    }
  }

  async function annuler() {
    if (!choisie || motifAnnulation === null) return;
    if (!motifAnnulation.trim()) return setErreur("Indiquez pourquoi vous annulez cette réservation.");
    const r = await executer(() => client.annulerReservationEspace(choisie.id, motifAnnulation.trim()), (x) => `Réservation de ${x.clientNom} annulée.${x.paye > 0 ? ` ${montant(x.paye, x.devise)} déjà reçus restent à la caisse.` : ""}`);
    if (r) {
      setChoisie(r);
      setMotifAnnulation(null);
    }
  }

  return (
    <>
      {erreur && <Text style={styles.erreur} accessibilityRole="alert">{erreur}</Text>}
      {message && <Text style={styles.succes}>{message}</Text>}

      <View style={styles.ligne}>
        <Pressable style={styles.boutonSecondaire} onPress={() => setLundi((l) => decalerJour(l, -7))} accessibilityRole="button" accessibilityLabel="Semaine d'avant">
          <Text style={styles.boutonSecondaireTexte}>‹</Text>
        </Pressable>
        <Text style={[styles.nom, { flex: 1, textAlign: "center" }]}>
          Semaine du {new Date(`${lundi}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" })}
        </Text>
        <Pressable style={styles.boutonSecondaire} onPress={() => setLundi((l) => decalerJour(l, 7))} accessibilityRole="button" accessibilityLabel="Semaine d'après">
          <Text style={styles.boutonSecondaireTexte}>›</Text>
        </Pressable>
      </View>
      {reserve && !saisie && (
        <Pressable style={[styles.bouton, espacesActifs.length === 0 && { opacity: 0.5 }]} onPress={nouvelle} disabled={espacesActifs.length === 0} accessibilityRole="button">
          <Text style={styles.boutonTexte}>Nouvelle réservation</Text>
        </Pressable>
      )}
      {reserve && espacesActifs.length === 0 && <Text style={styles.detail}>Aucun espace avec un prix : remplissez d'abord la grille de tarifs (onglet « Espaces »).</Text>}

      {saisie && (
        <View style={styles.carte}>
          <Text style={styles.titre}>Nouvelle réservation</Text>
          <Text style={styles.label}>Espace</Text>
          <View style={styles.puces}>
            {espacesActifs.map((e) => (
              <Puce key={e.id} actif={saisie.espaceId === e.id} libelle={e.nom} onPress={() => setSaisie({ ...saisie, espaceId: e.id, typeActiviteId: e.tarifs.some((t) => t.typeActiviteId === saisie.typeActiviteId) ? saisie.typeActiviteId : e.tarifs[0]?.typeActiviteId ?? "", optionIds: [] })} />
            ))}
          </View>
          <Text style={styles.label}>Activité</Text>
          <View style={styles.puces}>
            {tarifs.map((t) => (
              <Puce key={t.typeActiviteId} actif={saisie.typeActiviteId === t.typeActiviteId} libelle={`${nomActivite(t.typeActiviteId)} — ${libelleTarif(t)}`} onPress={() => setSaisie({ ...saisie, typeActiviteId: t.typeActiviteId, optionIds: [] })} />
            ))}
          </View>
          <Text style={styles.label}>Client</Text>
          <TextInput style={styles.champ} value={saisie.clientNom} maxLength={120} onChangeText={(v) => setSaisie({ ...saisie, clientNom: v })} placeholder="Nom du client" placeholderTextColor={couleurs.encreFaible} accessibilityLabel="Nom du client" />
          <TextInput style={styles.champ} value={saisie.clientTelephone} maxLength={30} keyboardType="phone-pad" onChangeText={(v) => setSaisie({ ...saisie, clientTelephone: v })} placeholder="Téléphone (optionnel)" placeholderTextColor={couleurs.encreFaible} accessibilityLabel="Téléphone du client" />
          <Text style={styles.label}>Jour</Text>
          <SelecteurDate valeur={saisie.jour} onChange={(jour) => setSaisie({ ...saisie, jour })} libelle="Jour de l'événement" />
          <View style={styles.ligne}>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>De</Text>
              <TextInput style={styles.champ} value={saisie.heureDebut} keyboardType="numbers-and-punctuation" onChangeText={(v) => setSaisie({ ...saisie, heureDebut: v })} placeholder="16:00" placeholderTextColor={couleurs.encreFaible} accessibilityLabel="Heure de début" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>À</Text>
              <TextInput style={styles.champ} value={saisie.heureFin} keyboardType="numbers-and-punctuation" onChangeText={(v) => setSaisie({ ...saisie, heureFin: v })} placeholder="23:00" placeholderTextColor={couleurs.encreFaible} accessibilityLabel="Heure de fin" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.label}>Invités</Text>
              <TextInput style={styles.champ} value={saisie.invites} keyboardType="number-pad" onChangeText={(v) => setSaisie({ ...saisie, invites: v })} placeholder="0" placeholderTextColor={couleurs.encreFaible} accessibilityLabel="Nombre d'invités" />
            </View>
          </View>
          {periode && <Text style={styles.detail}>Réservé {libellePeriode(periode.debut, periode.fin)} (heure de Lubumbashi).</Text>}

          {optionsPossibles.map((o) => (
            <View key={o.id} style={styles.ligne}>
              <Switch
                value={saisie.optionIds.includes(o.id)}
                onValueChange={(v) => setSaisie({ ...saisie, optionIds: v ? [...saisie.optionIds, o.id] : saisie.optionIds.filter((x) => x !== o.id) })}
                accessibilityLabel={o.nom}
              />
              <Text style={[styles.detail, { flex: 1 }]}>{o.nom} ({montant(Number(o.prix), o.devise)}{o.parInvite ? " par invité" : ""})</Text>
            </View>
          ))}

          {detail && (
            <View style={styles.sousCarte}>
              <Text style={styles.detail}>Location : {detail.libelleUnites} → {montant(detail.location, detail.devise)}</Text>
              {detail.options.map((o) => <Text key={o.id} style={styles.detail}>{o.nom} : {montant(o.montant, detail.devise)}</Text>)}
              <Text style={styles.nom}>Total calculé : {montant(detail.total, detail.devise)}</Text>
              <Text style={styles.detail}>À la réservation ({catalogue.acomptePourcent} %) : {montant(detail.acompte, detail.devise)}</Text>
            </View>
          )}

          <Text style={styles.label}>Prix convenu (si différent)</Text>
          <TextInput style={styles.champ} value={saisie.convenu} keyboardType="decimal-pad" onChangeText={(v) => setSaisie({ ...saisie, convenu: v })} placeholder="Vide = prix calculé" placeholderTextColor={couleurs.encreFaible} accessibilityLabel="Prix convenu" />
          {!!saisie.convenu.trim() && (
            <TextInput style={styles.champ} value={saisie.motif} maxLength={300} onChangeText={(v) => setSaisie({ ...saisie, motif: v })} placeholder="Pourquoi ce prix ?" placeholderTextColor={couleurs.encreFaible} accessibilityLabel="Motif du prix convenu" />
          )}
          {!!saisie.convenu.trim() && detail && lireNombre(saisie.convenu) < detail.total && <Text style={styles.detail}>Une baisse du prix est signalée au patron.</Text>}
          <TextInput style={styles.champ} value={saisie.note} maxLength={500} onChangeText={(v) => setSaisie({ ...saisie, note: v })} placeholder="Note (optionnel)" placeholderTextColor={couleurs.encreFaible} accessibilityLabel="Note" />
          <View style={styles.ligne}>
            <Pressable style={styles.bouton} onPress={reserver} disabled={enEnvoi} accessibilityRole="button">
              <Text style={styles.boutonTexte}>{enEnvoi ? "…" : "Réserver"}</Text>
            </Pressable>
            <Pressable style={styles.boutonSecondaire} onPress={() => setSaisie(null)} accessibilityRole="button">
              <Text style={styles.boutonSecondaireTexte}>Annuler</Text>
            </Pressable>
          </View>
        </View>
      )}

      {choisie && (
        <View style={styles.carte}>
          <Text style={styles.titre}>{choisie.espaceNom} — {choisie.activiteNom}</Text>
          <Text style={styles.nom}>{choisie.clientNom}{choisie.clientTelephone ? ` · ${choisie.clientTelephone}` : ""}</Text>
          <Text style={styles.detail}>{libellePeriode(new Date(choisie.debut), new Date(choisie.fin))}{choisie.invites ? ` · ${choisie.invites} invités` : ""}</Text>
          <Text style={styles.detail}>
            Total {montant(choisie.montantTotal, choisie.devise)}{choisie.montantTotal !== choisie.montantCalcule ? ` (calculé ${montant(choisie.montantCalcule, choisie.devise)} — ${choisie.motifAjustement ?? ""})` : ""}
          </Text>
          <Text style={styles.detail}>Payé {montant(choisie.paye, choisie.devise)} · reste {montant(choisie.reste, choisie.devise)}</Text>
          <Text style={[styles.nom, { color: choisie.statut === "ANNULEE" ? couleurs.encreFaible : choisie.etatPaiement === "SOLDEE" ? couleurs.succes : couleurs.alerte }]}>
            {choisie.statut === "ANNULEE" ? `Annulée : ${choisie.motifAnnulation ?? ""}` : LIBELLE_ETAT_PAIEMENT_ESPACE[choisie.etatPaiement]}
          </Text>
          {choisie.paiements.map((p) => (
            <Text key={p.versementId} style={styles.detail}>
              {p.numeroBon ?? "—"} · {montant(p.montant, choisie.devise)} · {p.modePaiement ?? "Espèces"}{p.referencePaiement ? ` (${p.referencePaiement})` : ""}
            </Text>
          ))}
          {choisie.statut !== "ANNULEE" && (
            <View style={styles.ligne}>
              {tientCaisse && choisie.reste > 0 && !paiement && (
                <Pressable
                  style={styles.bouton}
                  onPress={() => {
                    const du = Math.max(0, Math.round((choisie.acompteDu - choisie.paye) * 100) / 100);
                    setPaiement({ montant: String(du > 0 ? du : choisie.reste).replace(".", ","), mode: MODE_ESPECES, reference: "" });
                  }}
                  accessibilityRole="button"
                >
                  <Text style={styles.boutonTexte}>Encaisser</Text>
                </Pressable>
              )}
              {reserve && motifAnnulation === null && (
                <Pressable style={styles.boutonSecondaire} onPress={() => setMotifAnnulation("")} accessibilityRole="button">
                  <Text style={styles.boutonSecondaireTexte}>Annuler la réservation</Text>
                </Pressable>
              )}
            </View>
          )}
          {!tientCaisse && choisie.statut !== "ANNULEE" && choisie.reste > 0 && <Text style={styles.detail}>L'argent se paie à la caisse : c'est elle qui l'encaisse.</Text>}
          {paiement && (
            <View style={styles.sousCarte}>
              <Text style={styles.label}>Montant reçu ({choisie.devise})</Text>
              <TextInput style={styles.champ} value={paiement.montant} keyboardType="decimal-pad" onChangeText={(v) => setPaiement({ ...paiement, montant: v })} accessibilityLabel="Montant reçu" />
              <View style={styles.puces}>
                {modes.map((m) => <Puce key={m} actif={paiement.mode === m} libelle={m} onPress={() => setPaiement({ ...paiement, mode: m })} />)}
              </View>
              {paiement.mode !== MODE_ESPECES && (
                <TextInput style={styles.champ} value={paiement.reference} maxLength={80} onChangeText={(v) => setPaiement({ ...paiement, reference: v })} placeholder="N° de transaction (obligatoire)" placeholderTextColor={couleurs.encreFaible} accessibilityLabel="Numéro de transaction" />
              )}
              <View style={styles.ligne}>
                <Pressable style={styles.bouton} onPress={encaisser} disabled={enEnvoi} accessibilityRole="button">
                  <Text style={styles.boutonTexte}>{enEnvoi ? "…" : "Enregistrer le paiement"}</Text>
                </Pressable>
                <Pressable style={styles.boutonSecondaire} onPress={() => setPaiement(null)} accessibilityRole="button">
                  <Text style={styles.boutonSecondaireTexte}>Retour</Text>
                </Pressable>
              </View>
            </View>
          )}
          {motifAnnulation !== null && (
            <View style={styles.sousCarte}>
              <TextInput style={styles.champ} value={motifAnnulation} maxLength={300} onChangeText={setMotifAnnulation} placeholder="Pourquoi annuler ?" placeholderTextColor={couleurs.encreFaible} accessibilityLabel="Motif de l'annulation" />
              <View style={styles.ligne}>
                <Pressable style={styles.bouton} onPress={annuler} disabled={enEnvoi} accessibilityRole="button">
                  <Text style={styles.boutonTexte}>Confirmer l'annulation</Text>
                </Pressable>
                <Pressable style={styles.boutonSecondaire} onPress={() => setMotifAnnulation(null)} accessibilityRole="button">
                  <Text style={styles.boutonSecondaireTexte}>Retour</Text>
                </Pressable>
              </View>
            </View>
          )}
          <Pressable style={styles.zoneLien} onPress={() => setChoisie(null)} accessibilityRole="button">
            <Text style={styles.lien}>Fermer</Text>
          </Pressable>
        </View>
      )}

      {liste !== null && liste.length === 0 && (
        <View style={styles.vide}>
          <CalendarDays size={28} color={couleurs.encreFaible} />
          <Text style={styles.detail}>Aucune réservation cette semaine.</Text>
        </View>
      )}
      {jours
        .filter((j) => j.reservations.length > 0)
        .map((j) => (
          <View key={j.jour} style={{ gap: espacements.s2 }}>
            <Text style={[styles.label, { textTransform: "capitalize" }]}>{jourLong(j.jour)}</Text>
            {j.reservations.map((r) => (
              <Pressable
                key={r.id}
                style={[styles.carte, r.statut === "ANNULEE" && { opacity: 0.55 }]}
                onPress={() => {
                  setChoisie(r);
                  setSaisie(null);
                  setPaiement(null);
                  setMotifAnnulation(null);
                }}
                accessibilityRole="button"
                accessibilityLabel={`${r.espaceNom}, ${r.clientNom}`}
              >
                <Text style={styles.nom}>{heure(r.debut)} – {heure(r.fin)} · {r.espaceNom}</Text>
                <Text style={styles.detail}>{r.activiteNom} — {r.clientNom}{r.invites ? ` · ${r.invites} invités` : ""}</Text>
                <Text style={styles.detail}>
                  {montant(r.montantTotal, r.devise)} · {r.statut === "ANNULEE" ? "Annulée" : LIBELLE_ETAT_PAIEMENT_ESPACE[r.etatPaiement]}
                </Text>
              </Pressable>
            ))}
          </View>
        ))}
    </>
  );
}

function Puce({ actif, libelle, onPress }: { actif: boolean; libelle: string; onPress: () => void }) {
  return (
    <Pressable style={[styles.puce, actif && styles.puceActive]} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: actif }}>
      <Text style={[styles.puceTexte, actif && styles.puceTexteActif]}>{libelle}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  carte: { backgroundColor: couleurs.surface200, borderRadius: rayons.lg, borderWidth: 1, borderColor: couleurs.bordure, padding: espacements.s4, gap: espacements.s2 },
  sousCarte: { borderTopWidth: 1, borderTopColor: couleurs.bordure, paddingTop: espacements.s2, gap: espacements.s2 },
  titre: { fontSize: 16, fontWeight: "700", color: couleurs.encre },
  label: { fontSize: 12, fontWeight: "600", color: couleurs.encreAttenuee, marginTop: espacements.s2 },
  champ: { borderWidth: 1, borderColor: couleurs.bordure, borderRadius: rayons.sm, paddingHorizontal: espacements.s3, minHeight: 44, fontSize: 15, color: couleurs.encre, backgroundColor: couleurs.surface100 },
  erreur: { color: couleurs.danger, fontSize: 13 },
  succes: { color: couleurs.succes, fontSize: 13 },
  ligne: { flexDirection: "row", gap: espacements.s2, alignItems: "center", flexWrap: "wrap" },
  puces: { flexDirection: "row", gap: espacements.s1, flexWrap: "wrap" },
  bouton: { flex: 1, minHeight: 44, borderRadius: rayons.sm, backgroundColor: couleurs.bleu, alignItems: "center", justifyContent: "center", paddingHorizontal: espacements.s4 },
  boutonTexte: { color: "#fff", fontWeight: "700", fontSize: 14 },
  boutonSecondaire: { minHeight: 44, minWidth: 44, paddingHorizontal: espacements.s4, borderRadius: rayons.sm, borderWidth: 1, borderColor: couleurs.bordure, justifyContent: "center", alignItems: "center" },
  boutonSecondaireTexte: { color: couleurs.encre, fontWeight: "600" },
  puce: { minHeight: 44, paddingHorizontal: espacements.s3, borderRadius: rayons.sm, borderWidth: 1, borderColor: couleurs.bordure, justifyContent: "center" },
  puceActive: { backgroundColor: couleurs.bleu, borderColor: couleurs.bleu },
  puceTexte: { color: couleurs.encre, fontSize: 13, fontWeight: "600" },
  puceTexteActif: { color: "#fff" },
  nom: { fontSize: 15, fontWeight: "600", color: couleurs.encre },
  detail: { fontSize: 13, color: couleurs.encreAttenuee },
  zoneLien: { minHeight: 44, justifyContent: "center", alignSelf: "flex-start" },
  lien: { fontSize: 13, fontWeight: "600", color: couleurs.bleu },
  vide: { alignItems: "center", gap: espacements.s2, padding: espacements.s5 },
});
