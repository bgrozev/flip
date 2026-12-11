/**
 * The turn hint: what the manoeuvre's numbers mean, drawn on the map.
 *
 * The parameters are all measured against the final approach axis, and that
 * axis is invisible — which is exactly what made the old panel unreadable
 * ("left of what?"). So the layer draws the reference frame itself: the
 * final line the turn arrives on, the direction you are flying when you
 * start, and how far round you go.
 *
 * Everything here is measured from the path, so a recorded track or a
 * sample is described the same way a parametric turn is.
 */
import React from 'react';

import { MapOverlay, MapPolyline, useMapZoom } from '..';
import { FlightPath, LatLng } from '../../types';
import {
  ManoeuvreDescription, describeManoeuvreForDisplay, describeManoeuvrePath
} from '../../core/manoeuvre';
import { destinationPoint, distanceFeet, metersPerPixel } from '../../core/geometry';
import { metersToFeet } from '../../core/units';
import { useUnits } from '../../hooks/useUnits';

import { PATH_COLORS } from './FlightPathsLayer';
import { mapLabel } from './labelStyles';
import { formatDistance } from './tooltip';

/**
 * How far the final axis runs PAST the landing point, in the direction of
 * flight. Long enough to read as the line you are flying down rather than
 * as something that stops at your feet.
 */
const AXIS_FORWARD_FT = 325;

/**
 * The turn arrow, in screen pixels: a short straight from the tail, then a
 * quarter arc toward the turn side. Drawn for a right turn and mirrored for
 * a left one. The tail sits at the origin and points up (−y).
 */
const ARROW_SHAFT = 'M0 0 L0 -12 A16 16 0 0 1 16 -28';
const ARROW_HEAD = 'M24 -28 L15 -34 L15 -22 Z';
/** viewBox half-width and height; the tail is at (ARROW_W, ARROW_H). */
const ARROW_W = 30;
const ARROW_H = 38;

/** Screen distance from the tail to the rotation label's near edge. */
const LABEL_OFFSET_PX = 16;
/** ...and how far along the entry heading it sits. */
const LABEL_FORWARD_PX = 14;

const AXIS_COLOR = '#ffffff';

/**
 * Stacking order for the bubbles and arrows. Google draws every polyline
 * onto one canvas in the same pane as DOM overlays, at z-index 30, so an
 * overlay left at `auto` sits UNDER the lines it labels. The overlay's own
 * container makes no stacking context, so this lifts the label within the
 * pane. Harmless on MapLibre, where markers are above the canvas anyway.
 */
const ABOVE_LINES_Z = 1000;

/**
 * The no-wind hint is the primary one — the turn is set up in still air —
 * so it takes the pre-wind path's colour; the wind-corrected copy takes the
 * corrected pattern's.
 */
const PRE_WIND_COLOR = PATH_COLORS.preWind;
const CORRECTED_COLOR = PATH_COLORS.pattern;

/**
 * Below this screen distance between the no-wind and wind-corrected
 * initiation points the corrected arrow and label are left out: the two
 * would overlap (arrow ~38 px, label ~50 px), and the primary one already
 * says the same thing.
 */
export const CROWDED_PX = 80;

const rotationLabelStyle = (color: string): React.CSSProperties => ({
  ...mapLabel({ color, bold: true }),
  position: 'absolute',
  whiteSpace: 'nowrap',
  pointerEvents: 'none'
});

const dimensionLabelStyle = (color: string): React.CSSProperties => ({
  ...mapLabel({ size: 'sm', color, pill: true }),
  position: 'absolute',
  whiteSpace: 'nowrap',
  pointerEvents: 'none'
});

/**
 * Below this many screen pixels a depth or offset is not labelled (and an
 * offset line not drawn): the bubble would be bigger than the thing it
 * measures, and would sit on the arrow or the target.
 */
export const MIN_SEGMENT_PX = 40;

/** Rough screen size of the bold rotation label ("450° L"). */
const ROTATION_LABEL_W = 62;
const ROTATION_LABEL_H = 22;
/**
 * The pattern's altitude label at a point: anchored by its top-left corner
 * (see `FlightPathsLayer`), so it owns this box below and right of the
 * point. The corrected initiation point carries one ("900 ft").
 */
