const tau = 2*Math.PI;
const drop = (x,y,cx,cy,r) => {
  const d = Math.hypot(x-cx,y-cy)/r;
  return Math.exp(-((d-1)**2)*30)*.65 + Math.max(0,1-d*d)*.35;
};
const surfaces = {
  rings(x,y) {
    const r = Math.hypot(x,y);
    return Math.cos(tau*(16*r+2*r*r))*Math.exp(-3.2*r);
  },
  'rippled-glass'(x,y) {
    const q = x+.06*Math.sin(25*y)+.027*Math.sin(47*y+14*x);
    const p = y+.09*Math.sin(18*x);
    return .57*Math.sin(36*q+3*Math.sin(19*p))+.29*Math.cos(25*p+2*Math.sin(32*q));
  },
  'water-streaks'(x,y) {
    return (.53*Math.sin(74*x+1.1*Math.sin(15*y))+.31*Math.sin(151*x+3*y)+.12*Math.cos(231*x-5*y))
      *(.67+.33*Math.sin(11*y+19*x));
  },
  bubbles(x,y) {
    const drops = [[-.25,.14,.19],[.18,-.19,.145],[.15,.14,.105],[.34,.04,.067],[-.02,-.02,.053],
      [.31,-.31,.081],[-.27,-.28,.068],[-.12,.34,.089],[.34,.29,.108],[.02,.28,.041],[-.41,-.08,.045]];
    return drops.reduce((value,[cx,cy,r])=>Math.max(value,drop(x,y,cx,cy,r)),0);
  },
  'surface-reflection'(x,y) {
    const depth = y-.04;
    if (depth<0) return .08*Math.sin(18*x+31*y);
    const phase = 12*Math.log(1+45*depth)+2*Math.sin(13*x+depth*9);
    return Math.sin(phase)*(1-Math.exp(-depth*65))*(.85-.35*depth);
  }
};

const cache = new Map();
export function liquidMap(name) {
  if (cache.has(name)) return cache.get(name);
  const canvas = document.createElement('canvas');
  const size = canvas.width = canvas.height = 512;
  const context = canvas.getContext('2d');
  const image = context.createImageData(size,size);
  const surface = surfaces[name];
  for (let y=0;y<size;y++) for (let x=0;x<size;x++) {
    const value = Math.round(128+122*surface((x+.5)/size-.5,(y+.5)/size-.5));
    const pixel = 4*(y*size+x);
    image.data[pixel] = image.data[pixel+1] = image.data[pixel+2] = value;
    image.data[pixel+3] = 255;
  }
  context.putImageData(image,0,0);
  cache.set(name,canvas);
  return canvas;
}
