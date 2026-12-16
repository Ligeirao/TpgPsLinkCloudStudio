# Änderungen

Die aktuelle Version steht im Studio oben links neben dem Namen (Tooltip: Build-Zeitpunkt).

## 1.36.0 – 2026-12-16

- Masterjobs auf- und zuklappen: Ein Pfeil vor dem Masterjob blendet seine Subjobs ein oder aus. Zugeklappt zeigt „+n“ die Anzahl. Wird ein Subjob geöffnet, klappt sein Master automatisch auf.
- Fehlerzahl pro Mandant: Eine rote Zahl in der Kopfzeile zeigt, wie viele Jobs des Mandanten Fehler haben. Sie ist auch bei zugeklapptem Mandanten sichtbar und wird beim Tippen aktualisiert.
- Kompaktere Mandanten-Kopfzeile: „+ Job“, Import und ⚙ erscheinen erst, wenn die Maus darüber ist oder die Tastatur dort steht. Auf Touch-Geräten bleiben sie sichtbar.
- Breite der Jobliste: Der Griff zum Ziehen ist jetzt sichtbar markiert, und die Leiste darf bis 760 px breit werden (bisher 520 px).

## 1.35.0 – 2026-12-16

- Mandantenfilter in der Jobliste: eine Auswahlbox mit Mehrfachauswahl, Suchfeld und Jobanzahl pro Mandant. „Alle“ setzt den Filter zurück, „Nur Treffer“ wählt alle Mandanten, die zur Suche passen. Der Mandant des geöffneten Jobs bleibt immer sichtbar. Die Auswahl bleibt erhalten.
- Mandanten auf- und zuklappen: Pfeil vor dem Mandantennamen sowie „Alle auf“ und „Alle zu“. Zugeklappte Mandanten zeigen nur Kopfzeile und Jobanzahl. Wird ein Job geöffnet, klappt sein Mandant automatisch auf. Der Mandant des geöffneten Jobs ist farbig hervorgehoben.

## 1.34.3 – 2026-12-15

- Dataverse-Prüfung von OData-`filter`: Verkettete NQuery-Ausdrücke wie `'tpgch_entryid eq ''' + currentPSLinkQueueEntryId + ''''` werden jetzt richtig gelesen. Teile außerhalb der Hochkommas (Parameter, Funktionen) gelten als Werte und nicht mehr als Spalte der Tabelle. Spalten in den Literal-Teilen werden weiter geprüft. Ein Typvergleich mit einem solchen Wert wird nicht bemängelt.

## 1.34.2 – 2026-12-14

- Autovervollständigung unter `into:` einer AnalyzeDifferences: Das Studio schlägt die vier Ausgaben `duplicates`, `operations`, `mappings` und `mappedOperations` vor (nur die noch fehlenden), als Wert jeweils den Standardparameter und die Parameter des Jobs.

## 1.34.1 – 2026-12-14

- AnalyzeDifferences zeigt im YAML jetzt immer alle vier Ausgabetabellen unter `into:` (`duplicates`, `operations`, `mappings`, `mappedOperations`), auch wenn sie auf die Standardnamen `@duplicates` usw. zeigen. Bisher wurden sie in diesem Fall ausgeblendet. Die Vorlage für eine neue AnalyzeDifferences-Action enthält sie ebenfalls. Das JSON ändert sich nicht.

## 1.34.0 – 2026-12-14

- Neu: Regeltabelle für den Workgroup-Verifier („Prüfung“ → **Regeln…**). Jede Meldung lässt sich pro Code abschalten oder auf Fehler, Warnung oder Hinweis umstufen. Das gilt für die Prüfung im Studio und für die Selbstprüfung des KI-Assistenten.
- Die Tabelle kennt alle Codes des eingebauten Workgroup-Standards. Kommen nach einem Update neue Codes dazu, sind sie als „neu“ markiert und standardmäßig aktiv. Entfallene Codes werden angezeigt. Eigene Einstellungen bleiben erhalten.
- Export und Import als JSON, um die Tabelle im Team zu teilen. Angepasste Meldungen tragen den Zusatz „(Stufe angepasst)“.

## 1.33.1 – 2026-12-14

- Keine Warnung mehr, wenn im OData-Filter einer QueryOData eine Guid-Spalte mit einem Wert in Anführungszeichen verglichen wird (`tpg_projectid eq '…'`). Das ist im OData-Filter von PSLink erlaubt. Die übrigen Typvergleiche im Filter und in NQuery (WHERE, JOIN, match) bleiben.

## 1.33.0 – 2026-12-13

- **Suche im JSON:** Suchfeld im JSON-Tab (auch Strg+F, wenn der Tab aktiv ist). Treffer werden markiert und gezählt; Enter / Umschalt+Enter springt zum nächsten bzw. vorherigen.
- **Im JSON zeigen:** Knopf „⇢ Im JSON zeigen“ bzw. Strg+Alt+J springt im JSON-Tab zu der Stelle, an der der Cursor im YAML steht – Block, Action und Feld, auch bei anderen Feldnamen (z. B. into → targetParameter) und für Subjobs im Gesamt-JSON. Nur auf Anweisung, nicht automatisch.
- **Zurück ins YAML:** Doppelklick auf eine Zeile im JSON setzt den Cursor an die passende Stelle im YAML, bei Bedarf im richtigen Subjob.

