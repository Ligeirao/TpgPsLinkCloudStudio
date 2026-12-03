# Änderungen

Die aktuelle Version steht im Studio oben links neben dem Namen (Tooltip: Build-Zeitpunkt).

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
