# apps/web — Site public (Vite + React)

Application d'une seule page, déployée sur Render (`hotelsaver-site`, voir `render.yaml`).

Ce qu'elle contient :
- la **vitrine HotelSaver** (page d'accueil, guide, téléchargements) ;
- l'**inscription d'un hôtel** ;
- le **site de chaque hôtel**, piloté par le patron : présentation, chambres, menu, réservation en ligne avec acompte,
  suivi de réservation, commande « Cuisine » (paiement au comptoir) ;
- le **paiement de l'abonnement** (`/payer`).

**Comment un hôtel est reconnu.** Le site envoie son nom d'hôte à l'API, qui cherche l'hôtel (domaine personnalisé, sous-domaine
HotelSaver, puis premier label). Tant qu'on n'a pas de nom de domaine, on utilise l'adresse par défaut de Render avec
`?hotel=<sous-domaine>` ; le paramètre suit chaque lien. Voir `src/resoudreSousDomaine.ts`.

Développement : `pnpm --filter @hotel-chicago/web dev`. Détail des décisions : `DECISIONS.md` (Phases 8, 10 et suivantes).
