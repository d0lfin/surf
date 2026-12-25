import { $, num, switchIcon } from './format.js';
import { clamp, unproject, wrap } from '../geo.js';

const dateKey = scene => scene.id.split('_')[2];

export function acquisition(scene, short = false) {
  const key = dateKey(scene);
  const year = key.slice(0, 4);
  const d = new Date(Date.UTC(+year, Number(key.slice(4, 6)) - 1, Number(key.slice(6))));
  const fmt = new Intl.DateTimeFormat('ru-RU', {
    day: 'numeric',
    month: short ? 'short' : 'long',
    timeZone: 'UTC',
  });
  const label = fmt.format(d).replace('.', '');
  return short ? label + (year === '2026' ? '' : ' ’' + year.slice(2)) : label + ' ' + year;
}

// All public Sentinel frames have been resampled to the local metric grid.
// Compute one extent for both halves, including on narrow portrait screens.
export function extent(spot, coast, bounds, aspect, zoom) {
  const [west, north, w, h] = bounds;
  const height = Math.min(1250, 2720 / aspect, Math.max(850, 2130 / aspect)) / zoom;
  const width = height * aspect;
  const cx = spot.id === 'devil' ? 2238 : spot.id === 'south-beach' ? -3020 : spot.x;
  const cz = spot.id === 'devil' ? 233 : coast(spot.x) - 25;
  return {
    x: clamp(cx, west + width / 2, west + w - width / 2),
    z: clamp(cz, north + height / 2, north + h - height / 2),
    width,
    height,
  };
}

export function referenceAt(frame) {
  const [lon, lat] = unproject(frame.x, frame.z);
  const position = lon.toFixed(6) + '%2C' + lat.toFixed(6);
  return (
    'https://livingatlas.arcgis.com/wayback/#active=12718&mapCenter=' +
    position +
    '&mapZoom=18&mode=explore'
  );
}

