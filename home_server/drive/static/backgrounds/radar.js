// Radar: tilted sage rings and ticks, orange sweep with blips, crosshair, floor grid and drifting embers.
export const label = "Radar";

export function create(THREE, P, opts) {
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(P.BG, 18, 55);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
  camera.position.set(0, 9, 22);
  camera.lookAt(0, 0, 0);
  const { SAGE, SAGE_DIM, ORANGE } = P;

  const radar = new THREE.Group();
  radar.rotation.x = -Math.PI / 2.35;          // tilted disc, like a table display
  scene.add(radar);

  const line = (color, opacity) => new THREE.LineBasicMaterial({ color, transparent: true, opacity });
  const ring = (r, color, opacity, dashed = false) => {
    const pts = [];
    for (let i = 0; i <= 192; i++) { const a = (i / 192) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0)); }
    const g = new THREE.BufferGeometry().setFromPoints(pts);
    const m = dashed ? new THREE.LineDashedMaterial({ color, transparent: true, opacity, dashSize: 0.35, gapSize: 0.3 }) : line(color, opacity);
    const l = new THREE.Line(g, m);
    if (dashed) l.computeLineDistances();
    return l;
  };
  [2, 4, 6, 8].forEach((r, i) => radar.add(ring(r, SAGE, 0.5 - i * 0.07)));
  radar.add(ring(9.6, SAGE, 0.35, true));
  radar.add(ring(11.5, SAGE_DIM, 0.35));
  const ticks = [];
  for (let i = 0; i < 120; i++) {
    const a = (i / 120) * Math.PI * 2, r1 = 10.2, r2 = i % 10 ? 10.5 : 10.9;
    ticks.push(new THREE.Vector3(Math.cos(a) * r1, Math.sin(a) * r1, 0), new THREE.Vector3(Math.cos(a) * r2, Math.sin(a) * r2, 0));
  }
  radar.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(ticks), line(SAGE, 0.45)));
  const cross = [];
  for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; cross.push(new THREE.Vector3(0, 0, 0), new THREE.Vector3(Math.cos(a) * 9.6, Math.sin(a) * 9.6, 0)); }
  radar.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(cross), line(SAGE, 0.12)));
  // orange sweep (fading wedge) + leading edge
  const sweep = new THREE.Group();
  sweep.add(new THREE.Mesh(
    new THREE.CircleGeometry(9.6, 48, 0, 0.75),
    new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      uniforms: { color: { value: ORANGE.clone() } },
      vertexShader: "varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      fragmentShader: "uniform vec3 color; varying vec2 vP; void main(){ float a = atan(vP.y, vP.x); float t = clamp(a / 0.75, 0.0, 1.0); float r = length(vP) / 9.6; gl_FragColor = vec4(color, pow(t, 2.2) * 0.42 * (0.35 + 0.65 * r)); }",
    })
  ));
  sweep.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(Math.cos(0.75) * 9.6, Math.sin(0.75) * 9.6, 0)]), line(ORANGE, 0.95)));
  radar.add(sweep);
  // centre crosshair (orange corners)
  const c = 0.55, k = 0.22, corners = [];
  for (const [sx, sy] of [[1, 1], [-1, 1], [-1, -1], [1, -1]]) {
    corners.push(new THREE.Vector3(sx * c, sy * c, 0), new THREE.Vector3(sx * (c - k), sy * c, 0),
                 new THREE.Vector3(sx * c, sy * c, 0), new THREE.Vector3(sx * c, sy * (c - k), 0));
  }
  radar.add(new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(corners), line(ORANGE, 0.9)));
  // blips that light up when the sweep passes
  const blips = [];
  for (let i = 0; i < 7; i++) {
    const a = Math.random() * Math.PI * 2, r = 2.5 + Math.random() * 6.5;
    const m = new THREE.Mesh(new THREE.CircleGeometry(0.12, 16), new THREE.MeshBasicMaterial({ color: ORANGE, transparent: true, opacity: 0 }));
    m.position.set(Math.cos(a) * r, Math.sin(a) * r, 0.01);
    m.userData.angle = a;
    radar.add(m);
    blips.push(m);
  }
  // floor grid (sage, faint)
  const makeGrid = (P) => {
    const g = new THREE.GridHelper(90, 45, P.SAGE_DIM, P.GRID2);
    g.position.y = -1.2;
    Object.assign(g.material, { transparent: true, opacity: 0.35 });
    return g;
  };
  let grid = makeGrid(P);
  scene.add(grid);
  // embers
  const N = opts.light ? 120 : 260, pos = new Float32Array(N * 3), speed = new Float32Array(N);
  for (let i = 0; i < N; i++) { pos[i * 3] = (Math.random() - 0.5) * 50; pos[i * 3 + 1] = Math.random() * 14 - 2; pos[i * 3 + 2] = (Math.random() - 0.5) * 30; speed[i] = 0.2 + Math.random() * 0.6; }
  const emberGeo = new THREE.BufferGeometry();
  emberGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  scene.add(new THREE.Points(emberGeo, new THREE.PointsMaterial({ color: P.EMBER, size: 0.07, transparent: true, opacity: 0.65, depthWrite: false })));

  const SWEEP_SPEED = 0.35;      // rad/s: one turn every ~18 s
  let cur = P;
  return {
    scene, camera,
    update(t, dt, mouse) {
      sweep.rotation.z = -t * SWEEP_SPEED;
      const lead = ((sweep.rotation.z % (Math.PI * 2)) + Math.PI * 2 + 0.75) % (Math.PI * 2);
      for (const b of blips) {
        const d = (lead - b.userData.angle + Math.PI * 4) % (Math.PI * 2);   // angle behind the sweep edge
        b.material.opacity = d < 2.2 ? 0.9 * (1 - d / 2.2) : 0;
      }
      for (let i = 0; i < N; i++) {
        pos[i * 3 + 1] += speed[i] * dt * 0.6;
        pos[i * 3] += Math.sin(t * 0.3 + i) * dt * 0.08;
        if (pos[i * 3 + 1] > 12) pos[i * 3 + 1] = -2;
      }
      emberGeo.attributes.position.needsUpdate = true;
      radar.rotation.z = t * 0.01;
      camera.position.x += (mouse.x * 4 - camera.position.x) * 0.02;
      camera.position.y += (9 - mouse.y * 3 - camera.position.y) * 0.02;
      camera.lookAt(0, 0, 0);
    },
    retheme(P) {   // swap each colour for the same role in the new theme
      const old = cur;
      cur = P;
      scene.traverse((o) => [].concat(o.material || []).forEach((m) => {
        if (m.uniforms?.color) m.uniforms.color.value.copy(P.ORANGE);
        if (!m.color || o === grid) return;
        const role = Object.keys(old).find((k) => m.color.equals(old[k]));
        if (role) m.color.copy(P[role]);
      }));
      scene.fog.color.copy(P.BG);
      scene.remove(grid); grid.geometry.dispose(); grid.material.dispose();
      scene.add(grid = makeGrid(P));   // vertex colours: rebuild the grid
    },
  };
}
