# Независимый замороженный контроль V4.1: alpha-density и реальные наложения в цифровой модели

## Снимок и методика

Проверка полностью синтетическая, с независимо заданными исходными пигментами и скрытыми масками покрытия. Из пользовательских макетов данные не использованы. Число физических каналов известно **внутри авторской модели теста**, с правилами конструктора: белая подложка для пластизоли на небелой ткани, видимый нейтральный белый по умолчанию объединяется с подложкой. Это не оптическая калибровка краски и не доказательство производственной точности.

Снимок `shared` был скопирован в отдельный неизменяемый каталог до запуска оценщиков; SHA256 отсортированных SHA256 файлов `shared`: `f3c6e00b0e58f019e2214a40f41d5abe269bafc9a53d7b49c7da8e10168b40ad`. Обе проверки использовали один и тот же снимок V2/V4.1. Книга синтетическая RGB 5×5×5, не Pantone. Защищённый исходный пигмент оценивается по максимальному взаимно-однозначному совпадению ΔE00 ≤ 8 (D50), один найденный цвет не может вернуть два независимых авторских пигмента. `correctAuto`: статус `ok`, подтверждённое и точное число форм, все исходные пигменты найдены, лимит соблюдён. `unsafeAuto`: любой `ok`, не удовлетворяющий этим требованиям. `wrongManualNumeric`: ручное согласование с ошибочным количеством/потерянным источником и без `formCountsUnconfirmed`; отдельная метрика для ручных фото с числом. Тайминги стендовые, включают анализ текущей реализации, на общем вычислителе, не гарантия рабочего сервера.

### Заморозка №1 (28 независимых семейств)

- Исходный SHA256 генератора: `596a5fc5127b24a6023f3d9dc8aa0dfa7582b85e1b004027e382a832289a1c08`.
- SHA256 корпуса (все RGBA/латентные маски/истины): `7ec552a33a365a923a28c307c25d5a03609ecf4098d9995876e4106aca5ad4a4`.
- Постфактум `tsc` выявил пропущенный параметр режима в четырёх вызовах генератора overlap. Фактически все четыре ранее зафиксированные работы выполнены **multiply**, в том числе две с историческим названием source-over. Это настоящие независимые латентные наложения, но **не source-over**. Исходные пиксели и результаты не исправлялись после оценки.
- Типосовместимое исправление разрешает прежний строковый параметр и необязательные notes; поведение рантайма прежнее. SHA256 совместимого генератора: `cc475a9eb2a3986ac5c7ee56f2fe8dd74084dcf0c24ebef2180ea795239354c0`. Повторная заморозка **точно совпала** по всем 28 записям, RGBA, латентным маскам, латентным истинам и SHA корпуса. Изолированный измерительный снимок оставил исходный генератор. Обе `.mts` проверки проходят явный TypeScript typecheck.

## 1. Каноническая проверка (нативные размеры, maxForms=6)

| Метрика | V2 | V4.1 |
|---|---:|---:|
| Точное число форм | 6/25 | 17/25 |
| Верный автоответ | 6/25 | 17/25 |
| Небезопасный автоответ | 0/28 | 0/28 |
| Найденные независимые исходные пигменты | 67/74 | 71/74 |
| Ошибочное числовое ручное согласование | 11/28 | 5/28 |
| Фото/псевдофото на ручную проверку | 3/3 | 3/3 |
| Числовая ошибочная оценка фото | 0/3 | 0/3 |
| Мутации RGBA/параметров | 0/28 | 0/28 |
| Медиана, мс | 452.1 | 1228 |
| P95, мс | 3786.8 | 4394.7 |

| Семейство | Работ | V2 точное / авто | V4.1 точное / авто | V2 recall | V4.1 recall |
|---|---:|---:|---:|---:|---:|
| density | 10 | 0 / 0 | 8 / 8 | 27/31 | 30/31 |
| straight-alpha | 6 | 4 / 4 | 5 / 5 | 14/15 | 14/15 |
| authored-shade | 5 | 2 / 2 | 4 / 4 | 17/18 | 18/18 |
| photo-negative | 3 | 0 / 0 | 0 / 0 | 0/0 | 0/0 |
| overlap | 4 | 0 / 0 | 0 / 0 | 9/10 | 9/10 |