## 1.32.1 – 2026-12-13

- Korrigiert: Bei teilweise geladenen Metadaten (ohne Tabellenverzeichnis mit den echten Entitätsmengen) meldete die Prüfung Tabellen mit unregelmäßigem Plural als „gibt es nicht“, bis die Tabelle z. B. über den KI-Assistenten nachgeladen war. Jetzt erscheint in diesem Fall eine Warnung mit Hinweis auf „Metadaten direkt laden…“; ein Fehler kommt nur noch bei einem naheliegenden Tippfehler. Vorschläge stammen aus dem echten Tabellenverzeichnis, sobald es geladen ist.

## 1.32.0 – 2026-12-13

- **Jobs in einen Mandanten importieren:** Jeder Mandant hat in der Jobliste neben „+ Job“ den Knopf „⇪“. Er importiert JSON- oder YAML-Dateien direkt in diesen Mandanten – auch in einen neuen Mandanten ohne Jobs. „Job einfügen“ fragt jetzt nach dem Mandanten. Bisher landete ein Import immer beim Mandanten des gerade offenen Jobs.
- **Dataverse ohne Delegation (VS Code):** Im Systemlink unter „Anmeldung“ lässt sich „Anwendung ohne Delegation (Client-Secret)“ wählen. Das Studio holt das Token dann per Client Credentials mit der App-Registrierung statt mit dem eigenen Benutzer. Das Secret liegt nur im SecretStorage von VS Code (nie im Studio-Speicher, Export oder Repo). Voraussetzung ist ein Anwendungsbenutzer mit Sicherheitsrolle in der Umgebung. Im Browser und in Claude ist diese Art bewusst nicht möglich.

## 1.31.0 – 2026-12-12

- **KI-Abschnitte zielgenau einsetzen:** Die Grundanweisung verlangt jetzt von jedem Modell, nur den neuen oder geänderten Abschnitt zu liefern statt den ganzen Job, mit einer Zielzeile darüber: „Einfügen: in Block B nach A“, „Einfügen: am Anfang von Block B“, „Einfügen: als neuer Block nach B“ oder „Ersetzen: A in Block B“ (auch englisch).
- Unter so einem Abschnitt erscheint der Knopf „Einsetzen: …“. Er zeigt eine Vorschau und setzt den Abschnitt an genau dieser Stelle ein – auch in einem Subjob, wenn der Block dort liegt. Einrückung wird angepasst; der Rest des Jobs, auch Kommentare, bleibt unverändert. Ohne Zielzeile bleibt „Am Cursor einfügen“.

## 1.30.1 – 2026-12-11

- Korrigiert: Google Gemini (OpenAI-kompatibel) brach bei Werkzeugaufrufen mit „Function call is missing a thought_signature“ ab. Das Studio gibt die Zusatzangaben eines Werkzeugaufrufs (`extra_content`, bei Gemini die `thought_signature`) jetzt unverändert an das Modell zurück.

## 1.30.0 – 2026-12-11

- **Blöcke auslagern:** Neuer Knopf „Blöcke auslagern…“ beim Masterjob (und bei zugeordneten Subjobs). Blöcke auswählen, Ziel „Neuer Subjob“ mit Namen oder einen bestehenden Subjob wählen; die Blöcke wandern samt Kommentaren direkt darüber dorthin. Der Einstiegsblock bleibt im Masterjob, ein Subjob behält mindestens einen Block. Aufrufe bleiben gültig, das JSON bleibt bis auf die Reihenfolge der Blöcke gleich.

## 1.29.1 – 2026-12-11

- Zurückgenommen: die Darstellung von AnalyzeDifferences mit `mapCases`/`mappings`/`rightColumnName`/`valueExpression` aus 1.29.0. Es gilt wieder die Kurzform `cases:` mit `Bedingung: {Zielspalte: Ausdruck}`, wie bis 1.28.1.

## 1.28.1 – 2026-12-11

- Korrigiert: Die Prüfung meldete „Parameter … wird gelesen, bevor eine vorherige Aktion ihn setzt“ für die Schleifenvariable einer For-Aktion (`valueParameterName`). Die For-Aktion setzt die Variable jetzt in der Ablaufprüfung, bevor ihr do-Block läuft.

## 1.28.0 – 2026-12-11

- Probelauf und Vorschau-Lauf lesen Dataverse nur noch als echtes OData (Direktzugriff im Browser oder VS Code). In der Claude-Ansicht, wo der Connector nur Dataverse-SQL kann, sind beide Knöpfe ausgeblendet, auch der Probelauf in der Job-Übersicht.
- Zurückgenommen: die Übersetzung von OData in Dataverse-SQL für Probelauf und Vorschau-Lauf, die Umbenennung von Lookup-Spalten (1.27.1) und der Warnhinweis dazu (1.27.2). Ergebnisse werden nicht mehr nachträglich angepasst.

## 1.27.2 – 2026-12-10

