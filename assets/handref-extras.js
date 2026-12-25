// HandRef extras: limb proportions and garment colours.
//
// Hand-written and shared by the two minified bundles: index-*.js (page) and
// cloth.worker-*.js (cloth simulation). The bundles call into this file through
// small `hrx…` hooks. Both sides must derive exactly the same body and pattern,
// which is why that maths lives here once. At 100% every function returns the
// original object, so default behaviour is untouched.

// ---------------------------------------------------------------- settings

const pct = (min, max) => ({ min, max });
const LENGTH = pct(0.6, 1.5);

// Which body measurements affect which half of the mannequin.
const BODY = {
  upper: { upperArm: LENGTH, forearm: LENGTH, armWidth: pct(0.7, 1.4) },
  lower: { thigh: LENGTH, shin: LENGTH, legWidth: pct(0.7, 1.3), foot: pct(0.6, 1.5) },
};
const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const HAND = {
  palm: pct(0.7, 1.4),
  width: pct(0.7, 1.4),
  ...Object.fromEntries(FINGERS.map((finger) => [finger, LENGTH])),
};
const CLOTH = '#d9d4ca'; // the colours baked into the garments' vertices
const LEATHER = '#8a7058';
const KINDS = ['shirt', 'coat', 'down', 'pleated', 'skirt', 'trousers'];
const BELTED = ['coat', 'trousers'];

const ones = (ranges) => Object.fromEntries(Object.keys(ranges).map((key) => [key, 1]));
const pick = (ranges, saved) =>
  Object.fromEntries(
    Object.entries(ranges).map(([key, { min, max }]) => {
      const value = saved?.[key];
      return [key, Number.isFinite(value) && value >= min && value <= max ? value : 1];
    }),
  );
const isHex = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);

// Reads saved settings; anything missing or invalid falls back to the default,
// so settings saved by earlier versions keep working.
export const hrxHand = (saved) => pick(HAND, saved);
export const hrxBody = (saved) => pick({ ...BODY.upper, ...BODY.lower }, saved);
export const hrxDyes = (saved) =>
  Object.fromEntries(
    KINDS.map((kind) => [
      kind,
      {
        cloth: isHex(saved?.[kind]?.cloth) ? saved[kind].cloth : CLOTH,
        belt: isHex(saved?.[kind]?.belt) ? saved[kind].belt : LEATHER,
      },
    ]),
  );

// Loading saved folds restores the proportions they were made with.
export function hrxRestoreBody(body, half, saved) {
  Object.assign(body, pick(BODY[half], saved));
}

const keyOf = (half, body) => {
  const values = Object.keys(BODY[half]).map((key) => body?.[key] ?? 1);
  return values.every((value) => value === 1) ? null : values.join();
};

function memo(build) {
  const cache = new WeakMap();
  return (base, half, body) => {
    const key = keyOf(half, body);
    if (key === null) return base;
    let variants = cache.get(base);
    if (!variants) cache.set(base, (variants = new Map()));
    if (!variants.has(key)) variants.set(key, build(base, body));
    return variants.get(key);
  };
}

// -------------------------------------------------------------------- body

// Joint order in the bundles: pelvis, chest, neck, then right and left arms
// (shoulder, elbow, wrist), then right and left legs (hip, knee, ankle, toe).
const ARMS = [[3, 4, 5], [6, 7, 8]];
const LEGS = [[9, 10, 11, 12], [13, 14, 15, 16]];
const PARENT = [-1, 0, 1, 1, 3, 4, 1, 6, 7, 0, 9, 10, 11, 0, 13, 14, 15];

// Scales a vector by `length` along the unit vector `axis`, `width` across it.
function stretch(v, { axis, length, width }) {
  const along = v.dot(axis) * (length - width);
  return v.multiplyScalar(width).addScaledVector(axis, along);
}

