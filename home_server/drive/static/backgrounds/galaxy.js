// Galaxy: a slowly turning spiral of stars, hot core in the accent colour, cooler arms, faint dust far away.
export const label = "Galáxia";

export function create(THREE, P, opts) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 200);
  camera.position.set(0, 7, 15);
  camera.lookAt(0, 0, 0);

  const N = opts.light ? 6000 : 16000, ARMS = 3, R = 11;
  const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), size = new Float32Array(N);
  const core = P.ORANGE.clone().lerp(new THREE.Color("#fff2dc"), 0.35), edge = new THREE.Color("#7fb6ff"), c = new THREE.Color();
  for (let i = 0; i < N; i++) {
    const r = Math.pow(Math.random(), 1.6) * R;
    const arm = ((i % ARMS) / ARMS) * Math.PI * 2;
    const spin = r * 0.55;
    const spread = (n) => Math.pow(Math.random(), 3) * (Math.random() < 0.5 ? 1 : -1) * n * (0.25 + r / R);
    pos[i * 3] = Math.cos(arm + spin) * r + spread(1.4);
    pos[i * 3 + 1] = spread(0.5);
    pos[i * 3 + 2] = Math.sin(arm + spin) * r + spread(1.4);
    c.copy(core).lerp(edge, Math.min(1, r / R));
    c.toArray(col, i * 3);
    size[i] = (Math.random() < 0.03 ? 3.2 : 1.3) * (1.2 - r / R * 0.5);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
  geo.setAttribute("size", new THREE.BufferAttribute(size, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
    uniforms: { px: { value: Math.min(devicePixelRatio, 1.5) } },
    vertexShader: `attribute float size; varying vec3 vC; uniform float px;
      void main(){ vC = color; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = size * px * (28.0 / -mv.z); }`,
    fragmentShader: `varying vec3 vC; void main(){ float d = length(gl_PointCoord - 0.5) * 2.0; float a = pow(max(0.0, 1.0 - d), 2.2); gl_FragColor = vec4(vC, a * 0.85); }`,
  });
  const galaxy = new THREE.Points(geo, mat);
  galaxy.rotation.x = 0.25;
  scene.add(galaxy);

  // far dust / background stars
  const M = opts.light ? 600 : 1500, dust = new Float32Array(M * 3);
  for (let i = 0; i < M; i++) {
    const v = new THREE.Vector3().randomDirection().multiplyScalar(40 + Math.random() * 40);
    v.toArray(dust, i * 3);
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute("position", new THREE.BufferAttribute(dust, 3));
  scene.add(new THREE.Points(dustGeo, new THREE.PointsMaterial({ color: P.SAGE, size: 0.15, transparent: true, opacity: 0.55, depthWrite: false })));

  return {
    scene, camera,
    update(t, dt, mouse) {
      galaxy.rotation.y = t * 0.04;
      camera.position.x += (mouse.x * 6 - camera.position.x) * 0.02;
      camera.position.y += (7 - mouse.y * 4 - camera.position.y) * 0.02;
      camera.lookAt(0, 0, 0);
    },
  };
}
