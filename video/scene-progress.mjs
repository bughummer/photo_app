const $ = id => document.getElementById(id);

// The step number describes the workflow. A percentage always belongs to a
// measured operation within a step, since mapping and meshing have no known ETA.
const stages = {
  setup: ['setup', 'Preparing reconstruction'],
  frames: ['frames', 'Selecting video frames'],
  motion_masks: ['mask', 'Masking moving objects'],
  cuda_matching_and_mapping: ['features', 'Checking CUDA'],
  feature_extractor: ['features', 'Extracting features'],
  sequential_matcher: ['features', 'Matching frames'],
  features_and_matching: ['features', 'Matching features on CPU'],
  loops: ['features', 'Finding revisited views'],
  mapping_and_export: ['mapping', 'Estimating camera positions'],
  mapper: ['mapping', 'Estimating camera positions'],
  quality_check: ['mapping', 'Checking reconstruction quality'],
  cuda_stereo: ['stereo', 'Starting CUDA stereo'],
  cpu_stereo: ['stereo', 'Building dense cloud on CPU'],
  image_undistorter: ['stereo', 'Correcting lens distortion'],
  patch_match_stereo: ['stereo', 'Estimating depth on CUDA'],
  stereo_fusion: ['stereo', 'Combining depth maps'],
  poisson_meshing: ['mesh', 'Building Poisson mesh'],
  delaunay_meshing: ['mesh', 'Building Delaunay mesh'],
  delaunay_mesher: ['mesh', 'Building Delaunay mesh'],
  preview: ['preview', 'Loading 3D preview']
};

function clock(ms) {
  const seconds = Math.floor(ms / 1000);
  const pad = n => String(n).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  return (hours ? hours + ':' : '') + pad(Math.floor(seconds / 60) % 60) + ':' + pad(seconds % 60);
}

export function startSceneProgress(mode, params, signal) {
  const panel = $('sceneProgress'), bar = $('sceneMeter');
  const steps = ['setup'];
  if (mode !== 'dense') {
    steps.push('frames');
    if (Number(params.mask)) steps.push('mask');
    steps.push('features', 'mapping');
  }
  if (mode === 'dense' || (mode === 'motion' && params.backend !== 'off')) steps.push('stereo');
  if (params.mesh && params.mesh !== 'none') steps.push('mesh');
  steps.push('preview');

  const start = performance.now();
  let lastContact = start, lastOutput = start, stage, closed = false, connected = false;
  function tick() {
    const now = performance.now();
    $('sceneElapsed').textContent = clock(now - start);
    const quiet = now - lastOutput;
    const stale = stage !== 'preview' && now - lastContact >= 12000;
    panel.classList.toggle('waiting', stale);
    $('sceneActivity').textContent = stale ? 'Waiting for a response' :
      stage === 'preview' ? 'Loading' : connected ? 'Connected' : 'Starting';
    $('sceneLastUpdate').textContent = quiet < 2000 ? 'Updated just now' :
      'Last output ' + clock(quiet) + ' ago';
  }
  function update(event) {
    if (closed) return;
    lastContact = performance.now();
    connected = !event.initial;
    if (event.heartbeat) { tick(); return; }
    lastOutput = lastContact;
    const next = event.id ? 'preview' : event.stage;
    if (Object.hasOwn(stages, next)) {
      stage = next;
      const [group, title] = stages[stage];
      $('sceneStage').textContent = title;
      $('sceneStep').textContent = 'Step ' + (steps.indexOf(group) + 1) + ' of ' + steps.length;
    }
    $('sceneDetail').textContent = event.id ? 'Opening reconstruction files…' : event.message;
    if (event.total > 0 && Number.isFinite(event.current)) {
      const percent = Math.min(100, Math.max(0, Math.floor(event.current * 100 / event.total)));
      bar.setAttribute('aria-valuenow', percent);
      bar.style.setProperty('--percent', percent + '%');
      $('scenePercent').textContent = percent + '%';
    } else {
      bar.removeAttribute('aria-valuenow');
      $('scenePercent').textContent = '';
    }
    tick();
  }
  function close() {
    if (closed) return;
    closed = true;
    clearInterval(timer);
    signal.removeEventListener('abort', close);
    panel.hidden = true;
  }
  $('sceneJob').textContent = mode === 'motion' ? 'COLMAP Motion' : 'COLMAP';
  update({initial:true, stage:'setup', message:mode === 'dense' ? 'Opening sparse model…' : 'Reading the local video…'});
  panel.hidden = false;
  const timer = setInterval(tick, 1000);
  signal.addEventListener('abort', close, {once:true});
  return { update, close };
}
