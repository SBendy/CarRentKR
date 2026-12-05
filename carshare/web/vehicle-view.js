import {vehicleMesh} from "./vehicle-mesh.js";

const TAU = Math.PI * 2;
const VIEW = {width: 720, height: 370};
const CAMERA = {pitch: .57, distance: 12};
const DEFAULT = {yaw: .58, offset: 0, scale: 117, spin: 0, lights: .52, lift: 0};
const lessMotion = matchMedia("(prefers-reduced-motion: reduce)");
const keyLight = [.34, .89, .30];
const bounds = (value, min, max) => Math.min(max, Math.max(min, value));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = t => t * t * (3 - 2 * t);

function paint(ctx, pose) {
  const sine = Math.sin(pose.yaw), cosine = Math.cos(pose.yaw);
  const tilt = Math.sin(CAMERA.pitch), up = Math.cos(CAMERA.pitch);
  const spinSin = Math.sin(pose.spin), spinCos = Math.cos(pose.spin);
  const centerX = VIEW.width / 2 + pose.offset;
  const centerY = 229 + pose.lift;

  function project([x, y, z], wheel) {
    if (wheel && pose.spin) {
      const u = x - wheel[0], v = y - wheel[1];
      x = wheel[0] + u * spinCos - v * spinSin;
      y = wheel[1] + u * spinSin + v * spinCos;
    }
    const distance = x * sine + z * cosine;
    const depth = distance * up + y * tilt;
    const scale = pose.scale * CAMERA.distance / (CAMERA.distance - depth);
    return [centerX + (x * cosine - z * sine) * scale, centerY + (distance * tilt - y * up) * scale, depth];
  }

  function path(points) {
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
    ctx.closePath();
  }

  ctx.clearRect(0, 0, VIEW.width, VIEW.height);
  // A soft contact shadow stays on the projected ground as the car turns.
  for (let ring = 5; ring > 0; ring--) {
    const extent = .91 + ring * .039;
    const ground = Array.from({length: 26}, (_, index) => {
      const angle = index * TAU / 26;
      return project([Math.cos(angle) * 2 * extent, .028, Math.sin(angle) * .81 * extent]);
    });
    path(ground);
    ctx.fillStyle = "rgba(0, 5, 15, .12)";
    ctx.fill();
  }

  const projected = [];
  for (const {points, normal: [nx, ny, nz], color, lamp, wheel, layer = 0} of vehicleMesh) {
    const front = (nx * sine + nz * cosine) * up + ny * tilt;
    if (front < -.06) continue;
    const brightness = Math.max(.39, .55 + .52 * Math.max(0, nx * keyLight[0] + ny * keyLight[1] + nz * keyLight[2]));
    const accent = lamp ? .49 + .65 * pose.lights : brightness;
    const tint = color.map(channel => Math.min(255, Math.round(channel * accent)));
    const shape = points.map(point => project(point, wheel));
    const depth = shape.reduce((sum, point) => sum + point[2], 0) / shape.length;
    projected.push({shape, depth, tint, lamp, layer});
  }
  projected.sort((a, b) => a.layer - b.layer || a.depth - b.depth);
  ctx.lineWidth = .65;
  ctx.lineJoin = "round";
  for (const {shape, tint, lamp} of projected) {
    path(shape);
    ctx.fillStyle = "rgb(" + tint.join(",") + ")";
    ctx.strokeStyle = ctx.fillStyle;
    if (lamp) {
      ctx.shadowColor = ctx.fillStyle;
      ctx.shadowBlur = pose.lights * 15;
    }
    ctx.fill();
    ctx.stroke();
    if (lamp) ctx.shadowBlur = 0;
  }
}

