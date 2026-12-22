// The renderer and the "film look": HDR scene -> bloom -> grade (ACES, sRGB, chromatic aberration,
// anamorphic flare, vignette, grain, flash, fade). Reusable as is; tune it per film through PostParams.
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";

export type PostParams = {
  bloom: number; // UnrealBloom strength
  exposure: number; // multiplies the HDR scene before tone mapping
  ca: number; // chromatic aberration at the frame edge
  flash: number; // 0..1, blended in display space so 0.1 looks like 10%
  fade: number; // 0..1 fade from black
  vignette: number; // 0..1
  grain: number; // film grain amplitude
  flare: number; // anamorphic streak strength through flarePos
  flarePos: THREE.Vector3; // world-space point the streak goes through (usually the brightest light)
};

export const DEFAULT_POST: Omit<PostParams, "flarePos"> = {
  bloom: 0.5,
  exposure: 1,
  ca: 0.0012,
  flash: 0,
  fade: 1,
  vignette: 0.85,
  grain: 0.018,
  flare: 0,
};

const gradeMaterial = () =>
  new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: null },
      uExposure: { value: 1 },
      uCA: { value: 0.0012 },
      uFlash: { value: 0 },
      uFade: { value: 1 },
      uGrain: { value: 0.018 },
      uFrame: { value: 0 },
      uVignette: { value: 0.85 },
      uAspect: { value: 16 / 9 },
      uRes: { value: new THREE.Vector2(1920, 1080) },
      uFlarePos: { value: new THREE.Vector2(0.5, 0.5) },
      uFlare: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform float uExposure, uCA, uFlash, uFade, uGrain, uFrame, uVignette, uAspect, uFlare;
      uniform vec2 uFlarePos, uRes;
      varying vec2 vUv;
      float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
      vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
      vec3 toSRGB(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
      void main() {
        vec2 cc = vUv - 0.5;
        vec2 off = cc * uCA * (0.4 + dot(cc, cc) * 2.5);
        vec3 col = vec3(texture2D(tDiffuse, vUv - off).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv + off).b);
        vec2 sp = (vUv - uFlarePos) * vec2(uAspect, 1.0);
        col += uFlare * (vec3(0.4, 0.6, 1.0) * exp(-abs(sp.y) * 220.0) * exp(-abs(sp.x) * 2.5) * 0.6);
        col = aces(col * uExposure * (1.0 + 2.0 * uFlash));
        col *= mix(1.0, smoothstep(1.0, 0.25, length(cc * vec2(uAspect * 0.72, 1.0))), uVignette);
        col = toSRGB(col);
        // the flash is mixed in display space: mixing in linear light turns a 5% flash into a grey haze
        col = mix(col, vec3(1.0, 0.985, 0.96), clamp(uFlash, 0.0, 1.0));
        col += (hash12(vUv * uRes + uFrame * 17.31) - 0.5) * uGrain;
        gl_FragColor = vec4(col * uFade, 1.0);
      }`,
  });

/** Owns the WebGL renderer and the post chain. A World builds its scene and hands it here. */
export class Post {
  readonly renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private grade: ShaderPass;
  private tmp = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement, private width: number, private height: number, scene: THREE.Scene, private camera: THREE.Camera) {
    // preserveDrawingBuffer lets Remotion read the canvas after the frame is drawn
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, preserveDrawingBuffer: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    // the grade does tone mapping and sRGB itself, so the scene stays linear HDR until the last pass
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.debug.onShaderError = (gl, program, vs, fs) => {
      const logs = [gl.getProgramInfoLog(program), gl.getShaderInfoLog(vs), gl.getShaderInfoLog(fs)].filter(Boolean).join("\n");
      throw new Error(`Shader compile failed:\n${logs}`);
    };

    // half-float target with 4x MSAA: HDR highlights survive until bloom, edges stay clean
    const target = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.setPixelRatio(1);
    this.composer.setSize(width, height);
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(width, height), DEFAULT_POST.bloom, 0.45, 1.0);
    this.composer.addPass(this.bloom);
    this.grade = new ShaderPass(gradeMaterial());
    this.composer.addPass(this.grade);
    (this.grade.uniforms.uRes.value as THREE.Vector2).set(width, height);
    this.grade.uniforms.uAspect.value = width / height;
  }

  render(p: PostParams, frame: number) {
    this.bloom.strength = p.bloom;
    const g = this.grade.uniforms;
    g.uExposure.value = p.exposure;
    g.uCA.value = p.ca;
    g.uFlash.value = p.flash;
    g.uFade.value = p.fade;
    g.uVignette.value = p.vignette;
    g.uGrain.value = p.grain;
    g.uFrame.value = frame;
    const s = this.tmp.copy(p.flarePos).project(this.camera);
    (g.uFlarePos.value as THREE.Vector2).set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5);
    g.uFlare.value = s.z < 1 ? p.flare : 0; // no streak from a light behind the camera
    this.composer.render();
  }

  dispose(scene: THREE.Scene) {
    this.composer.dispose();
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose();
      const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
      mats.forEach((x) => x.dispose());
    });
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
