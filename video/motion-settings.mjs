import { installedTrees, streamJob } from './colmap-client.mjs';

const $ = id => document.getElementById(id);
const presets = {
  fast:     {size:960, features:3500, displacement:6.5, 'poisson-depth':8, 'stereo-views':5, iterations:3},
  balanced: {size:1280, features:6500, displacement:4.5, 'poisson-depth':9, 'stereo-views':8, iterations:4},
  detail:   {size:1920, features:11000, displacement:3, 'poisson-depth':10, 'stereo-views':12, iterations:5}
};

export function mountMotionSettings(status) {
  const preset = $('motionPreset'), tree = $('motionTree'), download = $('motionDownload');
  const sparse = $('motionSparse'), dense = $('motionBackend'), mesh = $('motionMesh');
  const fields = [...$('motionAdvanced').querySelectorAll('input[name]')];
  const input = Object.fromEntries(fields.map(el => [el.name, el]));
  let cached = [], downloading;

  function sync() {
    const cpu = sparse.value === 'cpu' && ['cpu','off'].includes(dense.value);
    $('motionGpus').disabled = cpu;
    $('motionDeviceHint').textContent = cpu ? 'CUDA devices are unused with these settings.' :
      [dense.value,sparse.value].includes('auto') ? 'Auto tries CUDA, then reports any switch to CPU.' :
      'CUDA requires the selected GPUs and a CUDA build of COLMAP.';
    const noDense = dense.value === 'off';
    mesh.querySelector('[value="poisson"]').disabled = noDense;
    if (noDense && mesh.value === 'poisson') mesh.value = 'none';
    input['poisson-depth'].disabled = mesh.value !== 'poisson';
    input.displacement.disabled = $('motionUniform').checked;
    input['loop-period'].disabled = tree.value === 'off';
    input['stereo-views'].disabled = input.iterations.disabled = ['cpu','off'].includes(dense.value);
    $('motionSummary').textContent = input.size.value + ' px · ' + input.features.value +
      ' features · ' + ($('motionUniform').checked ? 'uniform' : 'adaptive');
    $('motionTreeHint').textContent = tree.value === 'off' ? 'Loop search is off.' :
      cached.includes(tree.value) ? 'Search for places revisited during the walk.' :
      'The selected tree downloads on first use.';
  }
  function applyPreset() {
    for (const [key,value] of Object.entries(presets[preset.value])) input[key].value = value;
    sync();
  }
  preset.onchange = applyPreset;
  $('motionDefaults').onclick = () => {
    for (const field of fields) field.value = field.defaultValue;
    $('motionUniform').checked = false;
    applyPreset();
  };
  $('motionSettings').addEventListener('input', sync);
  applyPreset();

  async function refresh() {
    try {
      cached = await installedTrees();
      if (downloading) return;
      $('motionCache').textContent = cached.length ? 'Ready · ' + cached.join(', ') : '364 MB total';
      download.disabled = cached.length === 3;
      download.textContent = download.disabled ? 'All installed' : 'Download all';
      sync();
    } catch (error) {
      $('motionCache').textContent = 'Cache unavailable. ' + error.message;
    }
  }
  download.onclick = async () => {
    if (downloading) { downloading.abort(); return; }
    downloading = new AbortController();
    download.textContent = 'Cancel download';
    try {
      await streamJob('trees', {}, null, downloading.signal, message => $('motionCache').textContent = message);
    } catch (error) {
      status(downloading.signal.aborted ? 'Tree download canceled.' : error.message, !downloading.signal.aborted);
    } finally {
      downloading = null;
      download.textContent = 'Download all';
      await refresh();
    }
  };

  function options() {
    if (downloading) throw new Error('Wait for the tree downloads or cancel them first.');
    const params = {
      preset:preset.value, backend:dense.value, sparse:sparse.value, gpus:$('motionGpus').value,
      tree:tree.value, mesh:mesh.value, mask:Number($('motionMask').checked), uniform:Number($('motionUniform').checked)
    };
    for (const el of fields) {
      if (el.disabled) continue;
      if (!el.validity.valid || (!el.value && !el.placeholder)) {
        $('motionAdvanced').open = true;
        el.focus();
        throw new Error('Check ' + el.parentElement.textContent + ' (' + el.min + '–' + el.max + ').');
      }
      if (el.value) params[el.name] = el.name === 'displacement' ? el.valueAsNumber / 100 : el.value;
    }
    return params;
  }
  return {refresh, options};
}
