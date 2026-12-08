# TPG PSLink Cloud Studio

Ein Studio im Browser, in dem man TPG-PSLink-Jobs in einer lesbaren YAML-Notation bearbeitet, statt das verschachtelte JSON von Hand zu pflegen. Beim Export wird daraus das JSON, das PSLink erwartet. Kommentare stehen nur im Studio und kommen nicht ins JSON.

## Funktionen

- **YAML-Editor** mit Syntaxhervorhebung, Einklappen, Suche und Vorlagen für alle Aktionstypen.
- **Kommentare** mit `#`. Mit Strg+/ (Mac: Cmd+/) kommentierst du markierte Zeilen aus oder wieder ein. Eine auskommentierte Aktion wird nicht exportiert.
- **Struktur Masterjob → Subjobs, ein JSON**: Ein Subjob ist ein eigenes Dokument mit nur Blöcken (ohne `job:`/`blocks:`), das einem Masterjob zugeordnet ist. Beim Export entsteht ein JSON für den ganzen Job: die Blöcke der Subjobs werden an die des Masterjobs angehängt. Ein Ablaufbaum zeigt, welche Blöcke über `ExecuteBlock`, `If` und `For` aufgerufen werden.

  ```yaml
  # Subjob: 910 - Projekte laden
    - block: laden
      actions:
        - QueryOData: ODATA_Projekte
          system: PPP
          entity: tpg_projects
          into: "@Projekte"
  ```
- **Prüfung** gegen das Schema in [`schema/pslink-job.schema.json`](schema/pslink-job.schema.json): Pflichtfelder, Datentypen, `@`-Parameter und Verweise auf Blöcke. Solange es Fehler gibt, ist der Export gesperrt. Jeder Fehler springt per Klick in die betroffene Zeile.
- **Datenfluss**: welche Entitäten gelesen und geschrieben werden, welche SAP-RFCs und Mails es gibt, wo jeder Parameter gesetzt und gelesen wird.
- **Import und Export**: JSON-Dateien werden beim Import automatisch in YAML übersetzt. Exportieren kannst du das JSON eines Jobs oder ein ZIP mit JSON, YAML und Dokumentation für einen oder alle Jobs.
- **Mandanten und Dataverse**: Jobs gehören zu einem Mandanten mit eigenen Systemlinks. Für Dataverse-Links lädst du einen Metadaten-Snapshot (`$metadata`, optional `EntityDefinitions`); das Studio prüft damit Entitäten, Spalten, Lookups und Schlüssel und schlägt echte Namen vor.
- **Dataverse-Connector und Probelauf**: Mit dem Claude-Connector „Microsoft Dataverse“ lädt das Studio Tabellen und Spalten direkt aus der Umgebung und führt QueryOData-Aktionen lesend als Probelauf aus (nur `describe` und `read_query`).
- **Referenzjobs**: Jobs anderer Kunden als Vorlage markieren; sie werden nicht gegen Dataverse geprüft.
- **KI-Assistent**: Claude beantwortet Fragen zum Job und schreibt eine Dokumentation. Für Microsoft 365 Copilot wird derselbe Kontext als Prompt kopiert.

## Notation

```yaml
job:
  id: 3f0c2a8e-6b1d-4c7a-9e55-0a1b2c3d4e5f
  name: 900 - MASTER - Beispiel
  description: Liest Projekte und schreibt Änderungen zurück

blocks:
  - block: "1"                 # der erste Block ist der Einstieg
    actions:
      - ExecuteBlock: C1_Laden
        run: laden

  - block: laden
    actions:
      - QueryOData: ODATA_Projekte
        system: PPP
        entity: tpg_projects
        select: tpg_projectid,tpg_name
        filter: "'statecode eq 0'"
        into: "@Projekte"

      # - SendMail: DEBUG_Mail    ← auskommentiert, nicht im Export
      #   to: "'name@firma.ch'"
```

