# Änderungen

Die aktuelle Version steht im Studio oben links neben dem Namen (Tooltip: Build-Zeitpunkt).

## 1.4.0 – 2026-12-03

- **Mandanten** als oberste Ebene: Jobliste Mandant → Masterjob → Subjobs. Jeder Mandant hat eigene Systemlinks (z. B. PPP = Dataverse mit Umgebungs-URL, SAP). Job-Zuordnung über „Mandant“ im Jobbereich; Subjobs ziehen mit. ZIP-Export legt einen Ordner je Mandant an.
- **Dataverse-Metadaten-Snapshot** je Mandant und Dataverse-Link: `$metadata` importieren, optional `EntityDefinitions` für Primär- und Anzeigenamen. Gespeichert komprimiert im Studio (bzw. in IndexedDB bei der eigenständigen `index.html`).
- **Prüfung gegen Dataverse**: Entitätsmengen, `select`-Spalten, `filter`-Spalten (Warnung), `expand`-Navigationen, `keys`, `relations` inkl. Zieltabelle der Referenz, Zielspalten in `AnalyzeDifferences`. Mit Korrekturvorschlag, z. B. `tpg_name` → `tpg_subject` (Primärname).
- **Vorschläge aus den Metadaten** bei `entity`, `select`, `keys: [`, `relations` (mit fertiger Referenz) und den Mapping-Spalten unter `_isCreate`/`_isUpdate`/`_isDelete`.
- **KI-Assistent** bekommt Mandant, Tabellenverzeichnis und die Spalten der verwendeten bzw. in der Frage genannten Tabellen; YAML aus Antworten lässt sich am Cursor einfügen oder als neuer Job anlegen.
- Mandanten-Dialog speichert beim Schließen automatisch.

## 1.3.0 – 2026-12-03

- Felder erscheinen automatisch: Enter in einer Aktion (bzw. in `job:`, Blöcken, `entities`, `calls`, `cases`) öffnet die Liste der noch fehlenden Felder, Pflicht zuerst. Tab oder Klick übernimmt; Enter erzeugt wie gewohnt nur eine neue Zeile.
- Zusätzliches Tastenkürzel Strg+I (auch auf dem Mac, wo Strg+Leertaste oft die Eingabequelle umschaltet).

## 1.2.0 – 2026-12-03

- Autovervollständigung im YAML-Editor:
  - „- “ unter `actions:` zeigt alle Aktionstypen mit Zweck und Pflichtfeldern; die Auswahl fügt die Aktion mit allen Pflichtfeldern ein und markiert die Aktions-ID zum Überschreiben.
  - In einer Aktion (und in `entities`, `calls`, `cases`, `job`, Blöcken) zeigt eine neue Zeile die noch fehlenden Felder, **Pflicht** zuerst, dann **optional**.
  - Werte: `run`/`then`/`else`/`do` → Block-IDs, `into`/`left`/`right`/`operations`/`mappings` oder `@` → vorhandene Parameter, `system` und `entity` → bereits verwendete Werte.
  - Strg+Leertaste öffnet die Vorschläge jederzeit.
- Fehlerbehebung: Die eigenständige `index.html` war ausserhalb von Claude blockiert (unsichtbarer Dialog über der Seite).
- Fehlerbehebung: Die Unterstreichung der Aktionstypen im Editor reichte bis zum Zeilenanfang.

## 1.1.0 – 2026-12-03

- `Query` wird als **NQuery** bezeichnet (ältere, SQL-verwandte Syntax, kein Standard-SQL): Ablaufbaum-Kürzel „NQ“, Notationshilfe, Datenfluss, KI-Prompts, README.
- Versionsnummer im Kopf des Studios.
- Eigenständige `index.html`: Exporte als normaler Browser-Download.
- Neuer Ordner `copilot/`: Instruction und Wissensdatei für den Copilot-Agent „TPG PSLink Job Analyzer & Builder“ (Analyse und Erstellung von Jobs nach Schema und Referenzjobs).

## 1.0.0 – 2026-11-30

- Erste Version: YAML-Editor mit Kommentaren, Master/Subjob-Struktur, Ablaufbaum, Prüfung gegen das Schema, JSON- und ZIP-Export, Datenfluss, KI-Assistent für Fragen und Dokumentation.
