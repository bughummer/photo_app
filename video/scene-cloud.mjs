import { startSceneProgress } from './scene-progress.mjs';
import { mountMotionSettings } from './motion-settings.mjs';
import { runColmapJob, getOutput } from './colmap-client.mjs';
import * as THREE from '../node_modules/three/build/three.module.js';
import { createPointCloudViewer } from './point-cloud-viewer.mjs';
import { colmapPresets, defaultColmapPreset } from './colmap-presets.mjs';

const $ = id => document.getElementById(id);

function plyHeader(count) {
  return ['ply','format ascii 1.0','comment relative scale; Y up; camera faces -Z',
    'element vertex '+count,'property float x','property float y','property float z',
    'property uchar red','property uchar green','property uchar blue','end_header'].join('\n')+'\n';
}
function plyVertices({positions,colors}) {
  const rows=[];
  for(let i=0;i<positions.length;i+=3) rows.push([...positions.subarray(i,i+3),...colors.subarray(i,i+3)].join(' '));
  return rows.length ? rows.join('\n')+'\n' : '';
}

export function cloudPLY(cloud) {
  return plyHeader(cloud.positions.length/3)+plyVertices(cloud);
}

async function solve(worker,volume,fov,signal,breakLink) {
  let cancel;
  try {
    return await new Promise((resolve,reject)=>{
      cancel=()=>reject(new DOMException('Canceled','AbortError'));
      if(signal.aborted){cancel();return;}
      signal.addEventListener('abort',cancel,{once:true});
      worker.onmessage=({data})=>data.error ? reject(new Error(data.error)) : resolve(data.chunks);
      worker.onerror=event=>reject(new Error(event.message));
      worker.postMessage({volume,fov,breakLink},[volume.buffer]);
    });
  } finally {signal.removeEventListener('abort',cancel);}
}

