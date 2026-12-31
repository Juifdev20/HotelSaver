import * as FileSystem from "expo-file-system/legacy";
import * as IntentLauncher from "expo-intent-launcher";
import { classeurXlsx, TYPE_XLSX, versBase64, type FeuilleClasseur } from "@hotel-chicago/receipts";

/**
 * Fiche de fermeture en Excel sur le téléphone (lot 3.3) : le classeur est écrit dans le cache de l'application puis ouvert avec l'application
 * de tableur installée (Excel, Google Sheets, WPS…), d'où l'on peut le partager ou l'enregistrer. Marche sans connexion.
 */
export async function ouvrirClasseur(nomFichier: string, feuilles: readonly FeuilleClasseur[]): Promise<void> {
  const uri = `${FileSystem.cacheDirectory}${nomFichier}`;
  await FileSystem.writeAsStringAsync(uri, versBase64(classeurXlsx(feuilles)), { encoding: FileSystem.EncodingType.Base64 });
  const contenu = await FileSystem.getContentUriAsync(uri);
  try {
    await IntentLauncher.startActivityAsync("android.intent.action.VIEW", { data: contenu, type: TYPE_XLSX, flags: 1 });
  } catch {
    throw new Error("Aucune application ne sait ouvrir un fichier Excel sur ce téléphone : installez Excel, Google Sheets ou WPS Office.");
  }
}
