// @vitest-environment jsdom
import { render } from '@testing-library/react';
import React from 'react';
import { describe, expect, it, vi } from 'vitest';

import { AppStateProvider } from '../../hooks/useAppState';
import { FlightPath } from '../../types';
import { MapViewContext } from '../MapAdapter';

import FlightPathsLayer from './FlightPathsLayer';

// Record what the drawing primitives are handed; render nothing.
const circles: Record<string, unknown>[] = [];
const lines: { path: { phase?: string }[] }[] = [];

vi.mock('..', async () => {
  const adapter = await vi.importActual<typeof import('../MapAdapter')>('../MapAdapter');

  return {
    ...adapter,
    MapCircle: (props: Record<string, unknown>) => {
      circles.push(props);

      return null;
    },
    MapPolyline: (props: { path: { phase?: string }[] }) => {
      lines.push(props);

      return null;
    },
    MapOverlay: () => null
  };
});

function point(lat: number, alt: number, pom: boolean, phase: 'manoeuvre' | 'pattern') {
  return {
    type: 'Feature' as const,
    geometry: { type: 'Point' as const, coordinates: [-82.15, lat] },
    properties: { alt, time: -alt * 100, pom, phase }
  };
}

// Landing, a mid-turn point, initiation, then the pattern.
const path = [
  point(28.200, 0, true, 'manoeuvre'),
  point(28.201, 200, false, 'manoeuvre'),
  point(28.202, 400, true, 'manoeuvre'),
  point(28.202, 400, false, 'pattern'),
  point(28.210, 700, true, 'pattern')
] as unknown as FlightPath;

function renderLayer(hideManoeuvreShape: boolean, zoom = 18) {
  circles.length = 0;
  lines.length = 0;

  render(
    <AppStateProvider>
      <MapViewContext.Provider value={{ zoom }}>
        <FlightPathsLayer
          pathA={path}
          pathB={path}
          showPreWind
          showPoms
          showPomAltitudes={false}
          showPomTooltips
          highlightCorrespondingPoints={false}
          showCrabArrow={false}
          enableTooltips
          hideManoeuvreShape={hideManoeuvreShape}
        />
      </MapViewContext.Provider>
    </AppStateProvider>
  );
}

const manoeuvreLines = () =>
  lines.filter(l => l.path.length > 0 && l.path.every(p => p.phase === 'manoeuvre'));

describe('FlightPathsLayer turn shape', () => {
  it('draws the turn by default', () => {
    renderLayer(false);
    expect(manoeuvreLines().length).toBe(2); // pre-wind and corrected
  });

  it('leaves out the turn lines and its in-between points when hidden', () => {
    const at = (lat: number) =>
      circles.filter(c => (c.center as { lat: number }).lat === lat).length;

    renderLayer(false);
    expect(at(28.201)).toBeGreaterThan(0);

    renderLayer(true);
    expect(manoeuvreLines()).toHaveLength(0);
    // The in-between turn point is gone; landing and initiation stay.
    expect(at(28.201)).toBe(0);
    expect(at(28.200)).toBeGreaterThan(0);
    expect(at(28.202)).toBeGreaterThan(0);
  });
});

describe('FlightPathsLayer marker size', () => {
  // The visible POM marker is the one with a fill colour.
  const markerRadius = () =>
    circles.find(c => c.fillColor && (c.fillOpacity as number) > 0)!.radius as number;

  it('keeps the markers the same size on screen at any zoom', () => {
    renderLayer(false, 16);
    const out = markerRadius();

    renderLayer(false, 20);
    const inn = markerRadius();

    // Four zoom levels in: the ground radius shrinks 16x, so the screen
    // radius is unchanged.
    expect(out / inn).toBeCloseTo(16, 5);
  });
});