- Warnhinweis in der Claude-Ansicht: Der Vorschau-Lauf zeigt oben, dass Dataverse dort über den Connector als Dataverse-SQL gelesen wird (Annäherung an QueryOData: Lookups umbenannt, `$expand` entfällt, nicht übersetzbare Filter fallen weg). Betroffene Schritte sind mit ⚠ markiert und nennen die umbenannten Spalten (`tpg_project → _tpg_project_value`). Auch der Probelauf weist auf die Umbenennung hin.

## 1.27.1 – 2026-12-10

- Lookups in der Claude-Ansicht: Dataverse-SQL liefert Lookup-Spalten unter dem logischen Namen (`tpg_project`). Probelauf und Vorschau-Lauf benennen sie jetzt wieder so, wie sie im `select` stehen (`_tpg_project_value`), also wie QueryOData im JobRunner. Folgende Queries finden die Spalte damit auch in der Claude-Ansicht.

## 1.27.0 – 2026-12-10

- **Vorschau-Lauf Stufe 2 – NQuery wird ausgeführt:**
  - **Query**-Actions laufen jetzt im Studio: `SELECT` mit Ausdrücken und Aliasen, `*` und `T.*`, `WHERE`, `INNER/LEFT/RIGHT/FULL/CROSS JOIN`, abgeleitete Tabellen, `GROUP BY` mit `COUNT/SUM/AVG/MIN/MAX/CONCAT/VAR/STDEV`, `HAVING`, `DISTINCT`, `TOP`, `ORDER BY` (Spalte, Alias, Position, ASC/DESC), `UNION [ALL]`, `INTERSECT`, `EXCEPT`, `WITH` (CTEs). Tabellen kommen vom Heap (Ergebnisse von QueryOData oder früheren Queries).
  - **Unterabfragen in Ausdrücken:** `(SELECT …)`, `EXISTS`, `IN (SELECT …)`, `ALL/ANY`; SetParameter mit `SELECT …` liefert den Einzelwert.
  - **AnalyzeDifferences** wird berechnet: Abgleich über `match` (bei Gleichheiten mit Hash-Abgleich), Duplikate, `mapCases` mit `_isCreate/_isUpdate/_isDelete`, `_left`/`_right`. Ergebnis wie im JobRunner: `operations`, `mappings`, `mappedOperations`, `duplicates`; unveränderte Updates fallen weg.
  - **MaintainOData** (trocken) zeigt pro Entität, wie viele Datensätze angelegt, geändert und gelöscht würden, mit den Tabellen operations und mappings. **SendMail** mit `table` zeigt die Zahl der Mails.
  - Leere Dataverse-Ergebnisse behalten die Spalten aus `select`.
- Geprüft gegen alle 105 Beispieljobs der Workgroup (ohne Absturz; Abbrüche nur wegen fehlender Daten oder nicht simulierbarer Actions).
- Weiterhin nachgefragt: QueryDatabase (SQL), PowerShell, SAP, Client-Blöcke.

## 1.26.0 – 2026-12-10

- **Vorschau-Lauf (Stufe 1):** Neuer Knopf „▶▶ Vorschau-Lauf“ simuliert den ganzen Job ab dem ersten Block – mit echten Lesezugriffen, ohne zu schreiben.
  - Echt ausgeführt: QueryOData gegen Dataverse (Direktzugriff bzw. VS Code; in der Claude-Ansicht als Dataverse-SQL über den Connector), SetParameter, If, For, ExecuteBlock. Filter und uri werden mit den aktuellen Parametern ausgewertet; Seiten werden bis zur gewählten Obergrenze nachgeladen.
  - Ausdrücke werden mit dem NQuery-Parser der Workgroup gelesen und im Studio ausgewertet (Operatoren, CASE, COALESCE, LIKE, Funktionen wie TO_STRING/GETDATE/FORMAT, .NET-Member wie AddDays/PadLeft, `@T.Spalte`, `@T.Spalte(n)`, `@T.RowCount()`).
  - Trockenlauf für schreibende Actions (MaintainOData, SendMail …): zeigt Empfänger, Betreff bzw. Entitäten, schreibt und sendet nichts.
  - Nicht simulierbare Actions (Query/NQuery, QueryDatabase, SAP, PowerShell, Client-Blöcke …): Nachfrage mit Testdaten (Wert oder Tabelle aus Excel einfügen), „Leer annehmen“ oder Abbrechen. Testdaten werden pro Job und Action gemerkt. Wird die Ausgabe später nicht gelesen, wird die Action übersprungen.
  - Ergebnis: Ablauf mit Status je Schritt (gelesen, berechnet, Ablauf, trocken, Testdaten, angenommen, übersprungen), Parametertabelle mit Typ und Herkunft, Zwischentabellen (erste 100 Zeilen), Sprung ins YAML. Alles, was von Testdaten oder Annahmen abhängt, ist mit ⚠ markiert.
  - Job-Parameter (`job.parameters`) werden vor dem Start abgefragt und gemerkt.
- Workgroup-Bundle stellt jetzt auch den NQuery-Parser bereit.

## 1.25.0 – 2026-12-10

