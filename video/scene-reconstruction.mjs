import { Matrix3, Vector3 } from '../node_modules/three/build/three.module.js';

const MIN_TRACKS = 24;
const median = values => values.sort((a,b) => a-b)[Math.floor(values.length/2)];

// Normalized image coordinates give E from bᵀEa = 0. The smallest
// eigenvector of the 9×9 normal matrix is the eight-point solution.
function essential(cv, tracks) {
  const gram = new cv.matrix_t(9,9,cv.F64_t | cv.C1_t);
  const vectors = new cv.matrix_t(9,9,cv.F64_t | cv.C1_t);
  for (const {a,b} of tracks) {
    const row = [b.x*a.x,b.x*a.y,b.x,b.y*a.x,b.y*a.y,b.y,a.x,a.y,1];
    for (let i=0;i<9;i++) for (let j=i;j<9;j++) gram.data[9*i+j] += row[i]*row[j];
  }
  for (let i=0;i<9;i++) for (let j=0;j<i;j++) gram.data[9*i+j]=gram.data[9*j+i];
  cv.linalg.eigenVV(gram,vectors);
  return vectors.data.slice(72,81);
}

function inliers(tracks,e,threshold) {
  return tracks.filter(({a,b}) => {
    const x=e[0]*a.x+e[1]*a.y+e[2], y=e[3]*a.x+e[4]*a.y+e[5];
    const u=e[0]*b.x+e[3]*b.y+e[6], v=e[1]*b.x+e[4]*b.y+e[7];
    const d=b.x*x+b.y*y+e[6]*a.x+e[7]*a.y+e[8];
    return d*d < threshold*threshold*(x*x+y*y+u*u+v*v);
  });
}

function triangulate(tracks, rotation, translation, focal) {
  const inverse=rotation.clone().transpose();
  const camera=translation.clone().negate().applyMatrix3(inverse);
  const points=[];
  for (const {a,b,offset,index} of tracks) {
    const ray1=a.clone().normalize(), ray2=b.clone().applyMatrix3(inverse).normalize();
    const cosine=ray1.dot(ray2), sinSquared=1-cosine*cosine;
    if (sinSquared<.00015) continue; // Less than 0.7 degrees of parallax.
    const depth=(ray1.dot(camera)-cosine*ray2.dot(camera))/sinSquared;
    const p=ray1.multiplyScalar(depth);
    const q=p.clone().applyMatrix3(rotation).add(translation);
    if (p.z<=0 || q.z<=0 || Math.hypot(q.x/q.z-b.x,q.y/q.z-b.y)*focal>1.5) continue;
    points.push({p,b,offset,index});
  }
  return points;
}

// Refine the calibrated pose after the linear eight-point fit. In short
// camera moves a small rotation error can account for much of the disparity.
function refinePose(cv,tracks,r,t,focal) {
  for(let step=0;step<12;step++) {
    const normal=new cv.matrix_t(6,6,cv.F64_t | cv.C1_t);
    const rhs=new cv.matrix_t(1,6,cv.F64_t | cv.C1_t);
    const inverse=r.clone().transpose();
    for(const {a,b} of tracks) {
      const ray=a.clone().applyMatrix3(r);
      const line=t.clone().cross(ray);
      const back=b.clone().cross(t).applyMatrix3(inverse);
      const residual=b.dot(line);
      const scale=Math.max(1e-8,line.x**2+line.y**2+back.x**2+back.y**2);
      const weight=Math.min(1,Math.sqrt(scale)/(focal*Math.max(Math.abs(residual),1e-12)))/scale;
      const angular=ray.clone().cross(b.clone().cross(t));
      const linear=ray.cross(b);
      const jac=[angular.x,angular.y,angular.z,linear.x,linear.y,linear.z];
      for(let i=0;i<6;i++){
        rhs.data[i]-=weight*jac[i]*residual;
        for(let j=0;j<6;j++) normal.data[i*6+j]+=weight*jac[i]*jac[j];
      }
    }
    for(let i=0;i<6;i++) normal.data[i*7]+=.00001*(1+normal.data[i*7]);
    if(!cv.linalg.lu_solve(normal,rhs)) break;
    const [x,y,z,tx,ty,tz]=rhs.data;
    const angle=Math.hypot(x,y,z), length=Math.hypot(tx,ty,tz);
    if(!Number.isFinite(angle+length) || angle>.25 || length>1) break;
    if(angle+length<1e-7) break;
    // Rodrigues rotation in the second camera's coordinate system.
    const k=new Matrix3().set(0,-z,y,z,0,-x,-y,x,0);
    const k2=k.clone().multiply(k);
    const delta=new Matrix3();
    const sinc=angle>1e-7 ? Math.sin(angle)/angle : 1;
    const cosc=angle>1e-7 ? (1-Math.cos(angle))/(angle*angle) : .5;
    for(let i=0;i<9;i++) delta.elements[i]+=sinc*k.elements[i]+cosc*k2.elements[i];
    r.premultiply(delta);
    t.add(new Vector3(tx,ty,tz)).normalize();
  }
}