const reshape = memo((base, body) => {
  const rest = base.rest.map((p) => p.clone());
  const flesh = Array(rest.length).fill(null);
  const isUpper = base.half === 'upper';
  for (const chain of isUpper ? ARMS : LEGS) {
    const width = isUpper ? body.armWidth : body.legWidth;
    const lengths = isUpper ? [body.upperArm, body.forearm] : [body.thigh, body.shin];
    chain.forEach((joint, i) => {
      const next = chain[i + 1];
      if (i < 2) {
        const axis = base.rest[next].clone().sub(base.rest[joint]).normalize();
        flesh[joint] = { axis, length: lengths[i], width };
      } else {
        const size = isUpper ? 1 : body.foot;
        flesh[joint] = { axis: base.rest[joint].clone().set(0, 1, 0), length: size, width: size };
      }
      if (next !== undefined) {
        rest[next].copy(base.rest[next]).sub(base.rest[joint]);
        stretch(rest[next], flesh[joint]).add(rest[joint]);
      }
    });
  }

  const move = (point, joint) => stretch(point.clone().sub(base.rest[joint]), flesh[joint]).add(rest[joint]);
  const primitives = base.primitives.map((primitive) => {
    const { joint, shape } = primitive;
    const part = flesh[joint];
    if (!part) return primitive;
    if (shape.kind === 'cone') {
      const [a, b] = [move(shape.a, joint), move(shape.b, joint)];
      const [r1, r2] = [shape.r1 * part.width, shape.r2 * part.width];
      return {
        ...primitive,
        shape: { ...shape, a, b, r1, r2 },
        center: a.clone().add(b).multiplyScalar(0.5),
        radius: a.distanceTo(b) / 2 + Math.max(r1, r2),
      };
    }
    // Limbs hang close to vertical at rest, so an ellipsoid's height follows
    // the length and its other two radii follow the width.
    const c = move(shape.c, joint);
    const r = shape.r.clone();
    r.set(r.x * part.width, r.y * part.length, r.z * part.width);
    return { ...primitive, shape: { ...shape, c, r }, center: c, radius: Math.max(r.x, r.y, r.z) };
  });

  const center = base.center.clone();
  if (!isUpper) center.y *= legRatio(body);
  return {
    ...base,
    base,
    flesh,
    rest,
    center,
    primitives,
    offsets: rest.map((p, i) => (PARENT[i] < 0 ? p.clone() : p.clone().sub(rest[PARENT[i]]))),
  };
});

export const hrxFigure = (base, body) => reshape(base, base.half, body);

// Offset of a skin point (given on the original body) from one of its joints.
export function hrxOffset(point, figure, joint) {
  if (!figure.flesh) return point.sub(figure.rest[joint]);
  point.sub(figure.base.rest[joint]);
  return figure.flesh[joint] ? stretch(point, figure.flesh[joint]) : point;
}

// The leg mesh, reshaped to match the body the cloth collides with.
export function hrxMesh(attributes, figure) {
  const rest = Float32Array.from(attributes.position.array);
  if (!figure.flesh) return rest;
  const { skinIndex, skinWeight } = attributes;
  const [sum, part] = [figure.rest[0].clone(), figure.rest[0].clone()];
  for (let i = 0; i < rest.length; i += 3) {
    sum.set(0, 0, 0);
    let total = 0;
    for (let k = 0; k < 4; k++) {
      const weight = skinWeight.array[(i / 3) * 4 + k];
      if (!weight) continue;
      const joint = skinIndex.array[(i / 3) * 4 + k];
      sum.addScaledVector(hrxOffset(part.fromArray(rest, i), figure, joint).add(figure.rest[joint]), weight);
      total += weight;
    }
    sum.divideScalar(total).toArray(rest, i);
  }
  return rest;
}

// Seated presets store a pelvis height for the original legs; `measure`
// works it out again for these ones.
export function hrxSeat(seat, figure, measure) {
  if (!figure.flesh || !seat.id) return seat;
  figure.seats ??= {};
  return (figure.seats[seat.id] ??= measure(seat.id));
}

// ---------------------------------------------------------------- garments

// Waist-to-floor height relative to the original legs (waistband at 1.06 m).
function legRatio({ thigh, shin, foot }) {
  return (0.158 + 0.408 * thigh + 0.418 * shin + 0.076 * foot) / 1.06;
}

