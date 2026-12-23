import * as THREE from '../node_modules/three/build/three.module.js';

// Limit only the work needed to choose a camera. Every vertex goes to WebGL.
function framingBox(positions) {
  const count = Math.min(positions.count, 16384);
  const samples = new Float32Array(count);
  const trim = Math.floor(count * .005);
  const box = new THREE.Box3();
  for (let axis = 0; axis < 3; axis++) {
    for (let i = 0; i < count; i++) {
      const index = Math.floor((i + .5) * positions.count / count);
      samples[i] = positions.getComponent(index, axis);
    }
    samples.sort();
    box.min.setComponent(axis, samples[trim]);
    box.max.setComponent(axis, samples[count - 1 - trim]);
  }
  return box;
}

export function createPointCloudViewer(canvas, sizeInput) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setClearColor(0x101219);
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  const scene = new THREE.Scene();
  const pivot = new THREE.Group();
  const key = new THREE.DirectionalLight(0xffffff, 2);
  key.position.set(2, 4, 5);
  scene.add(pivot, key, new THREE.HemisphereLight(0xffffff, 0xc0c5df, 1.6));
  const camera = new THREE.PerspectiveCamera(36);
  const size = new THREE.Vector3();
  let points, mainBox, drag, frame, panX = 0, panY = 0;

  function draw() {
    frame = null;
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!points || !width || !height) return;
    const aspect = width / height;
    const halfHeight = Math.max(size.y, size.x / aspect, .0001) * .55;
    const distance = size.z / 2 + halfHeight / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    camera.position.z = distance;
    camera.near = distance * .0001;
    camera.far = distance + 2 * points.geometry.boundingSphere.radius + 1;
    camera.setViewOffset(width, height, -panX, -panY, width, height);
    renderer.render(scene, camera);
  }
  function redraw() {
    if (!frame) frame = requestAnimationFrame(draw);
  }
  function resize() {
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    redraw();
  }
  new ResizeObserver(resize).observe(canvas);

  function fit(all = false) {
    if (!points) return;
    const box = all ? points.geometry.boundingBox : mainBox;
    box.getCenter(points.position).negate();
    box.getSize(size);
    // A walk extending mostly in depth is easier to see from the side.
    const side = size.z > 2 * size.x && size.z > size.y;
    if (side) [size.x, size.z] = [size.z, size.x];
    pivot.rotation.set(0, side ? Math.PI / 2 : 0, 0);
    camera.zoom = 1;
    panX = panY = 0;
    redraw();
  }
  function clear() {
    if (!points) return;
    pivot.remove(points);
    points.geometry.dispose();
    points.material.dispose();
    renderer.renderLists.dispose();
    points = drag = null;
    canvas.classList.remove('has-cloud');
    renderer.clear();
  }
  function show(geometry) {
    geometry.computeBoundingBox();
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    if (!Number.isFinite(geometry.boundingSphere.radius)) {
      geometry.dispose();
      throw new Error('The point cloud contains invalid coordinates.');
    }
    clear();
    const vertexColors = geometry.hasAttribute('color');
    sizeInput.disabled = Boolean(geometry.index);
    if (geometry.index) {
      if (!geometry.hasAttribute('normal')) geometry.computeVertexNormals();
      const material = new THREE.MeshStandardMaterial({ vertexColors, side: THREE.DoubleSide });
      points = new THREE.Mesh(geometry, material);
    } else {
      const material = new THREE.PointsMaterial({ vertexColors, size: sizeInput.valueAsNumber, sizeAttenuation: false });
      points = new THREE.Points(geometry, material);
    }
    pivot.add(points);
    mainBox = framingBox(geometry.getAttribute('position'));
    canvas.classList.add('has-cloud');
    fit();
    resize();
  }
  sizeInput.oninput = () => {
    if (points?.isPoints) points.material.size = sizeInput.valueAsNumber;
    redraw();
  };
  canvas.oncontextmenu = event => event.preventDefault();
  canvas.onpointerdown = event => {
    if (!points) return;
    canvas.setPointerCapture(event.pointerId);
    drag = event;
  };
  canvas.onpointermove = event => {
    if (drag?.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.clientX, dy = event.clientY - drag.clientY;
    drag = event;
    if (event.shiftKey || event.buttons === 2) {
      panX += dx;
      panY += dy;
    } else {
      pivot.rotation.y += dx * .008;
      pivot.rotation.x += dy * .008;
    }
    redraw();
  };
  canvas.onlostpointercapture = () => { drag = null; };
  canvas.addEventListener('wheel', event => {
    if (!points) return;
    event.preventDefault();
    camera.zoom = THREE.MathUtils.clamp(camera.zoom * Math.exp(-.001 * event.deltaY), .01, 100);
    redraw();
  }, { passive: false });
  canvas.onkeydown = event => {
    if (!points) return;
    switch (event.key) {
      case 'Home': fit(); break;
      case 'ArrowLeft': pivot.rotation.y -= .1; break;
      case 'ArrowRight': pivot.rotation.y += .1; break;
      case 'ArrowUp': pivot.rotation.x -= .1; break;
      case 'ArrowDown': pivot.rotation.x += .1; break;
      default: return;
    }
    event.preventDefault();
    redraw();
  };
  return { show, clear, fit };
}
