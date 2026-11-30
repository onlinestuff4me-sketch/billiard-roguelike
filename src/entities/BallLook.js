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
 * bright rim INSIDE the edge, a soft glow inside that, and for crisp-lit a thin
 * line on the felt outside it. Nothing here touches motion or the preview.
 */

import * as THREE from 'three';
import { BALL_LOOK, LAYER } from '../config.js';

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
 * @param {{ lift?: number, glow?: boolean }} [opts]
 * @returns {{ parts: THREE.Mesh[], dispose(): void }}
 */
export function dressCrisp(group, body, radius, centerY, opts = {}) {
  const lit = BALL_LOOK.look === 'crisp-lit';
  const lift = opts.lift ?? BALL_LOOK.rimLift;
  const parts = [];
  const mats = [];
  const geos = [];

  body.layers.set(LAYER.crisp);

  // THE RIM, opaque and exactly the ball's radius: the edge is a line in the
  // ball's own color, lifted toward white, and it stops where the ball stops.
  // It sits above the sphere's surface everywhere it covers (at 0.84 r the
  // sphere is 0.54 r above its center), so the lit body shows through only
  // inside it.
  const rimMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const rimGeo = new THREE.RingGeometry(radius * BALL_LOOK.rimInner, radius, 64, 1);
  const rim = flat(new THREE.Mesh(rimGeo, rimMat), centerY + radius * 0.95);
  mats.push(rimMat);
  geos.push(rimGeo);
  parts.push(rim);

  // The glow stays inside: a fade from the middle of the ball out to the rim.
  let innerMat = null;
  if (opts.glow !== false) {
    innerMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: BALL_LOOK.innerGlowOpacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const g = fadeRing(radius * BALL_LOOK.innerGlowFrom, radius * BALL_LOOK.rimInner, (t) => t * t);
    parts.push(flat(new THREE.Mesh(g, innerMat), centerY + radius * 0.93));
    mats.push(innerMat);
    geos.push(g);
  }

  // crisp-lit: a thin line on the FELT outside the edge, fading out over a few
  // pixels. It is drawn at floor height with the depth test on, so a
  // neighbor's body (or a rail) covers it: it can light the felt between two
  // balls but never the other ball.
  let outerMat = null;
  if (lit) {
    outerMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: BALL_LOOK.outerGlowOpacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false
    });
    const g = fadeRing(radius, radius * (1 + BALL_LOOK.outerGlow), (t) => (1 - t) ** 2.2, 6);
    const outer = flat(new THREE.Mesh(g, outerMat), 0.02);
    outer.renderOrder = -1;
    parts.push(outer);
    mats.push(outerMat);
    geos.push(g);
  }

  for (const p of parts) group.add(p);

  // Follow the body's color as it changes (a number's hue, a knocked ball
  // going white-hot, a flash): read it just before the rim draws.
  const bodyMat = body.material;
  rim.onBeforeRender = () => {
    rimMat.color.copy(bodyMat.color).lerp(WHITE, lift);
    if (innerMat) innerMat.color.copy(rimMat.color);
    if (outerMat) outerMat.color.copy(bodyMat.color);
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
