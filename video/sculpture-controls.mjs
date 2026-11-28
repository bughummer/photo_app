import { sculptureDefaults } from './time-sculpture.mjs';

const presets = {
  'Open spiral': {},
  'Motion sculpture': { shape:'volume', motion:1, loop:true, glass:0, glow:.68 },
  'Frosted panes': { shape:'slices', studio:true, glass:.92, refraction:.86, iridescence:.75, shading:.4, grain:.2 },
  'Luminous volume': { shape:'volume', density:.48, glow:.8, fade:.72 },
  'Particle wake': { shape:'cloud', motion:.76, glow:1, spread:.94 },
  'Default': { shape:'volume', spread:.45, motion:0, glass:0, glow:.1, floor:false },
  'Ghost Trail': { shape:'volume', lean:.8, before:1.4, after:0, fade:.9, density:.4, glow:.85, floor:false },
  'Motion Ghosts': { shape:'slices', lean:.68, before:1.5, after:0, motion:.92, interpolate:false, glass:0, glow:.85, floor:false },
  'Solid Block': { shape:'volume', finish:'block', spread:.86, motion:0, density:1, glass:0, glow:0 },
  'Time Ring': { shape:'ring', before:1.8, after:.2, loop:true, fade:0, density:.95, glass:0, floor:false },
  'Time Ring (Faded)': { shape:'ring', before:1.8, after:0, loop:true, fade:1, density:.45, glow:.85, floor:false },
  'Frame Stack': { shape:'slices', spread:1, motion:0, glass:0, interpolate:false, density:.96, glow:0, floor:false },
  'LiDAR Scan': { shape:'cloud', finish:'lidar', glow:.12, spread:.94, density:1, motion:0, glass:0, grain:.08, floor:false },
  'Data Cloud': { shape:'cloud', spread:.9, density:.93, motion:.32, grain:.36, glass:0, floor:false },
  'Neon Dust': { shape:'cloud', finish:'neon', lean:.68, density:.85, motion:.7, glow:1, floor:false },
  'Hologram': { shape:'volume', finish:'hologram', density:.8, motion:.38, glow:.92, floor:false },
  'Dreamy Glow': { shape:'volume', finish:'dream', lean:.58, density:.6, motion:.54, glow:1, grain:0, floor:false },
  'Glass Block': { shape:'volume', finish:'block', studio:true, glass:.97, refraction:.96, motion:0, density:.52, iridescence:.65, glow:.08 },
  'Studio Sculpture': { shape:'volume', studio:true, density:.94, motion:.82, shading:.94, glass:0, shadow:1, glow:.1 }
};

export function mountSculptureControls(host, onChange) {
  const values = {...sculptureDefaults};
  const inputs = new Map();
  let section = host;
  function field(label, input) {
    const wrapper = document.createElement('label');
    wrapper.append(document.createTextNode(label), input);
    section.append(wrapper);
  }
  function select(label, choices) {
    const input=document.createElement('select');
    for (const [value, text] of Object.entries(choices)) input.add(new Option(text,value));
    field(label,input);
    return input;
  }
  const preset=select('Preset',Object.fromEntries(Object.keys(presets).map(name=>[name,name])));
  preset.add(new Option('Custom','custom'));
  preset.lastElementChild.disabled=true;
  function group(title,open=false) {
    section=document.createElement('details');
    section.open=open;
    const summary=document.createElement('summary');
    summary.textContent=title;
    section.append(summary);
    host.append(section);
  }
  function control(name,label,choices=null,max=1) {
    const value=values[name];
    const input=choices ? select(label,choices) : document.createElement('input');
    let output;
    if (!choices) {
      input.type=typeof value==='boolean' ? 'checkbox' : name==='key' ? 'color' : 'range';
      if(input.type==='range') {
        input.min=0; input.max=max; input.step=.01;
        output=document.createElement('output');
      }
      field(label,input);
      if(output) input.before(output);
    }
    input.id='sculpture-'+name;
    input.parentElement.htmlFor=input.id;
    const refresh=()=>{
      if(input.type==='checkbox') input.checked=values[name];
      else input.value=values[name];
      if(output) output.value=max===2 ? values[name].toFixed(2)+' s' : Math.round(values[name]*100)+'%';
    };
    inputs.set(name,refresh);
    refresh();
    input.addEventListener('input',()=>{
      values[name]=input.type==='checkbox' ? input.checked : input.type==='range' ? Number(input.value) : input.value;
      if (name === 'camera') values.yaw = values.pitch = 0;
      preset.value='custom';
      refresh();
      onChange();
    });
  }
  group('Geometry',true);
  control('shape','Form',{spiral:'Open spiral',slices:'Separated slices',volume:'Translucent volume',cloud:'Point cloud',ring:'Closed ring'});
  control('spread','Depth spread');
  control('lean','Trail lean');
  group('Time',true);
  control('before','Before playhead',null,2);
  control('after','After playhead',null,2);
  control('fade','Trail fade');
  control('interpolate','Blend sampled frames');
  control('loop','Loop playback and wrap trails');
  group('Appearance');
  control('finish','Material',{source:'Source color',block:'Block faces',lidar:'Range scan',hologram:'Scan lines',neon:'Neon emission',dream:'Soft light'});
  for(const [name,label] of Object.entries({density:'Density',shading:'Shading',saturation:'Color saturation',motion:'Motion isolation',keyEnabled:'Remove key color',key:'Key color',glass:'Glass',refraction:'Refraction',iridescence:'Iridescence',glow:'Glow',grain:'Grain'})) control(name,label);
  group('Scene');
  control('camera','Camera',{'three-quarter':'Three-quarter',front:'Front',side:'Side',overhead:'Overhead'});
  control('studio','Light studio background');
  control('floor','Show floor');
  control('shadow','Shadow strength');
  control('transition','Transition',{none:'None',in:'Source to sculpture',out:'Sculpture to source'});
  preset.addEventListener('change',()=>{
    Object.assign(values,sculptureDefaults,presets[preset.value]);
    values.yaw = values.pitch = 0;
    for(const refresh of inputs.values()) refresh();
    onChange();
  });
  return values;
}
