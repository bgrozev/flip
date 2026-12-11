import { describe, expect, it } from 'vitest';

import { turnLabelPlacement } from './ManoeuvreHintLayer';

describe('turnLabelPlacement', () => {
  it('puts the label opposite the turn: left of the shaft for a right turn', () => {
    const p = turnLabelPlacement(0, true);

    expect(p.dx).toBeLessThan(0);
    expect(p.alignX).toBe(100); // pinned by its right edge, grows away
    expect(p.dy).toBeLessThan(0); // a little way along a northbound heading
  });

  it('mirrors for a left turn', () => {
    const r = turnLabelPlacement(0, true);
    const l = turnLabelPlacement(0, false);

    expect(l.dx).toBeCloseTo(-r.dx);
    expect(l.alignX).toBe(0);
  });

  it('follows the heading: eastbound right turn labels above the shaft', () => {
    const p = turnLabelPlacement(90, true);

    expect(p.dy).toBeLessThan(0);
    expect(p.alignY).toBe(100);
    expect(p.dx).toBeGreaterThan(0);
  });
});
