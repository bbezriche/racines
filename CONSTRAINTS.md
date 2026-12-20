# Contrat qualité de Racines

| Dimension | Seuil |
|---|---|
| Tests API | tout nouveau module `racines/` couvert à ≥ 85 % ; suite amont existante verte |
| Fidélité GEDCOM | banc `tools/gedcom-bench` : 0 ligne perdue sans trace sur le corpus ; rapport d'import produit à chaque import |
| Accessibilité | nouveaux écrans WCAG 2.2 AA : contraste ≥ 4.5:1, cibles ≥ 44 px, navigation clavier, `prefers-reduced-motion` respecté |
| Simplicité | toute fonction de base (voir `docs/v0.1.md`) atteignable en ≤ 2 clics depuis l'accueil |
| Vie privée | télémétrie désactivée ; aucune donnée envoyée hors du PC sans action explicite |
| Données | jamais d'écriture dans les fichiers d'origine de l'utilisatrice ; sauvegarde automatique avant tout import ou fusion |
| Interdits | `@ts-ignore`, `eslint-disable`, `# type: ignore`, `pytest.skip`, tests supprimés ou assouplis sans ADR |
