// A single illustration, deformed locally around the eyes, brows, and mouth.
const SIZE = 352;
const ART = new URL('./juniper-cartoon.jpg', import.meta.url).href;
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');

// Coordinates in the 352px square artwork.
const EYES = [[144, 146], [210, 144]];
const BROWS = [[145, 126], [209, 123]];
const MOUTH = [179, 205];

// Brow lift, lid position, gaze, lip width/curve, mouth opening, head tilt,
// inner brow lift, one-sided brow lift, and mouth shape (round to smiling).
const POSES = {
  neutral:   [0,   0,    0,  -.05, -2,   0,  0,  0,  0,  0],
  smile:     [1,   .14,  0,   .16,  5,   0, -2,  0,  0,  0],
  joy:       [2,   .5,   0,   .32,  8,   1, -4,  0,  1,  1],
  warm:      [1,   .24,  0,   .05,  2,   0,  3,  2,  0,  0],
  curious:   [1,  -.05,  0,   0,    .5,  0, -5,  0,  7,  0],
  thinking:  [0,   .12,  7,  -.26, -3,   0,  4,  0, -3,  0],
  surprised: [9,  -.38,  0,  -.37, -2,  .88, -2, 0,  1,  0],
  sad:       [0,   .31,  0,  -.10, -9,   0,  3,  8,  0,  0],
  worried:   [2,  -.08,  0,  -.16, -6,   0,  1,  9, -1,  0],
};
const FEATURE_DELAYS = [0, 0, 0, 32, 32, 32, 18, 0, 0, 32];
const EXPRESSION_MS = 400;
const TRANSITION_MS = EXPRESSION_MS + Math.max(...FEATURE_DELAYS);
const FRAME_MS = 1000 / 30;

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

const PATCH = { x: 96, y: 93, width: 161, height: 145 };
let weights;

function featureWeights() {
  const result = new Float32Array(PATCH.width * PATCH.height * 10);
  let i = 0;
  for (let y = PATCH.y; y < PATCH.y + PATCH.height; y++) {
    for (let x = PATCH.x; x < PATCH.x + PATCH.width; x++) {
      let gaze = 0;
      let lid = 0;
      let brow = 0;
      let innerBrow = 0;
      let raisedBrow = 0;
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
      BROWS.forEach(([bx, by], index) => {
        const side = index === 0 ? 1 : -1;
        brow += influence(x - bx, y - by, 42, 23);
        innerBrow += influence(x - bx - side * 14, y - by - side * 3, 27, 24);
        raisedBrow += side * influence(x - bx, y - by, 34, 22);
      });
      const dx = x - MOUTH[0];
      const dy = y - MOUTH[1];
      const mouth = influence(dx, dy, 46, 26);
      result[i++] = gaze;
      result[i++] = lid;
      result[i++] = brow;
      result[i++] = innerBrow;
      result[i++] = raisedBrow;
      result[i++] = dx * mouth;
      result[i++] = ((dx / 19) ** 2 - .25) * mouth;
      result[i++] = dy * mouth;
      result[i++] = blinkWeight;
      result[i++] = blinkY;
    }
  }
  return result;
}

function draw(avatar, time = 0) {
  const [brow, eyelid, gaze, mouthWidth, smile, opening, tilt, innerBrow, raisedBrow, mouthShape] = avatar.pose;
  // Generate a soft reply rhythm independently of the network’s token cadence.
  const reply = (Math.sin(time / 94) + Math.sin(time / 149)) * .25 + .5;
  const mouthMotion = avatar.speaking * reply * .20;
  avatar.element.style.rotate = motion.matches ? '' : `${tilt}deg`;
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
      const innerBrowWeight = weights[i++];
      const raisedBrowWeight = weights[i++];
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
      const sy = y + lidWeight * eyelid + eyeWeight * gaze * .46 + blinkOffset + browWeight * brow
        + innerBrowWeight * innerBrow + raisedBrowWeight * raisedBrow
        + smileWeight * smile - openingWeight * (opening * .36 + mouthMotion);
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
  if (opening > .025) paintOpenMouth(avatar.ctx, opening, mouthShape, mouthMotion);
}

