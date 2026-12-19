// A single illustration, deformed locally around the eyes, brows, and mouth.
const SIZE = 352;
const ART = new URL('./juniper-cartoon.jpg', import.meta.url).href;
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');

// Coordinates in the 352px square artwork.
const EYES = [[144, 146], [210, 144]];
const BROWS = [[145, 126], [209, 123]];
const MOUTH = [179, 205];

// Brow lift, eye opening, gaze, mouth width, smile curvature, mouth opening.
const POSES = {
  neutral:   [0,  0,   0,   0,   0,   0],
  smile:     [0,  .08, 0,   .08, 2,   0],
  joy:       [1,  .22, 0,   .14, 4,   .28],
  warm:      [1,  .12, 0,   .05, 2,   0],
  curious:   [3, -.04, 1,   0,   .5,  0],
  thinking:  [1,  .08, 1.5, -.1, -.5, 0],
  surprised: [5, -.16, 0,  -.16, 0,   .45],
  sad:       [2,  .12, 0,  -.04, -4,  0],
  worried:   [2, -.04, 0,  -.08, -2,  .1],
};

const avatars = new WeakMap();
let source;

function prepareArt(image) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(image, 0, 0, SIZE, SIZE);
  return ctx.getImageData(0, 0, SIZE, SIZE);
}

function influence(dx, dy, radiusX, radiusY) {
  const distance = (dx / radiusX) ** 2 + (dy / radiusY) ** 2;
  return Math.max(0, 1 - distance) ** 2;
}

const PATCH = { x: 78, y: 98, width: 196, height: 163 };
let weights;

function featureWeights() {
  const result = new Float32Array(PATCH.width * PATCH.height * 8);
  let i = 0;
  for (let y = PATCH.y; y < PATCH.y + PATCH.height; y++) {
    for (let x = PATCH.x; x < PATCH.x + PATCH.width; x++) {
      let gaze = 0;
      let lid = 0;
      let brow = 0;
      let blinkWeight = 0;
      let blinkY = 0;
      for (const [ex, ey] of EYES) {
        const eye = influence(x - ex, y - ey, 42, 22);
        gaze += eye;
        lid += (y - ey) * eye;
        const taper = Math.max(0, Math.min(1, (31 - Math.abs(x - ex)) / 11));
        if (taper && Math.abs(y - ey) < 21) {
          blinkWeight = taper * taper * (3 - 2 * taper);
          blinkY = y - ey;
        }
      }
      for (const [bx, by] of BROWS) brow += influence(x - bx, y - by, 42, 22);
      const dx = x - MOUTH[0];
      const dy = y - MOUTH[1];
      const mouth = influence(dx, dy, 46, 26);
      result[i++] = gaze;
      result[i++] = lid;
      result[i++] = brow;
      result[i++] = dx * mouth;
      result[i++] = ((dx / 19) ** 2 - .25) * mouth;
      result[i++] = dy * mouth;
      result[i++] = blinkWeight;
      result[i++] = blinkY;
    }
  }
  return result;
}

function draw(avatar) {
  const [brow, eyelid, gaze, mouthWidth, smile, opening] = avatar.pose;
  const pixels = source.data;
  const out = avatar.patch.data;
  const lidExtent = 9 - avatar.blink * 7.7;
  let i = 0;
  let dest = 0;
  for (let y = PATCH.y; y < PATCH.y + PATCH.height; y++) {
    for (let x = PATCH.x; x < PATCH.x + PATCH.width; x++) {
      const eyeWeight = weights[i++];
      const lidWeight = weights[i++];
      const browWeight = weights[i++];
      const widthWeight = weights[i++];
      const smileWeight = weights[i++];
      const openingWeight = weights[i++];
      const blinkWeight = weights[i++];
      const blinkY = weights[i++];
      const distance = Math.abs(blinkY);
      // Compress the lid area while keeping the skin at the edge fixed.
      const lidSample = distance <= lidExtent
        ? distance * 9 / lidExtent
        : 9 + (distance - lidExtent) * 12 / (21 - lidExtent);
      const blinkOffset = (lidSample - distance) * Math.sign(blinkY) * blinkWeight;
      const sx = x - eyeWeight * gaze - widthWeight * mouthWidth;
      const sy = y + lidWeight * eyelid + blinkOffset + browWeight * brow
        + smileWeight * smile - openingWeight * opening;
      const left = Math.floor(sx);
      const top = Math.floor(sy);
      const fx = sx - left;
      const fy = sy - top;
      const a = (top * SIZE + left) * 4;
      const b = a + SIZE * 4;
      for (let channel = 0; channel < 3; channel++) {
        const upper = pixels[a + channel] * (1 - fx) + pixels[a + channel + 4] * fx;
        const lower = pixels[b + channel] * (1 - fx) + pixels[b + channel + 4] * fx;
        out[dest++] = upper * (1 - fy) + lower * fy;
      }
      out[dest++] = 255;
    }
  }
  avatar.ctx.putImageData(avatar.patch, PATCH.x, PATCH.y);
}

