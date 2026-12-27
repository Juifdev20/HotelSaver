/**
 * Version de TEST de l'application (27/12/2026) : construite avec EXPO_PUBLIC_ENV=test (et APP_VARIANT=test pour l'identité, voir app.config.js).
 * Elle parle au serveur et à la base de TEST, s'installe À CÔTÉ de la vraie application, n'affiche aucune mise à jour (la « dernière version »
 * GitHub est la production : l'accepter remplacerait le test par la production) et porte un bandeau « MODE TEST ».
 * Sans ce réglage, rien ne change : la version publiée reste identique.
 */
export const ENVIRONNEMENT_TEST: boolean = process.env.EXPO_PUBLIC_ENV === "test";
