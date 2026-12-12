import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { N8AOPass } from 'n8ao';

/** Vignette and fine film grain, applied after tone mapping. */
const FILM = {
  uniforms: { tDiffuse: { value: null }, time: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float time; varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + time) * 43758.5453); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      float d = distance(vUv, vec2(0.5));
      c.rgb *= smoothstep(0.95, 0.35, d) * 0.35 + 0.65;
      c.rgb += (hash(vUv * 1000.0) - 0.5) * 0.018;
      gl_FragColor = c;
    }`,
};

/** Intel, Mali and Adreno GPUs, read from the unmasked renderer string when the browser exposes it. */
function isIntegratedGpu(renderer: THREE.WebGLRenderer): boolean {
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  return /intel|uhd|iris|mali|adreno/i.test(name);
}

/** AO, bloom, tone-mapping output and film grain, with quality that adapts to the GPU. */
export class PostFx {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.Camera;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private film: ShaderPass;
  private ao: N8AOPass | null = null;
  private frameTimes: number[] = [];
  private lastFrame = 0;

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.composer = new EffectComposer(renderer);
    // Integrated and mobile GPUs ran this at 6-9 fps before adaptQuality caught up, so they
    // start with AO and bloom off. Everything else starts high and adapts down if needed.
    const low = isIntegratedGpu(renderer);
    if (low) this.composer.addPass(new RenderPass(scene, camera));
    else {
      // N8AO renders the scene plus screen-space ambient occlusion: contact shadows under
      // robots and pods, darker aisles between racks. This is most of the "real" look.
      const ao = new N8AOPass(scene, camera, 1, 1);
      ao.configuration.aoRadius = 1.6;
      ao.configuration.distanceFalloff = 0.6;
      ao.configuration.intensity = 3.2;
      ao.configuration.gammaCorrection = false; // OutputPass does it
      ao.configuration.halfRes = true;
      ao.setQualityMode('Low');
      this.ao = ao;
      this.composer.addPass(ao);
    }
    // High threshold: only the emissive bits (status LEDs, station pads, path) glow.
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.45, 0.4, 0.95);
    this.bloom.enabled = !low;
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.film = new ShaderPass(FILM);
    this.composer.addPass(this.film);
  }

  setSize(width: number, height: number): void {
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(width, height);
  }

  render(now: number): void {
    this.film.uniforms.time.value = (now / 1000) % 100; // moving grain, like film
    this.adaptQuality(now);
    this.composer.render();
  }

  /**
   * Weak GPUs: if the last ~2 s averaged under 30 fps, drop the expensive passes one at a
   * time (AO, then bloom, then shadows). Never turns them back on within a session.
   */
  private adaptQuality(now: number): void {
    if (this.lastFrame) this.frameTimes.push(now - this.lastFrame);
    this.lastFrame = now;
    if (this.frameTimes.length < 45) return;
    const mean = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
    this.frameTimes = [];
    if (mean < 33) return;
    if (this.ao) {
      // N8AOPass also draws the scene, so swap a plain RenderPass in for it.
      this.composer.removePass(this.ao);
      this.ao.dispose();
      this.ao = null;
      this.composer.insertPass(new RenderPass(this.scene, this.camera), 0);
    }
    else if (this.bloom.enabled) this.bloom.enabled = false;
    else if (this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.enabled = false;
      this.scene.traverse((o) => {
        if (o instanceof THREE.Mesh) (o.material as THREE.Material).needsUpdate = true;
      });
    }
  }
}
