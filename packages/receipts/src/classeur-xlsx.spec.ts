import { classeurXlsx, crc32, nomColonne, nomFeuilleValide, versBase64 } from "./classeur-xlsx";

describe("classeur Excel fabriqué sur l'appareil", () => {
  it("CRC-32, base64 et noms de colonnes : valeurs de référence", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(versBase64(new TextEncoder().encode("Man"))).toBe("TWFu");
    expect(versBase64(new TextEncoder().encode("Ma"))).toBe("TWE=");
    expect(versBase64(new TextEncoder().encode("M"))).toBe("TQ==");
    expect(versBase64(Uint8Array.from([0xff, 0xfe, 0x00]))).toBe(Buffer.from([0xff, 0xfe, 0x00]).toString("base64"));
    expect([0, 25, 26, 27, 701, 702].map(nomColonne)).toEqual(["A", "Z", "AA", "AB", "ZZ", "AAA"]);
    expect(nomFeuilleValide("VIP: 31/12 [nuit]?", 0)).toBe("VIP  31 12  nuit");
    expect(nomFeuilleValide("", 2)).toBe("Feuille 3");
  });

  it("une archive ZIP valide : signatures, fichiers attendus, textes échappés, nombres en nombres", () => {
    const octets = classeurXlsx([
      { nom: "Fiche", lignes: [["Article", "Vente"], ["Bière <Primus> & co", 12], [null, 3.5]], lignesEnGras: [0], largeurs: [30, 10] },
      { nom: "Fiche", lignes: [["x"]] },
    ]);
    const texte = Buffer.from(octets).toString("latin1");
    expect(texte.startsWith("PK\u0003\u0004")).toBe(true);
    for (const f of ["[Content_Types].xml", "xl/workbook.xml", "xl/styles.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"]) expect(texte).toContain(f);
    expect(texte).toContain("&lt;Primus&gt;");
    expect(texte).toContain("&amp; co");
    expect(texte).toContain('<c r="B2"><v>12</v></c>');
    expect(texte).toContain('<c r="B3"><v>3.5</v></c>');
    expect(texte).toContain('name="Fiche (2)"');
    // Fin de l'archive : 7 fichiers déclarés.
    const fin = Buffer.from(octets.slice(octets.length - 22));
    expect(fin.readUInt32LE(0)).toBe(0x06054b50);
    expect(fin.readUInt16LE(10)).toBe(7);
  });

  it("un classeur sans feuille est refusé", () => {
    expect(() => classeurXlsx([])).toThrow();
  });
});
