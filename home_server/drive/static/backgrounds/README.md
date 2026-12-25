# Background animations (three.js)

One file per animation. The file name is its id (`radar.js` -> `radar`, letters, digits and `-` only).
Config -> "Fundo da tela inicial" lists every file here; the login screen always uses `radar`.

Add one: copy a file, change `label` and the scene, then run `setup_drive.sh` on the phone
(the Drive serves the copy that setup puts in `~/.local/share/drive/static`, never this folder directly).

```js
export const label = "Nome no menu";
// THREE: the three.js module. P: theme colours (THREE.Color): BG, SAGE, SAGE_DIM, GRID2, ORANGE, EMBER.
// opts.light: true on phones / weak devices: use fewer objects.
export function create(THREE, P, opts) {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
  return {
    scene, camera,
    update(t, dt, mouse) {},   // every frame; t, dt in seconds; mouse.x / mouse.y from -0.5 to 0.5
    retheme(P) {},             // optional: the theme changed
  };
}
```
The host (`../bg.js`) owns the renderer, the loop, resizing and cleanup, and clears the screen with `P.BG`.
