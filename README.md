# Vinted Helper

Rozszerzenie do przeglądarki, które ukrywa na vinted.pl ogłoszenia, które już widziałeś(-aś).

## Instalacja (Chrome, Edge, Brave, Opera)

1. Zainstaluj [Git](https://git-scm.com/downloads) i pobierz repozytorium: `git clone https://github.com/Exoriem/VintedHelper.git`
2. Otwórz `chrome://extensions` i włącz **Tryb dewelopera**.
3. Kliknij **Załaduj rozpakowane** i wskaż folder `extension` z pobranego repozytorium.
4. Wyłącz stary skrypt w Tampermonkey, żeby nie działały oba naraz.

5. Uruchom `instaluj.bat` (Windows, raz), żeby działał przycisk aktualizacji.

## Aktualizacja

Przy starcie przeglądarki rozszerzenie samo pobiera nową wersję i pokazuje powiadomienie. Gdy nowa wersja pojawi się później, w okienku rozszerzenia pojawia się przycisk **Aktualizuj**. Pomocnik z folderu `updater` pobiera wtedy branch `main`, a rozszerzenie i otwarta strona Vinted same się przeładowują. Można też zrobić `git pull` ręcznie i odświeżyć Vinted.

Rozszerzenie rozpoznaje nową wersję po numerze, więc **każda zmiana musi podbić `version` w `manifest.json`**. Folderu nie przenoś; po przeniesieniu uruchom `instaluj.bat` ponownie.

Firefox (128+, nietestowane): `about:debugging` → Ten Firefox → Tymczasowy dodatek → `extension/manifest.json`.

## Zasady działania

- Ogłoszenie jest „widziane”, gdy co najmniej połowa karty była na ekranie przez ustawiony czas (domyślnie 1,2 s) albo gdy je otworzysz.
- Nie znika od razu, tylko w następnym widoku: po odświeżeniu, na kolejnej stronie, w nowym wyszukiwaniu.
- Wraca z plakietką, jeśli cena spadła o co najmniej 1 zł (podwyżka go nie przywraca). Ulubione nigdy nie są ukrywane.
- Po powrocie z ogłoszenia do listy (przycisk „wstecz”) lista wygląda tak jak przed wyjściem.
- Pasek w rogu strony pokazuje, ile ukryto, i pozwala je podejrzeć. Gdy na stronie nie ma nic nowego, daje przejść od razu na następną.
- W zakładce **Zapisane** można zapisać wyszukiwanie (link z filtrami) oraz zestaw filtrów (marki, rozmiary, stany, cena…), który jednym kliknięciem dokłada się do obecnego wyszukiwania; drugie kliknięcie go zdejmuje.
- Historia jest tylko w przeglądarce (`chrome.storage.local`). Historia starego skryptu jest przejmowana przy pierwszym wejściu na Vinted.

## Kod

- `extension/content.js` – wykrywanie kart, zaliczanie i ukrywanie; `content.css` – wygląd na stronie
- `extension/popup.*` – ustawienia, eksport i import; `saved.js` – zapisane wyszukiwania i filtry
- `extension/shared.js` – ustawienia domyślne, ceny, format importu

Testy (wymagają Playwrighta z Chromium): `node --test tests/*.test.js`. Test przycisku aktualizacji wymaga też PowerShella: `PWSH=/ścieżka/pwsh`.