- **Typgenaue Vorschläge nach dem Punkt:** Das Studio erkennt den .NET-Typ vor dem Punkt und schlägt dessen Eigenschaften und Methoden mit Parametern und Rückgabetyp vor – z. B. nach `GETDATE().` → `AddDays(value: Double) : DateTime`, `AddMonths`, `Year`, `DayOfWeek` …; nach `TO_STRING(…).` → `PadLeft(totalWidth: Int32) : String (+1)`. Erkannt werden Funktionen, Literale (`'…'`, `#2026-01-01#`, Zahlen), Ketten (`@now.AddDays(-7).`) und skalare Parameter aus SetParameter, `typeOrSchema` und For. Quelle: Typkatalog des Workgroup-Verifiers (Server- bzw. Client-Profil).
- Funktionsliste aus dem Typkatalog: enthält jetzt auch die Funktionen, die JobRunner ergänzt (z. B. `TO_SAP_DATS`, `WEEK`, `FIRST_DATE_OF_WEEK`) und die Aggregate.
- Ersatzliste ohne Workgroup-Standard bereinigt (kein `DATEADD` mehr – das gibt es in NQuery nicht).

## 1.24.2 – 2026-12-10

- Vorschläge in mehrzeiligen Abfragen kommen jetzt auch in weiter eingerückten Folgezeilen (z. B. ausgerichtete Spaltenlisten unter SELECT).

## 1.24.1 – 2026-12-10

- Systemlink „SQL-Datenbank“ mit **Version** (unbekannt, SQL Server 2016/2017/2019/2022, Azure SQL Database, Azure SQL Managed Instance).
  - Vorschläge in QueryDatabase zeigen SQL-Server-Funktionen mit „ab Version“; ist die Version bekannt, nur die vorhandenen.
  - Prüfung warnt bei Funktionen, die es in der Version noch nicht gibt (z. B. STRING_AGG vor 2017, GREATEST vor 2022), und bei Azure SQL Database vor datenbankübergreifenden Namen, OPENQUERY/OPENROWSET und USE.

## 1.24.0 – 2026-12-10

- **Mehrzeilige Abfragen:** „⇅ Abfrage formatieren“ (Strg+Alt+F) bricht die Abfrage am Cursor vor SELECT, FROM, JOIN, WHERE, GROUP BY, ORDER BY … um (YAML `>-`, im JSON bleibt es eine Zeile) bzw. bringt sie wieder auf eine Zeile. Beim JSON-Import werden lange Abfragen automatisch so dargestellt – nur wenn das JSON danach exakt gleich bleibt (geprüft an allen 105 Workgroup-Beispielen).
- Warnung mit „Beheben“, wenn ein zusammengefalteter Block („>“) `--`-Kommentare enthält (würde den Rest auskommentieren) → Umwandlung in `|`.
- **Vorschläge innerhalb von Abfragen** je nach Action und Feld: NQuery-Schlüsselwörter und alle 61 eingebauten Funktionen mit Signatur (aus dem Workgroup-Standard), Parameter, nach `@Tabelle.` deren Spalten sowie `RowCount()`/`Col()`, `_left.`/`_right.` (AnalyzeDifferences), `_entity.`/`_entity_NewValue.` (MaintainOData), `_table.` (SendMail), .NET-Methoden wie `PadLeft`, OData-Operatoren im QueryOData-Filter, SQL-Schlüsselwörter in QueryDatabase. Spalten erkennt das Studio aus QueryOData-`select`, SELECT-Listen und AnalyzeDifferences.
- **SQL-Prüfung für QueryDatabase:** eindeutige Strukturfehler (offene Klammern, Texte, `[Namen]`, Kommentare, Komma vor FROM/`)`). Bewusst keine volle T-SQL-Grammatik: ein getesteter Parser meldete bei 6 von 22 echten Workgroup-Abfragen Fehler, obwohl sie gültig sind.

## 1.23.1 – 2026-12-10

- Neue Systemlink-Typen im Mandanten: **SQL-Datenbank** (QueryDatabase), **PowerShell (HTTP)** (ExecutePowerShell, optional) und **MS Project Client** (Dataverse-Umgebung des MS-Project-Clients für `clientSystemLinks` und Impersonation; Metadaten und Prüfungen wie bei Dataverse).
- Prüfung: QueryDatabase und ExecutePowerShell werden gegen den passenden Systemlink-Typ geprüft; Aliase in `clientSystemLinks` müssen im Mandanten existieren.

## 1.23.0 – 2026-12-10

- **Neue Ablauf-Ansicht** im Stil der Workgroup-Oberfläche: Blöcke als Karten mit allen Actions (Typ, ID, Ziel bzw. Ausgabe), Pfeile ab der aufrufenden Action (ruft auf / wenn ja / sonst / Schleife), Client-Blöcke (`projectDesktop`) und Subjobs gekennzeichnet, Fehler/Warnungen als Punkt an Block bzw. Action.
  - Waagerecht oder senkrecht (senkrecht passt in schmale Fenster: Ebenen untereinander, Pfeile in einer Bahn rechts), Zoom (Buttons, Strg+Mausrad), Einpassen, Verschieben mit der Maus, „Breite Ansicht“ über dem Editor (Esc schließt).
  - Klick auf Blockkopf, Action, Pfeil oder Fehlerpunkt springt zur passenden YAML-Zeile (auch in Subjobs). Umgekehrt wird die Action unter dem Cursor im Ablauf hervorgehoben.
