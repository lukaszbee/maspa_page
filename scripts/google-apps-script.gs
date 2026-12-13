/**
 * MASPA – Google Apps Script Web App (standalone na script.google.com)
 *
 * Konfiguracja (jednorazowo):
 * 1. Wejdź na https://script.google.com -> Nowy projekt -> wklej ten kod.
 * 2. Ustawienia projektu (ikona zębatki) -> Właściwości skryptu -> Dodaj:
 *      API_TOKEN = <długi losowy ciąg, np. z `openssl rand -hex 24`>
 *    (opcjonalnie)
 *      SPREADSHEET_ID = 1EN0XuDXXDEcJoaz-MsTFpVM1M0DG-BuHu7S-eyo7dZw
 * 3. Wdróż -> Nowe wdrożenie -> Typ: Aplikacja internetowa
 *      Wykonuj jako: Ja
 *      Kto ma dostęp: Każdy (dostęp do danych blokuje API_TOKEN)
 * 4. Skopiuj wygenerowany URL i dodaj w GitHub Secrets:
 *      SHEETS_WEBAPP_URL   = <URL aplikacji internetowej>
 *      SHEETS_WEBAPP_TOKEN = <ten sam API_TOKEN>
 */

var DEFAULT_SPREADSHEET_ID = '1EN0XuDXXDEcJoaz-MsTFpVM1M0DG-BuHu7S-eyo7dZw';
var DEFAULT_SHEET_NAME = 'Twoje';

function doGet(e) {
  var props = PropertiesService.getScriptProperties();
  var expectedToken = props.getProperty('API_TOKEN');
  var providedToken = (e && e.parameter && e.parameter.token) ? String(e.parameter.token) : '';

  if (!expectedToken || providedToken !== expectedToken) {
    return jsonResponse({ error: 'Unauthorized' });
  }

  var spreadsheetId = (e && e.parameter && e.parameter.id)
    || props.getProperty('SPREADSHEET_ID')
    || DEFAULT_SPREADSHEET_ID;
  var sheetName = (e && e.parameter && e.parameter.sheet)
    || props.getProperty('SHEET_NAME')
    || DEFAULT_SHEET_NAME;

  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.openById(spreadsheetId);
    var sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      return jsonResponse({ error: 'Sheet not found: ' + sheetName });
    }
    var rows = sheet.getDataRange().getDisplayValues();
    return jsonResponse({
      spreadsheetId: ss.getId(),
      sheet: sheet.getName(),
      updatedAt: new Date().toISOString(),
      rows: rows
    });
  } catch (err) {
    return jsonResponse({ error: String(err) });
  }
}

function jsonResponse(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}
