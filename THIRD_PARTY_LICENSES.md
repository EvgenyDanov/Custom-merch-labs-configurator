# Сторонние компоненты

Проверено 2026-11-27 по package.json установленных пакетов. Исходный шрифт DejaVu Sans: server/assets/fonts/DejaVu-LICENSE.txt. Дополнительные начертания DejaVu Sans, Serif и Sans Mono 2.37 получены из [официального релиза](https://github.com/dejavu-fonts/dejavu-fonts/releases/tag/version_2_37); лицензия: server/assets/fonts/DejaVu-2.37-LICENSE.txt. Исходный ttf не заменён для сохранения старых макетов.
Дополнительные семейства Russo One, Lobster, Rubik Mono One и Play поставляются из [Google Fonts, фиксированный коммит](https://github.com/google/fonts/tree/ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl), без изменения оригинальных TTF. Лицензии SIL Open Font License 1.1 сохранены рядом с файлами: `RussoOne-OFL.txt`, `Lobster-OFL.txt`, `RubikMonoOne-OFL.txt`, `Play-OFL.txt` в `server/assets/fonts`. Для проверки загрузки OTF используется `fixtures/Lobster-Regular.otf` из [репозитория Lobster](https://github.com/googlefonts/lobster/tree/2cb456902bee835fa064fbf7a1ff6b856edc2de8), под той же лицензией `Lobster-OFL.txt`.

| Пакет | Версия | Лицензия | Где |
| --- | --- | --- | --- |
| express | 5.3.0 | MIT | сервер |
| multer | 2.5.0 | MIT | сервер |
| better-sqlite3 | 13.2.0 | MIT | сервер |
| @napi-rs/canvas | 1.2.1 | MIT | сервер |
| @napi-rs/image | 1.17.1 | MIT | сервер, точное чтение RGBA небольших lossless WebP |
| pdf-lib | 1.17.1 | MIT | сервер |
| @pdf-lib/fontkit | 1.1.1 | MIT | сервер |
| jszip | 3.10.2 | (MIT OR GPL-3.0-or-later) | сервер |
| SheetJS CE (xlsx) | 0.20.3 | Apache-2.0 | сервер, импорт и экспорт Excel |
| svgpath | 2.6.0 | MIT | сервер |
| three | 0.187.0 | MIT | клиент |
| konva | 10.11.0 | MIT | клиент |
| vite | 8.3.8 | MIT | сборка |
| tsx | 4.23.15 | MIT | сборка |
| typescript | 7.0.2 | Apache-2.0 | сборка |


Для точного чтения исходного RGBA WebP применяется локальный Node-API @napi-rs/image версии 1.17.1 ([исходный коммит](https://github.com/Brooooooklyn/Image/tree/1db830a98590b6ba214df0da7af67dfc657c2f5d), [лицензия и указание сторонних кодеков](https://image.napi.rs/docs/credits)). Декодирование этого пути основано на image 0.25.10 ([MIT/Apache-2.0](https://github.com/image-rs/image), исходный WebP backend [image-webp 0.2.5](https://github.com/image-rs/image-webp), MIT/Apache-2.0); преобразование/кодирование и браузерные функции пакета не используются. Версия и контрольные суммы нативных пакетов Linux/Windows зафиксированы в package-lock.json.

JSZip выбран под лицензией MIT (пакет предлагает MIT или GPLv3 на выбор).
SheetJS CE поставляется из [официального дистрибутива 0.20.3](https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz) с фиксированной версией и контрольной суммой в package-lock.json; лицензия Apache-2.0 входит в пакет. Для импорта файлов не используется устаревшая версия 0.18.5 из реестра npm.

Иконки для формы заявки получены через [Iconify](https://iconify.design/) и включены в сборку локально.

- [Telegram](https://api.iconify.design/simple-icons/telegram.svg) и [VK](https://api.iconify.design/simple-icons/vk.svg) из Simple Icons, CC0 1.0.
- [Конверт](https://api.iconify.design/bi/envelope-fill.svg) из Bootstrap Icons, [MIT](web/public/licenses/bootstrap-icons.txt).

### Цветовые измерения

`server/assets/colorimetry/d65-cie1931-10nm.json` — производная таблица весов для пересчёта измеренного спектра ткани в экранный sRGB. Источники: CIE 2019, [CIE 1931 colour-matching functions, 2 degree observer](https://doi.org/10.25039/CIE.DS.xvudnb9b), и CIE 2019, [CIE standard illuminant D65](https://doi.org/10.25039/CIE.DS.hjfjmt59), International Commission on Illumination, Vienna, AT. Лицензия на данные и адаптированную таблицу: [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Исходные данные взяты с шагом 1 нм; вычислены нормированные веса 400–700 нм для линейной интерполяции измерений с шагом 10 нм. Контрольные суммы исходников указаны в JSON. Собственный программный код конвертера не является частью набора данных CIE.
