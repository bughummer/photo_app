import { presets } from './painterly.mjs';

const $ = id => document.getElementById(id);
const media = document.querySelectorAll('#painterlyControls [data-medium]');
const sliders = document.querySelectorAll('#painterlyControls [data-paint]');
const status = $('paintStatus');

export function createPainterlyEditor(draw) {
  let source, result, worker, timer, busy = false, active = false, version = 0;
  let settings;

  function reset(medium) {
    settings = {medium, ...presets[medium], seed:2};
    for (const button of media) button.setAttribute('aria-pressed', String(button.dataset.medium === medium));
    for (const slider of sliders) {
      slider.value = settings[slider.dataset.paint];
      $(slider.id+'Value').value = slider.value+'%';
    }
    schedule();
  }

  function ready(enabled) {
    $('export').disabled = $('paintSmoke').disabled = !enabled;
    status.hidden = enabled || !source;
    status.textContent = 'Painting…';
  }

  function stop() {
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
    busy = false;
    status.hidden = true;
  }

  function fail() {
    stop();
    status.textContent = 'Painting failed. Choose a medium to try again.';
    status.hidden = false;
  }

  function render() {
    if (busy) return;
    busy = true;
    let photo;
    if (!worker) {
      worker = new Worker(new URL('./painterly-worker.mjs', import.meta.url), {type:'module'});
      worker.onerror = fail;
      worker.onmessage = ({data}) => {
        busy = false;
        if (data.version !== version) return render();
        // Never modify an earlier result. A smoke export can still be using it.
        result = source.cloneNode();
        result.getContext('2d').putImageData(new ImageData(data.pixels, source.width, source.height),0,0);
        ready(true);
        draw();
      };
      photo = source.getContext('2d').getImageData(0,0,source.width,source.height);
    }
    worker.postMessage({photo, settings, version}, photo ? [photo.data.buffer] : []);
  }

  // Keep only the latest request when several sliders change during a render.
  function schedule(delay=0) {
    if (!active || !source) return;
    version++;
    result = null;
    ready(false);
    clearTimeout(timer);
    if (!busy) timer = setTimeout(render, delay);
  }

  for (const button of media) button.onclick = () => reset(button.dataset.medium);
  for (const slider of sliders) slider.oninput = () => {
    const key = slider.dataset.paint;
    settings[key] = Number(slider.value);
    $(slider.id+'Value').value = slider.value+'%';
    schedule(key === 'amount' || key === 'texture' ? 0 : 90);
  };
  $('paintVariation').onclick = () => { settings.seed++; schedule(); };
  $('paintReset').onclick = () => reset(settings.medium);
  $('paintSmoke').onclick = () => {
    $('smokeUsePaint').checked = true;
    document.querySelector('[data-brush="smoky-dissolution"]').click();
  };
  $('smokeUsePaint').onchange = draw;
  reset('oil');

  return {
    get image() { return result; },
    get smokeBase() { return $('smokeUsePaint').checked && result ? result : source; },
    load(image) {
      stop();
      source = image;
      result = null;
      $('smokeUsePaint').checked = false;
      $('smokeBaseOption').hidden = true;
      if (active) schedule();
    },
    activate(on) {
      if (active === on) return;
      active = on;
      if (on) {
        if (result) ready(true);
        else schedule();
      } else {
        stop();
        $('export').disabled = !source;
        $('smokeBaseOption').hidden = !result;
      }
    }
  };
}