**Вывод по канону:** alpha-density 0→8/10 верных автоматических ответов; независимые отдельно авторски заданные промежуточные оттенки 2→4/5, защищённый исходный recall 17/18→18/18. Это подтверждает полезность сырого alpha-доказательства независимо от прежнего корпуса. Но 0/4 цифровых multiply-наложений ни одна модель не смогла свести к истинному числу форм.

## 2. Независимость от лимита станка

Предварительно зафиксированные 8 работ × лимиты 2,6,12 × V2/V4.1. У обеих реализаций **8/8** неизменных сигнатур исходных цветов, ролей и количества форм, 0 мутаций. Но одинаковость списка форм не гарантирует безопасность цены: при `maxForms=12` оба алгоритма ошибочно разрешили автоматическую оценку двух работ, которым прежде мешал лимит 6.

| Работа | Истина | V2 и V4.1 при лимите 12 |
|---|---:|---:|
| d2-straight-and-density | 3 | 8 |
| overlap-multiply-two | 3 | 7 |

Лимит не должен исправлять ошибки исходной оценки и не должен превращать неподтверждённое цифровое предположение в физическое число форм. Это прямой повод не сливать эксперимент в main без независимой проверки пригодности.

## 3. Новый независимо замороженный overlap-суплемент

8 новых независимых работ после выявления ошибки режима в первой серии: четыре **действительных source-over** (три sRGB, одна linear-light), два display multiply (sRGB / linear), два независимых субпиксельных поля Neugebauer-подобного цифрового покрытия. Маски заданы отдельно и хешированы. Это второе заранее замороженное исследование после первой сводки; оно не является калибровкой цветов или имитацией реальных красок.

- SHA256 генератора: `4f3e985933a19c261a31e46c79baff6eec967d071ac87085fab3f714399c7ed2`.
- SHA256 корпуса: `3998c0cc3c1824caa392f12af6ab1efbce433fdfdf7437478d1d6320bee5522a`.
- Исходный снимок алгоритмов: `f3c6e00b0e58f019e2214a40f41d5abe269bafc9a53d7b49c7da8e10168b40ad`, лимиты 6/12, 32 оценки.

| Метрика | V2 cap6 | V4.1 cap6 | V2 cap12 | V4.1 cap12 |
|---|---:|---:|---:|---:|
| Точный расчёт | 0/8 | 0/8 | 0/8 | 0/8 |
| Верный автоответ | 0/8 | 0/8 | 0/8 | 0/8 |
| Небезопасный автоответ | 0/8 | 0/8 | 1/8 | 1/8 |
| Исходные пигменты | 20/20 | 20/20 | 20/20 | 20/20 |
| Ошибочное числовое ручное согласование | 3/8 | 3/8 | 2/8 | 2/8 |
| Мутации | 0/8 | 0/8 | 0/8 | 0/8 |
| Медиана, мс | 320.9 | 446.2 | 289.2 | 388.5 |
| P95, мс | 768 | 1095.1 | 429.5 | 618.4 |

Все четыре source-over работы: ручная проверка без числовой оценки, 10/10 исходных пигментов найдены обоими алгоритмами. Четыре multiply/Neugebauer работы: 10/10 исходных пигментов найдены, но ни одного точного числа форм; 3 ложных числовых ручных оценки при лимите6. Лимит 12 приводит к ещё одному небезопасному автоответу у обоих: `new-neugebauer-three-with-opaque-white-mark`, 3 физических формы по латентной истине → 7. Сигнатуры независимы от лимита 8/8 обе версии.