const ALTITUDE_LABEL_BOX = { x0: -2, y0: -2, x1: 62, y1: 24 };


const feetToMeters = (feet: number) => feet / metersToFeet;

/** Screen direction (x right, y down) of a map bearing, north up. */
const screenVector = (bearingDeg: number) => {
  const b = (bearingDeg * Math.PI) / 180;

  return { x: Math.sin(b), y: -Math.cos(b) };
};

/**
 * Pin a label `px` off its anchor in screen direction (x, y), by the edge
 * facing the anchor, so it grows away from whatever the anchor sits on.
 */
export function pinBeside(x: number, y: number, px: number): {
  dx: number;
  dy: number;
  alignX: number;
  alignY: number;
} {
  const align = (v: number) => (v < -0.35 ? 100 : v > 0.35 ? 0 : 50);

  return { dx: px * x, dy: px * y, alignX: align(x), alignY: align(y) };
}

interface ManoeuvreHintLayerProps {
  /** Draw the final approach line through the landing point. */
  showFinalApproachLine: boolean;
  /** Draw the entry arrow and the rotation. */
  showTurnHint: boolean;
  /**
   * Join the initiation point to the landing point with a faint dotted
   * straight line. For when the turn's shape is not drawn: it says "from
   * here you get to there" without claiming a path, and keeps the pattern
   * from looking as if it simply stops.
   */
  showTurnLink?: boolean;
  /**
   * Draw the no-wind hint (arrow, rotation, link, depth and offset) at the
   * pre-wind initiation point. It is the primary one; follows the
   * pre-wind path's own visibility.
   */
  showPreWind?: boolean;
  /** The path as drawn (wind-corrected); the hint is anchored to it. */
  path: FlightPath;
  /**
   * The same path without wind. Every heading and the rotation are read
   * from here: bearings along a drifted path are ground tracks, not
   * headings (see `describeManoeuvreForDisplay`).
   */
  idealPath: FlightPath;
}

/**
 * Where the rotation label goes, relative to the arrow's tail, in screen
 * pixels: beside the shaft on the side AWAY from the turn (the arc takes
 * the other side), a little way along the entry heading. Returns the
 * offset and which edge of the label to pin there, so a wide label grows
 * away from the arrow instead of across it.
 */
export function turnLabelPlacement(entryHeadingDeg: number, right: boolean): {
  dx: number;
  dy: number;
  alignX: number;
  alignY: number;
} {
  const b = (entryHeadingDeg * Math.PI) / 180;
  // Screen axes: x right, y down. Forward along the heading, and the
  // heading's right-hand perpendicular.
  const fx = Math.sin(b);
  const fy = -Math.cos(b);
  const rx = Math.cos(b);
  const ry = Math.sin(b);
  const side = right ? -1 : 1;
  const ox = side * rx;
  const oy = side * ry;
  // 0% pins the label's left/top edge, 100% its right/bottom, 50% centres.
  const align = (v: number) => (v < -0.35 ? 100 : v > 0.35 ? 0 : 50);

  return {
    dx: LABEL_FORWARD_PX * fx + LABEL_OFFSET_PX * ox,
    dy: LABEL_FORWARD_PX * fy + LABEL_OFFSET_PX * oy,
    alignX: align(ox),
    alignY: align(oy)
  };
}

type Placement = ReturnType<typeof turnLabelPlacement>;

const boxOf = (p: Placement) => {
  const x0 = p.dx - (p.alignX / 100) * ROTATION_LABEL_W;
  const y0 = p.dy - (p.alignY / 100) * ROTATION_LABEL_H;

  return { x0, y0, x1: x0 + ROTATION_LABEL_W, y1: y0 + ROTATION_LABEL_H };
};

/**
 * Where the rotation label goes: beside the arrow (`turnLabelPlacement`)
 * unless that lands on the altitude label the point already carries, in
 * which case behind the tail, then off a corner — whichever first clears
 * both that label and the arrow itself.
 */
