/**
 * main.js — application bootstrap and orchestrator.
 *
 * Responsibilities:
 *  - Size the fixed 9:16 portrait stage and keep the renderer in sync.
 *  - Build the static table and the bloom composer.
 *  - Own the frame loop and the real-time / scaled-time split.
 *  - Own world-space FX: particle pool, shockwave rings, zaps, floating text.
 *  - Resolve combat rules: chain multipliers, the damage model, boon dispatch,
 *    and every feedback beat (hit-stop, shake, audio, text).
 *  - Drive the run state machine: playing → cleared → modal → next room.
 *
 * PhysicsSystem detects collisions and hands them here through `game.on.*`;
 * this file decides what they *mean*. Systems never talk to each other
 * directly — everything moves through the shared `game` context.
 */

import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

import {
  ARENA,
  PALETTE,
  RENDER,
  TIME,
  TRAJECTORY,
  SHOT,
  FOCUS,
  PLAYER,
  PHYSICS,
  CHAIN,
  ENEMY,
  FEEL,
  INPUT,
  BOONS,
  INJECTOR,
  RULES,
  TABLE,
  TUTORIAL,
  PROGRESSION,
  LAYER,
  MOMENTS, BALL_NUMERALS, SCORE_FEED, TEACH } from './config.js';
import { Engine } from './core/Engine.js';
import { InputManager } from './core/InputManager.js';
import { AudioManager } from './core/AudioManager.js';
import { Player, PLAYER_STATE } from './entities/Player.js';
import { PhysicsSystem, carryDistance, speedAfterDistance } from './systems/PhysicsSystem.js';
import { BoonSystem } from './systems/BoonSystem.js';
import { RoomManager, TABLES } from './systems/RoomManager.js';
import { Achievements, ACHIEVEMENTS } from './systems/Achievements.js';
import { Rules } from './systems/Rules.js';
import { KICKBACK_SPEED, pocketSlots } from './systems/Table.js';
import { HUD, HOLD } from './ui/HUD.js';
import { ScoreFeed } from './ui/ScoreFeed.js';
import { Moments } from './ui/Moments.js';
import { Juice } from './ui/Juice.js';
import { Polish, POLISH_OPTIONS } from './ui/Polish.js';
import { ShotTray } from './ui/ShotTray.js';
import { rollShelf, applyUpgrade, removeUpgrade, UPGRADES } from './systems/Upgrades.js';
import { BoonModal } from './ui/BoonModal.js';
import { ENEMY_STATE } from './entities/Enemy.js';
import { analytics } from './analytics/Analytics.js'; // analytics
import { Tutorial } from './systems/Tutorial.js';

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

/* ------------------------------------------------------------------ *
 * Stage sizing — a hard 9:16 portrait box, centered in the viewport.
 * ------------------------------------------------------------------ */

const stage = document.getElementById('stage');
const canvas = document.getElementById('stage-canvas');
const uiLayer = document.getElementById('ui-layer');
const bootVeil = document.getElementById('boot-veil');

/** Screen pixels at the top of the stage that the table is not drawn in. */
let bandReserve = 0;
let bandReserveTarget = 0;
/** Where the current easing started, and how far through it is. */
let bandReserveFrom = 0;
let bandReserveT = 1;
const BAND_RESERVE_TIME = 0.55;

function layoutStage() {
  const vw = window.innerWidth;
  const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  // THE STAGE IS THE ARENA PLUS WHATEVER IS RESERVED ABOVE IT. The arena keeps
  // its aspect and fits the height that is left; the strip is added back on so
  // the framed box still reaches the bottom of the screen. See setBandReserve.
  //
  // Sized to the TARGET rather than to the value currently easing toward it,
  // so the canvas and its post-processing targets are reallocated once per
  // change instead of once per frame of the animation. Taking the strip is
  // instant, so nothing is ever drawn into a stage that is too small for it;
  // giving it back is animated, and there the arena simply grows into a box
  // that is already the right size.
  const reserve = Math.min(Math.max(0, bandReserveTarget), vh * 0.42);
  let h = Math.max(120, vh - reserve);
  let w = h * ARENA.aspect;
  if (w > vw) {
    w = vw;
    h = w / ARENA.aspect;
  }
  const width = Math.round(w);
  const height = Math.round(h + reserve);
  stage.style.width = `${width}px`;
  stage.style.height = `${height}px`;
  return { width, height };
}

/* ------------------------------------------------------------------ *
 * Renderer / scene / camera
 * ------------------------------------------------------------------ */

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: false,
  powerPreference: 'high-performance'
});
renderer.setClearColor(PALETTE.obsidian, 1);
renderer.toneMapping = THREE.NoToneMapping;

const scene = new THREE.Scene();
scene.background = new THREE.Color(PALETTE.obsidian);

const viewHeight = RENDER.viewHeight;
const viewWidth = viewHeight * ARENA.aspect;
const camera = new THREE.OrthographicCamera(
  -viewWidth / 2,
  viewWidth / 2,
  viewHeight / 2,
  -viewHeight / 2,
  0.1,
  400
);
// Top-down: +X is screen-right, -Z is screen-up.
camera.position.set(0, RENDER.cameraHeight, 0);
camera.up.set(0, 0, -1);
camera.lookAt(0, 0, 0);
scene.add(camera);

/* ------------------------------------------------------------------ *
 * Post-processing
 * ------------------------------------------------------------------ */

function bloomAllowed() {
  if (!RENDER.bloom.enabled) return false;
  const cores = navigator.hardwareConcurrency || 4;
  return cores >= RENDER.bloom.minHardwareConcurrency;
}

let composer = null;

/**
 * ADAPTIVE QUALITY (polish plan F2; RENDER.adaptive). `tier` 0 is everything
 * on, 1 is the lower pixel ratio, 2 is that with the bloom off. `ms` is the
 * rolling average of real frame time. Automated browsers (the tools, the
 * captures) never adapt, so what they measure and record stays the full look;
 * `?adapt` in the address turns it on there too, and `?fps` shows the readout.
 */
const quality = { tier: 0, ms: 1000 / 60, over: 0, auto: typeof navigator !== 'undefined' && (!navigator.webdriver || /[?&]adapt\b/.test(location.search)) };
if (typeof window !== 'undefined') window.__quality = quality;

function buildComposer(width, height) {
  if (!bloomAllowed()) return;
  // THE COMPOSER GETS AN EXPLICITLY LINEAR TARGET.
  //
  // EffectComposer's default render target inherits the renderer's output
  // color space, which is sRGB. RenderPass then writes sRGB-encoded values
  // into it and OutputPass encodes them a second time on the way to the
  // screen. A double encode lifts every mid-tone toward white, which is why
  // the balls measured as four near-identical grays — #afacaf, #a2a9b7,
  // #a2aabe, #a2aaaf, a worst-case separation of dE 3.3 — while their source
  // colors were 32 apart. Darks survive it and very bright saturated colors
  // clip and survive it, so the cue ball and the felt looked fine and only the
  // mid-tones, which is every ball, were destroyed.
  //
  // The passes want linear light in and OutputPass wants to be the only thing
  // that encodes. Measured with tools/check-palette.mjs, which samples the
  // real framebuffer.
  const target = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    colorSpace: THREE.LinearSRGBColorSpace
  });
  composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    RENDER.bloom.strength,
    RENDER.bloom.radius,
    RENDER.bloom.threshold
  );
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());
  // Exposed for tools/check-palette.mjs, which measures the colors the player
  // actually sees. Bloom is part of that answer — it was the whole answer, the
  // first time this was measured — so the check has to be able to reach it.
  if (typeof window !== 'undefined') {
    window.__bloom = bloomPass;
    window.__composer = composer;
    window.__renderer = renderer;
    window.__THREE = THREE;
  }
}

/* ------------------------------------------------------------------ *
 * Static table geometry
 * ------------------------------------------------------------------ */

/**
 * The table, as architecture.
 *
 * Pockets are not drawn on the felt — they are cut into it. The frame is one
 * continuous band that SWELLS into a full circle at each pocket, and the
 * cushions BREAK, their ends splaying open into the mouth, exactly as a real
 * table's jaws do. All of it is static: identical in every room, built once,
 * and drawn only in the table's own materials so it can never compete with a
 * mint pick-up or a red hazard for the player's glance.
 *
 * The drawn mouth is deliberately wider than the capture radius the physics
 * uses. A ball that looks like it is going in, goes in — the visual promise
 * has to be more generous than the rule, never less.
 */
/**
 * Live handles on each pocket's "called" ring, so a mission or a lesson can
 * point at one. Brightness is the only channel a pocket has.
 */
const calledRings = [];

/**
 * Light the pockets the board is about — one, several, or none.
 *
 * A shot that ends in two different pockets has two goals, and pointing at
 * only one of them describes half a plan. Accepts a slot id, an array of them,
 * or null.
 */
let calledSlots = [];
function callPocket(slots) {
  calledSlots = slots == null ? [] : Array.isArray(slots) ? slots.filter(Boolean) : [slots];
  for (const entry of calledRings) {
    const on = calledSlots.includes(entry.slot);
    entry.material.opacity = on ? 1 : 0;
    entry.halo.opacity = on ? 0.22 : 0;
  }
}

/**
 * CELEBRATIONS STACK.
 *
 * A pot is rarely one thing that happened. It can be a pot AND a bank AND a
 * green AND a ball that touched two others, and each of those is a separate
 * rung of the multiplier the player earned separately. Firing them as one
 * number collapses four decisions into a single "+2,400" and throws away every
 * bit of feedback about WHICH of them paid.
 *
 * So they arrive as beats, a quarter-second apart, each with its own note a
 * step higher than the last. The run climbs, and the player hears their own
 * plan being counted back to them.
 */
const beats = [];

/** @param {Array<{at:number, run:() => void}>} steps seconds from now */
function celebrate(steps) {
  for (const step of steps) beats.push({ t: step.at, run: step.run });
}

function pumpCelebrations(rawDt) {
  for (let i = beats.length - 1; i >= 0; i--) {
    const beat = beats[i];
    beat.t -= rawDt;
    if (beat.t > 0) continue;
    beats.splice(i, 1);
    beat.run();
  }
}

/**
 * The called pocket breathes. Six identical mouths is exactly the point of the
 * architecture, so the one being pointed at has to move to be found — a static
 * brightness step reads as a lighting accident at this scale.
 */
function pulseCalledPocket(rawDt) {
  if (!calledSlots.length) return;
  calledPulse += rawDt * 3.4;
  const wave = Math.sin(calledPulse);
  const glow = 0.72 + wave * 0.28;
  for (const entry of calledRings) {
    if (!calledSlots.includes(entry.slot)) continue;
    entry.material.opacity = glow;
    entry.halo.opacity = 0.2 + wave * 0.14;
  }
}
let calledPulse = 0;

/**
 * THE GRID, which answers.
 *
 * Hair lines at one ball and a half, every third one a shade brighter, built
 * from short segments so a ripple can bend them. Up to eight impulses at a
 * time (a pot, a slam, a hard strike) push the lines out from where they
 * happened and light the wavefront as it passes: Geometry Wars' spring grid,
 * done as a shader so it costs the phone nothing between impulses.
 */
const GRID = { minor: 1.5, majorEvery: 3, seg: 0.5, impulses: 8 };
const gridUniforms = {
  uTime: { value: 0 },
  uImp: { value: Array.from({ length: GRID.impulses }, () => new THREE.Vector4(0, 0, -99, 0)) },
  uMinor: { value: new THREE.Color(PALETTE.feltLine) },
  uMajor: { value: new THREE.Color(PALETTE.gridMajor) },
  uLit: { value: new THREE.Color(PALETTE.gridLit) }
};
let gridNext = 0;

function buildGrid() {
  const pos = [];
  const major = [];
  const line = (ax, az, bx, bz, isMajor) => {
    const len = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(len / GRID.seg));
    for (let i = 0; i < n; i++) {
      const t0 = i / n;
      const t1 = (i + 1) / n;
      pos.push(ax + (bx - ax) * t0, 0.01, az + (bz - az) * t0, ax + (bx - ax) * t1, 0.01, az + (bz - az) * t1);
      major.push(isMajor ? 1 : 0, isMajor ? 1 : 0);
    }
  };
  const cols = Math.round(ARENA.width / GRID.minor);
  const rows = Math.round(ARENA.height / GRID.minor);
  for (let i = 1; i < cols; i++) {
    const x = -ARENA.halfW + (ARENA.width * i) / cols;
    line(x, -ARENA.halfH, x, ARENA.halfH, i % GRID.majorEvery === 0);
  }
  for (let j = 1; j < rows; j++) {
    const z = -ARENA.halfH + (ARENA.height * j) / rows;
    line(-ARENA.halfW, z, ARENA.halfW, z, j % GRID.majorEvery === 0);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('major', new THREE.Float32BufferAttribute(major, 1));
  const mat = new THREE.ShaderMaterial({
    uniforms: gridUniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      uniform float uTime;
      uniform vec4 uImp[${GRID.impulses}];
      attribute float major;
      varying float vMajor;
      varying float vLit;
      void main() {
        vec3 p = position;
        float lit = 0.0;
        for (int i = 0; i < ${GRID.impulses}; i++) {
          vec4 im = uImp[i];
          float age = uTime - im.z;
          if (age < 0.0 || age > 1.6 || im.w <= 0.0) continue;
          vec2 d = p.xz - im.xy;
          float r = length(d) + 1e-4;
          float front = age * 14.0;
          float band = exp(-abs(r - front) * 0.7);
          float fade = exp(-2.4 * age) * im.w;
          float wave = sin((r - front) * 1.6) * band * fade;
          p.xz += (d / r) * wave * 0.32;
          lit += band * fade;
        }
        vMajor = major;
        vLit = clamp(lit, 0.0, 1.0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uMinor;
      uniform vec3 uMajor;
      uniform vec3 uLit;
      varying float vMajor;
      varying float vLit;
      void main() {
        vec3 base = mix(uMinor, uMajor, vMajor);
        gl_FragColor = vec4(mix(base, uLit * 2.2, vLit), mix(0.85, 1.0, vLit));
        #include <colorspace_fragment>
      }`
  });
  const lines = new THREE.LineSegments(geo, mat);
  lines.frustumCulled = false;
  return lines;
}

/**
 * THE GRID GOES ON PAST THE TABLE, fainter: the margins the bands open up are
 * the same floor of light, not a letterbox.
 */
function buildVoidGrid() {
  const pos = [];
  const step = GRID.minor * GRID.majorEvery;
  const R = 40;
  for (let x = -R; x <= R; x += step) pos.push(x, -0.1, -R, x, -0.1, R);
  for (let z = -R; z <= R; z += step) pos.push(-R, -0.1, z, R, -0.1, z);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: PALETTE.feltLine, transparent: true, opacity: 0.45 }));
  lines.frustumCulled = false;
  lines.renderOrder = -1;
  return lines;
}

/** Send a ripple through the grid from (x, z). Strength 0..1. */
function gridPulse(x, z, strength = 1) {
  const slot = gridUniforms.uImp.value[gridNext];
  gridNext = (gridNext + 1) % GRID.impulses;
  slot.set(x, z, gridUniforms.uTime.value, strength);
}

function buildTable(target) {
  const table = new THREE.Group();
  table.name = 'table';

  // THE FLOOR. Not cloth: a black bed, a shade lighter in the middle, lit by
  // nothing. Light belongs to the things on it.
  const floorTex = (() => {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 456;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(128, 228, 20, 128, 228, 300);
    const hex = (v) => `#${v.toString(16).padStart(6, '0')}`;
    grad.addColorStop(0, hex(PALETTE.felt));
    grad.addColorStop(1, hex(PALETTE.feltDeep));
    g.fillStyle = grad;
    g.fillRect(0, 0, c.width, c.height);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  })();
  const felt = new THREE.Mesh(
    new THREE.PlaneGeometry(ARENA.width, ARENA.height),
    new THREE.MeshBasicMaterial({ map: floorTex })
  );
  felt.rotation.x = -Math.PI / 2;
  felt.position.y = -0.02;
  table.add(felt);

  const vignette = new THREE.Mesh(
    new THREE.PlaneGeometry(ARENA.width * 1.02, ARENA.height * 1.02),
    new THREE.MeshBasicMaterial({ color: PALETTE.feltDeep })
  );
  vignette.rotation.x = -Math.PI / 2;
  vignette.position.y = -0.06;
  table.add(vignette);

  table.add(buildGrid());
  table.add(buildVoidGrid());
  const slots = pocketSlots();
  const frameT = ARENA.railThickness * 2.1;
  const cushT = ARENA.railThickness;

  /* -- the frame: one continuous band, swelling at every pocket ------- */
  const frameMat = new THREE.MeshStandardMaterial({
    color: PALETTE.frame,
    roughness: 0.65,
    metalness: 0.3,
    emissive: new THREE.Color(PALETTE.lip),
    emissiveIntensity: 0.12
  });
  const frameSpecs = [
    { w: ARENA.width + frameT * 2, d: frameT, x: 0, z: -ARENA.halfH - frameT / 2 },
    { w: ARENA.width + frameT * 2, d: frameT, x: 0, z: ARENA.halfH + frameT / 2 },
    { w: frameT, d: ARENA.height, x: -ARENA.halfW - frameT / 2, z: 0 },
    { w: frameT, d: ARENA.height, x: ARENA.halfW + frameT / 2, z: 0 }
  ];
  for (const spec of frameSpecs) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(spec.w, 0.5, spec.d), frameMat);
    band.position.set(spec.x, 0.2, spec.z);
    table.add(band);
  }

  /* -- cushions: broken runs whose ends splay into the mouths --------- */
  const cushMat = new THREE.MeshStandardMaterial({
    color: PALETTE.cushion,
    roughness: 0.5,
    metalness: 0.25,
    emissive: new THREE.Color(PALETTE.lip),
    emissiveIntensity: 0.45
  });
  // RAILS ARE EDGES OF LIGHT: every cushion is outlined in lit structure.
  const railEdgeMat = new THREE.LineBasicMaterial({ color: PALETTE.railGlow, transparent: true, opacity: 0.95 });

  /**
   * A cushion run as an extruded trapezoid. `quad` is four world-space
   * (x, z) corners; the outer pair are longer than the inner pair, which is
   * what makes the end flare open toward the pocket.
   */
  const cushion = (quad, height = 0.72) => {
    const shape = new THREE.Shape();
    shape.moveTo(quad[0][0], -quad[0][1]);
    for (let i = 1; i < quad.length; i++) shape.lineTo(quad[i][0], -quad[i][1]);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
    geo.rotateX(-Math.PI / 2);
    return new THREE.Mesh(geo, cushMat);
  };

  const mouth = (slot) => (slot.radius ?? TABLE.pocket.radius) * TABLE.pocket.mouthScale;
  const jawOf = (slot) => mouth(slot) * TABLE.pocket.jaw;
  const [tl, tr, ml, mr, bl, br] = slots;
  const gapX = (a) => mouth(a) + jawOf(a);
  const W = ARENA.halfW;
  const H = ARENA.halfH;

  // Long rails (left and right) are interrupted by the side pockets, so each
  // becomes two runs; the short rails are one run each.
  const runs = [
    // top
    [[tl.x + gapX(tl), -H], [tr.x - gapX(tr), -H], [tr.x - gapX(tr) - jawOf(tr), -H + cushT], [tl.x + gapX(tl) + jawOf(tl), -H + cushT]],
    // bottom
    [[bl.x + gapX(bl), H], [bl.x + gapX(bl) + jawOf(bl), H - cushT], [br.x - gapX(br) - jawOf(br), H - cushT], [br.x - gapX(br), H]],
    // left, above and below the side pocket
    [[-W, -H + gapX(tl)], [-W + cushT, -H + gapX(tl) + jawOf(tl)], [-W + cushT, ml.z - gapX(ml) - jawOf(ml)], [-W, ml.z - gapX(ml)]],
    [[-W, ml.z + gapX(ml)], [-W + cushT, ml.z + gapX(ml) + jawOf(ml)], [-W + cushT, H - gapX(bl) - jawOf(bl)], [-W, H - gapX(bl)]],
    // right, likewise
    [[W, -H + gapX(tr)], [W, mr.z - gapX(mr)], [W - cushT, mr.z - gapX(mr) - jawOf(mr)], [W - cushT, -H + gapX(tr) + jawOf(tr)]],
    [[W, mr.z + gapX(mr)], [W, H - gapX(br)], [W - cushT, H - gapX(br) - jawOf(br)], [W - cushT, mr.z + gapX(mr) + jawOf(mr)]]
  ];
  for (const quad of runs) {
    const run = cushion(quad);
    table.add(run);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(run.geometry, 30), railEdgeMat);
    edges.position.y = 0.01;
    table.add(edges);
  }

  /* -- the pockets themselves ----------------------------------------- *
   *
   * ONE ARC, ONE ORIENTATION, SIX POCKETS.
   *
   * Drawn as a full circle these were being cropped by whatever happened to
   * sit over them — a corner pocket overlapped two frame bands, a side pocket
   * one — so every mouth had a different bite taken out of it and none of it
   * meant anything. The arc is authored now: 300 degrees, with the 60-degree
   * gap always facing the middle of the table. That is the throat the ball
   * comes in through, so the opening points at where the ball comes from, and
   * every pocket reads identically wherever it sits.
   *
   * The whole assembly is lifted above the cushions so nothing can crop it.
   * The camera looks straight down, so height is only draw order; the inset
   * read comes from the void and the arc, not from depth.
   */
  const lip = new THREE.Color(PALETTE.lip);
  // A pocket's mouth is lit structure: it must pull the eye, and must never
  // be brighter than the cue ball.
  const bright = new THREE.Color(PALETTE.pocketRing);
  const GAP = Math.PI / 3;           // 60 degrees of opening
  const SWEEP = Math.PI * 2 - GAP;   // 300 degrees of rim

  for (const slot of slots) {
    const m = mouth(slot);

    // The gap faces the center of the table. atan2 is taken in the same frame
    // RingGeometry uses (theta from +x, counter-clockwise in XY before the
    // -90° rotation puts it flat), which is why z is negated here.
    const toCentre = Math.atan2(-(0 - slot.z), 0 - slot.x);
    const start = toCentre + GAP / 2;

    const swell = new THREE.Mesh(
      new THREE.CircleGeometry(m + frameT * TABLE.pocket.swell, 44),
      frameMat
    );
    swell.rotation.x = -Math.PI / 2;
    swell.position.set(slot.x, 0.78, slot.z);
    table.add(swell);

    // The void. Absence reads faster than any color.
    const hole = new THREE.Mesh(
      new THREE.CircleGeometry(m, 40),
      new THREE.MeshBasicMaterial({ color: PALETTE.void })
    );
    hole.rotation.x = -Math.PI / 2;
    hole.position.set(slot.x, 0.82, slot.z);
    table.add(hole);

    const halo = new THREE.Mesh(
      new THREE.RingGeometry(m * 1.02, m * 1.44, 44, 1, start, SWEEP),
      new THREE.MeshBasicMaterial({
        color: lip,
        transparent: true,
        opacity: 0.24,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      })
    );
    halo.rotation.x = -Math.PI / 2;
    halo.position.set(slot.x, 0.84, slot.z);
    table.add(halo);

    // The lit mouth, in the pale end of the table's own teal: a pocket has to
    // pull the eye, and the frame it sits in is deliberately dark.
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(m * 0.95, m * 1.05, 48, 1, start, SWEEP),
      new THREE.MeshBasicMaterial({
        color: bright,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(slot.x, 0.86, slot.z);
    table.add(ring);

    // The called state: the mission names this pocket. Brightness and nothing
    // else — no hue, because hue belongs to the felt objects.
    const called = new THREE.Mesh(
      new THREE.RingGeometry(m * 0.86, m * 1.2, 48, 1, start, SWEEP),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(PALETTE.bone),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      })
    );
    called.rotation.x = -Math.PI / 2;
    called.position.set(slot.x, 0.88, slot.z);
    table.add(called);

    // A soft outer bloom on the same arc. The rim alone reads at the pocket
    // but not from the far end of the table, which is exactly where the player
    // is looking from when they need to know which one is being pointed at.
    const callHalo = new THREE.Mesh(
      new THREE.RingGeometry(m * 1.15, m * 1.75, 48, 1, start, SWEEP),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(PALETTE.bone),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide
      })
    );
    callHalo.rotation.x = -Math.PI / 2;
    callHalo.position.set(slot.x, 0.84, slot.z);
    table.add(callHalo);

    calledRings.push({
      slot: slot.slot,
      x: slot.x,
      z: slot.z,
      material: called.material,
      halo: callHalo.material
    });
  }

  target.add(table);
  return table;
}

function buildLights(target) {
  // Deliberately dim: the felt should sit well below the bloom threshold so
  // only emissive objects glow. Everything readable is emissive, not lit.
  target.add(new THREE.AmbientLight(0x22414d, 0.85));
  const key = new THREE.DirectionalLight(0xbfefff, 0.8);
  key.position.set(6, 24, -10);
  target.add(key);
  const rimA = new THREE.PointLight(PALETTE.player, 12, 34, 2);
  rimA.position.set(-7, 9, 12);
  target.add(rimA);
  const rimB = new THREE.PointLight(PALETTE.solid, 9, 34, 2);
  rimB.position.set(7, 9, -12);
  target.add(rimB);
}

buildLights(scene);
buildTable(scene);

/* ------------------------------------------------------------------ *
 * FX — particle pool, shockwave rings, zaps, floating text
 * ------------------------------------------------------------------ */

function createFX() {
  const max = FEEL.particles.max;
  const positions = new Float32Array(max * 3);
  const colors = new Float32Array(max * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const points = new THREE.Points(
    geo,
    new THREE.PointsMaterial({
      size: 0.26,
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true
    })
  );
  points.frustumCulled = false;
  points.renderOrder = 4;
  scene.add(points);

  const parts = [];
  for (let i = 0; i < max; i++) {
    parts.push({ x: 0, z: 0, vx: 0, vz: 0, life: 0, maxLife: 1, r: 0, g: 0, b: 0, drag: 2.4 });
    positions[i * 3 + 1] = 0.45;
  }
  let cursor = 0;

  // --- shockwave ring pool ---
  const RING_COUNT = 10;
  const rings = [];
  const ringGeo = new THREE.RingGeometry(0.86, 1.0, 40);
  for (let i = 0; i < RING_COUNT; i++) {
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const mesh = new THREE.Mesh(ringGeo, ringMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.09;
    mesh.visible = false;
    mesh.renderOrder = 4;
    scene.add(mesh);
    rings.push({ mesh, mat: ringMat, life: 0, maxLife: 1, maxRadius: 3 });
  }
  let ringCursor = 0;

  // --- zap pool (Chain Arc) ---
  const ZAP_COUNT = 14;
  const zapPositions = new Float32Array(ZAP_COUNT * 6);
  const zapColors = new Float32Array(ZAP_COUNT * 6);
  const zapGeo = new THREE.BufferGeometry();
  zapGeo.setAttribute('position', new THREE.BufferAttribute(zapPositions, 3));
  zapGeo.setAttribute('color', new THREE.BufferAttribute(zapColors, 3));
  const zaps = new THREE.LineSegments(
    zapGeo,
    new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    })
  );
  zaps.frustumCulled = false;
  zaps.renderOrder = 4;
  scene.add(zaps);
  const zapSlots = [];
  for (let i = 0; i < ZAP_COUNT; i++) zapSlots.push({ life: 0, maxLife: 0.2, r: 0, g: 0, b: 0 });
  let zapCursor = 0;

  const texts = [];
  const scratch = new THREE.Vector3();
  const scratchColor = new THREE.Color();

  return {
    burst(x, z, count, color, speed, lifeScale = 1) {
      scratchColor.set(color);
      for (let i = 0; i < count; i++) {
        const p = parts[cursor];
        cursor = (cursor + 1) % max;
        const a = Math.random() * Math.PI * 2;
        const s = speed * (0.25 + Math.random() * 0.95);
        p.x = x;
        p.z = z;
        p.vx = Math.cos(a) * s;
        p.vz = Math.sin(a) * s;
        p.maxLife = FEEL.particles.sparkLife * lifeScale * (0.6 + Math.random() * 0.8);
        p.life = p.maxLife;
        p.drag = 2.4 + Math.random() * 2;
        p.r = scratchColor.r;
        p.g = scratchColor.g;
        p.b = scratchColor.b;
      }
    },

    /** Directional spray biased along a normal — used for wall-splats. */
    spray(x, z, count, color, speed, nx, nz) {
      scratchColor.set(color);
      const base = Math.atan2(nz, nx);
      for (let i = 0; i < count; i++) {
        const p = parts[cursor];
        cursor = (cursor + 1) % max;
        const a = base + (Math.random() - 0.5) * Math.PI;
        const s = speed * (0.3 + Math.random());
        p.x = x;
        p.z = z;
        p.vx = Math.cos(a) * s;
        p.vz = Math.sin(a) * s;
        p.maxLife = FEEL.particles.shatterLife * (0.6 + Math.random() * 0.8);
        p.life = p.maxLife;
        p.drag = 1.6 + Math.random() * 1.6;
        p.r = scratchColor.r;
        p.g = scratchColor.g;
        p.b = scratchColor.b;
      }
    },

    shockwave(x, z, color, maxRadius = 3, life = 0.42) {
      const r = rings[ringCursor];
      ringCursor = (ringCursor + 1) % RING_COUNT;
      r.mesh.position.set(x, 0.09, z);
      r.mat.color.set(color);
      r.life = life;
      r.maxLife = life;
      r.maxRadius = maxRadius;
      r.mesh.visible = true;
    },

    zap(x1, z1, x2, z2, color, life = 0.22) {
      const slot = zapSlots[zapCursor];
      const o = zapCursor * 6;
      zapCursor = (zapCursor + 1) % ZAP_COUNT;
      zapPositions[o] = x1;
      zapPositions[o + 1] = 0.5;
      zapPositions[o + 2] = z1;
      zapPositions[o + 3] = x2;
      zapPositions[o + 4] = 0.5;
      zapPositions[o + 5] = z2;
      scratchColor.set(color);
      slot.r = scratchColor.r;
      slot.g = scratchColor.g;
      slot.b = scratchColor.b;
      slot.life = life;
      slot.maxLife = life;
      zapGeo.attributes.position.needsUpdate = true;
    },

    floatText(x, z, text, kind = '') {
      if (texts.length >= 16) return;
      const node = document.createElement('div');
      node.className = kind ? `float-text ${kind}` : 'float-text';
      node.textContent = text;
      uiLayer.appendChild(node);
      texts.push({ el: node, x, z, life: FEEL.floatText.life, maxLife: FEEL.floatText.life });
    },

    clearTexts() {
      for (const t of texts) t.el.remove();
      texts.length = 0;
    },

    update(dt, rawDt) {
      // Particles run on scaled time so slow-mo also slows the sparks.
      for (let i = 0; i < max; i++) {
        const p = parts[i];
        const o = i * 3;
        if (p.life <= 0) {
          colors[o] = 0;
          colors[o + 1] = 0;
          colors[o + 2] = 0;
          continue;
        }
        p.life -= dt;
        const damp = Math.exp(-p.drag * dt);
        p.vx *= damp;
        p.vz *= damp;
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        const fade = Math.max(p.life / p.maxLife, 0);
        positions[o] = p.x;
        positions[o + 2] = p.z;
        colors[o] = p.r * fade;
        colors[o + 1] = p.g * fade;
        colors[o + 2] = p.b * fade;
      }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.color.needsUpdate = true;

      for (const r of rings) {
        if (r.life <= 0) {
          if (r.mesh.visible) r.mesh.visible = false;
          continue;
        }
        r.life -= dt;
        const t = 1 - Math.max(r.life, 0) / r.maxLife;
        r.mesh.scale.setScalar(0.3 + t * r.maxRadius);
        r.mat.opacity = (1 - t) * 0.8;
        if (r.life <= 0) r.mesh.visible = false;
      }

      for (let i = 0; i < ZAP_COUNT; i++) {
        const slot = zapSlots[i];
        const o = i * 6;
        if (slot.life <= 0) {
          zapColors[o] = 0;
          zapColors[o + 1] = 0;
          zapColors[o + 2] = 0;
          zapColors[o + 3] = 0;
          zapColors[o + 4] = 0;
          zapColors[o + 5] = 0;
          continue;
        }
        slot.life -= dt;
        const fade = Math.max(slot.life / slot.maxLife, 0);
        zapColors[o] = slot.r * fade;
        zapColors[o + 1] = slot.g * fade;
        zapColors[o + 2] = slot.b * fade;
        zapColors[o + 3] = zapColors[o];
        zapColors[o + 4] = zapColors[o + 1];
        zapColors[o + 5] = zapColors[o + 2];
      }
      zapGeo.attributes.color.needsUpdate = true;

      // Floating text runs on real time so hit-stop never stalls the read.
      const w = stage.clientWidth;
      const h = stage.clientHeight;
      for (let i = texts.length - 1; i >= 0; i--) {
        const t = texts[i];
        t.life -= rawDt;
        if (t.life <= 0) {
          t.el.remove();
          texts.splice(i, 1);
          continue;
        }
        const progress = 1 - t.life / t.maxLife;
        scratch.set(t.x, 0.7, t.z).project(camera);
        // A pot or a scratch happens AT a pocket, and every pocket is in a
        // corner or hard against a rail — so the unclamped label runs off the
        // edge exactly when it matters most ("SCRATCH" read as "CRATCH").
        //
        // Half the label's own width is the margin AT REST, and the label is
        // not at rest: it is drawn `scale(1 + (1 - progress) * 0.25)`, which
        // is where it is widest at the moment it appears — so the first and
        // loudest frames of a scratch were still overhanging the edge by an
        // eighth of the word. The margin is the peak width, not the resting
        // one. `offsetWidth` can also read 0 before the element has laid out;
        // an estimate from the string keeps that frame on screen too.
        const rest = t.el.offsetWidth || t.el.textContent.length * 11;
        const half = rest * 0.5 * 1.25 + 6;
        const px = clamp((scratch.x * 0.5 + 0.5) * w, half, w - half);
        const py = (-scratch.y * 0.5 + 0.5) * h - progress * FEEL.floatText.rise;
        t.el.style.transform = `translate(${px}px, ${py}px) translate(-50%, -50%) scale(${
          1 + (1 - progress) * 0.25
        })`;
        t.el.style.opacity = String(Math.min(1, (1 - progress) * 2.2));
      }
    }
  };
}

