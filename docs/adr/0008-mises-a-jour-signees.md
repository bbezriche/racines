# ADR 0008 — Mises à jour automatiques signées

Date : 20/12/2026. Statut : accepté. Revue v0.1 : I5, M9.

## Contexte

Le lanceur installait la dernière release GitHub après un seul « Oui ». La
seule vérification était un fichier `.sha256` publié dans la même release :
il protège contre un téléchargement tronqué, pas contre une release
malveillante (compte GitHub ou jeton de CI compromis). L'installation partait
même si la sauvegarde d'avant mise à jour avait échoué, et une release plus
ancienne aurait pu être installée par-dessus une plus récente (une sauvegarde
v0.2 ne se relit pas en v0.1).

## Décision

1. **Signature Ed25519 au format minisign** du fichier `SHA256SUMS` (empreinte
   SHA-256 de l'installateur). La release publie `Racines-Setup-X.Y.Z.exe`,
   `SHA256SUMS` et `SHA256SUMS.minisig`. Le commentaire de confiance (signé)
   porte `version:X.Y.Z`.
2. **Clé publique livrée avec le lanceur** (`desktop/cle-mise-a-jour.pub`,
   copiée dans `app/` par `build.sh`). Sans elle, aucune mise à jour n'est
   proposée : on échoue fermé. Vérification par `cryptography` (déjà livré
   dans le Python de Racines) ; formats `ED` (défaut de minisign) et `Ed`.
3. **Contrôles du lanceur**, dans l'ordre : version strictement plus récente
   (jamais de retour en arrière) ; installateur nommé avec la version du tag ;
   signature valide par une clé connue ; version du commentaire signé égale à
   celle du tag (pas de rejeu d'une ancienne release sous un nouveau tag) ;
   installateur présent dans les sommes signées ; taille et SHA-256 du fichier
   téléchargé. Puis **sauvegarde synchrone** `avant-mise-a-jour` : 201, ou 200
   `reused`, sinon la mise à jour est reportée (507 : message « disque presque
   plein »). Enfin, **revérification juste avant l'exécution** : sous Windows,
   l'installateur est ouvert sans partage en écriture (`CreateFileW`,
   `FILE_SHARE_READ`), son empreinte est relue par ce handle et le fichier
   reste ouvert pendant `Popen` : personne ne peut le modifier entre la
   vérification et le lancement.
4. **Téléchargement** dans `%LOCALAPPDATA%\Racines\cache\mises-a-jour\vX.Y.Z-…\`
   (dossier de l'utilisatrice, sous-dossier neuf à chaque fois, anciens
   supprimés). Le jeton GitHub (dépôt privé) n'est jamais renvoyé vers un
   autre hôte lors d'une redirection (M9).
5. **Qui signe.** Recommandé : Brice, sur son PC, avec
   `desktop/windows/signer_mise_a_jour.py` (clé secrète chiffrée par une
   phrase de passe, gardée hors ligne). Possible : la CI, si les secrets
   `RACINES_SIGNING_KEY` et `RACINES_SIGNING_PASSWORD` existent, dans un job
   `publication` à part, protégé par l'environnement GitHub `publication`
   (à configurer avec relecture obligatoire par Brice). Sans secret, la
   release est publiée sans `.minisig` : Brice la signe et ajoute le fichier
   à la main ; d'ici là, les lanceurs ne proposent pas la mise à jour.
   Signer en CI est plus commode mais moins sûr (un compte GitHub compromis
   peut lancer la signature) : c'est pourquoi la relecture de l'environnement
   est exigée.
6. **Droits de la CI** : `contents: read` partout, `contents: write` seulement
   dans le job de publication sur tag.

## À faire par Brice avant l'installation du 27/12/2026

```
python desktop/windows/signer_mise_a_jour.py generer --sortie <dossier hors dépôt>
git add desktop/cle-mise-a-jour.pub && git commit -m "desktop: clé publique des mises à jour"
```
puis construire l'installateur v0.1 (la clé doit y être : un lanceur sans clé
ne pourra jamais se mettre à jour tout seul).

## Conséquences

- La perte de la clé secrète empêche toute mise à jour automatique : il
  faudrait réinstaller à la main une version portant une nouvelle clé
  publique. D'où les deux exemplaires hors ligne.
- Pas de signature Authenticode : Windows SmartScreen peut encore avertir à
  l'installation manuelle ; la mise à jour automatique, elle, ne passe pas par
  SmartScreen.
