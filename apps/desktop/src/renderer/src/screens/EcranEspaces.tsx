import * as React from "react";
import { useEffect, useState } from "react";
import type { ClientApi } from "@hotel-chicago/api-client";
import { Role, type CatalogueEspaces, type Espace, type ModeTarifEspace, type OptionEspace, type ProfilConnecte, type TarifEspace, type TypeActivite } from "@hotel-chicago/types";
import { LIBELLE_MODE_TARIF, MODES_TARIF, libelleTarif } from "@hotel-chicago/regles";
import { Button, StatusBadge } from "@hotel-chicago/ui";
import { Building2 } from "lucide-react";
import { ReservationsEspaces } from "./ReservationsEspaces";

type Devise = "USD" | "CDF";

/** Une ligne de la grille en cours de saisie : prix vide = pas de prix pour cette activité. */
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
 * Location d'espaces, étape 1 (lot 7.1, 03/01/2027) : le catalogue de l'hôtel. Chaque hôtel crée ses espaces (salle A, terrasse…), ses types
 * d'activité (mariage, réunion…) et, pour chaque espace, un prix par activité avec sa façon de calculer (forfait, par heure, par invité…).
 * Rien n'est écrit dans le code. Le patron ou le comptable le tiennent ; la réception et la caisse le lisent.
 */
