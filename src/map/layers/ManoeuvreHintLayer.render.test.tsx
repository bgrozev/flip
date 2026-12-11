// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';

import { DEFAULT_MANOEUVRE_PARAMS } from '../../core/model';
import {
  createManoeuvrePath, describeManoeuvreForDisplay, describeManoeuvrePath
} from '../../core/manoeuvre';
import { addWind, reposition } from '../../core/geometry';
import { createWindProfile, createWindRow } from '../../core/wind';
import { AppStateProvider } from '../../hooks/useAppState';
import { FlightPath, LatLng, Target } from '../../types';
import { MapViewContext } from '../MapAdapter';

import ManoeuvreHintLayer, {
  crowdedOnScreen, pinBeside, rotationLabelPlacement, turnOffsets
} from './ManoeuvreHintLayer';
import { PATH_COLORS } from './FlightPathsLayer';

const lines: { path: LatLng[]; color?: string }[] = [];

vi.mock('..', async () => {
  const actual = await vi.importActual<typeof import('..')>('..');

  return {
    ...actual,
    MapPolyline: (props: { path: LatLng[]; color?: string }) => {
      lines.push(props);

      return null;
    },
    MapOverlay: ({ children }: { children: React.ReactNode }) => <>{children}</>
  };
});

const TARGET: Target = { target: { lat: 28.21887, lng: -82.15122 }, finalHeading: 270 };
const ideal = reposition(createManoeuvrePath(DEFAULT_MANOEUVRE_PARAMS), [], TARGET, false);
// 20 kt crosswind: drifts the corrected initiation ~250 ft off the no-wind one.
const drifted = addWind(
  ideal,
  createWindProfile([createWindRow(0, 0, 20), createWindRow(3000, 0, 20)]),
  false
);

function renderLayer(path: FlightPath, zoom: number, showPreWind = true) {
  lines.length = 0;
  render(
    <AppStateProvider>
      <MapViewContext.Provider value={{ zoom }}>
        <ManoeuvreHintLayer
          path={path}
          idealPath={ideal}
          showFinalApproachLine
          showTurnHint
          showTurnLink
          showPreWind={showPreWind}
        />
      </MapViewContext.Provider>
    </AppStateProvider>
  );
}

describe('turnOffsets', () => {
  it('reads the parameters back off the no-wind path', () => {
    const d = describeManoeuvrePath(ideal)!;
    const { depthFt, offsetFt } = turnOffsets(d);

    expect(depthFt).toBeCloseTo(DEFAULT_MANOEUVRE_PARAMS.depthFt, 0);
    expect(Math.abs(offsetFt)).toBeCloseTo(Math.abs(DEFAULT_MANOEUVRE_PARAMS.offsetFt), 0);
  });
});

describe('crowdedOnScreen', () => {
  const a = { lat: 28.2, lng: -82.15 };
  const b = { lat: 28.2, lng: -82.1492 }; // ~260 ft east

  it('is crowded zoomed out and clear zoomed in', () => {
    expect(crowdedOnScreen(a, b, 14)).toBe(true);
    expect(crowdedOnScreen(a, b, 19)).toBe(false);
  });
});

describe('label placement', () => {
  it('pins a label by the edge facing its anchor', () => {
    expect(pinBeside(1, 0, 5)).toEqual({ dx: 5, dy: 0, alignX: 0, alignY: 50 });
    expect(pinBeside(0, -1, 5)).toMatchObject({ alignX: 50, alignY: 100 });
  });

  it('keeps the rotation label off the altitude label below-right of the point', () => {
    // Every heading and both directions: the label box (62x22) must not
    // reach into the altitude label's box (x 0..60, y 0..22).
    for (let h = 0; h < 360; h += 15) {
      for (const right of [true, false]) {
        const p = rotationLabelPlacement(h, right);
        const x0 = p.dx - (p.alignX / 100) * 62;
        const y0 = p.dy - (p.alignY / 100) * 22;

        expect(x0 >= 60 || x0 + 62 <= 0 || y0 >= 22 || y0 + 22 <= 0, `heading ${h} ${right}`).toBe(true);
      }
    }
  });
});

describe('ManoeuvreHintLayer', () => {
  it('adds the corrected difference to the same bubble, in the corrected colour', () => {
    renderLayer(drifted, 19);
    const manoeuvre = (p: FlightPath) => p.filter(x => x.properties.phase === 'manoeuvre');
    const pre = turnOffsets(describeManoeuvrePath(manoeuvre(ideal))!);
    const post = turnOffsets(describeManoeuvreForDisplay(manoeuvre(drifted), manoeuvre(ideal))!);
    const delta = (a: number, b: number) => {
      const d = Math.round(Math.abs(b) - Math.abs(a));

      return d === 0 ? null : `${d > 0 ? '+' : '\u2212'}${Math.abs(d)} ft`;
    };

    expect(screen.queryByTestId('turn-offset-delta')?.textContent ?? null)
      .toBe(delta(pre.offsetFt, post.offsetFt));
    expect(screen.queryByTestId('turn-depth-delta')?.textContent ?? null)
      .toBe(delta(pre.depthFt, post.depthFt));
    const shown = screen.getByTestId('turn-offset-delta');

    expect(shown.style.color).not.toBe(screen.getByTestId('turn-offset').style.color);
    expect(screen.queryByTestId('turn-offset-corrected')).toBeNull();
  });

  it('leaves out lengths too short to label at this zoom', () => {
    renderLayer(drifted, 14);
    expect(screen.queryByTestId('turn-depth')).toBeNull();
    expect(screen.queryByTestId('turn-offset')).toBeNull();
  });

  it('draws the primary hint at the no-wind point, with depth and offset', () => {
    renderLayer(drifted, 19);

    expect(screen.getByTestId('turn-arrow-pre-wind')).toBeTruthy();
    expect(screen.getByTestId('turn-depth').firstChild?.textContent)
      .toBe(`${Math.abs(DEFAULT_MANOEUVRE_PARAMS.depthFt)} ft`);
    expect(screen.getByTestId('turn-offset').firstChild?.textContent)
      .toBe(`${Math.abs(DEFAULT_MANOEUVRE_PARAMS.offsetFt)} ft`);
    // A dotted link from each initiation point, each in its path's colour.
    const colors = lines.map(l => l.color);

    expect(colors).toContain(PATH_COLORS.preWind);
    expect(colors).toContain(PATH_COLORS.pattern);
  });

  it('keeps the corrected arrow when the two points are apart on screen', () => {
    renderLayer(drifted, 19);
    expect(screen.queryByTestId('turn-arrow-corrected')).toBeTruthy();
  });

  it('drops the corrected arrow when it would sit on the primary one', () => {
    renderLayer(drifted, 14);
    expect(screen.queryByTestId('turn-arrow-corrected')).toBeNull();
    expect(screen.getByTestId('turn-arrow-pre-wind')).toBeTruthy();
  });

  it('falls back to the corrected hint alone with the pre-wind path hidden', () => {
    renderLayer(drifted, 19, false);
    expect(screen.queryByTestId('turn-arrow-pre-wind')).toBeNull();
    expect(screen.getByTestId('turn-arrow-corrected')).toBeTruthy();
    // Its own lengths, with nothing to compare them to.
    expect(screen.getByTestId('turn-depth')).toBeTruthy();
    expect(screen.queryByTestId('turn-offset-delta')).toBeNull();
  });
});