export function mountSceneCloud(getMedia,status,download) {
  const canvas = $('sceneCanvas'), pointSize = $('scenePointSize');
  let controller, viewer;
  const sections=new Map(), selector=$('sceneSection');
  let colmapId, plyOutput, meshOutput, showingMesh;
  const motionSettings = mountMotionSettings(status);
  const toggle = $('sceneToggle'), saveMesh = $('sceneSaveMesh');
  const preset = $('scenePreset');
  for (const [key, settings] of Object.entries(colmapPresets)) {
    preset.add(new Option(settings.label, key));
  }
  function applyPreset() {
    const { fps, size, features, iterations } = colmapPresets[preset.value];
    $('sceneFps').value = fps;
    $('scenePresetDetails').textContent = `${size} px · ${features.toLocaleString()} features · ${iterations} dense passes`;
  }
  preset.value = defaultColmapPreset;
  preset.onchange = applyPreset;
  applyPreset();
  function configure() {
    const motion = $('videoEffect').value === 'colmap-motion';
    $('motionSettings').hidden = !motion;
    if (motion) motionSettings.refresh();
    $('sceneEngine').parentElement.hidden = motion;
    const colmap = $('sceneEngine').value === 'colmap';
    $('colmapSettings').hidden = $('sceneDense').hidden = motion || !colmap;
    $('sceneFov').parentElement.hidden = selector.parentElement.hidden = motion || colmap;
  };
  $('sceneEngine').onchange = configure;
  pointSize.addEventListener('input', () => { $('scenePointSizeValue').value = pointSize.value + ' px'; });
  $('sceneFit').onclick = () => viewer.fit();
  $('sceneFitAll').onclick = () => viewer.fit(true);
  function showCloud(geometry) {
    viewer ??= createPointCloudViewer(canvas, pointSize);
    viewer.show(geometry);
    $('sceneView').hidden = false;
    $('sceneSave').disabled = false;
  }
  function clearReconstruction() {
    sections.clear();
    colmapId=null;
    $('sceneDense').disabled=true;
    $('sceneDense').textContent='Build dense cloud (CUDA)';
    selector.replaceChildren();
    selector.disabled=true;
  }
  function reset() {
    controller?.abort();
    controller = null;
    $('motionSettings').disabled = false;
    $('sceneBuild').disabled = !getMedia();
    viewer?.clear();
    clearReconstruction();
    plyOutput = meshOutput = null;
    toggle.hidden = saveMesh.hidden = true;
    $('sceneSave').textContent = 'Save colored PLY';
    $('sceneView').hidden = true;
    $('sceneOpen').disabled = false;
    $('sceneStop').disabled=true;
    $('sceneSave').disabled=true;
  }
  function showSection() {
    const section = sections.get(Number(selector.value));
    if (!section) return;
    const positions = new Float32Array(section.count * 3);
    const colors = new Float32Array(positions.length);
    const color = new THREE.Color();
    let offset = 0;
    for (const {positions: xyz, colors: rgb} of section.chunks) {
      positions.set(xyz, offset);
      for (let i = 0; i < rgb.length; i += 3) {
        color.setRGB(rgb[i]/255, rgb[i+1]/255, rgb[i+2]/255, THREE.SRGBColorSpace).toArray(colors, offset+i);
      }
      offset += xyz.length;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    showCloud(geometry);
  }
  selector.onchange=showSection;
  $('sceneSave').onclick=()=>{
    if(plyOutput){
      download(plyOutput.blob, plyOutput.filename);
      return;
    }
    const section=sections.get(Number(selector.value));
    if(section)download(new Blob([plyHeader(section.count),...section.chunks.map(plyVertices)],
      {type:'application/octet-stream'}),'street-section-'+selector.value+'.ply');
  };
  $('sceneStop').onclick=()=>controller?.abort();
  saveMesh.onclick = () => download(meshOutput.blob, meshOutput.filename);
  toggle.onclick = async () => {
    if (controller || !meshOutput) return;
    const run = controller = new AbortController();
    const output = showingMesh ? plyOutput : meshOutput;
    try {
      await displayPLY(output.blob, run, output.message, 'toggle');
    } catch (error) {
      if (controller === run) status(error.message, true);
    } finally {
      if (controller === run) controller = null;
    }
  };
  async function displayPLY(blob, run, message, mode) {
    const { PLYLoader } = await import('../node_modules/three/examples/jsm/loaders/PLYLoader.js');
    const data = await blob.arrayBuffer();
    if (controller !== run || run.signal.aborted) return;
    const header = new TextDecoder().decode(data.slice(0, 512));
    if (!/^ply\r?\n/.test(header)) throw new Error('Choose a valid PLY point cloud.');
    const geometry = new PLYLoader().parse(data);
    const count = geometry.getAttribute('position')?.count;
    if (!count) { geometry.dispose(); throw new Error('The PLY file contains no points.'); }
    const faces = (geometry.index?.count || 0) / 3;
    if (mode === 'mesh' && !faces) {
      geometry.dispose();
      throw new Error('No mesh faces in this PLY.');
    }
    // Browser preview already exports Y up. COLMAP uses the opposite Y and Z axes.
    if (!header.includes('Y up; camera faces -Z')) geometry.scale(1, -1, -1);
    showCloud(geometry);
    showingMesh = faces > 0;
    if (mode !== 'toggle') {
      const output = { blob, message, filename: blob.name || 'colmap-' + mode + '.ply' };
      if (mode === 'mesh') meshOutput = output;
      else {
        plyOutput = output;
        meshOutput = null;
        $('sceneSave').textContent = faces ? 'Save mesh PLY' : 'Save colored PLY';
      }
    }
    toggle.hidden = saveMesh.hidden = !meshOutput;
    toggle.textContent = faces ? 'Show points' : 'Show mesh';
    const info = faces ? faces.toLocaleString() + ' triangles' : count.toLocaleString() + ' points';
    status(message + ' · ' + info + '.');
  }
  $('sceneOpen').onclick = () => $('scenePlyFile').click();
  $('scenePlyFile').onchange = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file || controller) return;
    const run = new AbortController();
    controller = run;
    $('sceneOpen').disabled = true;
    status('Opening ' + file.name + '…');
    try {
      await displayPLY(file, run, file.name + ' ·', 'imported');
      if (controller === run) clearReconstruction();
    } catch (error) {
      if (controller === run) status(error.message, true);
    } finally {
      if (controller === run) {
        controller = null;
        $('sceneOpen').disabled = false;
      }
    }
  };
  async function runColmap(mode, params, file) {
    const run=new AbortController();
    controller=run;
    $('sceneOpen').disabled=true;
    $('sceneStop').disabled=false;
    $('sceneDense').disabled=true;
    $('motionSettings').disabled = mode === 'motion';
    $('sceneBuild').disabled = true;
    const progress = startSceneProgress(mode, params, run.signal);
    status('Processing on this device. Use Stop to cancel.');
    try {
      const announce = message => {
        if (controller === run && /switching to CPU|retrying|warning/i.test(message)) status(message);
      };
      const {id, message, result, mesh} = await runColmapJob(mode, params, file, run.signal, announce, mode, progress.update);
      await displayPLY(await result.blob(), run, message, mode);
      if (controller !== run || run.signal.aborted) return;
      colmapId = mode === 'motion' ? null : id;
      if (mesh) {
        const surface = await getOutput('mesh', id, run.signal);
        await displayPLY(await surface.blob(), run, message, 'mesh');
      }
      if (mode === 'sparse') {
        $('sceneDense').textContent = `Build dense cloud · ${colmapPresets[params.preset].label}`;
      }
    } catch(error) {
      if(controller===run)status(run.signal.aborted ? 'COLMAP reconstruction stopped.' : error.message,!run.signal.aborted);
    } finally {
      progress.close();
      if(controller===run){
        $('sceneBuild').disabled = !getMedia();
        if (mode === 'motion') {
          $('motionSettings').disabled = false;
          motionSettings.refresh();
        }
        controller=null;
        $('sceneOpen').disabled=false;
        $('sceneStop').disabled=true;
        $('sceneDense').disabled=!colmapId;
      }
    }
  }
  $('sceneDense').onclick=()=>{if(!controller && colmapId)runColmap('dense',{id:colmapId});};
  $('sceneBuild').onclick=async()=>{
    const media=getMedia();
    if(!media || controller)return;
    const start=$('sceneStart').valueAsNumber,end=$('sceneEnd').valueAsNumber,fov=$('sceneFov').valueAsNumber;
    if(!(start>=0 && end>start && end<=media.duration)){
      status('Choose an interval inside the clip.',true);return;
    }
    if ($('videoEffect').value === 'colmap-motion') {
      let options;
      try { options = motionSettings.options(); }
      catch (error) { status(error.message, true); return; }
      reset();
      await runColmap('motion', {start, end, ...options},media.file);
      return;
    }
    if($('sceneEngine').value==='colmap'){
      const fps=$('sceneFps').valueAsNumber;
      if(!(fps>=1 && fps<=6)){status('Choose a frame rate from 1 to 6.',true);return;}
      reset();
      await runColmap('sparse',{start,end,fps,preset:preset.value},media.file);
      return;
    }
    if(!(fov>=20 && fov<=120)){
      status('Choose an interval inside the clip and a horizontal field of view from 20° to 120°.',true);return;
    }
    reset();
    const run=new AbortController();controller=run;
    const scale=Math.min(1,480/Math.max(media.width,media.height));
    const width=Math.max(2,Math.round(media.width*scale)),height=Math.max(2,Math.round(media.height*scale));
    const blocks=Math.ceil((end-start)/2);
    let completed=0, covered=0, breakLink=false;
    let worker;
    $('sceneOpen').disabled=true;
    $('sceneStop').disabled=false;
    try {
      worker=new Worker(new URL('./scene-worker.js',import.meta.url));
      for(let i=0;i<blocks;i++){
        const from=start+(end-start)*i/blocks,to=start+(end-start)*(i+1)/blocks;
        status(`Reconstructing ${from.toFixed(1)}–${to.toFixed(1)} s · pass ${i+1} of ${blocks}`);
        const options={start:from,end:to,count:13,width,height};
        let volume;
        try {
          volume=await media.worker.request('sampleRange',{options},null,run.signal);
        } catch(error) {
          // Missing frames in a damaged interval must not connect two independent camera poses.
          if(run.signal.aborted || !/No video frame was decoded|decoder ended before all temporal frames/.test(error.message)) throw error;
          breakLink=true;completed++;continue;
        }
        const chunks=await solve(worker,volume,fov,run.signal,breakLink);
        breakLink=false;
        if(run.signal.aborted) throw new DOMException('Canceled','AbortError');
        for(const c of chunks){
          let section=sections.get(c.section);
          if(!section){
            section={start:volume.timestamps[c.first],count:0,chunks:[],option:new Option('',String(c.section))};
            sections.set(c.section,section);selector.add(section.option);
          }
          section.chunks.push(c);
          section.count+=c.positions.length/3;
          section.option.textContent=`Section ${c.section} · ${section.start.toFixed(1)}–${volume.timestamps[c.end].toFixed(1)} s · ${section.count} points`;
          covered+=volume.timestamps[c.end]-volume.timestamps[c.first];
        }
        completed++;
        if(sections.size){
          selector.disabled=false;$('sceneSave').disabled=false;
          if($('sceneView').hidden && completed < blocks)showSection();
        }
      }
      if(!sections.size) throw new Error('No reliable depth recovered. The camera needs overlapping views with visible parallax.');
      showSection();
      status(`Processed all ${(end-start).toFixed(1)} s. Recovered ${covered.toFixed(1)} s in ${sections.size} connected section(s). Drag to rotate, Shift-drag to pan, or scroll to zoom.`);
    } catch(error){
      if(controller===run){
        if(sections.size)showSection();
        status(run.signal.aborted ? `Stopped after ${completed} of ${blocks} passes. ${sections.size} section(s) available.` : error.message,!run.signal.aborted);
      }
    } finally {
      worker?.terminate();
      if(controller===run){controller=null;$('sceneStop').disabled=true;$('sceneOpen').disabled=false;}
    }
  };
  return {configure,reset};
}
