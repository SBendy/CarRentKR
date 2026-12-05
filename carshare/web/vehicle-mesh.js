// One universal car. X points toward the nose, Y is up, and Z is the width.
const body = [174, 211, 221];
const skirt = [55, 78, 93];
const glass = [30, 59, 78];
const roof = [34, 55, 70];
const rubber = [27, 38, 48];
const rim = [127, 165, 179];
const hub = [43, 62, 74];
const frontLight = [111, 252, 240];
const rearLight = [255, 96, 123];
const mesh = [];

function face(target, points, color, options = {}) {
  const [a, b, c] = points;
  const u = b.map((coordinate, i) => coordinate - a[i]);
  const v = c.map((coordinate, i) => coordinate - a[i]);
  const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const length = Math.hypot(...normal);
  if (length > 1e-10) target.push({points, normal: normal.map(n => n / length), color, ...options});
}

function loft(stations, profile, colors, layer = 0) {
  const sections = stations.map(station => profile(...station));
  const size = sections[0].length;
  for (let i = 0; i + 1 < sections.length; i++) {
    for (let j = 0; j < size; j++) {
      const k = (j + 1) % size;
      face(mesh, [sections[i][j], sections[i + 1][j], sections[i + 1][k], sections[i][k]], colors[j], {layer});
    }
  }
  face(mesh, sections[0], colors[2], {layer});
  face(mesh, [...sections.at(-1)].reverse(), colors[2], {layer});
}

const bodyStations = [
  [-2.04, .52, .69], [-1.97, .68, .8], [-1.83, .76, .86], [-1.61, .8, .89],
  [-1.35, .81, .91], [-1.08, .82, .91], [-.84, .83, .9], [-.56, .86, .88],
  [0, .88, .88], [.57, .88, .89], [.88, .87, .91], [1.12, .85, .92],
  [1.4, .82, .91], [1.68, .8, .88], [1.87, .76, .83], [2.01, .66, .72],
  [2.055, .53, .58]
];

loft(bodyStations, (x, height, width) => {
  const axleDistance = Math.min(Math.abs(x - 1.26), Math.abs(x + 1.37));
  const arch = .29 * Math.sqrt(Math.max(0, 1 - (axleDistance / .43) ** 2));
  return [
    [x, .34, 0], [x, .34 + arch, width * .81], [x, .44 + arch, width * .96],
    [x, height - .105, width], [x, height - .026, width * .87],
    [x, height + .014, width * .48], [x, height + .014, -width * .48],
    [x, height - .026, -width * .87], [x, height - .105, -width],
    [x, .44 + arch, -width * .96], [x, .34 + arch, -width * .81]
  ];
}, [skirt, skirt, body, body, body, body, body, body, body, skirt, skirt]);

function sillHeight(x, z) {
  const upper = bodyStations.findIndex(([station]) => station >= x);
  const a = bodyStations[upper - 1], b = bodyStations[upper];
  const t = (x - a[0]) / (b[0] - a[0]);
  const height = a[1] + t * (b[1] - a[1]);
  const width = a[2] + t * (b[2] - a[2]);
  const across = Math.max(0, (z / width - .48) / (.87 - .48));
  return height + .014 - .04 * across + .008;
}

loft([
  [-1.43, .835, .69, .67], [-1.2, 1.034, .72, .62], [-.92, 1.28, .71, .58],
  [-.63, 1.367, .7, .54], [-.28, 1.385, .695, .52], [.05, 1.365, .69, .52],
  [.32, 1.295, .685, .54], [.57, 1.135, .675, .58], [.93, .895, .65, .632]
], (x, top, base, crown) => {
  const sill = sillHeight(x, base);
  top = Math.max(sill + .035, top);
  return [
    [x, sill, -base], [x, sill, base], [x, top - .015, crown], [x, top, crown * .82],
    [x, top, -crown * .82], [x, top - .015, -crown]
  ];
}, [roof, glass, glass, roof, glass, glass], 1);

function lightBar(kind, points) {
  const color = kind === "front" ? frontLight : rearLight;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1];
    const quad = [a, b, [b[0], b[1] - .027, b[2]], [a[0], a[1] - .027, a[2]]];
    face(mesh, kind === "front" ? quad : quad.reverse(), color, {lamp: kind});
  }
}

lightBar("front", [
  [1.90, .681, -.823], [2.023, .651, -.706], [2.058, .62, -.51],
  [2.058, .62, .51], [2.023, .651, .706], [1.90, .681, .823]
]);
lightBar("rear", [
  [-1.896, .677, -.824], [-1.991, .628, -.772], [-2.045, .579, -.565],
  [-2.045, .579, .565], [-1.991, .628, .772], [-1.896, .677, .824]
]);

function wheel(x, side) {
  const surfaces = [];
  const center = [x, .365, side * .827];
  const steps = 24;
  const edge = (radius, offset, j) => {
    const theta = 2 * Math.PI * j / steps;
    return [x + radius * Math.cos(theta), center[1] + radius * Math.sin(theta), center[2] + side * offset];
  };
  function outer(points, color, spin = false) {
    face(surfaces, side === 1 ? points : points.reverse(), color, spin ? {wheel: center} : {});
  }
  for (let i = 0; i < steps; i++) {
    const j = i + 1;
    outer([edge(.352, -.107, i), edge(.352, -.107, j), edge(.352, .086, j), edge(.352, .086, i)], rubber);
    outer([edge(.352, .086, i), edge(.352, .086, j), edge(.315, .126, j), edge(.315, .126, i)], rubber);
    outer([edge(.315, .126, i), edge(.315, .126, j), edge(.239, .13, j), edge(.239, .13, i)], rubber);
    outer([edge(.239, .13, i), edge(.239, .13, j), edge(.214, .135, j), edge(.214, .135, i)], rim);
    outer([edge(.214, .136, i), edge(.214, .136, j), edge(0, .136, i)], hub);
  }
  for (let i = 0; i < 6; i++) {
    const j = i * 4;
    outer([edge(.215, .144, j), edge(.215, .144, j + 1), edge(.063, .144, j + 1), edge(.063, .144, j)], rim, true);
  }
  const cap = Array.from({length: 12}, (_, i) => edge(.069, .15, i * 2));
  outer(cap, rim);
  mesh.push(...surfaces);
}

for (const side of [-1, 1]) {
  for (const x of [-1.37, 1.26]) wheel(x, side);
}

export const vehicleMesh = mesh;
