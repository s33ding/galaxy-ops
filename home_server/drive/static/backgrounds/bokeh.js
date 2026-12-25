// Bokeh: soft out-of-focus lights drifting up in depth, warm and cool tints plus the accent colour.
export const label = "Bokeh";

export function create(THREE, P, opts) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 100);
  camera.position.z = 10;
  const N = opts.light ? 90 : 190, pos = new Float32Array(N * 3), size = new Float32Array(N), seed = new Float32Array(N), col = new Float32Array(N * 3);
  const tints = [new THREE.Color("#ffffff"), new THREE.Color("#ffe3c4"), P.ORANGE.clone(), new THREE.Color("#bfe3ff"), P.SAGE.clone()];
  for (let i = 0; i < N; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 26;
    pos[i * 3 + 1] = (Math.random() - 0.5) * 16;
    pos[i * 3 + 2] = -Math.random() * 14 + 2;
    size[i] = Math.random() < 0.15 ? 60 + Math.random() * 110 : 8 + Math.random() * 26;   // a few big, blurry ones
    seed[i] = Math.random() * 100;
    tints[Math.floor(Math.random() * tints.length)].toArray(col, i * 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("size", new THREE.BufferAttribute(size, 1));
  geo.setAttribute("seed", new THREE.BufferAttribute(seed, 1));
  geo.setAttribute("tint", new THREE.BufferAttribute(col, 3));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { t: { value: 0 }, px: { value: Math.min(devicePixelRatio, 1.5) } },
    vertexShader: `attribute float size; attribute float seed; attribute vec3 tint;
      uniform float t; uniform float px; varying vec3 vC; varying float vA; varying float vSoft;
      void main() {
        vec3 p = position;
        p.y += mod(t * (0.12 + fract(seed) * 0.2) + seed, 16.0) - 8.0;
        p.x += sin(t * 0.25 + seed) * 0.6;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = size * px * (6.0 / -mv.z);
        vC = tint;
        vSoft = clamp(size / 170.0, 0.0, 1.0);
        float edge = smoothstep(8.0, 6.5, abs(p.y));
        vA = (0.22 + 0.12 * sin(t * 0.8 + seed * 7.0)) * edge * (1.0 - vSoft * 0.5);
      }`,
    fragmentShader: `varying vec3 vC; varying float vA; varying float vSoft;
      void main() { float d = length(gl_PointCoord - 0.5) * 2.0; float a = smoothstep(1.0, mix(0.55, 0.0, vSoft), d); if (a <= 0.0) discard; gl_FragColor = vec4(vC, a * vA); }`,
  });
  scene.add(new THREE.Points(geo, mat));
  const cur = { x: 0, y: 0 };
  return {
    scene, camera,
    update(t, dt, mouse) {
      mat.uniforms.t.value = t;
      cur.x += (mouse.x - cur.x) * 0.04;
      cur.y += (mouse.y - cur.y) * 0.04;
      camera.position.x = cur.x * 2.2;
      camera.position.y = -cur.y * 1.4;
      camera.lookAt(0, 0, -6);
    },
  };
}