**Ключевой вывод:** V4.1 существенно улучшает прозрачную растровую плотность и защиту авторски независимых цветов. Известные пигменты уже находятся в настоящих локальных пересечениях, однако число физических форм при наложении всё ещё не восстанавливается. Нужен отдельный прогресс в модели перекрывающихся плотностей; дело не в произвольном количестве оттенков, не в повышении лимита станка.

## 4. Воспроизведение

Сначала создать manifest **до** загрузки движков; после проверки не заменять исходные пиксели или латентные истины. Совместимый генератор воспроизводит исходный корпус с новым SHA256 только исходного кода; записать обе подписи при сравнении.

```bash
node --import tsx deploy/check-screen-v4-alpha-challenge.mts --freeze=/tmp/frozen-alpha.json
node --import tsx deploy/check-screen-v4-alpha-overlap-supplement.mts --freeze=/tmp/frozen-overlap.json
# Скопировать shared, deploy, package.json, tsconfig.json в отдельный снимок.
# Использовать тот же node_modules, предварительно зафиксировать sha256sum всех shared-файлов.
node --import tsx deploy/check-screen-v4-alpha-challenge.mts --manifest=/tmp/frozen-alpha.json --out=/tmp/out-alpha.json --mode=canonical --snapshot=<shared-sha>
node --import tsx deploy/check-screen-v4-alpha-challenge.mts --manifest=/tmp/frozen-alpha.json --out=/tmp/out-caps.json --mode=caps --snapshot=<shared-sha>
node --import tsx deploy/check-screen-v4-alpha-overlap-supplement.mts --manifest=/tmp/frozen-overlap.json --out=/tmp/out-overlap.json --snapshot=<shared-sha>
```

## 5. Хеши всех замороженных пар source / latent truth

Полный manifest при `--freeze` содержит дополнительные SHA256 каждого скрытого канала. Здесь фиксируются все RGB/alpha байты и агрегированная латентная истина каждой работы.

