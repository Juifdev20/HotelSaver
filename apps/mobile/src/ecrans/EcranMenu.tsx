import * as React from "react";
import { signalOk } from "../sons/sons";
import { useMemo, useRef, useState } from "react";
import { FlatList, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { ErreurApi, type ClientApi } from "@hotel-chicago/api-client";
import { construireEtiquette, genererEan13Interne } from "@hotel-chicago/receipts";
import { Devise, Produit, Role, TypeProduit, UtilisateurAuthentifie } from "@hotel-chicago/types";
import { Beef, Beer, Camera, Check, Printer, Search, Utensils, UtensilsCrossed } from "lucide-react-native";
import { BoutonAjouterFlottant } from "../composants/BoutonAjouterFlottant";
import { couleurs, espacements, rayons } from "../tokens";
import { formatMontant } from "../formatMontant";
import { EnteteMobile } from "../composants/EnteteMobile";
import { EnteteRetour } from "../composants/EnteteRetour";
import { FeuilleModale } from "../composants/FeuilleModale";
import { SelecteurPhotos, nettoyerImages } from "../composants/SelecteurPhotos";
import { useDonnee } from "../hooks/useDonnee";
import { ScannerCodeBarres } from "../composants/ScannerCodeBarres";
import { imprimerLignes } from "../impression/imprimante";
import { ApercuRecu } from "../composants/ApercuRecu";
import { libelleQuantite, lireMontant, lireQuantite, lireTauxChange, UNITES_MATIERE } from "@hotel-chicago/regles";
import { confirmerAction } from "../confirmer";
import { messageErreur } from "../messagesErreur";
import { ConditionnementProduit } from "../composants/ConditionnementProduit";
import { HistoriquePrix } from "../composants/HistoriquePrix";

export interface EcranMenuProps {
  client: ClientApi;
  utilisateur: UtilisateurAuthentifie;
  onRetour: () => void;
}

interface FormulaireProduit {
  nom: string;
  categorie: string;
  prix: string;
  devise: Devise;
  typeProduit: TypeProduit;
  seuilAlerte: string;
  prixAchat: string;
  quantiteInitiale: string;
  portionsDisponibles: string;
  description: string;
  commandableEnLigne: boolean;
  actif: boolean;
  /** ARTICLE : code du fabricant (scanné) ou EAN-13 interne (généré). */
  codeBarres: string;
  /** Conditionnement d'achat (lot 2) : « Casier » + « 24 » ; vide = acheté à la pièce. */
  nomColis: string;
  piecesParColis: string;
  /** Lot 6.2 : unité d'une matière première (kg, L…) ; vide = à la pièce. */
  unite: string;
  /** Lot 6.3 : fiche technique d'un plat — quantité saisie par matière (vide = pas utilisée). */
  recette: Record<string, string>;
}

const FORMULAIRE_VIDE: FormulaireProduit = {
  nom: "",
  categorie: "",
  prix: "",
  devise: Devise.USD,
  typeProduit: TypeProduit.ARTICLE,
  seuilAlerte: "",
  prixAchat: "",
  quantiteInitiale: "",
  portionsDisponibles: "",
  description: "",
  commandableEnLigne: false,
  actif: true,
  codeBarres: "",
  nomColis: "",
  piecesParColis: "",
  unite: "",
  recette: {},
};

/** Placeholders adaptés au type : un formulaire « plat » ne doit pas suggérer
 * « Coca-Cola » (remonté par le patron : pas professionnel). */
function placeholdersPour(typeProduit: TypeProduit) {
  return typeProduit === TypeProduit.PLAT
    ? { nom: "Poulet braisé", categorie: "Plats" }
    : typeProduit === TypeProduit.MATIERE
      ? { nom: "Poulet (cuisses)", categorie: "Viandes" }
      : { nom: "Coca-Cola", categorie: "Boissons" };
}

/** Menu cafétaria — CAFETARIA en lecture seule, PATRON gère (créer/modifier/
 * supprimer), même matrice que ProduitsController côté API. */
export function EcranMenu({ client, utilisateur, onRetour }: EcranMenuProps) {
  // Fixer les prix : le patron et le comptable (lot 2, tâche FIXER_PRIX) ; les autres postes lisent seulement.
  const peutModifier = utilisateur.role === Role.PATRON || utilisateur.role === Role.COMPTABLE;
  const [historiqueOuvert, setHistoriqueOuvert] = useState(false);
  const { donnee: produits, erreur, enCours, recharger } = useDonnee(() => client.listerProduits(), client);

  const [modaleOuverte, setModaleOuverte] = useState(false);
  const [produitEnEdition, setProduitEnEdition] = useState<Produit | null>(null);
  // Code-barres (08/10/2026) : scan du code fabricant, génération, étiquette.
  const [scannerOuvert, setScannerOuvert] = useState(false);
  const [codeGenere, setCodeGenere] = useState(false);
  const [exemplaires, setExemplaires] = useState("1");
  const [messageEtiquette, setMessageEtiquette] = useState<string | null>(null);
  // Étape « Étiquettes » : juste après l'enregistrement d'un article avec
  // code-barres, ou depuis le bouton « Étiquette » de la liste (réimpression).
  const [etiquette, setEtiquette] = useState<{ produit: Produit; enregistre: boolean } | null>(null);
  const [enImpression, setEnImpression] = useState(false);
  // « Enregistrer » imprime aussi les étiquettes d'un code nouveau (un seul
  // geste pour le patron) : null = nombre automatique, sinon saisi à la main.
  const [nbEtiquettesSaisi, setNbEtiquettesSaisi] = useState<string | null>(null);
  const [messageListe, setMessageListe] = useState<string | null>(null);
  const [formulaire, setFormulaire] = useState<FormulaireProduit>(FORMULAIRE_VIDE);
  // Valeurs à l'ouverture de la feuille : sert à savoir si l'on a modifié quelque chose (toucher le fond ne doit pas tout effacer).
  const formulaireInitial = useRef<{ formulaire: FormulaireProduit; photos: string[] }>({ formulaire: FORMULAIRE_VIDE, photos: [] });
  const [enEnvoi, setEnEnvoi] = useState(false);
  const [erreurFormulaire, setErreurFormulaire] = useState<string | null>(null);
  // Photo du plat (0 ou 1 — max 1) : mêmes gardes-fous que Chambres —
  // `envoyees` pour nettoyer celles abandonnées, `avant` pour ne pas effacer
  // la photo existante si l'édition est annulée.
  const [photos, setPhotos] = useState<string[]>([]);
  const [photosAvant, setPhotosAvant] = useState<string[]>([]);
  const [photosEnvoyees, setPhotosEnvoyees] = useState<string[]>([]);

  // 12/11/2026 : « Menu » devient « Produits » ; deux onglets selon la façon de vendre, recherche et catégories ; le « + » commence par une question claire.
  const [onglet, setOnglet] = useState<"articles" | "plats">("articles");
  const [recherche, setRecherche] = useState("");
  const [categorieFiltre, setCategorieFiltre] = useState<string | null>(null);
  const [choixType, setChoixType] = useState(false);
  const [typeChoisi, setTypeChoisi] = useState<TypeProduit>(TypeProduit.ARTICLE);
  const nbArticles = (produits ?? []).filter((p) => p.typeProduit !== TypeProduit.PLAT).length;
  const nbPlats = (produits ?? []).filter((p) => p.typeProduit === TypeProduit.PLAT).length;
  const dansOnglet = useMemo(() => (produits ?? []).filter((p) => (onglet === "plats") === (p.typeProduit === TypeProduit.PLAT)), [produits, onglet]);
  const categories = useMemo(() => [...new Set(dansOnglet.map((p) => p.categorie.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "fr")), [dansOnglet]);
  const produitsAffiches = useMemo(() => {
    const terme = recherche.trim().toLowerCase();
    return dansOnglet.filter((p) => (!categorieFiltre || p.categorie.trim() === categorieFiltre) && (!terme || p.nom.toLowerCase().includes(terme) || p.categorie.toLowerCase().includes(terme)));
  }, [dansOnglet, categorieFiltre, recherche]);

  function ouvrirCreation(type: TypeProduit = TypeProduit.ARTICLE) {
    const depart = { ...FORMULAIRE_VIDE, typeProduit: type, unite: type === TypeProduit.MATIERE ? "kg" : "" };
    formulaireInitial.current = { formulaire: depart, photos: [] };
    setProduitEnEdition(null);
    setFormulaire(depart);
    setCodeGenere(false);
    setMessageEtiquette(null);
    setNbEtiquettesSaisi(null);
    setPhotos([]);
    setPhotosAvant([]);
    setPhotosEnvoyees([]);
    setErreurFormulaire(null);
    setModaleOuverte(true);
  }

  function ouvrirEdition(produit: Produit) {
    setProduitEnEdition(produit);
    const initial: FormulaireProduit = {
      nom: produit.nom,
      categorie: produit.categorie,
      prix: produit.prix,
      devise: produit.devise,
      typeProduit: produit.typeProduit === TypeProduit.PLAT ? TypeProduit.PLAT : produit.typeProduit === TypeProduit.MATIERE ? TypeProduit.MATIERE : TypeProduit.ARTICLE,
      unite: produit.unite ?? "",
      recette: Object.fromEntries((produit.recette ?? []).map((l) => [l.produitId, String(l.quantite).replace(".", ",")])),
      seuilAlerte: produit.seuilAlerte,
      prixAchat: produit.prixAchat ?? "",
      quantiteInitiale: "",
      portionsDisponibles: produit.portionsDisponibles != null ? String(produit.portionsDisponibles) : "",
      description: produit.description ?? "",
      commandableEnLigne: produit.commandableEnLigne === true,
      actif: produit.actif,
      codeBarres: produit.codeBarres ?? "",
      nomColis: produit.nomColis ?? "",
      piecesParColis: produit.piecesParColis != null ? String(produit.piecesParColis) : "",
    };
    setHistoriqueOuvert(false);
    formulaireInitial.current = { formulaire: initial, photos: produit.photo ? [produit.photo] : [] };
    setFormulaire(initial);
    setCodeGenere(false);
    setMessageEtiquette(null);
    setNbEtiquettesSaisi(null);
    setPhotos(produit.photo ? [produit.photo] : []);
    setPhotosAvant(produit.photo ? [produit.photo] : []);
    setPhotosEnvoyees([]);
    setErreurFormulaire(null);
    setModaleOuverte(true);
  }

  const formulaireModifie =
    JSON.stringify(formulaire) !== JSON.stringify(formulaireInitial.current.formulaire) ||
    JSON.stringify(photos) !== JSON.stringify(formulaireInitial.current.photos);

  /** Fermer sans enregistrer : les images envoyées pendant l'édition ne
   * doivent pas rester orphelines dans le stockage (même pattern que
   * EcranChambres). */
  function fermerModale() {
    void nettoyerImages(client, [], photosEnvoyees, photosAvant);
    setModaleOuverte(false);
  }

  /** EAN-13 interne (préfixe 2) : unique côté serveur ; en cas de collision
   * (409), `enregistrer` en génère un autre et réessaie. */
  function genererCode() {
    setFormulaire((f) => ({ ...f, codeBarres: genererEan13Interne() }));
    setCodeGenere(true);
  }

  /** Étiquette (nom, prix, code-barres) sur l'imprimante configurée — seulement
   * pour un code déjà enregistré, sinon l'étiquette ne serait reconnue nulle part. */
  async function imprimerEtiquette(produit: Produit | null = produitEnEdition) {
    if (!produit?.codeBarres) return;
    setMessageEtiquette(null);
    setEnImpression(true);
    try {
      const n = Math.max(1, Math.round(Number(exemplaires)) || 1);
      await imprimerLignes(construireEtiquette(produit, n));
      setMessageEtiquette(`${n} étiquette${n > 1 ? "s" : ""} envoyée${n > 1 ? "s" : ""} à l'imprimante. Vérifiez qu'elle${n > 1 ? "s sont" : " est"} bien sortie${n > 1 ? "s" : ""} ; sinon, réessayez.`);
    } catch (e) {
      setMessageEtiquette(`Impression impossible : ${messageErreur(e, "l'imprimante n'a pas répondu.")}`);
    } finally {
      setEnImpression(false);
    }
  }

  /** Ouvre l'étape « Étiquettes » ; `exemplairesParDefaut` = une étiquette par
   * article mis en stock à la création. */
  function ouvrirEtiquettes(produit: Produit, enregistre: boolean, exemplairesParDefaut = 1) {
    setExemplaires(String(Math.max(1, exemplairesParDefaut)));
    setMessageEtiquette(null);
    setEtiquette({ produit, enregistre });
  }

  // Code nouveau (création, ou code ajouté/changé) d'un article : ses
  // étiquettes partent à l'imprimante dès l'enregistrement. Une retouche du
  // prix ou du nom (même code) n'imprime rien.
  const codeSaisi = formulaire.codeBarres.replace(/\s+/g, "");
  const codeNouveau =
    formulaire.typeProduit !== TypeProduit.PLAT && codeSaisi !== "" && codeSaisi !== (produitEnEdition?.codeBarres ?? "");
  // Par défaut : une étiquette par article en stock (quantité initiale à la
  // création, stock actuel sinon), au moins 1, sans limite.
  const nbEtiquettesAuto = Math.max(
    1,
    Math.round(Number(produitEnEdition ? produitEnEdition.stockActuel : formulaire.quantiteInitiale) || 1)
  );
  const nbEtiquettesDefaut = codeNouveau ? nbEtiquettesAuto : 0;
  const nbEtiquettes =
    formulaire.typeProduit !== TypeProduit.PLAT && codeSaisi !== ""
      ? Math.max(0, Math.round(Number(nbEtiquettesSaisi ?? nbEtiquettesDefaut)) || 0)
      : 0;

  async function enregistrer(essai = 0): Promise<void> {
    if (!formulaire.nom.trim() || !formulaire.categorie.trim()) {
      setErreurFormulaire("Le nom et la catégorie sont obligatoires.");
      return;
    }
    // Lot 6.2 : une matière première ne se vend pas — pas de prix de vente (0), seulement un prix d'achat.
    const estMatiere = formulaire.typeProduit === TypeProduit.MATIERE;
    const prixLu = estMatiere ? ({ ok: true, valeur: 0 } as const) : lireMontant(formulaire.prix, formulaire.devise, { max: 100_000_000 });
    if (!prixLu.ok) {
      setErreurFormulaire(`Prix : ${prixLu.message}`);
      return;
    }
    const prixNombre = prixLu.valeur;
    const prixAchatLu = formulaire.prixAchat.trim() ? lireMontant(formulaire.prixAchat, formulaire.devise, { max: 100_000_000 }) : null;
    if (prixAchatLu && !prixAchatLu.ok) {
      setErreurFormulaire(`Prix d'achat : ${prixAchatLu.message}`);
      return;
    }
    const seuilLu = formulaire.seuilAlerte.trim() ? lireQuantite(formulaire.seuilAlerte, { autoriserZero: true, max: 1_000_000 }) : null;
    if (seuilLu && !seuilLu.ok) {
      setErreurFormulaire(`Seuil d'alerte : ${seuilLu.message}`);
      return;
    }
    const quantiteInitialeLu = formulaire.quantiteInitiale.trim() ? lireQuantite(formulaire.quantiteInitiale, { autoriserZero: true, max: 1_000_000 }) : null;
    if (quantiteInitialeLu && !quantiteInitialeLu.ok) {
      setErreurFormulaire(`Quantité initiale : ${quantiteInitialeLu.message}`);
      return;
    }
    // Lot 6.3 : fiche technique (plats seulement) — chaque quantité saisie doit être un nombre positif.
    const recette: { produitId: string; quantite: number }[] = [];
    if (formulaire.typeProduit === TypeProduit.PLAT) {
      for (const [produitId, texte] of Object.entries(formulaire.recette)) {
        if (!texte.trim()) continue;
        const q = Number(texte.replace(",", "."));
        if (!Number.isFinite(q) || q <= 0) {
          setErreurFormulaire(`Fiche technique : la quantité de « ${(produits ?? []).find((p) => p.id === produitId)?.nom ?? "la matière"} » doit être un nombre positif.`);
          return;
        }
        recette.push({ produitId, quantite: q });
      }
    }
    setEnEnvoi(true);
    setErreurFormulaire(null);
    try {
      const estPlat = formulaire.typeProduit === TypeProduit.PLAT;
      // Les champs de l'autre type ne sont pas envoyés (un plat n'a ni seuil ni
      // prix d'achat, un article n'a ni description ni publication au site).
      const seuilAlerte = estPlat ? undefined : seuilLu && seuilLu.ok ? seuilLu.valeur : undefined;
      const prixAchat = estPlat ? undefined : prixAchatLu && prixAchatLu.ok ? prixAchatLu.valeur : undefined;
      const description = estPlat ? formulaire.description.trim() || undefined : undefined;
      const commandableEnLigne = estPlat ? formulaire.commandableEnLigne : false;
      // Vide = illimité (on cuisine à la commande) ; null explicite en
      // modification pour repasser un plat en illimité.
      const portions = formulaire.portionsDisponibles.trim();
      const portionsDisponibles = estPlat ? (portions ? Number(portions) : null) : undefined;
      const code = formulaire.codeBarres.replace(/\s+/g, "");
      // Conditionnement : vide = acheté à la pièce (null efface un ancien conditionnement). Contrôlé par le serveur et Ecritures.
      const piecesColis = formulaire.piecesParColis.trim();
      const conditionnement = estPlat
        ? {}
        : piecesColis
          ? { nomColis: formulaire.nomColis.trim(), piecesParColis: Number(piecesColis) }
          : { nomColis: null, piecesParColis: null };
      let enregistre: Produit;
      if (produitEnEdition) {
        enregistre = await client.modifierProduit(produitEnEdition.id, {
          nom: formulaire.nom.trim(),
          categorie: formulaire.categorie.trim(),
          prix: prixNombre,
          devise: formulaire.devise,
          typeProduit: formulaire.typeProduit,
          photo: estPlat ? (photos[0] ?? null) : undefined,
          seuilAlerte,
          prixAchat,
          description,
          commandableEnLigne,
          portionsDisponibles,
          actif: formulaire.actif,
          codeBarres: estPlat ? undefined : code || null,
          ...conditionnement,
          unite: formulaire.typeProduit === TypeProduit.MATIERE ? formulaire.unite || null : undefined,
          recette: estPlat ? recette : undefined,
        });
      } else {
        enregistre = await client.creerProduit({
          nom: formulaire.nom.trim(),
          categorie: formulaire.categorie.trim(),
          prix: prixNombre,
          devise: formulaire.devise,
          typeProduit: formulaire.typeProduit,
          photo: estPlat ? photos[0] : undefined,
          seuilAlerte,
          prixAchat,
          stockActuel: !estPlat && quantiteInitialeLu && quantiteInitialeLu.ok ? quantiteInitialeLu.valeur : undefined,
          description,
          commandableEnLigne,
          portionsDisponibles: estPlat && portions ? Number(portions) : undefined,
          codeBarres: !estPlat && code ? code : undefined,
          ...(piecesColis && !estPlat ? conditionnement : {}),
          unite: formulaire.typeProduit === TypeProduit.MATIERE ? formulaire.unite || null : undefined,
          recette: estPlat && recette.length ? recette : undefined,
        });
      }
      // Enregistré : on ne garde dans le stockage que la photo conservée.
      void nettoyerImages(client, photosAvant, photosEnvoyees, photos);
      setModaleOuverte(false);
      recharger();
      // Un seul geste : les étiquettes du code nouveau partent directement.
      // Si l'impression échoue, le produit reste enregistré et l'écran
      // « Étiquettes » s'ouvre pour réessayer sans rien ressaisir.
      const n = nbEtiquettes;
      if (!estPlat && enregistre.codeBarres && n > 0) {
        setMessageListe(`Impression de ${n} étiquette${n > 1 ? "s" : ""} pour « ${enregistre.nom} »…`);
        try {
          await imprimerLignes(construireEtiquette(enregistre, n));
          setMessageListe(`✓ « ${enregistre.nom} » enregistré — ${n} étiquette${n > 1 ? "s" : ""} envoyée${n > 1 ? "s" : ""} à l'imprimante (vérifiez qu'elle${n > 1 ? "s sont" : " est"} sortie${n > 1 ? "s" : ""}).`);
        } catch (erreurImpression) {
          setMessageListe(null);
          ouvrirEtiquettes(enregistre, true, n);
          setMessageEtiquette(
            `Produit enregistré, mais l'impression a échoué : ${messageErreur(erreurImpression, "l'imprimante n'a pas répondu")}`
          );
        }
      } else {
        setMessageListe(`✓ « ${enregistre.nom} » enregistré.`);
      }
    } catch (e) {
      // Code généré déjà pris (très rare) : un autre, et on réessaie.
      if (e instanceof ErreurApi && e.statusCode === 409 && codeGenere && essai < 3) {
        const nouveau = genererEan13Interne();
        formulaire.codeBarres = nouveau;
        setFormulaire((f) => ({ ...f, codeBarres: nouveau }));
        return enregistrer(essai + 1);
      }
      setErreurFormulaire(messageErreur(e, "Le produit n'a pas pu être enregistré. Réessayez."));
    } finally {
      setEnEnvoi(false);
    }
  }

  /** Supprimer un produit est définitif : on nomme le produit (retour U3). */
  function demanderSuppression() {
    if (!produitEnEdition) return;
    confirmerAction({
      titre: `Supprimer « ${produitEnEdition.nom} » ?`,
      message: `${produitEnEdition.categorie} · ${formatMontant(produitEnEdition.prix, produitEnEdition.devise)}.\nLe produit disparaît du menu et de la caisse. Les ventes déjà faites restent dans les reçus.`,
      libelleConfirmer: "Supprimer le produit",
      libelleRefuser: "Garder",
      destructif: true,
      onConfirmer: supprimer,
    });
  }

  async function supprimer() {
    if (!produitEnEdition || enEnvoi) return;
    setEnEnvoi(true);
    setErreurFormulaire(null);
    try {
      await client.supprimerProduit(produitEnEdition.id);
      // Produit supprimé : sa photo n'est plus référencée nulle part.
      void nettoyerImages(client, photosAvant, photosEnvoyees, []);
      setModaleOuverte(false);
      recharger();
    } catch (e) {
      setErreurFormulaire(messageErreur(e, "Le produit n'a pas pu être supprimé. Réessayez."));
    } finally {
      setEnEnvoi(false);
    }
  }

  return (
    <View style={styles.page}>
      <EnteteMobile />
      <EnteteRetour
        titre="Produits"
        sousTitre={peutModifier ? "Ce que vous vendez et à quel prix" : "Seuls le patron et le comptable modifient les produits."}
        onRetour={onRetour}
      />

      {erreur && (
        <Text style={styles.erreur} accessibilityRole="alert">
          {erreur}
        </Text>
      )}
      {messageListe && (
        <Pressable style={styles.messageListe} onPress={() => setMessageListe(null)} accessibilityRole="button" accessibilityLabel={`${messageListe}. Toucher pour fermer le message`}>
          <Text style={styles.messageListeTexte}>{messageListe}</Text>
        </Pressable>
      )}

      <View style={styles.segments} accessibilityRole="tablist">
        {([["articles", `Articles en stock · ${nbArticles}`], ["plats", `Plats préparés · ${nbPlats}`]] as const).map(([id, nom]) => (
          <Pressable key={id} style={[styles.segment, onglet === id && styles.segmentActif]} onPress={() => { setOnglet(id); setCategorieFiltre(null); }} accessibilityRole="tab" accessibilityLabel={nom} accessibilityState={{ selected: onglet === id }}>
            <Text style={[styles.segmentTexte, onglet === id && styles.segmentTexteActif]}>{nom}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.aideOnglet}>
        {onglet === "articles" ? "Boissons et articles qui se vendent tels quels : le stock baisse à chaque vente." : "Plats cuisinés à la commande : pas de stock à suivre (ou des portions)."}
      </Text>
      <View style={styles.recherche}>
        <Search size={17} color={couleurs.encreFaible} />
        <TextInput style={styles.rechercheSaisie} value={recherche} onChangeText={setRecherche} placeholder="Chercher un produit" placeholderTextColor={couleurs.encreFaible} accessibilityLabel="Chercher un produit" />
      </View>
      {categories.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipsZone} contentContainerStyle={styles.chips}>
          {[null, ...categories].map((c) => (
            <Pressable key={c ?? "toutes"} style={[styles.chip, categorieFiltre === c && styles.chipActif]} onPress={() => setCategorieFiltre(c)} accessibilityRole="button" accessibilityState={{ selected: categorieFiltre === c }}>
              <Text style={[styles.chipTexte, categorieFiltre === c && styles.chipTexteActif]}>{c ?? "Tous"}</Text>
            </Pressable>
          ))}
        </ScrollView>
      )}

      {produits?.length === 0 && (
        <View style={styles.videConteneur}>
          <UtensilsCrossed size={32} color={couleurs.encreFaible} />
          <Text style={styles.videTitre}>Aucun produit enregistré.</Text>
        </View>
      )}
      {produits && produits.length > 0 && produitsAffiches.length === 0 && (
        <View style={styles.videConteneur}>
          <Text style={styles.videTitre}>{recherche || categorieFiltre ? "Aucun produit ne correspond." : onglet === "plats" ? "Aucun plat préparé pour l'instant." : "Aucun article en stock pour l'instant."}</Text>
        </View>
      )}

      <FlatList
        data={produitsAffiches}
        keyExtractor={(p) => p.id}
        contentContainerStyle={styles.liste}
        refreshControl={<RefreshControl refreshing={enCours} onRefresh={recharger} />}
        renderItem={({ item }) => (
          <Pressable
            style={[styles.carte, !item.actif && styles.carteInactive]}
            onPress={() => peutModifier && ouvrirEdition(item)}
            disabled={!peutModifier}
            accessibilityRole={peutModifier ? "button" : undefined}
            accessibilityHint={peutModifier ? "Modifier ce produit" : undefined}
          >
            <View style={styles.carteCorps}>
              {item.typeProduit === TypeProduit.PLAT && item.photo ? (
                <Image source={{ uri: item.photo }} style={styles.vignette} accessibilityIgnoresInvertColors />
              ) : (
                <View style={[styles.vignette, styles.vignetteIcone, item.typeProduit === TypeProduit.PLAT && styles.vignettePlat]}>
                  {item.typeProduit === TypeProduit.PLAT ? <Utensils size={26} color="#2E7D32" /> : <Beer size={26} color={couleurs.bleu} />}
                </View>
              )}
              <View style={styles.carteTextes}>
                <Text style={styles.nom} numberOfLines={2}>{item.nom}</Text>
                <Text style={styles.categorie} numberOfLines={1}>{item.categorie}</Text>
                <View style={styles.badges}>
                  {item.commandableEnLigne && (
                    <View style={styles.badgeSite}>
                      <Text style={styles.badgeSiteTexte}>Sur le site</Text>
                    </View>
                  )}
                  {!item.actif && (
                    <View style={styles.badgeInactif}>
                      <Text style={styles.badgeInactifTexte}>Inactif</Text>
                    </View>
                  )}
                </View>
              </View>
              <View style={styles.carteDroite}>
                <Text style={styles.prix}>{item.typeProduit === TypeProduit.MATIERE ? "Matière" : formatMontant(item.prix, item.devise)}</Text>
                {(() => {
                  const plat = item.typeProduit === TypeProduit.PLAT;
                  const stock = Number(item.stockActuel);
                  const epuise = plat ? item.portionsDisponibles === 0 : stock <= 0;
                  const bas = !plat && !epuise && stock <= Number(item.seuilAlerte);
                  const texte = plat
                    ? item.portionsDisponibles == null
                      ? "À la commande"
                      : item.portionsDisponibles > 0
                        ? `${item.portionsDisponibles} portion${item.portionsDisponibles > 1 ? "s" : ""}`
                        : "Épuisé"
                    : epuise
                      ? "Épuisé"
                      : `${libelleQuantite(item.stockActuel, item.unite)} en stock`;
                  return (
                    <View style={[styles.pastilleStock, epuise ? styles.pastilleEpuise : bas ? styles.pastilleBas : null]}>
                      <Text style={[styles.pastilleStockTexte, epuise ? { color: couleurs.danger } : bas ? { color: couleurs.alerte } : null]}>{texte}</Text>
                    </View>
                  );
                })()}
              </View>
            </View>
            {item.typeProduit !== TypeProduit.PLAT && item.codeBarres && (
              <View style={styles.carteCode}>
                <Text style={styles.codeTexte}>▌▍▌ {item.codeBarres}</Text>
                <Pressable
                  style={styles.boutonEtiquette}
                  onPress={() => ouvrirEtiquettes(item, false)}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={`Imprimer l'étiquette de ${item.nom}`}
                >
                  <Printer size={14} color={couleurs.bleu} />
                  <Text style={styles.boutonCodeTexte}>Étiquette</Text>
                </Pressable>
              </View>
            )}
          </Pressable>
        )}
      />

      <FeuilleModale
        visible={etiquette !== null}
        onFermer={() => setEtiquette(null)}
        titre={etiquette?.enregistre ? "Produit enregistré" : "Imprimer l'étiquette"}
        enCours={enImpression}
      >
        {etiquette && (
          <>
            {etiquette.enregistre && (
              <Text style={styles.confirmation}>
                ✓ « {etiquette.produit.nom} » est enregistré. Imprimez ses étiquettes et collez-les sur les articles pour les scanner à la caisse.
              </Text>
            )}
            <ApercuRecu lignes={construireEtiquette(etiquette.produit, 1)} />
            <Text style={styles.label}>Nombre d'étiquettes</Text>
            <TextInput
              style={styles.champ}
              value={exemplaires}
              onChangeText={setExemplaires}
              keyboardType="number-pad"
              accessibilityLabel="Nombre d'étiquettes"
            />
            {messageEtiquette && (
              <Text style={styles.aideSwitch} accessibilityRole="alert">
                {messageEtiquette}
              </Text>
            )}
            <View style={styles.boutonsModale}>
              <Pressable style={styles.boutonSecondaireEtiquette} onPress={() => setEtiquette(null)} accessibilityRole="button">
                <Text style={styles.boutonCodeTexte}>Terminer</Text>
              </Pressable>
              <Pressable
                style={[styles.bouton, enImpression && { opacity: 0.6 }]}
                onPress={() => void imprimerEtiquette(etiquette.produit)}
                disabled={enImpression}
                accessibilityRole="button"
                accessibilityState={{ disabled: enImpression, busy: enImpression }}
              >
                <Text style={styles.boutonTexte}>{enImpression ? "Impression…" : "Imprimer les étiquettes"}</Text>
              </Pressable>
            </View>
          </>
        )}
      </FeuilleModale>

      <FeuilleModale
        visible={modaleOuverte}
        onFermer={fermerModale}
        titre={produitEnEdition ? "Modifier le produit" : "Nouveau produit"}
        modifie={formulaireModifie}
        enCours={enEnvoi}
        // Boutons TOUJOURS visibles sous le formulaire (hors défilement) : plus besoin de descendre pour « Enregistrer ».
        pied={
          <>
          {erreurFormulaire && (
            <Text style={styles.erreurFormulaire} accessibilityRole="alert">
              {erreurFormulaire}
            </Text>
          )}

          <View style={styles.boutonsModale}>
            {produitEnEdition && (
              <Pressable
                style={styles.boutonDanger}
                onPress={demanderSuppression}
                disabled={enEnvoi}
                accessibilityRole="button"
                accessibilityState={{ disabled: enEnvoi }}
              >
                <Text style={styles.boutonDangerTexte}>Supprimer</Text>
              </Pressable>
            )}
            <Pressable
              style={styles.bouton}
              onPress={() => void enregistrer()}
              disabled={enEnvoi}
              accessibilityRole="button"
              accessibilityState={{ disabled: enEnvoi, busy: enEnvoi }}
            >
              <Text style={styles.boutonTexte}>
                {enEnvoi
                  ? "…"
                  : nbEtiquettes > 0
                    ? `Enregistrer et imprimer ${nbEtiquettes} étiquette${nbEtiquettes > 1 ? "s" : ""}`
                    : "Enregistrer"}
              </Text>
            </Pressable>
          </View>
          </>
        }
      >
        <Text style={styles.label}>Type de produit</Text>
        <View style={styles.selecteurType} accessibilityRole="radiogroup" accessibilityLabel="Type de produit">
          {([
            { valeur: TypeProduit.ARTICLE, titre: "Article en stock", aide: "Bière, soda, snack… se vend tel quel" },
            { valeur: TypeProduit.PLAT, titre: "Plat préparé", aide: "Cuisiné à la commande" },
            { valeur: TypeProduit.MATIERE, titre: "Matière première", aide: "Viande, huile… pour la cuisine" },
          ] as const).map((t) => (
            <Pressable
              key={t.valeur}
              style={[styles.optionType, formulaire.typeProduit === t.valeur && styles.optionTypeActive]}
              onPress={() => setFormulaire((f) => ({ ...f, typeProduit: t.valeur }))}
              accessibilityRole="radio"
              accessibilityState={{ checked: formulaire.typeProduit === t.valeur }}
              accessibilityLabel={`${t.titre}. ${t.aide}`}
            >
              <Text style={[styles.optionTypeTitre, formulaire.typeProduit === t.valeur && styles.optionTypeTitreActif]}>
                {t.titre}
              </Text>
              <Text style={styles.optionTypeAide}>{t.aide}</Text>
            </Pressable>
          ))}
        </View>

        <Text style={styles.label}>Nom</Text>
        <TextInput
          style={styles.champ}
          value={formulaire.nom}
          onChangeText={(v) => setFormulaire((f) => ({ ...f, nom: v }))}
          placeholder={placeholdersPour(formulaire.typeProduit).nom}
          placeholderTextColor={couleurs.encreFaible}
          accessibilityLabel="Nom du produit"
        />

        <Text style={styles.label}>Catégorie</Text>
        <TextInput
          style={styles.champ}
          value={formulaire.categorie}
          onChangeText={(v) => setFormulaire((f) => ({ ...f, categorie: v }))}
          placeholder={placeholdersPour(formulaire.typeProduit).categorie}
          placeholderTextColor={couleurs.encreFaible}
          accessibilityLabel="Catégorie"
        />

        {formulaire.typeProduit === TypeProduit.MATIERE && (
          <>
            <Text style={styles.label}>Unité</Text>
            <View style={[styles.selecteurDevise, { flexWrap: "wrap" }]} accessibilityRole="radiogroup" accessibilityLabel="Unité">
              {UNITES_MATIERE.map((u) => (
                <Pressable
                  key={u}
                  style={[styles.optionDevise, formulaire.unite === u && styles.optionDeviseActive]}
                  onPress={() => setFormulaire((f) => ({ ...f, unite: u }))}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: formulaire.unite === u }}
                  accessibilityLabel={u}
                >
                  <Text style={[styles.optionDeviseTexte, formulaire.unite === u && styles.optionDeviseTexteActif]}>{u}</Text>
                </Pressable>
              ))}
            </View>
            <Text style={styles.aideOnglet}>Une matière ne se vend pas au comptoir : pas de prix de vente. Son prix d'achat et sa devise donnent la valeur du stock.</Text>
          </>
        )}

        <View style={styles.ligneChamps}>
          {formulaire.typeProduit !== TypeProduit.MATIERE && <View style={{ flex: 1 }}>
            <Text style={styles.label}>Prix</Text>
            <TextInput
              style={styles.champ}
              value={formulaire.prix}
              onChangeText={(v) => setFormulaire((f) => ({ ...f, prix: v }))}
              keyboardType="decimal-pad"
              placeholder="0"
              placeholderTextColor={couleurs.encreFaible}
              accessibilityLabel="Prix"
            />
          </View>}
          <View style={styles.selecteurDevise} accessibilityRole="radiogroup" accessibilityLabel="Devise du prix">
            {[Devise.USD, Devise.CDF].map((d) => (
              <Pressable
                key={d}
                style={[styles.optionDevise, formulaire.devise === d && styles.optionDeviseActive]}
                onPress={() => setFormulaire((f) => ({ ...f, devise: d }))}
                accessibilityRole="radio"
                accessibilityState={{ checked: formulaire.devise === d }}
                accessibilityLabel={d === Devise.USD ? "Dollars (USD)" : "Francs congolais (CDF)"}
              >
                <Text style={[styles.optionDeviseTexte, formulaire.devise === d && styles.optionDeviseTexteActif]}>
                  {d}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {formulaire.typeProduit !== TypeProduit.PLAT && (
          <>
            {!produitEnEdition && (
              <>
                <Text style={styles.label}>Quantité initiale en stock (optionnel)</Text>
                <TextInput
                  style={styles.champ}
                  value={formulaire.quantiteInitiale}
                  onChangeText={(v) => setFormulaire((f) => ({ ...f, quantiteInitiale: v }))}
                  keyboardType="decimal-pad"
                  placeholder="0 — ensuite via l'écran Stock"
                  placeholderTextColor={couleurs.encreFaible}
                  accessibilityLabel="Quantité initiale en stock (optionnel)"
                />
              </>
            )}

            <Text style={styles.label}>Seuil d'alerte (optionnel)</Text>
            <TextInput
              style={styles.champ}
              value={formulaire.seuilAlerte}
              onChangeText={(v) => setFormulaire((f) => ({ ...f, seuilAlerte: v }))}
              keyboardType="number-pad"
              placeholder="0"
              placeholderTextColor={couleurs.encreFaible}
              accessibilityLabel="Seuil d'alerte (optionnel)"
            />

            <Text style={styles.label}>Prix d'achat (optionnel)</Text>
            <TextInput
              style={styles.champ}
              value={formulaire.prixAchat}
              onChangeText={(v) => setFormulaire((f) => ({ ...f, prixAchat: v }))}
              keyboardType="decimal-pad"
              placeholder="0.00 — pour calcul de marge"
              placeholderTextColor={couleurs.encreFaible}
              accessibilityLabel="Prix d'achat (optionnel)"
            />

            <ConditionnementProduit
              nomColis={formulaire.nomColis}
              piecesParColis={formulaire.piecesParColis}
              prix={formulaire.prix}
              prixAchat={formulaire.prixAchat}
              devise={formulaire.devise}
              onChange={(champs) => setFormulaire((f) => ({ ...f, ...champs }))}
            />

            <Text style={styles.label}>Code-barres (optionnel)</Text>
            <View style={styles.ligneChamps}>
              <TextInput
                style={[styles.champ, { flex: 1 }]}
                value={formulaire.codeBarres}
                onChangeText={(v) => {
                  setCodeGenere(false);
                  setFormulaire((f) => ({ ...f, codeBarres: v }));
                }}
                keyboardType="number-pad"
                placeholder="Scanner ou générer"
                placeholderTextColor={couleurs.encreFaible}
                accessibilityLabel="Code-barres (optionnel)"
              />
              <Pressable style={styles.boutonCode} onPress={() => setScannerOuvert(true)} accessibilityRole="button" accessibilityLabel="Scanner le code du fabricant">
                <Camera size={18} color={couleurs.bleu} />
              </Pressable>
              <Pressable style={styles.boutonCode} onPress={genererCode} accessibilityRole="button" accessibilityLabel="Générer un code-barres">
                <Text style={styles.boutonCodeTexte}>Générer</Text>
              </Pressable>
            </View>
            <Text style={styles.aideSwitch}>
              Code du fabricant sur l'emballage, sinon « Générer » puis imprimez l'étiquette. Le code ne contient pas le prix.
            </Text>

            <Text style={styles.label}>Nombre d'étiquettes code-barres à imprimer</Text>
            <TextInput
              style={[styles.champ, { width: 90 }]}
              value={nbEtiquettesSaisi ?? String(nbEtiquettesDefaut)}
              onChangeText={setNbEtiquettesSaisi}
              keyboardType="number-pad"
              accessibilityLabel="Nombre d'étiquettes code-barres à imprimer"
            />
            <Text style={styles.aideSwitch}>
              {codeSaisi === ""
                ? "Générez ou scannez d'abord un code : les étiquettes s'impriment à l'enregistrement."
                : "Imprimées automatiquement en appuyant sur Enregistrer. 0 = aucune."}
            </Text>
            {messageEtiquette && (
              <Text style={styles.aideSwitch} accessibilityRole="alert">
                {messageEtiquette}
              </Text>
            )}

            <ScannerCodeBarres
              visible={scannerOuvert}
              mode="unique"
              onCode={(code) => {
                signalOk();
                setCodeGenere(false);
                setFormulaire((f) => ({ ...f, codeBarres: code }));
              }}
              onFermer={() => setScannerOuvert(false)}
            />
          </>
        )}

        {formulaire.typeProduit === TypeProduit.PLAT && (
          <>
            <Text style={styles.label}>Fiche technique (matières pour UN plat)</Text>
            {(produits ?? []).filter((p) => p.typeProduit === TypeProduit.MATIERE && p.actif).length === 0 ? (
              <Text style={styles.aideOnglet}>
                Aucune matière première. Créez d'abord « Poulet (kg) », « Huile (L) »… (type Matière première) pour que chaque plat vendu les retire du stock de la cuisine.
              </Text>
            ) : (
              <>
                <Text style={styles.aideOnglet}>Laissez vide une matière que ce plat n'utilise pas. Chaque plat commandé retire ces quantités du stock de la cuisine.</Text>
                {(produits ?? [])
                  .filter((p) => p.typeProduit === TypeProduit.MATIERE && (p.actif || formulaire.recette[p.id]))
                  .map((m) => (
                    <View key={m.id} style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6 }}>
                      <Text style={{ flex: 1, color: couleurs.encre }}>
                        {m.nom}
                        {m.unite ? ` (${m.unite})` : ""}
                      </Text>
                      <TextInput
                        style={[styles.champ, { width: 90 }]}
                        keyboardType="decimal-pad"
                        value={formulaire.recette[m.id] ?? ""}
                        onChangeText={(t) => setFormulaire((f) => ({ ...f, recette: { ...f.recette, [m.id]: t } }))}
                        placeholder="—"
                        placeholderTextColor={couleurs.encreFaible}
                        accessibilityLabel={`Quantité de ${m.nom} par plat`}
                      />
                    </View>
                  ))}
              </>
            )}
          </>
        )}

        {formulaire.typeProduit === TypeProduit.PLAT && (
          <>
            <SelecteurPhotos
              client={client}
              usage="produit"
              photos={photos}
              max={1}
              onChange={setPhotos}
              onEnvoyee={(url) => setPhotosEnvoyees((l) => [...l, url])}
              libelle="Photo du plat (optionnel, visible sur le site)"
            />

            <Text style={styles.label}>Portions disponibles (optionnel)</Text>
            <TextInput
              style={styles.champ}
              value={formulaire.portionsDisponibles}
              onChangeText={(v) => setFormulaire((f) => ({ ...f, portionsDisponibles: v }))}
              keyboardType="number-pad"
              placeholder="Vide = illimité (cuisine à la commande)"
              placeholderTextColor={couleurs.encreFaible}
              accessibilityLabel="Portions disponibles (optionnel)"
            />

            <Text style={styles.label}>Description sur le site (optionnel)</Text>
            <TextInput
              style={[styles.champ, styles.champMulti]}
              value={formulaire.description}
              onChangeText={(v) => setFormulaire((f) => ({ ...f, description: v }))}
              placeholder="Ex. Poulet braisé, frites et salade"
              placeholderTextColor={couleurs.encreFaible}
              multiline
              accessibilityLabel="Description sur le site (optionnel)"
            />

            <View style={styles.ligneSwitch}>
              <View style={{ flex: 1 }}>
                <Text style={styles.label}>Visible et commandable sur le site</Text>
                <Text style={styles.aideSwitch}>
                  Le plat apparaît dans « Cuisine » du site web de l'hôtel (si la commande en ligne est activée dans Paramètres).
                </Text>
              </View>
              <Switch
                value={formulaire.commandableEnLigne}
                onValueChange={(v) => setFormulaire((f) => ({ ...f, commandableEnLigne: v }))}
                accessibilityLabel="Visible et commandable sur le site"
              />
            </View>
          </>
        )}

        {produitEnEdition && (
          <View style={styles.ligneSwitch}>
            <Text style={styles.label}>Actif à la vente</Text>
            <Switch value={formulaire.actif} onValueChange={(v) => setFormulaire((f) => ({ ...f, actif: v }))} accessibilityLabel="Actif à la vente" />
          </View>
        )}

        {produitEnEdition && (
          <View>
            <Pressable onPress={() => setHistoriqueOuvert((o) => !o)} accessibilityRole="button" style={{ paddingVertical: espacements.s2 }}>
              <Text style={{ color: couleurs.bleu, fontWeight: "700" }}>{historiqueOuvert ? "Masquer l'historique des prix" : "Historique des prix"}</Text>
            </Pressable>
            {historiqueOuvert && <HistoriquePrix client={client} produitId={produitEnEdition.id} />}
          </View>
        )}

      </FeuilleModale>

      {/* FAB bas-droite — modification réservée au PATRON (comme avant). */}
      <FeuilleModale visible={choixType} onFermer={() => setChoixType(false)} titre="Que voulez-vous ajouter ?">
        <Text style={styles.aideOnglet}>Choisissez comment ce produit se vend.</Text>
        {([
          { valeur: TypeProduit.ARTICLE, Icone: Beer, titre: "Article en stock", texte: "Une bière, un soda, une eau, un snack… Il se vend tel quel.", points: ["Le stock baisse à chaque vente", "Code-barres et étiquette de prix", "Alerte quand il en reste peu"] },
          { valeur: TypeProduit.PLAT, Icone: Utensils, titre: "Plat préparé", texte: "Brochettes, riz-haricots… Il est cuisiné à la commande.", points: ["Pas de stock à suivre (ou des portions)", "Part en cuisine si le suivi cuisine est activé", "Peut être commandé sur le site de l'hôtel"] },
          { valeur: TypeProduit.MATIERE, Icone: Beef, titre: "Matière première", texte: "Viande, poulet, poisson, huile… Elle sert à préparer les plats.", points: ["Stock en kg, en litres…", "Livrée par le magasin ou achetée par le restaurant", "Jamais vendue au comptoir"] },
        ] as const).map((t) => {
          const actif = typeChoisi === t.valeur;
          return (
            <Pressable key={t.valeur} style={[styles.grosChoix, actif && styles.grosChoixActif]} onPress={() => setTypeChoisi(t.valeur)} accessibilityRole="radio" accessibilityState={{ checked: actif }} accessibilityLabel={`${t.titre}. ${t.texte}`}>
              <View style={styles.grosChoixEntete}>
                <View style={[styles.grosChoixIcone, actif && { backgroundColor: couleurs.bleu }]}>
                  <t.Icone size={24} color={actif ? "#fff" : couleurs.encreAttenuee} />
                </View>
                <Text style={styles.grosChoixTitre}>{t.titre}</Text>
                {actif && <Check size={20} color={couleurs.bleu} strokeWidth={3} />}
              </View>
              <Text style={styles.grosChoixTexte}>{t.texte}</Text>
              {t.points.map((p) => (
                <Text key={p} style={styles.grosChoixPoint}>
                  ✓ {p}
                </Text>
              ))}
            </Pressable>
          );
        })}
        <Pressable style={styles.bouton} onPress={() => { setChoixType(false); ouvrirCreation(typeChoisi); }} accessibilityRole="button" accessibilityLabel="Continuer">
          <Text style={styles.boutonTexte}>Continuer</Text>
        </Pressable>
      </FeuilleModale>

      {/* FAB bas-droite — modification réservée au PATRON (comme avant). Le « + » pose d'abord la question article ou plat. */}
      {peutModifier && <BoutonAjouterFlottant onPress={() => { setTypeChoisi(onglet === "plats" ? TypeProduit.PLAT : TypeProduit.ARTICLE); setChoixType(true); }} accessibilityLabel="Nouveau produit" />}
    </View>
  );
}

const styles = StyleSheet.create({
  segments: { flexDirection: "row", marginHorizontal: espacements.s4, marginTop: espacements.s2, padding: 4, gap: 4, borderRadius: rayons.md + 4, borderWidth: 1, borderColor: couleurs.bordure, backgroundColor: couleurs.surface200 },
  segment: { flex: 1, minHeight: 42, borderRadius: rayons.sm + 2, alignItems: "center", justifyContent: "center" },
  segmentActif: { backgroundColor: couleurs.navy },
  segmentTexte: { fontSize: 13, fontWeight: "600", color: couleurs.encreAttenuee },
  segmentTexteActif: { color: "#fff", fontWeight: "800" },
  aideOnglet: { fontSize: 12.5, color: couleurs.encreAttenuee, paddingHorizontal: espacements.s4, paddingTop: espacements.s2, lineHeight: 18 },
  recherche: { flexDirection: "row", alignItems: "center", gap: espacements.s2, minHeight: 44, marginHorizontal: espacements.s4, marginTop: espacements.s2, paddingHorizontal: espacements.s3, borderRadius: rayons.sm + 4, borderWidth: 1, borderColor: couleurs.bordure, backgroundColor: couleurs.surface200 },
  rechercheSaisie: { flex: 1, fontSize: 14, color: couleurs.encre, paddingVertical: 0 },
  // Un ScrollView a flexShrink:1 par défaut : sans ceci la rangée de catégories était écrasée par la liste (coupée en deux à l'écran).
  chipsZone: { flexGrow: 0, flexShrink: 0 },
  chips: { gap: espacements.s2, paddingHorizontal: espacements.s4, paddingTop: espacements.s3, paddingBottom: espacements.s1, alignItems: "center" },
  chip: { minHeight: 34, paddingHorizontal: espacements.s3, borderRadius: rayons.pill, borderWidth: 1, borderColor: couleurs.bordure, backgroundColor: couleurs.surface200, justifyContent: "center" },
  chipActif: { backgroundColor: couleurs.bleu, borderColor: couleurs.bleu },
  chipTexte: { fontSize: 13, fontWeight: "700", color: couleurs.encre },
  chipTexteActif: { color: "#fff" },
  grosChoix: { borderWidth: 2, borderColor: couleurs.bordure, borderRadius: rayons.lg + 2, padding: espacements.s3, gap: 4, backgroundColor: couleurs.surface200 },
  grosChoixActif: { borderColor: couleurs.bleu, backgroundColor: couleurs.bleuClair },
  grosChoixEntete: { flexDirection: "row", alignItems: "center", gap: espacements.s3 },
  grosChoixIcone: { width: 46, height: 46, borderRadius: 13, backgroundColor: couleurs.surface100, alignItems: "center", justifyContent: "center" },
  grosChoixTitre: { flex: 1, fontSize: 16.5, fontWeight: "800", color: couleurs.encre },
  grosChoixTexte: { fontSize: 13.5, color: couleurs.encre, marginTop: 4, lineHeight: 19 },
  grosChoixPoint: { fontSize: 12.5, color: couleurs.encreAttenuee },
  page: { flex: 1, backgroundColor: couleurs.surface100 },
  erreur: { color: couleurs.danger, fontSize: 13, paddingHorizontal: espacements.s4 },
  // 88px de marge basse : le FAB ne recouvre pas la dernière carte.
  liste: { padding: espacements.s4, paddingBottom: 110, gap: espacements.s3 },
  videConteneur: { alignItems: "center", padding: espacements.s7, gap: espacements.s2 },
  videTitre: { fontSize: 15, fontWeight: "600", color: couleurs.encre },
  carte: {
    backgroundColor: couleurs.surface200,
    borderRadius: rayons.lg,
    borderWidth: 1,
    borderColor: couleurs.bordure,
    padding: espacements.s3,
    gap: espacements.s2,
  },
  carteInactive: { opacity: 0.6 },
  carteCorps: { flexDirection: "row", alignItems: "center", gap: espacements.s3 },
  vignette: { width: 64, height: 64, borderRadius: rayons.md, backgroundColor: couleurs.surface100 },
  vignetteIcone: { alignItems: "center", justifyContent: "center", backgroundColor: couleurs.bleuClair },
  vignettePlat: { backgroundColor: "#E8F5E9" },
  carteTextes: { flex: 1, gap: 2 },
  badges: { flexDirection: "row", gap: espacements.s1, flexWrap: "wrap", marginTop: 2 },
  carteDroite: { alignItems: "flex-end", gap: 6 },
  pastilleStock: { borderRadius: rayons.pill, paddingHorizontal: espacements.s2, paddingVertical: 3, backgroundColor: couleurs.surface100 },
  pastilleBas: { backgroundColor: couleurs.alerteClair },
  pastilleEpuise: { backgroundColor: couleurs.dangerClair },
  pastilleStockTexte: { fontSize: 12, fontWeight: "700", color: couleurs.encreAttenuee },
  nom: { fontSize: 16, fontWeight: "700", color: couleurs.encre },
  badgeInactif: { backgroundColor: couleurs.dangerClair, borderRadius: rayons.pill, paddingHorizontal: espacements.s2, paddingVertical: 2 },
  badgeInactifTexte: { fontSize: 10, fontWeight: "700", color: couleurs.danger },
  badgeSite: { backgroundColor: couleurs.bleuClair, borderRadius: rayons.pill, paddingHorizontal: espacements.s2, paddingVertical: 2 },
  badgeSiteTexte: { fontSize: 10, fontWeight: "700", color: couleurs.bleu },
  badgePlat: { backgroundColor: "#E8F5E9", borderRadius: rayons.pill, paddingHorizontal: espacements.s2, paddingVertical: 2 },
  badgePlatTexte: { fontSize: 10, fontWeight: "700", color: "#2E7D32" },
  categorie: { fontSize: 13, color: couleurs.encreAttenuee },
  carteBas: { flexDirection: "row", justifyContent: "space-between", marginTop: 4 },
  prix: { fontSize: 16, fontWeight: "700", color: couleurs.encre },
  stock: { fontSize: 13, color: couleurs.encreAttenuee },

  label: { fontSize: 12, fontWeight: "600", color: couleurs.encreAttenuee, marginBottom: espacements.s1 },
  champ: {
    borderWidth: 1,
    borderColor: couleurs.bordure,
    borderRadius: rayons.sm,
    paddingHorizontal: espacements.s3,
    minHeight: 44,
    fontSize: 15,
    color: couleurs.encre,
    backgroundColor: couleurs.surface100,
  },
  ligneChamps: { flexDirection: "row", gap: espacements.s3, alignItems: "flex-end" },
  boutonCode: {
    minHeight: 44,
    paddingHorizontal: espacements.s3,
    borderRadius: rayons.sm,
    borderWidth: 1,
    borderColor: couleurs.bleu,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: couleurs.bleuClair,
  },
  boutonCodeTexte: { color: couleurs.bleu, fontWeight: "700", fontSize: 13 },
  carteCode: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingTop: espacements.s2, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: couleurs.bordure },
  codeTexte: { fontSize: 12, color: couleurs.encreAttenuee, letterSpacing: 1 },
  boutonEtiquette: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: espacements.s2,
    minHeight: 44,
    borderRadius: rayons.sm,
    borderWidth: 1,
    borderColor: couleurs.bleu,
    backgroundColor: couleurs.bleuClair,
  },
  confirmation: { fontSize: 14, color: couleurs.succes, fontWeight: "600" },
  messageListe: {
    marginHorizontal: espacements.s4,
    marginBottom: espacements.s2,
    padding: espacements.s3,
    borderRadius: rayons.sm,
    backgroundColor: couleurs.succesClair,
  },
  messageListeTexte: { fontSize: 14, color: couleurs.encre, fontWeight: "600" },
  boutonSecondaireEtiquette: {
    flex: 1,
    minHeight: 44,
    borderRadius: rayons.sm,
    borderWidth: 1,
    borderColor: couleurs.bordure,
    alignItems: "center",
    justifyContent: "center",
  },
  selecteurDevise: { flexDirection: "row", borderRadius: rayons.sm, overflow: "hidden", borderWidth: 1, borderColor: couleurs.bordure },
  optionDevise: { paddingHorizontal: espacements.s3, minHeight: 44, alignItems: "center", justifyContent: "center" },
  optionDeviseActive: { backgroundColor: couleurs.bleu },
  optionDeviseTexte: { fontSize: 13, fontWeight: "700", color: couleurs.encre },
  optionDeviseTexteActif: { color: "#fff" },
  champMulti: { minHeight: 72, paddingTop: espacements.s3, textAlignVertical: "top" },
  selecteurType: { flexDirection: "row", gap: espacements.s2, marginBottom: espacements.s2 },
  optionType: {
    flex: 1,
    borderWidth: 1,
    borderColor: couleurs.bordure,
    borderRadius: rayons.sm,
    padding: espacements.s3,
    gap: 2,
    backgroundColor: couleurs.surface100,
  },
  optionTypeActive: { borderColor: couleurs.bleu, backgroundColor: couleurs.bleuClair },
  optionTypeTitre: { fontSize: 14, fontWeight: "700", color: couleurs.encre },
  optionTypeTitreActif: { color: couleurs.bleu },
  optionTypeAide: { fontSize: 12, color: couleurs.encreFaible },
  aideSwitch: { fontSize: 12, color: couleurs.encreFaible },
  ligneSwitch: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  erreurFormulaire: { color: couleurs.danger, fontSize: 13 },
  boutonsModale: { flexDirection: "row", gap: espacements.s3 },
  boutonDanger: {
    flex: 1,
    minHeight: 44,
    borderRadius: rayons.sm,
    borderWidth: 1,
    borderColor: couleurs.danger,
    alignItems: "center",
    justifyContent: "center",
  },
  boutonDangerTexte: { color: couleurs.danger, fontWeight: "700", fontSize: 14 },
  bouton: { flex: 1, minHeight: 44, borderRadius: rayons.sm, backgroundColor: couleurs.bleu, alignItems: "center", justifyContent: "center" },
  boutonTexte: { color: "#fff", fontWeight: "700", fontSize: 14 },
});