export function rotationLabelPlacement(entryHeadingDeg: number, right: boolean): Placement {
  const f = screenVector(entryHeadingDeg);
  const t = screenVector(entryHeadingDeg + (right ? 90 : -90));
  // Points along the drawn arrow: tail, shaft, arc, head.
  const arrow = [[0, 0], [0, 12], [8, 26], [24, 28]].map(([side, fwd]) =>
    ({ x: fwd * f.x + side * t.x, y: fwd * f.y + side * t.y }));
  const a = ALTITUDE_LABEL_BOX;
  const clear = (p: Placement) => {
    const box = boxOf(p);
    const hitsAltitude = box.x0 < a.x1 && box.x1 > a.x0 && box.y0 < a.y1 && box.y1 > a.y0;
    const hitsArrow = arrow.some(q => q.x > box.x0 && q.x < box.x1 && q.y > box.y0 && q.y < box.y1);

    return !hitsAltitude && !hitsArrow;
  };
  const d = Math.SQRT1_2;
  const candidates = [
    turnLabelPlacement(entryHeadingDeg, right),
    pinBeside(-f.x, -f.y, LABEL_OFFSET_PX),
    // The screen corners, the altitude label's own (down-right) last.
    pinBeside(d, -d, LABEL_OFFSET_PX),
    pinBeside(-d, d, LABEL_OFFSET_PX),
    pinBeside(-d, -d, LABEL_OFFSET_PX),
    pinBeside(-1, 0, LABEL_OFFSET_PX),
    pinBeside(0, -1, LABEL_OFFSET_PX)
  ];

  return candidates.find(clear) ?? candidates[0];
}

/**
 * The turn at a glance: an arrow leaving the initiation point on the entry
 * heading and bending the way the turn goes, with the rotation beside it.
 * Screen-sized on purpose — it does not scale with the map, so it cannot be
 * read as a ground track the way a drawn curve was.
 */
function TurnArrow({
  position,
  bearingDeg,
  right,
  label,
  color,
  testId
}: {
  position: LatLng;
  bearingDeg: number;
  /** Turn direction; null for a turn too small to have a side. */
  right: boolean | null;
  label: string;
  color: string;
  testId: string;
}) {
  const place = rotationLabelPlacement(bearingDeg, right ?? true);

  return (
    <MapOverlay position={position}>
      <div style={{ position: 'relative', width: 0, height: 0, pointerEvents: 'none', zIndex: ABOVE_LINES_Z }}>
        <div
          data-testid={testId}
          data-side={right === null ? 'none' : right ? 'right' : 'left'}
          style={{
            position: 'absolute',
            left: -ARROW_W,
            top: -ARROW_H,
            // Rotate about the tail, which sits on the anchor point.
            transform: `rotate(${bearingDeg}deg)`,
            transformOrigin: `${ARROW_W}px ${ARROW_H}px`,
            lineHeight: 0
          }}
        >
          <svg
            width={ARROW_W * 2}
            height={ARROW_H + 2}
            viewBox={`${-ARROW_W} ${-ARROW_H} ${ARROW_W * 2} ${ARROW_H + 2}`}
          >
            <g transform={right === false ? 'scale(-1,1)' : undefined}>
              {right === null ? (
                <>
                  <path d="M0 0 L0 -26" stroke="rgba(0,0,0,0.6)" strokeWidth={5} />
                  <path d="M0 0 L0 -26" stroke={color} strokeWidth={3} />
                  <path d="M0 -36 L-6 -26 L6 -26 Z" fill={color} stroke="rgba(0,0,0,0.6)" strokeWidth={0.75} />
                </>
              ) : (
                <>
                  <path d={ARROW_SHAFT} fill="none" stroke="rgba(0,0,0,0.6)" strokeWidth={5} />
                  <path d={ARROW_SHAFT} fill="none" stroke={color} strokeWidth={3} />
                  <path d={ARROW_HEAD} fill={color} stroke="rgba(0,0,0,0.6)" strokeWidth={0.75} />
                </>
              )}
            </g>
          </svg>
        </div>
        <div
          style={{
            ...rotationLabelStyle(color),
            left: place.dx,
            top: place.dy,
            transform: `translate(-${place.alignX}%, -${place.alignY}%)`
          }}
        >
          {label}
        </div>
      </div>
    </MapOverlay>
  );
}

