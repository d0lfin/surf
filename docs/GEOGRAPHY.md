# География и источники карты

В [data/spots.json](../data/spots.json) записаны 23 участка от Каталувы и Кабаланы через Ахангаму до Мидигамы. Каждый содержит имя, координаты WGS84 и проверяемые ссылки. Это ориентиры участков обрушения. Пик может двигаться вдоль рифа и в сторону моря. Для входа в воду, навигации и оценки глубины под доской координаты и изобаты на сайте не подходят.

## Что находится напротив Kathaluwa West Beach

Выбран **South Beach**, напротив Kathaluwa West Beach и The South Beach. В поиске доступны оба названия. На начальной карте его подпись выделена, в списке он первый. Условный центр зоны в воде [5.98124° N, 80.33686° E](https://www.openstreetmap.org/?mlat=5.98124&mlon=80.33686#map=17/5.98124/80.33686).

[Wave Safari](https://www.wavesafari.com/south-beach-2/), [SaltyBed](https://www.saltybed.com/spots/7M5j/south-beach/surf-guide) и [Surf South Sri Lanka](https://surfsouthsrilanka.com/south-beach-surf-point/) указывают на этот участок к западу от Кабаланы. Подсказки путеводителей лежат ближе к берегу, примерно 5.9818–5.9819° N и 80.3367–80.3372° E. В OpenStreetMap в море напротив есть площадная метка Koggala Surf Spot. Маркер на карте сдвинут от линии пляжа примерно на 60 м в сторону этой зоны. Модель использует глубокий риф, более мягкую стенку и оба направления раскрытия.

Соседняя [левая у мыса Каталувы](https://surfsouthsrilanka.com/south-west-surf-points/sticks-break-kathaluwa/) обозначена отдельно как **Kathaluwa Left**. В одном из путеводителей она названа Sticks Break. Есть другой участок Sticks восточнее Кабаланы. Поэтому на карте сохранены две отдельные метки с пояснениями.

## Как выбраны остальные участки

| Район | Признаки | Сверка |
| --- | --- | --- |
| Momo’s, The Rock, Kabalana Beach | Правая над рифом, два плеча у каменистого пика, песчаный пляжный участок | [The Surf Atlas по Кабалане](https://thesurfatlas.com/sri-lanka-surf/kabalana-beach/), [Surfline](https://www.surfline.com/surf-report/the-rock/60428abd890fe2578439c1dd), [камера The Rock](https://lankasurf.com/kabalana-the-rock-surfcam) |
| Sticks, Rajith’s, Marshmallow, Insight, Animals | Несколько секций рифа. Более глубокая и пологая у Marshmallow, мелкая левая у Insight | Зоны OSM, [Surf Atlas по Ахангаме](https://thesurfatlas.com/sri-lanka-surf/ahangama-surf/), [LankaSurf](https://lankasurf.com/ahangama#surfmap) |
| Ahangama Beach, Dreamsea Left, Sunil’s Left, Gas Station, The Cove, Chickens | Защищённый песчаный участок и рифовые волны вдоль скалистого края | [Карта и таблица LankaSurf](https://lankasurf.com/ahangama#surfmap), [камера The Cove](https://lankasurf.com/ahangama-gas-station-surfcam), ориентиры OSM |
| Lobster’s Left, Devil’s Island | Риф и скалы у Говияпаны | Профили [Lobster’s Left](https://www.surfline.com/surf-report/lobster-s-left/640a5e64e92030781fa554d1) и [Devil’s Island](https://www.surfline.com/surf-report/devil-s-island/640a5e5f4eb3751e1e9bd379) |
| Lazy Right, Lazy Left, Ram’s Right, Plantations, Coconuts | Глубокие и мелкие рифы Мидигамы, различное направление раскрытия | Площадки OSM, [Surf Atlas по Мидигаме](https://thesurfatlas.com/sri-lanka-surf/midigama-surf-spots/), профили Surf-Forecast и Surfline в карточках |

Для сверки порядка точек использовались также [открытый список Sri Lanka South](https://github.com/scgm11/surf-dawn-data/blob/main/seeds/spots/LK-S.csv) и визуальный просмотр снимков [Esri World Imagery](https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9). Спутниковых снимков и тайлов коммерческих карт в репозитории нет. Видимые полосы прибоя на снимке зависят от погоды и времени съёмки. Не все названия из разных путеводителей удаётся привязать к отдельному пику. Например, между Sunil’s Left и заправкой упоминаются Nu-vin Reef и Babboo’s. Без надёжного положения пиков им не присвоены вымышленные точные координаты.

### Поля справочника спотов

| Поля | Значение |
| --- | --- |
| `id`, `name`, `also` | Постоянный адрес в хеше страницы, название, варианты поиска |
| `lat`, `lon` | Ориентировочный центр зоны обрушения, градусы WGS84 |
| `reference` | Основа для сверки участка. `osm` — география OSM, `surfline` — именованный спот, `guide` — путеводители и береговые ориентиры, `south` — отдельная сверка выше |
| `bottom`, `side` | Профиль дна и сторона раскрытия для сёрфера, смотрящего к берегу |
| `normal` | Направление от берега в море в градусах по часовой стрелке от севера. Учитывает местный изгиб берега и экспозицию рифа |
| `width`, `exposure` | Модельная ширина участка в метрах и коэффициент открытости свеллу |
| `priority`, `note`, `links` | Приоритет подписи при наложении, пояснение о споте и адреса страниц для сверки |

## Статические слои

**Геометрия** собрана из выгрузки [Geofabrik Sri Lanka](https://download.geofabrik.de/asia/sri-lanka.html) от 24 декабря 2026 года. © [Участники OpenStreetMap](https://www.openstreetmap.org/copyright). Производная база геометрии, включая `local.json`, `island.json`, `shore.bin` и привязку точек, доступна по [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Она доступна здесь вместе со скриптами преобразования.

- `island.json` содержит 142 упрощённых замкнутых кольца основного острова и островков. Долгота и широта умножены на 100000. Малые объекты упрощены для обзорного масштаба.
- `local.json` охватывает участок 14 336 × 8 192 м с центром проекции 5.9735° N, 80.362° E. Ось X следует вдоль берега, Z направлена в сторону океана, угол поворота 22°. Координаты в метрах. Хранятся суша, вода, пляжи, скалы, поля, дороги, пути и ориентированные прямоугольники по 6 012 контурам строений. В рендере размещается часть этих объектов. Неизвестные фасады, киоски, растения, люди, скалы и транспорт стилизованы процедурно.
- `shore.bin` содержит сжатое gzip поле расстояний до воды 3584 × 2048 с шагом 4 м. Значение байта × 2 − 128 даёт метры, положительный знак соответствует воде. Для края пляжа используются ещё и векторные линии.

**Рельеф** получен из [Mapzen Terrain Tiles, Skadi](https://registry.opendata.aws/terrain-tiles/). Global SRTM, GMTED2010 courtesy of the U.S. Geological Survey. Global ETOPO1 terrain data courtesy of NOAA. См. [условия и атрибуцию источников](https://github.com/tilezen/joerd/blob/master/docs/attribution.md). Высоты перепроецированы, у берега сглажены. В `hills.bin` 449 × 257 байтов, шаг 32 м, высота в метрах равна значению, делённому на 3. В `relief.bin` 541 × 841 байт, шаг 0,005°, высота равна квадрату значения, делённого перед возведением в квадрат на 4,85.

**Глубины** из [Global Multi-Resolution Topography Synthesis (GMRT)](https://www.gmrt.org/). Ryan, W. B. F. et al. (2009), Geochem. Geophys. Geosyst. 10, Q03014, [doi:10.1029/2008GC002332](https://doi.org/10.1029/2008GC002332). Данные [doi:10.1594/IEDA.100001](https://doi.org/10.1594/IEDA.100001), [CC BY 4.0](https://www.gmrt.org/about/terms_of_use.php). Исходный шаг порядка 61 м. Выполнены обрезка, перепроецирование и билинейная интерполяция до 449 × 257 с шагом 32 м. `depth.bin` кодирует глубины 0–25,5 м в дециметрах. Интерполяция не добавляет измерений. Линии глубин и процедурная окраска рифа предназначены только для иллюстрации.

## Как воспроизвести географию

Это разовая подготовка. Сайт и агент ежедневного прогноза используют уже готовые файлы.

Создай вне репозитория каталог `../geo-input` со следующими исходниками.

1. `lk.osm.pbf` — [срез Шри-Ланки Geofabrik 261224](https://download.geofabrik.de/asia/sri-lanka/sri-lanka-261224.osm.pbf). Если датированный архив уже снят с хранения, можно использовать свежую выгрузку, геометрия может измениться.
2. `gmrt.txt` — [запрос GMRT GridServer ESRI ASCII](https://www.gmrt.org/services/GridServer?minlatitude=5.85&maxlatitude=6&minlongitude=80.28&maxlongitude=80.45&format=esriascii&resolution=max&layer=topo). В этом выпуске 311 столбцов, 273 строки.
3. 14 архивов Skadi по образцу [N05E080.hgt.gz](https://s3.amazonaws.com/elevation-tiles-prod/skadi/N05/N05E080.hgt.gz). Сочетания широт N05…N09 и долгот E079…E081, кроме полностью морского N05E079. Каталог в URL соответствует широте.

Из корня проекта в окружении Python 3.12+ и Node.js 22+ выполни

```sh
python3 -m venv ../surf-geo-env
../surf-geo-env/bin/python -m pip install -r scripts/map/requirements.txt
../surf-geo-env/bin/python scripts/map/build.py ../geo-input
node scripts/map/distance.mjs
npm test
```

Сравни результаты в `data/map` и проверь, что метки остаются в воде и соответствуют береговым ориентирам. Новый берег или новые источники могут потребовать повторной сверки спотов.