/* ------------------------------------------------------------------ *
 * Systems
 * ------------------------------------------------------------------ */

const reducedMotion =
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const engine = new Engine(camera, { reducedMotion });
const physics = new PhysicsSystem();
const audio = new AudioManager();
const player = new Player(scene);
const fx = createFX();
const hud = new HUD(uiLayer, { camera, stage });
/** The big-moment layer: bursts, beams, camera moves, slams (src/ui/Juice.js). */
const juice = new Juice({ layer: uiLayer, camera, engine, fx, scene, arena: ARENA, reducedMotion });
/** The polish plan's effects (docs/POLISH_PLAN.md): the review's picks on, trials off. */
const polish = new Polish({ layer: uiLayer, toPx: (x, z) => juice.toPx(x, z), arena: ARENA, engine, audio, reducedMotion });
juice.polish = polish;
const cssInk = (n) => `#${(n >>> 0).toString(16).padStart(6, '0').slice(-6)}`;
if (typeof window !== 'undefined') {
  window.__polish = (key, value) => (key ? polish.set(key, value) : { settings: polish.settings, options: POLISH_OPTIONS });
}
/**
 * THE SCORE PRESENTER. Every number a stroke earns is shown one at a time,
 * beside its cause, and flown into the POINTS or MULT box. See ScoreFeed.js.
 */
const feed = new ScoreFeed({
  layer: uiLayer,
  camera,
  engine,
  audio,
  fx,
  colors: {
    points: PALETTE.scorePoints,
    mult: PALETTE.scoreMult,
    multHot: PALETTE.scoreMultHot,
    multX: PALETTE.good,
    void: PALETTE.scoreVoid
  },
  reducedMotion
});
const modal = new BoonModal(uiLayer);
/**
 * THE MOMENTS between shots: the table clearing, a scratch, a freeze, and the
 * walk to the next table. See Moments.js; the treatment of each is MOMENTS.
 */
const moments = new Moments({ layer: uiLayer, canvas, camera, audio, engine, hud });
/** Moments play in the real game, not in lessons or headless checks. */
const momentsOn = () => !game.headless && !tutorial.running;

/**
 * THE STICK MEETS THE BALL. What happens there is the strike style; the
 * snap has nothing more to say than its own follow-through.
 */
player.aimRenderer.onContact = ({ x, z, ux, uz, power, full, style }) => {
  if (full || style === 'impact') gridPulse(x, z, 0.35 + 0.4 * power);
  if (style === 'impact') {
    fx.shockwave(x, z, PALETTE.playerCore, 1.6 + 1.6 * power, 0.2);
    fx.shockwave(x, z, PALETTE.player, 3 + 3 * power, 0.42);
    fx.burst(x - ux * 0.6, z - uz * 0.6, 10 + Math.round(16 * power), PALETTE.playerCore, 10 + 8 * power, 0.5);
    engine.shake(3 + 8 * power);
    audio.strikeImpact?.(power);
    try {
      navigator.vibrate?.(full ? 24 : 12);
    } catch {
      /* no-op */
    }
  } else if (style === 'pierce') {
    const reach = 4 + 6 * power;
    fx.zap(x, z, x + ux * reach, z + uz * reach, PALETTE.playerCore, 0.28);
    fx.zap(x, z, x + ux * reach * 0.6, z + uz * reach * 0.6, PALETTE.player, 0.36);
    fx.burst(x, z, 16 + Math.round(12 * power), PALETTE.player, 12, 0.6);
    engine.shake(2 + 4 * power);
    audio.strikePierce?.(power);
  }
};
/** A spark off a burning stick (the ignite max-power style). */
player.aimRenderer.onSpark = (x, z) => fx.burst(x, z, 2, Math.random() < 0.5 ? PALETTE.scoreMult : PALETTE.scoreMultHot, 4, 0.45);

/** The shared context every system reads from. */
const game = {
  // WHAT THE NEXT SHOT CARRIES (SHOT in config; set by the shot tray)
  shot: { curve: 0, curveArmed: false, follow: 0, side: 0, bomb: false },
  // what the run owns, and this table's charges
  abilities: { spin: false, curveOwned: false, bombOwned: false, curve: 0, bomb: 0 },
  scene,
  camera,
  engine,
  physics,
  audio,
  player,
  fx,
  hud,
  enemies: [],
  projectiles: [],
  zones: [],
  /** Ghost balls and words for the drawn line, rebuilt every aim frame. */
  aimTags: null,
  /** Why the mission would refuse the drawn line, in words, or null. */
  aimFoul: null,
  level: PROGRESSION.startRoom,
  running: false,
  /** 'playing' | 'cleared' | 'modal' | 'dead' */
  state: 'playing',
  /**
   * THE CLOCK.
   *
   * 'aim'     the table is frozen solid. Nothing integrates, nothing decides
   *           anything, the player has all the time in the world.
   * 'resolve' a stroke is running. Physics owns the table until it settles.
   *
   * A freeze flips 'resolve' back to 'aim' WITHOUT ending the stroke, which is
   * the whole trick: the multiplier, the bodies and their velocities all stay
   * exactly where they were.
   */
  phase: 'aim',
  /** True from the release that opens a stroke until the table settles. */
  midStroke: false,
  strokeTimer: 0,
  settleTimer: 0,
  /** Boon offers earned by potting into an upgrade pocket. */
  pendingBoons: 0,
  /** Extra strokes per room, won at a door. */
  strokeBonus: 0,
  chain: { count: 0, timer: 0, best: 0 },
  /** Hits landed during the current launch (drives Break Pulse). */
  launchHits: 0,
  /** Damage bonus granted by flying through an amplifier pyre. */
  pyreBonus: 0,
  hazardAccum: 0,
  deathTimer: 0,
  /** Contact damage is suppressed while this runs — see TUTORIAL.graceSeconds. */
  graceTimer: 0,
  on: {}
};

const boons = new BoonSystem(game);
game.boons = boons;

const rules = new Rules();
game.rules = rules;
game.callPocket = callPocket;
// Handed to tools/check-palette.mjs, which measures these colors as the
// renderer draws them rather than as they are written down.
game.ballInk = PALETTE.ballInk;
// A handle for the console and for automated smoke runs. Read-only in spirit:
// nothing in the game reads it back.
if (typeof window !== 'undefined') window.__game = game;

/** The shot tray: spin, Curve Shot, Bomb Shot (juice batch 2). */
const tray = new ShotTray(uiLayer, game, () => {
  game.aimDirty = true;
});

const rooms = new RoomManager(game, {
  onRoomClear: handleRoomClear,
  onDoorEntered: handleDoorEntered,
  onWaveSpawned: ({ index, total }) =>
    hud.showBanner('Wave', `${index + 1} of ${total}`, 1.1)
});
game.rooms = rooms;

/* ------------------------------------------------------------------ *
 * Combat rules
 * ------------------------------------------------------------------ */

const ENEMY_COLOR = {
  solid: PALETTE.solid,
  stripe: PALETTE.stripe,
  heavy: PALETTE.bone
};

/**
 * ONE SCORING EVENT, from Rules, into the presenter.
 *
 * Only a live stroke scores: the menu's attract shots and a door shot run the
 * same physics and must not. With the presenter off (a lesson, a headless
 * measurement) the old pentatonic run still plays, so a lesson still sounds
 * like it is building.
 */
function scored(make) {
  if (!game.midStroke) return null;
  const event = make();
  if (!event) return null;
  game.chain.count += 1;
  game.chain.best = Math.max(game.chain.best, game.chain.count);
  // whether a pot has already locked it in: a pot's own events (SUNK, BANK,
  // IN ORDER...) are locked together, so the presenter needn't guess
  event.counts = Number.isFinite(event.index) && event.index < rules.lockedCount;
  if (feed.enabled) feed.push(event);
  else audio.chainNote(game.chain.count - 1);
  return event;
}

/**
 * Which way a rail faces, from where on it a ball touched it. Object-ball
 * rebounds do not carry a normal, and the presenter needs one to light the
 * cushion along its length and put the plate inboard of it.
 */
function railNormal(x, z) {
  const dx = ARENA.halfW - Math.abs(x);
  const dz = ARENA.halfH - Math.abs(z);
  return dx < dz ? { nx: -Math.sign(x) || 1, nz: 0 } : { nx: 0, nz: -Math.sign(z) || 1 };
}

/** An object ball meeting a rail: remembered, because a pot after it is a bank pot. */
/** A bumper gives the cue ball speed back: the motion, shared with the preview. */
function bumperKick(p) {
  const current = Math.hypot(p.vx, p.vz) || 1;
  const target = Math.max(current * INJECTOR.bumper.boost, INJECTOR.bumper.minOut);
  const scale = target / current;
  p.vx *= scale;
  p.vz *= scale;
  if (INJECTOR.bumper.refundsBounce) p.bouncesUsed = Math.max(0, p.bouncesUsed - 1);
}

function noteObjectRail(ball, x, z, kind) {
  if (!game.midStroke || !ball || kind !== 'rail') return;
  ball.railsThisStroke = (ball.railsThisStroke || 0) + 1;
  ball.lastRail = { x, z, kind: 'wall', ...railNormal(x, z) };
}

/**
 * The one scoring phrase in the game: what the stroke is worth right now.
 * `×6  ·  1 BANK · 2 BALLS`
 */
function multCallout() {
  const parts = [];
  if (rules.banks) parts.push(`${rules.banks} BANK${rules.banks > 1 ? 'S' : ''}`);
  if (rules.ballsTouched) parts.push(`${rules.ballsTouched} BALL${rules.ballsTouched > 1 ? 'S' : ''}`);
  return parts.join(' · ');
}

/**
 * Strike `aim` (a release, or a held curve shot's Shoot). THE SHOT THE LINE
 * PLAYED, to the last bit: the drawn preview is a record of this exact heading
 * and power, so that is what is struck.
 */
function strikeShot(aim) {
  analytics.shot(aim); // analytics (here, not on release: a held curve shot can still be called off)
  // ...when it is the shot being released: a line drawn for some other aim
  // (an old one, or none since) is no promise about this release
  let shown = drawnShot();
  game.drawnShot = null;
  if (shown) {
    const dl = Math.hypot(aim.dirX, aim.dirZ) || 1;
    const turn = Math.acos(clamp((shown.dir.x * aim.dirX + shown.dir.z * aim.dirZ) / dl, -1, 1));
    if (turn > (2 * Math.PI) / 180 || Math.abs(shown.power - (aim.power ?? 1)) > 0.08) shown = null;
  }
  player.launch(shown ? { ...aim, dirX: shown.dir.x, dirZ: shown.dir.z, power: shown.power, mods: shotMods() } : { ...aim, mods: shotMods() }, game);
  juiceStrike(aim, shown);
  spendShotMods();
  // THE STICK GETS THERE FIRST. The table holds still for the few frames the
  // cue takes to snap into the ball, so the ball leaves when it is hit, not
  // when the thumb lets go.
  if (TRAJECTORY.aimStyle === 'cue' && !game.headless) {
    // The table also holds the frame of contact, longer the harder: briefly
    // on the snap (picked in review, with this freeze), longer on impact.
    const power = aim.power ?? 1;
    const [f0, f1] = TRAJECTORY.strikeFreeze;
    const hold = TRAJECTORY.strikeStyle === 'impact' ? 0.04 + 0.08 * power : f0 + f1 * power;
    engine.hitStop(TRAJECTORY.stickStrike + hold);
  }
  // A release either opens a stroke or resumes the one a freeze interrupted.
  // Resuming keeps the ladder, the budget and every other ball's velocity.
  if (game.midStroke) resumeStroke();
  else beginStroke();
  moments.unfreeze();
}

/**
 * A CURVE SHOT, HELD FOR ITS BEND (review round 3: "I need to be able to see
 * that in real time"). The aim and power are locked where the thumb let go,
 * the line stays drawn, and the bend bar takes the bottom band: dragging it
 * bends the line live. Shoot strikes the held shot; ✕ goes back to aiming.
 */
function holdForBend(aim) {
  const shown = drawnShot();
  game.bendHold = { aim: shown ? { ...aim, dirX: shown.dir.x, dirZ: shown.dir.z, power: shown.power } : { ...aim } };
  game.shot.curve = game.shot.curve || 0;
  tray.setHolding(true);
  game.aimDirty = true;
}
function shootHeld() {
  const h = game.bendHold;
  if (!h) return;
  game.bendHold = null;
  tray.setHolding(false);
  // the line drawn for the held aim, with its bend, is the promise
  if (!drawnShot()) refreshPrediction();
  strikeShot(h.aim);
}
function cancelHeld() {
  if (!game.bendHold) return;
  game.bendHold = null;
  game.shot.curve = 0;
  tray.setHolding(false);
  player.cancelAim();
  game.drawnShot = null;
}
/** Drop a held shot without striking it (a table changes, a menu opens). */
function clearHeld() {
  game.bendHold = null;
  tray.setHolding(false);
}
tray.onShoot = shootHeld;
tray.onCancel = cancelHeld;

/**
 * The moment the draw runs out.
 *
 * Power no longer decides whether anything breaks — nothing breaks from being
 * hit any more — so max power now means the one thing it still honestly means:
 * this is as far as the cue goes.
 */
let wasMaxed = false;
/** Seconds the table is held, and ms the title takes, when the hold is on. */
const POWER_HOLD = { freeze: 0.42, title: 520 };

function noteAimPower(aim) {
  // The same threshold the ring and the stick use, so everything lands at once.
  const maxed = (aim?.charge ?? 0) >= TRAJECTORY.fullDraw;
  if (!game.headless && aim) {
    const level = clamp((aim.charge ?? 0) / TRAJECTORY.fullDraw, 0, 1);
    juice.charge(aim.valid ? level : null);
    juice.pushIn(aim.valid ? level : null, player);
  }
  if (maxed && !wasMaxed) {
    const p = player;
    const style = TRAJECTORY.maxStyle || 'flash';
    player.aimRenderer.maxed();
    if (style === 'ignite') {
      // The stick does the talking: it is already burning. The ball flares
      // in heat and the cue roars.
      fx.shockwave(p.x, p.z, PALETTE.scoreMult, 3.2, 0.34);
      fx.burst(p.x, p.z, 22, PALETTE.scoreMultHot, 10, 0.7);
      engine.shake(4);
      audio.ignite?.();
      audio.maxPower?.();
    } else if (style === 'lock') {
      // A reticle closes on the ball and the stick catches.
      lockReticle();
      fx.shockwave(p.x, p.z, PALETTE.playerCore, 2.2, 0.2);
      engine.zoomPunch();
      engine.shake(3);
      audio.lockOn?.();
    } else {
      // A ring of light bursting out of the power ring, and sparks with it.
      fx.shockwave(p.x, p.z, PALETTE.playerCore, 3.8, 0.38);
      fx.shockwave(p.x, p.z, PALETTE.aim, 2.6, 0.28);
      fx.burst(p.x, p.z, 18, PALETTE.playerCore, 12, 0.6);
      maxPowerBadge();
      engine.shake(5);
      audio.maxPower?.();
    }
    // A short buzz on phones that allow it. Never required, never an error.
    try {
      navigator.vibrate?.(style === 'lock' ? [10, 40, 14] : 18);
    } catch {
      /* no-op */
    }
  }
  wasMaxed = maxed;
}

/**
 * THE STRIKE, AS A MOMENT (juice): when the stick meets the ball, the burst,
 * the trail, and on a full-power shot the camera's pull back and the slam.
 */
function juiceStrike(aim, shown) {
  juice.charge(null);
  if (game.headless) return;
  const power = shown ? shown.power : aim.power ?? 1;
  const maxed = (aim.charge ?? 0) >= TRAJECTORY.fullDraw;
  const x = player.x;
  const z = player.z;
  const dirX = shown ? shown.dir.x : aim.dirX;
  const dirZ = shown ? shown.dir.z : aim.dirZ;
  const at = TRAJECTORY.aimStyle === 'cue' ? TRAJECTORY.stickStrike * 1000 : 0;
  if (maxed) juice.pullBack({ x, z });
  else juice.pushIn(null);
  setTimeout(() => {
    juice.strike({ x, z, dirX, dirZ, power, maxed });
    juice.startTrail(power, maxed);
    if (maxed) {
      // PICKED IN REVIEW (polish plan, round 4): the table waits while the title is
      // read, and moves again as it leaves, so the title never covers a
      // teleport, a pot or anything else. A freeze, so the shot is the same.
      const held = polish.on('power') && juice.on('slam');
      if (held) engine.hitStop(POWER_HOLD.freeze);
      juice.slam('Full power!!', held ? POWER_HOLD.title : undefined);
    }
  }, at);
}

/**
 * An ability's cut-in, one at a time (Curve and Bomb on one shot play in
 * turn). An achievement earned by the same act waits until the cut-in has
 * gone, so the two never stack on the top band.
 */
let cutInQueue = Promise.resolve();
/**
 * What a cut-in must not cover (review): the cue ball, the ball nearest it,
 * and, on a shot just struck, the line the cue ball runs to its first hit.
 */
function cutInAvoid(struck) {
  const pts = [{ x: player.x, z: player.z }];
  let near = null;
  let nd = Infinity;
  for (const b of game.enemies) {
    if (!b.alive || !(b.number > 0)) continue;
    const d = Math.hypot(b.x - player.x, b.z - player.z);
    if (d < nd) {
      nd = d;
      near = b;
    }
  }
  if (near) pts.push({ x: near.x, z: near.z });
  const rec = struck ? (drawnShot() || playedAim())?.rec : null;
  const cue = rec?.paths?.[0]?.pts;
  if (cue) {
    const hit = rec.cueHits[0];
    for (let i = 0; i + 1 < cue.length; i += 6) {
      pts.push({ x: cue[i], z: cue[i + 1] });
      if (hit && Math.hypot(cue[i] - hit.x, cue[i + 1] - hit.z) < 0.6) break;
    }
    if (hit) pts.push({ x: hit.x, z: hit.z }, { x: hit.bx, z: hit.bz });
  }
  return pts;
}
function abilityCutIn(opts) {
  if (!juice.on('cutin')) return;
  opts = { ...opts, avoid: opts.avoid || cutInAvoid(opts.struck) };
  if (!hud._achHold) {
    hud.holdAchievements(true);
    game.achHeldByCutIn = true;
  }
  cutInQueue = cutInQueue.then(() => juice.cutIn(opts)).then(releaseCutInHold);
}
/**
 * Let a held achievement show once the cut-in is gone, but not over a
 * freeze's own words (FREEZE FRAME · re-aim from here): then it waits for
 * the stroke to resume (resumeStroke).
 */
function releaseCutInHold() {
  if (!game.achHeldByCutIn) return;
  if (menuOpen || game.state !== 'playing' || game.introUp) return;
  if (game.midStroke && game.phase === 'aim') return;
  game.achHeldByCutIn = false;
  hud.holdAchievements(false);
}

/**
 * A SHOT'S MODIFIERS ARE SPENT AS IT IS STRUCK: a curve or a bomb uses a
 * charge (and says so, with its cut-in), and spin goes back to center.
 */
function spendShotMods() {
  const s = game.shot;
  const a = game.abilities;
  // a curve shot struck with no bend costs nothing
  if (s.curveArmed && s.curve) {
    a.curve = Math.max(0, a.curve - 1);
    juice.tint(true, '#22e8ff', 'ability');
    abilityCutIn({ name: 'Curve shot!', line: `${a.curve} left`, color: '#22e8ff', icon: 'curve', struck: true });
  }
  if (s.bomb) {
    a.bomb = Math.max(0, a.bomb - 1);
    // no tint for the bomb (review round 3): the only orange is the blast,
    // from where it goes off
    abilityCutIn({ name: 'Bomb shot!', line: `${a.bomb} left`, color: '#ff8a1e', icon: 'bomb', struck: true });
  }
  game.shot = { curve: 0, curveArmed: false, follow: 0, side: 0, bomb: false };
  tray.paint();
}

/** A table's ability charges, refilled as it opens. */
function refillAbilities() {
  const a = game.abilities;
  a.curve = a.curveOwned ? SHOT.curveCharges : 0;
  a.bomb = a.bombOwned ? SHOT.bombCharges : 0;
  game.shot = { curve: 0, curveArmed: false, follow: 0, side: 0, bomb: false };
  clearHeld();
}

/**
 * THE MAX POWER BADGE.
 *
 * A Lightline plate that pops out of the power ring with a wiggle and flies
 * away from the aim line, so it celebrates the moment without ever sitting on
 * the shot being lined up. Real time, DOM, gone in under a second.
 */
