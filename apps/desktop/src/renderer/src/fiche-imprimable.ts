import type { FicheFermeture } from "@hotel-chicago/regles";
import { feuilleDeFiche } from "@hotel-chicago/regles";
import { classeurXlsx, TYPE_XLSX, type FeuilleClasseur } from "@hotel-chicago/receipts";

/**
 * Fiche de fermeture à imprimer (lot 3.3) : page A4 paysage au format du papier de l'hôtel, fabriquée sur l'ordinateur (marche sans
 * connexion). « Microsoft Print to PDF » dans la fenêtre d'impression en fait un PDF.
 */

const echapper = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const nombre = (v: unknown) => (typeof v === "number" ? v.toLocaleString("fr-FR", { maximumFractionDigits: 2 }) : v === null || v === undefined ? "" : String(v));

export function htmlDeFiches(fiches: readonly FicheFermeture[]): string {
  const pages = fiches.map((f) => {
    const entete = f.entete.map(([k, v]) => `<div><span>${echapper(k)}</span> ${echapper(v)}</div>`).join("");
    const th = f.colonnes.map((c, i) => `<th class="${f.numeriques[i] ? "n" : ""}">${echapper(c)}</th>`).join("");
    const tr = f.lignes
      .map((l) => `<tr>${l.map((v, i) => `<td class="${f.numeriques[i] ? "n" : ""}${i === 10 && typeof v === "number" && v < 0 ? " neg" : ""}">${echapper(nombre(v))}</td>`).join("")}</tr>`)
      .join("");
    const total = `<tr class="total">${f.total.map((v, i) => `<td class="${f.numeriques[i] ? "n" : ""}">${echapper(nombre(v))}</td>`).join("")}</tr>`;
    const argent = `<table class="argent"><thead><tr><th></th>${f.devises.map((d) => `<th class="n">${d === "CDF" ? "Francs (FC)" : "Dollars ($)"}</th>`).join("")}</tr></thead><tbody>${f.argent
      .map((a) => `<tr class="${a.fort ? "fort" : ""}"><td>${echapper(a.libelle)}</td>${a.valeurs.map((v) => `<td class="n${a.libelle === "Différence" && v < 0 ? " neg" : ""}">${echapper(nombre(v))}</td>`).join("")}</tr>`)
      .join("")}</tbody></table>`;
    const remarques = f.remarques.map((r) => `<p class="remarque">${echapper(r)}</p>`).join("");
    const signatures = `<div class="signatures">${f.signatures.map((s) => `<div>${echapper(s)}<br><br>…………………………</div>`).join("")}</div>`;
    return `<section class="page"><h1>${echapper(f.titre)}</h1><div class="entete">${entete}</div><table class="fiche"><thead><tr>${th}</tr></thead><tbody>${tr}${total}</tbody></table><div class="bas">${argent}<div>${remarques}${signatures}</div></div></section>`;
  });
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${echapper(fiches[0]?.titre ?? "Fiche")}</title><style>
@page { size: A4 landscape; margin: 12mm; }
* { box-sizing: border-box; }
body { font-family: "Segoe UI", Arial, sans-serif; font-size: 9.5pt; color: #111; margin: 0; }
.page { page-break-after: always; }
.page:last-child { page-break-after: auto; }
h1 { font-size: 14pt; margin: 0 0 4px; }
.entete { display: grid; grid-template-columns: repeat(3, 1fr); gap: 2px 16px; margin-bottom: 8px; }
.entete span { color: #555; }
table { border-collapse: collapse; width: 100%; }
.fiche th, .fiche td { border: 1px solid #999; padding: 1.5px 5px; }
.fiche thead { display: table-header-group; }
.fiche tr { break-inside: avoid; }
.fiche th { background: #eee; font-weight: 600; }
.n { text-align: right; font-variant-numeric: tabular-nums; }
.neg { color: #b42318; font-weight: 600; }
.total td { font-weight: 700; background: #f5f5f5; }
.bas { break-inside: avoid; page-break-inside: avoid; display: grid; grid-template-columns: minmax(280px, 1fr) 1.4fr; gap: 20px; margin-top: 10px; align-items: start; }
.argent td, .argent th { border-bottom: 1px solid #ccc; padding: 1.5px 6px; }
.argent .fort td { font-weight: 700; }
.remarque { margin: 0 0 6px; }
.signatures { display: flex; gap: 24px; margin-top: 18px; }
.signatures div { flex: 1; }
</style></head><body>${pages.join("")}</body></html>`;
}

/** Ouvre la fenêtre d'impression de Windows sur les fiches (iframe invisible : l'écran de l'application n'est pas imprimé). */
export function imprimerFiches(fiches: readonly FicheFermeture[]): void {
  const cadre = document.createElement("iframe");
  cadre.setAttribute("aria-hidden", "true");
  Object.assign(cadre.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0" });
  document.body.appendChild(cadre);
  const doc = cadre.contentDocument!;
  doc.open();
  doc.write(htmlDeFiches(fiches));
  doc.close();
  const fenetre = cadre.contentWindow!;
  const nettoyer = () => setTimeout(() => cadre.remove(), 1000);
  fenetre.addEventListener("afterprint", nettoyer);
  setTimeout(() => {
    fenetre.focus();
    fenetre.print();
    nettoyer();
  }, 50);
}

/** Enregistre un classeur Excel (Electron propose où l'enregistrer). */
export function enregistrerClasseur(nomFichier: string, feuilles: readonly FeuilleClasseur[]): void {
  const octets = classeurXlsx(feuilles);
  const url = URL.createObjectURL(new Blob([octets as BlobPart], { type: TYPE_XLSX }));
  const lien = document.createElement("a");
  lien.href = url;
  lien.download = nomFichier;
  document.body.appendChild(lien);
  lien.click();
  lien.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function feuillesDesFiches(fiches: readonly { fiche: FicheFermeture; onglet: string }[]): FeuilleClasseur[] {
  return fiches.map(({ fiche, onglet }) => feuilleDeFiche(fiche, onglet));
}

/** Un tableau simple à imprimer (livre de caisse…) : titre, lignes d'en-tête, colonnes ; les lignes `fortes` en gras. */
export function imprimerTableau(p: { titre: string; entete: [string, string][]; colonnes: string[]; numeriques: boolean[]; lignes: (string | number | null)[][]; fortes?: number[] }): void {
  const fortes = new Set(p.fortes ?? []);
  const corps = `<section class="page"><h1>${echapper(p.titre)}</h1><div class="entete">${p.entete.map(([k, v]) => `<div><span>${echapper(k)}</span> ${echapper(v)}</div>`).join("")}</div>
<table class="fiche"><thead><tr>${p.colonnes.map((c, i) => `<th class="${p.numeriques[i] ? "n" : ""}">${echapper(c)}</th>`).join("")}</tr></thead><tbody>${p.lignes
    .map((l, r) => `<tr class="${fortes.has(r) ? "total" : ""}">${l.map((v, i) => `<td class="${p.numeriques[i] ? "n" : ""}">${echapper(nombre(v))}</td>`).join("")}</tr>`)
    .join("")}</tbody></table></section>`;
  imprimerHtml(htmlDeFiches([]).replace("<body></body>", `<body>${corps}</body>`).replace("<title>Fiche</title>", `<title>${echapper(p.titre)}</title>`));
}

function imprimerHtml(html: string): void {
  const cadre = document.createElement("iframe");
  cadre.setAttribute("aria-hidden", "true");
  Object.assign(cadre.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0" });
  document.body.appendChild(cadre);
  const doc = cadre.contentDocument!;
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => {
    cadre.contentWindow!.focus();
    cadre.contentWindow!.print();
    setTimeout(() => cadre.remove(), 1000);
  }, 50);
}