function reconstructPair(cv, tracks, focal) {
  if (tracks.length<MIN_TRACKS) return null;
  const threshold=1/focal;
  let consensus=[];
  for (let trial=0;trial<160;trial++) {
    const indices=new Set();
    while(indices.size<8) indices.add(Math.floor(Math.random()*tracks.length));
    const e=essential(cv,Array.from(indices,i=>tracks[i]));
    const good=inliers(tracks,e,threshold);
    if (good.length>consensus.length) consensus=good;
    if (consensus.length>tracks.length*.94) break;
  }
  if (consensus.length<Math.max(MIN_TRACKS,tracks.length*.5)) return null;
  // A single homography also explains pure camera rotation and flat scenes.
  // Neither is sufficient evidence for recovering relief.
  const mask=new cv.matrix_t(consensus.length,1,cv.U8C1_t);
  const homography=new cv.matrix_t(3,3,cv.F32C1_t);
  const fitted=cv.motion_estimator.ransac(new cv.ransac_params_t(4,1.4/focal,.5,.99),
    new cv.motion_model.homography2d(),consensus.map(t=>t.a),consensus.map(t=>t.b),
    consensus.length,homography,mask,100);
  if (fitted && mask.data.subarray(0,consensus.length).reduce((sum,v)=>sum+v,0)>consensus.length*.92) return null;

  const e=new cv.matrix_t(3,3,cv.F64_t | cv.C1_t), u=new cv.matrix_t(3,3,cv.F64_t | cv.C1_t), vt=new cv.matrix_t(3,3,cv.F64_t | cv.C1_t);
  e.data.set(essential(cv,consensus));
  cv.linalg.svd_decompose(e,null,u,vt,cv.SVD_V_T);
  const U=new Matrix3().set(...u.data), Vt=new Matrix3().set(...vt.data);
  const w=new Matrix3().set(0,-1,0,1,0,0,0,0,1);
  const t=new Vector3(u.data[2],u.data[5],u.data[8]);
  let best;
  for (const twist of [w,w.clone().transpose()]) {
    const r=U.clone().multiply(twist).multiply(Vt);
    if (r.determinant()<0) r.multiplyScalar(-1);
    if(r.elements[0]+r.elements[4]+r.elements[8]<1) continue;
    const direction=t.clone();
    refinePose(cv,consensus,r,direction,focal);
    for (const sign of [1,-1]) {
      const translation=direction.clone().multiplyScalar(sign);
      const points=triangulate(consensus,r,translation,focal);
      if (!best || points.length>best.points.length) best={points,rotation:r,translation};
    }
  }
  return best && best.points.length>=Math.max(MIN_TRACKS,consensus.length*.6) ? best : null;
}

function pyramid(cv, rgba, width, height) {
  const pyr=new cv.pyramid_t(3);
  pyr.allocate(width,height,cv.U8C1_t);
  cv.imgproc.grayscale(rgba,width,height,pyr.data[0]);
  pyr.build(pyr.data[0],true);
  return pyr;
}

// Pick a textured corner per cell to spread observations across the frame.
function corners(image,width,height) {
  const result=[];
  for (let top=8;top<height-14;top+=10) for (let left=8;left<width-14;left+=10) {
    let best=350, corner;
    for (let y=top;y<Math.min(height-5,top+10);y+=2) for(let x=left;x<Math.min(width-5,left+10);x+=2) {
      let xx=0,xy=0,yy=0;
      for(let j=-2;j<=2;j+=2) for(let i=-2;i<=2;i+=2) {
        const k=(y+j)*width+x+i;
        const dx=image[k+1]-image[k-1], dy=image[k+width]-image[k-width];
        xx+=dx*dx; xy+=dx*dy; yy+=dy*dy;
      }
      const score=xx+yy-Math.hypot(xx-yy,2*xy);
      if (score>best) {best=score;corner=[x,y];}
    }
    if(corner) result.push(...corner);
  }
  return new Float32Array(result);
}

// A block ends on the exact frame where the next one begins. Carry tracked
// landmarks in that camera's coordinates to resolve monocular baseline scale.
export class StreetReconstruction {
  constructor() {
    this.section=0;
    this.last=null;
  }

