/**
 * BallLook.js — the crisp ball looks (BALL_LOOK in config.js, on trial).
 *
 * WHY: "balls seem to morph into each other and into walls". Measured out of
 * the framebuffer, a ball's edge was not where the ball ended. Three things
 * drew light outside it, and the bloom pass smeared all of it:
 *
 *   - the ball itself is emissive and well above the bloom threshold, so the
 *     bloom laid a blurred copy of it over everything nearby (the cue ball's
 *     glow reached about 1.8 radii out and ran into the ball it touched);
 *   - a ground ring sat just outside every edge (the cue ball's halo out to
 *     1.42 radii, 1.63 while armed; an object ball's marker out to 1.24, and
 *     before the first stroke its spawn ring out to two radii);
 *   - squash-and-stretch made a moving ball an ellipse up to 1.5 long.
 *
 * The crisp looks keep every part of the ball out of the bloom (LAYER.crisp:
 * drawn in the same pass, so depth and draw order do not change, but not in
 * the image the bloom is taken from) and give it its own light instead: a
 * bright rim INSIDE the edge, a soft glow inside that, and (crisp-lit and the
 * glow levels) a glow on the felt outside it that other balls and the cushions
 * cover. Nothing here touches motion or the preview.
 */

import * as THREE from 'three';
import { BALL_LOOK, LAYER, PALETTE } from '../config.js';

const WHITE = new THREE.Color(0xffffff);

/**
 * A flat ring whose alpha is `alpha(t)`, t running 0 at the inner edge to 1 at
 * the outer (sampled on `steps` concentric bands, interpolated between).
 */
function fadeRing(inner, outer, alpha, steps = 4, segments = 64) {
  const geo = new THREE.RingGeometry(inner, outer, segments, steps);
  const pos = geo.attributes.position;
  const col = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    const t = (Math.hypot(pos.getX(i), pos.getY(i)) - inner) / (outer - inner);
    col.set([1, 1, 1, alpha(Math.min(1, Math.max(0, t)))], i * 4);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 4));
  return geo;
}

function flat(mesh, y) {
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;
  mesh.layers.set(LAYER.crisp);
  return mesh;
}

/**
 * Dress a ball in the crisp look.
 *
 * @param {THREE.Group} group   the ball's group (moves with the ball)
 * @param {THREE.Mesh} body     the sphere; its material's color drives the rim
 * @param {number} radius
 * @param {number} centerY      height of the sphere's center
 * @param {{ lift?: number, glow?: boolean, rest?: number }} [opts]  `rest`: the
 *   body's emissive intensity at rest; above it, the ball is hot and flares
 * @returns {{ parts: THREE.Mesh[], dispose(): void }}
 */
export function dressCrisp(group, body, radius, centerY, opts = {}) {
  const level = BALL_LOOK.levels[BALL_LOOK.look] || BALL_LOOK.levels.crisp;
  const lift = opts.lift ?? BALL_LOOK.rimLift;
  const rest = opts.rest ?? 0.5;
  const parts = [];
  const mats = [];
  const geos = [];
  const add = (geo, mat, y, order = 0) => {
    const mesh = flat(new THREE.Mesh(geo, mat), y);
    mesh.renderOrder = order;
    parts.push(mesh);
    mats.push(mat);
    geos.push(geo);
    return mesh;
  };
  const glowMat = (opacity) =>
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });

  body.layers.set(LAYER.crisp);

  // THE RIM, opaque and exactly the ball's radius: the edge is a line in the
  // ball's own color, and it stops where the ball stops. It sits above the
  // sphere's surface everywhere it covers (at 0.84 r the sphere is 0.54 r above
  // its center), so the lit body shows through only inside it.
  const rimMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const rim = add(new THREE.RingGeometry(radius * BALL_LOOK.rimInner, radius, 64, 1), rimMat, centerY + radius * 0.95);

  // The glow stays inside: a fade from the middle of the ball out to the rim.
  let innerMat = null;
  if (opts.glow !== false) {
    innerMat = glowMat(BALL_LOOK.innerGlowOpacity);
    add(fadeRing(radius * BALL_LOOK.innerGlowFrom, radius * BALL_LOOK.rimInner, (t) => t * t), innerMat, centerY + radius * 0.93);
  }

  // THE GLOW OUTSIDE, ON THE FELT. Floor height with the depth test on, so a
  // neighbor's body and the cushions cover it: it can light the felt between
  // two balls but never the other ball, and never the rail.
  let outerMat = null;
  if (level.outer > 0) {
    outerMat = glowMat(level.outerOpacity);
    add(fadeRing(radius, radius * (1 + level.outer), (t) => (1 - t) ** 2.2, 8), outerMat, 0.02, -2);
  }
  // A hot ball's flare: a second, wider glow whose strength follows the body's
  // own light (a struck ball, a flash, the cue ball rolling fast), so it comes
  // from its cause and dies with it.
  let flareMat = null;
  if (level.flare > 0) {
    flareMat = glowMat(0);
    add(fadeRing(radius, radius * (1 + level.flareReach), (t) => (1 - t) ** 2.6, 8), flareMat, 0.021, -2);
  }
  // THE KEYLINE: a dark hairline just outside the rim, over the glow. However
  // bright the glow, the ball ends at a line.
  if (level.keyline > 0) {
    const keyMat = new THREE.MeshBasicMaterial({ color: PALETTE.obsidian, transparent: true, opacity: 0.85, depthWrite: false });
    add(new THREE.RingGeometry(radius, radius * (1 + level.keyline), 64, 1), keyMat, 0.024, -1);
  }

  for (const p of parts) group.add(p);

  // Follow the body's color and light as they change (a number's hue, a
  // knocked ball going white-hot, a flash): read just before the rim draws.
  // The rim is opaque, so it draws before every glow that reads from it.
  const bodyMat = body.material;
  rim.onBeforeRender = () => {
    rimMat.color.copy(bodyMat.color).lerp(WHITE, lift);
    if (innerMat) innerMat.color.copy(rimMat.color);
    const heat = Math.min(1, Math.max(0, (bodyMat.emissiveIntensity - rest) / 1.6));
    if (outerMat) {
      outerMat.color.copy(bodyMat.color);
      outerMat.opacity = Math.min(1, level.outerOpacity * (1 + heat * level.flare * 0.5));
    }
    if (flareMat) {
      flareMat.color.copy(bodyMat.color).lerp(WHITE, 0.35);
      flareMat.opacity = heat * level.flare * 0.8;
      flareMat.visible = flareMat.opacity > 0.01;
    }
  };
  rim.onBeforeRender();

  return {
    parts,
    dispose() {
      for (const p of parts) group.remove(p);
      for (const m of mats) m.dispose();
      for (const g of geos) g.dispose();
    }
  };
}