const scaleAll = (values, k) => values.map((value) => value * k);
const tailor = memo((spec, body) => {
  if (spec.sleeve) {
    const { armhole, sleeve } = spec;
    const k = body.armWidth;
    // A wider sleeve needs a longer armhole to be sewn into, so cut it deeper.
    const extra = Math.max(0, k - 1);
    return {
      ...spec,
      armhole: { ...armhole, depth: armhole.depth - 3.3 * sleeve.bicep * extra, width: armhole.width * (1 + extra / 2) },
      sleeve: { ...sleeve, bicep: sleeve.bicep * k, end: sleeve.end * k },
    };
  }
  if (spec.leg) {
    const { thigh, knee, hem } = spec.leg;
    const k = body.legWidth;
    return { ...spec, leg: { thigh: scaleAll(thigh, k), knee: scaleAll(knee, k), hem: scaleAll(hem, k) } };
  }
  // The pleated skirt has its own length slider; the long skirt follows the legs.
  return spec.style === 'flared' ? { ...spec, length: spec.length * legRatio(body) } : { ...spec };
});

// Cuts a garment pattern to fit. Sleeve and trouser lengths already follow the joints.
export const hrxTailor = (spec, body) => tailor(spec, spec.half, body);

// Cuts a resized pattern into a mesh. At a few exact sizes the outline of a piece
// crosses itself or the mesher trips over near-coincident points; an armhole a few
// millimetres deeper or shallower, or a slightly different cell size, avoids that.
const NUDGES = [[0, 1], [-0.006, 1], [0.006, 1], [-0.012, 1], [0, 1.015], [0, 0.985], [-0.006, 1.03], [0.012, 0.97]];
export function hrxCut(cut, spec, body) {
  if (keyOf(spec.half, body) === null) return cut(spec, body);
  let failure;
  for (const [deeper, cell] of NUDGES) {
    if (deeper && cell === 1 && !spec.armhole) continue;
    const armhole = spec.armhole && { ...spec.armhole, depth: spec.armhole.depth + deeper };
    try {
      return cut({ ...spec, cell: spec.cell * cell, armhole }, body);
    } catch (error) {
      failure ??= error;
    }
  }
  throw failure;
}

// Patterns are drafted around a waist at its original height, but longer or
// shorter legs move the standing pelvis. Returns the pose with the pelvis put
// back at drafting height, remembering how far it was moved.
export function hrxDraftPose(pose, poseOf) {
  const { figure } = pose;
  if (!figure.flesh || !figure.grounded) return pose;
  pose.lowered = pose.p[0].y - poseOf(figure.base).p[0].y;
  for (const p of pose.p) p.y -= pose.lowered;
  return pose;
}

// Undoes hrxDraftPose for a freshly cut garment, before it is simulated.
// `copy` clones a pose; `reset` puts the body there at rest and uploads the moved
// cloth to the GPU, which would otherwise still hold it at the old height.
export function hrxStandUp(draft, positions, copy, reset) {
  if (!draft.lowered) return;
  const pose = copy(draft);
  for (const p of pose.p) p.y += draft.lowered;
  for (let i = 1; i < positions.length; i += 3) positions[i] += draft.lowered;
  reset(pose);
  reset(pose); // twice, so that the move itself does not count as motion
}

// Keeps the worker's pattern cache from growing while sliders are explored.
export function hrxTrim(cache, limit = 16) {
  while (cache.size > limit) cache.delete(cache.keys().next().value);
}

// ------------------------------------------------------------------- hands

// Scale of each WebXR hand joint: [across, across, along]. Joint order: wrist,
// four thumb joints, then five for each finger, metacarpal first.
export function hrxHandScales(shape) {
  if (Object.keys(HAND).every((key) => shape[key] === 1)) return null;
  const { palm, width } = shape;
  const palmScale = [palm, palm, palm];
  return [
    palmScale,
    ...FINGERS.flatMap((finger) => [
      palmScale,
      ...Array(finger === 'thumb' ? 3 : 4).fill([width, width, shape[finger]]),
    ]),
  ];
}