  add(cv,{width,height,depth,buffer},fov=60) {
    const bytes=new Uint8Array(buffer), stride=width*height*4;
    const focal=width/(2*Math.tan(fov*Math.PI/360));
    const ray=(x,y)=>new Vector3((x-width/2)/focal,(y-height/2)/focal,1);
    const frames=Array.from({length:depth},(_,z)=>pyramid(cv,bytes.subarray(z*stride,(z+1)*stride),width,height));
    const chunks=[];
    const solveInterval=(first,end)=>{
      const old=this.last?.landmarks || [];
      const seeds=old.flatMap(pt=>[pt.x,pt.y]);
      const cell=(x,y)=>Math.floor(y/8)*Math.ceil(width/8)+Math.floor(x/8);
      const occupied=new Set(old.map(pt=>cell(pt.x,pt.y)));
      const fresh=corners(frames[first].data[0].data,width,height);
      for(let i=0;i<fresh.length;i+=2) {
        if(!occupied.has(cell(fresh[i],fresh[i+1]))) seeds.push(fresh[i],fresh[i+1]);
      }
      const origin=new Float32Array(seeds), count=origin.length/2;
      const active=new Uint8Array(count).fill(1);
      let previous=origin;
      for(let next=first+1;next<=end && count>=MIN_TRACKS;next++){
        const xy=new Float32Array(origin.length),back=new Float32Array(origin.length);
        const forwardOK=new Uint8Array(count),backOK=new Uint8Array(count);
        cv.optical_flow_lk.track(frames[next-1],frames[next],previous,xy,count,13,25,forwardOK);
        cv.optical_flow_lk.track(frames[next],frames[next-1],xy,back,count,13,25,backOK);
        for(let i=0;i<count;i++){
          const k=i*2;
          if(!forwardOK[i] || !backOK[i] || Math.hypot(previous[k]-back[k],previous[k+1]-back[k+1])>1) active[i]=0;
        }
        previous=xy;
      }
      const tracks=[];
      for(let i=0;i<count;i++){
        if(!active[i]) continue;
        const x=origin[2*i],y=origin[2*i+1];
        tracks.push({a:ray(x,y),b:ray(previous[2*i],previous[2*i+1]),index:i,
          offset:first*stride+4*(Math.round(y)*width+Math.round(x))});
      }
      const pair=reconstructPair(cv,tracks,focal);
      if(!pair){
        if(end-first>=4){
          const mid=Math.floor((first+end)/2);
          solveInterval(first,mid);solveInterval(mid,end);
        } else this.last=null;
        return;
      }
      const typical=median(pair.points.map(pt=>pt.p.z));
      const points=pair.points.filter(pt=>pt.p.z<=typical*5);
      const shared=points.filter(pt=>pt.index<old.length);
      const ratios=shared.map(pt=>old[pt.index].depth/pt.p.z);
      const scale=ratios.length ? median(ratios) : 1;
      const consistent=pt=>Math.abs(old[pt.index].depth/(pt.p.z*scale)-1)<.18;
      const support=shared.filter(consistent);
      const linked=support.length>=Math.max(12,.65*shared.length);
      if(!linked) {this.section++;this.last=null;}
      const camera=this.last?.camera || new Vector3();
      const orientation=this.last?.orientation || new Matrix3();
      const baseline=linked ? scale : 1;
      const positions=[],colors=[],landmarks=[];
      for(const {p,b,offset,index} of points){
        const q=p.clone().applyMatrix3(pair.rotation).add(pair.translation);
        landmarks.push({x:b.x*focal+width/2,y:b.y*focal+height/2,depth:q.z*baseline});
        if(linked && index<old.length && consistent({p,index})) continue;
        const world=p.clone().multiplyScalar(baseline).applyMatrix3(orientation).add(camera);
        positions.push(world.x,world.y,-world.z);
        colors.push(bytes[offset],bytes[offset+1],bytes[offset+2]);
      }
      const nextOrientation=orientation.clone().multiply(pair.rotation.clone().transpose());
      const nextCamera=pair.translation.clone().multiplyScalar(-baseline).applyMatrix3(nextOrientation).add(camera);
      this.last={camera:nextCamera,orientation:nextOrientation,landmarks};
      chunks.push({section:this.section,first,end,positions:new Float32Array(positions),colors:new Uint8Array(colors)});
    };
    solveInterval(0,depth-1);
    return chunks;
  }
}

// Single-block convenience for callers that expect one connected result.
export function reconstructScene(cv,volume,fov) {
  const chunks=new StreetReconstruction().add(cv,volume,fov);
  if(!chunks.length) throw new Error('Could not recover reliable depth.');
  const connected=chunks.filter(c=>c.section===chunks[0].section);
  return {positions:Float32Array.from(connected.flatMap(c=>Array.from(c.positions))),
    colors:Uint8Array.from(connected.flatMap(c=>Array.from(c.colors))),pair:[connected[0].first,connected.at(-1).end]};
}