- **Prompt-Caching:** Der gleichbleibende Teil (Rolle, Notation, Skills, Workgroup-Spezifikation, Referenzjobs) steht als System-Teil vorne; Claude über die Anthropic-API markiert ihn für den Cache, Azure OpenAI/OpenAI cachen automatisch. Unter jeder Antwort steht der Verbrauch: Eingabe, davon aus dem Cache, Ausgabe.

## 1.22.2 – 2026-12-09

- Skills-Dialog: Der Workgroup-Skill heißt jetzt „NQuery in den Actions (Felder, Auswertung, Typen)“ statt „NQuery-Verträge der Actions“.

## 1.22.1 – 2026-12-08

- Neuer Job startet ohne Beispiel-Actions: Kopf, `job:`, `blocks:` und der erste Block bis `actions:`. Ein Block ohne Actions ist eine Warnung, kein Fehler.

## 1.22.0 – 2026-12-08

- **Claude als eigenständiges Modell:** neuer Anbieter „Claude (Anthropic-API / Foundry)“ – über api.anthropic.com, Claude in Microsoft Foundry oder ein Gateway. Mit Streaming und Werkzeugen (Dataverse, `pslink_verify`). Damit läuft Claude auch in VS Code und in der lokalen Version.
- Der Dialog „KI-Modell“ zeigt „Claude (in Claude)“ nur noch in der Claude-Ansicht und „VS Code“ nur in VS Code.

## 1.21.1 – 2026-12-08

- Mandanten-Dialog: Der Bereich „Über Claude-Connector“ erscheint nur noch in der Claude-Ansicht; lokal und in VS Code gilt der direkte Zugang.
- VS Code: Der Dialog nennt die nötigen Umleitungs-URIs der App-Registrierung inkl. `ms-appx-web://Microsoft.AAD.BrokerPlugin/<Client-ID>` für die Windows-Anmeldung (WAM); Fehler AADSTS50011 wird mit konkreter Anleitung gemeldet.

## 1.21.0 – 2026-12-08

- **Import/Export verlustfrei:** Unbekannte Actions werden nicht mehr übersprungen, sondern in Rohform (`input:`/`output:`) übernommen. `job:` kennt jetzt `parameters`, `requires` und `clientSystemLinks`, Blöcke kennen `type` (z. B. `projectDesktop`), `outputParameterNames` und `output`. `description` ist optional, Zielparameter dürfen ohne `@` stehen. Leerzeilen am Ende von Texten bleiben erhalten. Prüfung: alle 105 Beispieljobs der Workgroup kommen nach Import und Export inhaltlich identisch zurück.
- **Workgroup-Standard (Repo `job-definition-generation`):**
  - Der Verifier der Workgroup läuft als zusätzliche Prüfung im Tab „Prüfung“ (Schema aller 20 Actions, NQuery-Syntax und -Typen, Parameterfluss, `requires`). Meldungen sind mit „Workgroup · Code“ gekennzeichnet und springen zur Zeile; abschaltbar.
  - Action-Katalog aus der Registry und den Beispieljobs: Autovervollständigung schlägt nach `- ` auch alle Actions ohne Kurzschreibweise vor (mit Gerüst) und unter `input:`/`output:` deren Felder.
  - Standard-Skills für die KI: Job-Spezifikation (Standard an), NQuery-Verträge und NQuery-Referenz (zuschaltbar) im Skills-Dialog.
  - KI-Werkzeug `pslink_verify`: Der Assistent prüft seine YAML-Vorschläge mit Studio-Prüfung und Verifier, bevor er antwortet.
- **Lernen aus Referenzjobs (Weg 2):** Actions und Felder aus allen Referenzjobs ergänzen den Katalog. Neue Actions, die der Standard noch nicht kennt, werden vorgeschlagen; unbekannte Felder werden mit Vorschlag („gemeint …?“) gemeldet. Neu im Import-Menü: „Als Referenzjobs importieren“.
- Build: Das Studio bindet das Workgroup-Repo aus `PSLINK_WG_DIR` bzw. `../job-definition-generation` ein; ohne Repo baut es ohne Workgroup-Teil. `index.html` ist Build-Ergebnis und nicht mehr im Repo; `npm start` baut vorher.

## 1.20.0 – 2026-12-08

- **VS-Code-Erweiterung** (`vscode/`): Das Studio läuft in einem Editor-Tab („PSLink: PSLink Job Studio öffnen“). Bauen mit `npm run build:vscode`, Ergebnis `vscode/pslink-job-studio-<version>.vsix`.
  - Dauerhafter Speicher im Speicher der Erweiterung (statt Browser).
  - Speichern über den VS-Code-Dialog; „In lokalen Ordner speichern“ schreibt nach `<Workspace>/PSLink/<Mandant>`.
  - Dataverse-Anmeldung über das Microsoft-Konto in VS Code (optional mit eigener Entra-App per Client-ID).
  - KI-Modell „VS Code“ nutzt in VS Code registrierte Sprachmodelle inkl. Dataverse-Werkzeugen; Azure OpenAI und „Anderes LLM“ funktionieren ebenfalls.
  - Alle Bibliotheken lokal enthalten, kein CDN nötig.
