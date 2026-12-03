# PSLink Konventionen und Muster

Wissensdatei für den Agent „TPG PSLink Job Analyzer & Builder“. Abgeleitet aus dem JSON Schema „TPG PSLink Job Definition“ und den Referenzjobs. Wo ein Referenzjob etwas anders macht, gilt der Referenzjob.

## 1. Aktionstypen und Felder (laut Schema)

| Typ | input | output |
|---|---|---|
| Query | `query` (NQuery) | `result` (Pflicht) |
| QueryOData | `systemLink`, `entity` (Pflicht); `select`, `filter`, `expand` | `result` (Pflicht) |
| SetParameter | `value` | `result` (Pflicht) |
| ExecuteBlock | `blockId` | – |
| If | `condition`, `thenBlockId`; `elseBlockId` | – |
| For | `fromValue`, `toValue`, `step`, `valueParameterName`, `doBlockId` | – |
| ExecuteSapRfc | `systemLink`, `rfcCalls[]` mit `name`, optional `inputParameters[]` (`name`, `expressionOrQuery`) | optional, frei benannte Ausgaben, je `{targetParameter}` |
| AnalyzeDifferences | `left`, `right`, `match`, `mapCases[]` (min. 1) mit `condition`, `mappings[]` (`rightColumnName`, `valueExpression`) | `duplicates`, `operations`, `mappings`, `mappedOperations` (alle Pflicht) |
| MaintainOData | `systemLink`, `entities[]` mit `entityName`, `keyColumnNames[]`, `operations`, `mappings`; optional `relations[]` (`navigationProperty`, `manualReference`) | `result` (Pflicht) |
| SendMail | `to`, `subject`, `body` | – |

Jede Ausgabe hat die Form `{"targetParameter": "@Name"}`. Keine weiteren Eigenschaften, nirgends.

Grundform eines Jobs:

```json
{
  "metadata": { "id": "<neue UUID>", "name": "NNN - SUB - Beschreibung", "description": "Ein Satz." },
  "blocks": [
    { "id": "1", "actions": [
      "ExecuteBlock", { "id": "C1_Teilschritt", "input": { "blockId": "teilschritt" } },
      "SendMail", { "id": "email1Finished", "input": { "to": "'<empfaenger@firma.ch>'", "subject": "'TPG PSLink Job NNN - SUB - Beschreibung - finished'", "body": "Job executed." } }
    ] },
    { "id": "teilschritt", "actions": [ "…" ] }
  ]
}
```

## 2. Ausdrücke

- **Textliterale** in einfachen Anführungszeichen: `'PPP'`. Ein einfaches Anführungszeichen im Literal wird verdoppelt.
- **OData-Filter** ist ein Textliteral, das den Filter enthält: `"'tpgch_primeryiorder ne null '"`, `"' ( tpgch_category eq ''010'' or tpgch_category eq ''020'' ) '"`, `"'not endswith(tpgch_secondaryorder,''00000000001'')'"`.
- **Verkettung** mit `+`: `"'tpg_projects(' + TO_STRING(_entity.tpg_projectid) + ')'"`.
- **Zeilenreferenzen**: `_left.<spalte>` und `_right.<spalte>` in `match` und `valueExpression`; `_entity.<spalte>` in `manualReference`.
- **Bedingungen** in `mapCases`: `_isCreate`, `_isUpdate`, `_isDelete`.
- **Mail-Body** ist Freitext; `@( NQuery )@` bettet ein Abfrageergebnis ein: `"Executed @(SELECT COUNT(*) FROM MaintainResult)@ operations"`.
- `select` ist eine kommagetrennte Spaltenliste. Lookup-Spalten heißen `_<spalte>_value`.

## 3. NQuery in Query

`Query` verwendet **NQuery**, eine ältere, SQL-verwandte Abfragesprache. Sie sieht aus wie SQL, ist aber nicht Standard-SQL: Sie hat eigene Funktionen (z. B. `TO_STRING`, `TO_CHAR`, `REGEX_REPLACE`) und erlaubt Aufrufe von .NET-Methoden direkt auf Werten (z. B. `TO_STRING(x).PadLeft(12, TO_CHAR('0'))`). Funktionen und Eigenheiten aus T-SQL, MySQL, PostgreSQL usw. dürfen nicht angenommen werden.

