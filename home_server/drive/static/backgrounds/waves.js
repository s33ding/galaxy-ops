// Waves: a field of points rolling like the sea under a low camera; crests take the accent colour.
export const label = "Ondas";

export function create(THREE, P, opts) {
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(P.BG, 14, 48);
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 200);
  camera.position.set(0, 4, 14);
  camera.lookAt(0, 0, -4);

  const W = opts.light ? 90 : 160, D = opts.light ? 45 : 80, GAP = 0.45;
  const N = W * D, pos = new Float32Array(N * 3);
  for (let i = 0; i < W; i++) for (let j = 0; j < D; j++) {
    const k = (i * D + j) * 3;
    pos[k] = (i - W / 2) * GAP;
    pos[k + 2] = -j * GAP + 8;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, fog: true,
    uniforms: { t: { value: 0 }, low: { value: P.SAGE_DIM.clone() }, high: { value: P.ORANGE.clone() }, px: { value: Math.min(devicePixelRatio, 1.5) },
                ...THREE.UniformsLib.fog },
    vertexShader: `uniform float t; uniform float px; varying float vH;
      #include <fog_pars_vertex>
      void main(){
        vec3 p = position;
        float h = sin(p.x * 0.35 + t * 0.9) * 0.6 + sin(p.z * 0.5 + t * 0.7) * 0.5 + sin((p.x + p.z) * 0.18 + t * 0.4) * 0.8;
        p.y = h; vH = h;
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = px * (2.4 + h) * (22.0 / -mvPosition.z);
        #include <fog_vertex>
      }`,
    fragmentShader: `uniform vec3 low; uniform vec3 high; varying float vH;
      #include <fog_pars_fragment>
      void main(){
        float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard;
        float k = smoothstep(-0.6, 1.6, vH);
        gl_FragColor = vec4(mix(low, high, k), (1.0 - d * d) * (0.45 + 0.55 * k));
        #include <fog_fragment>
      }`,
  });
  scene.add(new THREE.Points(geo, mat));

  return {
    scene, camera,
    update(t, dt, mouse) {
      mat.uniforms.t.value = t;
      camera.position.x += (mouse.x * 5 - camera.position.x) * 0.02;
      camera.position.y += (4 - mouse.y * 2 - camera.position.y) * 0.02;
      camera.lookAt(0, 0, -4);
    },
    retheme(P) { mat.uniforms.low.value.copy(P.SAGE_DIM); mat.uniforms.high.value.copy(P.ORANGE); scene.fog.color.copy(P.BG); },
  };
}
