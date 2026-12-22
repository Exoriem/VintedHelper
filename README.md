# Vinted Helper

Rozszerzenie do przeglądarki, które ukrywa na vinted.pl ogłoszenia, które już widziałeś(-aś).

## Instalacja (Chrome, Edge, Brave, Opera)

1. Otwórz `chrome://extensions` i włącz **Tryb dewelopera**.
2. Kliknij **Załaduj rozpakowane** i wskaż folder `extension`.
3. Wyłącz stary skrypt w Tampermonkey, żeby nie działały oba naraz.

Firefox (128+, nietestowane): `about:debugging` → Ten Firefox → Tymczasowy dodatek → `extension/manifest.json`.

## Zasady działania

- Ogłoszenie jest „widziane”, gdy co najmniej połowa karty była na ekranie przez ustawiony czas (domyślnie 1,2 s) albo gdy je otworzysz.
- Nie znika od razu, tylko w następnym widoku: po odświeżeniu, na kolejnej stronie, w nowym wyszukiwaniu.
- Wraca z plakietką, jeśli zmieniła się cena. Ulubione nigdy nie są ukrywane.
- Pasek w rogu strony pokazuje, ile ukryto, i pozwala je podejrzeć.
- Historia jest tylko w przeglądarce (`chrome.storage.local`). Historia starego skryptu jest przejmowana przy pierwszym wejściu na Vinted.

## Kod

- `extension/content.js` – wykrywanie kart, zaliczanie i ukrywanie; `content.css` – wygląd na stronie
- `extension/popup.*` – ustawienia, eksport i import
- `extension/shared.js` – ustawienia domyślne, ceny, format importu

Testy (wymagają Playwrighta z Chromium): `node --test tests/*.test.js`
