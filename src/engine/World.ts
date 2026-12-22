// Builds the scene once, then draws any requested moment on demand.
// Construction can be slow (geometry, particles); render(t) must only update uniforms and transforms.
import * as THREE from "three";
import { ORB_R, applyPose, direct } from "./director";
import * as M from "./materials";
import { Post } from "./post";
import { mulberry32 } from "./timeline";

export class World {
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private post: Post;
  private sky = new THREE.Group();
  private skyMat = M.skyMaterial();
  private starMat = M.starMaterial();
  private orbMat = M.orbMaterial();
  private haloMat = M.haloMaterial();
  private discMat = M.discMaterial();
  private halo!: THREE.Mesh;
  private disc!: THREE.Points;

  constructor(canvas: HTMLCanvasElement, width: number, height: number) {
    this.camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 2000);
    this.scene.add(this.sky);
    this.buildSky();
    this.buildOrb();
    this.buildDisc(height);
    this.post = new Post(canvas, width, height, this.scene, this.camera);
  }

  private buildSky() {
    const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 64, 32), this.skyMat);
    sky.renderOrder = -10;
    sky.frustumCulled = false;
    this.sky.add(sky);

    const rnd = mulberry32(3); // seeded: every render places every star in the same spot
    const n = 7000;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const phase = new Float32Array(n);
    const palette = [[0.7, 0.82, 1.0], [1.0, 0.97, 0.92], [1.0, 0.8, 0.6], [0.85, 0.9, 1.0]];
    for (let i = 0; i < n; i++) {
      const z = rnd() * 2 - 1;
      const a = rnd() * Math.PI * 2;
      const s = Math.sqrt(1 - z * z);
      pos.set([s * Math.cos(a) * 400, z * 400, s * Math.sin(a) * 400], i * 3);
      const b = 0.06 + 1.6 * rnd() ** 7;
      const c = palette[Math.floor(rnd() * palette.length)];
      col.set([c[0] * b, c[1] * b, c[2] * b], i * 3);
      size[i] = 1.5 + 2.2 * rnd() ** 4;
      phase[i] = rnd();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
    g.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
    g.setAttribute("aPhase", new THREE.BufferAttribute(phase, 1));
    const stars = new THREE.Points(g, this.starMat);
    stars.frustumCulled = false;
    stars.renderOrder = -5;
    this.sky.add(stars);
  }

  private buildOrb() {
    this.scene.add(new THREE.Mesh(new THREE.IcosahedronGeometry(ORB_R, 48), this.orbMat));
    this.halo = new THREE.Mesh(new THREE.PlaneGeometry(ORB_R * 7, ORB_R * 7), this.haloMat);
    this.halo.renderOrder = 5;
    this.scene.add(this.halo);
  }

  private buildDisc(height: number) {
    const rnd = mulberry32(11);
    const n = 40000;
    const orbit = new Float32Array(n * 4);
    const col = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const warm = [1.0, 0.62, 0.32];
    const cool = [0.35, 0.55, 1.0];
    for (let i = 0; i < n; i++) {
      const r = ORB_R * 1.12 + 4.9 * rnd() ** 1.6;
      const gauss = (rnd() + rnd() + rnd() - 1.5) * 0.06 * r;
      orbit.set([r, rnd() * Math.PI * 2, gauss, 0.9 * r ** -1.5 * (0.9 + 0.2 * rnd())], i * 4);
      const u = Math.min(1, (r - ORB_R * 1.12) / 4.9);
      const b = (0.12 + 0.7 * rnd() ** 3) * Math.min(1, (r - ORB_R * 1.12) / 1.4); // soft inner edge
      for (let c = 0; c < 3; c++) col[i * 3 + c] = (warm[c] * (1 - u) + cool[c] * u) * b;
      size[i] = 0.018 + 0.04 * rnd() ** 6;
    }
    const g = new THREE.BufferGeometry();
    // positions are computed in the vertex shader; this attribute only sets the vertex count
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    g.setAttribute("aOrbit", new THREE.BufferAttribute(orbit, 4));
    g.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
    g.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
    this.disc = new THREE.Points(g, this.discMat);
    this.disc.frustumCulled = false;
    this.discMat.uniforms.uScale.value = height; // point size in world units, independent of resolution
    this.scene.add(this.disc);
  }

  render(t: number, frame: number) {
    const s = direct(t);
    applyPose(this.camera, s.cam);
    this.sky.position.copy(this.camera.position);
    this.skyMat.uniforms.uBright.value = s.sky;
    this.starMat.uniforms.uTime.value = t;

    const o = this.orbMat.uniforms;
    o.uTime.value = t;
    o.uPulse.value = s.orb.pulse;
    o.uGlow.value = s.orb.glow;
    o.uShimmer.value = s.orb.shimmer;
    o.uAmp.value = s.orb.amp;
    (o.uCam.value as THREE.Vector3).copy(this.camera.position);

    this.halo.quaternion.copy(this.camera.quaternion);
    this.haloMat.uniforms.uGlow.value = s.orb.glow;
    this.haloMat.uniforms.uPulse.value = s.orb.pulse;

    const d = this.discMat.uniforms;
    d.uTime.value = t;
    d.uPulse.value = s.orb.pulse;
    d.uBright.value = s.disc.bright;
    d.uShock.value = s.disc.shock;
    this.disc.rotation.set(s.disc.tilt, 0, 0.12);

    this.post.render(s.post, frame);
  }

  dispose() {
    this.post.dispose(this.scene);
  }
}
