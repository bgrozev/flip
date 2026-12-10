import { useMemo } from 'react';

import { FlightPath, Target } from '../types';
import { addWind, alignFinal, averageWind, reposition, straightenLegs } from '../core/geometry';
import { WindProfile } from '../core/wind';

export interface FlightPaths {
  /** Ideal path (manoeuvre + pattern repositioned to the target), no wind */
  ideal: FlightPath;
  /**
   * The still-air path at the headings actually flown. Same as `ideal`
   * unless `alignFinalEnabled`, where the final leg is crabbed into the
   * crosswind. Not drawn — `ideal` is the pattern the user set, and a wind
   * setting must not move it — but it is what headings, crab angles and
   * drift are measured against, and what `addWind` is applied to.
   */
  flown: FlightPath;
  /** Wind-corrected path */
  corrected: FlightPath;
  /** Wind-corrected path for display (legs optionally straightened) */
  display: FlightPath;
  /** Average wind effect between the ideal and corrected paths */
  averageWind: { speedKts?: number; direction?: number };
}

interface UseFlightPathsParams {
  manoeuvre: FlightPath;
  pattern: FlightPath;
  target: Target;
  winds: WindProfile;
  correctPatternHeading: boolean;
  interpolateWind: boolean;
  straightenLegsEnabled: boolean;
  alignFinalEnabled: boolean;
}

/**
 * The derive pipeline: reposition → alignFinal → addWind → straightenLegs + averageWind,
 * memoized on its actual inputs so the turf-heavy math runs once per input
 * change instead of on every render.
 */
export function useFlightPaths({
  manoeuvre,
  pattern,
  target,
  winds,
  correctPatternHeading,
  interpolateWind,
  straightenLegsEnabled,
  alignFinalEnabled
}: UseFlightPathsParams): FlightPaths {
  return useMemo(() => {
    const ideal = reposition(manoeuvre, pattern, target, correctPatternHeading);
    const flown = alignFinalEnabled ? alignFinal(ideal, winds, interpolateWind) : ideal;
    const corrected = addWind(flown, winds, interpolateWind);
    const display = straightenLegsEnabled ? straightenLegs(corrected) : corrected;

    return {
      ideal,
      flown,
      corrected,
      display,
      averageWind: averageWind(flown, corrected)
    };
  }, [
    manoeuvre,
    pattern,
    target,
    winds,
    correctPatternHeading,
    interpolateWind,
    straightenLegsEnabled,
    alignFinalEnabled
  ]);
}
