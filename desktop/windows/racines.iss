; Installateur Windows de Racines (Inno Setup 6).
;
;   iscc /DAppVersion=0.1.0 /DSourceDir=<dossier Racines construit> racines.iss
;
; Installation par utilisatrice, sans droits administrateur, dans
; %LOCALAPPDATA%\Programs\Racines. Les DONNÉES (arbre, médias, sauvegardes)
; sont ailleurs, dans %LOCALAPPDATA%\Racines : ni la mise à jour ni la
; désinstallation n'y touchent.

#ifndef AppVersion
  #define AppVersion "0.0.0"
#endif
#ifndef SourceDir
  #define SourceDir "build\Racines"
#endif
#ifndef OutputDir
  #define OutputDir "dist"
#endif

#define AppName "Racines"
#define Launcher "{app}\runtime\bin\pythonw.exe"
#define LauncherArgs """{app}\app\racines_launcher.py"""

[Setup]
; Ne jamais changer AppId : c'est ce qui permet les mises à jour en place.
AppId={{6F3B2C1A-9E47-4D2B-A1C8-52D7E0B4F913}
AppName={#AppName}
AppVersion={#AppVersion}
AppVerName={#AppName} {#AppVersion}
AppPublisher=Racines (logiciel libre, AGPL-3.0, fondé sur Gramps Web)
AppPublisherURL=https://github.com/bbezriche/racines
DefaultDirName={localappdata}\Programs\{#AppName}
DisableDirPage=yes
DisableProgramGroupPage=yes
DisableReadyPage=yes
DisableWelcomePage=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763
OutputDir={#OutputDir}
OutputBaseFilename=Racines-Setup-{#AppVersion}
SetupIconFile={#SourceDir}\racines.ico
UninstallDisplayIcon={app}\racines.ico
UninstallDisplayName={#AppName}
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
ShowLanguageDialog=no
CloseApplications=force
; seul Python tient ces fichiers ouverts : sans ce filtre, Windows cherche qui
; utilise chacun des 1 135 .exe et .dll (1 min 42 chez Brice, ADR 0014)
CloseApplicationsFilter=pythonw.exe,python.exe
RestartApplications=no
LicenseFile={#SourceDir}\LICENCE-AGPL.txt

[Languages]
Name: "fr"; MessagesFile: "compiler:Languages\French.isl"

[Messages]
; fenêtre d'installation (installation normale et mise à jour /SILENT)
fr.InstallingLabel=Patientez pendant l'installation de Racines. Ne fermez pas cette fenêtre.
fr.WelcomeLabel2=Racines va être installé sur cet ordinateur.%n%nUne icône « Racines » sera ajoutée sur le bureau.

[InstallDelete]
; mise à jour : on repart d'un programme propre (jamais des données)
Type: filesandordirs; Name: "{app}\runtime"
Type: filesandordirs; Name: "{app}\app"

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autodesktop}\{#AppName}"; Filename: "{#Launcher}"; Parameters: {#LauncherArgs}; WorkingDir: "{app}"; IconFilename: "{app}\racines.ico"; Comment: "Ouvrir mon arbre généalogique"
Name: "{autoprograms}\{#AppName}"; Filename: "{#Launcher}"; Parameters: {#LauncherArgs}; WorkingDir: "{app}"; IconFilename: "{app}\racines.ico"; Comment: "Ouvrir mon arbre généalogique"

[Run]
; installation normale : case « Ouvrir Racines » cochée à la fin
Filename: "{#Launcher}"; Parameters: {#LauncherArgs}; WorkingDir: "{app}"; Description: "Ouvrir Racines"; Flags: nowait postinstall skipifsilent
; mise à jour silencieuse lancée par Racines : on le rouvre
Filename: "{#Launcher}"; Parameters: {#LauncherArgs}; WorkingDir: "{app}"; Flags: nowait; Check: WizardSilent

[UninstallDelete]
; fichiers créés à l'exécution dans le dossier du programme (cache Python)
Type: filesandordirs; Name: "{app}\runtime"
Type: filesandordirs; Name: "{app}\app"

[Code]
function InitializeSetup(): Boolean;
begin
  { Mise à jour lancée par Racines : lui laisser le temps de se fermer. }
  if WizardSilent then
    Sleep(4000);
  Result := True;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  { Mise à jour lancée par Racines (/SILENT) : la fenêtre montre sa barre,
    puis dit ce qui va se passer avant de se fermer (Brice, 31/12/2026). }
  if WizardSilent and (CurStep = ssInstall) then
  begin
    WizardForm.Caption := 'Mise à jour de Racines';
    WizardForm.PageNameLabel.Caption := 'Mise à jour de Racines';
    WizardForm.PageDescriptionLabel.Caption :=
      'Ne fermez rien : Racines se rouvrira tout seul à la fin.';
  end;
  if WizardSilent and (CurStep = ssPostInstall) then
  begin
    WizardForm.StatusLabel.Caption :=
      'Installation terminée. Racines va se rouvrir tout seul dans un instant.';
    WizardForm.FilenameLabel.Caption := '';
    WizardForm.ProgressGauge.Position := WizardForm.ProgressGauge.Max;
    WizardForm.Refresh;
    Sleep(3000);
  end;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if (CurUninstallStep = usPostUninstall) and not UninstallSilent then
    MsgBox('Racines est désinstallé.' + #13#10 + #13#10 +
      'Votre arbre, vos photos et vos sauvegardes sont conservés dans :' + #13#10 +
      ExpandConstant('{localappdata}\Racines'),
      mbInformation, MB_OK);
end;