function createCanvas(label, decorative) {
  const canvas = document.createElement("canvas");
  canvas.className = "car-canvas";
  const density = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(VIEW.width * density);
  canvas.height = Math.round(VIEW.height * density);
  if (decorative) canvas.setAttribute("aria-hidden", "true");
  else {
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", label);
  }
  const context = canvas.getContext("2d");
  context.setTransform(canvas.width / VIEW.width, 0, 0, canvas.height / VIEW.height, 0, 0);
  return {canvas, draw: pose => paint(context, pose)};
}

// Static views are painted once. Catalog cards share the same parked frame.
const thumbnails = new Map();
export function parkedVehicle() {
  const {canvas} = createCanvas("", true);
  if (!thumbnails.has(canvas.width)) {
    const {canvas: preview, draw} = createCanvas("", true);
    draw({...DEFAULT, scale: 133});
    thumbnails.set(canvas.width, preview);
  }
  const context = canvas.getContext("2d");
  context.drawImage(thumbnails.get(canvas.width), 0, 0, VIEW.width, VIEW.height);
  return canvas;
}

export function inspectVehicle(model) {
  const name = "Универсальная 3D-модель для " + model;
  const {canvas, draw} = createCanvas(name, false);
  canvas.tabIndex = 0;
  let yaw = DEFAULT.yaw;
  let drag = null;

  function rotate(amount) {
    yaw = (yaw + amount) % TAU;
    draw({...DEFAULT, yaw});
  }

  canvas.addEventListener("pointerdown", event => {
    if (!event.isPrimary || (event.pointerType === "mouse" && event.button !== 0)) return;
    drag = {id: event.pointerId, x: event.clientX};
    canvas.setPointerCapture(event.pointerId);
    canvas.dataset.dragging = "true";
    canvas.focus({preventScroll: true});
  });
  canvas.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    rotate((event.clientX - drag.x) * .012);
    drag.x = event.clientX;
  });
  canvas.addEventListener("lostpointercapture", () => {
    drag = null;
    delete canvas.dataset.dragging;
  });
  canvas.addEventListener("keydown", event => {
    if (!["ArrowLeft", "ArrowRight", "Home"].includes(event.key)) return;
    event.preventDefault();
    rotate(event.key === "Home" ? DEFAULT.yaw - yaw : (event.key === "ArrowLeft" ? -.18 : .18));
  });
  draw(DEFAULT);
  return canvas;
}

function traveling(action, progress) {
  if (action === "start") {
    const turn = ease(bounds((progress - .11) / .56, 0, 1));
    const depart = ease(bounds((progress - .47) / .53, 0, 1));
    return {
      yaw: DEFAULT.yaw + 2.24 * turn,
      offset: 28 * Math.sin(turn * Math.PI) - depart * 590,
      scale: lerp(DEFAULT.scale, 81, depart),
      lights: bounds(.5 + progress * 4, .5, 1),
      spin: -turn * 5 - depart * 18,
      lift: Math.sin(progress * 64) * (1 - depart) * Math.max(0, .8 - turn)
    };
  }
  const arrival = ease(bounds(progress / .75, 0, 1));
  const braking = ease(bounds((progress - .43) / .48, 0, 1));
  return {
    yaw: DEFAULT.yaw - 1.0 * (1 - arrival),
    offset: lerp(-540, 0, arrival) + 10 * Math.sin(Math.PI * braking),
    scale: lerp(87, DEFAULT.scale, arrival),
    lights: lerp(1, .10, braking),
    spin: -arrival * 18,
    lift: 0
  };
}

export function tripVehicle(container, action) {
  const starting = action === "start";
  const {canvas, draw} = createCanvas("", true);
  container.replaceChildren(canvas);
  if (lessMotion.matches) {
    draw({...DEFAULT, lights: starting ? 1 : .10});
    return () => {};
  }

  const duration = starting ? 1740 : 1390;
  let frame;
  let began;
  function tick(time) {
    began ??= time;
    const progress = bounds((time - began) / duration, 0, 1);
    draw(traveling(action, progress));
    if (progress < 1) frame = requestAnimationFrame(tick);
  }
  draw(traveling(action, 0));
  frame = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(frame);
}