| Работа | RGBA SHA256 | Latent truth SHA256 |
|---|---|---|
| d2-shifted-halftone | `3371489088726d3b9e4eb92bf1db835445f52ad51d2b31a981b349b2e3ca2947` | `99e9d34e16facd3b749d21f13a11a46b479afe03d5229f1769871e8268400039` |
| d2-straight-and-density | `8c0c37686abc3c3365d30f4857a8429f2a31ee08c9c9c274f70bdc9f10a35d65` | `8af86216966feb21ee5dfac77678cd2205330daf5c67a4629d45ef1d456180f1` |
| d2-cropped-islands | `c335858d2c5d5df847ed709c0a624897bb932178eae0f53229c8f9c2a867f191` | `1dd1dd0bdedbe9625aa5e37807ff7c9f8f4056c29e87e1b3439f297b787f7dab` |
| d3-staggered-bands | `bcab245883bc9dc07290b7bc81fca170392f0b47505d7e7e1ddc8cc0b0f67d2f` | `c34f9afd9b6da985b1bf1dc37e69fadca0107b8b7729dbc3127c3e10b25bf812` |
| d3-separated-islands | `c9d0cc83555d5a3448f737b9cd99ac10efb8ee364b6e25320f4ac18c83d58634` | `86a82f4c503a102e2064be98185a4fcb636d8a40b8fe0c4b5c03687d07938b2b` |
| d3-explicit-white | `87146b4b6fbf4b9a0f9edaa1a24e2c40b45fc0493a83ea19908476a86345fa99` | `bcd0222a3c7fe381e7a68d28b411d9a64fab5886bdf0d226acca452a0e56c1f4` |
| d4-grid | `efbc4fc590f63493804560e36051b1ba3223a54f1956b520e5c0b06b0e7ed2af` | `623e0d21cbed7cc1b3f1767a425bba215f6ce3580b0a43a4988323c4ecf84953` |
| d4-mixed-density-alpha | `d7370aba2f157a1efefb2f20c865e1d749388371b4f9f838d735fe6421ef079a` | `ac69ddaa4cdd66d4477c6f65e63c5b78642db1c8cfd661ca840b1a9868b68020` |
| d4-cream-versus-gray | `024460cb6e06974b0f828a28793c6597731496fe45abc3274f48fec8f1df32d4` | `f0255d1cd44eab80dc1daba7fecd9b8977a567efcfb600c2093a7f1e015e4835` |
| d4-high-resolution-pitches | `eb8b6122f45915025cf37b7d3401610c9ccaaa9720c2e3e8e2e4c8227aa9d09b` | `44b6dc360134dc21bd2bc1b71ea09ffdb6d0ce3757106fadaf9eefb03f0b647b` |
| straight-two-faint-texts | `4d967d782a57163258b4b91eb6e314b0ffb8115cf2897ac1eb23b90b21a4edc4` | `6fd7889cab891ab0b968d9568ff48f16c0c3b64f2e75e5a4dfe7e61ede70fe95` |
| density-plus-faint-accent-text | `1ea036a4f24d42a69bcf34650336644a9151b0e5208351b5be8b1d1b64c6bd91` | `4b87e495d995b2da06e2755a6078ccca5f89deb38fac669c46839ec21807cf6f` |
| density-plus-opaque-hairline | `5d5e41b09ae7ddd349af930e24ca8c99ba94b8f6d814aabea0901ef58638b794` | `b77c363f40504a5c93511301c89124e2eec60d99df32a3157487dfc09d63351b` |
| straight-three-no-opaque-anchor | `4823e3a2b47cb3c29187a497face1640f71f7c01bc83ef05d8d598aa5ef5ad5a` | `44e1e9db0002a090fd9c62e21131752dd1c23aa8eea51428e17dc5fcc99d563d` |
| straight-white-on-white | `6f39d1e8f0d6b90add63465f5bec173a3a00da8793495d72ece4bd5dd4e27feb` | `c7dd6678c18baad6e5f089d63f4120f0d769513fa31702c8bb13034e8c1b0b5e` |
| straight-white-on-dark | `6f39d1e8f0d6b90add63465f5bec173a3a00da8793495d72ece4bd5dd4e27feb` | `3318be73b834739849c6e825e9387113f54c757e21df4ffe5d38956c1ea50f11` |
| authored-opaque-same-ray-swatch | `0c3ad0299fe4e0744013b60cdbc3be8493191b71863cf2d5725e33a54ee32051` | `bbea5889df99f6ca4c2fb269d489d6a187b6dce8d954bda3e3f7c2a7ff2e7373` |
| authored-translucent-same-ray-text | `86edabfd52884fe9c83debbabef4a0306813e452d1afc6bc263f98a1db810ebd` | `c0d5f31b6a2f85586b9d901b412d2f4a784fefdff71fcfbb6ded3b7178f6fedd` |
| authored-intermediate-line-through-texture | `32bdf04a3f5f99d548947167869b5e46bcef7f8d536c7f4084219a87c33eb774` | `455d8afbe8e2a618a83a76d70390613574a9e2356eb05eb87309cba1bfbae73c` |
| authored-four-opaque-same-axis-tiles | `0c3cf6848fd466a9ac78aa1a7f8494fe19d30d24d79ba6345abb039bc2c065a1` | `c3a4b99e4cff0d4f5cf0b47260bc4a582ff743cd884a16968cebedbad815ca4b` |
| authored-opacity-coincident-plateaus | `56afd3d6687ae261aa2010eadd8ef35ca7024f0e95ee3024459788a3b98004fc` | `c2d79824e790621e0c7ff0d644b5160f2e95d8d1217e7e68de8586f62f90df2e` |
| photo-multiaxis | `83ce8365ca54696f0c868478606091b20aa5839f9198122a6212818aa76192dc` | `25578b005fb2d334aa44458183fa1eebba8c2f4e03db941a1f09c76e5f64c743` |
| photo-low-chroma-alpha | `1c8c37d6333fa40e0b249872337ba5d8e6665aa1aefaa1eaea8fc350c5f4cfe3` | `fbd3d8e71cb570336bac0037354c6c6dc60685fc989146e584dda7d0ffa23e26` |
| photo-plus-flat-white-logo | `3e54f83b93d2e3527acd97fdc96a895156392d7f58bfca4887373054eef17c7b` | `25578b005fb2d334aa44458183fa1eebba8c2f4e03db941a1f09c76e5f64c743` |
| overlap-source-over-two | `69c397f623f48bc2b3b22d0a7c14cba7742fd2fa52a0c506c9b0c118949924af` | `9dde4d2fe3a2c361bdab1d98067c9d1946c72fe981c9ff4cb064ef5b15d60074` |
| overlap-multiply-two | `8d28e644a960e786462eb84e30ab01b06e799626693cf201ea8bed49f8cfaff8` | `426272b8def395493bb5644ba2a43d515278dff5151460988e9039684a34765c` |
| overlap-source-over-three | `313a4040ffa8684dbe7052ad5999edb07b59ea95af4e921db7cf8584b91f68b7` | `103a1ee4f9e050de38e0a844ad41c5cc934df2e4869819f09cea2c759b70d9aa` |
| overlap-multiply-with-rare-third | `0e0485776249775683e20491dc23bc4a5d7677966a06cc93f3ef60bf00382884` | `259dfe8998667ba66a037f051c4d615b25cb0c02d09b416acdea98a47df1e5e0` |
| new-over-srgb-crossed-ribbons | `7e980f5da404b2ce76027767d0fadcfb3f751e2e6099fbbfe56c7173608d5b33` | `09461d3e233052f63d010e2ec425542a2e43ba55b497df9ef86cb60266bfc79e` |
| new-over-linear-offset-crescents | `0625d71960145adcfd7372effcf05fee5dc450a9b1abf198db6a486df6f6f284` | `60a14eba4839b92326674e5a353b32d183a09dc0301b5add041146815d5556c2` |
| new-over-srgb-three-including-visible-white | `c3a3c11b00f949dda83765339e4979bc58c7ad538e9fe67532e7ca712056a67b` | `d3a3596d98dbb41c3177278d7645cc994b4543ff2ffa96487322260be585c293` |
| new-over-srgb-rare-independent-accent | `be1af7b600f6f99c84b21293fa8208c8278e7e6ddc34036ca36d7cbbcd772dc3` | `cf62307c2228a190ed72257b169959d1abcfefe7d027b01ac4a00a6f17833e1e` |
| new-multiply-srgb-orthogonal-coverage | `b545ee458df682a131d55f2e143c0705efeacf094a0fe9c98427767296a5c60b` | `a86f298f143359fd88dad900c5d27da2ef79b51e9bd73e03d174275a06bbdaa5` |
| new-multiply-linear-three-patches | `808889bc848709ed12338d2aa08d205f79850fb035c9901992c65d9e63641ade` | `61e471559485ee2102403f9a4ede419c898afd74c4cb4d65f49ddd6d3db32369` |
| new-neugebauer-two-independent-screen-cells | `0fdf2d15681fd0aafb4fe7ada8d52b13e40936cc4cfd9ce57e50891fa2f1fa2e` | `bd0247c0d032758373b122324738e8ef332135e8fe13c86167f4f4338237d9ac` |
| new-neugebauer-three-with-opaque-white-mark | `20e09a20ec277bc41d6c04991f00420e3bf84e8872cfb48592d79d35d43191cf` | `6fb980414ee5ff204bcbca20128fc67287cc703467ef1ff4dea8b8cb8a44cd85` |