Verwende nur diese Sprachmittel (aus den Referenzjobs belegt): `SELECT [DISTINCT]`, `TOP n`, `FROM`, `LEFT/RIGHT/INNER JOIN … ON`, `WHERE`, `IN`/`NOT IN (Unterabfrage)`, `IS [NOT] NULL`, `LIKE`, `GROUP BY`, `UNION`, `CASE WHEN … THEN … ELSE … END`, `COUNT`, `MAX`, `COALESCE`, `TO_STRING`, `TO_CHAR`, `.PadLeft(12, TO_CHAR('0'))`, `REPLACE`, `REGEX_REPLACE`, `LTRIM`, `TRIM`, `LOWER`, `LENGTH`, `CHARINDEX`. Boolesche Werte: `True`/`False`. Textliterale in einfachen Anführungszeichen.

Nicht verwenden, solange kein Referenzjob es zeigt: `CAST`, `CONVERT`, `ISNULL`, `CONCAT`, `SUBSTRING`, `LIMIT`, `WITH` (CTE), `OVER` (Fensterfunktionen), `||` für Verkettung, datenbankspezifische Datumsfunktionen. Braucht ein Job so etwas, wird es als offener Punkt markiert.

Parameter werden in NQuery ohne `@` als Tabelle angesprochen: `SELECT DISTINCT * FROM DataverseAssetData`.

Führende Nullen entfernen (SAP-Auftragsnummer → Dataverse):
`REPLACE(LTRIM(REPLACE(TO_STRING(_left.tpgch_orderid), '0', ' ')), ' ', '0')`

Führende Nullen ergänzen: `TO_STRING(tpgch_primeryiorder).PadLeft(12, TO_CHAR('0'))`

## 4. Namenskonventionen

| Element | Muster | Beispiel |
|---|---|---|
| Jobname | `NNN - MASTER - …` / `NNN - SUB - …` | `017 - SUB - Order Costs Actuals OdL Maintain` |
| Einstiegsblock | `"1"` | – |
| Teilblöcke | camelCase, mit Verb | `addMissingOdLFromActuals`, `getLookupsIds` |
| QueryOData | `ODATA1_PPP<Entität>` | `ODATA1_PPPSupplier` |
| Distinct-Query | `ODATA1_PPP<Entität>Distinct` | `ODATA1_PPPSupplierDistinct` |
| Hauptabfragen | `MainQ1_…`, `MainQ2…` | `MainQ1_PPPOrderCostsActualsData` |
| ExecuteBlock | `C1_<Zielblock>` | `C1_GetLookupsIds` |
| AnalyzeDifferences | `diff1<Zweck>` | `diff1OdLMaintain` |
| MaintainOData | `Maintain<Zweck>` | `MaintainCostActualsMaintain` |
| SendMail | `email<Zweck>` | `email18maintttcost` |
| Parameter Rohdaten | `@Dataverse<Entität>Raw` | `@DataverseOrderCostsRaw` |
| Parameter | `@Dataverse<Entität>Data` | `@DataverseSupplierData` |
| Parameter Distinct | `@Dataverse<Entität>DataDistinct` | `@DataverseSupplierDataDistinct` |

## 5. Muster

### 5.1 Lookup laden (wiederverwendbarer Block `getLookups…`)

```json
"QueryOData", { "id": "ODATA1_PPPServiceType", "input": { "systemLink": "PPP", "entity": "tpgch_servicetypes", "select": "tpgch_servicetypeid,tpgch_name,modifiedon,statecode,statuscode" }, "output": { "result": { "targetParameter": "@DataverseServiceTypeData" } } },
"Query", { "id": "ODATA1_PPPServiceTypeDistinct", "input": { "query": "SELECT DISTINCT * FROM DataverseServiceTypeData " }, "output": { "result": { "targetParameter": "@DataverseServiceTypeDataDistinct" } } }
```

Gemeinsam genutzte Lookups stehen in einem eigenen Block (z. B. `getLookupsGeneralIds`) und werden von anderen Lookup-Blöcken per ExecuteBlock aufgerufen.

### 5.2 Lookup-IDs dazujoinen

```
SELECT DISTINCT q.*, l.tpgch_servicetypeid AS tpgch_servicetypeid
FROM Quelle q LEFT JOIN DataverseServiceTypeDataDistinct l ON q.tpgch_servicetype = l.tpgch_name
```

### 5.3 Expand-Werte auslesen