| Typ | Felder im Studio | Wird im JSON zu |
|---|---|---|
| `Query` | `query` (NQuery), `into` | `input.query`, `output.result` |
| `QueryOData` | `system`, `entity`, `select`, `filter`, `expand`, `into` | `systemLink`, … |
| `SetParameter` | `value`, `into` | `input.value` |
| `ExecuteBlock` | `run` | `input.blockId` |
| `If` | `condition`, `then`, `else` | `thenBlockId`, `elseBlockId` |
| `For` | `from`, `to`, `step`, `var`, `do` | `fromValue`, `toValue`, `step`, `valueParameterName`, `doBlockId` |
| `ExecuteSapRfc` | `system`, `calls: [{name, params: {NAME: Ausdruck}}]`, `into: {Ausgabe: "@P"}` | `rfcCalls[].inputParameters`, `output` |
| `AnalyzeDifferences` | `left`, `right`, `match`, `cases: {_isCreate: {Spalte: Ausdruck}}`, `into` (optional) | `mapCases[].mappings`; Ausgaben standardmäßig `@duplicates`, `@operations`, `@mappings`, `@mappedOperations` |
| `MaintainOData` | `system`, `entities: [{entity, keys, operations, mappings, relations: {nav: Referenz}}]`, `into` | `entityName`, `keyColumnNames`, `relations[]` |
| `SendMail` | `to`, `subject`, `body` | `input.*` |

Wenn eine Aktion nicht in die Kurzform passt, schreibst du `input:` und `output:` genau wie im JSON. Sie wird dann unverändert übernommen.

## Nutzung

`index.html` ist eine einzelne, eigenständige Datei: im Browser öffnen oder über GitHub Pages bereitstellen (Settings → Pages → Branch `main`, Ordner `/`).

| | als Claude-Artifact | eigenständig (`index.html`) |
|---|---|---|
| Speicherort der Jobs | gemeinsamer Speicher des Artifacts | `localStorage` dieses Browsers |
| Fragen und Doku mit Claude | direkt im Studio | Prompt kopieren und in Claude oder Copilot einfügen |
| Datei speichern | Download-Dialog von Claude | normaler Browser-Download |

Die Bibliotheken (CodeMirror 5, js-yaml, marked, DOMPurify, JSZip) werden mit festen Versionen von jsDelivr geladen.

## Entwicklung

```bash
npm install
npm test         # Roundtrip JSON → YAML → JSON und Validierung
npm run build    # baut index.html aus src/
```

| Pfad | Inhalt |
|---|---|
| `src/core.js` | Übersetzung YAML ↔ JSON, Validierung, Analyse, Autovervollständigung (Browser und Node) |
| `src/dataverse.js` | Dataverse-Metadaten einlesen, Jobs dagegen prüfen, Vorschläge und KI-Kontext |
| `src/page.html` | Oberfläche des Studios |
| `src/codemirror.css` | Basis-CSS von CodeMirror, wird beim Build eingebettet |
| `schema/` | JSON Schema der PSLink-Jobs |
| `examples/` | Beispieljobs; jeder wird im Test hin und zurück übersetzt |
| `test/fixtures/` | Synthetische Dataverse-Metadaten nur für Tests |
| `index.html` | Build-Ergebnis, nicht von Hand bearbeiten |

Einen neuen Beispieljob in `examples/` legen und `npm test` ausführen: Der Test prüft, dass das JSON nach dem Weg über YAML identisch bleibt.

## KI-Anbieter

Der KI-Assistent ist nicht an ein Modell gebunden (`src/ai.js`). Im KI-Tab wählbar:

