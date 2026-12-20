# ADR 0002 — Mode local Windows par défaut

Contexte (questionnaire, 20/12/2026) : utilisatrice seule, PC Windows neuf, aisance 1/5, préfère le local ; l'aidant veut pouvoir aider à distance et pousser les mises à jour ; aucun budget d'hébergement ; échéance d'installation le 27/12/2026.

Décision : application installable Windows qui lance l'API en local (SQLite, sans Celery/Redis/Docker), ouvre l'interface dans sa propre fenêtre, mono-utilisatrice **sans écran de connexion**, mises à jour automatiques depuis les releases GitHub, sauvegardes automatiques (PC + disque externe). Repli : la même application hébergée sur le NAS de l'aidant.

Point dur : le cœur Gramps importe `gi` (GLib) dès `gramps/gen/const.py` ; l'empaquetage doit fournir PyGObject (MSYS2) ou un équivalent validé.
