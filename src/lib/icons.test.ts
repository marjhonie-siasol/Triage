import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { TRIAGE_ICON_NAMES } from "./icons.ts";

// Uniform icon spec: 24x24 canvas, stroke-only, glyph centered and filling the 2.5–21.5 safe box.
const ICON_DIR = new URL("../assets/icons/", import.meta.url);
const SAFE_MIN = 2.5;
const SAFE_MAX = 21.5;
const EPS = 0.001;

const ROOT_ATTRS: Record<string, string> = {
  xmlns: "http://www.w3.org/2000/svg",
  viewBox: "0 0 24 24",
  width: "24",
  height: "24",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": "2",
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
};

type Pt = [number, number];

function parseAttrs(src: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const m of src.matchAll(/([\w:-]+)="([^"]*)"/g)) attrs[m[1]] = m[2];
  return attrs;
}

function arcExtremes(p0: Pt, rx: number, ry: number, rot: number, large: number, sweep: number, p1: Pt): Pt[] {
  assert.equal(rot, 0, "arc rotation must be 0");
  const [x1, y1] = p0;
  const [x2, y2] = p1;
  const xp = (x1 - x2) / 2;
  const yp = (y1 - y2) / 2;
  const lambda = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
  const den = rx * rx * yp * yp + ry * ry * xp * xp;
  const coef = Math.sqrt(Math.max(0, num / den)) * (large === sweep ? -1 : 1);
  const cxp = (coef * rx * yp) / ry;
  const cyp = (-coef * ry * xp) / rx;
  const cx = cxp + (x1 + x2) / 2;
  const cy = cyp + (y1 + y2) / 2;
  const t1 = Math.atan2((yp - cyp) / ry, (xp - cxp) / rx);
  const t2 = Math.atan2((-yp - cyp) / ry, (-xp - cxp) / rx);
  let dt = t2 - t1;
  if (!sweep && dt > 0) dt -= 2 * Math.PI;
  if (sweep && dt < 0) dt += 2 * Math.PI;
  const pts: Pt[] = [p0, p1];
  for (let k = -8; k <= 8; k++) {
    const t = (k * Math.PI) / 2;
    const f = (t - t1) / dt;
    if (f > 0 && f < 1) pts.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
  }
  return pts;
}

function quadExtremes(p0: Pt, c: Pt, p1: Pt): Pt[] {
  const pts: Pt[] = [p0, p1];
  for (const axis of [0, 1]) {
    const d = p0[axis] - 2 * c[axis] + p1[axis];
    if (d === 0) continue;
    const t = (p0[axis] - c[axis]) / d;
    if (t > 0 && t < 1) {
      const at = (i: number) => (1 - t) ** 2 * p0[i] + 2 * t * (1 - t) * c[i] + t * t * p1[i];
      pts.push([at(0), at(1)]);
    }
  }
  return pts;
}

// Absolute M/L/H/V/Q/A/Z only, so every coordinate is directly checkable.
function pathPoints(d: string): Pt[] {
  const tokens = d.match(/[A-Za-z]|-?\d*\.?\d+/g) ?? [];
  const pts: Pt[] = [];
  let cur: Pt = [0, 0];
  let start: Pt = [0, 0];
  let i = 0;
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    const cmd = tokens[i++];
    assert.match(cmd, /^[MLHVQAZ]$/, `unsupported or relative path command "${cmd}"`);
    if (cmd === "M") {
      cur = [num(), num()];
      start = cur;
      pts.push(cur);
    } else if (cmd === "L") {
      cur = [num(), num()];
      pts.push(cur);
    } else if (cmd === "H") {
      cur = [num(), cur[1]];
      pts.push(cur);
    } else if (cmd === "V") {
      cur = [cur[0], num()];
      pts.push(cur);
    } else if (cmd === "Q") {
      const c: Pt = [num(), num()];
      const end: Pt = [num(), num()];
      pts.push(...quadExtremes(cur, c, end));
      cur = end;
    } else if (cmd === "A") {
      const [rx, ry, rot, large, sweep] = [num(), num(), num(), num(), num()];
      const end: Pt = [num(), num()];
      pts.push(...arcExtremes(cur, rx, ry, rot, large, sweep, end));
      cur = end;
    } else {
      cur = start;
    }
  }
  return pts;
}

const files = readdirSync(ICON_DIR).filter((f) => f.endsWith(".svg"));

test("icon files match the TriageIconName list exactly", () => {
  const names = files.map((f) => f.slice(0, -4)).sort();
  assert.deepEqual(names, [...TRIAGE_ICON_NAMES].sort());
});

for (const file of files) {
  test(`${file} follows the uniform icon spec`, () => {
    const svg = readFileSync(new URL(file, ICON_DIR), "utf8").trim();
    const root = svg.match(/^<svg\s([^>]*)>([\s\S]*)<\/svg>$/);
    assert.ok(root, "file must be a single <svg> root");
    assert.deepEqual(parseAttrs(root[1]), ROOT_ATTRS, "root attributes must match spec exactly");

    const children = root[2].trim().split(/\s*\n\s*/);
    const pts: Pt[] = [];
    for (const child of children) {
      const m = child.match(/^<path d="([^"]+)"\/>$/);
      assert.ok(m, `only bare <path d="..."/> children allowed, got: ${child}`);
      pts.push(...pathPoints(m[1]));
    }

    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const box = `bbox x ${minX.toFixed(3)}–${maxX.toFixed(3)}, y ${minY.toFixed(3)}–${maxY.toFixed(3)}`;

    assert.ok(minX >= SAFE_MIN - EPS && minY >= SAFE_MIN - EPS, `outside safe box: ${box}`);
    assert.ok(maxX <= SAFE_MAX + EPS && maxY <= SAFE_MAX + EPS, `outside safe box: ${box}`);
    assert.ok(Math.abs(minX + maxX - 24) <= EPS, `not horizontally centered: ${box}`);
    assert.ok(Math.abs(minY + maxY - 24) <= EPS, `not vertically centered: ${box}`);
    const extent = Math.max(maxX - minX, maxY - minY);
    assert.ok(Math.abs(extent - (SAFE_MAX - SAFE_MIN)) <= EPS, `glyph must fill the safe box: ${box}`);
  });
}
