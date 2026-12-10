// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import * as turf from '@turf/turf';
import { renderHook } from '@testing-library/react';

import { useFlightPaths } from './useFlightPaths';
import { makePattern } from '../core/pattern';
import { createWindProfile, createWindRow } from '../core/wind';
import { Target } from '../types';

const target: Target = { target: { lat: 28.2, lng: -82.15 }, finalHeading: 270 };
const pattern = makePattern({
  descentRateMph: 9,
  glideRatio: 3,
  legs: [
    { altitude: 300, direction: 0 },
    { altitude: 300, direction: 270 },
    { altitude: 300, direction: 270 }
  ]
});
// 15 kt from the north: a crosswind on the westbound final
const winds = createWindProfile([createWindRow(0, 0, 15), createWindRow(3000, 0, 15)]);

function run(alignFinalEnabled: boolean) {
  return renderHook(() =>
    useFlightPaths({
      manoeuvre: [],
      pattern,
      target,
      winds,
      correctPatternHeading: true,
      interpolateWind: true,
      straightenLegsEnabled: true,
      alignFinalEnabled
    })
  ).result.current;
}

describe('useFlightPaths alignFinal', () => {
  it('does not move the drawn no-wind path', () => {
    const on = run(true);
    const off = run(false);

    expect(on.ideal.map(p => p.geometry.coordinates))
      .toEqual(off.ideal.map(p => p.geometry.coordinates));
  });

  it('crabs only the flown path, and the corrected final stays on heading', () => {
    const on = run(true);
    const off = run(false);

    expect(off.flown).toBe(off.ideal);
    expect(on.flown).not.toBe(on.ideal);

    const pom = on.corrected.findIndex((p, i) => i > 0 && p.properties.pom === 1);
    const b = turf.bearing(on.corrected[pom], on.corrected[0]);

    expect(((b + 360) % 360)).toBeCloseTo(270, 2);
  });
});
