// A coarse-to-fine painting. The color and direction of every mark come from
// the photo. Color and paint height are kept separate so we can relight it.
const clamp = x => Math.max(0, Math.min(1, x));
const mix = (a, b, t) => a + (b - a) * t;
function generator(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export const presets = {
  oil:     {size:51, length:60, detail:72, texture:68, amount:100},
  gouache: {size:54, length:26, detail:54, texture:28, amount:100},
  dry:     {size:52, length:76, detail:55, texture:77, amount:100}
};

// Each reduction averages visible pigment only. Empty areas in transparent
// images should never put black pigment on a neighboring brush.
function reduce({width, height, data}) {
  const w = Math.ceil(width/2), h = Math.ceil(height/2);
  const pixels = new Uint8ClampedArray(w*h*4);
  for (let y=0; y<h; y++) for (let x=0; x<w; x++) {
    let r=0, g=0, b=0, a=0, count=0;
    for (let j=y*2; j<Math.min(y*2+2,height); j++) {
      for (let i=x*2; i<Math.min(x*2+2,width); i++) {
        const k = (j*width+i)*4, alpha = data[k+3];
        r += data[k]*alpha;
        g += data[k+1]*alpha;
        b += data[k+2]*alpha;
        a += alpha;
        count++;
      }
    }
    if (!a) continue;
    const k = (y*w+x)*4;
    pixels[k]=r/a;
    pixels[k+1]=g/a;
    pixels[k+2]=b/a;
    pixels[k+3]=a/count;
  }
  return {width:w, height:h, data:pixels};
}

export function references(photo) {
  const levels = [photo];
  while (levels.at(-1).width>1 || levels.at(-1).height>1) levels.push(reduce(levels.at(-1)));
  return levels;
}

function index(layer, x, y) {
  const i = Math.min(layer.width-1, Math.max(0, Math.floor(x)));
  const j = Math.min(layer.height-1, Math.max(0, Math.floor(y)));
  return (j*layer.width+i)*4;
}

// The minor eigenvector of the local RGB structure tensor follows the edge,
// even when two neighboring colors have the same brightness.
function direction(layer, x, y) {
  const pixels = layer.data;
  let xx=0, yy=0, xy=0;
  for (let j=y-1; j<=y+1; j++) for (let i=x-1; i<=x+1; i++) {
    const l=index(layer,i-1,j), r=index(layer,i+1,j);
    const t=index(layer,i,j-1), b=index(layer,i,j+1);
    if (!pixels[l+3] || !pixels[r+3] || !pixels[t+3] || !pixels[b+3]) continue;
    for (let c=0;c<3;c++) {
      const dx = pixels[r+c]-pixels[l+c], dy = pixels[b+c]-pixels[t+c];
      xx += dx*dx;
      yy += dy*dy;
      xy += dx*dy;
    }
  }
  const energy = xx+yy;
  return {
    angle:.5*Math.atan2(-2*xy,yy-xx),
    confidence:Math.hypot(xx-yy,2*xy)/(energy+1300),
    edge:Math.sqrt(energy/27)
  };
}

// Build a collection of individual brush impressions. Each row is a small
// bundle of hairs with its own load of paint, length and irregular tip.
const cols=128, rows=64, brushes=48;
function makeBrush(random, medium) {
  const dry=medium==='dry', matte=medium==='gouache';
  const round=random(), slope=random()*.54-.27, splay=random()*.46-.23;
  const pressure=random()*.27+.72, fade=.08+random()*(dry ? .78 : .31);
  const map=new Float32Array(cols*rows*3);
  let bundle=0, drag=0, start=0, end=0;
  for (let y=0;y<rows;y++) {
    const v=(y+.5)*2/rows-1;
    const edge=Math.abs(v);
    if (y===0 || random()<.33) {
      bundle=random()-.5;
      drag=random();
      start=random()-.5;
      end=random()-.5;
    }
    const hair=random()-.5;
    const strand=bundle*.6+hair*.55;
    const tilt=slope*v;
    const tip=round*edge*edge*.27;
    const from=.08+tilt*.48+tip*.55+start*.075+hair*.04;
    const to=.91+tilt*.34-tip+end*(dry ? .31 : .14)+hair*(dry ? .22 : .075);
    const loaded=(dry ? .52 : 1)+strand*(dry ? 2.1 : .52)+.18*drag;
    const ridge=.5*strand+(random()<.12 ? .26 : 0);
    for (let x=0;x<cols;x++) {
      const u=(x+.5)/cols;
      const t=clamp((u-from)/(to-from));
      const margin=Math.min(u-from,to-u);
      const spread=pressure+splay*(u-.5)+.12*Math.sin(t*3.5)-.12*t*t;
      const grain=random()-.5;
      const deposit=clamp(loaded-fade*t*t+grain*(dry ? .52 : .17));
      const side=clamp((spread-edge+.18*strand+grain*.065)*14);
      const cover=clamp((margin+grain*.024)*43)*side*deposit;
      const bead=clamp(1-Math.min(margin*18,(spread-edge)*10));
      const k=(y*cols+x)*3;
      map[k]=cover;
      map[k+1]=(.93-t*.38+ridge+.52*bead+grain*.045)*(matte ? .32 : dry ? .51 : 1);
      map[k+2]=(strand*(matte ? .42 : 1)+grain*(dry ? .36 : .126))*(1-.22*t);
    }
  }
  // Small strokes should resolve into soft hairs, not isolated bright pixels.
  const tips=[map];
  for (let w=cols/2;w>=16;w/=2) {
    const src=tips.at(-1), dst=new Float32Array(w*w/2*3);
    for (let y=0;y<w/2;y++) for (let x=0;x<w;x++) {
      const a=(y*w*4+x*2)*3, b=a+w*6, dstIndex=(y*w+x)*3;
      for (let c=0;c<3;c++) {
        dst[dstIndex+c]=(src[a+c]+src[b+c]+src[a+3+c]+src[b+3+c])*.25;
      }
    }
    tips.push(dst);
  }
  return tips;
}

function stamp(surface, tip, x, y, radius, length, angle, bend, opacity, r, g, b) {
  const {width,height,colors,relief,source,tolerance} = surface;
  const level=radius>19 ? 0 : radius>9 ? 1 : radius>4 ? 2 : 3;
  const brush=tip[level], w=cols>>level, h=rows>>level;
  const c=Math.cos(angle), s=Math.sin(angle);
  const ex=Math.abs(c*length)+Math.abs(s)*(1+Math.abs(bend))*radius;
  const ey=Math.abs(s*length)+Math.abs(c)*(1+Math.abs(bend))*radius;
  const left=Math.max(0,Math.floor(x-ex)), right=Math.min(width,Math.ceil(x+ex));
  const top=Math.max(0,Math.floor(y-ey)), bottom=Math.min(height,Math.ceil(y+ey));
  const du=c/length, dv=-s/radius;
  const tint=13+(r+g+b)*.067;
  for (let j=top;j<bottom;j++) {
    let u=(left+.5-x)*du+(j+.5-y)*s/length;
    let v=(left+.5-x)*dv+(j+.5-y)*c/radius;
    for (let i=left;i<right;i++,u+=du,v+=dv) {
      if (u<=-1 || u>=1) continue;
      const across=v-u*u*bend;
      if (across<=-1 || across>=1) continue;
      const k=(Math.floor((across+1)*(h/2))*w+Math.floor((u+1)*(w/2)))*3;
      const load=brush[k]*opacity;
      if (load<=0) continue;
      const p=j*width+i, idx=p*4;
      // Let the bristles skip over strong contrast, keeping small eyes and
      // silhouettes legible even where a broad mark crosses them.
      const edge=clamp((difference(source,idx,r,g,b)-tolerance)/(tolerance*1.65));
      const a=load*(1-edge*edge*(3-2*edge));
      const shade=brush[k+2]*tint;
      colors[idx]=mix(colors[idx],r+shade,a);
      colors[idx+1]=mix(colors[idx+1],g+shade,a);
      colors[idx+2]=mix(colors[idx+2],b+shade,a);
      relief[p]+=a*(brush[k+1]-.76*relief[p]);
    }
  }
}

function difference(data, i, r, g, b) {
  return Math.max(Math.abs(data[i]-r),Math.abs(data[i+1]-g),Math.abs(data[i+2]-b));
}

function layer(surface, levels, tips, diameter, pass, settings) {
  const {width,height,colors} = surface;
  const {medium,detail,seed} = settings;
  const random=generator(789123+seed*173+pass*91429);
  const level=Math.min(levels.length-1,Math.max(0,Math.round(Math.log2(diameter*.19))));
  const photo=levels[level], pixels=photo.data, scale=1/(2**level);
  const spacing=Math.max(2,diameter*(pass===0 ? .64 : .8));
  const nx=Math.ceil(width/spacing), ny=Math.ceil(height/spacing);
  const order=Uint32Array.from({length:nx*ny},(_,i)=>i);
  // Layer the marks in random order to keep neighboring strokes interlocked.
  for (let i=order.length-1;i>0;i--) {
    const j=Math.floor(random()*(i+1));
    [order[i],order[j]]=[order[j],order[i]];
  }
  const threshold=[0,6,18,37,61][pass]*Math.pow(2,(52-detail)/34);
  for (const cell of order) {
    const x=(cell%nx+random())*width/nx, y=(Math.floor(cell/nx)+random())*height/ny;
    const px=x*scale, py=y*scale;
    const k=index(photo,px,py);
    if (!pixels[k+3]) continue;
    const r=pixels[k], g=pixels[k+1], b=pixels[k+2];
    const error=difference(colors,index(surface,x,y),r,g,b);
    if (pass>1 && error<threshold*.22 && random()>.13) continue;
    const guide=direction(photo,px,py);
    if (pass>0 && error+guide.edge*.58<threshold*(.76+random()*.48)) continue;
    const loose=.53*Math.sin(11*x/width+6*y/height)+.86*Math.cos(7*y/height-4*x/width+seed);
    let angle=guide.confidence>.22 ? guide.angle : loose;
    angle+=(random()-.5)*(1.61-1.22*guide.confidence);
    if (random()<.5) angle+=Math.PI;
    const radius=diameter*(.31+random()*.42);
    const reach=.95+(.58+random()*2.14)*(settings.length/55);
    let length=radius*reach;
    // Shorten the stroke before it sweeps across a high contrast boundary.
    const dx=Math.cos(angle)*length*scale*.74, dy=Math.sin(angle)*length*scale*.74;
    const front=index(photo,px+dx,py+dy), back=index(photo,px-dx,py-dy);
    const change=Math.max(difference(pixels,front,r,g,b),difference(pixels,back,r,g,b));
    length*=1-.46*clamp((change-28)/100);
    const bend=(random()-.5)*Math.min(2.12,reach*.44)*(medium==='gouache' ? .46 : 1);
    const opacity=(pass===0 || medium==='gouache' ? .9 : .76)+random()*.17;
    const value=(r+g+b)/3;
    const tonal=(random()+random()-1)*(1-pass*.14)*(15+.095*value);
    const warmth=(random()-.5)*(6+value*.065);
    const chroma=medium==='gouache' ? .21 : .09;
    const tip=tips[Math.floor(random()*tips.length)];
    stamp(surface,tip,x,y,radius,length,angle,bend,Math.min(1,opacity),
      r+(r-value)*chroma+tonal+warmth,g+(g-value)*chroma+tonal,b+(b-value)*chroma+tonal-warmth);
  }
}

export function paint(levels, settings) {
  const {width,height,data} = levels[0];
  const surface={width,height,colors:data.slice(),relief:new Float32Array(width*height),
    source:data, tolerance:77-settings.detail*.68};
  const random=generator(8765);
  const tips=Array.from({length:brushes},()=>makeBrush(random,settings.medium));
  const size=Math.max(4,Math.sqrt(width*height)*.04*Math.pow(2,(settings.size-50)/31));
  const scales=[2.5,1.16,.56,.27,.13];
  for (const [pass,factor] of scales.entries()) {
    layer(surface,levels,tips,Math.max(2.4,size*factor),pass,settings);
    if (size*factor<3 || (pass===3 && settings.detail<24)) break;
  }
  return surface;
}

// A raking light picks up the raised lips and individual ridges in the paint.
export function finish(source, surface, settings) {
  const {colors,relief,width,height}=surface;
  const result=source.data.slice();
  const texture=settings.texture/100, amount=settings.amount/100;
  const random=generator(72645);
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    const p=y*width+x, i=p*4;
    if (!result[i+3]) continue;
    const dx=relief[x+1<width?p+1:p]-relief[x>0?p-1:p];
    const dy=relief[y+1<height?p+width:p]-relief[y>0?p-width:p];
    const slope=.56*dx+.83*dy;
    const light=Math.max(-.56,Math.min(.62,slope));
    const shine=Math.max(0,light-.13);
    const tooth=(random()-.5)*8;
    const highlight=texture*(shine*shine*124+light*13+tooth);
    for (let c=0;c<3;c++) {
      const pigment=colors[i+c]*(1+light*.29*texture)+highlight;
      result[i+c]=mix(result[i+c],pigment,amount);
    }
  }
  return result;
}