export function EcranEspaces({ client, utilisateur }: { client: ClientApi; utilisateur: ProfilConnecte }) {
  const gestion = utilisateur.role === Role.PATRON || utilisateur.role === Role.COMPTABLE;
  const [catalogue, setCatalogue] = useState<CatalogueEspaces | null>(null);
  // Lot 7.2 : le calendrier des réservations d'abord (c'est ce qui sert chaque jour).
  const [onglet, setOnglet] = useState<"reservations" | "espaces" | "activites">("reservations");
  const [saisie, setSaisie] = useState<SaisieEspace>(ESPACE_VIDE);
  const [enEdition, setEnEdition] = useState<string | null>(null);
  const [nomActivite, setNomActivite] = useState("");
  const [option, setOption] = useState({ nom: "", prix: "", devise: "USD" as Devise, parInvite: false });
  const [acompte, setAcompte] = useState("");
  const [enEnvoi, setEnEnvoi] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  function charger() {
    client
      .catalogueEspaces()
      .then((c) => {
        setCatalogue(c);
        setAcompte(String(c.acomptePourcent));
      })
      .catch((e: Error) => setErreur(e.message));
  }
  useEffect(charger, [client]);

  async function executer(action: () => Promise<unknown>, succes: string) {
    setEnEnvoi(true);
    setErreur(null);
    setMessage(null);
    try {
      await action();
      setMessage(succes);
      charger();
      return true;
    } catch (e) {
      setErreur(e instanceof Error ? e.message : "Erreur inconnue.");
      return false;
    } finally {
      setEnEnvoi(false);
    }
  }

  const activites = catalogue?.activites ?? [];
  const nomActiviteDe = (id: string) => activites.find((a) => a.id === id)?.nom ?? "Activité supprimée";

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
    const ok = enEdition
      ? await executer(() => client.modifierEspace(enEdition, donnees), `✓ « ${donnees.nom} » modifié.`)
      : await executer(() => client.creerEspace(donnees), `✓ « ${donnees.nom} » ajouté.`);
    if (ok) {
      setSaisie(ESPACE_VIDE);
      setEnEdition(null);
    }
  }

  function modifierEspace(e: Espace) {
    setEnEdition(e.id);
    setSaisie({
      nom: e.nom,
      capacite: e.capacite != null ? String(e.capacite) : "",
      description: e.description ?? "",
      tarifs: Object.fromEntries(e.tarifs.map((t) => [t.typeActiviteId, { mode: t.mode, prix: String(t.prix).replace(".", ","), devise: t.devise }])),
    });
    setErreur(null);
    setMessage(null);
  }

  function majTarif(activiteId: string, champ: Partial<SaisieTarif>) {
    setSaisie((s) => ({ ...s, tarifs: { ...s.tarifs, [activiteId]: { ...(s.tarifs[activiteId] ?? TARIF_VIDE), ...champ } } }));
  }

  async function ajouterActivite() {
    if (!nomActivite.trim()) {
      setErreur("Le nom de l'activité est obligatoire.");
      return;
    }
    if (await executer(() => client.creerTypeActivite(nomActivite.trim()), `✓ « ${nomActivite.trim()} » ajoutée.`)) setNomActivite("");
  }

  async function ajouterOption() {
    const prix = lireNombre(option.prix);
    if (!option.nom.trim()) {
      setErreur("Le nom de l'option est obligatoire.");
      return;
    }
    if (!Number.isFinite(prix) || prix <= 0) {
      setErreur("Le prix de l'option doit être un nombre positif.");
      return;
    }
    const ok = await executer(
      () => client.creerOptionEspace({ nom: option.nom.trim(), prix, devise: option.devise, parInvite: option.parInvite }),
      `✓ « ${option.nom.trim()} » ajoutée.`
    );
    if (ok) setOption({ nom: "", prix: "", devise: option.devise, parInvite: false });
  }

  async function reglerAcompte() {
    const p = lireNombre(acompte);
    if (!Number.isInteger(p) || p < 0 || p > 100) {
      setErreur("L'acompte doit être un pourcentage entier entre 0 et 100.");
      return;
    }
    await executer(() => client.reglerEspaces(p), p === 100 ? "✓ Tout le prix sera payé à la réservation." : `✓ Acompte de ${p} % à la réservation.`);
  }

  const activitesActives = activites.filter((a) => a.actif || saisie.tarifs[a.id]?.prix);

  return (
    <div className="page">
      <header className="page__entete">
        <div>
          <h1 className="hc-text-display-md page__titre">Location d'espaces</h1>
          <p className="hc-text-body page__sous-titre">
            Le calendrier des réservations, vos salles et terrasses, et leurs prix selon l'activité.{gestion ? "" : " Consultation seulement : le patron ou le comptable fixent les prix."}
          </p>
        </div>
      </header>

      <div className="puces" role="tablist" style={{ display: "flex", gap: "var(--hc-space-2)" }}>
        <button type="button" className="puce" aria-pressed={onglet === "reservations"} onClick={() => setOnglet("reservations")}>
          Réservations
        </button>
        <button type="button" className="puce" aria-pressed={onglet === "espaces"} onClick={() => setOnglet("espaces")}>
          Espaces
        </button>
        <button type="button" className="puce" aria-pressed={onglet === "activites"} onClick={() => setOnglet("activites")}>
          Activités, options et acompte
        </button>
      </div>

      {erreur && (
        <p role="alert" className="hc-text-body texte-erreur">
          {erreur}
        </p>
      )}
      {message && (
        <p role="status" className="hc-text-body texte-succes">
          {message}
        </p>
      )}

      {catalogue === null ? (
        <p className="hc-text-body texte-discret">Chargement…</p>
      ) : onglet === "reservations" ? (
        <ReservationsEspaces client={client} utilisateur={utilisateur} catalogue={catalogue} />
      ) : onglet === "espaces" ? (
        <>
          {gestion && (
            <div className="carte-formulaire formulaire" role="region" aria-label={enEdition ? "Modifier l'espace" : "Nouvel espace"}>
              <span className="hc-text-label">{enEdition ? "Modifier l'espace" : "Ajouter un espace"}</span>
              <div className="champs-grille">
                <div className="champ">
                  <label className="hc-text-label" htmlFor="espace-nom">
                    Nom
                  </label>
                  <input id="espace-nom" value={saisie.nom} onChange={(e) => setSaisie((s) => ({ ...s, nom: e.target.value }))} placeholder="Salle A, Terrasse, VIP…" />
                </div>
                <div className="champ">
                  <label className="hc-text-label" htmlFor="espace-capacite">
                    Capacité (personnes)
                  </label>
                  <input id="espace-capacite" inputMode="numeric" value={saisie.capacite} onChange={(e) => setSaisie((s) => ({ ...s, capacite: e.target.value }))} placeholder="Facultatif" />
                </div>
                <div className="champ">
                  <label className="hc-text-label" htmlFor="espace-description">
                    Équipements et détails
                  </label>
                  <input
                    id="espace-description"
                    value={saisie.description}
                    onChange={(e) => setSaisie((s) => ({ ...s, description: e.target.value }))}
                    placeholder="Climatisée, musique gratuite, 2 toilettes…"
                  />
                </div>
              </div>

              <span className="hc-text-label">Prix selon l'activité</span>
              {activitesActives.length === 0 ? (
                <p className="hc-text-caption texte-discret">
                  Créez d'abord vos types d'activité (mariage, réunion…) dans l'onglet « Activités, options et acompte ».
                </p>
              ) : (
                <>
                  <p className="hc-text-caption texte-discret">Laissez le prix vide pour une activité que cet espace n'accueille pas.</p>
                  <table className="tableau">
                    <thead>
                      <tr>
                        <th>Activité</th>
                        <th>Façon de calculer</th>
                        <th>Prix</th>
                        <th>Devise</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activitesActives.map((a) => {
                        const t = saisie.tarifs[a.id] ?? TARIF_VIDE;
                        return (
                          <tr key={a.id}>
                            <td>{a.nom}</td>
                            <td>
                              <select aria-label={`Façon de calculer pour ${a.nom}`} value={t.mode} onChange={(e) => majTarif(a.id, { mode: e.target.value as ModeTarifEspace })}>
                                {MODES_TARIF.map((m) => (
                                  <option key={m} value={m}>
                                    {LIBELLE_MODE_TARIF[m]}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td>
                              <input aria-label={`Prix pour ${a.nom}`} inputMode="decimal" value={t.prix} onChange={(e) => majTarif(a.id, { prix: e.target.value })} placeholder="—" />
                            </td>
                            <td>
                              <select aria-label={`Devise pour ${a.nom}`} value={t.devise} onChange={(e) => majTarif(a.id, { devise: e.target.value as Devise })}>
                                <option value="USD">USD</option>
                                <option value="CDF">CDF</option>
                              </select>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </>
              )}

              <div style={{ display: "flex", gap: "var(--hc-space-2)" }}>
                <Button type="button" onClick={() => void enregistrerEspace()} disabled={enEnvoi}>
                  {enEnvoi ? "…" : enEdition ? "Enregistrer" : "Ajouter"}
                </Button>
                {enEdition && (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      setEnEdition(null);
                      setSaisie(ESPACE_VIDE);
                    }}
                  >
                    Annuler
                  </Button>
                )}
              </div>
            </div>
          )}

          {catalogue.espaces.length === 0 ? (
            <div className="etat-vide">
              <Building2 size={32} aria-hidden="true" />
              <p className="hc-text-body">Aucun espace pour l'instant.{gestion ? " Ajoutez le premier ci-dessus." : ""}</p>
            </div>
          ) : (
            <table className="tableau">
              <thead>
                <tr>
                  <th>Espace</th>
                  <th>Capacité</th>
                  <th>Prix</th>
                  <th>État</th>
                  {gestion && <th />}
                </tr>
              </thead>
              <tbody>
                {catalogue.espaces.map((e) => (
                  <tr key={e.id}>
                    <td>
                      <strong>{e.nom}</strong>
                      {e.description && <div className="hc-text-caption texte-discret">{e.description}</div>}
                    </td>
                    <td>{e.capacite != null ? `${e.capacite} pers.` : "—"}</td>
                    <td>
                      {e.tarifs.length === 0
                        ? "Aucun prix"
                        : e.tarifs.map((t) => (
                            <div key={t.typeActiviteId} className="hc-text-body">
                              {nomActiviteDe(t.typeActiviteId)} : {libelleTarif(t)}
                            </div>
                          ))}
                    </td>
                    <td>
                      <StatusBadge tone={e.actif ? "success" : "neutral"} label={e.actif ? "Actif" : "Désactivé"} />
                    </td>
                    {gestion && (
                      <td style={{ display: "flex", gap: "var(--hc-space-2)" }}>
                        <Button type="button" variant="secondary" onClick={() => modifierEspace(e)} disabled={enEnvoi}>
                          Modifier
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={enEnvoi}
                          onClick={() => void executer(() => client.modifierEspace(e.id, { actif: !e.actif }), e.actif ? `« ${e.nom} » désactivé.` : `« ${e.nom} » réactivé.`)}
                        >
                          {e.actif ? "Désactiver" : "Réactiver"}
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      ) : (
        <>
          <section className="carte-formulaire formulaire" aria-label="Types d'activité">
            <span className="hc-text-label">Types d'activité</span>
            <p className="hc-text-caption texte-discret">Les événements que l'hôtel accueille : chaque espace a un prix par activité.</p>
            {gestion && (
              <div style={{ display: "flex", gap: "var(--hc-space-2)", alignItems: "end" }}>
                <div className="champ" style={{ flex: 1 }}>
                  <label className="hc-text-label" htmlFor="activite-nom">
                    Nouvelle activité
                  </label>
                  <input id="activite-nom" value={nomActivite} onChange={(e) => setNomActivite(e.target.value)} placeholder="Mariage, réunion, anniversaire…" />
                </div>
                <Button type="button" onClick={() => void ajouterActivite()} disabled={enEnvoi}>
                  Ajouter
                </Button>
              </div>
            )}
            <ListeActivites activites={activites} gestion={gestion} enEnvoi={enEnvoi} onBasculer={(a) => void executer(() => client.modifierTypeActivite(a.id, { actif: !a.actif }), a.actif ? `« ${a.nom} » désactivée.` : `« ${a.nom} » réactivée.`)} />
          </section>

          <section className="carte-formulaire formulaire" aria-label="Options payantes">
            <span className="hc-text-label">Options payantes</span>
            <p className="hc-text-caption texte-discret">Sonorisation, décoration, chaises supplémentaires… Une option « par invité » est multipliée par le nombre d'invités.</p>
            {gestion && (
              <div className="champs-grille">
                <div className="champ">
                  <label className="hc-text-label" htmlFor="option-nom">
                    Nom
                  </label>
                  <input id="option-nom" value={option.nom} onChange={(e) => setOption((o) => ({ ...o, nom: e.target.value }))} placeholder="Sonorisation" />
                </div>
                <div className="champ">
                  <label className="hc-text-label" htmlFor="option-prix">
                    Prix
                  </label>
                  <input id="option-prix" inputMode="decimal" value={option.prix} onChange={(e) => setOption((o) => ({ ...o, prix: e.target.value }))} />
                </div>
                <div className="champ">
                  <label className="hc-text-label" htmlFor="option-devise">
                    Devise
                  </label>
                  <select id="option-devise" value={option.devise} onChange={(e) => setOption((o) => ({ ...o, devise: e.target.value as Devise }))}>
                    <option value="USD">USD</option>
                    <option value="CDF">CDF</option>
                  </select>
                </div>
                <label className="hc-text-body" style={{ display: "flex", gap: "var(--hc-space-2)", alignItems: "center" }}>
                  <input type="checkbox" checked={option.parInvite} onChange={(e) => setOption((o) => ({ ...o, parInvite: e.target.checked }))} />
                  Par invité
                </label>
                <Button type="button" onClick={() => void ajouterOption()} disabled={enEnvoi}>
                  Ajouter
                </Button>
              </div>
            )}
            <ListeOptions options={catalogue.options} gestion={gestion} enEnvoi={enEnvoi} onBasculer={(o) => void executer(() => client.modifierOptionEspace(o.id, { actif: !o.actif }), o.actif ? `« ${o.nom} » désactivée.` : `« ${o.nom} » réactivée.`)} />
          </section>

          <section className="carte-formulaire formulaire" aria-label="Acompte">
            <span className="hc-text-label">Payé à la réservation</span>
            <p className="hc-text-caption texte-discret">La part du prix que le client paie en réservant (100 % = tout à la réservation). Le reste est payé avant l'événement.</p>
            {gestion ? (
              <div style={{ display: "flex", gap: "var(--hc-space-2)", alignItems: "end" }}>
                <div className="champ">
                  <label className="hc-text-label" htmlFor="acompte-pourcent">
                    Acompte (%)
                  </label>
                  <input id="acompte-pourcent" inputMode="numeric" value={acompte} onChange={(e) => setAcompte(e.target.value)} style={{ width: 90 }} />
                </div>
                <Button type="button" onClick={() => void reglerAcompte()} disabled={enEnvoi}>
                  Enregistrer
                </Button>
              </div>
            ) : (
              <p className="hc-text-body">{catalogue.acomptePourcent} %</p>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function ListeActivites({ activites, gestion, enEnvoi, onBasculer }: { activites: TypeActivite[]; gestion: boolean; enEnvoi: boolean; onBasculer: (a: TypeActivite) => void }) {
  if (activites.length === 0) return <p className="hc-text-body texte-discret">Aucune activité pour l'instant.</p>;
  return (
    <table className="tableau">
      <tbody>
        {activites.map((a) => (
          <tr key={a.id}>
            <td>{a.nom}</td>
            <td>
              <StatusBadge tone={a.actif ? "success" : "neutral"} label={a.actif ? "Active" : "Désactivée"} />
            </td>
            {gestion && (
              <td>
                <Button type="button" variant="secondary" disabled={enEnvoi} onClick={() => onBasculer(a)}>
                  {a.actif ? "Désactiver" : "Réactiver"}
                </Button>
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ListeOptions({ options, gestion, enEnvoi, onBasculer }: { options: OptionEspace[]; gestion: boolean; enEnvoi: boolean; onBasculer: (o: OptionEspace) => void }) {
  if (options.length === 0) return <p className="hc-text-body texte-discret">Aucune option pour l'instant.</p>;
  return (
    <table className="tableau">
      <tbody>
        {options.map((o) => (
          <tr key={o.id}>
            <td>{o.nom}</td>
            <td>
              {Number(o.prix).toLocaleString("fr-FR")} {o.devise}
              {o.parInvite ? " par invité" : ""}
            </td>
            <td>
              <StatusBadge tone={o.actif ? "success" : "neutral"} label={o.actif ? "Active" : "Désactivée"} />
            </td>
            {gestion && (
              <td>
                <Button type="button" variant="secondary" disabled={enEnvoi} onClick={() => onBasculer(o)}>
                  {o.actif ? "Désactiver" : "Réactiver"}
                </Button>
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
