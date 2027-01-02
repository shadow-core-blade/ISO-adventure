// Pure, DOM-free domain logic for Survival vitals, food, fall damage,
// touch camera calibration math, and Minecraft skin PNG validation.

export const SURVIVAL_MAX_HP = 20;
export const SURVIVAL_MAX_HUNGER = 20;

export const FOOD_STATS = {
  apple: { hunger: 4, saturation: 2.4, name: 'Apple' },
  bread: { hunger: 5, saturation: 4.0, name: 'Bread' },
  cooked_beef: { hunger: 8, saturation: 6.4, name: 'Steak' }
};

export function getFoodStats(itemId) {
  if (!itemId || typeof itemId !== 'string') return null;
  return FOOD_STATS[itemId] || null;
}

export function calcFallDamage(fallBlocks) {
  const dist = Number(fallBlocks);
  if (!Number.isFinite(dist) || dist <= 3.25) return 0;
  return Math.max(1, Math.min(SURVIVAL_MAX_HP, Math.floor(dist - 3.0)));
}

export function getVitalIconStates(value, max = 20) {
  const clamped = Math.max(0, Math.min(max, Math.round(Number(value) || 0)));
  const count = Math.ceil(max / 2);
  const out = new Array(count);
  for (let i = 0; i < count; i++) {
    const threshold = i * 2;
    if (clamped >= threshold + 2) out[i] = 'full';
    else if (clamped === threshold + 1) out[i] = 'half';
    else out[i] = 'empty';
  }
  return out;
}

export function eatFoodState({ hp, hunger, saturation }, itemId) {
  const stats = getFoodStats(itemId);
  if (!stats) return { consumed: false, hp, hunger, saturation };
  const curHunger = Math.max(0, Math.min(SURVIVAL_MAX_HUNGER, Number(hunger) || 0));
  if (curHunger >= SURVIVAL_MAX_HUNGER) {
    return { consumed: false, hp, hunger: curHunger, saturation };
  }
  const nextHunger = Math.min(SURVIVAL_MAX_HUNGER, curHunger + stats.hunger);
  const nextSat = Math.min(nextHunger, Math.max(0, Number(saturation) || 0) + stats.saturation);
  return {
    consumed: true,
    hp,
    hunger: nextHunger,
    saturation: Number(nextSat.toFixed(2))
  };
}

export function stepSurvivalNeeds(state, input) {
  const dt = Math.max(0, Math.min(0.25, Number(input?.dt) || 0));
  let hp = Math.max(0, Math.min(SURVIVAL_MAX_HP, Number(state?.hp) ?? SURVIVAL_MAX_HP));
  let hunger = Math.max(0, Math.min(SURVIVAL_MAX_HUNGER, Number(state?.hunger) ?? SURVIVAL_MAX_HUNGER));
  let saturation = Math.max(0, Math.min(SURVIVAL_MAX_HUNGER, Number(state?.saturation) ?? 5));
  let exhaustion = Math.max(0, Number(state?.exhaustion) || 0);
  let regenTimer = Math.max(0, Number(state?.regenTimer) || 0);
  let starveTimer = Math.max(0, Number(state?.starveTimer) || 0);
  let damageTaken = 0;

  if (hp <= 0) {
    return { hp: 0, hunger, saturation, exhaustion: 0, regenTimer: 0, starveTimer: 0, damageTaken: 0 };
  }

  const hungerEnabled = input?.hungerEnabled !== false;
  if (hungerEnabled && dt > 0) {
    const moving = Boolean(input?.moving);
    const sprinting = Boolean(input?.sprinting) && moving;
    const jumped = Boolean(input?.jumped);
    const mined = Boolean(input?.mined);

    if (sprinting) exhaustion += dt * 0.24;
    else if (moving) exhaustion += dt * 0.035;
    if (jumped) exhaustion += sprinting ? 0.18 : 0.05;
    if (mined) exhaustion += 0.03;

    while (exhaustion >= 4.0) {
      exhaustion -= 4.0;
      if (saturation > 0) {
        saturation = Math.max(0, saturation - 1);
      } else if (hunger > 0) {
        hunger = Math.max(0, hunger - 1);
      }
    }

    if (hunger >= 18 && hp < SURVIVAL_MAX_HP) {
      regenTimer += dt;
      if (regenTimer >= 1.8) {
        regenTimer -= 1.8;
        hp = Math.min(SURVIVAL_MAX_HP, hp + 1);
        exhaustion += 1.5;
      }
    } else {
      regenTimer = 0;
    }

    if (hunger <= 0) {
      starveTimer += dt;
      if (starveTimer >= 3.8) {
        starveTimer -= 3.8;
        if (hp > 1) {
          hp = Math.max(1, hp - 1);
          damageTaken = 1;
        }
      }
    } else {
      starveTimer = 0;
    }
  }

  return {
    hp,
    hunger,
    saturation: Number(saturation.toFixed(3)),
    exhaustion: Number(exhaustion.toFixed(4)),
    regenTimer: Number(regenTimer.toFixed(3)),
    starveTimer: Number(starveTimer.toFixed(3)),
    damageTaken
  };
}

// Calibrated touch camera orbit math:
// +cameraPitch moves camera higher -> looks steeper downward.
// Dragging finger DOWN (dy > 0) orbits overhead (increases pitch -> looks down at terrain).
// Dragging finger UP (dy < 0) orbits toward horizon (decreases pitch -> looks up toward sky).
export function computeTouchCameraDelta(dx, dy, sensitivity = 1.0, invertY = false) {
  const sens = Math.max(0.3, Math.min(2.5, Number(sensitivity) || 1.0));
  const ySign = invertY ? -1 : 1;
  const accel = (px) => (Math.abs(px) > 16 ? 1.14 : 1.0);
  const dYaw = -dx * 0.0062 * sens * accel(dx);
  const dPitch = dy * 0.0048 * sens * ySign * accel(dy);
  return { dYaw, dPitch };
}

export function computePinchFovDelta(prevDist, nextDist, sensitivity = 1.0) {
  const p = Number(prevDist);
  const n = Number(nextDist);
  if (!Number.isFinite(p) || !Number.isFinite(n) || p <= 8 || n <= 8) return 0;
  const ratio = p / n;
  if (!Number.isFinite(ratio) || ratio <= 0) return 0;
  const sens = Math.max(0.4, Math.min(2.5, Number(sensitivity) || 1.0));
  return Math.max(-25, Math.min(25, Math.log2(ratio) * 52 * sens));
}

export function clampTouchInertia(vy, vp) {
  return {
    vYaw: Math.max(-3.6, Math.min(3.6, Number(vy) || 0)),
    vPitch: Math.max(-2.4, Math.min(2.4, Number(vp) || 0))
  };
}

// Validate Minecraft skin dimensions (64x64 modern, 64x32 legacy, or scaled multiples like 128x128 / 128x64)
export function analyzeSkinDimensions(width, height) {
  const w = Math.round(Number(width) || 0);
  const h = Math.round(Number(height) || 0);
  if (w < 64 || h < 32 || w > 2048 || h > 2048) {
    return { valid: false, reason: 'Skin image must be 64×64 or 64×32 pixels (or HD scaled).' };
  }
  if (w === h) {
    return { valid: true, format: 'modern', targetSize: 64, srcWidth: w, srcHeight: h };
  }
  if (w === h * 2) {
    return { valid: true, format: 'legacy', targetSize: 64, srcWidth: w, srcHeight: h };
  }
  return { valid: false, reason: 'Skin aspect ratio must be 1:1 (64×64) or 2:1 (64×32).' };
}
