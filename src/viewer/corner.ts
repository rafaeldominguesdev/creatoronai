import * as THREE from "three";
import type { ViewHelper } from "three/examples/jsm/helpers/ViewHelper.js";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";

// As bolinhas X, Y e Z do canto são a única coisa desenhada direto na tela. A suavização delas mora numa imagem pequena:
// antes a tela inteira pagava por ela, com quatro vezes a memória e o trabalho.
const SIDE = 128;

export function createCorner(helper: ViewHelper, dom: HTMLElement) {
  const target = new THREE.WebGLRenderTarget(1, 1, { samples: 4 });
  const quad = new FullScreenQuad(
    new THREE.ShaderMaterial({
      uniforms: { image: { value: target.texture } },
      vertexShader: "varying vec2 at; void main() { at = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: `uniform sampler2D image; varying vec2 at;
        void main() {
          vec4 c = texture2D(image, at);
          if (c.a <= 0.0) discard;
          gl_FragColor = vec4(c.rgb / c.a, c.a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  const view = new THREE.Vector4();
  const color = new THREE.Color();
  return (renderer: THREE.WebGLRenderer) => {
    const side = Math.round(SIDE * renderer.getPixelRatio());
    if (target.width !== side) target.setSize(side, side);
    const place = helper.location;
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(color);
    renderer.getViewport(view);
    helper.location = { ...place, left: 0, bottom: 0, top: null };
    renderer.setRenderTarget(target);
    renderer.setClearColor(0, 0);
    renderer.clear();
    helper.render(renderer);
    helper.location = place;
    renderer.setRenderTarget(null);
    renderer.setClearColor(color, alpha);
    renderer.setViewport(dom.offsetWidth - SIDE, 0, SIDE, SIDE);
    quad.render(renderer);
    renderer.setViewport(view);
  };
}
