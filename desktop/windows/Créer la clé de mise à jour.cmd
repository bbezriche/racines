@echo off
chcp 65001 >nul
rem Brice : crée la clé de signature des mises à jour (une seule fois).
rem Voir LISEZ-MOI.txt dans le dossier créé, et docs/installation.md.
"%~dp0..\runtime\bin\python.exe" "%~dp0creer_cle_mise_a_jour.py" %*
echo.
pause
