#ifndef SKIP_PRECOMPILE
  #if Exec(GetEnv("ComSpec"), "/c compilar_instalador.bat --only-bin", RemoveBackslash(SourcePath), 1, 0) != 0
    #error "Nao foi possivel compilar bin\MeriPoboTI.exe automaticamente. Execute compilar_instalador.bat para ver detalhes."
  #endif
#endif

[Setup]
AppId={{8F6E1C2D-9C44-4B8F-A7F1-4D88A91B1022}
AppName=Meri Pobo TI
AppVersion=1.1.0
AppPublisher=Sistema Criado por James
DefaultDirName={autopf}\Meri Pobo TI
DefaultGroupName=Meri Pobo TI
DisableProgramGroupPage=yes
OutputDir=output
OutputBaseFilename=Instalador_MeriPoboTI
SetupIconFile=icone.ico
UninstallDisplayIcon={app}\icone.ico
Compression=lzma
SolidCompression=yes
WizardStyle=modern
PrivilegesRequired=lowest

[Languages]
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "bin\MeriPoboTI.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "url_sistema.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "url_sistema.txt"; DestDir: "{localappdata}\MeriPoboTI"; Flags: ignoreversion
Source: "icone.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "logo.png"; DestDir: "{app}"; Flags: ignoreversion
Source: "web\*"; DestDir: "{app}\web"; Flags: ignoreversion recursesubdirs createallsubdirs skipifsourcedoesntexist

[Icons]
Name: "{group}\Meri Pobo TI"; Filename: "{app}\MeriPoboTI.exe"; IconFilename: "{app}\icone.ico"
Name: "{autodesktop}\Meri Pobo TI"; Filename: "{app}\MeriPoboTI.exe"; IconFilename: "{app}\icone.ico"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: none; ValueName: "MeriPoboTI_Alerta"; Flags: deletevalue

[Run]
Filename: "{app}\MeriPoboTI.exe"; Description: "Abrir Meri Pobo TI"; Flags: nowait postinstall skipifsilent