function requestDraw(avatar) {
  if (avatar.frame || !avatar.ctx) return;
  avatar.frame = requestAnimationFrame(function step(now) {
    avatar.frame = 0;
    if (!avatar.element.isConnected) return;
    if (avatar.transition) {
      const { from, to, start } = avatar.transition;
      const progress = Math.max(0, Math.min(1, (now - start) / 400));
      const eased = 1 - (1 - progress) ** 3;
      avatar.pose = from.map((value, i) => value + (to[i] - value) * eased);
      if (progress === 1) avatar.transition = null;
    }
    if (avatar.blinkStart !== null) {
      const progress = Math.max(0, Math.min(1, (now - avatar.blinkStart) / 200));
      avatar.blink = Math.sin(Math.PI * progress) ** 2;
      if (progress === 1) avatar.blinkStart = null;
    }
    draw(avatar);
    if (avatar.transition || avatar.blinkStart !== null) requestDraw(avatar);
  });
}

function scheduleBlink(avatar) {
  setTimeout(() => {
    if (!avatar.element.isConnected) return;
    if (!motion.matches && avatar.element.getClientRects().length) {
      avatar.blinkStart = performance.now();
      requestDraw(avatar);
    }
    scheduleBlink(avatar);
  }, 2800 + Math.random() * 2900);
}

export function juniperFace(expression, live, off) {
  const name = Object.hasOwn(POSES, expression) ? expression : 'neutral';
  return `<span class="juniper-art" data-expression="${name}" data-off="${off}" role="img" aria-label="Juniper">
    <img src="${ART}" alt="" draggable="false">
    ${live ? `<canvas width="${SIZE}" height="${SIZE}" aria-hidden="true" hidden></canvas>` : ''}
  </span>`;
}

export function setJuniperExpression(element, expression) {
  const name = Object.hasOwn(POSES, expression) ? expression : 'neutral';
  let avatar = avatars.get(element);
  if (!avatar) {
    const image = element.querySelector('img');
    const canvas = element.querySelector('canvas');
    if (!canvas) return;
    avatar = { element, name, pose: POSES[name], frame: 0, transition: null, blink: 0, blinkStart: null };
    avatars.set(element, avatar);
    const init = () => {
      if (!element.isConnected) return;
      source ||= prepareArt(image);
      weights ||= featureWeights();
      avatar.ctx = canvas.getContext('2d');
      avatar.patch = avatar.ctx.createImageData(PATCH.width, PATCH.height);
      avatar.ctx.putImageData(source, 0, 0);
      draw(avatar);
      canvas.hidden = false;
      if (element.dataset.off !== 'true') scheduleBlink(avatar);
    };
    if (image.complete && image.naturalWidth) init();
    else image.addEventListener('load', init, { once: true });
  } else if (name !== avatar.name) {
    avatar.name = name;
    if (!avatar.ctx || motion.matches) {
      avatar.pose = POSES[name];
      avatar.transition = null;
      if (avatar.ctx) draw(avatar);
    } else {
      avatar.transition = { from: avatar.pose, to: POSES[name], start: performance.now() };
      requestDraw(avatar);
    }
  }
  element.dataset.expression = name;
}
