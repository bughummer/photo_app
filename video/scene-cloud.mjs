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
  const canvas=$('sceneCanvas'), context=canvas.getContext('2d');
  let controller, cloud, yaw=0, pitch=0, zoom=1, drag;
  const sections=new Map(), selector=$('sceneSection');
  let colmapId, colmapOutput;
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
  $('sceneEngine').onchange = () => {
    const colmap = $('sceneEngine').value === 'colmap';
    $('colmapSettings').hidden = $('sceneDense').hidden = !colmap;
    $('sceneFov').parentElement.hidden = selector.parentElement.hidden = colmap;
  };
  let panX=0,panY=0;
  let center=[0,0,0], radius=1;
  function draw() {
    const {width,height}=canvas;
    context.fillStyle='#101219';context.fillRect(0,0,width,height);
    if(!cloud) return;
    const points=[];
    const cy=Math.cos(yaw), sy=Math.sin(yaw), cp=Math.cos(pitch), sp=Math.sin(pitch);
    for(let i=0;i<cloud.positions.length;i+=3){
      const x=cloud.positions[i]-center[0], y=cloud.positions[i+1]-center[1], z=cloud.positions[i+2]-center[2];
      const side=cy*x+sy*z, forward=cy*z-sy*x, depth=sp*y+cp*forward;
      const scale=zoom*.95*Math.min(width,height)/(3*radius-depth);
      points.push({i,x:width/2+panX+side*scale,y:height/2+panY-(cp*y-sp*forward)*scale,z:depth});
    }
    points.sort((a,b)=>a.z-b.z);
    for(const {i,x,y} of points){
      context.fillStyle='rgb('+cloud.colors.subarray(i,i+3).join(',')+')';
      context.fillRect(x,y,3,3);
    }
  }
  function reset() {
    controller?.abort();controller=null;cloud=null;drag=null;
    sections.clear();
    colmapId=colmapOutput=null;
    $('sceneDense').disabled=true;
    $('sceneDense').textContent='Build dense cloud (CUDA)';
    selector.replaceChildren();
    selector.disabled=true;
    $('sceneStop').disabled=true;
    $('sceneSave').disabled=true;
    draw();
  }
  function frameCloud() {
    center=[0,0,0];
    for(let i=0;i<cloud.positions.length;i++) center[i%3]+=cloud.positions[i]/(cloud.positions.length/3);
    radius=.001;
    for(let i=0;i<cloud.positions.length;i+=3) radius=Math.max(radius,Math.hypot(...center.map((v,j)=>cloud.positions[i+j]-v)));
    yaw=pitch=panX=panY=0;zoom=1;draw();
  }
  canvas.onpointerdown=e=>{canvas.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY];};
  canvas.onpointermove=e=>{
    if(!drag || !cloud)return;
    if(e.shiftKey) {
      panX+=(e.clientX-drag[0])*canvas.width/canvas.clientWidth;
      panY+=(e.clientY-drag[1])*canvas.height/canvas.clientHeight;
    } else {yaw+=(e.clientX-drag[0])*.01;pitch+=(e.clientY-drag[1])*.01;}
    drag=[e.clientX,e.clientY];draw();
  };
  canvas.onlostpointercapture=()=>{drag=null;};
  canvas.onwheel=e=>{if(cloud){e.preventDefault();zoom=Math.max(.2,Math.min(8,zoom*Math.exp(-.001*e.deltaY)));draw();}};
  canvas.onkeydown=e=>{
    if(!cloud)return;
    const actions={ArrowLeft:()=>yaw-=.1,ArrowRight:()=>yaw+=.1,ArrowUp:()=>pitch-=.1,ArrowDown:()=>pitch+=.1,Home:frameCloud};
    if(actions[e.key]){e.preventDefault();actions[e.key]();draw();}
  };
  function showSection(){
    const section=sections.get(Number(selector.value));
    if(!section)return;
    // Keep orbiting responsive on long walks; PLY always uses every vertex.
    const step=Math.max(1,Math.ceil(section.count/30000));
    const positions=[],colors=[];
    let index=0;
    for(const chunk of section.chunks) for(let i=0;i<chunk.positions.length;i+=3,index++) {
      if(index%step)continue;
      positions.push(chunk.positions[i],chunk.positions[i+1],chunk.positions[i+2]);
      colors.push(chunk.colors[i],chunk.colors[i+1],chunk.colors[i+2]);
    }
    cloud={positions,colors:new Uint8Array(colors)};
    frameCloud();
  }
  selector.onchange=showSection;
  $('sceneSave').onclick=()=>{
    if(colmapOutput){
      download(colmapOutput.blob, 'colmap-'+colmapOutput.mode+'.ply');
      return;
    }
    const section=sections.get(Number(selector.value));
    if(section)download(new Blob([plyHeader(section.count),...section.chunks.map(plyVertices)],
      {type:'application/octet-stream'}),'street-section-'+selector.value+'.ply');
  };
  $('sceneStop').onclick=()=>controller?.abort();
  async function runColmap(mode, params, file) {
    const run=new AbortController();
    controller=run;
    $('sceneStop').disabled=false;
    $('sceneDense').disabled=true;
    status(mode==='sparse' ? 'Sending video to the local COLMAP process…' : 'Starting dense reconstruction…');
    try {
      const headers={'X-Photo-Flow':'colmap'};
      const endpoint='/api/colmap/'+mode;
      const response=await fetch(endpoint+'?'+new URLSearchParams(params), {
        method:'POST',headers,body:file,signal:run.signal
      });
      if(!response.ok) throw new Error(await response.text());
      let pending='', id, message;
      for await(const chunk of response.body.pipeThrough(new TextDecoderStream())){
        pending+=chunk;
        const lines=pending.split('\n');
        pending=lines.pop();
        for(const line of lines){
          const event=JSON.parse(line);
          if(event.error)throw new Error(event.message);
          message=event.message;
          if(event.id)id=event.id;
          if(controller===run)status(message);
        }
      }
      if(!id)throw new Error('COLMAP stopped before producing a point cloud.');
      const result=await fetch(endpoint+'?'+new URLSearchParams({id}),{headers,signal:run.signal});
      if(!result.ok)throw new Error('Could not read the COLMAP point cloud.');
      const blob=await result.blob();
      const {PLYLoader}=await import('../node_modules/three/examples/jsm/loaders/PLYLoader.js');
      const geometry=new PLYLoader().parse(await blob.arrayBuffer());
      if(controller!==run || run.signal.aborted){geometry.dispose();return;}
      const vertices=geometry.getAttribute('position'), rgb=geometry.getAttribute('color');
      if(!vertices?.count){geometry.dispose();throw new Error('COLMAP produced an empty point cloud.');}
      const stride=Math.ceil(vertices.count/30000);
      const positions=[], colors=[];
      const {Color}=await import('../node_modules/three/build/three.module.js');
      const color=new Color();
      for(let i=0;i<vertices.count;i+=stride){
        positions.push(vertices.getX(i),-vertices.getY(i),-vertices.getZ(i));
        if(rgb)color.fromBufferAttribute(rgb,i).convertLinearToSRGB();
        colors.push(Math.round(color.r*255),Math.round(color.g*255),Math.round(color.b*255));
      }
      if(controller!==run || run.signal.aborted){geometry.dispose();return;}
      const count=vertices.count;
      geometry.dispose();
      colmapId=id;
      if (mode === 'sparse') {
        $('sceneDense').textContent = `Build dense cloud · ${colmapPresets[params.preset].label}`;
      }
      colmapOutput={blob,mode};
      cloud={positions,colors:new Uint8Array(colors)};
      frameCloud();
      $('sceneSave').disabled=false;
      status(`${message} ${count.toLocaleString()} points. Drag to rotate.`);
    } catch(error) {
      if(controller===run)status(run.signal.aborted ? 'COLMAP reconstruction stopped.' : error.message,!run.signal.aborted);
    } finally {
      if(controller===run){
        controller=null;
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
          if(!cloud)showSection();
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
      if(controller===run){controller=null;$('sceneStop').disabled=true;}
    }
  };
  return {reset};
}