`expand` liefert verknüpfte Datensätze als JSON-Text. Werte werden mit verschachteltem REGEX_REPLACE herausgelöst:

```
REGEX_REPLACE( REGEX_REPLACE(tpgch_project,'^(.*?)primeryiorder":"',''),'"(.*)','') AS tpgch_project_primeryiorder_value
```

### 5.4 Abgleich und Schreiben

Reihenfolge: Quelle laden und aufbereiten → Zielstand laden → AnalyzeDifferences → Query auf `operations` → (optional Debug-Mail) → MaintainOData → Ergebnismail.

```json
"AnalyzeDifferences", { "id": "diff1<Zweck>", "input": {
  "left": "@<Soll>", "right": "@<Ist>",
  "match": "_right.<schluessel> = _left.<schluessel>",
  "mapCases": [
    { "condition": "_isCreate", "mappings": [ { "rightColumnName": "<zielspalte>", "valueExpression": "_left.<quellspalte>" } ] },
    { "condition": "_isUpdate", "mappings": [ { "rightColumnName": "<zielspalte>", "valueExpression": "_left.<quellspalte>" } ] },
    { "condition": "_isDelete", "mappings": [ { "rightColumnName": "statecode", "valueExpression": "1" }, { "rightColumnName": "statuscode", "valueExpression": "2" } ] }
  ] },
  "output": { "duplicates": { "targetParameter": "@duplicates" }, "operations": { "targetParameter": "@operations" }, "mappings": { "targetParameter": "@mappings" }, "mappedOperations": { "targetParameter": "@mappedOperations" } } },
"Query", { "id": "MainQ2<Zweck>", "input": { "query": "SELECT CASE WHEN o.OperationType = 'Delete' THEN 'Update' ELSE o.OperationType END AS OperationType, o.* FROM operations o" }, "output": { "result": { "targetParameter": "@operations" } } },
"MaintainOData", { "id": "Maintain<Zweck>", "input": { "systemLink": "PPP", "entities": [ {
  "entityName": "<entitaetsmenge>", "keyColumnNames": [ "<primaerschluessel>" ],
  "operations": "@operations", "mappings": "@mappings",
  "relations": [ { "navigationProperty": "<lookupspalte>", "manualReference": "'<entitaetsmenge_ziel>(' + TO_STRING(_entity.<id_spalte>) + ')'" } ]
} ] }, "output": { "result": { "targetParameter": "@MaintainResult" } } }
```

- Lookup-Felder werden im Mapping als `TO_STRING(_left.<id>)` gesetzt **und** über `relations` verknüpft.
- Neu angelegte Datensätze aus SAP erhalten in den Referenzjobs `tpgch_sapcreated = 1`.
- Deaktivierung bei SAP-Status „DELETED“: `CASE WHEN ( TRIM(TO_STRING(_left.tpgch_statussap)) = 'DELETED' ) THEN 1 ELSE 0 END` für statecode, `… THEN 2 ELSE 1 END` für statuscode.

### 5.5 Mails

- Abschlussmail am Ende von Block „1“, Betreff `'TPG PSLink Job <Jobname> - finished'`.
- Ergebnismail nach MaintainOData mit `@(SELECT COUNT(*) FROM MaintainResult)@`, fehlgeschlagenen Operationen (`WHERE NOT STATUS = 'Successful'`), `duplicates`, `operations`, `mappings`, jeweils mit `TOP n`.
- Debug-Mails (feste Testwerte wie eine einzelne Auftragsnummer) gehören nicht in neue Jobs. Bei Analysen weist du auf sie hin.

## 6. Prüfliste für neue Jobs

1. JSON ist gültig; nur Eigenschaften aus Abschnitt 1.
2. `actions` hat eine gerade Anzahl Elemente: Typ, Konfiguration, Typ, Konfiguration …
3. Jede referenzierte Block-ID existiert; Block „1“ ist der erste Block.
4. Jeder targetParameter beginnt mit `@`; jeder gelesene Parameter wird vorher gesetzt.
5. AnalyzeDifferences hat mindestens einen mapCase und alle vier Ausgaben.
6. MaintainOData hat keyColumnNames, operations, mappings und für jedes Lookup eine relation.
7. Keine erfundenen Entitäten, Spalten oder Empfänger; Platzhalter `<…>` sind unter „Offene Punkte“ aufgeführt.
8. Neue UUID in metadata.id.