// Poses the joints like the bundle's own forward kinematics, but with each
// child's offset stretched by its parent's scale.
export function hrxPoseHand(rig, pose, parents, quaternions, positions, scales) {
  for (let i = 0; i < parents.length; i++) {
    const parent = parents[i];
    positions[i].copy(rig.localOffsets[i]);
    if (parent < 0) {
      quaternions[i].copy(pose[i]);
      continue;
    }
    const [x, y, z] = scales[parent];
    const p = positions[i];
    p.set(p.x * x, p.y * y, p.z * z).applyQuaternion(quaternions[parent]).add(positions[parent]);
    quaternions[i].multiplyQuaternions(quaternions[parent], pose[i]);
  }
}

export function hrxScaleBones(bones, thenar, scales) {
  bones.forEach((bone, i) => (scales ? bone.scale.fromArray(scales[i]) : bone.scale.setScalar(1)));
  thenar.scale.setScalar(scales ? scales[0][0] : 1);
}

// Camera distance needed for an enlarged hand.
export const hrxHandReach = (shape) =>
  shape ? Math.max(1, 0.5 * shape.palm + 0.5 * Math.max(...FINGERS.map((finger) => shape[finger]))) : 1;

// ----------------------------------------------------------------- shading

// The page's neutral tone mapping subtracts up to 0.04 from every channel, which
// makes dark colours look oversaturated. Lifting them first cancels that out.
function lifted(color, hex) {
  const { r, g, b } = color.set(hex);
  const low = Math.min(r, g, b);
  const lift = low < 0.04 ? 0.4 * Math.sqrt(low) - low : 0.04;
  return [r + lift, g + lift, b + lift];
}

// Garment materials multiply the colour baked into the vertices, so divide it out.
function tint({ color, sheenColor }, hex, baked) {
  const from = lifted(color, baked);
  const ratio = lifted(color, hex).map((value, i) => value / from[i]);
  color.setRGB(...ratio, 'srgb-linear');
  // A white sheen would turn dark fabric grey.
  sheenColor.setRGB(...ratio.map((value) => Math.min(value, 1)), 'srgb-linear');
}
export function hrxDye(fabric, belt, dye) {
  tint(fabric, dye.cloth, CLOTH);
  tint(belt, dye.belt, LEATHER);
}

// Widens the shadow camera so that long limbs still cast complete shadows.
export function hrxShadowReach({ camera }, half, body) {
  const k = half ? Math.max(1, ...Object.keys(BODY[half]).map((key) => body[key])) : 1;
  const extent = 0.32 * k;
  if (camera.right === extent) return;
  Object.assign(camera, { left: -extent, right: extent, top: extent, bottom: -extent });
  camera.updateProjectionMatrix();
}

// ---------------------------------------------------------------- controls

const TEXT = {
  en: {
    title: 'Proportions', reset: 'Reset proportions', eachFinger: 'Each finger',
    upperArm: 'Upper arm', forearm: 'Forearm', armWidth: 'Arm thickness',
    thigh: 'Thigh', shin: 'Lower leg', legWidth: 'Leg thickness', foot: 'Foot size',
    palm: 'Palm size', width: 'Finger thickness', fingers: 'Finger length',
    thumb: 'Thumb', index: 'Index', middle: 'Middle', ring: 'Ring', pinky: 'Pinky',
    cloth: 'Fabric color', belt: 'Belt color', custom: 'Custom color',
  },
  zh: {
    title: '比例', reset: '重置比例', eachFinger: '单指长度',
    upperArm: '上臂', forearm: '前臂', armWidth: '手臂粗细',
    thigh: '大腿', shin: '小腿', legWidth: '腿部粗细', foot: '脚部大小',
    palm: '手掌大小', width: '手指粗细', fingers: '手指长度',
    thumb: '拇指', index: '食指', middle: '中指', ring: '无名指', pinky: '小指',
    cloth: '面料颜色', belt: '腰带颜色', custom: '自定义颜色',
  },
};
const text = (key) => (state) => TEXT[state.locale][key];

const SWATCHES = {
  cloth: [CLOTH, '#f7f6f3', '#2a2a2e', '#2f4066', '#9c3535', '#66704a', '#b88a56'],
  belt: [LEATHER, '#4a3023', '#1f1f21', '#b0413a', '#e8e2d6'],
};

