// JSFeat's browser distribution publishes its API on window.
self.window = self;
importScripts('../node_modules/jsfeat/build/jsfeat-min.js');
const reconstruction=import('./scene-reconstruction.mjs').then(({StreetReconstruction})=>new StreetReconstruction());
self.onmessage=async ({data})=>{
  try {
    const walk=await reconstruction;
    if(data.breakLink) walk.last=null;
    const chunks=walk.add(self.jsfeat,data.volume,data.fov);
    self.postMessage({chunks},chunks.flatMap(c=>[c.positions.buffer,c.colors.buffer]));
  } catch(error) { self.postMessage({error:error.message}); }
};