const manoeuvreOf = (path: FlightPath) =>
  path.filter(point => point.properties.phase === 'manoeuvre');

/**
 * Depth and offset as the map draws them: the depth runs back along the
 * final approach line from the landing point to the foot of the initiation
 * point, the offset from that foot out to the initiation point. Signed as
 * in the parameters (depth positive away from the target); the labels show
 * magnitudes.
 */
export function turnOffsets(d: ManoeuvreDescription): {
  depthFt: number;
  offsetFt: number;
  foot: LatLng;
} {
  const rel = ((d.spanBearingDeg - (d.finalHeadingDeg + 180)) * Math.PI) / 180;
  const depthFt = d.spanFt * Math.cos(rel);
  const offsetFt = d.spanFt * Math.sin(rel);

  return {
    depthFt,
    offsetFt,
    foot: destinationPoint(d.landing, d.finalHeadingDeg + 180, feetToMeters(depthFt))
  };
}

/** Whether two points are closer than `CROWDED_PX` on screen at this zoom. */
export function crowdedOnScreen(a: LatLng, b: LatLng, zoom: number): boolean {
  const meters = distanceFeet(a, b) / metersToFeet;

  return meters / metersPerPixel(a.lat, zoom) < CROWDED_PX;
}

const midpoint = (a: LatLng, b: LatLng): LatLng =>
  ({ lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 });

function PinnedLabel({
  position,
  pin,
  color,
  testId,
  delta = null,
  children
}: {
  position: LatLng;
  pin: ReturnType<typeof pinBeside>;
  color: string;
  testId: string;
  /** The corrected path's difference, shown after the value in its colour. */
  delta?: string | null;
  children: React.ReactNode;
}) {
  return (
    <MapOverlay position={position}>
      <div style={{ position: 'relative', width: 0, height: 0, pointerEvents: 'none', zIndex: ABOVE_LINES_Z }}>
        <div
          data-testid={testId}
          style={{
            ...dimensionLabelStyle(color),
            left: pin.dx,
            top: pin.dy,
            transform: `translate(-${pin.alignX}%, -${pin.alignY}%)`
          }}
        >
          {children}
          {delta && (
            <span data-testid={`${testId}-delta`} style={{ color: CORRECTED_COLOR, marginLeft: 6 }}>
              {delta}
            </span>
          )}
        </div>
      </div>
    </MapOverlay>
  );
}

function rotationText(rotationDeg: number): { right: boolean | null; label: string } {
  // Whole degrees: the measured rotation of a recorded track is never round,
  // and a decimal would imply a precision that is not there.
  const rounded = Math.round(Math.abs(rotationDeg));
  // Sub-degree wobble on a nearly straight track has no meaningful side.
  const right = rounded === 0 ? null : rotationDeg > 0;

  return { right, label: `${rounded}°${right === null ? '' : right ? ' R' : ' L'}` };
}

