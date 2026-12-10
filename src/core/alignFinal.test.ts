import * as turf from '@turf/turf';

import { makePattern } from './pattern';
import { addWind, alignFinal, reposition } from './geometry';
import { WindProfile, createWindProfile, createWindRow } from './wind';
import { FlightPath, Target } from '../types';

const TARGET: Target = { target: { lat: 28.21887, lng: -82.15122 }, finalHeading: 270 };

function threeLegPattern(): FlightPath {
  return makePattern({
    descentRateMph: 9,
    glideRatio: 3.0,
    legs: [
      { altitude: 300, direction: 0 },
      { altitude: 300, direction: 270 },
      { altitude: 300, direction: 270 }
    ]
  });
}

/** Index of the POM ending the final leg (first POM after the target). */
function finalEnd(path: FlightPath): number {
  return path.findIndex((p, i) => i > 0 && p.properties.pom === 1);
}

/**
 * Signed cross-track distance (ft) of each final-leg point from the line
 * through the target along the final heading.
 */
function finalCrossTrack(path: FlightPath): number[] {
  const t = path[0];
  const out: number[] = [];

  for (let i = 1; i <= finalEnd(path); i++) {
    const d = turf.distance(t, path[i], { units: 'feet' });
    const b = turf.bearing(t, path[i]);

    out.push(d * Math.sin(((b - TARGET.finalHeading) * Math.PI) / 180));
  }

  return out;
}

// Wind from the north: pure crosswind on a westbound final, with shear.
const CROSS: WindProfile = createWindProfile([
  createWindRow(0, 0, 8),
  createWindRow(300, 20, 12),
  createWindRow(1000, 40, 18)
]);

describe('alignFinal', () => {
  const ideal = reposition([], threeLegPattern(), TARGET, true);

  it('without it, a crosswind drifts the final off the landing direction', () => {
    const corrected = addWind(ideal, CROSS, true);
    const worst = Math.max(...finalCrossTrack(corrected).map(Math.abs));

    expect(worst).toBeGreaterThan(50);
  });

  it('keeps the wind-corrected final on the landing direction', () => {
    const corrected = addWind(alignFinal(ideal, CROSS, true), CROSS, true);

    for (const x of finalCrossTrack(corrected)) {
      expect(Math.abs(x)).toBeLessThan(0.1);
    }
    // ...and still approaches from upwind of the target, on the right side
    const end = corrected[finalEnd(corrected)];
    const b = turf.bearing(corrected[0], end);

    expect(Math.abs(((b - 90 + 540) % 360) - 180)).toBeLessThan(0.01);
  });

  it('keeps airspeed, times and altitudes; only positions move', () => {
    const aligned = alignFinal(ideal, CROSS, true);

    expect(aligned).toHaveLength(ideal.length);
    for (let i = 1; i < ideal.length; i++) {
      expect(aligned[i].properties).toEqual(ideal[i].properties);
      const before = turf.distance(ideal[i - 1], ideal[i], { units: 'feet' });
      const after = turf.distance(aligned[i - 1], aligned[i], { units: 'feet' });

      expect(after).toBeCloseTo(before, 3);
    }
  });

  it('crabs into the wind: the still-air final points upwind of its heading', () => {
    const aligned = alignFinal(ideal, CROSS, true);
    // Wind from the north on a westbound final: crab to the right (north).
    const heading = turf.bearing(aligned[1], aligned[0]);

    expect(heading).toBeGreaterThan(270 - 360);
    expect(((heading + 360) % 360)).toBeGreaterThan(270);
  });

  it('is the identity with no crosswind', () => {
    const headwind = createWindProfile([createWindRow(0, 270, 15), createWindRow(1000, 270, 25)]);
    const aligned = alignFinal(ideal, headwind, true);

    for (let i = 0; i < ideal.length; i++) {
      expect(aligned[i].geometry.coordinates[0]).toBeCloseTo(ideal[i].geometry.coordinates[0], 8);
      expect(aligned[i].geometry.coordinates[1]).toBeCloseTo(ideal[i].geometry.coordinates[1], 8);
    }
  });

  it('saturates at 90 degrees when the crosswind exceeds the airspeed', () => {
    const gale = createWindProfile([createWindRow(0, 0, 60)]);
    const aligned = alignFinal(ideal, gale, true);

    for (const p of aligned) {
      expect(Number.isFinite(p.geometry.coordinates[0])).toBe(true);
      expect(Number.isFinite(p.geometry.coordinates[1])).toBe(true);
    }
  });

  it('leaves the manoeuvre alone', () => {
    const manoeuvre = makePattern({
      descentRateMph: 9,
      glideRatio: 3.0,
      legs: [{ altitude: 100, direction: 0 }]
    });
    const withTurn = reposition(manoeuvre, threeLegPattern(), TARGET, true);
    const aligned = alignFinal(withTurn, CROSS, true);

    withTurn.forEach((p, i) => {
      if (p.properties.phase === 'manoeuvre') {
        expect(aligned[i]).toBe(p);
      }
    });
  });
});