- Bibliotheken (CodeMirror, marked, DOMPurify, JSZip) als feste devDependencies.

## 1.19.0 – 2026-12-08

- KI-Assistent nur mit gewähltem Modell: ohne verfügbares Modell (oder mit „Aus“) ist der Tab „KI-Assistent“ ausgeblendet; „Automatisch“ fällt nicht mehr auf den manuellen Modus zurück.
- Neuer Dialog „KI-Modell“ (Button neben „Skills“ und im KI-Tab) zum Wählen und Einrichten.
- Weitere Sprachmodelle: „Anderes LLM“ für jede OpenAI-kompatible Schnittstelle, mit Vorlagen für OpenAI, Mistral AI (EU), Google Gemini, OpenRouter, Ollama und LM Studio (lokal) sowie eigene Endpunkte.

## 1.18.1 – 2026-12-08

- „Wissen“ / „Knowledge“ heißt jetzt **„Skills“** (Knopf, Dialog, KI-Kontext).

## 1.18.0 – 2026-12-08

- **English / Deutsch**: Language switch at the top (EN/DE), English by default; the choice is saved per browser. Covers the interface, check messages, YAML error help, templates and the AI assistant (prompts and answers in the selected language).
- Technik: `src/i18n.js` (Laufzeit), Wörterbücher in `i18n/`, `scripts/i18n-wrap.js` ersetzt beim Build deutsche Texte durch `__t('…')` (mit acorn, nur echte String-Literale). Neue Texte: deutsch schreiben und die englische Fassung in `i18n/en-js2.txt` ergänzen.

## 1.17.1 – 2026-12-08

- Wissen: Zeichenanzeige getrennt in „Dieses Feld“ und „Copilot-Instruktion insgesamt (davon feste Grundanleitung)“ – vorher wirkte die Zahl bei leerem Feld wie ein Fehler.

## 1.17.0 – 2026-12-07

- **Wissen für den KI-Assistenten** (Knopf „Wissen“ neben „Mandanten“): Arbeitsweise, Namenskonventionen, Regeln, NQuery-Hinweise und Beispiele in Markdown – **global** für alle Mandanten und **pro Mandant**; Mandantenregeln gehen bei Widersprüchen vor. Wird bei jeder KI-Frage und Dokumentation mitgeschickt, mit Vorlage zum Einstieg.
- „Als Copilot-Instruktion…“ erzeugt aus Notation, globalem und Mandanten-Wissen eine Instruktion für den Copilot-Studio-Agenten (kopiert und als .md gespeichert, mit Hinweis auf das 8000-Zeichen-Limit).
- Studio-ZIP enthält das globale Wissen und das Wissen der Mandanten.

## 1.16.0 – 2026-12-07

- **Spaltenbreiten verstellbar**: Die Grenzen zwischen Jobliste, Editor und rechter Spalte lassen sich ziehen. Die Breiten bleiben im Browser gespeichert; Doppelklick auf eine Grenze stellt die Standardaufteilung wieder her. Per Tastatur: Grenze mit Tab fokussieren, Pfeiltasten (mit Umschalt in größeren Schritten), Pos1 = Standard.

## 1.15.0 – 2026-12-06

- **Typvergleiche** (Warnung, kein Fehler): Das Studio verfolgt die Spaltentypen aus den Dataverse-Metadaten durch die Parameter (QueryOData → Query → AnalyzeDifferences) und warnt, wenn ungleiche Typen verglichen werden – z. B. Guid mit Text in NQuery-`WHERE`/`JOIN … ON`, im `match` von AnalyzeDifferences oder in OData-Filtern (Zahl gegen `'0'`, Guid in Anführungszeichen). Mit `TO_STRING(…)` auf beiden Seiten verschwindet die Warnung.

## 1.14.0 – 2026-12-06

- **Neuer Tab „Ablauf“**: Diagramm aller Blöcke des Gesamtjobs (Master und Subjobs) mit ihren Aufrufen – ExecuteBlock, If (wenn ja / sonst) und For (Schleife), nummeriert in Aufrufreihenfolge. Ebenen ab dem Einstiegsblock, nicht erreichte Blöcke und Aufrufe ohne Ziel werden hervorgehoben, Subjob-Blöcke gestrichelt. Klick auf einen Block springt dorthin (auch in den Subjob).

## 1.13.0 – 2026-12-05

- **Direkter Dataverse-Zugang** (neu `src/dvweb.js`) für den Betrieb außerhalb von Claude: Anmeldung mit dem eigenen Microsoft-Konto pro Systemlink (Tenant-ID, Client-ID einer App-Registrierung als Single-Page-App, ohne Secret). Nur lesende GET-Anfragen an die Web-API.
  - „Anmelden & testen“ (WhoAmI) und „Metadaten direkt laden…“ im Mandanten-Dialog, inkl. Primärnamen, Anzeigenamen, Navigationsnamen und Auswahlwerten.
  - KI-Werkzeuge für Azure OpenAI / VS Code: `dataverse_describe`, `dataverse_search`, `dataverse_odata` (OData wie QueryOData).
  - Probelauf direkt per OData.
  - In VS Code kommt das Token über die Webview-Brücke (`auth.token`).