export default function ManoeuvreHintLayer({
  path,
  idealPath,
  showFinalApproachLine,
  showTurnHint,
  showTurnLink = false,
  showPreWind = false
}: ManoeuvreHintLayerProps) {
  const zoom = useMapZoom();
  const { altitudeLabel } = useUnits();
  const post = describeManoeuvreForDisplay(manoeuvreOf(path), manoeuvreOf(idealPath));
  const pre = showPreWind ? describeManoeuvrePath(manoeuvreOf(idealPath)) : null;

  if (!post) {
    return null;
  }

  const { landing, finalHeadingDeg } = post;
  // The axis runs through the landing point along the final heading. Behind
  // the landing point it stops level with the turn's start (the depth),
  // rather than trailing on past it.
  const backFt = Math.max(0, turnOffsets(post).depthFt, pre ? turnOffsets(pre).depthFt : 0);
  const axis: LatLng[] = [
    destinationPoint(landing, finalHeadingDeg + 180, feetToMeters(backFt)),
    destinationPoint(landing, finalHeadingDeg, feetToMeters(AXIS_FORWARD_FT))
  ];

  const { right, label } = rotationText(post.rotationDeg);
  // The corrected arrow and label repeat the primary ones; drop them when
  // the two would sit on top of each other at this zoom.
  const showPostArrow = !pre || !crowdedOnScreen(pre.initiation, post.initiation, zoom);

  // Depth and offset. The primary hint's are labelled, each in one bubble
  // on its own segment; the corrected one's ride along in the same bubble
  // as a difference, so the two never compete for the same spot. The
  // corrected depth lies on the same axis, so it needs no line of its own;
  // its offset does.
  const mpp = metersPerPixel(landing.lat, zoom);
  const longEnough = (ft: number) => feetToMeters(Math.abs(ft)) / mpp >= MIN_SEGMENT_PX;
  const primary = pre ?? post;
  const main = turnOffsets(primary);
  const corrected = pre ? turnOffsets(post) : null;
  const delta = (ofMain: number, ofCorrected: number | undefined) => {
    if (ofCorrected === undefined) {
      return null;
    }
    const diff = Math.abs(ofCorrected) - Math.abs(ofMain);
    const text = formatDistance(Math.abs(diff), altitudeLabel);

    // Nothing to say if the two would print the same number.
    return /^0(\D|$)/.test(text) ? null : `${diff > 0 ? '+' : '\u2212'}${text}`;
  };
  const primaryColor = pre ? PRE_WIND_COLOR : CORRECTED_COLOR;
  const centred = pinBeside(0, 0, 0);

  return (
    <>
      {showFinalApproachLine && (
        <MapPolyline path={axis} color={AXIS_COLOR} opacity={0.5} weight={1} zIndex={1} dotted />
      )}
      {showTurnHint && showTurnLink && (
        <MapPolyline
          path={[post.initiation, landing]}
          color={CORRECTED_COLOR}
          opacity={0.7}
          weight={1.5}
          zIndex={1}
          dotted
        />
      )}
      {showTurnHint && showPostArrow && (
        <TurnArrow
          position={post.initiation}
          bearingDeg={post.entryHeadingDeg}
          right={right}
          label={label}
          color={CORRECTED_COLOR}
          testId="turn-arrow-corrected"
        />
      )}
      {showTurnHint && pre && (
        <>
          {showTurnLink && (
            <MapPolyline
              path={[pre.initiation, landing]}
              color={PRE_WIND_COLOR}
              opacity={0.7}
              weight={1.5}
              zIndex={1}
              dotted
            />
          )}
          <TurnArrow
            position={pre.initiation}
            bearingDeg={pre.entryHeadingDeg}
            right={right}
            label={label}
            color={PRE_WIND_COLOR}
            testId="turn-arrow-pre-wind"
          />
        </>
      )}
      {showTurnHint && corrected && longEnough(corrected.offsetFt) && (
        <MapPolyline
          path={[corrected.foot, post.initiation]}
          color={CORRECTED_COLOR}
          opacity={0.6}
          weight={1}
          zIndex={1}
          dotted
        />
      )}
      {showTurnHint && longEnough(main.offsetFt) && (
        <MapPolyline
          path={[main.foot, primary.initiation]}
          color={primaryColor}
          opacity={0.6}
          weight={1}
          zIndex={1}
          dotted
        />
      )}
      {showTurnHint && longEnough(main.depthFt) && (
        <PinnedLabel
          position={midpoint(landing, main.foot)}
          pin={centred}
          color={primaryColor}
          testId="turn-depth"
          delta={delta(main.depthFt, corrected?.depthFt)}
        >
          {formatDistance(Math.abs(main.depthFt), altitudeLabel)}
        </PinnedLabel>
      )}
      {showTurnHint && longEnough(main.offsetFt) && (
        <PinnedLabel
          position={midpoint(main.foot, primary.initiation)}
          pin={centred}
          color={primaryColor}
          testId="turn-offset"
          delta={delta(main.offsetFt, corrected?.offsetFt)}
        >
          {formatDistance(Math.abs(main.offsetFt), altitudeLabel)}
        </PinnedLabel>
      )}
    </>
  );
}
