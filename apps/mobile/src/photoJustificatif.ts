import * as ImagePicker from "expo-image-picker";
import { File } from "expo-file-system";
import type { ClientApi } from "@hotel-chicago/api-client";

/**
 * Lot 4.2 : photo de la pièce justificative d'une dépense payée (facture, reçu). `camera` = prendre la photo, sinon la choisir dans la galerie.
 * Renvoie false si la personne a annulé. Demande une connexion : la photo ne passe pas par la file hors ligne (trop lourde pour la base locale).
 */
export async function joindrePhotoJustificatif(client: ClientApi, depenseId: string, camera: boolean): Promise<boolean> {
  if (camera) {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) throw new Error("L'application n'a pas le droit d'utiliser l'appareil photo. Choisissez la photo dans la galerie.");
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 0.6 };
  const choix = camera ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  if (choix.canceled || !choix.assets[0]) return false;
  const asset = choix.assets[0];
  const corps = new FormData();
  // Même raison que SelecteurPhotos : un objet Blob-like réel (expo-file-system), pas { uri, name, type }.
  corps.append("fichier", new File(asset.uri), asset.fileName ?? "justificatif.jpg");
  await client.joindreJustificatif(depenseId, corps);
  return true;
}