// The original face has closed lips. Draw the interior as the lips part.
function paintOpenMouth(ctx, opening, smile, motion) {
  const [x, y] = MOUTH;
  const width = 10 + smile * 16;
  const height = (8 + smile * 3) * opening + motion * 3;
  const corner = y - smile * opening * 6;
  const left = x - width;
  const right = x + width;
  ctx.save();
  ctx.globalAlpha = clamp01(opening * 4);
  ctx.beginPath();
  ctx.moveTo(left, corner);
  ctx.bezierCurveTo(x - width * .55, y - height * .55, x + width * .5, y - height * .61, right, corner - 1);
  ctx.bezierCurveTo(x + width * .62, y + height, x - width * .56, y + height * 1.06, left, corner);
  ctx.closePath();
  const shade = ctx.createLinearGradient(x, y - height, x, y + height);
  shade.addColorStop(0, '#4e231e');
  shade.addColorStop(.72, '#6d3028');
  shade.addColorStop(1, '#a04b41');
  ctx.fillStyle = shade;
  ctx.fill();
  if (smile > .04) {
    ctx.clip();
    ctx.globalAlpha *= clamp01(smile * 1.2);
    ctx.beginPath();
    ctx.moveTo(left + 3, corner - 2);
    ctx.quadraticCurveTo(x, y - height * .48, right - 3, corner - 3);
    ctx.quadraticCurveTo(x + width * .71, y + height * .29, x, y + height * .23);
    ctx.quadraticCurveTo(x - width * .67, y + height * .28, left + 3, corner - 2);
    ctx.fillStyle = '#f5d8b6';
    ctx.fill();
  }
  ctx.restore();
}

function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

function requestDraw(avatar) {
  if (avatar.frame || !avatar.ctx) return;
  avatar.frame = requestAnimationFrame(function step(now) {
    avatar.frame = 0;
    if (!avatar.element.isConnected) return;
    if (motion.matches) {
      avatar.pose = POSES[avatar.name];
      avatar.transition = null;
      avatar.blinkStart = null;
      avatar.blink = avatar.speaking = 0;
      avatar.lastFrame = 0;
      draw(avatar);
      return;
    }

    const elapsed = avatar.lastFrame ? now - avatar.lastFrame : 16;
    avatar.lastFrame = now;
    if (avatar.transition) {
      const { from, to, start } = avatar.transition;
      avatar.pose = from.map((value, i) => {
        const progress = clamp01((now - start - FEATURE_DELAYS[i]) / EXPRESSION_MS);
        const eased = progress * progress * (3 - 2 * progress);
        return value + (to[i] - value) * eased;
      });
      if (now - start >= TRANSITION_MS) avatar.transition = null;
    }
    if (avatar.blinkStart !== null) {
      const progress = clamp01((now - avatar.blinkStart) / 185);
      // Blinks close faster than they reopen.
      const half = progress < .35 ? progress / .35 : (1 - progress) / .65;
      avatar.blink = Math.sin(Math.PI * half / 2) ** 2;
      if (progress === 1) avatar.blinkStart = null;
    }

    const speed = avatar.replying ? 110 : 170;
    const target = Number(avatar.replying);
    avatar.speaking += (target - avatar.speaking) * (1 - Math.exp(-elapsed / speed));
    if (Math.abs(target - avatar.speaking) < .02) avatar.speaking = target;

    const animating = avatar.transition || avatar.blinkStart !== null || avatar.replying || avatar.speaking > 0;
    if (!animating || now - avatar.lastDraw >= FRAME_MS - 2) {
      draw(avatar, now);
      avatar.lastDraw = now;
    }
    if (animating) requestDraw(avatar);
    else avatar.lastFrame = 0;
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

export function setJuniperExpression(element, expression, replying = false) {
  const name = Object.hasOwn(POSES, expression) ? expression : 'neutral';
  let avatar = avatars.get(element);
  if (!avatar) {
    const image = element.querySelector('img');
    const canvas = element.querySelector('canvas');
    if (!canvas) return;
    avatar = {
      element, name, pose: POSES[name], frame: 0, lastFrame: 0, lastDraw: 0,
      transition: null, blink: 0, blinkStart: null, replying, speaking: 0,
    };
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
      if (avatar.replying && !motion.matches) requestDraw(avatar);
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
  if (avatar.replying !== replying) {
    avatar.replying = replying;
    if (!motion.matches) requestDraw(avatar);
  }
  element.dataset.expression = name;
}