export function imagery(world, spots, read, resume) {
  const dialog = $('imagery'),
    stage = $('image-stage'),
    split = $('image-split');
  const select = $('image-spot'),
    dates = $('image-dates'),
    status = $('image-status');
  const model = $('image-model'),
    photo = $('image-photo');
  let meta,
    active,
    selected,
    zoom = 1,
    frame,
    lastFrame,
    request = 0,
    coast = false;
  const loaded = new Map();
  const left = stage.querySelector('.image-left');
  const right = stage.querySelector('.image-right');
  let visit = 0;
  for (const [i, spot] of spots.entries()) select.add(new Option(spot.name, i));

  function divide() {
    const width = stage.clientWidth;
    const divider = (width * split.valueAsNumber) / 100;
    left.hidden = photo.hidden || divider < 147;
    right.hidden = width - divider < 114;
    stage.style.setProperty('--divide', split.value + '%');
    split.setAttribute('aria-valuetext', split.value + '% снимка, ' + (100 - split.value) + '% модели');
  }
  split.oninput = divide;
  function busy(message) {
    status.hidden = !message;
    status.textContent = message;
  }
  function remember() {
    const url = new URL(location.href);
    url.hash = spots[selected].id + '?view=satellite&date=' + dateKey(active);
    history.replaceState(null, '', url);
  }
  function drawPhoto(image) {
    const [west, north, w, h] = meta.bounds;
    const sx = image.naturalWidth / w,
      sy = image.naturalHeight / h;
    const ctx = photo.getContext('2d');
    ctx.drawImage(
      image,
      (frame.x - frame.width / 2 - west) * sx,
      (frame.z - frame.height / 2 - north) * sy,
      frame.width * sx,
      frame.height * sy,
      0,
      0,
      photo.width,
      photo.height
    );
  }
  function render() {
    if (!dialog.open || !meta || !active) return;
    const spot = spots[selected];
    const w = stage.clientWidth,
      h = stage.clientHeight;
    if (!w || !h) return;
    frame = extent(spot, world.terrain.coast, meta.bounds, w / h, zoom);
    $('image-reference').href = referenceAt(frame);
    const scale = $('image-scale');
    const step = frame.width > 1800 ? 500 : frame.width > 870 ? 200 : 100;
    scale.textContent = step + ' м';
    scale.style.width = (w * step) / frame.width + 'px';
    const ratio = Math.min(devicePixelRatio, 2, Math.sqrt(1050000 / w / h));
    const key = [selected, w, h, ratio, zoom].join('/');
    if (key !== lastFrame) {
      photo.width = model.width = Math.round(w * ratio);
      photo.height = model.height = Math.round(h * ratio);
      world.overhead(model, frame);
      lastFrame = key;
    }
    const image = loaded.get(active.id);
    if (image?.naturalWidth) {
      drawPhoto(image);
      photo.hidden = false;
      divide();
      busy('');
    }
  }
  function redraw() {
    if (request || !dialog.open) return;
    request = requestAnimationFrame(() => {
      request = 0;
      try {
        render();
      } catch (error) {
        console.error(error);
        busy('Не удалось совместить снимок с картой');
      }
    });
  }
  function describe() {
    const scene = active,
      id = spots[selected].id;
    for (const [i, button] of Array.from(dates.children).entries()) {
      const option = meta.scenes[i];
      button.setAttribute('aria-pressed', String(scene === option));
      button.title = acquisition(option) + ' · Видимость берега у спота около ' + option.spots[id] + '%';
      button.setAttribute('aria-label', button.title);
    }
    const detail = $('image-note');
    const source = document.createElement('a');
    source.href = 'https://earth-search.aws.element84.com/v1/collections/sentinel-2-l2a/items/' + scene.id;
    source.target = '_blank';
    source.rel = 'noopener noreferrer';
    source.textContent = acquisition(scene);
    source.title = 'Метаданные съёмки Sentinel-2 L2A';
    detail.title = 'Оценка по маске Sentinel-2 для 500 м вдоль берега у спота и всей полосы длиной 9,2 км.';
    const coverage = scene.spots[id];
    const caption =
      coverage === 0
        ? 'Берег у спота закрыт облаками. Видно около '
        : coverage === 100
          ? 'Берег у спота открыт. Видно около '
          : 'Видно около ' + coverage + '% берега у спота и ';
    detail.replaceChildren(source, ' · ' + caption + num(scene.usable) + '% всей полосы.');
  }
  function choose(scene) {
    active = scene;
    const key = dateKey(scene);
    describe();
    remember();
    photo.hidden = true;
    divide();
    if (!loaded.has(scene.id)) {
      busy('Загружаем снимок…');
      const image = new Image();
      loaded.set(scene.id, image);
      image.onload = () => {
        if (scene === active) redraw();
      };
      image.onerror = () => {
        loaded.delete(scene.id);
        if (scene === active) busy('Не удалось загрузить снимок. Выберите дату ещё раз.');
      };
      image.src = './data/map/' + key + '.webp';
    }
    redraw();
  }
  function move(i) {
    selected = wrap(i, spots.length);
    select.value = String(selected);
    if (!active) return;
    describe();
    remember();
    busy('Совмещаем с картой…');
    redraw();
  }
  select.onchange = () => move(Number(select.value));
  $('image-back').onclick = () => move(selected - 1);
  $('image-next').onclick = () => move(selected + 1);
  function magnify(k) {
    zoom = k;
    const button = $('image-zoom');
    switchIcon(button, zoom === 1 ? 'plus' : 'minus');
    button.querySelector('span').textContent = zoom === 1 ? 'Ближе' : 'Шире';
  }
  $('image-zoom').onclick = () => {
    magnify(zoom === 1 ? 2 : 1);
    redraw();
  };
  new ResizeObserver(redraw).observe(stage);
  $('close-imagery').onclick = () => dialog.close();
  $('image-coast').onclick = () => {
    coast = true;
    dialog.close();
  };
  dialog.addEventListener('click', e => {
    const r = dialog.getBoundingClientRect();
    if (
      e.target === dialog &&
      (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
    )
      dialog.close();
  });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    visit++;
    cancelAnimationFrame(request);
    request = 0;
    active = lastFrame = null;
    resume(coast ? selected : undefined);
  });
  async function open(index, date) {
    const opening = ++visit;
    selected = index;
    select.value = String(index);
    coast = false;
    magnify(1);
    split.value = 50;
    divide();
    busy('Совмещаем с картой…');
    if (!dialog.open) dialog.showModal();
    try {
      if (!meta) {
        const catalogue = await read('map/photos.json');
        if (opening !== visit || !dialog.open) return;
        meta = catalogue;
        for (const scene of meta.scenes) {
          const key = dateKey(scene);
          const btn = document.createElement('button');
          btn.dataset.date = key;
          btn.textContent = acquisition(scene, true);
          btn.onclick = () => choose(scene);
          dates.append(btn);
        }
      }
      if (!dialog.open) return;
      choose(meta.scenes.find(s => dateKey(s) === date) ?? meta.scenes.find(s => s.id === meta.default));
    } catch (error) {
      if (opening !== visit || !dialog.open) return;
      console.error(error);
      busy('Не удалось открыть список снимков');
    }
  }
  return { open };
}
