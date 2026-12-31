/**
 * Un vrai classeur Excel (.xlsx) fabriqué sur l'appareil, sans bibliothèque (lot 3.3, 31/12/2026). Un .xlsx est une archive ZIP de quelques
 * fichiers XML : on l'écrit « stockée » (sans compression — les fiches font quelques kilo-octets), ce qui suffit à Excel, LibreOffice,
 * WPS et Google Sheets. Marche sur le bureau (Electron) et sur le téléphone (React Native) : rien que des octets.
 */

export type CelluleClasseur = string | number | null | undefined;

export interface FeuilleClasseur {
  /** Nom de l'onglet (31 caractères au plus, sans : \ / ? * [ ]). */
  nom: string;
  lignes: CelluleClasseur[][];
  /** Lignes (index à partir de 0) écrites en gras : titres, en-têtes de colonnes, totaux. */
  lignesEnGras?: number[];
  /** Largeur de chaque colonne, en caractères. */
  largeurs?: number[];
}

const encodeur = new TextEncoder();

function echapper(texte: string): string {
  return texte
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    // Caractères de contrôle interdits en XML (sauf tabulation, retours à la ligne).
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}

/** « A », « B », … « Z », « AA »… */
export function nomColonne(index: number): string {
  let n = index + 1;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function nomFeuilleValide(nom: string, index: number): string {
  const propre = nom.replace(/[:\\/?*[\]]/g, " ").trim().slice(0, 31);
  return propre || `Feuille ${index + 1}`;
}

function xmlFeuille(f: FeuilleClasseur): string {
  const gras = new Set(f.lignesEnGras ?? []);
  const colonnes = f.largeurs?.length
    ? `<cols>${f.largeurs.map((l, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(4, Math.min(80, l))}" customWidth="1"/>`).join("")}</cols>`
    : "";
  const lignes = f.lignes
    .map((ligne, r) => {
      const style = gras.has(r) ? ' s="1"' : "";
      const cellules = ligne
        .map((v, c) => {
          if (v === null || v === undefined || v === "") return "";
          const ref = `${nomColonne(c)}${r + 1}`;
          if (typeof v === "number") return Number.isFinite(v) ? `<c r="${ref}"${style}><v>${v}</v></c>` : "";
          return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${echapper(v)}</t></is></c>`;
        })
        .join("");
      return `<row r="${r + 1}">${cellules}</row>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${colonnes}<sheetData>${lignes}</sheetData></worksheet>`;
}

/** Les octets du fichier .xlsx. */
export function classeurXlsx(feuilles: readonly FeuilleClasseur[]): Uint8Array {
  if (feuilles.length === 0) throw new Error("Un classeur doit avoir au moins une feuille.");
  const noms = feuilles.map((f, i) => nomFeuilleValide(f.nom, i));
  // Deux onglets ne peuvent pas porter le même nom.
  const vus = new Map<string, number>();
  const uniques = noms.map((n) => {
    const k = n.toLowerCase();
    const fois = (vus.get(k) ?? 0) + 1;
    vus.set(k, fois);
    return fois === 1 ? n : `${n.slice(0, 27)} (${fois})`;
  });
  const fichiers: [string, string][] = [
    [
      "[Content_Types].xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${uniques
        .map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`)
        .join("")}</Types>`,
    ],
    [
      "_rels/.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ],
    [
      "xl/workbook.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${uniques
        .map((n, i) => `<sheet name="${echapper(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
        .join("")}</sheets></workbook>`,
    ],
    [
      "xl/_rels/workbook.xml.rels",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${uniques
        .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
        .join("")}<Relationship Id="rId${uniques.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ],
    [
      "xl/styles.xml",
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
    ],
    ...feuilles.map((f, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, xmlFeuille(f)]),
  ];
  return zipStocke(fichiers.map(([nom, contenu]) => [nom, encodeur.encode(contenu)]));
}

// ------------------------------------------------------------------ ZIP « stocké » (méthode 0)

const TABLE_CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(octets: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < octets.length; i++) c = TABLE_CRC[(c ^ octets[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function zipStocke(fichiers: [string, Uint8Array][]): Uint8Array {
  const locaux: Uint8Array[] = [];
  const centraux: Uint8Array[] = [];
  let decalage = 0;
  // Date DOS fixe (1/1/2026) : deux exports identiques donnent les mêmes octets.
  const heureDos = 0;
  const dateDos = ((2026 - 1980) << 9) | (1 << 5) | 1;
  for (const [nom, donnees] of fichiers) {
    const nomOctets = encodeur.encode(nom);
    const crc = crc32(donnees);
    const local = new Uint8Array(30 + nomOctets.length);
    const v = new DataView(local.buffer);
    v.setUint32(0, 0x04034b50, true);
    v.setUint16(4, 20, true);
    v.setUint16(6, 0x0800, true); // noms en UTF-8
    v.setUint16(8, 0, true);
    v.setUint16(10, heureDos, true);
    v.setUint16(12, dateDos, true);
    v.setUint32(14, crc, true);
    v.setUint32(18, donnees.length, true);
    v.setUint32(22, donnees.length, true);
    v.setUint16(26, nomOctets.length, true);
    v.setUint16(28, 0, true);
    local.set(nomOctets, 30);

    const central = new Uint8Array(46 + nomOctets.length);
    const w = new DataView(central.buffer);
    w.setUint32(0, 0x02014b50, true);
    w.setUint16(4, 20, true);
    w.setUint16(6, 20, true);
    w.setUint16(8, 0x0800, true);
    w.setUint16(10, 0, true);
    w.setUint16(12, heureDos, true);
    w.setUint16(14, dateDos, true);
    w.setUint32(16, crc, true);
    w.setUint32(20, donnees.length, true);
    w.setUint32(24, donnees.length, true);
    w.setUint16(28, nomOctets.length, true);
    w.setUint32(42, decalage, true);
    central.set(nomOctets, 46);

    locaux.push(local, donnees);
    centraux.push(central);
    decalage += local.length + donnees.length;
  }
  const tailleCentrale = centraux.reduce((s, c) => s + c.length, 0);
  const fin = new Uint8Array(22);
  const e = new DataView(fin.buffer);
  e.setUint32(0, 0x06054b50, true);
  e.setUint16(8, fichiers.length, true);
  e.setUint16(10, fichiers.length, true);
  e.setUint32(12, tailleCentrale, true);
  e.setUint32(16, decalage, true);
  const parties = [...locaux, ...centraux, fin];
  const total = parties.reduce((s, p) => s + p.length, 0);
  const sortie = new Uint8Array(total);
  let p = 0;
  for (const partie of parties) {
    sortie.set(partie, p);
    p += partie.length;
  }
  return sortie;
}

/** Base64 (le téléphone écrit ses fichiers en base64). */
export function versBase64(octets: Uint8Array): string {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let s = "";
  let i = 0;
  for (; i + 2 < octets.length; i += 3) {
    const n = (octets[i] << 16) | (octets[i + 1] << 8) | octets[i + 2];
    s += A[(n >> 18) & 63] + A[(n >> 12) & 63] + A[(n >> 6) & 63] + A[n & 63];
  }
  const reste = octets.length - i;
  if (reste === 1) {
    const n = octets[i] << 16;
    s += A[(n >> 18) & 63] + A[(n >> 12) & 63] + "==";
  } else if (reste === 2) {
    const n = (octets[i] << 16) | (octets[i + 1] << 8);
    s += A[(n >> 18) & 63] + A[(n >> 12) & 63] + A[(n >> 6) & 63] + "=";
  }
  return s;
}

export const TYPE_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
