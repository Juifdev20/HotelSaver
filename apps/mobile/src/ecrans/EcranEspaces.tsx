import * as React from "react";
import { useEffect, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { Building2 } from "lucide-react-native";
import { Role, type CatalogueEspaces, type Espace, type ModeTarifEspace, type TarifEspace } from "@hotel-chicago/types";
import { LIBELLE_MODE_TARIF, MODES_TARIF, libelleTarif } from "@hotel-chicago/regles";
import { couleurs, espacements, rayons } from "../tokens";
import { EnteteMobile } from "../composants/EnteteMobile";
import { EnteteRetour } from "../composants/EnteteRetour";
import { useSession } from "../contexteSession";
import { useSyncEtat } from "../hooks/useSyncEtat";
import { messageErreur } from "../messagesErreur";
import { ReservationsEspaces } from "./ReservationsEspaces";

type Devise = "USD" | "CDF";
interface SaisieTarif {
  mode: ModeTarifEspace;
  prix: string;
  devise: Devise;
}
interface SaisieEspace {
  nom: string;
  capacite: string;
  description: string;
  tarifs: Record<string, SaisieTarif>;
}
const ESPACE_VIDE: SaisieEspace = { nom: "", capacite: "", description: "", tarifs: {} };
const TARIF_VIDE: SaisieTarif = { mode: "FORFAIT", prix: "", devise: "USD" };
const lireNombre = (t: string) => Number(t.trim().replace(/\s/g, "").replace(",", "."));

/**
 * Location d'espaces, étape 1 (lot 7.1, 03/01/2027) — même écran que le bureau (EcranEspaces.tsx) : espaces, grille de prix par activité,
 * options payantes et part payée à la réservation. Le patron ou le comptable modifient ; la réception et la caisse consultent. En ligne.
 */
export function EcranEspaces({ onRetour }: { onRetour: () => void }) {
  const { client, utilisateur } = useSession();
  const etatSync = useSyncEtat();
  const gestion = utilisateur.role === Role.PATRON || utilisateur.role === Role.COMPTABLE;
  const [catalogue, setCatalogue] = useState<CatalogueEspaces | null>(null);
  // Lot 7.2 : le calendrier des réservations d'abord.
  const [onglet, setOnglet] = useState<"reservations" | "espaces" | "activites">("reservations");
  const [saisie, setSaisie] = useState<SaisieEspace>(ESPACE_VIDE);
  const [enEdition, setEnEdition] = useState<string | null>(null);
  const [formulaireOuvert, setFormulaireOuvert] = useState(false);
  const [nomActivite, setNomActivite] = useState("");
  const [option, setOption] = useState({ nom: "", prix: "", devise: "USD" as Devise, parInvite: false });
  const [acompte, setAcompte] = useState("");
  const [enEnvoi, setEnEnvoi] = useState(false);
  const [chargement, setChargement] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function charger() {
    setChargement(true);
    client
      .catalogueEspaces()
      .then((c) => {
        setCatalogue(c);
        setAcompte(String(c.acomptePourcent));
        setErreur(null);
      })
      .catch((e: unknown) => setErreur(messageErreur(e, "Le catalogue des espaces n'a pas pu être chargé.")))
      .finally(() => setChargement(false));
  }
  useEffect(charger, [client]);

  async function executer(action: () => Promise<unknown>, succes: string): Promise<boolean> {
    setEnEnvoi(true);
    setErreur(null);
    setMessage(null);
    try {
      await action();
      setMessage(succes);
      charger();
      return true;
    } catch (e) {
      setErreur(messageErreur(e, "Le changement n'a pas pu être fait. Réessayez."));
      return false;
    } finally {
      setEnEnvoi(false);
    }
  }

  const activites = catalogue?.activites ?? [];
  const nomActiviteDe = (id: string) => activites.find((a) => a.id === id)?.nom ?? "Activité supprimée";
  const activitesVisibles = activites.filter((a) => a.actif || saisie.tarifs[a.id]?.prix);

  function majTarif(id: string, champ: Partial<SaisieTarif>) {
    setSaisie((s) => ({ ...s, tarifs: { ...s.tarifs, [id]: { ...(s.tarifs[id] ?? TARIF_VIDE), ...champ } } }));
  }

  function ouvrirEdition(e: Espace | null) {
    setEnEdition(e?.id ?? null);
    setSaisie(
      e
        ? {
            nom: e.nom,
            capacite: e.capacite != null ? String(e.capacite) : "",
            description: e.description ?? "",
            tarifs: Object.fromEntries(e.tarifs.map((t) => [t.typeActiviteId, { mode: t.mode, prix: String(t.prix).replace(".", ","), devise: t.devise }])),
          }
        : ESPACE_VIDE
    );
    setFormulaireOuvert(true);
    setErreur(null);
    setMessage(null);
  }

  async function enregistrerEspace() {
    if (!saisie.nom.trim()) {
      setErreur("Le nom de l'espace est obligatoire.");
      return;
    }
    const capacite = saisie.capacite.trim() ? lireNombre(saisie.capacite) : null;
    if (capacite !== null && !(Number.isInteger(capacite) && capacite > 0)) {
      setErreur("La capacité doit être un nombre entier positif (ou vide).");
      return;
    }
    const tarifs: TarifEspace[] = [];
    for (const [typeActiviteId, t] of Object.entries(saisie.tarifs)) {
      if (!t.prix.trim()) continue;
      const prix = lireNombre(t.prix);
      if (!Number.isFinite(prix) || prix <= 0) {
        setErreur(`Le prix pour « ${nomActiviteDe(typeActiviteId)} » doit être un nombre positif.`);
        return;
      }
      tarifs.push({ typeActiviteId, mode: t.mode, prix, devise: t.devise });
    }
    const donnees = { nom: saisie.nom.trim(), capacite, description: saisie.description.trim() || null, tarifs };
    const ok = await executer(
      () => (enEdition ? client.modifierEspace(enEdition, donnees) : client.creerEspace(donnees)),
      enEdition ? `« ${donnees.nom} » modifié.` : `« ${donnees.nom} » ajouté.`
    );
    if (ok) {
      setSaisie(ESPACE_VIDE);
      setEnEdition(null);
      setFormulaireOuvert(false);
    }
  }

  async function ajouterActivite() {
    if (!nomActivite.trim()) {
      setErreur("Le nom de l'activité est obligatoire.");
      return;
    }
    if (await executer(() => client.creerTypeActivite(nomActivite.trim()), `« ${nomActivite.trim()} » ajoutée.`)) setNomActivite("");
  }

  async function ajouterOption() {
    const prix = lireNombre(option.prix);
    if (!option.nom.trim()) return setErreur("Le nom de l'option est obligatoire.");
    if (!Number.isFinite(prix) || prix <= 0) return setErreur("Le prix de l'option doit être un nombre positif.");
    const ok = await executer(() => client.creerOptionEspace({ nom: option.nom.trim(), prix, devise: option.devise, parInvite: option.parInvite }), `« ${option.nom.trim()} » ajoutée.`);
    if (ok) setOption({ nom: "", prix: "", devise: option.devise, parInvite: false });
  }

  async function reglerAcompte() {
    const p = lireNombre(acompte);
    if (!Number.isInteger(p) || p < 0 || p > 100) return setErreur("L'acompte doit être un pourcentage entier entre 0 et 100.");
    await executer(() => client.reglerEspaces(p), p === 100 ? "Tout le prix sera payé à la réservation." : `Acompte de ${p} % à la réservation.`);
  }

  return (
    <View style={styles.page}>
      <EnteteMobile />
      <EnteteRetour titre="Location d'espaces" sousTitre="Réservations, salles et leurs prix." onRetour={onRetour} />
      <ScrollView contentContainerStyle={styles.contenu} refreshControl={<RefreshControl refreshing={chargement} onRefresh={charger} />} keyboardShouldPersistTaps="handled">
        {!etatSync.enLigne && <Text style={styles.horsLigne}>Hors ligne — le catalogue des espaces demande une connexion.</Text>}
        {!gestion && <Text style={styles.detail}>Consultation seulement : le patron ou le comptable fixent les prix.</Text>}

        <View style={styles.ligneBoutons}>
          <Puce actif={onglet === "reservations"} libelle="Réservations" onPress={() => setOnglet("reservations")} />
          <Puce actif={onglet === "espaces"} libelle="Espaces" onPress={() => setOnglet("espaces")} />
          <Puce actif={onglet === "activites"} libelle="Tarifs et options" onPress={() => setOnglet("activites")} />
        </View>

        {erreur && (
          <Text style={styles.erreur} accessibilityRole="alert">
            {erreur}
          </Text>
        )}
        {message && <Text style={styles.succes}>{message}</Text>}

        {catalogue === null ? null : onglet === "reservations" ? (
          <ReservationsEspaces catalogue={catalogue} />
        ) : onglet === "espaces" ? (
          <>
            {gestion && !formulaireOuvert && (
              <Pressable style={styles.bouton} onPress={() => ouvrirEdition(null)} accessibilityRole="button">
                <Text style={styles.boutonTexte}>Ajouter un espace</Text>
              </Pressable>
            )}
            {gestion && formulaireOuvert && (
              <View style={styles.carte}>
                <Text style={styles.titre}>{enEdition ? "Modifier l'espace" : "Nouvel espace"}</Text>
                <Text style={styles.label}>Nom</Text>
                <TextInput style={styles.champ} value={saisie.nom} maxLength={80} onChangeText={(v) => setSaisie((s) => ({ ...s, nom: v }))} placeholder="Salle A, Terrasse, VIP…" placeholderTextColor={couleurs.encreFaible} accessibilityLabel="Nom de l'espace" />
                <Text style={styles.label}>Capacité (personnes, optionnel)</Text>
                <TextInput style={styles.champ} value={saisie.capacite} keyboardType="number-pad" onChangeText={(v) => setSaisie((s) => ({ ...s, capacite: v }))} accessibilityLabel="Capacité" />
                <Text style={styles.label}>Équipements et détails (optionnel)</Text>
                <TextInput style={styles.champ} value={saisie.description} maxLength={500} onChangeText={(v) => setSaisie((s) => ({ ...s, description: v }))} placeholder="Climatisée, musique gratuite…" placeholderTextColor={couleurs.encreFaible} accessibilityLabel="Équipements et détails" />

                <Text style={styles.label}>Prix selon l'activité</Text>
                {activitesVisibles.length === 0 ? (
                  <Text style={styles.detail}>Créez d'abord vos types d'activité (mariage, réunion…) dans l'onglet « Activités, options, acompte ».</Text>
                ) : (
                  <Text style={styles.detail}>Laissez le prix vide pour une activité que cet espace n'accueille pas.</Text>
                )}
                {activitesVisibles.map((a) => {
                  const t = saisie.tarifs[a.id] ?? TARIF_VIDE;
                  return (
                    <View key={a.id} style={styles.sousCarte}>
                      <Text style={styles.nom}>{a.nom}</Text>
                      <View style={styles.puces}>
                        {MODES_TARIF.map((m) => (
                          <Puce key={m} petit actif={t.mode === m} libelle={LIBELLE_MODE_TARIF[m]} onPress={() => majTarif(a.id, { mode: m })} />
                        ))}
                      </View>
                      <View style={styles.ligneBoutons}>
                        <TextInput style={[styles.champ, { flex: 1 }]} value={t.prix} keyboardType="decimal-pad" onChangeText={(v) => majTarif(a.id, { prix: v })} placeholder="Prix" placeholderTextColor={couleurs.encreFaible} accessibilityLabel={`Prix pour ${a.nom}`} />
                        <Puce actif={t.devise === "USD"} libelle="USD" onPress={() => majTarif(a.id, { devise: "USD" })} />
                        <Puce actif={t.devise === "CDF"} libelle="CDF" onPress={() => majTarif(a.id, { devise: "CDF" })} />
                      </View>
                    </View>
                  );
                })}
                <View style={styles.ligneBoutons}>
                  <Pressable style={styles.bouton} onPress={enregistrerEspace} disabled={enEnvoi} accessibilityRole="button">
                    <Text style={styles.boutonTexte}>{enEnvoi ? "…" : enEdition ? "Enregistrer" : "Ajouter"}</Text>
                  </Pressable>
                  <Pressable style={styles.boutonSecondaire} onPress={() => setFormulaireOuvert(false)} accessibilityRole="button">
                    <Text style={styles.boutonSecondaireTexte}>Annuler</Text>
                  </Pressable>
                </View>
              </View>
            )}

            {catalogue.espaces.length === 0 && (
              <View style={styles.vide}>
                <Building2 size={28} color={couleurs.encreFaible} />
                <Text style={styles.detail}>Aucun espace pour l'instant.</Text>
              </View>
            )}
            {catalogue.espaces.map((e) => (
              <View key={e.id} style={styles.carte}>
                <Text style={[styles.nom, !e.actif && styles.inactif]}>
                  {e.nom}
                  {e.capacite != null ? ` · ${e.capacite} pers.` : ""}
                  {e.actif ? "" : " (désactivé)"}
                </Text>
                {e.description && <Text style={styles.detail}>{e.description}</Text>}
                {e.tarifs.length === 0 ? (
                  <Text style={styles.detail}>Aucun prix</Text>
                ) : (
                  e.tarifs.map((t) => (
                    <Text key={t.typeActiviteId} style={styles.detail}>
                      {nomActiviteDe(t.typeActiviteId)} : {libelleTarif(t)}
                    </Text>
                  ))
                )}
                {gestion && (
                  <View style={styles.ligneBoutons}>
                    <Pressable style={styles.zoneLien} onPress={() => ouvrirEdition(e)} accessibilityRole="button" accessibilityLabel={`Modifier ${e.nom}`}>
                      <Text style={styles.lien}>Modifier</Text>
                    </Pressable>
                    <Pressable
                      style={styles.zoneLien}
                      disabled={enEnvoi}
                      onPress={() => void executer(() => client.modifierEspace(e.id, { actif: !e.actif }), e.actif ? `« ${e.nom} » désactivé.` : `« ${e.nom} » réactivé.`)}
                      accessibilityRole="button"
                    >
                      <Text style={styles.lien}>{e.actif ? "Désactiver" : "Réactiver"}</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            ))}
          </>
        ) : (
          <>
            <View style={styles.carte}>
              <Text style={styles.titre}>Types d'activité</Text>
              <Text style={styles.detail}>Les événements que l'hôtel accueille : chaque espace a un prix par activité.</Text>
              {gestion && (
                <View style={styles.ligneBoutons}>
                  <TextInput style={[styles.champ, { flex: 1 }]} value={nomActivite} maxLength={60} onChangeText={setNomActivite} placeholder="Mariage, réunion…" placeholderTextColor={couleurs.encreFaible} accessibilityLabel="Nouvelle activité" />
                  <Pressable style={styles.boutonSecondaire} onPress={ajouterActivite} disabled={enEnvoi} accessibilityRole="button">
                    <Text style={styles.boutonSecondaireTexte}>Ajouter</Text>
                  </Pressable>
                </View>
              )}
              {activites.map((a) => (
                <View key={a.id} style={styles.ligneBoutons}>
                  <Text style={[styles.detail, { flex: 1 }, !a.actif && styles.inactif]}>
                    {a.nom}
                    {a.actif ? "" : " (désactivée)"}
                  </Text>
                  {gestion && (
                    <Pressable style={styles.zoneLien} disabled={enEnvoi} onPress={() => void executer(() => client.modifierTypeActivite(a.id, { actif: !a.actif }), a.actif ? `« ${a.nom} » désactivée.` : `« ${a.nom} » réactivée.`)} accessibilityRole="button">
                      <Text style={styles.lien}>{a.actif ? "Désactiver" : "Réactiver"}</Text>
                    </Pressable>
                  )}
                </View>
              ))}
            </View>

            <View style={styles.carte}>
              <Text style={styles.titre}>Options payantes</Text>
              <Text style={styles.detail}>Sonorisation, décoration, chaises… Une option « par invité » est multipliée par le nombre d'invités.</Text>
              {gestion && (
                <>
                  <TextInput style={styles.champ} value={option.nom} maxLength={60} onChangeText={(v) => setOption((o) => ({ ...o, nom: v }))} placeholder="Sonorisation" placeholderTextColor={couleurs.encreFaible} accessibilityLabel="Nom de l'option" />
                  <View style={styles.ligneBoutons}>
                    <TextInput style={[styles.champ, { flex: 1 }]} value={option.prix} keyboardType="decimal-pad" onChangeText={(v) => setOption((o) => ({ ...o, prix: v }))} placeholder="Prix" placeholderTextColor={couleurs.encreFaible} accessibilityLabel="Prix de l'option" />
                    <Puce actif={option.devise === "USD"} libelle="USD" onPress={() => setOption((o) => ({ ...o, devise: "USD" }))} />
                    <Puce actif={option.devise === "CDF"} libelle="CDF" onPress={() => setOption((o) => ({ ...o, devise: "CDF" }))} />
                  </View>
                  <View style={styles.ligneBoutons}>
                    <Switch value={option.parInvite} onValueChange={(v) => setOption((o) => ({ ...o, parInvite: v }))} accessibilityLabel="Prix par invité" />
                    <Text style={[styles.detail, { flex: 1 }]}>Par invité</Text>
                    <Pressable style={styles.boutonSecondaire} onPress={ajouterOption} disabled={enEnvoi} accessibilityRole="button">
                      <Text style={styles.boutonSecondaireTexte}>Ajouter</Text>
                    </Pressable>
                  </View>
                </>
              )}
              {catalogue.options.map((o) => (
                <View key={o.id} style={styles.ligneBoutons}>
                  <Text style={[styles.detail, { flex: 1 }, !o.actif && styles.inactif]}>
                    {o.nom} · {Number(o.prix).toLocaleString("fr-FR")} {o.devise}
                    {o.parInvite ? " par invité" : ""}
                    {o.actif ? "" : " (désactivée)"}
                  </Text>
                  {gestion && (
                    <Pressable style={styles.zoneLien} disabled={enEnvoi} onPress={() => void executer(() => client.modifierOptionEspace(o.id, { actif: !o.actif }), o.actif ? `« ${o.nom} » désactivée.` : `« ${o.nom} » réactivée.`)} accessibilityRole="button">
                      <Text style={styles.lien}>{o.actif ? "Désactiver" : "Réactiver"}</Text>
                    </Pressable>
                  )}
                </View>
              ))}
            </View>

            <View style={styles.carte}>
              <Text style={styles.titre}>Payé à la réservation</Text>
              <Text style={styles.detail}>La part du prix payée en réservant (100 % = tout à la réservation).</Text>
              {gestion ? (
                <View style={styles.ligneBoutons}>
                  <TextInput style={[styles.champ, { width: 90 }]} value={acompte} keyboardType="number-pad" onChangeText={setAcompte} accessibilityLabel="Acompte en pourcentage" />
                  <Text style={styles.detail}>%</Text>
                  <Pressable style={styles.boutonSecondaire} onPress={reglerAcompte} disabled={enEnvoi} accessibilityRole="button">
                    <Text style={styles.boutonSecondaireTexte}>Enregistrer</Text>
                  </Pressable>
                </View>
              ) : (
                <Text style={styles.nom}>{catalogue.acomptePourcent} %</Text>
              )}
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}

function Puce({ actif, libelle, onPress, petit }: { actif: boolean; libelle: string; onPress: () => void; petit?: boolean }) {
  return (
    <Pressable style={[styles.puce, actif && styles.puceActive, petit && styles.pucePetite]} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: actif }}>
      <Text style={[styles.puceTexte, actif && styles.puceTexteActif]}>{libelle}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: couleurs.surface100 },
  contenu: { padding: espacements.s4, gap: espacements.s3, paddingBottom: espacements.s7 },
  horsLigne: { color: couleurs.alerte, fontSize: 13 },
  carte: { backgroundColor: couleurs.surface200, borderRadius: rayons.lg, borderWidth: 1, borderColor: couleurs.bordure, padding: espacements.s4, gap: espacements.s2 },
  sousCarte: { borderTopWidth: 1, borderTopColor: couleurs.bordure, paddingTop: espacements.s2, gap: espacements.s2 },
  titre: { fontSize: 16, fontWeight: "700", color: couleurs.encre },
  label: { fontSize: 12, fontWeight: "600", color: couleurs.encreAttenuee, marginTop: espacements.s2 },
  champ: { borderWidth: 1, borderColor: couleurs.bordure, borderRadius: rayons.sm, paddingHorizontal: espacements.s3, minHeight: 44, fontSize: 15, color: couleurs.encre, backgroundColor: couleurs.surface100 },
  erreur: { color: couleurs.danger, fontSize: 13 },
  succes: { color: couleurs.succes, fontSize: 13 },
  ligneBoutons: { flexDirection: "row", gap: espacements.s2, alignItems: "center", flexWrap: "wrap" },
  puces: { flexDirection: "row", gap: espacements.s1, flexWrap: "wrap" },
  bouton: { flex: 1, minHeight: 44, borderRadius: rayons.sm, backgroundColor: couleurs.bleu, alignItems: "center", justifyContent: "center", paddingHorizontal: espacements.s4 },
  boutonTexte: { color: "#fff", fontWeight: "700", fontSize: 14 },
  boutonSecondaire: { minHeight: 44, paddingHorizontal: espacements.s4, borderRadius: rayons.sm, borderWidth: 1, borderColor: couleurs.bordure, justifyContent: "center" },
  boutonSecondaireTexte: { color: couleurs.encre, fontWeight: "600" },
  puce: { minHeight: 44, paddingHorizontal: espacements.s3, borderRadius: rayons.sm, borderWidth: 1, borderColor: couleurs.bordure, justifyContent: "center" },
  pucePetite: { minHeight: 36 },
  puceActive: { backgroundColor: couleurs.bleu, borderColor: couleurs.bleu },
  puceTexte: { color: couleurs.encre, fontSize: 13, fontWeight: "600" },
  puceTexteActif: { color: "#fff" },
  nom: { fontSize: 15, fontWeight: "600", color: couleurs.encre },
  inactif: { color: couleurs.encreFaible },
  detail: { fontSize: 13, color: couleurs.encreAttenuee },
  zoneLien: { minHeight: 44, minWidth: 44, justifyContent: "center", paddingHorizontal: espacements.s2 },
  lien: { fontSize: 13, fontWeight: "600", color: couleurs.bleu },
  vide: { alignItems: "center", gap: espacements.s2, padding: espacements.s5 },
});
