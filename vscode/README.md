# PSLink Job Studio für VS Code

Öffnet das PSLink Job Studio in einem Editor-Tab: Befehlspalette (Strg+Umschalt+P) → **PSLink: PSLink Job Studio öffnen**.

## Was in VS Code anders ist

| Bereich | Verhalten |
| --- | --- |
| Speicher | Jobs, Mandanten und Skills liegen dauerhaft im Speicher der Erweiterung (Befehl **PSLink: Speicherort der Studio-Daten anzeigen**). Für Austausch und Versionierung: Export als ZIP bzw. „In lokalen Ordner speichern“ und die YAML-Dateien ins Git-Repo legen. |
| Export in Ordner | „In lokalen Ordner speichern“ schreibt nach `<Workspace>/PSLink/<Mandant>` (Einstellung `pslinkStudio.exportFolder`). |
| Dateien speichern | Speichern-Dialog von VS Code. |
| Dataverse | Anmeldung über das Microsoft-Konto in VS Code. Mit Client-ID im Systemlink nutzt VS Code eure Entra-App: dort zusätzlich die Plattform „Mobile- und Desktopanwendungen“ mit den Redirect-URIs `ms-appx-web://Microsoft.AAD.BrokerPlugin/<Client-ID>` (Windows-Anmeldung WAM), `https://vscode.dev/redirect` und `http://localhost` eintragen und „Öffentliche Clientflows zulassen“ auf Ja setzen. Ohne Client-ID wird die Microsoft-App von VS Code verwendet (braucht ggf. Admin-Zustimmung für Dynamics CRM). |
| KI-Modell | „VS Code“ nutzt Sprachmodelle, die in VS Code registriert sind (z. B. GitHub Copilot). Azure OpenAI und „Anderes LLM“ funktionieren direkt aus dem Studio. |
| Bibliotheken | CodeMirror, js-yaml, marked, DOMPurify und JSZip sind in der Erweiterung enthalten – kein CDN nötig. |

## Bauen und installieren

```powershell
npm install
npm run build:vscode       # baut index.html, kopiert es mit den Bibliotheken nach vscode/media und packt die .vsix
code --install-extension vscode/pslink-job-studio-<version>.vsix
```

Alternativ in VS Code: Erweiterungen → „…“ → **Aus VSIX installieren…**