// `ui` holds the page bundle's own control builders; see the hook in index-*.js.
const percentSlider = (ui, store, key, range, access) =>
  ui.slider(
    store,
    text(key),
    { min: range.min * 100, max: range.max * 100, step: 5, format: (value) => `${value}%` },
    { get: (state) => Math.round(access.get(state) * 100), set: (state, value) => access.set(state, value / 100) },
  );

const resetButton = (ui, store, changed, reset) =>
  ui.show(store, ui.button(store, text('reset'), () => store.update(reset)), changed);

export function hrxBodySection(ui, store, half) {
  const ranges = BODY[half];
  const set = (state, values) => ui.editGarment(state, (garment) => Object.assign(garment.body, values));
  const section = ui.section(store, 'adjust', text('title'), [
    ...Object.entries(ranges).map(([key, range]) =>
      percentSlider(ui, store, key, range, {
        get: (state) => state.garment.body[key],
        set: (state, value) => set(state, { [key]: value }),
      }),
    ),
    resetButton(ui, store, ({ garment }) => keyOf(half, garment.body) !== null, (state) => set(state, ones(ranges))),
  ]);
  return ui.show(store, section, (state) => state.subject === half);
}

export function hrxHandSection(ui, store) {
  const one = (key) =>
    percentSlider(ui, store, key, HAND[key], {
      get: (state) => state.handShape[key],
      set: (state, value) => (state.handShape = { ...state.handShape, [key]: value }),
    });
  const all = percentSlider(ui, store, 'fingers', LENGTH, {
    get: ({ handShape }) => FINGERS.reduce((sum, finger) => sum + handShape[finger], 0) / FINGERS.length,
    set: (state, value) =>
      (state.handShape = { ...state.handShape, ...Object.fromEntries(FINGERS.map((finger) => [finger, value])) }),
  });
  const section = ui.section(store, 'adjust', text('title'), [
    all,
    one('width'),
    one('palm'),
    ui.foldout(store, text('eachFinger'), FINGERS.map(one)),
    resetButton(
      ui,
      store,
      ({ handShape }) => Object.values(handShape).some((value) => value !== 1),
      (state) => (state.handShape = ones(HAND)),
    ),
  ]);
  return ui.show(store, section, (state) => state.subject === 'hands');
}

function colorRow(ui, store, part) {
  const worn = (state) => state.garment.dyes[state.garment[state.subject === 'lower' ? 'lower' : 'upper'].kind];
  const access = { get: (state) => worn(state)[part], set: (state, value) => (worn(state)[part] = value) };
  const row = ui.swatches(store, SWATCHES[part], access);
  const picker = ui.element('input', { type: 'color' });
  const custom = ui.element('label', { class: 'swatch' }, picker);
  custom.style.cssText =
    'position:relative;cursor:pointer;background:conic-gradient(#e5484d,#f5d90a,#46a758,#05a2c2,#6e56cf,#e5484d)';
  picker.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer';
  picker.addEventListener('input', () => store.update((state) => access.set(state, picker.value)));
  ui.bind(store, (state) => {
    const color = access.get(state);
    if (picker.value !== color) picker.value = color;
    custom.title = TEXT[state.locale].custom;
    picker.setAttribute('aria-label', TEXT[state.locale].custom);
    custom.setAttribute('aria-pressed', String(!SWATCHES[part].includes(color)));
  });
  row.append(custom);
  row.style.cssText = `display:grid;grid-template-columns:repeat(${row.children.length},minmax(0,1fr))`;
  for (const swatch of row.children) swatch.style.padding = '0';
  return ui.row(store, text(part), row);
}

// Colour only shows in the default shading; notan and line art are black and white.
export function hrxColorRows(ui, store) {
  return [
    ui.show(store, colorRow(ui, store, 'cloth'), ({ shading }) => shading.mode === 'skin'),
    ui.show(
      store,
      colorRow(ui, store, 'belt'),
      ({ shading, subject, garment }) =>
        shading.mode === 'skin' && subject !== 'hands' && BELTED.includes(garment[subject].kind),
    ),
  ];
}