| Anbieter | Wo es läuft | Hinweise |
|---|---|---|
| Claude | in der Claude-Ansicht / Desktop-App | inkl. lesender Dataverse-Werkzeuge über den Connector |
| Azure OpenAI / Azure AI Foundry | lokale `index.html`, eigene Webseite, VS Code | Endpunkt, Deployment und Schlüssel unter „Einrichten“; Schlüssel nur lokal im Browser. In der Claude-Ansicht blockiert der Browser Aufrufe an fremde Server. |
| Claude (Anthropic-API / Foundry) | lokale `index.html`, eigene Webseite, VS Code | API-Schlüssel von console.anthropic.com oder Claude-Deployment in Microsoft Foundry; Modell z. B. `claude-sonnet-5-5`. |
| Anderes LLM (OpenAI, Mistral, Gemini, OpenRouter, Ollama, LM Studio, eigener Endpunkt) | lokale `index.html`, eigene Webseite, VS Code | OpenAI-kompatible Schnittstelle; Vorlage, Modell und Schlüssel unter „KI-Modell“. Ohne gewähltes/verfügbares Modell ist der KI-Assistent ausgeblendet. |
| VS Code (Copilot) | geplante VS-Code-Erweiterung | Webview-Brücke `lm.request`/`lm.delta`/`lm.tool`/`lm.done`, Protokoll in `src/ai.js` |
| Manuell | überall | Prompt mit Job-Kontext kopieren (z. B. für Microsoft 365 Copilot), Antwort bzw. Dokumentation wieder einfügen |

## Lokal starten und Dataverse direkt anbinden (ohne Claude)

```bash
npm start            # http://localhost:5173
```

**App-Registrierung in Entra** (einmal pro Tenant der Dataverse-Umgebung):

1. *App registrations → New registration*, Plattform **Single-page application**, Redirect-URI `http://localhost:5173/redirect.html`.
2. *API permissions → Add → Dynamics CRM → Delegated → user_impersonation*; ggf. Admin-Zustimmung erteilen.
3. Kein Client Secret nötig.

**Im Studio:** Mandanten-Dialog → Dataverse-Systemlink → „Direkter Zugang“: Tenant-ID (oder Domäne) und Client-ID eintragen → „Anmelden & testen“ → „Metadaten direkt laden…“. Der Schalter „KI darf Daten abfragen“ legt fest, ob die KI Datensätze lesen darf oder nur Metadaten bekommt.

Daten aus Claude übernehmen: in der Claude-Version „Alle Jobs als ZIP“ exportieren, lokal „Studio-ZIP importieren“.



## VS Code

Das Studio gibt es auch als VS-Code-Erweiterung: `npm run build:vscode` erzeugt `vscode/pslink-job-studio-<version>.vsix`, Installation über „Erweiterungen → … → Aus VSIX installieren…“. Details in `vscode/README.md`.

## Workgroup-Standard (job-definition-generation)

Das Studio übernimmt Verifier, Action-Katalog und Spezifikation aus dem Repo der Workgroup `job-definition-generation`. Beim Build sucht es das Repo in dieser Reihenfolge:

1. Umgebungsvariable `PSLINK_WG_DIR`
2. Nachbarordner `../job-definition-generation`
3. `./workgroup/job-definition-generation`

```powershell
git clone <gitea>/…/job-definition-generation.git ..\job-definition-generation
npm install
npm start
```

Ohne das Repo baut das Studio ohne Workgroup-Teil (eigene Prüfungen und Lernen aus Referenzjobs funktionieren weiter). Das Repo selbst wird nicht ins Studio kopiert; `index.html` und die VS-Code-Erweiterung enthalten den Verifier als Bundle.

| Teil | Wirkung im Studio |
| --- | --- |
| Verifier (`src/`) | zusätzliche Prüfung im Tab „Prüfung“, KI-Werkzeug `pslink_verify` |
| Registry + `example-jobs/` | Action-Katalog für die Autovervollständigung (nur Feldnamen und Typen, keine Werte) |
| `spec/*.md` | Standard-Skills für den KI-Assistenten (im Skills-Dialog schaltbar) |