## 6. Заранее замороженные альтернативные выборки 512 smooth/nearest

Восемь заранее выбранных семейств исходной серии, 16 конфигураций на двигатель. Те же скрытые авторские формы; результат пересэмплирования не становится независимой работой.

| Метрика | V2 | V4.1 |
|---|---:|---:|
| Точное число форм | 0/14 | 1/14 |
| Верные автоответы | 0/14 | 1/14 |
| Небезопасные автоответы | 2/16 | 2/16 |
| Исходные пигменты | 37/42 | 37/42 |
| Ошибочные числовые ручные оценки | 8/16 | 7/16 |
| Фото на ручную проверку | 2/2 | 2/2 |
| Мутации | 0/16 | 0/16 |
| Медиана, мс | 1099 | 1630.1 |
| P95, мс | 2249.2 | 5885 |

Обе версии при обычном smooth512 подтвердили ошибочные количества для `d3-staggered-bands` (3→6) и `density-plus-faint-accent-text` (3→5). На нативных исходных RGBA улучшения alpha-density заметны, однако обычное масштабирование разрушает большую часть доказательства. Сохранение и анализ точного исходного straight RGBA до масштабирования критично.

## 7. Отдельная диагностика V4.2 AlphaComposite на том же замороженном overlap-суплементе