function lockReticle() {
  const w = stage.clientWidth;
  const h = stage.clientHeight;
  const v = new THREE.Vector3(player.x, 0.7, player.z).project(camera);
  const x = (v.x * 0.5 + 0.5) * w;
  const y = (-v.y * 0.5 + 0.5) * h;
  const node = document.createElement('div');
  node.className = 'lock-reticle';
  node.style.left = `${x}px`;
  node.style.top = `${y}px`;
  for (const k of ['n', 'e', 's', 'w']) {
    const c = document.createElement('i');
    c.className = k;
    node.appendChild(c);
  }
  const tag = document.createElement('b');
  tag.textContent = 'MAX';
  node.appendChild(tag);
  uiLayer.appendChild(node);
  if (reducedMotion || !node.animate) {
    setTimeout(() => node.remove(), 700);
    return;
  }
  const a = node.animate(
    [
      { transform: 'translate(-50%, -50%) scale(2.4) rotate(45deg)', opacity: 0 },
      { transform: 'translate(-50%, -50%) scale(0.92) rotate(0deg)', opacity: 1, offset: 0.24 },
      { transform: 'translate(-50%, -50%) scale(1) rotate(0deg)', opacity: 1, offset: 0.34 },
      { transform: 'translate(-50%, -50%) scale(1) rotate(0deg)', opacity: 1, offset: 0.78 },
      { transform: 'translate(-50%, -50%) scale(1.15) rotate(0deg)', opacity: 0 }
    ],
    { duration: 900, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
  );
  a.onfinish = () => node.remove();
}

/**
 * MAX POWER, in the bottom band: the empty middle of the bottom row, between
 * the shots and the Freeze frame meter. It used to burst off the ball onto the
 * felt, where it sat on top of the very preview it was announcing.
 */
function maxPowerBadge() {
  const L = uiLayer.getBoundingClientRect();
  const row = hud.root.querySelector('.hud-strokes')?.getBoundingClientRect();
  const x = L.width / 2;
  const y = row && row.height ? row.top - L.top + row.height / 2 : L.height - 40;
  const node = document.createElement('div');
  node.className = 'max-badge';
  node.innerHTML = '<b>MAX</b><small>POWER</small>';
  uiLayer.appendChild(node);
  const at = (extra = '') => `translate(${x}px, ${y}px) translate(-50%, -50%)${extra}`;
  node.style.transform = at();
  if (reducedMotion || !node.animate) {
    setTimeout(() => node.remove(), 800);
    return;
  }
  const anim = node.animate(
    [
      { transform: at(' translateY(14px) scale(0.3) rotate(-8deg)'), opacity: 0 },
      { transform: at(' scale(1.3) rotate(4deg)'), opacity: 1, offset: 0.2 },
      { transform: at(' scale(0.94) rotate(-2deg)'), opacity: 1, offset: 0.36 },
      { transform: at(' scale(1)'), opacity: 1, offset: 0.5 },
      { transform: at(' scale(1)'), opacity: 1, offset: 0.82 },
      { transform: at(' translateY(-8px) scale(0.9)'), opacity: 0 }
    ],
    { duration: 1000, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
  );
  anim.onfinish = () => node.remove();
}

function speedRatio(speed, lo = 0.35, hi = 2.2) {
  return clamp(speed / PLAYER.referenceSpeed, lo, hi);
}

/**
 * Take a ball off the table. This is the ONLY way a ball leaves, and it is
 * always because a target consumed it — never because something hit it hard
 * enough.
 */
/** Balls part-way down a pocket, shrinking and dropping. */
const sinking = [];

/**
 * A POT SHOULD LOOK LIKE THE BALL WENT IN.
 *
 * It used to be a shatter: the ball vanished in a burst of its own color, at
 * the pocket, on the same frame the score text appeared over the top of it. The
 * one moment the whole game is about was the one moment you could not see.
 *
 * The ball now falls INTO the mouth — pulled to the pocket center, shrinking
 * and dropping below the felt over a fifth of a second — and the score text is
 * thrown clear of the pocket rather than sitting on it.
 */
function sinkBall(ball, pocket) {
  const group = ball.group;
  if (!group) return;
  // The sweep disposes a dead body on the very next frame, so the sink takes
  // ownership of it for the length of the animation. See sweepEntities.
  ball.sinking = true;
  sinking.push({
    ball,
    group,
    t: 0,
    life: 0.24,
    fromX: ball.x,
    fromZ: ball.z,
    toX: pocket ? pocket.x : ball.x,
    toZ: pocket ? pocket.z : ball.z,
    baseY: group.position.y
  });
}

function pumpSinking(rawDt) {
  // a ball the score feed is holding at the lip waits there (see ScoreFeed: cash)
  if (feed.brinking) return;
  for (let i = sinking.length - 1; i >= 0; i--) {
    const s = sinking[i];
    s.t += rawDt;
    const k = Math.min(s.t / s.life, 1);
    // Accelerating: it is falling, not fading.
    const ease = k * k;
    s.group.position.x = s.fromX + (s.toX - s.fromX) * ease;
    s.group.position.z = s.fromZ + (s.toZ - s.fromZ) * ease;
    s.group.position.y = s.baseY - ease * 2.4;
    s.group.scale.setScalar(Math.max(0.08, 1 - ease * 0.9));
    if (k >= 1) {
      s.ball.sinking = false;
      sinking.splice(i, 1);
    }
  }
}

function removeBall(ball, pocket) {
  // Idempotent: a pot removes the ball, and the lesson director may then score
  // the same ball. Two shatter bursts for one pot is a tell that the game does
  // not know what happened.
  if (!ball || !ball.alive) return;
  ball.alive = false;
  audio.enemyDeath();
  if (pocket) {
    sinkBall(ball, pocket);
    fx.shockwave(pocket.x, pocket.z, ENEMY_COLOR[ball.type], ball.radius * 3.2, 0.3);
  } else {
    fx.burst(ball.x, ball.z, 20, ENEMY_COLOR[ball.type], 11, 1.5);
    fx.shockwave(ball.x, ball.z, ENEMY_COLOR[ball.type], ball.radius * 4.5, 0.36);
  }
}

/**
 * A HAZARD VOIDS THE SHOT. With lives in place of hull, nothing chips away
 * at you mid-table: a mine, a kickback or a hit costs this shot's points, the
 * way a scratch does, and only a missed target costs a life.
 */
function voidShot(label) {
  if (!game.midStroke || rules.scratched) return;
  rules.scratch();
    feed.voidShot();
  audio.playerHurt?.();
  engine.shake(10);
  hud.flashDamage();
  fx.floatText(player.x, player.z, `${label.toUpperCase()} · SHOT VOID`, 'splat');
}

/**
 * Damage is still in the game, but it no longer decides what breaks — it only
 * decides how long the run lasts. Kept as a funnel so boons and hazards have
 * one door to come through.
 */
function dealDamage(enemy, amount, opts = {}) {
  if (!enemy || !enemy.alive) return { dealt: 0, killed: false };
  if (enemy.invulnerable) return { dealt: 0, killed: false, blocked: true };
  const result = enemy.takeDamage(amount, {
    ...opts,
    backstabBonus: player.stats.backstabBonus
  });
  if (!opts.silent && result.dealt > 0) {
    fx.burst(enemy.x, enemy.z, 4, ENEMY_COLOR[enemy.type], 5, 0.5);
  }
  if (result.killed) removeBall(enemy);
  return result;
}
game.dealDamage = dealDamage;

/**
 * Kill outright, bypassing the damage funnel. The lesson director is the only
 * thing allowed to use it, because it is the only thing that knows whether a
 * rep counted.
 */
game.forceKill = (enemy) => {
  if (!enemy || !enemy.alive) return;
  if (enemy.state === ENEMY_STATE.SPAWNING) {
    enemy.state = ENEMY_STATE.ACTIVE;
    enemy.spawnTimer = 0;
  }
  removeBall(enemy);
};
game.tutorialGuard = null;

/* ------------------------------------------------------------------ *
 * The stroke
 * ------------------------------------------------------------------ */

/** Is every body on the table at rest? */
function tableSettled() {
  // AT REST, NOT NEARLY: every ball comes to an exact stop (RULES.stopSpeed),
  // so the stroke ends where the aim preview said it would.
  if (player.alive && player.speed > 0) return false;
  for (const ball of game.enemies) {
    if (ball.alive && ball.speed > 0) return false;
  }
  return true;
}

/** Open a stroke: the ladder resets, the gold rings come back. */
function beginStroke() {
  game.strokeAch = [];
  game.midStroke = true;
  game.phase = 'resolve';
  game.strokeTimer = 0;
  game.settleTimer = 0;
  game.chain.count = 0;
  game.launchHits = 0;
  game.strokeTookGreen = false;
  rules.beginStroke();
  polish.idleReset();
  rooms.table.rearmForStroke();
  for (const ball of game.enemies) {
    ball.railsThisStroke = 0;
    ball.lastRail = null;
    ball.knockedByBall = false;
  }
  game.strokeCombos = 0;
  game.feedSettling = false;
  feed.beginStroke();
}

/** Resume a frozen stroke. Same stroke, same ladder — no reset, no cost. */
/** How long a freeze frame waits for its second shot, seconds (review round 5). */
const FREEZE_WINDOW = 6;

/**
 * THE FREEZE RUNS OUT: no second shot was taken, so the table rolls on from
 * where it stopped. The cue ball stays where the freeze left it.
 */
function endFreeze() {
  game.freezeLeft = null;
  player.cancelAim();
  game.drawnShot = null;
  resumeStroke();
  moments.unfreeze();
  juice.tint(false);
}

function resumeStroke() {
  game.freezeLeft = null;
  game.phase = 'resolve';
  game.settleTimer = 0;
  releaseCutInHold();
}

/**
 * The table has stopped. Bank what the stroke paid, spend one from the budget,
 * and ask the mission whether the room is over.
 */
/**
 * THE TALLY GOES TO THE SCORE (from review: "have the 240 fly up to the top
 * and animate getting added to the top score"). The feed hands over the
 * shot's tally and where it sits; it flies to YOUR SCORE, lands with a pulse,
 * and the score counts up to include it. The shot itself banks it a moment
 * later (endStroke), by which time the count has already arrived there.
 */
feed.onTally = (paid, from) => {
  const to = hud.scoreValue.getBoundingClientRect();
  const L = uiLayer.getBoundingClientRect();
  const start = rules.snapshot().displayScore;
  game.scoreHold = start;
  const fly = document.createElement('div');
  fly.className = 'sf-tallyfly';
  fly.textContent = `+${paid.toLocaleString()}`;
  uiLayer.appendChild(fly);
  const a = [from.left - L.left + from.width / 2, from.top - L.top + from.height / 2];
  const b = [to.left - L.left + to.width / 2, to.top - L.top + to.height / 2];
  const at = (p, s) => `translate(${p[0]}px, ${p[1]}px) translate(-50%, -50%) scale(${s})`;
  const mid = [(a[0] + b[0]) / 2 + 30, (a[1] + b[1]) / 2];
  const ms = SCORE_FEED.tallyFly * 1000;
  const flight = reducedMotion || !fly.animate ? null : fly.animate(
    [
      { transform: at(a, 1) },
      { transform: at(mid, 0.9), offset: 0.5 },
      { transform: at(b, 0.55), opacity: 0.9 }
    ],
    { duration: ms, easing: 'cubic-bezier(0.5, 0, 0.75, 0)', fill: 'forwards' }
  );
  const land = () => {
    fly.remove();
    hud.scoreValue.animate?.(
      [
        { transform: 'scale(1)', filter: 'brightness(1)' },
        { transform: 'scale(1.35)', filter: 'brightness(1.8) drop-shadow(0 0 12px #ffc266)', offset: 0.35 },
        { transform: 'scale(1)', filter: 'brightness(1)' }
      ],
      { duration: 520, easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)' }
    );
    audio.scoreSlam?.();
    // count up, on real time, and done before the shot banks the points
    const t0 = performance.now();
    let mine = game.scoreHold;
    const step = (now) => {
      // stop the moment anything else takes the score over (the table's end)
      if (game.scoreHold !== mine) return;
      const k = Math.min(1, (now - t0) / (SCORE_FEED.tallyCount * 1000));
      mine = Math.round(start + paid * (1 - (1 - k) * (1 - k)));
      game.scoreHold = mine;
      if (k < 1) requestAnimationFrame(step);
      else hold(performance.now());
    };
    // ...and it keeps showing the counted figure until the shot has banked
    // it (it used to let go first, and the score dropped back for a frame).
    const end = start + paid;
    const hold = (t1) => {
      const wait = (now) => {
        if (game.scoreHold !== mine) return;
        if (rules.snapshot().displayScore >= end || now - t1 > 3000) game.scoreHold = null;
        else requestAnimationFrame(wait);
      };
      requestAnimationFrame(wait);
    };
    requestAnimationFrame(step);
  };
  if (flight) flight.onfinish = land;
  else land();
};

function finishStroke() {
  juice.tint(false);
  game.midStroke = false;
  game.phase = 'aim';
  game.settleTimer = 0;

  // Shooting into a door is not a shot off the budget. The room is already decided; the
  // exit shot must not be able to bankrupt you.
  if (game.state === 'cleared') return;
  if (game.practice) {
    practiceShotOver();
    return;
  }
  // Neither is a lesson rep. A tutorial with a budget is a tutorial you can
  // fail, and every board here is meant to be repeatable until it lands.
  if (game.tutorialGuard) {
    rules.resetStroke();
    rooms.table.rearmForStroke();
    return;
  }

  flushAchievements();
  const summary = rules.endStroke();
  analytics.strokeEnd(summary); // analytics
  // FREEZE FRAME CHARGES, earned by the shot that just paid: each lands as an
  // ice plate flying into the meter, and the meter holds its old value until
  // the plate lands (from review: every change is telegraphed).
  const chargesBefore = rules.freezeCharges;
  const awards = rules.earnCharges(summary, game.strokeCombos || 0);
  game.strokeCombos = 0;
  if (awards.length) {
    if (momentsOn()) {
      game.freezeHold = chargesBefore;
      moments
        .charges(awards, (amount) => {
          if (game.freezeHold != null) game.freezeHold = Math.min(rules.freezeCharges, game.freezeHold + amount);
        })
        .then(() => {
          game.freezeHold = null;
        });
    }
    else fx.floatText(player.x, player.z - 3.2, `+${awards.reduce((n, a) => n + a.amount, 0)} FREEZE FRAME`, 'combo');
  }
  if (!feed.enabled) {
    if (summary.voided) {
      fx.floatText(player.x, player.z - 2.4, `VOID −${summary.lost.toLocaleString()}`, 'splat');
    } else if (summary.paid > 0) {
      fx.floatText(player.x, player.z - 2.4, `+${summary.paid.toLocaleString()}`, 'crit');
    }
  }

  if (rules.filled) {
    completeRoom();
  } else if (rules.strokesLeft <= 0) {
    failRoom();
  } else if (rules.strokesLeft === 1) {
    // it waits to be read (from review): this is the one that changes the shot
    hud.showBanner('Last shot', `${rules.mission.rack - rules.ballsDown} still on the table`, HOLD);
  }
  if (game.teachFreeze && game.state === 'playing') {
    game.teachFreeze = false;
    markFreezeTaught();
    hud.showBanner('Freeze frame', 'While the table is still moving, tap FREEZE (bottom right) to stop it and aim again. It costs a charge, not a shot.', HOLD);
  }
}

const FREEZE_TAUGHT = TEACH.freeze.key;
function freezeTaught() {
  try {
    return localStorage.getItem(FREEZE_TAUGHT) === '1';
  } catch {
    return false;
  }
}
function markFreezeTaught() {
  try {
    localStorage.setItem(FREEZE_TAUGHT, '1');
  } catch {}
}

/**
 * +1 SHOT, SEEN ARRIVING (from review: "show how it's reflected in their shot
 * counter"). A cue mark flies from the ring to the shot counter, the counter
 * grows by one mark as it lands, and it pulses.
 */
/**
 * The shots the counter shows. A shot is spent the moment it is taken (from
 * review: its pip goes out as you shoot), though the rules only count it once
 * the table stops; a lesson rep and the exit shot never cost one.
 */
function shotsShown() {
  const inFlight = game.midStroke && !game.tutorialGuard && game.state === 'playing';
  return Math.max(0, rules.strokesLeft - (inFlight ? 1 : 0));
}

function flyShotToCounter(object, before) {
  // the table slows while the shot flies in, as it does for a plate (from review)
  if (feed.enabled) return feed.aside(() => new Promise((done) => shotFlight(object, before, done)));
  return new Promise((done) => shotFlight(object, before, done));
}

function shotFlight(object, before, done) {
  game.strokesHold = { left: before, total: rules.snapshot().strokesTotal - 1 };
  const v = new THREE.Vector3(object.x, 0.7, object.z).project(camera);
  const L = uiLayer.getBoundingClientRect();
  const a = [(v.x * 0.5 + 0.5) * uiLayer.clientWidth, (-v.y * 0.5 + 0.5) * uiLayer.clientHeight];
  // It lands where the new mark will open: after the shots you still have,
  // before any you've spent.
  const r = hud.strokeRow.getBoundingClientRect();
  const spent = hud.strokeRow.children[before]?.getBoundingClientRect();
  const b = [(spent ? spent.left - 3 : r.right + 4) - L.left, r.top - L.top - 14];
  const pip = document.createElement('div');
  pip.className = 'shot-fly';
  pip.textContent = '+1';
  uiLayer.appendChild(pip);
  const at = (p, s) => `translate(${p[0]}px, ${p[1]}px) translate(-50%, -50%) scale(${s})`;
  const land = () => {
    // the chip sits on the new mark while it opens, then lifts away
    const off = pip.animate?.(
      [{ transform: at(b, 0.8), opacity: 1 }, { transform: at(b, 0.8), opacity: 1, offset: 0.55 }, { transform: at([b[0], b[1] - 26], 0.7), opacity: 0 }],
      { duration: 1100, easing: 'ease-out', fill: 'forwards' }
    );
    if (off) off.onfinish = () => pip.remove();
    else pip.remove();
    game.strokesHold = null;
    hud.shotAdded(before);
    audio.scoreLock?.();
    // the slow-down holds while the new mark opens, then lets go
    setTimeout(done, 700);
  };
  const fly = reducedMotion || !pip.animate ? null : pip.animate(
    [{ transform: at(a, 1.4) }, { transform: at([(a[0] + b[0]) / 2 - 40, (a[1] + b[1]) / 2], 1.1), offset: 0.5 }, { transform: at(b, 0.8) }],
    { duration: 700, easing: 'cubic-bezier(0.5, 0, 0.75, 0)', fill: 'forwards' }
  );
  if (fly) fly.onfinish = land;
  else land();
}

/**
 * Freeze: stop the table mid-stroke and re-aim from wherever the cue ball got
 * to. Costs a charge, never a stroke — and every other ball keeps the velocity
 * it had, so releasing again resumes exactly the shot you interrupted.
 */
function tryFreeze() {
  if (game.phase !== 'resolve' || !game.midStroke) return false;
  if (game.state === 'modal' || !player.alive) return false;
  if (!rules.spendFreeze()) {
    fx.floatText(player.x, player.z - 2.2, 'NO FREEZE FRAME', 'block');
    return false;
  }
  game.phase = 'aim';
  // A FREEZE FRAME LASTS SIX SECONDS (review round 5): a bar fills in the
  // Freeze box, and if no second shot is taken by then the table rolls on
  // (not on the practice table or in a lesson, which teach it at their pace)
  game.freezeLeft = game.practice || tutorial.active ? null : FREEZE_WINDOW;
  // the cut-in first, so the achievement this earns waits behind it
  abilityCutIn({ name: 'Freeze frame!', line: `${rules.freezeCharges} left` });
  if (game.practice) practiceFroze();
  else achievements.unlock('freeze');
  analytics.freeze(); // analytics
  // The cue ball stops where it is; it is about to be re-aimed from here.
  player.vx = 0;
  player.vz = 0;
  player.endLaunch();
  input.setHeading(0, -1);
  engine.zoomPunch();
  engine.shake(4);
  fx.shockwave(player.x, player.z, PALETTE.player, 7, 0.5);
  juice.tint(true);
  if (momentsOn()) {
    moments.freeze({
      cue: { x: player.x, z: player.z },
      balls: game.enemies.filter((b) => b.alive && Math.hypot(b.vx, b.vz) > 0.3).map((b) => ({ x: b.x, z: b.z, vx: b.vx, vz: b.vz })),
      left: rules.freezeCharges,
      label: !juice.on('cutin')
    });
  } else {
    audio.focusEnter?.();
    fx.floatText(player.x, player.z - 2.2, 'FREEZE FRAME', 'crit');
    hud.showBanner('Freeze frame', 'Re-aim — this does not cost a shot', 1.6);
  }
  return true;
}
game.tryFreeze = tryFreeze;

/**
 * A live pocket pays double, then fires the ball straight back out at you.
 *
 * The ball is kept rather than replaced: it is marked spent — no number, no
 * value, no longer part of the mission — so it counts once, comes back as a
 * pure hazard, and can still carom into whatever is in its way. Which is the
 * risk you accepted when you chose that pocket.
 */
function kickBack(source) {
  // The kicker takes the nearest ball on the table and sends it at you. It
  // does not consume it — the ball is still worth its number if you can get it
  // down — but while it is traveling it is the one thing on a static table
  // that can hurt you.
  let target = null;
  let best = Infinity;
  for (const ball of game.enemies) {
    if (!ball.alive) continue;
    const d = Math.hypot(ball.x - source.x, ball.z - source.z);
    if (d < best) {
      best = d;
      target = ball;
    }
  }
  if (!target) return;

  const dx = player.x - target.x;
  const dz = player.z - target.z;
  const len = Math.hypot(dx, dz) || 1;
  target.applyKnock((dx / len) * KICKBACK_SPEED, (dz / len) * KICKBACK_SPEED);
  target.vx = (dx / len) * KICKBACK_SPEED;
  target.vz = (dz / len) * KICKBACK_SPEED;
  target.hostile = true;

  fx.shockwave(target.x, target.z, PALETTE.bad, 5, 0.45);
  fx.floatText(target.x, target.z, 'INCOMING', 'splat');
}

game.on = {
  /* --- the cue strike ------------------------------------------------ */
  /**
   * Contact, not damage.
   *
   * The cue ball no longer carries a damage number: hitting a ball moves it,
   * full stop. What the strike buys is a rung on the ladder and, if the line
   * was good, a ball on its way to a pocket. Returning an empty result is what
   * tells the physics layer to resolve a real two-body impulse rather than
   * passing through a corpse.
   */
  cueStrike({ player: p, enemy, x, z, speed, banked }) {
    game.launchHits += 1;

    // A ball fired back out of a live pocket is the one thing on a static
    // table that can still hurt you.
    if (enemy.hostile) {
      if (!game.tutorialGuard && speed > 8) voidShot('Kickback');
      enemy.hostile = false;
    } else {
      scored(() => rules.hit(enemy.number, { x: enemy.x, z: enemy.z, kind: 'ball', ref: enemy }));
    }

    tutorial.notify('hit', {
      enemy,
      banked,
      index: game.launchHits,
      bounces: p.bouncesUsed,
      killed: false
    });

    // A CONTACT IS NOT A POT. Its number (+5 HIT) is shown by the presenter,
    // beside the ball, one at a time; the presenter also does the freeze, so
    // the contact only takes its own hit-stop when the presenter is off.
    if (!feed.enabled) engine.hitStop(TIME.hitStop);
    engine.shake(speed * enemy.mass * 0.9);
    audio.impact(clamp(speed / PLAYER.launchSpeed, 0, 1));
    fx.burst(x, z, 10, ENEMY_COLOR[enemy.type], speed * 0.45);
    if (!game.headless && !tutorial.running) polish.contact({ x, z, dirX: enemy.x - p.x, dirZ: enemy.z - p.z, intensity: clamp(speed / PLAYER.launchSpeed, 0, 1), color: cssInk(inkOf(enemy)) });

    boons.onImpact({ player: p, enemy, x, z, speed, banked, result: {} });
    return {};
  },

  /* --- ball into ball ------------------------------------------------- */
  carom({ striker, target, x, z, speed }) {
    tutorial.notify('pass', { striker, target, x, z, speed });
    // A ball driven by another ball: if it drops, that is a combination.
    if (target) target.knockedByBall = true;
    scored(() => rules.kiss(target.number, { x: target.x, z: target.z, kind: 'ball', ref: target }));

    // A carom is a contact, not an arrival: it gets the contact's weight. The
    // zoom punch and the long hit-stop went with the ring — they belong to the
    // pocket, which is the moment the shot is actually about.
    if (!feed.enabled) engine.hitStop(TIME.hitStop);
    engine.shake(speed * 1.6);
    audio.carom();
    fx.burst(x, z, 12, PALETTE.spark, speed * 0.6, 1.1);

    boons.onImpact({ player, enemy: target, x, z, speed, banked: true, result: null });
  },

  /* --- a ball meeting a rail hard ------------------------------------ */
  /**
   * A wall-splat used to shatter the ball. It cannot any more — rails do not
   * destroy anything — so what is left is the sound and the shove, which is
   * exactly what a ball slamming a cushion should be.
   */
  wallSplat({ enemy, x, z, speed, kind }) {
    noteObjectRail(enemy, x, z, kind);
    audio.wallSplat();
    engine.hitStop(TIME.hitStop);
    engine.shake(speed * 1.4);
    fx.burst(x, z, 12, ENEMY_COLOR[enemy.type], speed * 0.4, 0.9);
  },

  enemyFired({ x, z, dirX, dirZ }) {
    fx.burst(x, z, 9, PALETTE.bad, 9, 0.34);
    fx.shockwave(x, z, PALETTE.bad, 1.5, 0.16);
    fx.burst(x + dirX * 0.5, z + dirZ * 0.5, 5, PALETTE.spark, 13, 0.22);
    engine.shake(1.6);
  },

  enemyRebound({ enemy, x, z, speed, kind }) {
    noteObjectRail(enemy, x, z, kind);
    if (speed < 6) return;
    fx.burst(x, z, 3, ENEMY_COLOR[enemy.type], speed * 0.25, 0.6);
  },

  /* --- pockets -------------------------------------------------------- */
  /**
   * A ball goes down. This is the whole game in one function.
   */
  potted({ ball, pocket }) {
    if (!ball.alive) return;

    // An unnumbered body is not part of the mission and pays nothing.
    if (ball.number <= 0) {
      removeBall(ball);
      return;
    }

    // A ball the mission refuses right now: the 8 under an "8 last" mission, or
    // — in strict order — anything that is not the next number. Both come back
    // and the shot they happened on pays nothing. One rule at two strengths, so
    // one branch, with the sentence following the reason.
    // NOT DURING A LESSON. The tutorial racks its own boards with whatever
    // numbers a board needs and never begins a room, so the mission's idea of
    // what is next is about a rack that is not on the table — and under strict
    // order it would refuse the very pot a lesson is asking for, leaving the
    // board unpassable for anyone who had turned the mode on.
    const foul = tutorial.running ? null : rules.foulReason(ball.number);
    analytics.pot(ball.number, foul); // analytics
    if (foul) {
      rules.scratch('foul');
      feed.voidShot();
      audio.playerHurt();
      engine.shake(9);
      fx.shockwave(pocket.x, pocket.z, PALETTE.bad, 6, 0.5);
      const next = rules.nextInOrder;
      // the banner says why; a floating copy over the pocket said it twice
      hud.showBanner(
        foul === 'eight' ? 'Too early' : 'Out of order',
        foul === 'eight'
          ? 'The 8 goes last — back on the table'
          : `The ${next} is next — back on the table`,
        1.8
      );
      rooms.respot(ball);
      return;
    }

    // THE POT. It adds its own events — the ball's value, a bank pot if it
    // took a rail on the way, a second-pot bonus, the order bonus — and locks
    // in everything the stroke has done up to now. The presenter shows each
    // one beside its cause: the value at the pocket, the bank at the rail.
    // A BANK IS A RUN OFF A RAIL INTO THE POCKET (from review: a ball that
    // brushed the jaw on its way in was paid as a bank). The last rail it took
    // has to be at least RULES.multiplier.bankMinRun from the pocket it drops in.
    const run = ball.lastRail ? Math.hypot(ball.lastRail.x - pocket.x, ball.lastRail.z - pocket.z) : 0;
    const banked = (ball.railsThisStroke || 0) > 0 && run >= RULES.multiplier.bankMinRun;
    if (game.midStroke && ball.knockedByBall) game.strokeCombos = (game.strokeCombos || 0) + 1;
    const paid = game.midStroke
      ? rules.pot(ball.number, {
          banked,
          at: { x: pocket.x, z: pocket.z, kind: 'pocket', ref: pocket },
          bankAt: banked ? ball.lastRail : null
        })
      : rules.pot(ball.number);
    if (game.midStroke) {
      for (const event of paid.events) scored(() => event);
      shotAchievements(paid.events[paid.events.length - 1]);
    }
    tutorial.notify('potted', { ball, pocket, paid, bounces: player.bouncesUsed });
    gridPulse(pocket.x, pocket.z, 1);
    if (!game.headless && !tutorial.running) {
      const last = game.midStroke && rules.filled;
      juice.beam({ x: pocket.x, z: pocket.z, kind: last ? 'last' : rules.mult > 1 ? 'mult' : 'pot' });
      if (last) juice.followLast({ x: pocket.x, z: pocket.z });
    }

    engine.zoomPunch();
    engine.shake(10);
    if (!feed.enabled && !game.practice) {
      // Lessons and headless runs keep the short version: one figure, thrown
      // clear of the pocket toward the middle of the table.
      const len = Math.hypot(pocket.x, pocket.z) || 1;
      audio.chainNote(game.chain.count + 2);
      engine.hitStop(TIME.hitStopCrit);
      fx.shockwave(pocket.x, pocket.z, PALETTE.lip, 5.5, 0.5);
      fx.floatText(pocket.x - (pocket.x / len) * 2.6, pocket.z - (pocket.z / len) * 2.6, `+${paid.value.toLocaleString()}`, 'crit');
    }

    removeBall(ball, pocket);
  },

  /** A Bomb Shot goes off (PhysicsSystem.blast): light, a boom, and a shove. */
  bomb({ x, z, radius, balls }) {
    engine.shake(22);
    engine.zoomPunch(FEEL.zoomPunch * 2);
    gridPulse(x, z, 1.4);
    // the fire front is drawn by juice.blast; no full-screen flash, which read
    // as the whole table glowing at once (review)
    fx.burst(x, z, 30, PALETTE.scoreMultHot, 14, 0.9);
    juice.blast({ x, z, radius, balls });
    audio.playerDeath?.();
  },

  /** The cue ball down a pocket. The stroke pays nothing. */
  scratch({ player: p, pocket }) {
    if (!game.midStroke && game.state !== 'cleared') return;
    if (p.scratchGuard > 0) return;
    p.scratchGuard = 0.6;
    rules.scratch();
    analytics.scratch(); // analytics
    feed.voidShot();
    engine.shake(14);
    engine.zoomPunch();
    gridPulse(pocket.x, pocket.z, 0.8);
    fx.shockwave(pocket.x, pocket.z, PALETTE.bad, 7, 0.55);
    if (momentsOn()) {
      moments.scratch({
        pocket,
        spawn: { x: rooms.layout.spawn.x, z: spawnZ() },
        setCueVisible: (on) => {
          p.group.visible = on && p.alive;
        },
        cueShown: () => p.aimRenderer.cue.group.visible
      });
      // The next shot starts pointing straight up the table, where the cue
      // takes form.
      input.setHeading(0, -1);
    } else {
      audio.playerHurt();
      fx.floatText(pocket.x, pocket.z, 'SCRATCH', 'splat');
      hud.showBanner('Scratch', 'Your own ball went in — this shot pays nothing', 1.9);
    }
    // Back to the spot, at rest. The stroke ends here.
    p.vx = 0;
    p.vz = 0;
    p.placeAt(rooms.layout.spawn.x, spawnZ());
    tutorial.notify('scratch', { pocket });
  },

  /* --- the lit objects ------------------------------------------------ */
  /**
   * A pick-up or a hazard. One form, two meanings: mint helps you, red costs
   * you. Only the cue ball triggers them — an object ball rolling over a mine
   * would make routing unreadable, and half the point of the felt is that YOUR
   * ball's path is the thing you are choosing.
   */
  objectHit({ object, body, isCue }) {
    if (!object.armed || !isCue) return;
    // a void shot cannot be doubled: the ring stays dark, and armed for the next
    // shot (from review: it lit up after a foul, which counted for nothing)
    if (rules.scratched && object.kind === 'double') return;
    rooms.table.consume(object);
    const colour = object.color;
    fx.shockwave(object.x, object.z, colour, 5, 0.42);
    fx.burst(object.x, object.z, 18, colour, 12, 0.9);
    tutorial.notify('object', { object });

    switch (object.kind) {
      case 'double': {
        const event = scored(() => rules.gold({ x: object.x, z: object.z, kind: 'zone', ref: object }));
        game.strokeTookGreen = true;
        audio.pyre?.();
        if (!feed.enabled) fx.floatText(object.x, object.z, `×${event ? event.mult : rules.multiplier}`, 'crit');
        return;
      }
      case 'freeze': {
        const charges = rules.grantFreeze();
        audio.boonPick?.();
        engine.zoomPunch();
        fx.floatText(object.x, object.z, `FREEZE ×${charges}`, 'crit');
        // THE FIRST TIME, it waits to be read (from review). Not now: mid-shot
        // a tap IS a freeze, so a banner waiting for a tap would spend the
        // charge just picked up. It waits for the table to stop instead.
        if (!freezeTaught()) game.teachFreeze = true;
        else hud.showBanner('Freeze frame', 'Tap FREEZE, bottom right, while the table is still moving', 2);
        return;
      }
      case 'upgrade': {
        game.pendingBoons += 1;
        audio.boonPick?.();
        fx.floatText(object.x, object.z, 'UPGRADE', 'crit');
        return;
      }
      case 'shot': {
        // the extra shot is seen arriving in the counter (from review)
        // what the counter shows before it (the shot in flight already spent)
        const before = shotsShown();
        rules.grantStroke();
        audio.boonPick?.();
        fx.floatText(object.x, object.z, '+1 SHOT', 'crit');
        flyShotToCounter(object, before);
        return;
      }
      case 'kicker': {
        audio.wallSplat();
        engine.shake(12);
        engine.zoomPunch();
        fx.floatText(object.x, object.z, 'KICKER', 'splat');
        kickBack(object);
        return;
      }
      case 'mine':
      default: {
        audio.wallSplat();
        engine.shake(14);
        engine.zoomPunch();
        if (!game.tutorialGuard) voidShot('Mine');
      }
    }
  },

  /* --- player events ------------------------------------------------- */
  playerRebound(event) {
    const { player: p, x, z, speed, kind } = event;
    audio.rebound(clamp(speed / PLAYER.launchSpeed, 0, 1));
    engine.shake(speed * 0.4);

    // EVERY RAIL IS A RUNG.
    //
    // Banking is the cheapest way to build a multiplier and the most skillful,
    // so it pays on contact rather than on some later condition. A dying kiss
    // does not count — but the bar sits just under the creep threshold, since
    // below that a ball is already being dragged to a stop and cannot ladder
    // its way up on cushions for free.
    if (speed > RULES.creepSpeed - 1) {
      scored(() => rules.bank({ x, z, nx: event.nx, nz: event.nz, kind: 'wall' }));
    }

    if (kind === 'bumper') {
      bumperKick(p);
      audio.bumper();
      fx.burst(x, z, 12, PALETTE.lip, 11, 0.8);
      fx.shockwave(x, z, PALETTE.lip, 2.6, 0.3);
    } else {
      fx.burst(x, z, 5, PALETTE.railGlow, speed * 0.3, 0.6);
    }

    boons.onRebound(event);
  },

  playerLaunch(event) {
    const p = event.power ?? 1;
    audio.slingshot(p);
    fx.burst(event.x, event.z, 8 + Math.round(p * 16), PALETTE.player, event.speed * 0.3, 0.7);
    fx.shockwave(event.x, event.z, PALETTE.player, 1.8 + p * 3.4, 0.22 + p * 0.16);
    engine.shake(event.speed * p * 1.3);
    if (p > 0.75) {
      engine.zoomPunch();
      engine.hitStop(TIME.hitStop * 0.7);
    }
    // The advice is over the moment the shot is chosen.
    retireCoachRoute();
    tutorial.notify('launch', {
      power: p,
      turned: game.lastTurn || 0,
      dirX: event.dirX ?? 0,
      dirZ: event.dirZ ?? 0
    });
    boons.onLaunch(event);
  },

  playerDash() {
    audio.rebound(0.4);
  },

  playerTouched({ player: p, enemy }) {
    if (game.tutorialGuard) return;
    if (game.graceTimer > 0) return;
    if (p.touchTimer > 0) return;
    if (!enemy.hostile) return;
    enemy.hostile = false;
    voidShot('Kickback');
    p.touchTimer = PLAYER.touchInterval;
  },

  playerDamaged({ player: p, amount }) {
    audio.playerHurt();
    engine.shake(amount * 1.4);
    hud.flashDamage();
    fx.floatText(p.x, p.z, `-${Math.round(amount)}`, 'splat');
  },

  playerDeath() {
    // the run is over: nothing to continue
    clearRun();
    audio.playerDeath();
    engine.shake(24);
    engine.zoomPunch(FEEL.zoomPunch * 2);
    fx.burst(player.x, player.z, 40, PALETTE.player, 16, 2);
    game.state = 'dead';
    game.deathTimer = 2.4;
    hud.showBanner('Run Over', `Out of lives on table ${game.level}`, 2.4);
  },

  projectileHit({ projectile, player: p }) {
    fx.burst(projectile.x, projectile.z, 8, PALETTE.bad, 7, 0.7);
    if (game.tutorialGuard) {
      hud.flashDamage();
      engine.shake(6);
      return;
    }
    voidShot('Hit');
  },

  projectileExpired({ projectile }) {
    fx.burst(projectile.x, projectile.z, 4, PALETTE.bad, 4, 0.5);
  },

};

/* ------------------------------------------------------------------ *
 * Run / room flow
 * ------------------------------------------------------------------ */

/** What a door promises, spelled out before the player commits the shot. */
function doorLabelText(door) {
  switch (door.reward.id) {
    case 'boon':
      return `${door.phase} boon`;
    case 'repair':
      return '+1 life';
    case 'stroke':
      return `+${PROGRESSION.statRewards.stroke} shot every room`;
    case 'freeze':
      return `+${PROGRESSION.statRewards.freeze} freeze`;
    case 'ricochet':
      return `+${PROGRESSION.statRewards.bounce} bounce`;
    default:
      return door.reward.label;
  }
}

const cssHex = (value) => `#${value.toString(16).padStart(6, '0')}`;

/**
 * ONE LINE PER PIECE OF NEWS (review round 4: "In Order" and "All in order"
 * read as the same thing twice). An unlock that comes with the achievement
 * for the same feat folds into that achievement's line.
 */
function mergeNews(lines) {
  const out = [];
  for (const ln of lines) {
    const same = out.find((o) => o.title.toLowerCase().replace(/^all /, '') === ln.title.toLowerCase().replace(/^all /, ''));
    if (same) same.sub = [same.sub, ln.sub].filter(Boolean).join(' · ');
    else out.push({ ...ln });
  }
  return out;
}

/**
 * The mission is filled. Pay for every stroke left in the budget — the skill
 * income — put the scorecard up, and open the exits.
 */
function completeRoom() {
  if (game.state === 'cleared') return;
  game.state = 'cleared';
  const shownRun = rules.snapshot().displayScore;
  const result = rules.endRoom();
  // THE FINISH CARRIES ITS OWN NEWS (review: CLEAR! covered "All in order").
  // What this clear earns, an achievement or an unlock, is stamped in under
  // CLEAR! instead of popping up somewhere the slam then covers.
  const finishing = momentsOn() && !game.headless && !!juice.on('finish');
  const lines = [];
  if (finishing) game.finishLines = lines;
  recordTable(result, true);
  gridPulse(0, 0, 1);
  if (!momentsOn()) audio.roomClear();
  engine.zoomPunch(FEEL.zoomPunch * 1.4);
  // SWEEPING A ROOM IN ORDER IS WHAT UNLOCKS BEING ASKED TO. The mode is a
  // promise to do something harder, and a promise you have never kept once is
  // not a difficulty setting, it is a trap with a menu entry.
  if (result.swept && !strictOrder.unlocked) {
    strictOrder.unlock();
    if (finishing) lines.push({ kicker: 'Unlocked', title: 'All in order', sub: 'Strict Order is in Modes now' });
    else hud.showBanner('All in order', 'Strict Order unlocked in Modes — the order stops being optional', 2.6);
  }
  game.finishLines = null;
  // AN ACHIEVEMENT NEVER SITS ON CLEAR! (review round 3): one the last shot
  // earned, already shown at the pot, steps aside and is said again under
  // CLEAR! with the rest of the news
  if (finishing) {
    const said = new Set(lines.map((l) => l.title));
    const earned = (game.strokeAch || []).filter((a) => !said.has(a.name)).map((a) => ({ kicker: 'Achievement', title: a.name, sub: '' }));
    lines.unshift(...earned);
    hud.holdAchievements(true);
  }
  openExits();
  const data = { ...tableResult(result), filled: true };
  // THE FINISH (juice): CLEAR! heads the result itself, with its news under
  // it (Moments.clear, d.finish); one screen, dismissed by its buttons
  if (finishing) data.finish = { lines: mergeNews(lines) };
  juice.release();
  showRoomResult(data, shownRun);
}

/** What the end-of-table moment and card show: the ledger, the target, the payout. */
function tableResult(result) {
  return {
    level: game.level,
    ledger: rules.ledger,
    roomScore: result.roomScore,
    runScore: result.runScore,
    target: result.target,
    beaten: result.beaten,
    rack: rules.mission?.rack || 0,
    ballsDown: rules.ballsDown || 0,
    payout: result.payout,
    earned: result.earned,
    cashFrom: result.cashFrom,
    cash: result.cash,
    livesFrom: result.livesFrom,
    lives: result.lives,
    choices: exitChoices()
  };
}

/**
 * NO LIVES LEFT (round 10): the run is over once the table's moment has shown
 * why. Its own panel says how far the run got and what it scored against your
 * best, and nothing starts again until you pick New run or Home.
 */
function runOver() {
  clearRun();
  engine.shake(14);
  engine.zoomPunch(FEEL.zoomPunch * 1.4);
  moments.runEnd({
    kind: 'over',
    level: game.level,
    tables: TABLES.length,
    runScore: rules.runScore,
    bestBefore: game.bestBefore || 0,
    actions: [
      { name: 'New run', detail: 'Table 1', primary: true, pick: () => leaveRunEnd(startRun) },
      { name: 'Home', pick: () => leaveRunEnd(goHome) }
    ]
  });
}

/**
 * THROUGH TABLE 12 (round 10): the run's end is marked before the shop. Keep
 * going and the shop opens as ever, then new tables without end; Finish run
 * ends it here, its score banked.
 */
function runFinale() {
  return moments.runEnd({
    kind: 'complete',
    level: game.level,
    tables: TABLES.length,
    runScore: rules.runScore,
    bestBefore: game.bestBefore || 0,
    actions: [
      { name: 'Keep going', detail: `Table ${game.level + 1} · new every time`, primary: true, resume: true },
      {
        name: 'Finish run',
        pick: () => {
          clearRun();
          leaveRunEnd(goHome);
        }
      }
    ]
  });
}

/**
 * QUIT RUN (round 17, from review): a dialog asks first, unless the player
 * ticked "Don't ask me again". Returns false when they stay.
 */
const QUIT_ASK_KEY = 'lightline-quit-noask-v1';
async function quitRun() {
  let ask = true;
  try {
    ask = localStorage.getItem(QUIT_ASK_KEY) !== '1';
  } catch {
    /* private mode: always ask */
  }
  if (ask) {
    const r = await moments.confirm({
      title: 'Quit this run?',
      text: 'You’ll go back to the main menu and lose this run’s progress.',
      yes: 'Yes, quit',
      no: 'No, keep playing'
    });
    if (r.dontAsk) {
      try {
        localStorage.setItem(QUIT_ASK_KEY, '1');
      } catch {
        /* private mode */
      }
    }
    if (!r.yes) return false;
  }
  clearRun();
  leaveRunEnd(goHome);
  return true;
}

/** The same table again, a fresh rack: a run goes on only past a cleared table. */
function retryTable() {
  game.introUp = false;
  moments.closeIntro();
  game.chain.count = 0;
  game.launchHits = 0;
  boons.clearFields();
  fx.clearTexts();
  hud.setDoors([]);
  hud.hideScorecard();
  moments.closeClear();
  game.scoreHold = null;
  rooms.generate(game.level);
  callPocket(null);
  beginMission();
  player.placeAt(rooms.layout.spawn.x, spawnZ());
  game.state = 'playing';
  game.phase = 'aim';
  game.midStroke = false;
  input.setHeading(0, -1);
  saveRun();
  // its card was read the first time; the rule chip goes straight to the corner
  game.skipIntroCard = true;
  showRoomBanner();
}

/** Off the end-of-run panel, to a new run or home. */
function leaveRunEnd(next) {
  moments.closeClear();
  hud.hideScorecard();
  next();
}

/** To the home screen, a table racked behind it as at boot. */
function goHome() {
  openMenu();
  startRun();
}

/**
 * The end of a table: the moment if it can play, the plain card if not. The
 * HUD's run total is held at what it showed until the table total lands in it.
 */
function showRoomResult(data, shownRun) {
  // a replayed table is on its own: no shop, no run to end
  // (round 11) it pays stars, not cash, and costs no heart
  // CLEAR IT TO GO ON (round 15, from review): balls left cost a heart and
  // the same table is played again, a fresh rack, until it is cleared
  if (!game.replay && !data.filled && data.lives > 0) {
    data = {
      ...data,
      choices: [],
      // (round 16) Try again is the one big button; Quit run, smaller,
      // ends the run (asking once) and goes home
      actions: [
        { name: 'Try again', detail: `Table ${game.level}`, primary: true, pick: retryTable },
        { name: 'Quit run', pick: quitRun }
      ],
      nextLabel: 'Clear it to go on'
    };
  }
  if (game.replay) {
    const n = game.replay;
    data = { ...data, lives: Math.max(1, data.lives), payout: [], single: true, stars: game.lastStars, onStarsShown: () => hud.setSingle(loadTableBests()[n]?.stars || {}), choices: replayChoices(n), nextLabel: 'What next' };
  }
  if (!momentsOn()) {
    flushAchievements();
    hud.showScorecard(data);
    if (data.lives <= 0) game.on.playerDeath();
    return;
  }
  hud.hideBanner();
  game.scoreHold = shownRun;
  // The corner's cash and lives change only when the moment shows them change.
  game.cashHold = data.cashFrom;
  game.livesHold = data.livesFrom;
  const go = () => {
    // AN ACHIEVEMENT NEVER SITS ON THE SCORE SCREEN (from review): the one
    // up fades as the screen comes in, and any earned from here on (the
    // table's result, a buy in the shop) wait for the next table to open
    game.achHeldByCutIn = false;
    hud.holdAchievements(true);
    moments.clear({
      ...data,
      // The exits are replaced by the shop: the next table is a button in it.
      // a replay ends on its own choices; a table left with balls on it is
      // played again (round 15); a cleared one goes on to the shop
      choices: game.replay || !data.filled ? data.choices : [],
      actions: data.actions,
      shownRun,
      onTotal: () => (game.scoreHold = null),
      // the hearts let go here too: a table beaten loses none, and a heart
      // bought in the shop has to show in the corner (round 11)
      onCashLanded: () => {
        game.cashHold = null;
        game.livesHold = null;
      },
      onLifeLost: () => (game.livesHold = null),
      // no lives left: the moment ends on the last life breaking, not the shop
      shop: data.lives > 0 && !game.replay && data.filled ? openShop() : null,
      finale: data.lives > 0 && !game.replay && data.filled && game.level === TABLES.length ? runFinale : null,
      onRunOver: data.lives > 0 ? null : runOver
    });
  };
  // ...but one earned on the shot that ended the table gets long enough to
  // be read before the screen takes over
  const wait = hud.achievementReadLeft(MOMENTS.achievementRead * 1000);
  if (wait > 0) setTimeout(go, wait);
  else go();
}

/**
 * A table is over: what it means for the bests. CLEARED is every ball down
 * (from review); the target decides the cash and whether a life is lost.
 */
function recordTable(result, cleared) {
  // the shot an Extra Life cost is paid once this table is over
  game.shotDebt = 0;
  if (game.headless) return;
  // a table played on its own is not a run: its score is not a run's best
  if (!game.replay) saveBest(cleared ? game.level : 0, rules.runScore);
  const stars = { t: !!result.beaten, a: !!cleared, o: !!cleared && !rules.orderBroken };
  const before = loadTableBests()[game.level]?.stars || {};
  game.lastStars = { ...stars, was: { ...before } };
  saveTableBest(game.level, result.roomScore, cleared, stars);
  // earned on the last pot already; this only catches a clear no pot made
  if (cleared) for (const id of tableAchievementIds()) achievements.unlock(id);
}

/** What clearing this table earns. */
function tableAchievementIds() {
  return game.level === 1 ? ['table1'] : game.level === 6 ? ['table6'] : game.level === TABLES.length ? ['table12'] : [];
}

/* ------------------------------------------------------------------ *
 * THE SHOP — between every table, in CASH.
 *
 * Cash is the one thing that carries over (points are each table's test), and
 * it is scarce: most shops you can afford one thing, or skip it to save and
 * earn interest. Three actions, decided in review: BUY a card, HOLD a card
 * (it waits in the next shop; cards you don't hold are gone), or REROLL.
 * ------------------------------------------------------------------ */
const shopRun = { owned: [], bought: [], held: null };

/** Achievements earned on this device; each one shows as it is earned. */
const achievements = new Achievements();
achievements.onUnlock = (a) => {
  if (game.headless) return;
  // kept for the finish screen, should this stroke clear the table
  (game.strokeAch ||= []).push(a);
  // earned by the clear itself: said on the finish screen (completeRoom)
  if (game.finishLines) {
    game.finishLines.push({ kicker: 'Achievement', title: a.name, sub: '' });
    audio.boonPick?.();
    return;
  }
  hud.achievement(a, { all: openAchievementsInRun });
  audio.boonPick?.();
};

/**
 * THE POT THAT EARNS ONE SHOWS IT (from review: "it should pop up when you
 * take the action that earns you the achievement"). Worked out as each pot
 * locks the shot in, and shown when the feed puts that pot's plate up, so it
 * arrives with the ball on the table that earned it and never before the
 * player has seen why (law 8). Anything the feed did not get to is shown when
 * the shot ends. Not in the lessons or a practice table: those are rehearsals.
 */
const pendingAch = new Set();
function shotAchievements(last) {
  if (game.practice || game.tutorialGuard || tutorial.running) return;
  const kinds = new Set(rules.events.slice(0, rules.lockedCount).map((e) => e.kind));
  if (kinds.has('bankPot')) pendingAch.add('bank');
  if (kinds.has('kiss')) pendingAch.add('assist');
  if (kinds.has('multiPot')) pendingAch.add('inone');
  if (kinds.has('zone')) pendingAch.add('zone');
  if (rules.strokeScore >= 300) pendingAch.add('big');
  // THE LAST BALL DOWN CLEARS THE TABLE (from review: a table's goal is to
  // sink every ball on it), and with the order never broken, in order
  if (rules.filled) {
    for (const id of tableAchievementIds()) pendingAch.add(id);
    if (!rules.orderBroken) pendingAch.add('order');
  }
  if (last && feed.enabled) last.onShown = flushAchievements;
  else flushAchievements();
}

function flushAchievements() {
  for (const id of pendingAch) achievements.unlock(id);
  pendingAch.clear();
}

function openShop() {
  analytics.ev('shop_open', { cash: rules.cash }); // analytics
  const S = RULES.shop;
  let rerolls = 0;
  const card = (u, held = false) => ({ id: u.id, name: u.name, text: u.text, rarity: u.rarity, price: u.price, sold: false, held, u });
  const ownedIds = () => new Set(shopRun.owned.filter((u) => !u.stack).map((u) => u.id));
  // An authored table can set the shelf its shop opens with (a new player's
  // first shops are chosen, not rolled); rerolls are random as ever.
  let curated = rooms.authored?.shop || null;
  const shelf = (keepHeld) => {
    const held = keepHeld && shopRun.held ? [card(shopRun.held, true)] : [];
    const skip = ownedIds();
    if (shopRun.held) skip.add(shopRun.held.id);
    const chosen = (curated || []).map((id) => UPGRADES.find((u) => u.id === id)).filter((u) => u && !skip.has(u.id)).slice(0, S.slots - held.length);
    curated = null;
    for (const u of chosen) skip.add(u.id);
    const items = held.concat(chosen.map((u) => card(u)), rollShelf(skip, S.slots - held.length - chosen.length).map((u) => card(u)));
    // A HEART IS ALWAYS ON OFFER once one is lost (round 12): Extra Life
    // takes the last rolled place on the shelf
    const life = UPGRADES.find((u) => u.id === 'extra-life');
    if (rules.lives < rules.livesMax && !items.some((it) => it.id === life.id)) {
      const at = items.map((it) => !it.held).lastIndexOf(true);
      if (at >= 0) items[at] = card(life);
    }
    return items;
  };
  const ctx = () => ({ rules, game, player, boons });
  const api = {
    cash: () => rules.cash,
    items: shelf(true),
    rerollPrice: () => S.reroll + S.rerollStep * rerolls,
    reroll() {
      if (!rules.spend(api.rerollPrice())) return false;
      rerolls += 1;
      analytics.ev('reroll'); // analytics
      // a held card stays put through a reroll
      const keep = api.items.filter((it) => it.held && !it.sold);
      api.items = keep.concat(shelf(false).filter((it) => !keep.some((k) => k.id === it.id)).slice(0, S.slots - keep.length));
      audio.doorOpen?.();
      return true;
    },
    // a card that would do nothing right now (a full meter, full lives) can't be bought
    usable: (item) => !item.u.available || item.u.available(ctx()),
    canBuy: (item) => !item.sold && rules.cash >= item.price && api.usable(item),
    buy(item) {
      if (!api.canBuy(item) || !rules.spend(item.price)) return false;
      item.sold = true;
      item.boughtHere = true;
      // buying the card you held this visit gives the hold fee back
      if (item.held) {
        if (item.heldHere) rules.cash += S.hold;
        item.held = item.heldHere = false;
        shopRun.held = null;
      }
      applyUpgrade(item.u, ctx());
      achievements.unlock('buy');
      analytics.ev('buy', { item: item.id, price: item.price }); // analytics
      if (!item.u.consumable) shopRun.owned.push(item.u);
      shopRun.bought.push(item.name);
      audio.boonPick?.();
      return true;
    },
    /** Take a purchase back, before leaving the shop: the money comes back. */
    unbuy(item) {
      if (!item.sold || !item.boughtHere) return false;
      item.sold = item.boughtHere = false;
      removeUpgrade(item.u, ctx());
      const at = shopRun.owned.lastIndexOf(item.u);
      if (at >= 0) shopRun.owned.splice(at, 1);
      const b = shopRun.bought.lastIndexOf(item.name);
      if (b >= 0) shopRun.bought.splice(b, 1);
      rules.cash += item.price;
      audio.doorOpen?.();
      return true;
    },
    holdPrice: S.hold,
    canHold: (item) => !item.sold && !item.held && !shopRun.held && rules.cash >= S.hold,
    hold(item) {
      if (!api.canHold(item) || !rules.spend(S.hold)) return false;
      item.held = item.heldHere = true;
      shopRun.held = item.u;
      audio.boonPick?.();
      return true;
    },
    /** Let go of a hold made this visit: the fee comes back. */
    unhold(item) {
      if (!item.held || !item.heldHere) return false;
      item.held = item.heldHere = false;
      shopRun.held = null;
      rules.cash += S.hold;
      audio.doorOpen?.();
      return true;
    },
    next() {
      analytics.ev('shop_next', { bought: shopRun.bought.length }); // analytics
      const held = shopRun.held ? `Held · ${shopRun.held.name}` : '';
      const bought = shopRun.bought.length ? `Bought · ${shopRun.bought.join(' · ')}` : '';
      game.rewardNote = [bought, held].filter(Boolean).join('   ');
      shopRun.bought = [];
      moments.closeClear();
      game.scoreHold = null;
      advanceRoom();
    }
  };
  return api;
}

/**
 * Out of shots with balls still standing. The table ends here all the same:
 * what decides it is the TARGET, so a strong table can still be beaten with
 * balls left, and a weak one costs a life.
 */
function failRoom() {
  if (game.state === 'cleared') return;
  game.state = 'cleared';
  const shownRun = rules.snapshot().displayScore;
  const result = rules.endRoom();
  recordTable(result, false);

  audio.playerDeath?.();
  engine.shake(18);
  engine.zoomPunch(FEEL.zoomPunch * 1.6);
  for (const ball of game.enemies) {
    if (!ball.alive || ball.number <= 0) continue;
    fx.shockwave(ball.x, ball.z, ENEMY_COLOR[ball.type], 4.5, 0.5);
  }

  openExits();
  juice.release();
  showRoomResult({ ...tableResult(result), filled: false }, shownRun);
}

function openExits(title, sub) {
  // THE SHOP REPLACED THE EXIT DOORS (round 12): with the moments on, the
  // table ends without them; they drew two boxes on the top rail that meant
  // nothing. The plain scorecard (moments off) still picks a door.
  if (momentsOn()) {
    rooms.cleared = true;
    return;
  }
  rooms.openExits();
}

/** The reward name a button shows, short enough to be a label. */
function doorName(door) {
  switch (door.reward.id) {
    case 'boon':
      return 'Upgrade';
    case 'repair':
      return 'Repair';
    case 'stroke':
      return 'More shots';
    case 'freeze':
      return 'Freeze frame';
    case 'ricochet':
      return 'Bounce';
    default:
      return 'Onward';
  }
}

/**
 * One button per exit, in the exit's own color.
 *
 * The doors still exist in the room — they are what carries the reward and
 * decides the next level — but the player no longer has to shoot the cue ball
 * into one, because at the end of a room there is no cue ball on the table to
 * shoot. See HUD.showScorecard.
 */
function exitChoices() {
  return rooms.doors.map((door) => ({
    name: doorName(door),
    detail: doorLabelText(door),
    color: cssHex(door.color),
    pick: () => handleDoorEntered(door)
  }));
}

function handleRoomClear() {
  // Kept for the RoomManager handler contract; the mission decides clears now.
  if (game.practice) return;
  completeRoom();
}

/**
 * What the exit just gave you. With the moments on it is carried onto the
 * transition's cover, under the next room's number, instead of a banner that
 * would sit on top of the table changing.
 */
function announceReward(title, sub, duration) {
  if (momentsOn()) {
    game.rewardNote = `${title} · ${sub}`;
    return;
  }
  hud.showBanner(title, sub, duration);
}

function handleDoorEntered(door) {
  audio.doorOpen();
  hud.setDoors([]);
  hud.hideScorecard();
  moments.closeClear();
  game.scoreHold = null;
  fx.shockwave(door.x, door.z, door.color, 6, 0.5);
  fx.burst(door.x, door.z, 22, door.color, 12, 1.2);

  if (door.reward.id === 'boon') {
    openBoonModal(door.phase);
    return;
  }

  switch (door.reward.id) {
    case 'repair':
      rules.gainLife(1);
      announceReward('Extra life', '+1 life', 1.6);
      break;
    case 'stroke':
      game.strokeBonus += PROGRESSION.statRewards.stroke;
      announceReward('More Shots', `+${PROGRESSION.statRewards.stroke} shot every room`, 1.8);
      break;
    case 'freeze':
      rules.grantFreeze(PROGRESSION.statRewards.freeze);
      announceReward('Freeze frame', `+${PROGRESSION.statRewards.freeze} charges`, 1.6);
      break;
    case 'ricochet':
      boons.addRunBonus({ maxBounces: PROGRESSION.statRewards.bounce });
      announceReward('Bounce', `+${PROGRESSION.statRewards.bounce} wall bounce`, 1.6);
      break;
    default:
      break;
  }
  advanceRoom();
}

/* ------------------------------------------------------------------ *
 * STRICT ORDER — a mode, remembered, and never the default.
 *
 * Three states in one stored value: absent means the player has never swept a
 * room in order, so the mode is not offered at all; '0' means unlocked and
 * off; '1' means on. One key, because two keys for one idea is how a mode ends
 * up both locked and switched on.
 * ------------------------------------------------------------------ */
const strictOrder = {
  on: RULES.order.strict,
  unlocked: false,
  _read() {
    try {
      return localStorage.getItem(RULES.order.storageKey);
    } catch {
      return null;
    }
  },
  _write(value) {
    try {
      localStorage.setItem(RULES.order.storageKey, value);
    } catch {
      /* private mode — the mode lasts this session and no longer */
    }
  },
  load() {
    const stored = this._read();
    this.unlocked = stored !== null;
    this.on = stored === '1';
    return this;
  },
  unlock() {
    if (!this.unlocked) {
      this.unlocked = true;
      this._write('0');
    }
  },
  set(on) {
    if (!this.unlocked) return false;
    this.on = !!on;
    this._write(this.on ? '1' : '0');
    return true;
  }
}.load();

/**
 * Deal this room's mission. ONE PLACE, because there are two ways into a room —
 * the first of a run and every one after it — and the mode flags belong to the
 * run rather than to either path. They were passed at one of the two, which
 * meant Strict Order was on everywhere except the room where a player would
 * first meet it.
 */
function beginMission() {
  refillAbilities();
  // The room's own mission (an authored table's rack, shots and target, or
  // the ramp's), with the run's extra shots and the strict-order mode on top.
  rules.beginRoom(game.level, {
    ...rooms.mission,
    strictOrder: strictOrder.on,
    // a heart bought in the shop is paid for with a shot on the next table
    strokes: Math.max(1, rooms.mission.strokes + (game.strokeBonus || 0) - (game.shotDebt || 0))
  });
  analytics.tableStart(); // analytics
}

function openBoonModal(phase) {
  game.state = 'modal';
  engine.pause();
  input.cancel();
  player.hideTrajectory();
  const offers = boons.rollOffer(BOONS.offerCount, rooms.rng, phase);
  modal.show(
    offers,
    (offer) => {
      if (offer) {
        boons.grant(offer);
        audio.boonPick();
        hud.setBuild(boons.owned);
      }
      engine.resume();
      if (game.pendingBoons > 0) {
        game.pendingBoons -= 1;
        openBoonModal(null);
        return;
      }
      advanceRoom();
    },
    { level: game.level, phase }
  );
}

function advanceRoom() {
  // An upgrade pocket buys a boon pick, cashed on the way out of the room.
  if (game.pendingBoons > 0) {
    game.pendingBoons -= 1;
    openBoonModal(null);
    return;
  }
  // A NEW CONTROL IS TAUGHT BEFORE THE TABLE THAT NEEDS IT (from review).
  const teach = teachDue(game.level + 1);
  if (teach) {
    startPractice(teach, advanceRoom);
    return;
  }

  const swap = () => {
    juice.release();
    hud.root.classList.remove('practicing');
    game.level += 1;
    game.introUp = false;
    moments.closeIntro();
    game.chain.count = 0;
    game.launchHits = 0;
    game.pendingBoons = 0;
    boons.clearFields();
    fx.clearTexts();
    hud.setDoors([]);
    hud.hideScorecard();
    moments.closeClear();
    game.scoreHold = null;

    rooms.generate(game.level);
    callPocket(null);
    beginMission();
    player.placeAt(rooms.layout.spawn.x, spawnZ());
    game.state = 'playing';
    game.phase = 'aim';
    game.midStroke = false;
    input.setHeading(0, -1);
    saveRun();
  };
  // THE WALK TO THE NEXT TABLE. The new one is built while the screen is
  // covered, and its mission is stated once it is fully in view.
  if (momentsOn()) {
    game.state = 'transition';
    const note = game.rewardNote;
    game.rewardNote = null;
    moments.transition({ from: game.level, to: game.level + 1, note, swap }).then(showRoomBanner);
    return;
  }
  swap();
  showRoomBanner();
}

/* ------------------------------------------------------------------ *
 * Practice: a new control, tried before the table that needs it
 * ------------------------------------------------------------------ */

/**
 * Which control, if any, wants teaching before table `next` (from review: a
 * card that introduces it, then a table to try it on as often as you like).
 * Freeze is due before the first table with ice on it, or as soon as the run
 * has freeze in hand some other way (bought in the shop, Ice Box, Frostbite).
 */
function teachDue(next) {
  if (game.headless || game.practice || freezeTaught()) return null;
  const ice = TABLES[next - 1]?.objects?.some((o) => o.kind === 'freeze');
  const owned = rules.freezeCharges > 0 || rules.perks.icebox || rules.perks.frostbite;
  return ice || owned ? 'freeze' : null;
}

/** The card, then the practice table; `then` carries on to the real one. */
function startPractice(kind, then) {
  const t = TEACH[kind];
  // the table is set up behind the card, so it is there when the card lifts
  moments.closeIntro();
  moments.closeClear();
  hud.hideScorecard();
  hud.setDoors([]);
  hud.setRule(null);
  fx.clearTexts();
  boons.clearFields();
  game.scoreHold = null;
  game.practice = { kind, then, freezes: 0, thisShot: 0, savedCharges: rules.freezeCharges };
  game.tutorialGuard = () => false;
  rooms.teardown();
  rooms.loadAuthored(t.practice, game.level);
  callPocket(null);
  rules.beginRoom(game.level, { ...rooms.mission, strictOrder: false });
  rules.freezeCharges = t.charges;
  player.placeAt(rooms.layout.spawn.x, spawnZ());
  game.state = 'playing';
  game.phase = 'aim';
  game.midStroke = false;
  input.setHeading(0, -1);
  // the score, mission and shots step aside already, behind the card
  hud.root.classList.add('practicing');
  game.introUp = true;
  moments
    .tableIntro({ kicker: t.kicker, name: t.name, rule: t.rule, stats: t.stats, media: t.demo, mediaAlt: t.demoAlt, go: t.go })
    .then(() => {
      game.introUp = false;
      showPractice('start');
    });
}

function showPractice(line) {
  const p = game.practice;
  if (!p) return;
  const t = TEACH[p.kind];
  hud.setPractice({
    title: t.title,
    line: t.lines[line],
    count: p.freezes ? t.count(p.freezes) : '',
    done: t.done,
    ready: p.freezes > 0,
    onDone: finishPractice
  });
}

/** A freeze landed: count it, and say what to do with it. */
function practiceFroze() {
  const p = game.practice;
  p.freezes += 1;
  p.thisShot += 1;
  showPractice('frozen');
}

/**
 * A practice shot is over. Nothing is spent or scored and the charges
 * refill. Sinking all three ends the practice (from review: "finish the
 * table, or continue to the next table").
 */
function practiceShotOver() {
  const p = game.practice;
  const t = TEACH[p.kind];
  rules.resetStroke();
  rooms.table.rearmForStroke();
  rules.strokesLeft = rules.mission.strokes;
  rules.freezeCharges = t.charges;
  if (!game.enemies.some((b) => b.alive)) {
    finishPractice();
    return;
  }
  showPractice(p.thisShot ? 'again' : p.freezes ? 'again' : 'missed');
  p.thisShot = 0;
}

/** Done: the control is taught, and the run goes on to its real table. */
function finishPractice() {
  const p = game.practice;
  if (!p || game.midStroke) return;
  markFreezeTaught();
  const then = p.then;
  // the practice layout stays until the next table is built under the cover
  endPractice({ keepLayout: true });
  // ONE CARD, NOT TWO (from review): the new-control card already said what
  // the next table is about, so it opens without its own card; its name
  // still flies to the corner.
  game.skipIntroCard = true;
  then?.();
}

/** Put the run back the way it was (also when a run is abandoned mid-practice). */
function endPractice({ keepLayout = false } = {}) {
  const p = game.practice;
  if (!p) return;
  rules.freezeCharges = p.savedCharges;
  game.practice = null;
  game.tutorialGuard = null;
  hud.setPractice(null);
  if (keepLayout) hud.root.classList.add('practicing');
}

/** Spawn height: PLAYER.spawnFromBottom of the table, measured up from the bottom. */
function spawnZ() {
  return ARENA.halfH - ARENA.height * PLAYER.spawnFromBottom;
}

/**
 * Lead with the lesson while there is still one to teach, and otherwise state
 * the mission — which is the one thing the player has to know to play.
 */
function showRoomBanner() {
  const seq = ++introSeq;
  // an achievement held through the score screen and the shop shows once the
  // table is in play: after its card when it has one (round 12: it sat on
  // the card), straight away when not
  const release = () => hud.holdAchievements(false);
  // EVERY ONE OF THESE INTRODUCES A RULE, so every one of them waits to be
  // read. They are not reports on something the player just watched; they are
  // the terms of the room, and a rule that scrolled past unread is a rule the
  // player does not have.
  // AN AUTHORED TABLE OPENS ON ITS OWN CARD (from review): the table, its
  // name (which is its rule, short), the rule in a sentence, balls and shots.
  // Tapping it away sends the name to the top-right corner, where it stays.
  const t = rooms.authored;
  // Not behind the title screen: the boot racks Table 1 under the menu, and a
  // card there would sit under it with a Play button of its own.
  if (t?.intro && menuOpen) return release();
  if (t?.intro && game.skipIntroCard) {
    game.skipIntroCard = false;
    hud.setRule(t.name, true);
    return release();
  }
  if (t?.intro && juice.on('banner') && !game.headless) {
    hud.setRule(null);
    game.introUp = true;
    const band = juice.banner({ kicker: game.replay ? `Table ${game.level} · Replay` : `Table ${game.level}`, title: t.name, sub: t.intro.sub, hold: 1300 });
    if (juice.on('banner') === 'bandOnly') {
      band.then(() => {
        if (seq !== introSeq) return;
        game.introUp = false;
        hud.setRule(t.name, true);
        release();
      });
      return;
    }
    band.then(() => seq === introSeq && !menuOpen && tableCard(t, release));
    return;
  }
  if (t?.intro) {
    // POLISH (rack): the balls rez in first, then the card arrives
    const rez = game.headless ? 0 : polish.rack(game.enemies, { ink: (b) => cssInk(inkOf(b)) });
    if (rez > 0) {
      hud.setRule(null);
      game.introUp = true;
      setTimeout(() => seq === introSeq && !menuOpen && tableCard(t, release), rez * 1000);
      return;
    }
    tableCard(t, release);
    return;
  }
  release();
  const lesson = TUTORIAL.lessons[game.level];
  if (lesson) {
    hud.showBanner(lesson.title, lesson.sub, HOLD);
    return;
  }
  const c = rules.mission;
  // The mission holds until it is tapped away. It is the terms of the room,
  // not a report on something already watched, and it decides every shot.
  hud.showBanner(`Table ${game.level}`, `${rules.snapshot().missionText} · ${c.strokes} shots`, HOLD);
}

/** A table's own card: its number, name, rule, balls and shots; tapped away. */
function tableCard(t, release) {
  hud.setRule(null);
  game.introUp = true;
  moments
    .tableIntro({
      // a replay says so (round 13): no hearts or shop, played for stars
      kicker: game.replay ? `Table ${game.level} · Replay` : `Table ${game.level}`,
      name: t.name,
      rule: t.intro.sub,
      images: (t.intro.art || []).map((a) => `./mechanics/${a}.png`),
      // the same facts on every card (from review): number, name, rule, balls, shots.
      // The target lives on the score bar, where it reads as points.
      stats: [`${rules.mission.rack} balls`, `${rules.strokesLeft} shots`, ...(game.shotDebt ? [`−${game.shotDebt} shot: Extra Life`] : [])],
      // the name IS the rule, so the card and the corner chip say the same thing
      chip: t.name,
      chipTo: () => hud.ruleChip
    })
    .then(() => {
      game.introUp = false;
      hud.setRule(t.name, true);
      release();
    });
}

/** Everything a fresh start clears, minus the room itself. */
function resetRunState() {
  endPractice();
  game.abilities = { spin: false, curveOwned: false, bombOwned: false, curve: 0, bomb: 0 };
  game.shot = { curve: 0, curveArmed: false, follow: 0, side: 0, bomb: false };
  clearHeld();
  juice.release();
  juice.tint(false);
  game.replay = null;
  hud.setSingle(null);
  game.skipIntroCard = false;
  game.achHeldByCutIn = false;
  introSeq++;
  boons.reset();
  boons.recompute();
  hud.setBuild(boons.owned);
  game.level = PROGRESSION.startRoom;
  game.chain.count = 0;
  game.chain.best = 0;
  game.launchHits = 0;
  game.pendingBoons = 0;
  game.strokeBonus = 0;
  game.introUp = false;
  moments.closeIntro();
  game.state = 'playing';
  game.phase = 'aim';
  game.midStroke = false;
  game.graceTimer = 0;
  hud.setDoors([]);
  hud.hideScorecard();
  rules.runScore = 0;
  rules.freezeCharges = 0;
  rules.perks = {};
  rules.paidStreak = 0;
  rules.cash = RULES.cash.start;
  rules.lives = RULES.lives.start;
  rules.livesMax = RULES.lives.max;
  game.shotDebt = 0;
  game.cashHold = null;
  game.livesHold = null;
  game.freezeHold = null;
  shopRun.owned = [];
  shopRun.bought = [];
  shopRun.held = null;
}

function startRun() {
  analytics.ev('run_start'); // analytics
  resetRunState();
  // what this run has to beat to be a new best (kept with the saved run)
  game.bestBefore = loadBest().score;
  game.graceTimer = TUTORIAL.graceSeconds;
  game.tutorialGuard = null;
  rooms.runSeed = (Math.random() * 0xffffffff) >>> 0;
  rooms.generate(game.level);
  callPocket(null);
  beginMission();
  player.respawn(rooms.layout.spawn.x, spawnZ());
  input.setHeading(0, -1);
  saveRun();
  showRoomBanner();
}

/**
 * REPLAY A CLEARED TABLE (from review: "you should be able to tap on any of
 * the completed tables and replay them"). One table, from a fresh start, on
 * its own: no shop after it, and the run you left is not touched. It ends on
 * Play again or Back to tables.
 */
function startReplay(n) {
  analytics.ev('replay_start', { lv: n }); // analytics
  resetRunState();
  game.graceTimer = TUTORIAL.graceSeconds;
  game.tutorialGuard = null;
  game.replay = n;
  game.level = n;
  hud.setSingle(loadTableBests()[n]?.stars || {});
  rooms.runSeed = (Math.random() * 0xffffffff) >>> 0;
  rooms.generate(game.level);
  callPocket(null);
  beginMission();
  player.respawn(rooms.layout.spawn.x, spawnZ());
  input.setHeading(0, -1);
  showRoomBanner();
}

/** How a table played on its own ends: the next one (once open), again, or back to the tables. */
function replayChoices(n) {
  const next = n < TABLES.length && tableUnlocked(n + 1);
  return [
    ...(next
      ? [
          {
            name: 'Next table',
            detail: `Table ${n + 1}`,
            color: '#22e8ff',
            pick: () => {
              moments.closeClear();
              hud.hideScorecard();
              startReplay(n + 1);
            }
          }
        ]
      : []),
    {
      name: 'Play again',
      detail: `Table ${n}`,
      color: '#22e8ff',
      pick: () => {
        moments.closeClear();
        hud.hideScorecard();
        startReplay(n);
      }
    },
    {
      name: 'Back to tables',
      detail: '',
      color: '#ffb340',
      pick: () => {
        moments.closeClear();
        hud.hideScorecard();
        openMenu();
        startRun();
        showPlayPanel();
      }
    }
  ];
}

/**
 * RUNS UNLOCK TABLES (round 13, from review): a table opens to be replayed on
 * its own once a run has reached it, and only then. Runs are for getting
 * further; the Tables tab is for going back for stars and scores. Table 1 is
 * always open.
 */
const REACHED_KEY = 'lightline-reached-v1';
function tablesReached() {
  try {
    const v = localStorage.getItem(REACHED_KEY);
    if (v !== null) return Number(v) || 1;
  } catch {
    return 1;
  }
  // first time: what this device had already reached before the key existed
  return Math.max(1, loadRun()?.level || 0, loadBest().table || 0);
}
function noteReached(level) {
  try {
    localStorage.setItem(REACHED_KEY, String(Math.max(level, tablesReached())));
  } catch {
    /* private mode */
  }
}
function tableUnlocked(n) {
  return n <= 1 || n <= tablesReached();
}

const starCount = (s) => (s?.t ? 1 : 0) + (s?.a ? 1 : 0) + (s?.o ? 1 : 0);

/* ------------------------------------------------------------------ *
 * Input wiring
 * ------------------------------------------------------------------ */

/**
 * Put the ghost pad under the thumb.
 *
 * The pad's geometry is in world units so it tracks the table exactly, and is
 * projected with the same camera math the coach spotlight and door labels use.
 * It draws only once the pad is SEATED — before that the gesture is still
 * inside the dead zone and there is no pivot to show yet.
 */
function showPad(aim) {
  const pad = INPUT.floatingPad ? aim.pad : null;
  if (!pad) {
    hud.setPad(null);
    return;
  }
  // Client pixels to stage-local pixels. No camera involved: the pad is a
  // control under the thumb, and it must not scale, drift or rotate with the
  // table it happens to be drawn over.
  const rect = uiLayer.getBoundingClientRect();
  hud.setPad({
    px: pad.x - rect.left,
    py: pad.y - rect.top,
    kx: pad.knobX - rect.left,
    ky: pad.knobY - rect.top,
    radius: pad.radius,
    power: clamp(pad.power, 0, 1)
  });
}

/** The speed this shot would leave the cue at, given how long it is held. */
function launchSpeed() {
  return (
    (PLAYER.launchSpeedMin + (PLAYER.launchSpeedMax - PLAYER.launchSpeedMin) * player.aimPower) *
    player.stats.launchSpeedMult
  );
}

/**
 * WHERE THE CUE BALL ACTUALLY ENDS UP.
 *
 * Not a tangent ray — the real thing. Take the speed the cue still has when it
 * arrives at the object ball, run the SAME two-body impulse the collision will
 * run (`resolveBallImpulse`, mass 1.6 against a 1.0 solid, restitution 0.96),
 * and march the resulting velocity back through the same predictor that drew
 * the approach, for exactly as far as that speed carries under drag.
 *
 * The 90° tangent is a special case of this — equal masses, perfect
 * restitution — and the cue ball is heavier than everything it hits, so it
 * always drifts forward of the tangent. Drawing the special case was the bug.
 *
 * @returns {{segments: Array}|null} null when the departure is not worth drawing
 */
function projectCuePath(prediction) {
  let from = prediction;
  let struck = [];
  const segments = [];
  // `spent` is what the approach already took out of the stroke's rail budget;
  // `bounces` is what the departure itself uses. Reporting the sum as the
  // departure's own count double-charges the approach.
  let spent = prediction?.bounces ?? 0;
  let bounces = 0;
  let portals = 0;
  let pocket = null;
  const hits = [];

  // THE CUE DOES NOT STOP AT THE FIRST BALL, AND NEITHER DOES THE DRAWING.
  //
  // This used to run the impulse once and project a single departure. When
  // that departure reached a second ball the line simply ended there — so a
  // cue ball that clipped one ball, carried on into another and went down the
  // pocket behind it was drawn stopping politely in mid-felt. The scratch
  // arrived with nothing on the table having warned about it, which is most of
  // what "it ends up in a scratch when the line showed no scratch" was.
  for (let link = 0; link < TRAJECTORY.chainLinks; link += 1) {
    const hit = from?.hit;
    if (!hit || !hit.body) break;
    const last = from.segments[from.segments.length - 1];
    if (!last) break;

    // Speed at contact, as the predictor measured it on the way in. Deriving
    // it from the distance instead — which is what this did — is only right on
    // a line with no cushions in it: after a bank the ball has paid a tax the
    // distance cannot see, and every number downstream inherited the error.
    const arrival =
      from.hitSpeed ?? speedAfterDistance(launchSpeed(), from.totalDistance);
    if (arrival <= 0) break;

    let dx = last.bx - last.ax;
    let dz = last.bz - last.az;
    const dl = Math.hypot(dx, dz);
    // A cue ball already resting against the object ball has no segment to
    // read a heading from; it is traveling the way it is aimed.
    if (dl < 1e-5) {
      dx = player.aimDir.x;
      dz = player.aimDir.z;
      const al = Math.hypot(dx, dz) || 1;
      dx /= al;
      dz /= al;
    } else {
      dx /= dl;
      dz /= dl;
    }

    const vx = dx * arrival;
    const vz = dz * arrival;
    const vn = vx * hit.nx + vz * hit.nz;
    if (vn <= 0) break;

    const invA = 1 / player.mass;
    const invB = 1 / (hit.body.mass || 1);
    const j = (-(1 + PHYSICS.ballRestitution) * vn) / (invA + invB);
    const ox = vx + j * invA * hit.nx;
    const oz = vz + j * invA * hit.nz;
    const outSpeed = Math.hypot(ox, oz);
    if (outSpeed <= 1e-5 || carryDistance(outSpeed) < TRAJECTORY.minDraw) break;

    hits.push(from);
    struck = [...struck, hit.body];

    const run = physics.predictTrajectory(
      { x: hit.x, z: hit.z },
      { x: ox / outSpeed, z: oz / outSpeed },
      {
        radius: player.radius,
        // The departure is the half of the cue's journey that ends in a
        // scratch, so it gets the same allowance as the approach rather than a
        // shorter one: a cue ball that finds a pocket on its fifth rail has to
        // be drawn finding it.
        maxBounces: Math.max(0, player.maxBounces - spent),
        speed: outSpeed,
        drag: PLAYER.dragLaunched,
        pockets: rooms.table.pockets,
        // PORTALS ARE THE CUE BALL'S ALONE, here and everywhere: the felt's
        // rule is that only your ball triggers what is on it, and a rack that
        // can vanish mid-stroke makes every route unreadable.
        portals: rooms.table.portalRings,
        // The balls it has already struck are leaving; they are not in its way.
        bodies: game.enemies.filter((b) => !struck.includes(b))
      }
    );

    segments.push(...run.segments);
    bounces += run.bounces;
    portals += run.portals || 0;
    spent += run.bounces;
    if (run.pocket) {
      pocket = run.pocket;
      break;
    }
    from = run;
  }

  if (!segments.length) return null;
  const totalDistance = segments.reduce(
    (t, g) => t + Math.hypot(g.bx - g.ax, g.bz - g.az),
    0
  );
  return { segments, bounces, portals, pocket, hits, totalDistance };
}

/**
 * WHAT HAPPENS TO EVERY BALL, NOT JUST YOURS.
 *
 * A combination is two collisions and the player has to see both before they
 * commit. The object-ball line used to be a single stub of fixed length that
 * said "it goes that way" and stopped — so on a board whose entire lesson is
 * "the 6 runs across into the 2, and the 2 goes in the corner", the second
 * half of the sentence was never drawn.
 *
 * This runs the chain: the struck ball's real post-impulse velocity, marched
 * through the same predictor for as far as it actually carries under its own
 * drag; and if it reaches another ball, that ball's departure too. Two links is
 * the limit on purpose — a third is below the noise floor of a real shot, and
 * drawing it would be promising precision the table does not have.
 *
 * @returns {Array<{segs:Array, ball:object|null}>} legs, nearest first
 */
function projectObjectPath(prediction, cuePath = null) {
  let legs = chainFrom(prediction, player.mass, []);

  // AND EVERY BALL THE CUE FINDS AFTER THAT.
  //
  // The cue ball does not stop when it has struck something: it deflects and
  // carries on, and on a cut it carries on fast. Hitting a second ball on the
  // way is not an exotic case — it is one of the two shapes lesson five is
  // built to teach — and none of it was drawn, because the projection only
  // ever looked at the FIRST contact. The player was shown a cue ball rolling
  // through a ball and out the other side with nothing said about it.
  //
  // `cuePath.hits` holds one prediction per ball the cue reaches, in order;
  // the first of them is the contact already walked above.
  for (const shot of cuePath?.hits?.slice(1) ?? []) {
    const already = legs.map((leg) => leg.ball).filter(Boolean);
    legs = legs.concat(chainFrom(shot, player.mass, already));
  }
  return legs;
}

/**
 * Every ball set moving by one contact, and the balls those balls reach.
 *
 * @param {object} shot a prediction whose `hit` is the first contact
 * @param {number} mass the mass of whatever did the striking
 * @param {Array} seen balls already drawn by another branch of the same stroke
 */
function chainFrom(shot, mass, seen) {
  const legs = [];
  const first = shot?.hit;
  if (!first || !first.body || seen.includes(first.body)) return legs;

  const last = shot.segments[shot.segments.length - 1];
  if (!last) return legs;
  let dx = last.bx - last.ax;
  let dz = last.bz - last.az;
  const dl = Math.hypot(dx, dz);
  if (dl < 1e-5) {
    dx = player.aimDir.x;
    dz = player.aimDir.z;
    const al = Math.hypot(dx, dz) || 1;
    dx /= al;
    dz /= al;
  } else {
    dx /= dl;
    dz /= dl;
  }

  const arrival = shot.hitSpeed ?? speedAfterDistance(launchSpeed(), shot.totalDistance);
  let struck = first.body;
  let nx = first.nx;
  let nz = first.nz;
  let vx = dx * arrival;
  let vz = dz * arrival;
  let strikerMass = mass;
  let exclude = [...seen, struck];

  for (let link = 0; link < TRAJECTORY.chainLinks; link += 1) {
    const vn = vx * nx + vz * nz;
    if (vn <= 0) break;
    const invA = 1 / strikerMass;
    const invB = 1 / (struck.mass || 1);
    const j = (-(1 + PHYSICS.ballRestitution) * vn) / (invA + invB);
    // The struck ball starts at rest, so its whole velocity is the impulse.
    const bx = -j * invB * nx;
    const bz = -j * invB * nz;
    const speed = Math.hypot(bx, bz);
    const carry = carryDistance(speed, PHYSICS.knockedDrag);
    if (carry < TRAJECTORY.minDraw) break;

    const path = physics.predictTrajectory(
      { x: struck.x, z: struck.z },
      { x: bx / speed, z: bz / speed },
      {
        // BANKS, NOW. This drew no rebound at all — the leg stopped dead at
        // the first cushion — on the reasoning that a struck ball reaching a
        // rail is past the part of the shot the player is choosing. It is not:
        // a ball banked into a pocket is a shot people plan, and a line that
        // stops at the cushion says the opposite of what happens next. Two
        // rails is enough for that and still short of a scribble.
        maxBounces: TRAJECTORY.objectBounces,
        radius: struck.radius,
        speed,
        drag: PHYSICS.knockedDrag,
        railRestitution: PHYSICS.enemyWallRestitution,
        pockets: rooms.table.pockets,
        bodies: game.enemies.filter((b) => !exclude.includes(b))
      }
    );
    // The contact position is the swept-circle solution the predictor already
    // has: where THIS ball's center sits at the moment it reaches the next one.
    // It is the point the ghost marks, and it is not the end of the route —
    // the route carries on past it, dimmer, to where the ball would have gone.
    legs.push({
      segs: path.segments,
      ball: struck,
      // The predictor's own answer, not a re-measurement of the drawn line.
      pocket: path.pocket ?? null,
      contact: path.hit ? { x: path.hit.x, z: path.hit.z } : null
    });

    // Hand on to the next ball, if this one reaches one.
    const next = path.hit;
    if (!next || !next.body) break;
    const leg = path.segments[path.segments.length - 1];
    let ex = leg.bx - leg.ax;
    let ez = leg.bz - leg.az;
    const el = Math.hypot(ex, ez);
    if (el > 1e-5) {
      ex /= el;
      ez /= el;
    } else {
      // TWO BALLS THAT START TOUCHING travel no distance before they meet, so
      // the leg is a point and its direction cannot be read off it. Taking
      // `hypot(0,0) || 1` — which is what this did — handed the chain a
      // heading of (0,0), and the loop then quietly stopped: on the board
      // whose two balls are authored a fraction closer than their own
      // diameter, the second ball's line was never drawn at all, and the
      // preview said nothing goes down while the table potted it. The heading
      // is the one the impulse gave this ball.
      ex = bx / speed;
      ez = bz / speed;
    }
    const at = path.hitSpeed ?? speedAfterDistance(speed, path.totalDistance, PHYSICS.knockedDrag);

    // WHERE THIS BALL GOES AFTER IT HANDS OFF.
    //
    // A collision is not the end of the ball that caused it — it deflects and
    // keeps rolling, exactly as the cue ball does, and that is the half of a
    // combination a player has to see before they can plan the shot AFTER this
    // one. The math is the same two-body impulse used everywhere else: the
    // striker keeps its velocity plus its share of the impulse along the
    // contact normal.
    //
    // Drawn dimmer than the leg it continues, because by then the prediction
    // is a solution stacked on a solution.
    const legMass = struck.mass || 1;
    const nextMass = next.body.mass || 1;
    const vn2 = ex * at * next.nx + ez * at * next.nz;
    if (vn2 > 0) {
      const invA = 1 / legMass;
      const invB = 1 / nextMass;
      const j2 = (-(1 + PHYSICS.ballRestitution) * vn2) / (invA + invB);
      const tx = ex * at + j2 * invA * next.nx;
      const tz = ez * at + j2 * invA * next.nz;
      const tailSpeed = Math.hypot(tx, tz);
      const tailCarry = carryDistance(tailSpeed, PHYSICS.knockedDrag);
      if (tailSpeed > 1e-5 && tailCarry >= TRAJECTORY.minDraw) {
        const run = physics.predictTrajectory(
          { x: next.x, z: next.z },
          { x: tx / tailSpeed, z: tz / tailSpeed },
          {
            maxBounces: TRAJECTORY.objectBounces,
            radius: struck.radius,
            speed: tailSpeed,
            drag: PHYSICS.knockedDrag,
            railRestitution: PHYSICS.enemyWallRestitution,
            pockets: rooms.table.pockets,
            bodies: game.enemies.filter((b) => !exclude.includes(b) && b !== next.body)
          }
        );
        legs[legs.length - 1].tail = run.segments;
        // A BALL THAT GOES IN AFTER IT HANDS OFF STILL GOES IN.
        //
        // The tail was drawn and then forgotten: nothing asked whether it ends
        // in a pocket, so on the plant board the 4 knocked the 2 into the side
        // and then rolled into the far side pocket itself, and the preview
        // claimed one ball down out of two. The tail is the same ball on the
        // same stroke — its pocket counts.
        legs[legs.length - 1].tailPocket = run.pocket ?? null;
      }
    }

    strikerMass = legMass;
    struck = next.body;
    nx = next.nx;
    nz = next.nz;
    vx = ex * at;
    vz = ez * at;
    exclude = [...exclude, struck];
  }
  return legs;
}

/**
 * WHERE EACH BALL GOES, AS A GHOST OF THE BALL.
 *
 * A line says which way something travels; it does not say where the traveling
 * stops mattering. The moment that matters is the COLLISION — that is where the
 * player's choice is spent, where the shot becomes committed, and where every
 * plan is actually made. So each ball the shot moves gets a hollow copy of
 * itself at its first contact, in its own color, and the part of its route
 * beyond that contact is drawn dimmer: still shown, no longer a promise.
 *
 * This replaces a set of endpoint LABELS ("YOUR BALL", "2 STOPS HERE"). Words
 * were the wrong tool: they name a place the picture could simply show, they
 * have to be kept clear of everything they might cover, and they put the eye on
 * the type instead of the felt. The one label that survives is SCRATCH, because
 * that is not a place — it is a consequence, and no arrangement of shapes says
 * it.
 */
/**
 * The pocket a path runs into, or null. Closest approach to a finite segment,
 * the same test Player.js uses to turn the departure line red — a shared
 * predicate, so the ghost and the line can never disagree about a scratch.
 */
function pathPocket(segments, pockets) {
  if (!segments || !pockets) return null;
  for (const seg of segments) {
    const dx = seg.bx - seg.ax;
    const dz = seg.bz - seg.az;
    const len2 = dx * dx + dz * dz;
    if (len2 < 1e-9) continue;
    for (const pocket of pockets) {
      const t = clamp(((pocket.x - seg.ax) * dx + (pocket.z - seg.az) * dz) / len2, 0, 1);
      const cx = seg.ax + dx * t;
      const cz = seg.az + dz * t;
      if (Math.hypot(pocket.x - cx, pocket.z - cz) <= pocket.radius) return pocket;
    }
  }
  return null;
}

/**
 * The armed hazard a path runs over, or null.
 *
 * Same test as pathPocket — a hazard pad is a circle on the felt with a radius
 * like a pocket's — and it is here for the same reason: a route the coach
 * draws over a mine is advice to blow yourself up. Only the CUE arms them (see
 * the objectHit handler), so it is the cue's path that is asked.
 */
function pathHazard(segments, objects) {
  const armed = (objects || []).filter((o) => o.armed && !o.good);
  return armed.length ? pathPocket(segments, armed) : null;
}

/** The far end of a path, in world space. */
function pathEnd(segments) {
  const last = segments?.[segments.length - 1];
  return last ? { x: last.bx, z: last.bz } : null;
}

/** A ball's own hue, so its ghost and its route match the ball on the felt. */
function inkOf(ball) {
  return PALETTE.ballInk?.[ball?.number] ?? PALETTE.solid;
}

/**
 * Build the ghosts for the aim currently drawn.
 *
 * Placement, in order of precedence:
 *   1. INTO A POCKET — the ghost goes in the POCKET, not where the ball came
 *      to rest. A ball that drops is removed at the mouth and its predicted
 *      path carries on past it, so "the end of the route" is a place the ball
 *      never reaches. That is how a SCRATCH warning came to be drawn a foot
 *      away from the pocket it was warning about, which reads as a bug in the
 *      prediction rather than a warning about the shot.
 *   2. INTO ANOTHER BALL — the ghost goes at the contact position, which is
 *      the swept-circle solution the predictor already has.
 *   3. NEITHER — the ghost goes where the ball stops.
 *
 * @returns {Array<{x:number,z:number,r:number,ink:number,text?:string,dim?:boolean}>}
 */
function aimGhosts(prediction, cuePath, objectPath, fouls = new Map()) {
  const ghosts = [];
  const pockets = rooms.table.pockets;

  // YOUR BALL, but only when it is about to be lost. Where the cue ball comes
  // to rest is already drawn — the departure line ends there — and a ghost on
  // it was one more shape competing with the balls. A scratch is different: it
  // is the one outcome the player must not discover afterward.
  // THE PREDICTOR'S VERDICT, not a re-measurement of what got drawn. Asking
  // `pathPocket` whether the drawn line finds a hole was a second opinion on a
  // question already answered exactly, and it disagreed with the first at the
  // lip of every pocket.
  const down = cuePath ? cuePath.pocket : prediction?.pocket ?? null;
  if (down) {
    ghosts.push({
      x: down.x,
      z: down.z,
      r: player.radius,
      ink: PALETTE.bad,
      text: 'SCRATCH'
    });
  }

  // EVERY BALL THE SHOT MOVES, at the moment its own journey commits.
  const legs = objectPath ?? [];
  for (let i = 0; i < legs.length; i += 1) {
    const leg = legs[i];
    if (!leg?.segs?.length) continue;
    // Where this ball finishes: the pocket on its own leg, or — if it handed
    // off and carried on — the pocket at the end of that.
    const potted = leg.pocket || leg.tailPocket || null;
    const contact = leg.contact;
    const rest = leg.tail?.length ? pathEnd(leg.tail) : pathEnd(leg.segs);
    const at = potted ? { x: potted.x, z: potted.z } : contact || rest;
    if (!at) continue;
    // A POT THE MISSION WOULD REFUSE IS NOT A POT, AND IT SAYS WHY.
    //
    // Red alone only says "bad". The word says what to do instead, which is
    // the whole reason to warn before the stroke rather than after it: "the 3
    // first" is a thing the player can act on with the cue still in their hand.
    const foul = fouls.get(i);
    ghosts.push({
      x: at.x,
      z: at.z,
      r: leg.ball?.radius ?? player.radius,
      ink: foul ? PALETTE.bad : inkOf(leg.ball),
      text: foul ? (foul.reason === 'eight' ? '8 GOES LAST' : `THE ${foul.next} FIRST`) : undefined,
      // "This one goes in" is a different claim from "this one ends up here",
      // and the pocket it goes in is usually the brightest thing on the table.
      // The renderer gives it weight and takes it out of the bloom.
      sink: !!potted
    });
  }
  return ghosts;
}

/**
 * WHICH OF THE BALLS THIS LINE SINKS THE MISSION WOULD TURN AWAY.
 *
 * Keyed by leg index, so the drawing can color exactly the leg that is the
 * problem and leave the rest of the shot in its own colors — a whole preview
 * gone red would say "this shot is wrong" when what is true is "this one ball
 * is early".
 *
 * Lessons are exempt for the same reason they are exempt from the foul itself:
 * the tutorial racks boards with whatever numbers a board needs and never
 * begins a room, so the mission's idea of what is next is about a rack that is
 * not on the table.
 */
function foulPreview(objectPath) {
  const out = new Map();
  if (tutorial.running || !objectPath?.length) return out;
  // a played shot already carries the mission's verdict on each pot, in the
  // order the balls actually dropped
  if (objectPath.some((leg) => 'foul' in leg)) {
    objectPath.forEach((leg, i) => {
      if (leg.foul) out.set(i, leg.foul);
    });
    return out;
  }
  const sinking = [];
  objectPath.forEach((leg, i) => {
    const number = leg?.ball?.number ?? 0;
    if (number > 0 && (leg.pocket || leg.tailPocket)) sinking.push({ i, number });
  });
  if (!sinking.length) return out;
  const reasons = rules.foulsAhead(sinking.map((x) => x.number));
  sinking.forEach((x, k) => {
    if (reasons[k]) out.set(x.i, reasons[k]);
  });
  return out;
}

/* ------------------------------------------------------------------ *
 * THE COACH ROUTE — the answer, drawn on the felt and left there
 *
 * A lesson can say which ball goes in which pocket, and the player still has
 * to work out the LINE. On the four-in-three board they have to work out three
 * of them, in order, before the first stroke — and a sentence cannot carry
 * that. Reported as "I still have no idea how to complete this lesson".
 *
 * So the board draws it. Not a hint that appears when you fail: a faint dashed
 * route, up the whole time, showing where each ball travels on a shot that
 * works. It reads as a diagram rather than as a prediction — dashed where the
 * live preview is solid, dim where the live preview is bright — so it can sit
 * under an aim without being mistaken for one.
 *
 * The route is SOLVED, not authored. A stored line would be right until the
 * first time a board moved, and on a board played over several strokes it
 * would be wrong from the second stroke onward, because by then the cue is
 * wherever the player left it. This projects from where the cue is now.
 * ------------------------------------------------------------------ */

/**
 * CHEVRONS, NOT A LINE AND NOT A BAND.
 *
 * The route was dashed first, and so is half of what the aim preview draws —
 * two kinds of dash on one felt, one a prediction of this shot and one a
 * diagram of a different one. Then it was a solid translucent band, which was
 * unmistakable and too much: laid over the aim lines in additive blending it
 * washed them out, and the player could no longer see the thing they were
 * actually steering.
 *
 * So the road is a row of small arrows marching along it, with a larger one at
 * the end. It says the same thing the band said — this way, to here — using a
 * fraction of the ink, and it says one thing the band could not: WHICH WAY.
 * The march is the animation; the arrowhead is the destination. And because it
 * is mostly empty felt, the crisp lines of the live preview read straight
 * through it.
 *
 * It fades out over a third of a second the moment a stroke is fired. The road
 * is advice about a shot you are choosing; once it is chosen the advice is
 * over, and leaving it up puts a diagram of a shot that has already happened
 * across the shot that is happening.
 */
/**
 * The powers every road is judged at. THREE, and the soft one earns its keep:
 * the last board's shot is a rail into a hand-off that only works at about
 * half power, and at the two the sweep used to try the solver found no route
 * at all for it.
 */
const POWERS = [0.45, 0.6, 0.75, 0.95];

const ROUTE_SLOTS = 4;
/** World units between chevrons, and how fast they march along the path. */
const ROUTE_SPACING = 0.8;
const ROUTE_MARCH = 1.35;
const routeGroup = new THREE.Group();
routeGroup.renderOrder = -1;
scene.add(routeGroup);
const routeSlots = [];
for (let i = 0; i < ROUTE_SLOTS; i += 1) {
  const positions = new Float32Array(96 * 3 * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setDrawRange(0, 0);
  const mat = new THREE.MeshBasicMaterial({
    color: PALETTE.bone,
    transparent: true,
    opacity: 0.5,
    // NOT additive. Additive is what made the band drown the aim lines: it adds
    // its own light to whatever is under it regardless of draw order, so the
    // brighter the thing beneath, the more it was washed out.
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.visible = false;
  routeGroup.add(mesh);
  routeSlots.push({ positions, geo, mat, mesh });
}

/** The route currently being shown, and how far through its march it is. */
let routeBands = null;
let routePhase = 0;
/* HOW FAR ONTO THE ROAD THE AIM HAS ARRIVED, 0 to 1, eased.
   The arrows say which line works; without this the player has to eyeball two
   dashed lines into agreement, and on a board whose window is two and a half
   degrees you can look aligned and be outside it. See aimOnRoute. */
let routeLock = 0;
/** The hue the arrows take when the aim arrives; hoisted so the paint loop
    allocates nothing per frame. */
const ROUTE_LOCK_INK = new THREE.Color(PALETTE.aim);
const ROUTE_INK = new THREE.Color();
/** 1 while the route is advice; falls to 0 once the stroke is under way. */
let routeFade = 1;

/** 1 while a fade-out is running. */
let routeRetiring = false;

/** Hand the felt a solved route, or take it off with no argument. */
function drawCoachRoute(list) {
  routeBands = list?.length ? list : null;
  // A NEW ROUTE CANCELS THE OLD ONE'S FADE. Without this the road was handed
  // over at full strength and then faded straight back out, because the fade
  // flag was still set from a stroke played earlier — see below for the stroke
  // that set it.
  routeRetiring = false;
  routeFade = routeBands ? 1 : 0;
  paintCoachRoute();
}

/** Fade the road out — the advice is over the moment the shot is taken. */
function retireCoachRoute() {
  // NOTHING ON THE FELT MEANS NOTHING TO RETIRE. Arming the fade with no route
  // up is what made the road invisible for a whole session: the menu runs the
  // real game behind it and its bot fires strokes, each one arming a fade that
  // the update loop then never cleared, because it returns early when there is
  // no route. The tutorial's first road was drawn into an armed fade and was
  // gone a third of a second later, every board, every stroke.
  if (!routeBands) return;
  routeRetiring = true;
}

/**
 * IS THE AIM ON THE ROAD?
 *
 * Not "near the stored heading by some number I picked": inside the board's
 * own measured run of working headings, the same one `npm run verify` reports
 * and `verify` re-checks against the file. So the signal's claim is exactly
 * "this heading is one that works", and it cannot quietly come to mean
 * something else as a board moves.
 *
 * The run is swept at half a degree, so its edges are only known to within
 * that — the band is inset by half a step, and the signal never lights on a
 * heading nothing actually measured.
 */
function aimOnRoute() {
  const win = tutorial?.lesson?.window;
  if (!win || !player.alive || !routeBands) return false;
  const half = (win[1] - win[0]) / 2 - 0.25;
  if (half <= 0) return false;
  const mid = (win[0] + win[1]) / 2;
  const deg = (Math.atan2(player.aimDir.x, -player.aimDir.z) * 180) / Math.PI;
  const off = ((deg - mid + 540) % 360) - 180;
  return Math.abs(off) <= half;
}

function updateCoachRoute(dt) {
  if (!routeBands) return;
  routePhase = (routePhase + dt * ROUTE_MARCH) % ROUTE_SPACING;
  // Eased rather than switched: an arrival should read as the road taking hold,
  // and a flag flipping on a frame where the thumb wobbles across the edge
  // reads as a fault in the display.
  const want = aimOnRoute() ? 1 : 0;
  routeLock += (want - routeLock) * Math.min(1, dt / 0.09);
  if (routeRetiring) {
    routeFade -= dt / 0.33;
    if (routeFade <= 0) {
      routeFade = 0;
      routeBands = null;
      routeRetiring = false;
      paintCoachRoute();
      return;
    }
  }
  paintCoachRoute();
}

/** Walk each band's polyline and drop an arrow every ROUTE_SPACING units. */
function paintCoachRoute() {
  const y = (TRAJECTORY.height ?? 0.12) - 0.02;
  for (let i = 0; i < routeSlots.length; i += 1) {
    const slot = routeSlots[i];
    const band = routeBands?.[i];
    if (!band?.segs?.length || routeFade <= 0) {
      slot.geo.setDrawRange(0, 0);
      slot.mesh.visible = false;
      continue;
    }
    let v = 0;
    const put = (px, pz, dx, dz, len, wide) => {
      if ((v + 3) * 3 > slot.positions.length) return;
      const nx = -dz;
      const nz = dx;
      slot.positions.set(
        [
          px + dx * len, y, pz + dz * len,
          px - dx * len * 0.35 + nx * wide, y, pz - dz * len * 0.35 + nz * wide,
          px - dx * len * 0.35 - nx * wide, y, pz - dz * len * 0.35 - nz * wide
        ],
        v * 3
      );
      v += 3;
    };

    const size = (band.size ?? 1) * (1 + routeLock * 0.22);
    // THE MARCH GOES THE WAY THE ARROWS POINT. Subtracting the phase slid
    // every arrow BACKWARDS along the path a little faster each frame, so a
    // road drawn to send you left had its arrows traveling right: the two
    // halves of the one thing the road exists to say, disagreeing.
    let carried = routePhase;
    let last = null;
    for (const seg of band.segs) {
      const dx = seg.bx - seg.ax;
      const dz = seg.bz - seg.az;
      const len = Math.hypot(dx, dz);
      if (len < 1e-5) continue;
      const ux = dx / len;
      const uz = dz / len;
      let at = carried;
      while (at <= len) {
        put(seg.ax + ux * at, seg.az + uz * at, ux, uz, 0.32 * size, 0.21 * size);
        at += ROUTE_SPACING;
      }
      carried = at - len;
      last = { x: seg.bx, z: seg.bz, ux, uz };
    }
    // THE POINTER AT THE END. A row of arrows says which way; this says where.
    if (last) put(last.x, last.z, last.ux, last.uz, 0.58 * size, 0.38 * size);

    // ON THE ROAD: the arrows take the aim's own bright cyan and come up to
    // full strength. Off it they stay the dim diagram they have always been.
    // Nothing moves and nothing is added — the road you are already reading
    // simply tells you that you have arrived on it.
    ROUTE_INK.setHex(band.ink ?? PALETTE.bone).lerp(ROUTE_LOCK_INK, routeLock * 0.8);
    slot.mat.color.copy(ROUTE_INK);
    slot.mat.opacity = Math.min(1, (band.opacity ?? 0.5) * (1 + routeLock * 1.05)) * routeFade;
    slot.geo.setDrawRange(0, v);
    slot.geo.attributes.position.needsUpdate = true;
    slot.mesh.visible = v > 0;
  }
}

/**
 * Project one heading at one power from where the cue is now, without
 * disturbing the aim the player is holding.
 */
/**
 * WHAT THE FELT IS ACTUALLY SHOWING — not what the solver would answer.
 *
 * The route checks all asked the solver whether a road EXISTS, which it always
 * did; the road was invisible on the table for a different reason entirely (a
 * fade left armed by a stroke played before it). A check that reads the solver
 * cannot see that. This reads the meshes.
 */
if (typeof window !== 'undefined') {
  window.__road = () => {
    const lead = routeSlots.find((s) => s.mesh.visible && s.geo.drawRange.count > 0);
    const seg = routeBands?.[0]?.segs?.[0] ?? null;
    return {
      bands: routeBands?.length ?? 0,
      fade: +routeFade.toFixed(3),
      // Whether the aim has arrived on the road, and how far the arrows have
      // eased into saying so.
      onRoute: aimOnRoute(),
      lock: +routeLock.toFixed(3),
      retiring: routeRetiring,
      drawn: routeSlots.filter((s) => s.mesh.visible).map((s) => s.geo.drawRange.count),
      // WHERE THE FIRST ARROW IS, as a distance along the first segment of the
      // first band. Sampled twice a frame apart, it says which way the march
      // is going — which for a while was backwards, against the arrowheads.
      head:
        lead && seg
          ? +Math.hypot(lead.positions[0] - seg.ax, lead.positions[2] - seg.az).toFixed(3)
          : null
    };
  };
}

/**
 * WHAT THE PLAYER WAS PROMISED, in the form the promise is made.
 *
 * `npm run aim` plays the stroke the preview describes and asks whether the
 * table agreed. For that comparison to mean anything it has to read the SAME
 * projection the felt is drawing — not a fresh solve with its own options —
 * so this aims the cue exactly as a touch would, refreshes the preview, and
 * hands back the ghosts the player can see plus the geometry behind them.
 */
if (typeof window !== 'undefined') {
  /* THE HEADING THE CONTROL IS PRODUCING, so a synthetic drag can be played
     through the real InputManager and the steps it takes measured. Reported as
     "the aiming should feel smooth"; nothing could see the control's own
     output before this. */
  window.__heading = () => {
    const h = input.heading;
    return {
      x: h.x,
      z: h.z,
      deg: (Math.atan2(h.x, -h.z) * 180) / Math.PI,
      // Where the floating pad was seated, so a drag can be swept around it
      // the way a thumb lining up a shot actually moves.
      pad: input._pad ? { x: input._pad.x, y: input._pad.y } : null
    };
  };
  window.__stage = () => stage;
  /* Point the CONTROL at a heading, not just the ball. The frame loop
     re-derives `player.aimDir` from `input.heading` every frame while the cue
     is at rest, so setting the ball's aim alone lasts exactly one frame —
     which is how a screenshot of the road's lit state came back dark. */
  window.__setHeading = (deg) => {
    const th = (deg * Math.PI) / 180;
    input.setHeading(Math.sin(th), -Math.cos(th));
  };
  /* The aim tuning constants, live, so a drag harness can A/B them without a
     rebuild between every reading. */
  window.__inputCfg = INPUT;

  window.__aim = (headingDeg, power) => {
    const th = (headingDeg * Math.PI) / 180;
    player.aimDir.x = Math.sin(th);
    player.aimDir.z = -Math.cos(th);
    player.aimPower = power;
    refreshPrediction();
    const pockets = rooms.table.pockets;
    // what the felt is showing: the played shot, not a fresh solve
    const shot = playedAim();
    const pred = shot.prediction;
    const cuePath = shot.cuePath;
    const objectPath = shot.objectPath;
    const cueSegs = cuePath?.segments?.length ? cuePath.segments : pred?.segments;
    const scratch = cuePath ? cuePath.pocket : pred?.pocket ?? null;
    const fouls = foulPreview(objectPath);
    return {
      heading: headingDeg,
      power,
      /**
       * WHAT THE MISSION SAYS ABOUT THIS LINE, in the words the player is
       * shown and in the color the felt uses. Both come from the refresh
       * above rather than from a second opinion formed here, so a check can
       * hold the drawn line to the verdict the game actually reached.
       */
      foul: game.aimFoul,
      foulLegs: [...fouls.keys()],
      legInks: (objectPath ?? []).map((leg, i) => (fouls.has(i) ? PALETTE.bad : inkOf(leg.ball))),
      // The approach, then the departure: the whole of the cue's drawn line.
      cue: {
        approach: (pred?.segments ?? []).map((s) => [s.ax, s.az, s.bx, s.bz]),
        departure: (cuePath?.segments ?? []).map((s) => [s.ax, s.az, s.bx, s.bz]),
        rest: pathEnd(cueSegs),
        scratch: scratch ? scratch.slot : null
      },
      hit: pred?.hit ? pred.hit.body.number ?? null : null,
      // What the drawn line claims about the journey's LENGTH and how many
      // rails it covers — the two numbers a truncated or loss-free preview
      // gets wrong without the shape of the line ever looking wrong.
      span: {
        approach: +(pred?.totalDistance ?? 0).toFixed(2),
        departure: +(cuePath?.totalDistance ?? 0).toFixed(2),
        bounces: (pred?.bounces ?? 0) + (cuePath?.bounces ?? 0),
        budget: player.maxBounces,
        // How many times the drawn line went through a portal. A check cannot
        // ask "is this the shot the portal is about" from coordinates alone.
        portals: (pred?.portals ?? 0) + (cuePath?.portals ?? 0)
      },
      legs: (objectPath ?? []).map((leg) => {
        const at = leg.pocket || leg.tailPocket || null;
        return {
          number: leg.ball?.number ?? null,
          segs: leg.segs.map((s) => [s.ax, s.az, s.bx, s.bz]),
          tail: (leg.tail ?? []).map((s) => [s.ax, s.az, s.bx, s.bz]),
          rest: pathEnd(leg.tail?.length ? leg.tail : leg.segs),
          potted: at ? at.slot : null
        };
      })
    };
  };
}

function projectShot(dir, power) {
  const held = player.aimPower;
  player.aimPower = power;
  try {
    const prediction = physics.predictTrajectory({ x: player.x, z: player.z }, dir, {
      radius: player.radius,
      maxBounces: player.maxBounces,
      speed: launchSpeed(),
      drag: PLAYER.dragLaunched,
      pockets: rooms.table.pockets,
      portals: rooms.table.portalRings,
      bodies: game.enemies
    });
    const cuePath = projectCuePath(prediction);
    return {
      prediction,
      cuePath,
      objectPath: projectObjectPath(prediction, cuePath)
    };
  } finally {
    player.aimPower = held;
  }
}

/**
 * THE RULE FOR CHOOSING WHICH SHOT TO COACH.
 *
 * The route used to be the projection of the board's stored `solve` heading,
 * with every leg it produced drawn — which put lines on the felt for balls the
 * card was not talking about, running off the table past the shot the player
 * was being asked to play. It read as wrong because it was answering a
 * different question.
 *
 * The rule now, stated once and applied to every board:
 *
 *   1. THE GOAL comes from the board — a ball into a named pocket, or a ball
 *      to be reached. It is the goal the card's sentence describes.
 *   2. EVERY HEADING is projected, at two powers, and marked as achieving the
 *      goal or not.
 *   3. THE SHOT IS THE MIDDLE OF THE WIDEST CONTIGUOUS RUN of headings that
 *      achieve it. Not the first that works and not the stored one: the middle
 *      of the widest window is the shot with the most room for error either
 *      side, which is the shot worth teaching.
 *   4. ONLY THE GOAL IS DRAWN — the cue's path to its first contact, and the
 *      target ball's path to its pocket. What the other balls do afterward is
 *      true and irrelevant, and drawing it is what made the picture unreadable.
 *
 * @param {{number?: number, slot?: string, reach?: number}} want
 * @returns {Array|null} route bands, or null if the goal cannot be reached
 */
function solveCoachRoute(want = {}) {
  const pockets = rooms.table.pockets;
  if (!pockets?.length) return null;

  const STEP = 1.5;
  // ONE SWEEP, GROUPED BY WHAT IT ACHIEVES. Asking "can this particular ball
  // reach that particular pocket" one candidate at a time is the same sweep
  // over and over; sweeping once and filing each heading under the goal it
  // achieves answers every candidate at the price of one — which is what makes
  // it affordable for a board to ask "what CAN be done from here" before it
  // opens its mouth.
  const goals = new Map();
  const sweep = (strict) => {
  for (let deg = 0; deg < 360; deg += STEP) {
    const th = (deg * Math.PI) / 180;
    const dir = { x: Math.sin(th), z: -Math.cos(th) };
    // THREE POWERS, AND THE SOFT ONE EARNS ITS KEEP. The last board's shot is
    // a rail into a hand-off, and it only works at about half power — at the
    // two the sweep used to try, the solver found no route at all and the
    // hardest board in the tutorial was the one board with no road on it.
    const tries = POWERS.map((power) => projectShot(dir, power));
    // A HEADING IS COACHED ONLY IF IT IS SAFE AT EVERY POWER, and useful at
    // one. The road is a line, and a line is all the player can follow — how
    // hard they hit it is theirs. Judging the scratch at the same power that
    // happened to achieve the goal meant recommending a heading that pots at
    // half power and goes straight down a pocket at full: "it keeps giving me
    // coach lines that point my cue ball into pockets where it scratches".
    //
    // ON THE SECOND PASS the rule relaxes to "safe at the power that works",
    // because a table can reach a state where nothing at all is safe at every
    // power — the four-ball board does, once the cue is parked among what is
    // left — and a board with no road is what sent the player looking for one
    // in the first place.
    if (strict && tries.some((shot) => scratches(shot))) continue;
    for (const shot of tries) {
      if (!shot.objectPath.length) continue;
      if (!strict && scratches(shot)) continue;
      // THE ROAD DOES NOT GO OVER THE RED. The mine board's road was drawn
      // straight across the mine, which is the one line the card is telling
      // the player not to take — an instruction to do the thing the lesson is
      // about avoiding is worse than no instruction at all.
      const objects = rooms.table.objects;
      if (pathHazard(shot.prediction?.segments, objects)) continue;
      if (pathHazard(shot.cuePath?.segments, objects)) continue;
      const found = goalLeg(shot, want, pockets);
      if (found.at < 0) continue;
      // THE BOARD'S RULE, NOT JUST ITS GOAL.
      //
      // `goalLeg` answers "does this ball end up in that pocket", which is the
      // goal and not the whole of what a board asks. The plant board wants the
      // 2 knocked in BY THE 4 and the sweep drew a line that potted it
      // directly; the bank board wants a rail first and the sweep drew a line
      // straight at the ball. Both roads coached a stroke the board itself
      // would have refused.
      //
      // A goal leg at index 0 is a ball the cue reached itself; anything
      // further down the chain was handed on. A cue path in one segment never
      // touched a rail.
      if (want.viaBall && found.at < 1) continue;
      if (want.viaRail && (shot.prediction?.segments?.length ?? 0) < 2) continue;
      const key = `${found.number}|${found.slot ?? ''}`;
      let goal = goals.get(key);
      if (!goal) {
        goal = { hits: [], shots: new Map(), number: found.number, slot: found.slot };
        goals.set(key, goal);
      }
      goal.hits.push(deg);
      goal.shots.set(deg, { shot, at: found.at, approach: shot.prediction?.segments });
      break;
    }
  }
  };
  sweep(true);
  if (!goals.size) sweep(false);
  if (!goals.size) return null;

  const chosen = bestGoal([...goals.values()], want);
  if (!chosen) return null;
  const mid = widestMiddle(chosen.hits, STEP);
  const picked = chosen.shots.get(mid);
  if (!picked) return null;
  return roadFor(picked, { ...chosen, heading: mid });
}

/**
 * THE ROAD FOR A HEADING THE BOARD ALREADY KNOWS WORKS.
 *
 * The sweep above answers "what can be done from here", which is the right
 * question for a table the player has changed and the only question a board
 * with a moving rack can ask. It is not the only kind of board. The last
 * lesson's shot is a rail into a hand-off, and the predictor — which models
 * one contact at a time and stops at the distance the ball can carry — does
 * not see the far end of it: asked whether any heading pots the 2, it says no,
 * and the hardest board in the tutorial ends up as the one board with no road.
 *
 * A stored `solve` is not a guess. It is a heading measured through the real
 * physics by `npm run verify`, which is a stronger statement than the
 * predictor can make about any heading at all. So a board may ask for the road
 * to be drawn along it, and the drawing is trimmed to the goal exactly as
 * before — the trimming is what makes a road a plan rather than a scribble,
 * and it does not care where the heading came from.
 */
function roadAlong(heading, want) {
  const pockets = rooms.table.pockets;
  if (!Number.isFinite(heading) || !pockets?.length) return null;
  const th = (heading * Math.PI) / 180;
  const dir = { x: Math.sin(th), z: -Math.cos(th) };
  // NO PREDICTION VETO HERE, deliberately. The sweep refuses a heading the
  // projection says loses the cue, because a projection is all it has to go
  // on. A stored `solve` has something stronger behind it: `npm run verify`
  // plays it through the real physics at four powers against the board's own
  // rule, and `npm run coach` plays it again at seven to confirm it neither
  // scratches nor takes a hazard at any of them. Vetoing that on the
  // predictor's approximation of a rail into a hand-off — which is exactly
  // the shot the predictor cannot follow to the end — is preferring the
  // weaker instrument, and it cost the last board its road.
  const tries = POWERS.map((power) => projectShot(dir, power));
  for (const shot of tries) {
    if (!shot.objectPath.length) continue;
    const found = goalLeg(shot, want, pockets);
    if (found.at < 0) continue;
    if (want.viaBall && found.at < 1) continue;
    if (want.viaRail && (shot.prediction?.segments?.length ?? 0) < 2) continue;
    return roadFor(
      { shot, at: found.at, approach: shot.prediction?.segments },
      { number: found.number, slot: found.slot, heading }
    );
  }
  return null;
}

/**
 * Does this projection lose the cue?
 *
 * Both halves of its path: the run up to the ball, and where it goes after.
 * The road must never be drawn along a line that pockets the player's own
 * ball — reported as "it keeps giving me coach lines that point my cue ball
 * into pockets where it scratches".
 */
function scratches(shot) {
  // Both halves carry their own verdict now, so neither has to be re-measured.
  return !!(shot.prediction?.pocket || shot.cuePath?.pocket);
}

/** The bands themselves: the line to aim along, then the chain up to the goal. */
function roadFor(picked, goal) {
  const bands = [];
  // THE LINE TO AIM ALONG, not the one the cue leaves on. Where your ball ends
  // up after contact is what the live preview is for and what the ghost marks;
  // the road is the half of the shot the player has to choose, which is the
  // run from the cue to the ball it has to start on.
  if (picked.approach?.length) {
    bands.push({ segs: picked.approach, ink: PALETTE.player, opacity: 0.4, size: 0.85 });
  }
  // THE WHOLE CHAIN UP TO THE GOAL, and not one leg further. On a combination
  // the interesting part is the middle — the ball that turns and passes the
  // shot on — and stopping at the goal leg is what keeps the road a plan
  // rather than a scribble: everything past it is true, irrelevant, and what
  // made the first version of this unreadable.
  for (let i = 0; i <= picked.at; i += 1) {
    const leg = picked.shot.objectPath[i];
    if (leg?.segs?.length) bands.push({ segs: leg.segs, ink: inkOf(leg.ball), opacity: 0.62 });
  }
  // WHAT THE ROAD SAYS, in the same object as the road. A board that coaches
  // the shot in words and draws it on the felt has to take both from one
  // search, or the two eventually describe different strokes — which is how a
  // board came to tell a player to pot a ball that could not be reached from
  // where their cue was standing.
  // THE HEADING ITSELF, so a check can play the road the player is being shown
  // and find out whether it does what the felt says it does.
  bands.plan = { number: goal.number, slot: goal.slot };
  bands.heading = goal.heading ?? null;
  return bands;
}

/**
 * Which goal to coach, when the board has not named one.
 *
 * The shortest ball-to-pocket run on the table, because the angular tolerance
 * of a pot falls off as one over that distance — so the easiest shot is the
 * one the geometry supports rather than a preference. Among goals that tie,
 * the one with more working headings.
 */
function bestGoal(list, want) {
  if (want.number != null || want.reach != null) return list[0];
  let best = null;
  for (const goal of list) {
    const ball = game.enemies.find((e) => e.alive && e.number === goal.number);
    const pocket = rooms.table.pockets.find((p) => p.slot === goal.slot);
    if (!ball || !pocket) continue;
    const d = Math.hypot(pocket.x - ball.x, pocket.z - ball.z);
    if (!best || d < best.d - 0.01 || (Math.abs(d - best.d) <= 0.01 && goal.hits.length > best.goal.hits.length)) {
      best = { d, goal };
    }
  }
  return best?.goal ?? list[0];
}

/**
 * The middle of the widest contiguous run of working headings.
 *
 * Not the first that works and not a stored one: the middle of the widest
 * window is the shot with the most room for error either side, which is the
 * shot worth teaching.
 */
function widestMiddle(hits, step) {
  let best = { from: hits[0], to: hits[0] };
  let run = { from: hits[0], to: hits[0] };
  for (let i = 1; i < hits.length; i += 1) {
    if (hits[i] - hits[i - 1] <= step * 1.5) run.to = hits[i];
    else {
      if (run.to - run.from >= best.to - best.from) best = run;
      run = { from: hits[i], to: hits[i] };
    }
  }
  if (run.to - run.from >= best.to - best.from) best = run;
  const centre = (best.from + best.to) / 2;
  return hits.reduce((a, d) => (Math.abs(d - centre) < Math.abs(a - centre) ? d : a), hits[0]);
}

/**
 * The leg of this projection that achieves the goal, if any.
 *
 * @param {object} shot     a projection from projectShot
 * @param {object} want     {number, slot} | {reach} | {} for "any pot at all"
 * @param {Array}  pockets
 */
function goalLeg(shot, want, pockets) {
  const miss = { at: -1 };
  for (let i = 0; i < shot.objectPath.length; i += 1) {
    const leg = shot.objectPath[i];
    if (!leg?.segs?.length) continue;
    if (want.reach != null) {
      // "Reach this ball" boards: the shot has to move it, which is what a leg
      // in the chain means.
      if (leg.ball?.number === want.reach) return { at: i, number: want.reach };
      continue;
    }
    if (want.number != null && leg.ball?.number !== want.number) continue;
    const at = leg.pocket || leg.tailPocket || null;
    if (!at) continue;
    if (want.slot && at.slot !== want.slot) continue;
    return { at: i, number: leg.ball?.number, slot: at.slot };
  }
  return miss;
}

/* ------------------------------------------------------------------ *
 * THE LINE IS THE SHOT
 *
 * From playtest: "50% of the time or more, when a line said a ball was going
 * to sink into a pocket, the ball actually went at a different angle after
 * being hit and never went into the pocket. Our projected lines need to be
 * 100% accurate."
 *
 * The line used to be a separate model of the table: rays swept through
 * static geometry, one ball at a time, with the two-body impulse solved on
 * paper at each contact. It could not see two moving balls meet (a struck
 * ball banking back into the cue ball that is still rolling, the commonest
 * miss), and every one of its simplifications was a place to disagree with
 * the table.
 *
 * So the preview is no longer a model. It PLAYS the shot: the real physics,
 * the real balls, the same fixed steps the stroke will take (motionStep),
 * with everything a stroke does to the screen, the score and the sound
 * switched off and every ball put back afterward. What it draws is a record
 * of what happened, so it is the shot by construction.
 * ------------------------------------------------------------------ */

/**
 * THE BOTTOM ROW NEVER OVERLAPS (from playtest: "the orange score badge at the
 * bottom of the screen covers the freeze shot meter"). The score boxes sit in
 * the gap between the shots on the left and Freeze frame on the right, and
 * shrink to fit it when the numbers, the shot count or a narrow phone would
 * otherwise run them into either side.
 */
function fitScoreFeed() {
  const box = feed.root;
  if (!box || box.hidden || box.classList.contains('tucked')) return;
  const L = uiLayer.getBoundingClientRect();
  const left = hud.root.querySelector('.hud-strokes')?.getBoundingClientRect();
  const right = hud.root.querySelector('.hud-freeze')?.getBoundingClientRect();
  if (!left || !right || !L.width) return;
  const gapL = (left.width ? left.right : L.left) - L.left + 6;
  const gapR = (right.width ? right.left : L.right) - L.left - 6;
  const room = Math.max(40, gapR - gapL);
  const natural = box.offsetWidth || 1;
  const scale = Math.min(1, room / natural);
  box.style.left = `${(gapL + gapR) / 2}px`;
  box.style.transform = `translateX(-50%) scale(${scale.toFixed(3)})`;
  box.style.transformOrigin = '50% 100%';
}

/** One physics step of the table. The stroke and the preview both use only this. */
const SIM_H = TIME.fixedStep;
const SIM_MAX_PER_FRAME = 12;

function motionStep(h) {
  player.prevX = player.x;
  player.prevZ = player.z;
  if (player.alive) player.stepMotion(h);
  for (const ball of game.enemies) {
    ball.prevX = ball.x;
    ball.prevZ = ball.z;
    ball.stepMotion(h);
  }
  physics.update(h, game);
}

/** What a portal does to the ribbon behind the ball, while the preview plays. */
const NO_TRAIL = { clear() {}, push() {}, decay() {}, rebuild() {} };

/**
 * Play the shot (`dir`, `power`) from the table as it stands, put everything
 * back, and return what happened: each ball's path, corner by corner, every
 * contact, every pot, and the scratch.
 */
function playAim(dir, power) {
  const bodies = [player, ...game.enemies];
  const saved = bodies.map((b) => ({ ...b }));
  const realOn = game.on;
  const realTrail = player.trail;
  const realMidStroke = game.midStroke;
  const realPhase = game.phase;
  const rec = { cueHits: [], contacts: [], pots: [], scratch: null, fouls: [], objects: [], unsure: false, steps: 0 };
  const potted = [];
  const spawn = { x: rooms.layout.spawn.x, z: spawnZ() };
  const at = () => rec.steps;
  const handlers = {
    cueStrike({ player: p, enemy, nx, nz }) {
      const hit = { body: enemy, x: p.x, z: p.z, nx: -nx, nz: -nz, bx: enemy.x, bz: enemy.z, t: at(), speed: p.speed, bounces: p.bouncesUsed };
      rec.cueHits.push(hit);
      rec.contacts.push({ a: player, b: enemy, ax: p.x, az: p.z, bx: enemy.x, bz: enemy.z, t: at() });
      return {};
    },
    carom({ striker, target }) {
      rec.contacts.push({ a: striker, b: target, ax: striker.x, az: striker.z, bx: target.x, bz: target.z, t: at() });
    },
    potted({ ball, pocket }) {
      if (!ball.alive) return;
      if (!(ball.number > 0)) {
        ball.alive = false;
        return;
      }
      // the mission's verdict on this pot, after the ones before it this shot
      const reasons = tutorial.running ? [] : rules.foulsAhead([...potted, ball.number]);
      const foul = reasons[reasons.length - 1] || null;
      rec.pots.push({ ball, pocket, t: at(), foul, x: ball.x, z: ball.z });
      if (foul) {
        // it comes back to its spot, as rooms.respot puts it: home if clear
        const others = game.enemies.filter((b) => b !== ball && b.alive);
        const home = Number.isFinite(ball.homeX) && others.every((b) => Math.hypot(b.x - ball.homeX, b.z - ball.homeZ) > 1.6) && !rooms.table.blocked(ball.homeX, ball.homeZ, 1.2);
        if (rooms.authored && home) {
          ball.x = ball.homeX;
          ball.z = ball.homeZ;
          ball.vx = 0;
          ball.vz = 0;
          ball.state = ENEMY_STATE.ACTIVE;
          ball.respotted = true;
        } else {
          // somewhere the room's dice decide: past here the table cannot be
          // played in advance, so the preview stops trusting what follows
          ball.alive = false;
          rec.unsure = true;
        }
        return;
      }
      potted.push(ball.number);
      ball.alive = false;
    },
    scratch({ player: p, pocket }) {
      if (rec.scratch) return;
      rec.scratch = { pocket, t: at(), x: p.x, z: p.z };
      p.resetAt(spawn.x, spawn.z);
    },
    objectHit({ object, isCue }) {
      if (!isCue || !object.armed || rec.objects.includes(object)) return;
      rec.objects.push(object);
      if (object.kind === 'kicker') rec.unsure = true;
    },
    playerRebound(event) {
      if (event.kind === 'bumper') bumperKick(event.player);
    }
  };
  const noop = () => {};
  game.on = new Proxy(handlers, { get: (t, k) => t[k] || noop });
  player.trail = NO_TRAIL;
  game.midStroke = true;
  game.phase = 'resolve';

  // the path of every ball, corner by corner, from where it stands
  const paths = bodies.map((b) => ({ body: b, pts: [b.x, b.z], breaks: [], done: false, v0: Math.hypot(b.vx, b.vz) }));
  try {
    player.scratchGuard = 0;
    player.launchMotion({ dirX: dir.x, dirZ: dir.z, power, mods: shotMods() });
    let still = 0;
    const max = Math.ceil(RULES.strokeTimeout / SIM_H);
    for (; rec.steps < max; rec.steps++) {
      const alive = bodies.map((b) => b.alive);
      const scratched = !!rec.scratch;
      motionStep(SIM_H);
      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        const path = paths[i];
        if (path.done || !alive[i]) continue;
        const t = b.stepTrail;
        const n = b.stepTrailN || 0;
        if (t && n >= 2) {
          const jumps = b.stepTrailJump || 0;
          for (let k = 1; k < n; k++) {
            if (jumps & (1 << (k - 1))) path.breaks.push(path.pts.length);
            path.pts.push(t[k * 2], t[k * 2 + 1]);
          }
        }
        // the cue ball is drawn to the pocket it scratches in, and a ball the
        // mission sends back is drawn to the pocket it was refused by
        if ((i === 0 && !scratched && rec.scratch) || (i > 0 && b.respotted) || !b.alive) {
          if (i === 0 && rec.scratch) path.pts.push(rec.scratch.x, rec.scratch.z);
          path.done = true;
        }
      }
      const moving = bodies.some((b) => b.alive && (b.vx !== 0 || b.vz !== 0));
      if (!moving) {
        still += 1;
        if (still > 1) break;
      } else still = 0;
    }
  } finally {
    game.on = realOn;
    player.trail = realTrail;
    game.midStroke = realMidStroke;
    game.phase = realPhase;
    bodies.forEach((b, i) => {
      for (const k of Object.keys(b)) if (!(k in saved[i])) delete b[k];
      Object.assign(b, saved[i]);
    });
  }
  rec.paths = paths;
  return rec;
}

/** A path's corners as the drawn segments: collinear runs merged, portal legs left out. */
/** True while the shot being drawn curves (only then is a small turn a bend, not a rail). */
let pathBend = false;
function pathSegments(pts, breaks, from = 0, to = pts.length / 2 - 1) {
  const segs = [];
  let bounce = 0;
  let ax = pts[from * 2];
  let az = pts[from * 2 + 1];
  let dx = 0;
  let dz = 0;
  for (let i = from + 1; i <= to; i++) {
    const bx = pts[i * 2];
    const bz = pts[i * 2 + 1];
    if (breaks.includes(i)) {
      // a portal: the leg into the ring ends, the next starts at the far one
      if (dx || dz) segs.push({ ax, az, bx: pts[(i - 1) * 2], bz: pts[(i - 1) * 2 + 1], bounce, kind: 'portal' });
      ax = bx;
      az = bz;
      dx = 0;
      dz = 0;
      continue;
    }
    const ex = bx - pts[(i - 1) * 2];
    const ez = bz - pts[(i - 1) * 2 + 1];
    const el = Math.hypot(ex, ez);
    if (el < 1e-7) continue;
    const ux = ex / el;
    const uz = ez / el;
    if (dx || dz) {
      // the same heading: the same straight line, carry on
      if (Math.abs(ux * dz - uz * dx) < 1e-6 && ux * dx + uz * dz > 0) continue;
      const cx = pts[(i - 1) * 2];
      const cz = pts[(i - 1) * 2 + 1];
      // A CURVE TURNS A LITTLE EVERY STEP (Curve Shot): that is one bending
      // leg, not a rail per step. A rail turns it by far more than this.
      const bend = pathBend && Math.abs(ux * dz - uz * dx) < 0.07 && ux * dx + uz * dz > 0;
      segs.push({ ax, az, bx: cx, bz: cz, bounce, kind: bend ? 'curve' : 'rail' });
      if (!bend) bounce += 1;
      ax = cx;
      az = cz;
    }
    dx = ux;
    dz = uz;
  }
  const lx = pts[to * 2];
  const lz = pts[to * 2 + 1];
  if ((dx || dz) && Math.hypot(lx - ax, lz - az) > 1e-7) segs.push({ ax, az, bx: lx, bz: lz, bounce, kind: 'rail' });
  return segs;
}

/** Index of the corner nearest (x, z), at or after `from`. */
function cornerAt(pts, x, z, from = 0) {
  let best = from;
  let bd = Infinity;
  for (let i = from; i < pts.length / 2; i++) {
    const d = Math.hypot(pts[i * 2] - x, pts[i * 2 + 1] - z);
    if (d < bd) {
      bd = d;
      best = i;
    }
  }
  return best;
}

const segsLength = (segs) => segs.reduce((t, g) => t + Math.hypot(g.bx - g.ax, g.bz - g.az), 0);

/**
 * The played shot, in the three shapes the drawing has always read: the cue's
 * approach to its first ball (`prediction`), the cue after it (`cuePath`), and
 * each ball it moved (`objectPath`), up to that ball's own first contact and
 * on past it (`tail`).
 */
function simulateAim(dir, power) {
  const rec = playAim(dir, power);
  pathBend = !!game.shot.curve;
  const [cue, ...balls] = rec.paths;
  const first = rec.cueHits[0] || null;
  const end = cue.pts.length / 2 - 1;
  const split = first ? cornerAt(cue.pts, first.x, first.z) : end;
  const approach = pathSegments(cue.pts, cue.breaks, 0, split);
  if (first && approach.length) approach[approach.length - 1].kind = 'body';
  const scratchedFirst = rec.scratch && (!first || rec.scratch.t <= first.t);
  const prediction = {
    segments: approach,
    hit: first ? { body: first.body, x: first.x, z: first.z, nx: first.nx, nz: first.nz, bounces: first.bounces } : null,
    caromDir: first ? { x: first.nx, z: first.nz } : null,
    bounces: approach.length ? approach[approach.length - 1].bounce : 0,
    totalDistance: segsLength(approach),
    hitSpeed: first ? first.speed : null,
    endSpeed: first ? first.speed : 0,
    pocket: scratchedFirst ? rec.scratch.pocket : null,
    portals: cue.breaks.filter((b) => b <= split).length,
    played: true,
    unsure: rec.unsure
  };
  if (scratchedFirst && approach.length) approach[approach.length - 1].kind = 'pocket';
  let cuePath = null;
  if (first && split < end) {
    const segments = pathSegments(cue.pts, cue.breaks, split, end);
    if (segments.length) {
      if (rec.scratch && !scratchedFirst) segments[segments.length - 1].kind = 'pocket';
      cuePath = {
        segments,
        bounces: segments[segments.length - 1].bounce,
        portals: cue.breaks.filter((b) => b > split).length,
        pocket: rec.scratch && !scratchedFirst ? rec.scratch.pocket : null,
        hits: [],
        totalDistance: segsLength(segments)
      };
    }
  }

  // every ball the shot moves, in the order it started moving
  const objectPath = [];
  for (const path of balls) {
    const b = path.body;
    if (path.pts.length < 4) continue;
    const segsAll = pathSegments(path.pts, path.breaks);
    if (!segsAll.length || segsLength(segsAll) < 1e-3) continue;
    const contacts = rec.contacts.filter((c) => c.a === b || c.b === b);
    // A ball at rest is set moving by its first contact, and the leg runs to
    // its NEXT one; a ball already rolling (a frozen stroke) runs to its first.
    const rolling = path.pts.length >= 4 && (path.v0 || 0) > 0;
    const startT = rolling ? 0 : contacts.length ? contacts[0].t : 0;
    const next = rolling ? contacts[0] : contacts[1];
    const pot = rec.pots.find((p) => p.ball === b) || null;
    let leg;
    if (next && (!pot || next.t < pot.t)) {
      const cx = next.a === b ? next.ax : next.bx;
      const cz = next.a === b ? next.az : next.bz;
      const k = cornerAt(path.pts, cx, cz, 1);
      const last = path.pts.length / 2 - 1;
      leg = {
        ball: b,
        segs: pathSegments(path.pts, path.breaks, 0, k),
        tail: k < last ? pathSegments(path.pts, path.breaks, k, last) : [],
        contact: { x: cx, z: cz },
        pocket: null,
        tailPocket: pot ? pot.pocket : null
      };
    } else {
      leg = { ball: b, segs: segsAll, tail: [], contact: null, pocket: pot ? pot.pocket : null, tailPocket: null };
    }
    leg.potT = pot ? pot.t : Infinity;
    leg.startT = startT;
    leg.foul = pot?.foul || null;
    objectPath.push(leg);
  }
  objectPath.sort((a, b) => a.startT - b.startT);
  return { prediction, cuePath, objectPath, rec };
}

/** The last shot the preview played, so the same exact shot is the one taken. */
let aimMemo = null;

/** The table the shot is played from: where everything is and how it moves. */
const tableKey = () =>
  `${player.x},${player.z},${player.vx},${player.vz},${game.enemies.map((b) => (b.alive ? `${b.x},${b.z},${b.vx},${b.vz}` : '-')).join(';')}|${shotMods().key}`;

/** The modifiers the next shot carries, as the physics reads them. */
function shotMods() {
  const s = game.shot;
  return { curve: s.curve || 0, follow: s.follow || 0, side: s.side || 0, bomb: !!s.bomb, key: `${s.curve || 0},${s.follow || 0},${s.side || 0},${s.bomb ? 1 : 0}` };
}
const aimKey = () => `${player.aimDir.x},${player.aimDir.z},${player.aimPower}|${tableKey()}`;

function playedAim() {
  const key = aimKey();
  if (aimMemo && aimMemo.key === key) return aimMemo;
  const dl = Math.hypot(player.aimDir.x, player.aimDir.z) || 1;
  const dir = { x: player.aimDir.x / dl, z: player.aimDir.z / dl };
  aimMemo = { key, table: tableKey(), dir, power: player.aimPower, ...simulateAim(dir, player.aimPower) };
  return aimMemo;
}

/**
 * THE SHOT ON THE FELT. Letting go strikes exactly the shot last drawn, even
 * if the thumb drifted after the frame that drew it: the line is the promise.
 */
function drawnShot() {
  const shot = game.drawnShot;
  return shot && shot.table === tableKey() ? shot : null;
}

function refreshPrediction() {
  if (!player.alive) return;
  // THE SHOT, PLAYED (see playAim): not a model of it.
  const t0 = performance.now();
  const shot = playedAim();
  game.aimCost = performance.now() - t0;
  game.drawnShot = shot;
  const prediction = shot.prediction;
  const cuePath = shot.cuePath;
  const objectPath = shot.objectPath;
  // ONE LIST, TWO RENDERERS. The ghost balls on the felt and the labels on the
  // UI layer are both drawn from these, so the shape you see and the words
  // next to it can never end up describing different places.
  const fouls = foulPreview(objectPath);
  // The words that go with the red line. The first refusal is the one that
  // matters: it is the one the stroke reaches first, and fixing it is what the
  // player is about to do.
  const first = fouls.values().next().value;
  game.aimFoul = first ? (first.reason === 'eight' ? '8 GOES LAST' : `THE ${first.next} FIRST`) : null;
  game.aimTags = aimGhosts(prediction, cuePath, objectPath, fouls);
  player.showTrajectory(prediction, {
    pockets: rooms.table.pockets,
    power: player.aimPower,
    cuePath,
    objectPath,
    // One hue per leg, taken from the ball traveling it — except a ball the
    // mission would refuse, which travels in red. The line is the promise, so
    // the line is where a refusal has to appear.
    legInks: objectPath.map((leg, i) => (fouls.has(i) ? PALETTE.bad : inkOf(leg.ball))),
    ghosts: game.aimTags,
    // a thumb is down: the stick shows only then (TRAJECTORY.stickShow)
    held: input.isAiming
  });
}

/** Heading when the current hold began; used to measure how far it turned. */
let aimStartDir = null;

// THE DISMISSING PRESS IS ALSO THE FIRST AIM.
//
// This used to swallow the tap so a player could not read nothing and shoot
// immediately. But the banner already waits indefinitely — the tap IS the
// signal that they are done reading — and eating it meant the first press
// after every room did nothing at all. That does not read as "banner
// dismissed", it reads as the controls having stopped working, which is
// exactly how it was reported. The press clears the banner and goes on to
// start the aim, so the game answers every touch.
stage.addEventListener(
  'pointerdown',
  () => {
    if (hud.bannerWaiting) hud.hideBanner();
  },
  { capture: true }
);

const input = new InputManager(stage, {
  camera,
  // Aiming is only possible while the table is frozen. During a stroke the
  // pointer means something else entirely — see the freeze tap below.
  isEnabled: () =>
    game.running &&
    player.alive &&
    // a held curve shot: the bend bar has the thumb now
    !game.bendHold &&
    game.state !== 'modal' &&
    // a table's intro card is up: the first tap starts the table, not a shot
    !game.introUp &&
    // A cleared room is decided. The exits are buttons on the scorecard now,
    // so there is nothing left to shoot at and a stray drag can only take the
    // cue ball somewhere confusing.
    game.state !== 'cleared' &&
    !menuOpen &&
    !achFromRun &&
    // A finished lesson is FINISHED: the table stops taking shots so the
    // completion card is not competing with a live cue.
    !tutorial?.awaitingNext &&
    game.phase === 'aim',
  // The ball is what the cursor aims from.
  getAnchor: () => ({ x: player.x, z: player.z }),
  onAimStart: () => {
    analytics.aimStart(); // analytics
    uiLayer.classList.add('aiming');
    const h = input.heading;
    aimStartDir = { x: h.x, z: h.z };
    game.lastTurn = 0;
    const hasFocus = player.startAim();
    if (hasFocus) {
      engine.setBulletTime(true);
      audio.focusEnter();
    }
  },
  onAimUpdate: (aim) => {
    noteAimPower(aim);
    player.updateAim(aim);
    showPad(aim);
    // the line is played once a frame, in the frame loop: a touch screen that
    // reports twice a frame would otherwise play every shot twice
    if (aim.valid) {
      game.aimDirty = true;
    } else {
      game.drawnShot = null;
      player.hideTrajectory();
      game.aimTags = null;
      game.aimFoul = null;
    }
  },
  onAimCancel: () => {
    juice.charge(null);
    juice.pushIn(null);
    game.drawnShot = null;
    uiLayer.classList.remove('aiming');
    wasMaxed = false;
    hud.setPad(null);
    if (engine.inBulletTime) audio.focusExit();
    engine.setBulletTime(false);
    player.cancelAim();
    analytics.aimCancel(); // analytics
  },
  onRelease: (aim) => {
    uiLayer.classList.remove('aiming');
    wasMaxed = false;
    hud.setPad(null);
    if (aimStartDir) {
      const dot = clamp(aimStartDir.x * aim.dirX + aimStartDir.z * aim.dirZ, -1, 1);
      game.lastTurn = (Math.acos(dot) * 180) / Math.PI;
      aimStartDir = null;
    }
    if (engine.inBulletTime) audio.focusExit();
    engine.setBulletTime(false);
    // A CURVE SHOT HOLDS (review round 3): letting go locks the aim, and the
    // bend is set on the held line before it is struck (holdForBend)
    if (game.shot.curveArmed && !game.headless) {
      holdForBend(aim);
      return;
    }
    strikeShot(aim);
  },
  onFlick: (aim) => {
    analytics.shot(aim, 'flick'); // analytics
    uiLayer.classList.remove('aiming');
    hud.setPad(null);
    // THERE IS NO FREE MOVE.
    //
    // The dash used to be a no-cost reposition, which is fine when the threat
    // is real-time and fatal when the budget is strokes: you could walk the
    // cue ball anywhere for nothing. A flick is now simply a soft shot, and it
    // costs the same one stroke every other shot does.
    engine.setBulletTime(false);
    player.cancelAim();
    player.launch({ ...aim, power: PLAYER.minPower }, game);
    if (game.midStroke) resumeStroke();
    else beginStroke();
    moments.unfreeze();
  }
});

/**
 * THE FREEZE TAP.
 *
 * While a stroke is resolving the pointer does not aim — it stops the table.
 * The gesture is deliberately the same one that aims, because it is the same
 * instinct ("I want to do something about this") and the game already knows
 * which of the two you can mean from the phase it is in.
 */
stage.addEventListener(
  'pointerdown',
  (event) => {
    if (!game.running || menuOpen || game.state === 'modal') return;
    if (game.phase !== 'resolve') return;
    event.preventDefault();
    // A tap with a freeze in hand still freezes, while the balls are moving.
    // Otherwise it hurries the numbers along.
    // The FREEZE button freezes (from review); anywhere else, a tap hurries
    // the numbers along.
    if (feed.busy) feed.speedUp();
  },
  { passive: false }
);
hud.onFreeze = () => tryFreeze();
hud.onTargetBeaten = (bar) => game.state === 'playing' && !game.headless && !tutorial.running && polish.targetBeaten(bar, hud.tableValue);

/* ------------------------------------------------------------------ *
 * Resize handling
 * ------------------------------------------------------------------ */

/**
 * PUT THE COACHING BAND WHERE THERE IS NO TABLE.
 *
 * The camera frames the arena edge to edge — `viewHeight` is the arena's
 * height, not the arena plus a margin — so the felt runs from the top of the
 * layer to the bottom and the two far corner pockets sit up under the HUD.
 * There is exactly one horizontal strip with nothing in it: below those
 * corner pockets, above everything a board can place.
 *
 * The band is put there, measured rather than guessed. A percentage got it
 * right on a 9:16 phone by arithmetic accident and would have drifted onto
 * the felt on the next aspect ratio — and "it never overlaps play" is the one
 * property the whole direction rests on, so it should be true by construction.
 */
function layoutBand() {
  const pockets = rooms?.table?.pockets;
  const h = uiLayer.clientHeight;
  if (!pockets?.length || !h) return;
  // A lesson buys its own strip and puts the band in it (Tutorial._layoutCoach),
  // so there is nothing to anchor to the felt. Outside a lesson the band still
  // has to find the one gap in a table drawn edge to edge.
  if (bandReserve > 0.5) return;
  const visZ = (camera.top - camera.bottom) / camera.zoom;
  const toY = (z) => ((z - camera.position.z) / visZ + 0.5) * h;
  // The lowest edge of anything in the top row of pockets, plus a hair.
  let floor = 0;
  for (const p of pockets) {
    const y = toY(p.z);
    if (y > h * 0.25) continue; // not a far-side pocket
    floor = Math.max(floor, y + (p.radius / visZ) * h * TABLE.pocket.mouthScale);
  }
  uiLayer.style.setProperty('--coach-top', `${Math.round(floor + 4)}px`);
}

/* ------------------------------------------------------------------ *
 * THE RESERVE — screen given to the coach, taken off the table
 *
 * The band used to sit ON the felt, in the one strip a board could not place
 * anything in: below the far corner pockets, above the rack. That strip is
 * real, and it is still where the band goes with no reserve — but "a board
 * cannot place a ball there" is not the same as "a ball cannot END there",
 * and a ball that rolls up under the band is a ball the player cannot see.
 * Reported exactly that way: the yellow one went behind the bar.
 *
 * So a lesson buys the space instead of borrowing it. `bandReserve` is a strip
 * of screen at the top that the table is not drawn in; the arena shrinks to
 * fit what is left, and the band lives in the strip with nothing behind it.
 *
 * IT IS THE CAMERA, NOT THE CANVAS. Resizing the drawing buffer to make room
 * would reallocate the framebuffer and every post-processing target on each
 * frame of the animation. An orthographic frustum can be widened instead: the
 * canvas stays exactly as it is, the world simply maps into fewer of its
 * pixels. So the transition is free, and everything that projects world to
 * screen — the spotlight, the tags, the band's own anchor — already reads the
 * camera and follows without knowing anything happened.
 * ------------------------------------------------------------------ */

/**
 * Ask for a reserve. Animated, because the table growing back to full screen
 * at the end of the tutorial is the moment the game hands itself over — a jump
 * cut there reads as a bug rather than as a curtain going up.
 *
 * @param {number} px      how much screen to hold back
 * @param {boolean} [now]  skip the easing (entering the tutorial, a resize)
 */
function setBandReserve(px, now = false) {
  const want = Math.max(0, px || 0);
  if (Math.abs(want - bandReserveTarget) < 0.5 && !now) return;
  bandReserveTarget = want;
  if (now) {
    bandReserve = want;
    bandReserveT = 1;
  } else {
    bandReserveFrom = bandReserve;
    bandReserveT = 0;
  }
  // The stage changes shape once, here, for the value being moved TO.
  resize();
}

// Readable from a check, like the rest of the game's state — tools/ measures
// the strip the table gave up rather than inferring it from a screenshot.
if (typeof window !== 'undefined') {
  window.__reserve = () => ({ now: bandReserve, target: bandReserveTarget, eased: bandReserveT });
}

function updateBandReserve(dt) {
  if (bandReserveT >= 1) return;
  bandReserveT = Math.min(1, bandReserveT + dt / BAND_RESERVE_TIME);
  const u = bandReserveT;
  const k = u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2; // ease in-out cubic
  bandReserve = bandReserveFrom + (bandReserveTarget - bandReserveFrom) * k;
  applyReserve();
}

/**
 * Map the arena into the stage MINUS the reserve, and push it to the bottom.
 *
 * The stage is aspect-locked to the arena, so with no reserve the frustum is
 * the arena exactly and every world unit is the same number of pixels it has
 * always been. With one, the same arena has to fit in a shorter box: world
 * units per pixel goes up, the frustum grows to cover the whole canvas at that
 * scale, and the camera slides up-world by half the reserve so the surplus
 * lands above the table rather than around it.
 */
function applyReserve() {
  const h = stage.clientHeight;
  const w = stage.clientWidth;
  if (!h || !w) return;
  // A cap, so a band that somehow measured huge cannot squeeze the felt into
  // a letterbox. Past this the band overlaps again, which is the lesser fault.
  // THE PLAY BANDS: the HUD's top bar and bottom row get screen of their own,
  // so nothing the player reads sits on the felt. A lesson's band reserve
  // replaces the top band when it is taller.
  const top = Math.max(Math.min(bandReserve, h * 0.42), playBands.top);
  const bottom = playBands.bottom;
  const reserve = top - bottom;
  const perPixel = viewHeight / Math.max(1, h - top - bottom);
  camera.top = (perPixel * h) / 2;
  camera.bottom = -camera.top;
  camera.right = (perPixel * w) / 2;
  camera.left = -camera.right;
  // -z is screen-up: moving the camera up-world pushes the table down-screen.
  // NOT via lookAt — the orientation was set once at boot and re-aiming at a
  // moved center would tilt a camera whose whole job is to be straight down.
  //
  // AND THE ENGINE HAS TO BE TOLD, because it owns this position: it rewrites
  // camera.position from its own `basePosition` every frame to apply shake.
  // Setting only the camera meant the reserve was undone on the next frame —
  // and the guard that watched for the table intruding then bought the same
  // strip again, every frame, forever. That is what the table creeping down at
  // the start of every board actually was.
  const z = -(perPixel * reserve) / 2;
  camera.position.z = z;
  if (engine?.basePosition) engine.basePosition.z = z;
  camera.updateProjectionMatrix();
  layoutBand();
}

/**
 * Measure the bands from the HUD itself, so they fit whatever the type and
 * the phone make of them: the top bar's bottom edge, and the top of the
 * bottom row (shots and Freeze frame; the score boxes are sized to that row).
 */
const playBands = { top: 0, bottom: 0 };
function measurePlayBands() {
  const L = uiLayer.getBoundingClientRect();
  if (!L.height) return;
  const topBar = hud.root.querySelector('.hud-top');
  const rows = ['.hud-strokes', '.hud-freeze'].map((q) => hud.root.querySelector(q)).filter(Boolean);
  const t = topBar ? topBar.getBoundingClientRect() : null;
  playBands.top = t && t.height ? Math.round(t.bottom - L.top) - 6 : 0;
  let rowTop = L.bottom;
  for (const r of rows) {
    const b = r.getBoundingClientRect();
    if (b.height) rowTop = Math.min(rowTop, b.top);
  }
  playBands.bottom = Math.max(0, Math.round(L.bottom - rowTop) + 6);
}

function resize() {
  const { width, height } = layoutStage();
  measurePlayBands();
  const pr = Math.min(window.devicePixelRatio || 1, quality.tier >= 1 ? RENDER.adaptive.lowPixelRatio : RENDER.maxPixelRatio);
  renderer.setPixelRatio(pr);
  renderer.setSize(width, height, false);
  if (composer) {
    composer.setPixelRatio(pr);
    composer.setSize(width, height);
  }
  applyReserve();
}

const initial = layoutStage();
buildComposer(initial.width, initial.height);
resize();

window.addEventListener('resize', resize);
// The faces change the bands' heights once they load.
document.fonts?.ready?.then(() => resize());
window.addEventListener('orientationchange', () => setTimeout(resize, 120));
if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);

/* ------------------------------------------------------------------ *
 * Boot
 * ------------------------------------------------------------------ */

const tutorial = new Tutorial({
  layer: uiLayer,
  game,
  player,
  rooms,
  input,
  fx,
  hud,
  engine,
  spawnZ,
  setBandReserve,
  solveCoachRoute,
  roadAlong,
  drawCoachRoute,
  resetRun: resetRunState,
  allDone: () => achievements.unlock('lessons'),
  finish: startRun
});
if (typeof window !== 'undefined') game.tutorial = tutorial;
analytics.attach({ game, tutorial, rules, rooms, moments, achievements, isMenu: () => menuOpen }); // analytics
const menuMain = document.getElementById('menu-main');
const menuSettings = document.getElementById('menu-settings');
const menuModes = document.getElementById('menu-modes');
const $ = (id) => document.getElementById(id);

/**
 * The menu runs the real game behind it rather than a video: attract mode is
 * the actual simulation with input disabled and a bot taking shots, so the
 * background can never drift out of sync with how the game currently looks.
 */
let menuOpen = true;
/** Bumped whenever a table's intro is overtaken (a menu, a new table): a
 * band still sweeping then never opens its now-stale card. */
let introSeq = 0;
let attractTimer = 0;

let muted = false;
try {
  muted = localStorage.getItem('billiard-muted') === '1';
} catch {
  /* private mode */
}

function applyMute() {
  audio.setMuted(muted);
  $('set-mute').textContent = muted ? 'Sound: Off' : 'Sound: On';
  try {
    localStorage.setItem('billiard-muted', muted ? '1' : '0');
  } catch {
    /* no-op */
  }
}

/* ------------------------------------------------------------------ *
 * First visit, or back again (from review)
 * ------------------------------------------------------------------ */

const BEST_KEY = 'lightline-best-v1';

/** The furthest table cleared and the best run score, on this device. */
function loadBest() {
  try {
    return JSON.parse(localStorage.getItem(BEST_KEY) || 'null') || { table: 0, score: 0 };
  } catch {
    return { table: 0, score: 0 };
  }
}

const TABLE_BEST_KEY = 'lightline-table-best-v1';

/** Each table's best score on this device, and whether it has been cleared. */
function loadTableBests() {
  try {
    return JSON.parse(localStorage.getItem(TABLE_BEST_KEY) || '{}') || {};
  } catch {
    return {};
  }
}

function saveTableBest(level, score, cleared, stars = {}) {
  const all = loadTableBests();
  const was = all[level] || { score: 0, cleared: false };
  // STARS (round 11), kept once earned: t beat the target, a every ball
  // down, o every ball down in order
  const s = was.stars || {};
  all[level] = { score: Math.max(was.score, score), cleared: was.cleared || cleared, stars: { t: !!(s.t || stars.t), a: !!(s.a || stars.a), o: !!(s.o || stars.o) } };
  try {
    localStorage.setItem(TABLE_BEST_KEY, JSON.stringify(all));
  } catch {
    /* private mode */
  }
}

function saveBest(table, score) {
  const best = loadBest();
  const next = { table: Math.max(best.table, table), score: Math.max(best.score, score) };
  try {
    localStorage.setItem(BEST_KEY, JSON.stringify(next));
  } catch {
    /* private mode */
  }
}

/**
 * THE HOME SCREEN (from review): the name and one big Play; Settings as an
 * icon in one corner, the achievements trophy with its progress in the other.
 * Play takes a first visit into the lessons and anyone else to the play
 * screen.
 */
function showHome() {
  $('trophy-badge').textContent = `${achievements.count}/${achievements.total}`;
}

/** One menu panel at a time; the corner icons belong to the home screen. */
function showPanel(name) {
  for (const [key, el] of Object.entries({ main: menuMain, settings: menuSettings, modes: menuModes, play: $('menu-play'), ach: $('menu-ach') })) {
    el.hidden = key !== name;
  }
  $('btn-settings').hidden = name !== 'main';
  $('btn-trophy').hidden = name !== 'main';
  if (name === 'main') showHome();
  polish.menuPanel({ main: menuMain, settings: menuSettings, modes: menuModes, play: $('menu-play'), ach: $('menu-ach') }[name], { home: name === 'main' });
}

/* ------------------------------------------------------------------ *
 * The run you left (from review: "a big continue button for where you
 * left off"). Saved as each table begins, so Continue starts that table
 * again with everything the run had walking in. Cleared when the run ends.
 * ------------------------------------------------------------------ */

const RUN_KEY = 'lightline-run-v1';

function saveRun() {
  // not the table racked behind the menu at boot: that would overwrite the
  // run a player is coming back to
  if (menuOpen || game.headless || tutorial.running || game.practice || game.replay) return;
  // a run that reaches a table opens it on the Tables tab
  if (game.level <= TABLES.length) noteReached(game.level);
  const data = {
    v: 1,
    level: game.level,
    seed: rooms.runSeed,
    runScore: rules.runScore,
    cash: rules.cash,
    lives: rules.lives,
    freeze: rules.freezeCharges,
    paidStreak: rules.paidStreak || 0,
    owned: shopRun.owned.map((u) => u.id),
    held: shopRun.held?.id || null,
    boons: boons.owned.map((o) => ({ id: o.def.id, rank: o.rank, rarity: o.rarity })),
    bestBefore: game.bestBefore || 0,
    shotDebt: game.shotDebt || 0
  };
  try {
    localStorage.setItem(RUN_KEY, JSON.stringify(data));
  } catch {
    /* private mode: nothing to continue */
  }
}

function loadRun() {
  try {
    const d = JSON.parse(localStorage.getItem(RUN_KEY) || 'null');
    return d && d.v === 1 && d.level >= 1 ? d : null;
  } catch {
    return null;
  }
}

function clearRun() {
  try {
    localStorage.removeItem(RUN_KEY);
  } catch {
    /* no-op */
  }
}

/** Back to the start of the table the saved run had reached. */
function resumeRun() {
  const d = loadRun();
  if (!d) {
    startRun();
    return;
  }
  analytics.ev('run_resume', { lv: d.level }); // analytics
  resetRunState();
  game.bestBefore = d.bestBefore ?? loadBest().score;
  game.graceTimer = TUTORIAL.graceSeconds;
  game.tutorialGuard = null;
  rooms.runSeed = d.seed >>> 0;
  const ctx = { rules, game, player, boons };
  for (const id of d.owned || []) {
    const u = UPGRADES.find((x) => x.id === id);
    if (!u) continue;
    applyUpgrade(u, ctx);
    shopRun.owned.push(u);
  }
  for (const b of d.boons || []) for (let i = 0; i < (b.rank || 1); i++) boons.grant({ def: b.id, rarity: b.rarity });
  hud.setBuild(boons.owned);
  shopRun.held = UPGRADES.find((x) => x.id === d.held) || null;
  game.level = d.level;
  rules.runScore = d.runScore || 0;
  rules.cash = d.cash ?? rules.cash;
  rules.lives = d.lives ?? rules.lives;
  game.shotDebt = d.shotDebt || 0;
  rules.paidStreak = d.paidStreak || 0;
  rooms.generate(game.level);
  callPocket(null);
  beginMission();
  rules.freezeCharges = d.freeze ?? rules.freezeCharges;
  player.respawn(rooms.layout.spawn.x, spawnZ());
  input.setHeading(0, -1);
  showRoomBanner();
}

const TP_ICON = {
  play: '<svg viewBox="0 0 16 16"><path d="M5 3.2v9.6L12.6 8Z" fill="currentColor"/></svg>',
  lock: '<svg viewBox="0 0 16 16"><path d="M4.5 7.5h7v5.5h-7Zm1.5 0V5.5a2 2 0 0 1 4 0v2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>'
};

/**
 * THE PLAY SCREEN (round 14, from review: no tabs). One big button held at
 * the top for the run: Continue (Table N under it) or Start a run, with one
 * shimmer each time the screen opens. Under it, the tables a run has
 * unlocked, to replay on their own for stars: each open row has the play
 * arrow, its stars and its best; a locked one is dim with a padlock. New run
 * (ending a saved run) is in Settings.
 */
function showPlayPanel() {
  const run = loadRun();
  const t = run ? TABLES[run.level - 1] : null;
  $('play-continue-main').textContent = run ? 'Continue' : 'Start a run';
  $('play-continue-sub').textContent = `Table ${run ? run.level : 1}`;
  $('play-continue').setAttribute('aria-label', run ? `Continue the run at Table ${run.level}${t ? `, ${t.name}` : ''}` : 'Start a run at Table 1');

  const bests = loadTableBests();
  const path = $('table-path');
  path.textContent = '';
  let stars = 0;
  TABLES.forEach((tb, i) => {
    const n = i + 1;
    const open = tableUnlocked(n);
    const li = document.createElement('li');
    const row = document.createElement(open ? 'button' : 'div');
    row.className = `tp-row ${open ? 'open' : 'locked'}`;
    if (open) row.type = 'button';
    row.innerHTML = `<span class="tp-num"><span class="tp-icon" aria-hidden="true">${open ? TP_ICON.play : TP_ICON.lock}</span><b>${n}</b></span><span class="tp-name"></span><span class="tp-best"></span>`;
    row.querySelector('.tp-name').textContent = tb.name;
    const s = bests[n]?.stars || {};
    stars += starCount(s);
    const top = bests[n]?.score;
    if (open) {
      const mark = (on) => `<i class="${on ? 'on' : ''}">★</i>`;
      row.querySelector('.tp-best').innerHTML = `<span class="tp-stars" aria-hidden="true">${mark(s.t)}${mark(s.a)}${mark(s.o)}</span>${top ? `<span>${top.toLocaleString()}</span>` : ''}`;
      row.addEventListener('click', () => play(() => startReplay(n)));
    }
    row.setAttribute('aria-label', `Table ${n} · ${tb.name}${open ? ` · replay · ${starCount(s)} of 3 stars` : ' · locked'}${top && open ? ` · best ${top}` : ''}`);
    li.appendChild(row);
    path.appendChild(li);
  });
  $('stars-total').textContent = `★ ${stars} of ${TABLES.length * 3}`;

  showPanel('play');
  // one shimmer across the run's button each time this opens (from review)
  const go = $('play-continue');
  go.classList.remove('shine');
  void go.offsetWidth;
  go.classList.add('shine');
  // EVERY NAME ON ONE LINE, WHOLE: one that still does not fit a narrow
  // phone comes down a size or two until it does
  for (const name of path.querySelectorAll('.tp-name')) {
    name.style.fontSize = '';
    let size = parseFloat(getComputedStyle(name).fontSize);
    while (name.scrollWidth > name.clientWidth + 0.5 && size > 8) {
      size -= 0.5;
      name.style.fontSize = `${size}px`;
    }
  }
}

/**
 * See all, from an achievement's plate mid-run: the same list over the table,
 * which waits until Done.
 */
let achFromRun = false;
let achWasPaused = false;
function openAchievementsInRun() {
  if (menuOpen || achFromRun) return;
  achFromRun = true;
  achWasPaused = engine.paused;
  engine.pause();
  input.cancel();
  bootVeil.classList.remove('hidden');
  showAchievements();
}

/** The achievements screen: each one, what it asks, done or not yet. */
function showAchievements() {
  $('ach-count').textContent = `${achievements.count} of ${achievements.total} earned`;
  const list = $('ach-list');
  list.textContent = '';
  for (const a of ACHIEVEMENTS) {
    const li = document.createElement('li');
    const done = achievements.has(a.id);
    li.className = done ? 'done' : '';
    li.innerHTML = '<span class="ach-mark"></span><span><b></b><small></small></span>';
    li.querySelector('.ach-mark').textContent = done ? '★' : '☆';
    li.querySelector('b').textContent = a.name;
    li.querySelector('small').textContent = a.text;
    list.appendChild(li);
  }
  showPanel('ach');
}

/**
 * PLAY IT AS A NEW PLAYER (Settings → Replay tutorial). Everything that makes
 * the game treat you as someone who has been here before is forgotten: the
 * lessons, and the new-control teaching (the freeze card and practice). Your
 * settings, your best run and anything you have unlocked are kept.
 */
function resetFirstTime() {
  Tutorial.reset();
  try {
    for (const t of Object.values(TEACH)) localStorage.removeItem(t.key);
    // and Quit run asks again (round 17)
    localStorage.removeItem(QUIT_ASK_KEY);
  } catch {
    /* private mode */
  }
}

function showTutorialState() {
  $('set-tutorial-state').textContent = Tutorial.completed
    ? 'Replay tutorial plays as a new player: the lessons and new-control cards come back'
    : 'You’re a new player: Play starts with the lessons';
}

function openMenu() {
  menuOpen = true;
  introSeq++;
  clearHeld();
  juice.release();
  juice.clear();
  juice.tint(false);
  hud.holdAchievements(false);
  input.cancel();
  tutorial.stop();
  analytics.menu(); // analytics
  bootVeil.classList.remove('hidden');
  uiLayer.classList.add('attract');
  showTutorialState();
  showModesState();
  showPanel('main');
}

function play(start) {
  menuOpen = false;
  bootVeil.classList.add('hidden');
  uiLayer.classList.remove('attract');
  audio.unlock();
  applyMute();
  input.cancel();
  moments.closeIntro();
  game.introUp = false;
  start();
}

// A first visit goes straight into the lessons; anyone else gets the play
// screen, with Continue for the run they left.
$('btn-play').addEventListener('click', () => {
  analytics.ui('play_pressed', { tut: Tutorial.completed ? 1 : 0 }); // analytics
  if (!Tutorial.completed) play(() => tutorial.start());
  else showPlayPanel();
});
$('play-continue').addEventListener('click', () => play(loadRun() ? resumeRun : startRun));
// NEW RUN, in Settings (from review): starting over throws the saved run
// away, so with one saved it asks once, naming what ends.
function showNewRunState() {
  const btn = $('set-newrun');
  btn.classList.remove('confirm');
  btn.textContent = 'New run';
}
$('set-newrun').addEventListener('click', () => {
  const btn = $('set-newrun');
  const run = loadRun();
  if (run && !btn.classList.contains('confirm')) {
    btn.classList.add('confirm');
    btn.textContent = `Tap again: your Table ${run.level} run ends`;
    return;
  }
  clearRun();
  play(startRun);
});
$('play-back').addEventListener('click', () => showPanel('main'));
$('btn-trophy').addEventListener('click', showAchievements);
$('ach-back').addEventListener('click', () => {
  if (!achFromRun) {
    showPanel('main');
    return;
  }
  // back to the table, as it was
  achFromRun = false;
  bootVeil.classList.add('hidden');
  if (!achWasPaused) engine.resume();
});
$('btn-settings').addEventListener('click', () => {
  showPanel('settings');
  showTutorialState();
  showNewRunState();
});
$('set-back').addEventListener('click', () => showPanel('main'));
// MODES. Each mode is its own built page, so choosing one is a navigation and
// not a state change — `#mode-classic` is a plain link and needs no handler.
// The card for the mode already running is inert; it is there to say what you
// have, not to be pressed.
// The one-file build has no sibling pages to switch to, so it does not offer
// the door.
//
// This has to be the BARE identifier. Vite's `define` substitutes identifiers,
// not member expressions, so the first version of this read
// `globalThis.__SINGLE_FILE__`, was never substituted, read undefined, and
// left the button showing in exactly the build it was written to hide it in.
// The `typeof` guard survives a config that forgets to define it, and is
// itself substituted down to a constant in every build that does.
//
// THE CARD, NOT THE DOOR. This used to hide the Modes button itself, which was
// right while every mode was a separate built page. Strict Order is not a page
// — it is a rule this build can turn on — so hiding the way in would take a
// working mode away from the one build that cannot get it back.
if (typeof __SINGLE_FILE__ !== 'undefined' && __SINGLE_FILE__) {
  $('mode-classic').hidden = true;
}
// Modes is at the bottom of Settings (from review), and Done goes back there.
$('set-modes').addEventListener('click', () => {
  showPanel('modes');
  showModesState();
});

/**
 * The Strict Order card: locked until the player has swept a room in order,
 * then a toggle. The tag is the whole of its state, so it says which of the
 * three it is in words rather than by being differently shaped.
 */
function showModesState() {
  const card = $('mode-strict');
  const tag = $('mode-strict-tag');
  if (!card || !tag) return;
  card.classList.toggle('is-current', strictOrder.on);
  card.disabled = !strictOrder.unlocked;
  tag.classList.toggle('alt', !strictOrder.on);
  tag.textContent = !strictOrder.unlocked ? 'Locked' : strictOrder.on ? 'On' : 'Off';
  card.querySelector('.mode-desc').textContent = strictOrder.unlocked
    ? 'The order stops being a bonus. Sink one out of turn and it comes back, and the shot pays nothing.'
    : 'Locked. Sweep a room in order — every ball, lowest first — and it opens.';
}
$('mode-strict').addEventListener('click', () => {
  if (!strictOrder.set(!strictOrder.on)) return;
  audio.unlock();
  showModesState();
});
$('mode-back').addEventListener('click', () => {
  showPanel('settings');
});
$('set-mute').addEventListener('click', () => {
  muted = !muted;
  audio.unlock();
  applyMute();
});
/**
 * THE AIM LINE'S STYLE, the player's choice. Slim and Pulse draw the first leg
 * as a line and show power off the felt; Beam is the original swelling ribbon.
 * See TRAJECTORY.aimStyle.
 */
const AIM_STYLES = [
  { id: 'cue', label: 'Cue' },
  { id: 'slim', label: 'Slim' },
  { id: 'pulse', label: 'Pulse' },
  { id: 'beam', label: 'Beam' }
];
try {
  const saved = localStorage.getItem('lightline-aim-style-v2');
  if (AIM_STYLES.some((st) => st.id === saved)) TRAJECTORY.aimStyle = saved;
} catch {
  /* private mode */
}
function applyAimStyle() {
  const style = AIM_STYLES.find((st) => st.id === TRAJECTORY.aimStyle) || AIM_STYLES[0];
  $('set-aim').textContent = `Aim line: ${style.label}`;
  try {
    localStorage.setItem('lightline-aim-style-v2', style.id);
  } catch {
    /* no-op */
  }
}
$('set-aim').addEventListener('click', () => {
  const at = AIM_STYLES.findIndex((st) => st.id === TRAJECTORY.aimStyle);
  TRAJECTORY.aimStyle = AIM_STYLES[(at + 1) % AIM_STYLES.length].id;
  applyAimStyle();
});
applyAimStyle();

/* THE CUE OPTIONS, on trial: the stick's look, full power, the strike. */
const CUE_NAMES = { stickLook: 'Stick', maxStyle: 'Full power', strikeStyle: 'Strike' };
try {
  const saved = JSON.parse(localStorage.getItem('lightline-cue-v1') || '{}');
  for (const kind of Object.keys(CUE_NAMES)) {
    if (TRAJECTORY.cueOptions[kind].includes(saved[kind])) TRAJECTORY[kind] = saved[kind];
  }
} catch {
  /* private mode, or nothing saved yet */
}
function applyCueOptions() {
  const keep = {};
  for (const kind of Object.keys(CUE_NAMES)) {
    const v = TRAJECTORY[kind];
    keep[kind] = v;
    $(`set-cue-${kind}`).textContent = `${CUE_NAMES[kind]}: ${v[0].toUpperCase()}${v.slice(1)}`;
  }
  try {
    localStorage.setItem('lightline-cue-v1', JSON.stringify(keep));
  } catch {
    /* private mode */
  }
}
for (const kind of Object.keys(CUE_NAMES)) {
  $(`set-cue-${kind}`).addEventListener('click', () => {
    const list = TRAJECTORY.cueOptions[kind];
    TRAJECTORY[kind] = list[(list.indexOf(TRAJECTORY[kind]) + 1) % list.length];
    applyCueOptions();
  });
}
applyCueOptions();
if (typeof window !== 'undefined') {
  window.__cue = (kind, value) => {
    if (TRAJECTORY.cueOptions[kind]?.includes(value)) TRAJECTORY[kind] = value;
    applyCueOptions();
    return TRAJECTORY[kind];
  };
}

/* THE MOMENT TREATMENTS, picked here while two of each are on trial. */
/* Every moment has been picked; new trials add their names here. */
const MOMENT_NAMES = {};
try {
  const saved = JSON.parse(localStorage.getItem('lightline-moments-v1') || '{}');
  for (const kind of Object.keys(MOMENT_NAMES)) {
    if (MOMENTS.options[kind].includes(saved[kind])) MOMENTS[kind] = saved[kind];
  }
} catch {
  /* private mode, or nothing saved yet */
}
function applyMoments() {
  const keep = {};
  for (const kind of Object.keys(MOMENT_NAMES)) {
    const v = MOMENTS[kind];
    keep[kind] = v;
    $(`set-mo-${kind}`).textContent = `${MOMENT_NAMES[kind]}: ${v[0].toUpperCase()}${v.slice(1)}`;
  }
  try {
    localStorage.setItem('lightline-moments-v1', JSON.stringify(keep));
  } catch {
    /* private mode */
  }
}
for (const kind of Object.keys(MOMENT_NAMES)) {
  $(`set-mo-${kind}`).addEventListener('click', () => {
    const list = MOMENTS.options[kind];
    MOMENTS[kind] = list[(list.indexOf(MOMENTS[kind]) + 1) % list.length];
    applyMoments();
  });
}
applyMoments();
if (typeof window !== 'undefined') {
  /** Review: switch how ball numbers are drawn (takes effect on the next rack). */
  /** The score feed's look-ahead state, for capture tools (read only). */
  window.__feedState = () => ({ enabled: feed.enabled, brinking: feed.brinking, expecting: !!feed.expecting, can: feed.canAnticipate, presentScale: engine.presentTarget });
  window.__feedX = (style) => {
    if (['gold', 'orange', 'mint'].includes(style)) SCORE_FEED.xStyle = style;
    return SCORE_FEED.xStyle;
  };
  window.__feedStyle = (style) => {
    if (style === 'cash' || style === 'count') SCORE_FEED.style = style;
    return SCORE_FEED.style;
  };
  window.__ballNumerals = (style) => {
    if (BALL_NUMERALS.options.includes(style)) BALL_NUMERALS.style = style;
    return BALL_NUMERALS.style;
  };
  window.__moment = (kind, variant) => {
    if (MOMENTS.options[kind]?.includes(variant)) MOMENTS[kind] = variant;
    applyMoments();
    return MOMENTS[kind];
  };
  /**
   * DEMO HOOKS, for recording the moments: each one drives the real code path
   * (the real clear, a real scratch shot, a real freeze) from a staged state.
   */
  /**
   * FOR THE TABLE TOOLS (tools/tune-tables.mjs): load run table `level` as a
   * live room, and open and close strokes the way play does, without the
   * result screens. Nothing in the game calls these.
   */
  window.__run = {
    tables: TABLES.map((t) => ({ id: t.id, name: t.name })),
    load(level) {
      if (tutorial.active) tutorial.stop();
      game.tutorialGuard = null;
      moments.closeIntro();
      clearHeld();
      juice.release();
      juice.clear();
      introSeq++;
      game.introUp = false;
      game.level = level;
      rooms.generate(level);
      callPocket(null);
      beginMission();
      player.placeAt(rooms.layout.spawn.x, spawnZ());
      game.state = 'playing';
      game.phase = 'aim';
      game.midStroke = false;
      input.setHeading(0, -1);
      return { mission: rooms.mission, target: rules.target, name: rooms.authored?.name || rooms.layout.name };
    },
    /** Open the table the way a run does: its intro card, then play. */
    intro: () => showRoomBanner(),
    /** Leave this table for the next, the way the shop's Next table does. */
    advance: () => advanceRoom(),
    /** One fixed physics step of the table, as a stroke takes it. */
    step: (n = 1) => {
      for (let i = 0; i < n; i++) motionStep(SIM_H);
    },
    stepSize: SIM_H,
    /** The freeze practice table, as the run opens it before Table 7. */
    practice: () => startPractice('freeze', () => {}),
    /** The aim preview's played shot alone, nothing drawn (for timing it). */
    playShot: (deg, power) => {
      const th = (deg * Math.PI) / 180;
      return simulateAim({ x: Math.sin(th), z: -Math.cos(th) }, power).rec.steps;
    },
    /** Own the shot abilities (juice batch 2) for a capture: e.g. { spin: true, curve: true, bomb: true }. */
    abilities(own = { spin: true, curve: true, bomb: true }) {
      const a = game.abilities;
      a.spin = !!own.spin;
      a.curveOwned = !!own.curve;
      a.bombOwned = !!own.bomb;
      refillAbilities();
    },
    /** Arm the next shot: { curve, follow, side, bomb }. */
    arm(mods) {
      Object.assign(game.shot, mods);
      if (mods.curve) game.shot.curveArmed = true;
      tray.paint();
      game.aimDirty = true;
    },
    /** Earn an achievement now, as play would. */
    unlock: (id) => achievements.unlock(id),
    /** Point the resting cue along `deg` (0 is up the table, clockwise). */
    aim(deg) {
      const th = (deg * Math.PI) / 180;
      input.setHeading(Math.sin(th), -Math.cos(th));
    },
    /** Play a shot the way a released thumb does: the stick, the strike, the stroke. */
    fire(deg, power) {
      const th = (deg * Math.PI) / 180;
      const aim = { dirX: Math.sin(th), dirZ: -Math.cos(th), power, valid: true };
      input.setHeading(aim.dirX, aim.dirZ);
      player.launch(aim, game);
      if (TRAJECTORY.aimStyle === 'cue' && !game.headless) {
        const [f0, f1] = TRAJECTORY.strikeFreeze;
        engine.hitStop(TRAJECTORY.stickStrike + f0 + f1 * power);
      }
      beginStroke();
    },
    /** The release itself, as a lifted thumb plays it: the strike's juice, the stick, the stroke. */
    strike(deg, power) {
      const th = (deg * Math.PI) / 180;
      const aim = { dirX: Math.sin(th), dirZ: -Math.cos(th), power, charge: power, valid: true };
      input.setHeading(aim.dirX, aim.dirZ);
      strikeShot(aim);
    },
    /** Load an arbitrary table spec (tables.json shape) as table `level`, for searches. */
    loadSpec(spec, level = 1) {
      if (tutorial.active) tutorial.stop();
      game.tutorialGuard = null;
      moments.closeIntro();
      game.introUp = false;
      game.level = level;
      rooms.teardown();
      rooms.loadAuthored(spec, level);
      callPocket(null);
      beginMission();
      player.placeAt(rooms.layout.spawn.x, spawnZ());
      game.state = 'playing';
      game.phase = 'aim';
      game.midStroke = false;
      return { mission: rooms.mission };
    },
    beginStroke,
    /** For the capture tools (tools/capture): a table point on screen, the cue ball, and the live systems. */
    px: (x, z) => juice.toPx(x, z),
    cue: () => ({ x: player.x, z: player.z }),
    sys: { player, juice, engine, audio, moments, feed, hud, fx, rules, rooms, input },
    /** Close the stroke the way finishStroke does, minus the screens. */
    endStroke() {
      game.midStroke = false;
      game.phase = 'aim';
      return rules.endStroke();
    }
  };

  window.__demo = {
    /** End the room as if it went well (or, with `fail`, ran out of shots; with `weak`, every ball down short of the target). */
    clear(fail = false, weak = false) {
      // A failed table is a weak one: short of its target, with no shots left.
      const shots = weak
        ? [{ pts: 35, mult: 1 }, { pts: 25, mult: 1 }, { pts: 45, mult: 1 }]
        : fail
        ? [{ pts: 35, mult: 2 }, { pts: 45, mult: 2 }]
        : [
            { pts: 35, mult: 3 },
            { pts: 60, mult: 4 },
            { pts: 85, mult: 6 }
          ];
      rules.ledger.length = 0;
      rules.roomScore = 0;
      shots.forEach((shot, i) => {
        const amount = shot.pts * shot.mult;
        rules.ledger.push({ id: 'stroke', label: `Shot ${i + 1}`, detail: `${shot.pts} × ${shot.mult}`, amount });
        rules.roomScore += amount;
      });
      if (fail) {
        rules.strokesLeft = 0;
        failRoom();
      } else {
        rules.ballsDown = rules.mission.rack;
        rules.strokesUsed = weak ? 5 : 3;
        rules.strokesLeft = weak ? 0 : 2;
        if (weak) rules.orderBroken = true;
        completeRoom();
      }
    },
    /** Send the cue ball at the nearest pocket. */
    scratch() {
      const pockets = rooms.table.pockets;
      let best = null;
      for (const pk of pockets) {
        const d = Math.hypot(pk.x - player.x, pk.z - player.z);
        if (!best || d < best.d) best = { pk, d };
      }
      const pk = best.pk;
      const len = Math.hypot(pk.x, pk.z) || 1;
      player.placeAt(pk.x - (pk.x / len) * 4, pk.z - (pk.z / len) * 4);
      const dx = pk.x - player.x;
      const dz = pk.z - player.z;
      const d = Math.hypot(dx, dz);
      input.setHeading(dx / d, dz / d);
      player.launch({ dirX: dx / d, dirZ: dz / d, power: 0.45 }, game);
      beginStroke();
    },
    /** Freeze the stroke in progress (granting a charge if there is none). */
    freeze() {
      if (rules.freezeCharges <= 0) rules.grantFreeze(1);
      return tryFreeze();
    },
    /** Let the frozen stroke go again, along the current heading. */
    unfreeze(dirX = 0, dirZ = -1, power = 0.6) {
      player.launch({ dirX, dirZ, power }, game);
      resumeStroke();
      moments.unfreeze();
    },
    /** Send a ripple through the grid, as a pot would. */
    pulse(x = 0, z = 0, strength = 1) {
      gridPulse(x, z, strength);
    },
    /** Earn charges as a big shot would: a combination, two in one, ×6. */
    earn() {
      const awards = rules.earnCharges({ paid: 360, voided: false, pots: 2, multiplier: 6 }, 1);
      return moments.charges(awards);
    },
    /** Pick the first exit on the open scorecard. */
    next() {
      const door = rooms.doors.find((dr) => dr.reward.id !== 'boon') || rooms.doors[0];
      if (door) handleDoorEntered(door);
      else advanceRoom();
    }
  };
}
if (typeof window !== 'undefined') window.__setAimStyle = (id) => { TRAJECTORY.aimStyle = id; applyAimStyle(); };

// Back to the home screen as a first-time player would see it, so the next
// Play is exactly what a new player gets.
$('set-tutorial').addEventListener('click', () => {
  resetFirstTime();
  showTutorialState();
  showPanel('main');
});

/**
 * Attract mode. Keeps at least two bodies on the table so the room never
 * actually clears — that would hand control to the door / reward flow, which
 * has no business running behind a menu.
 */
function attract(rawDt) {
  if (!menuOpen) return;
  attractTimer -= rawDt;
  const alive = game.enemies.filter((e) => e.alive);

  if (alive.length <= 1) {
    if (attractTimer > 0) return;
    game.level = 2 + Math.floor(Math.random() * 6);
    // the menu's demo table is always a rolled one: the authored tables are
    // puzzles, and the menu should not play their answers
    rooms.generate(game.level, { rolled: true });
    player.placeAt(rooms.layout.spawn.x, spawnZ());
    player.hp = player.maxHp;
    hud.setDoors([]);
    attractTimer = 0.9;
    return;
  }

  if (attractTimer > 0 || player.state !== PLAYER_STATE.IDLE) return;
  const target = alive[Math.floor(Math.random() * alive.length)];
  const dx = target.x - player.x;
  const dz = target.z - player.z;
  const len = Math.hypot(dx, dz) || 1;
  const dirX = dx / len;
  const dirZ = dz / len;
  input.setHeading(dirX, dirZ);
  player.launch({ dirX, dirZ, power: 0.72 + Math.random() * 0.28 }, game);
  attractTimer = 1.15 + Math.random() * 0.8;
}

applyMute();
game.running = true;
startRun();
openMenu();
window.addEventListener('blur', () => input.cancel());

/* ------------------------------------------------------------------ *
 * Frame loop
 * ------------------------------------------------------------------ */

function sweepEntities() {
  for (let i = game.enemies.length - 1; i >= 0; i--) {
    const enemy = game.enemies[i];
    // A body still dropping into a pocket keeps its mesh until it is out of
    // sight; disposing it on the frame it died is what made a pot a vanishing.
    if (!enemy.alive && !enemy.sinking) {
      enemy.dispose();
      game.enemies.splice(i, 1);
    }
  }
  for (let i = game.projectiles.length - 1; i >= 0; i--) {
    const projectile = game.projectiles[i];
    if (!projectile.alive) {
      projectile.dispose();
      game.projectiles.splice(i, 1);
    }
  }
}

/**
 * THE FREEZE BEFORE THE HIT (from review). While the cue ball rolls, project
 * its path with the aim preview's own predictor: if it is about to strike a
 * ball, and that contact sinks the ball (and the mission allows it), tell the
 * score feed now, so the table stops just BEFORE the hit, the numbers play,
 * and then the hit and the drop are watched at full speed.
 */
function anticipatePot() {
  if (!game.midStroke || !feed.canAnticipate) return;
  if (anticipateBallPot()) return;
  const speed = Math.hypot(player.vx, player.vz);
  if (speed < 1) return;
  const pred = physics.predictTrajectory({ x: player.x, z: player.z }, { x: player.vx / speed, z: player.vz / speed }, {
    radius: player.radius,
    maxBounces: 1,
    speed,
    drag: PLAYER.dragLaunched,
    pockets: rooms.table.pockets,
    portals: rooms.table.portalRings,
    bodies: game.enemies
  });
  const ball = pred?.hit?.body;
  if (!ball || !ball.alive || !(ball.number > 0)) return;
  if (pred.totalDistance > SCORE_FEED.leadDist) return;
  const leg = chainFrom(pred, player.mass, [])[0];
  if (!leg || leg.ball !== ball || !(leg.pocket || leg.tailPocket)) return;
  if (foulPreview([leg]).size) return;
  // the rest of the way: to the contact, then the struck ball to its pocket
  const legLength = (leg.segs || []).reduce((n, s) => n + Math.hypot(s.bx - s.ax, s.bz - s.az), 0);
  feed.anticipate(ball.number, travelScale(pred.totalDistance + legLength, speed));
}

/** The world speed at which `dist` at `speed` takes SCORE_FEED.travel real seconds. */
function travelScale(dist, speed) {
  const s = dist / Math.max(speed, 0.1) / SCORE_FEED.travel;
  return Math.max(SCORE_FEED.travelMin, Math.min(1, s));
}

/**
 * THE BALL HELD AT A DISTANCE (from review: "hold the ball at a distance
 * before it sinks, show all the score messages, then show the ball travel and
 * sink"). Any numbered ball already rolling into a pocket, however it got
 * there (the cue ball, another ball, a rail), is projected along its own path;
 * a beat before it would drop (SCORE_FEED.leadBall), the table all but stops
 * with the ball still short of the pocket, its numbers play, and then it
 * rolls in.
 */
function anticipateBallPot() {
  for (const ball of game.enemies) {
    if (!ball.alive || !(ball.number > 0) || ball.sinking) continue;
    const speed = Math.hypot(ball.vx, ball.vz);
    if (speed < 0.8) continue;
    const pred = physics.predictTrajectory({ x: ball.x, z: ball.z }, { x: ball.vx / speed, z: ball.vz / speed }, {
      radius: ball.radius,
      maxBounces: 1,
      speed,
      drag: ball.drag,
      pockets: rooms.table.pockets,
      portals: rooms.table.portalRings,
      bodies: game.enemies.filter((b) => b !== ball && b.alive)
    });
    if (!pred?.pocket || pred.hit) continue;
    if (pred.totalDistance > SCORE_FEED.leadBallDist) continue;
    if (rules.foulsAhead([ball.number])[0]) continue;
    feed.anticipate(ball.number, travelScale(pred.totalDistance, speed));
    return true;
  }
  return false;
}

function simulate(dt, rawDt, aiming) {
  // THE TABLE MOVES IN FIXED STEPS (from playtest: the line said a ball would
  // go in and it went somewhere else). However long this frame was, and
  // however slow the score presentation has the table running, the physics
  // takes the same SIM_H steps in the same order, so a stroke plays out
  // identically on every device and exactly as the aim preview played it.
  game.simAcc = (game.simAcc || 0) + dt;
  let steps = 0;
  while (game.simAcc >= SIM_H * (1 - 1e-9) && steps < SIM_MAX_PER_FRAME) {
    motionStep(SIM_H);
    game.simAcc -= SIM_H;
    steps += 1;
  }
  if (steps >= SIM_MAX_PER_FRAME) game.simAcc = 0;
  // drawn between the last two steps (Player/Enemy.renderAt)
  const alpha = game.simAcc / SIM_H;
  player.renderAlpha = alpha;
  for (const ball of game.enemies) ball.renderAlpha = alpha;

  player.update(dt, rawDt, game, aiming);

  if (player.state === PLAYER_STATE.LAUNCHED || player.state === PLAYER_STATE.DASHING) {
    boons.onTrajectory({ player, dt, game });
  }

  for (const enemy of game.enemies) enemy.update(dt, game);
  for (const projectile of game.projectiles) projectile.update(dt);

  anticipatePot();
  boons.update(dt, game);
  sweepEntities();

  if (game.graceTimer > 0) game.graceTimer -= dt;

  // THE STROKE ENDS WHEN THE TABLE STOPS, NOT WHEN A TIMER RUNS OUT.
  //
  // A short grace after everything settles keeps a ball that is still creeping
  // toward a pocket from having its pot stolen by the bookkeeping.
  if (game.midStroke) {
    game.strokeTimer += dt;
    if (tableSettled()) {
      game.settleTimer += dt;
      if (game.settleTimer >= RULES.settleGrace) endStroke();
    } else {
      game.settleTimer = 0;
    }
    // A ball trapped in a bumper loop must not be able to hang the room.
    if (game.midStroke && game.strokeTimer > RULES.strokeTimeout) endStroke();
  }
}

/**
 * THE TABLE HAS STOPPED. With the presenter on, the stroke is not over until
 * every number has landed and the take-back and slam have played — only then
 * does the budget step and the next aim open.
 */
function endStroke() {
  if (!feed.enabled) {
    finishStroke();
    return;
  }
  if (game.feedSettling) return;
  game.feedSettling = true;
  // THE LAST SHOT OF A TABLE COUNTS QUICKER (review round 3), so CLEAR! lands
  // sooner: the tally into the top number runs at 1.8x
  if (!game.enemies.some((b) => b.alive && b.number > 0)) feed.speed = Math.max(feed.speed, 1.8);
  feed.settle(rules.strokeResult(), () => {
    game.feedSettling = false;
    if (game.midStroke) finishStroke();
  });
}

let last = performance.now();

/** The frame-time probe, and the one-way step down when frames run long. */
let fpsBox = null;
let fpsT = 0;
function probeFrame(rawFrame) {
  // a tab coming back, or a stall, is not the GPU's steady state
  if (document.hidden || rawFrame <= 0 || rawFrame > 0.25) return;
  quality.ms += (rawFrame * 1000 - quality.ms) * 0.05;
  if (/[?&]fps\b/.test(location.search)) {
    fpsT += rawFrame;
    if (fpsT > 0.5) {
      fpsT = 0;
      if (!fpsBox) {
        fpsBox = document.createElement('div');
        fpsBox.style.cssText = 'position:fixed;left:6px;bottom:6px;z-index:99;font:600 11px Oxanium,monospace;color:#7fa3b8;background:rgba(2,5,11,.7);padding:3px 6px;pointer-events:none';
        document.body.appendChild(fpsBox);
      }
      fpsBox.textContent = `${Math.round(1000 / quality.ms)} fps · ${quality.ms.toFixed(1)} ms · q${quality.tier}`;
    }
  }
  if (!quality.auto || quality.tier >= 2 || game.headless) return;
  const A = RENDER.adaptive;
  quality.over = quality.ms > A.frameMs ? quality.over + rawFrame : Math.max(0, quality.over - rawFrame * 2);
  // never mid-shot: the resize is a hitch of its own
  if (quality.over < A.seconds || game.midStroke) return;
  // on a 1x screen the pixel ratio has nothing to give: go straight to the bloom
  quality.tier = quality.tier === 0 && (window.devicePixelRatio || 1) > A.lowPixelRatio ? 1 : 2;
  quality.over = 0;
  quality.ms = 1000 / 60;
  resize();
  analytics.ui('quality', { tier: quality.tier });
}

function frame(now) {
  requestAnimationFrame(frame);
  const rawFrame = (now - last) / 1000;
  last = now;
  probeFrame(rawFrame);

  // THE LAST BALL IS DOWN: only the cue ball rolls on, so the table runs at
  // 8x to its stop (Engine.rush; it was 3x, and the wait between the boxes
  // and the tally was still long, review round 3). Same fixed steps, so the
  // same outcome (a late scratch is still a scratch), just sooner.
  engine.setRush(game.midStroke && game.phase === 'resolve' && !game.enemies.some((b) => b.alive && b.number > 0) ? 8 : 1);
  const { dt, rawDt } = engine.update(rawFrame);
  gridUniforms.uTime.value += rawDt;
  input.update(rawDt);
  audio.setTimeDilation(engine.timeScale);

  attract(rawDt);
  updateBandReserve(rawDt);
  updateCoachRoute(rawDt);
  tutorial.update(rawDt);
  pulseCalledPocket(rawDt);
  pumpCelebrations(rawDt);
  pumpSinking(rawDt);
  feed.setEnabled(game.running && !menuOpen && !tutorial.running && !game.practice && !game.headless && game.state !== 'dead');
  feed.update(rawDt);
  fitScoreFeed();
  tray.setAiming(game.state === 'playing' && game.phase === 'aim' && !game.introUp && !menuOpen);
  // the freeze frame's clock: real time, held while a thumb is aiming or a
  // curve shot is held (the shot being lined up is the second shot)
  // (on the wall clock: a frame's own time is capped, and a slow phone would
  // stretch the six seconds)
  const wall = performance.now();
  const wallDt = Math.min(0.25, Math.max(0, (wall - (game.freezeWall || wall)) / 1000));
  game.freezeWall = wall;
  if (game.freezeLeft != null) {
    if (!game.midStroke || game.phase !== 'aim' || game.state !== 'playing') game.freezeLeft = null;
    else if (!input.isAiming && !game.bendHold) {
      game.freezeLeft -= wallDt;
      if (game.freezeLeft <= 0) endFreeze();
    }
  }
  juice.update(dt, rawDt, { cue: game.phase === 'resolve' && player.alive ? player : null, now: performance.now() / 1000 });
  polish.update(rawDt, { resting: game.state === 'playing' && game.phase === 'aim' && !game.introUp && !menuOpen && !tutorial.running && !game.practice && input.state !== 'aiming' && !game.bendHold, cue: player, balls: game.headless ? null : [player, ...game.enemies], rings: rooms.table?.portals?.length ? rooms.table.portalRings : null, ink: (b) => (b === player ? '#22e8ff' : cssInk(inkOf(b))) });

  const aiming = input.isAiming && player.state === PLAYER_STATE.AIMING;
  // The boxes cover the bottom of the felt, where the preview draws where a
  // ball finishes: they only show while a stroke is playing out.
  feed.setTucked(!game.midStroke || aiming);

  if (game.running) {
    // Pockets shimmer and doors pulse whether or not the table is moving —
    // a frozen table still has to look alive.
    rooms.update(rawDt, game);

    if (game.state === 'dead') {
      game.deathTimer -= rawDt;
      if (game.deathTimer <= 0) startRun();
    } else if (game.phase === 'resolve' && dt > 0) {
      simulate(dt, rawDt, false);
    } else if (game.state !== 'modal') {
      // between strokes every ball is drawn where it is
      if (game.phase !== 'resolve') {
        player.renderAlpha = undefined;
        for (const ball of game.enemies) ball.renderAlpha = undefined;
      }
      // Frozen (hit-stop): keep presentation alive, skip simulation.
      player.update(0, rawDt, game, aiming && engine.inBulletTime);
    }
    // While the ball is traveling under its own steam, the compass needle
    // follows it. When it settles the needle is simply left where the ball was
    // last heading, which is the default the next shot starts from.
    // Only while the ball is traveling under its OWN steam. Being body-checked
    // also clears settleSpeed, and that silently swung the resting cue to point
    // wherever the player had just been shoved — the one heading that is
    // supposed to be a fixed, re-readable default.
    if (
      !aiming &&
      player.state === PLAYER_STATE.LAUNCHED &&
      player.speed > PLAYER.settleSpeed
    ) {
      input.setHeading(player.vx, player.vz);
    }

    // Re-derive the aim now that the ball has finished moving, so a held thumb
    // keeps pointing at the ball rather than at where it was a frame ago.
    if (aiming) {
      const aim = input.refresh();
      if (aim) {
        noteAimPower(aim);
        player.updateAim(aim);
        if (aim.valid) {
          // A SLOW PHONE KEEPS ITS FRAME RATE: after a preview that ate most
          // of a frame, the next frame keeps the line it has (the shot taken
          // is always the one drawn, see drawnShot)
          if (game.aimCost > 10 && !game.aimSkipped) {
            game.aimSkipped = true;
          } else {
            game.aimSkipped = false;
            refreshPrediction();
          }
          game.aimDirty = false;
        } else {
          player.hideTrajectory();
          game.aimFoul = null;
        }
      }
    } else if (game.bendHold) {
      // A HELD CURVE SHOT: the locked aim, redrawn as the bend changes
      const a = game.bendHold.aim;
      player.aimDir.x = a.dirX;
      player.aimDir.z = a.dirZ;
      player.aimPower = a.power ?? 1;
      if (game.aimDirty || !game.drawnShot) {
        game.aimDirty = false;
        refreshPrediction();
      }
    } else if (game.aimDirty && input.isAiming) {
      // an aim the frame loop does not own (a frozen stroke): played here
      game.aimDirty = false;
      refreshPrediction();
    } else if (
      game.state === 'playing' &&
      player.alive &&
      // A FINISHED LESSON HAS NO AIM. The resting preview is redrawn every
      // frame, so hiding it once when the board completed lasted exactly one
      // frame — and a bright cue line still lying across the felt is the
      // loudest way a finished board goes on looking playable, dimmed table
      // and CTA notwithstanding.
      !tutorial?.awaitingNext &&
      // Nor between the ball dropping and the lesson calling it: the cue
      // settles first, and a line drawn in that gap is the flash reported at
      // the end of every board. See Tutorial.resolving.
      !tutorial?.resolving &&
      // Nor while the stroke's numbers are still being presented: the cue
      // ball can be at rest long before the shot is over, and a line drawn
      // across the count invites a shot the table will not take yet. A FROZEN
      // table is the exception (from review): the stick beams back in at the
      // stopped cue ball at once, so re-aiming is what it plainly asks for.
      (!game.midStroke || game.phase === 'aim') &&
      player.state === PLAYER_STATE.IDLE
    ) {
      // THE CUE AT REST.
      //
      // A room resets the heading to 12 o'clock, but that was invisible: no
      // line is drawn until a thumb goes down, so the ball looked like it had
      // no aim at all. Worse, the ball spawns low, so the first touch tends to
      // land in the open space *above* it — which in the cue model correctly,
      // but unhelpfully, fires downward.
      //
      // Showing the resting cue fixes both. The default is now something you
      // can see and nudge rather than something you discover by firing.
      //
      // UNDER THE THUMB (from review, after Ultrapool): with the stick shown
      // only while a thumb is down, the lines wait for the thumb too, so a
      // table at rest shows nothing but the balls. The lessons too (from
      // review: a bright line from the resting aim, before any thumb was
      // down, read as an instruction it was not).
      if ((TRAJECTORY.stickShow || 'rest') === 'drag') {
        player.hideTrajectory();
        game.aimFoul = null;
      } else {
        const h = input.heading;
        player.aimDir.x = h.x;
        player.aimDir.z = h.z;
        player.aimPower = 0;
        player.aimCharge = 0;
        player.aimCue.x = player.x - h.x * 3.4;
        player.aimCue.z = player.z - h.z * 3.4;
        refreshPrediction();
      }
    } else {
      player.hideTrajectory();
      // NOTHING DRAWN, NOTHING WARNED. The refusal belongs to a line; with no
      // line on the felt it is a red sentence about a shot nobody is taking.
      game.aimFoul = null;
    }

    const snapshot = rules.snapshot();
    hud.update(
      {
        level: game.level,
        layout: rooms.layout ? rooms.layout.name : '',
        phase: game.phase,
        midStroke: game.midStroke,
        // MISSION COMPLETE only when every ball is down (round 10: an
        // out-of-shots table said it too)
        cleared: game.state === 'cleared' && rules.filled,
        // What the drawn line would be refused for, if anything.
        aimFoul: game.aimFoul,
        // a table about the order shows "NEXT n" all table long
        orderHint: !!rooms.authored?.showOrder,
        ...snapshot,
        // Held through the end-of-table moment, so each figure in the corner
        // changes only when the moment shows it change.
        ...(game.scoreHold != null ? { displayScore: game.scoreHold } : {}),
        // a shot is spent the moment it is taken (shotsShown)
        strokesLeft: shotsShown(),
        ...(game.strokesHold ? { strokesLeft: game.strokesHold.left, strokesTotal: game.strokesHold.total } : {}),
        ...(game.cashHold != null ? { cash: game.cashHold } : {}),
        ...(game.livesHold != null ? { lives: game.livesHold } : {}),
        ...(game.freezeHold != null ? { freezeCharges: game.freezeHold } : {}),
        // the FREEZE button is live while the balls roll and a charge is in hand
        canFreeze: game.phase === 'resolve' && game.midStroke && rules.freezeCharges >= 1 && game.state === 'playing',
        // a freeze frame running: how much of its window is left (0..1)
        freezeLeft: game.freezeLeft != null ? game.freezeLeft / FREEZE_WINDOW : null
      },
      rawDt
    );
  }

  fx.update(dt, rawDt);

  // THE NUMERALS GO ON AFTER THE BLOOM, and that is the whole reason they can
  // be read at all.
  //
  // A ball is twenty pixels across and it is emissive, so the bloom pass pulls
  // its glow out and lays a blurred copy back over everything inside its own
  // silhouette. A numeral stroke on a ball that size is one or two pixels
  // wide; the blur fills it in completely. Measured out of the framebuffer, a
  // near-black digit on the yellow ball came back at 1.7:1 and on the blue one
  // at 1.1:1 — which is to say the numeral was not there. Every attempt to fix
  // that in the SPRITE failed for the same reason from a different direction:
  // dark ink is erased by the glow, and light ink is above the bloom threshold
  // and blows the whole ball out to white.
  //
  // So the numeral stops being part of the lit scene. It is drawn in a second
  // pass, straight onto the composited image, where nothing can bleed into it.
  if (composer && quality.tier < 2) {
    camera.layers.disable(LAYER.overlay);
    composer.render();
    camera.layers.set(LAYER.overlay);
    const clear = renderer.autoClear;
    // autoClear alone is not enough: a scene BACKGROUND is painted on every
    // render whatever autoClear says, and this one is opaque obsidian — the
    // overlay pass wiped the composite it was supposed to be drawn on top of.
    const background = scene.background;
    scene.background = null;
    renderer.autoClear = false;
    renderer.render(scene, camera);
    renderer.autoClear = clear;
    scene.background = background;
    camera.layers.set(LAYER.world);
  } else {
    camera.layers.enableAll();
    renderer.render(scene, camera);
  }
}

requestAnimationFrame(frame);

// Expose the context for console-side tuning during playtests. The UI handles
// come too, so a reward screen can be summoned without clearing a room first.
if (import.meta.env?.DEV) {
  game.ui = { modal, hud, input, advanceRoom, openBoonModal, tutorial, rooms, player };
  window.__billiard = game;
}