- **Schalter „KI darf Daten abfragen“** pro Systemlink – gilt für Connector und direkten Zugang. Aus = KI bekommt nur Metadaten.
- **Studio-ZIP**: Export enthält jetzt `studio.json` (Jobs, Master/Subjob-Zuordnung, Mandanten). Neu „Studio-ZIP importieren“ – mit Abgleich vorhandener Jobs; ZIPs ohne `studio.json` werden aus den YAML-Dateien übernommen.
- `npm start` startet einen lokalen Server (http://localhost:5173), nötig für die Microsoft-Anmeldung; `redirect.html` als Redirect-Seite.
- Dialoge passen sich der Fensterhöhe an.

## 1.12.0 – 2026-12-05

- **KI-Anbieter austauschbar** (neue Schicht `src/ai.js`): Im KI-Tab wählbar zwischen
  - **Claude** (wie bisher, in der Claude-Ansicht),
  - **Azure OpenAI / Azure AI Foundry** im eigenen Tenant oder einem anderen OpenAI-kompatiblen Endpunkt (mit Streaming und Werkzeugaufrufen; Einrichtung mit Verbindungstest, Schlüssel nur lokal gespeichert; funktioniert in der lokalen index.html bzw. außerhalb der Claude-Ansicht),
  - **VS Code (Copilot)** über eine Webview-Brücke für die geplante VS-Code-Erweiterung (Protokoll in `src/ai.js` beschrieben),
  - **Manuell**: Prompt mit Job-Kontext kopieren (z. B. für Microsoft 365 Copilot) und die Antwort bzw. Dokumentation wieder einfügen.
- „Automatisch“ wählt VS Code → Claude → Azure (falls eingerichtet) → manuell.
- Chat zeigt, welches Modell geantwortet hat.

## 1.11.0 – 2026-12-05

- **Subjobs nur vom Masterjob**: „+ Subjob“ gibt es nur bei einem Masterjob (eigenständiger Job ohne eigenen Master). Im Feld „Masterjob“ stehen nur noch Masterjobs zur Auswahl; ein Job mit eigenen Subjobs kann selbst kein Subjob werden.
- **Subjob-Name**: „+ Subjob“ fragt nach Namen und Block-ID (die Block-ID wird aus dem Namen vorgeschlagen und auf Eindeutigkeit im Job geprüft). Links gibt es für Subjobs das Feld „Subjob-Name“ zum Umbenennen; der Name steht im YAML in der Kopfzeile `# Subjob: …`.

## 1.10.0 – 2026-12-05

- **Verständliche YAML-Fehler** statt der englischen Parser-Meldung: Einrückung mit Ist/Soll und Bezugszeile („Zeile 17 beginnt nach 9 Leerzeichen, erwartet 8 …“), Tabulatoren, fehlender Doppelpunkt, nicht geschlossene Anführungszeichen und Klammern, doppelte Felder.
- **„Beheben“-Knopf** in der Prüfung für Einrückung, Tabs und fehlenden Doppelpunkt (rückgängig mit Strg+Z).
- **Einrückungslinien** im Editor (alle 2 Leerzeichen); Felder und Listeneinträge mit ungerader Einrückung werden rot markiert, sobald man sie tippt.
- **Einfügen passt die Einrückung an**: Mehrzeilig eingefügtes YAML wird an die Spalte des Cursors ausgerichtet, Tabs werden zu Leerzeichen.

## 1.9.1 – 2026-12-05

- Masterjob wählen macht einen Job automatisch zum Subjob: Eine unveränderte Vorlage wird durch eine Subjob-Vorlage mit freier Block-ID ersetzt, ein bearbeiteter Job wird umgewandelt (job:/blocks: entfernt, Kommentare bleiben, Strg+Z macht es rückgängig).
- Masterjob auf „keiner“ setzen macht aus einem Subjob wieder einen eigenständigen Job mit job:/blocks: und neuer Job-ID.
- Vorlage für neue Jobs weist auf Subjobs hin.

## 1.9.0 – 2026-12-05

- **Ein Job = ein JSON, auch mit Subjobs.** Ein Subjob ist jetzt ein eigenes Dokument, das nur Blöcke enthält (`  - block: …`), ohne `job:` und `blocks:`, Name im Kopfkommentar `# Subjob: …`. Beim Export werden die Blöcke aller Subjobs an die des Masterjobs angehängt: ein JSON für den gesamten Job.
- Prüfung über den ganzen Job: Block-IDs müssen jobweit eindeutig sein, `ExecuteBlock`/`If`/`For` finden Blöcke in Master und Subjobs. Fehler in anderen Teilen des Jobs werden mit Link „öffnen“ angezeigt.
- JSON-Tab zeigt immer das Gesamt-JSON, auch wenn ein Subjob geöffnet ist. Ein Subjob ohne Masterjob erzeugt kein JSON.
- Neu: „+ Subjob“ legt einen Subjob unter dem aktuellen Job an. „In Subjob umwandeln“ macht aus einem bisherigen eigenständigen Job mit Master einen Block-Subjob (Kommentare bleiben).
- Export (JSON, ZIP, lokaler Ordner): ein JSON pro Masterjob, YAML je Dokument unter `yaml/<Masterjob>/`.
- Autovervollständigung schlägt bei `run:`/`then:`/`do:` auch Blöcke aus den anderen Teilen des Jobs vor. Der KI-Assistent kennt das Subjob-Format.

## 1.8.0 – 2026-12-05

- **Desktop-App**: In der Claude-Desktop-App erscheint oben „Als App installieren“. Das Studio läuft dann in einem eigenen Fenster mit eigenem Icon und voller Funktion (gemeinsamer Speicher, KI, Connectors).
- **Export in lokalen Ordner** (nur in der Desktop-App): „In lokalen Ordner speichern“ und „Mandant in Ordner exportieren“ schreiben JSON direkt auf die Festplatte, YAML in `yaml/`, Dokumentation in `doku/`, Subjobs im Ordner ihres Masterjobs. Ordner je Mandant einstellbar, Standard `~/PSLink/<Mandant>`.

## 1.7.3 – 2026-12-05

- **Systemlinks prüfen**: `system:` in QueryOData, MaintainOData und ExecuteSapRfc muss ein Systemlink des Mandanten sein, sonst Fehler mit Vorschlag. Passt der Typ nicht (z. B. QueryOData auf einen SAP-Link), gibt es eine Warnung.
- Vorschläge bei `system:` zeigen die Systemlinks des Mandanten.
- Umbenennen eines Dataverse-Systemlinks übernimmt dessen Metadaten-Snapshot.

## 1.7.2 – 2026-12-04

- **+ Job** je Mandant (und bei „Ohne Mandant“) in der Jobliste: legt den neuen Job direkt im richtigen Mandanten an.
- Fehlerbehebung: Sind nur Referenzjobs vorhanden und ausgeblendet, stand „Noch keine Jobs“ doppelt; die Mitte weist jetzt auf die ausgeblendeten Referenzjobs hin.

## 1.7.1 – 2026-12-04

- Referenzjobs sind in der Jobliste standardmäßig ausgeblendet. „Referenzjobs anzeigen“ unter „Jobs“ blendet sie ein (die Zahl zeigt, wie viele es gibt); die Einstellung merkt sich der Browser. Ein gerade geöffneter Referenzjob bleibt sichtbar. Für den KI-Assistenten bleiben Referenzjobs immer als Vorlage verfügbar.

## 1.7.0 – 2026-12-04

- **KI-Assistent mit Dataverse-Zugriff**: Hat der Job einen Mandanten mit Dataverse-Connector, bekommt der Assistent drei lesende Werkzeuge: Tabellen suchen, Tabelle beschreiben (Spalten, Lookups, Auswahlwerte) und Daten abfragen (Dataverse-SQL, höchstens 100 Zeilen). Damit kann er z. B. alle Projekte auflisten und beim Erstellen von Jobs echte Spaltennamen verwenden.
- Im Chat steht vor jeder Antwort, welche Tabellen beschrieben und welche Abfragen ausgeführt wurden.
- Beschriebene Tabellen landen automatisch im Metadaten-Snapshot des Mandanten und werden ab dann für Prüfung und Vorschläge genutzt.

## 1.6.0 – 2026-12-04

- **Connector pro Mandant**: Je Dataverse-Systemlink wählbar, welcher Claude-Connector die Umgebung bedient (z. B. ein eigener Custom Connector je Kunde). Die Auswahl zeigt, ob der Connector verbunden ist.
- Freigegeben: „Dataverse MCP Server“ (Custom Connector) und „Microsoft Dataverse“ (Verzeichnis), jeweils nur `describe` und `read_query`.

## 1.5.0 – 2026-12-04

- **Dataverse-Connector**: Im Mandanten-Dialog „Über Connector aktualisieren“ lädt das Tabellenverzeichnis und die Spalten der Tabellen aus den Jobs des Mandanten (plus frei wählbare Tabellen oder ganze Präfixe) über den Claude-Connector „Microsoft Dataverse“. Genutzt werden nur die lesenden Tools `describe` und `read_query`.
- Teilweise geladene Snapshots: Tabellen, die im Verzeichnis existieren, aber noch nicht geladen sind, ergeben einen Hinweis statt eines Fehlers.
- **Probelauf**: „▶ Probelauf“ in der Editor-Leiste (Cursor in einer QueryOData-Aktion) bzw. im Datenfluss. Übersetzt `select` und einfache Filter (`eq`, `ne`, `gt`…, `and`/`or`/`not`, `null`, `startswith`/`endswith`/`contains`) in Dataverse-SQL, zeigt die ersten 10 Zeilen; die Abfrage ist anpassbar.
- **Referenzjobs**: Kennzeichnung im Jobbereich. Referenzjobs werden nicht gegen Dataverse geprüft und dienen dem KI-Assistenten als Vorlage für Muster und Aktionen (nicht für Feldnamen).
- Dialoge scrollen bei langem Inhalt, die Knöpfe bleiben sichtbar.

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