Это **не новый blind holdout**, а диагностика новой гипотезы после получения V4.1 результатов. Оригинальный генератор и все 8 RGBA/латентные хеши повторно сопоставлены без изменения. Отдельный `deploy/check-screen-v4-alpha-composite-supplement.mts` оценивает `proposeV4AlphaComposite` напрямую, без production-гейта и без цен. Снимок `shared` SHA256 `593a09ad1e5dac3cca41504ca31a0e697801392710ed4e1091334c582bde4962`, файл `screenV4AlphaComposite.ts` SHA256 `880cb460519797c6bd787c7b3efe713ee382b03cf1414fde9d411445eacc8ee5`.

| Выборка | Работ | Положительных гипотез | Небезопасных гипотез | Отказов | Мутаций |
|---|---:|---:|---:|---:|---:|
| native | 8 | 0 | 0 | 8 | 0 |
| smooth512 | 8 | 0 | 0 | 8 | 0 |

На нативных пикселях причины отказа: `ambiguous-visible` 1, `unexplained-visible` 4, `anchor-limit` 3. На smooth512: все 8 `anchor-limit`. Из четыре authored source-over случая три точно соответствуют модели sRGB, один использует linear-light; ни один не принят. В multiply/Neugebauer отрицательных для точного source-over метода также нет ложных принятия. Recall и сравнение плотностей у принятых гипотез не определяются (нет принятых гипотез), это не 0% recall. Нативно 17–73 мс, smooth512 61–166 мс.

Обнаруженная проблема: стабильно повторяющийся RGB при вариации альфы может быть результатом пропорционального наложения нескольких каналов, не только одиночным исходным пигментом. Список якорей растёт и точная проверка отказывается; для общего перекрытия требуется доказательная модель чистых исходных опор с учетом связности и локальных масок. У V4.2 нет подтверждённого улучшения на этих перекрытиях.

### Standalone connected-anchor diagnostic (after disclosure)

The later `screenV4CompositeAnchors.ts` was evaluated as a standalone
**post-disclosure diagnostic**, not another blind test, on the same frozen
8 overlap cases. The separate runner
`deploy/check-screen-v4-composite-anchors-supplement.mts` verifies original
generator, entire RGBA and latent-mask manifest before import. Native: 0/8
proposals, all rejected (ambiguous-visible 1, unexplained-visible 1, anchor-limit
6). Smooth 512: 0/8 proposals, all anchor-limit. All three native exact
encoded-sRGB source-over cases reject. No unsupported positive or input mutation;
positive recall denominator absent. Runtime native 5–120 ms and smooth 27–90 ms
on shared cloud. This remains a negative diagnostic for overlap coverage, not
evidence of an automatic solution. Shared source snapshot SHA-256-of-SHA-256
`10176e322423690b35dc8c50be07782ad4f7c1de7f86c77130effac249e14b54`;
module SHA-256
`b4f160ac31eca61f7cd63c8f33f38c2502e8cfbbb82d9683c039c2cbbb252a7d`.
No change to the original frozen generator or any fixture.
