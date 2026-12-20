# Contrôle de cohérence

Racines réutilise la vérification de Gramps Web (portage sans interface de l'outil Gramps « Vérifier les données », fichier `gramps-web-api/gramps_webapi/verify_lib.py`). Racines n'y ajoute que des libellés en français simple.

## Lancer la vérification

```
POST /api/trees/-/verify?locale=fr
Authorization: Bearer <jeton>
```

- `-` désigne l'arbre de l'utilisatrice connectée.
- Permission : voir les données privées (membre et au-dessus).
- Sans file de tâches (cas du PC local) : réponse **201** avec la liste des constats. Avec Celery : réponse **202** avec un `task` à suivre sur `/api/tasks/<id>`.
- Réglages facultatifs en paramètres de requête, valeurs par défaut entre parenthèses : `oldage` (90), `hwdif` (30), `cspace` (8), `cbspan` (25), `yngmar` (17), `oldmar` (50), `oldmom` (48), `yngmom` (17), `yngdad` (18), `olddad` (65), `wedder` (3), `mxchildmom` (12), `mxchilddad` (15), `lngwdw` (30), `oldunm` (99), `estimate_age` (false), `invdate` (true). Leurs libellés sont dans `options` (voir plus bas).

Chaque constat :

```json
{
  "message": "Unborn father",
  "object_type": "Family",
  "object_id": "F0012",
  "object_handle": "a1b2…",
  "name": "Dupont, Jean et Martin, Anne",
  "rule_id": 24,
  "rule_params": [],
  "severity": "error"
}
```

`message` est traduit par Gramps si `locale=fr`, mais reste technique. Le frontend affiche plutôt le libellé Racines du `rule_id`.

## Libellés français

```
GET /api/racines/coherence/labels
```

Accessible à toute personne connectée. Réponse :

- `rules` : pour chaque `rule_id` (clé texte), `label_fr` (titre court) et `explanation_fr` (une phrase qui dit quoi vérifier) ;
- `messages` : libellés plus précis pour les règles qui distinguent le père et la mère (22 à 25). Prendre `messages[message]` s'il existe, sinon `rules[rule_id].label_fr` ;
- `options` : libellés des réglages ci-dessus ;
- `severities` : `error` → « Erreur », `warning` → « À vérifier ».

Un test vérifie que chaque règle de `verify_lib.py` a son libellé : une règle ajoutée en amont fait échouer le test tant qu'elle n'a pas de libellé.

## Liste des règles

| rule_id | Gravité | Message amont | Libellé Racines |
|---|---|---|---|
| 1 | Erreur | Baptism before birth | Baptême avant la naissance |
| 2 | Erreur | Death before baptism | Décès avant le baptême |
| 3 | Erreur | Burial before birth | Inhumation avant la naissance |
| 4 | Erreur | Burial before death | Inhumation avant le décès |
| 5 | Erreur | Death before birth | Décès avant la naissance |
| 6 | Erreur | Burial before baptism | Inhumation avant le baptême |
| 7 | À vérifier | Old age at death | Décès à un âge très avancé |
| 8 | À vérifier | Unknown gender | Sexe inconnu |
| 9 | À vérifier | Multiple parents | Plusieurs couples de parents |
| 10 | À vérifier | Married often | Beaucoup de mariages |
| 11 | À vérifier | Old and unmarried | Célibataire très âgé |
| 12 | À vérifier | Too many children | Très nombreux enfants |
| 13 | À vérifier | Same sex marriage | Couple de même sexe |
| 14 | À vérifier | Female husband | Le mari est indiqué comme femme |
| 15 | À vérifier | Male wife | L'épouse est indiquée comme homme |
| 16 | À vérifier | Husband and wife with the same surname | Époux avec le même nom de famille |
| 17 | À vérifier | Large age difference between spouses | Grande différence d'âge dans le couple |
| 18 | Erreur | Marriage before birth | Mariage avant la naissance |
| 19 | Erreur | Marriage after death | Mariage après le décès |
| 20 | À vérifier | Early marriage | Mariage très jeune |
| 21 | À vérifier | Late marriage | Mariage tardif |
| 22 | À vérifier | Old father / Old mother | Parent âgé (Père âgé / Mère âgée) |
| 23 | À vérifier | Young father / Young mother | Parent très jeune (Père / Mère très jeune) |
| 24 | Erreur | Unborn father / Unborn mother | Parent né après l'enfant |
| 25 | Erreur | Dead father / Dead mother | Parent mort avant la naissance |
| 26 | À vérifier | Large year span for all children | Enfants nés sur une très longue période |
| 27 | À vérifier | Large age differences between children | Grand écart entre deux enfants |
| 28 | À vérifier | Disconnected individual | Personne isolée |
| 29 | Erreur | Invalid birth date | Date de naissance mal écrite |
| 30 | Erreur | Invalid death date | Date de décès mal écrite |
| 31 | À vérifier | Marriage date but not married | Mariage daté mais couple non marié |
| 32 | À vérifier | Old age but no death | Très âgé mais pas de décès |
| 33 | À vérifier | Birth date equals death date | Naissance et décès le même jour |
| 34 | Erreur | Birth date equals marriage date | Naissance et mariage le même jour |
| 35 | À vérifier | Death date equals marriage date | Décès et mariage le même jour |
| 36 | À vérifier | Baptism too late according to family tradition | Baptême tardif |
| 37 | À vérifier | Burial too late | Inhumation tardive |
| 38 | Erreur | Children are not in chronological order | Enfants dans le désordre |
| 39 | À vérifier | Families are not in chronological order | Mariages dans le désordre |
| 40 | Erreur | Family has events with role Unknown | Événement de la famille au rôle inconnu |
| 41 | Erreur | Person has events with role Unknown | Événement au rôle inconnu |
| 42 | Erreur | Family events are not in chronological order | Événements de la famille dans le désordre |
| 43 | Erreur | Person events are not in chronological order | Événements dans le désordre |

Les explications d'une phrase sont dans `gramps-web-api/gramps_webapi/racines/coherence/__init__.py`, qui fait référence.

## Conseils pour l'affichage

- Grouper par personne ou famille (`object_type`, `object_id`) et ouvrir la fiche au clic (`object_handle`).
- Les dates des registres anciens sont souvent incomplètes. La règle 36 (« Baptême tardif ») compare aux habitudes de la famille et produit beaucoup de faux positifs : la présenter comme « À vérifier », jamais comme une erreur.
- La règle 28 (« Personne isolée ») est fréquente juste après un import : proposer de la masquer.
