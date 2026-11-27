import { getEnemy } from '../data/enemies.js';
import { currentWave, endlessWave } from './endless.js';

export const CROSSFIRE_RATE_BONUS = 0.08;

const TRAIT_META = {
  boss: {
    key: 'boss',
    label: 'Boss',
    hint: 'Heavy boss unit — focus Sniper or Magnum on Strongest',
    counter: 'focus Sniper or Magnum on Strongest and save active powers',
  },
  flying: {
    key: 'flying',
    label: 'Flying',
    hint: 'Bypasses mines and gas — cover the direct line with guns or Sniper',
    counter: 'cover the direct air lane with Sniper or Assault Rifle (they bypass mines and gas)',
  },
  shielded: {
    key: 'shielded',
    label: 'Shielded',
    hint: 'Energy shields — Laser Array or rapid-fire Assault Rifle strip shields',
    counter: 'use Laser Array or rapid-fire Assault Rifle to strip shields',
  },
  armored: {
    key: 'armored',
    label: 'Armored',
    hint: 'Heavy armor — Magnum, Sniper, or RPG ignore armor',
    counter: 'deploy Magnum, Sniper, or RPG for armor-piercing rounds',
  },
  fast: {
    key: 'fast',
    label: 'Fast',
    hint: 'High speed — Machine Pistol Suppression slow or Shotgun at bends',
    counter: 'use Machine Pistol Suppression slow or Shotgun at bends',
  },
  standard: {
    key: 'standard',
    label: 'Standard',
    hint: 'Ground infantry — build Crossfire pairs at bends and upgrade key towers',
    counter: 'build Crossfire pairs at bends and upgrade key towers',
  },
};

const SPECIAL_TRAIT_ORDER = ['boss', 'flying', 'shielded', 'armored', 'fast'];
const ALL_TRAIT_ORDER = [...SPECIAL_TRAIT_ORDER, 'standard'];

export function isCombatWeapon(weapon) {
  return Boolean(weapon && !weapon.support && !weapon.economic);
}

export function areOrthogonallyAdjacent(a, b) {
  return Math.abs(a.row - b.row) + Math.abs(a.col - b.col) === 1;
}

export function crossfirePartnersAt(towers, row, col, weapon, excludeId = null) {
  if (!isCombatWeapon(weapon) || !Array.isArray(towers)) return [];
  return towers.filter(
    (tower) =>
      tower.id !== excludeId &&
      isCombatWeapon(tower.weapon) &&
      tower.weapon.key !== weapon.key &&
      areOrthogonallyAdjacent(tower, { row, col }),
  );
}

export function applyCrossfireSynergy(towers) {
  if (!Array.isArray(towers)) return;
  for (const tower of towers) {
    if (!isCombatWeapon(tower.weapon)) {
      tower.crossfire = { active: false, rateBonus: 0, partnerIds: [] };
      continue;
    }
    const partners = crossfirePartnersAt(towers, tower.row, tower.col, tower.weapon, tower.id);
    const active = partners.length > 0;
    tower.crossfire = {
      active,
      rateBonus: active ? CROSSFIRE_RATE_BONUS : 0,
      partnerIds: partners.map((partner) => partner.id),
    };
    if (active) {
      tower.weapon.atkSpeed = Number((tower.weapon.atkSpeed * (1 + CROSSFIRE_RATE_BONUS)).toFixed(2));
    }
  }
}

function resolveEnemyDef(enemyOrKey) {
  if (!enemyOrKey) return null;
  if (typeof enemyOrKey === 'string') return getEnemy(enemyOrKey) || { key: enemyOrKey };
  const def = enemyOrKey.key ? getEnemy(enemyOrKey.key) : null;
  return def ? { ...def, ...enemyOrKey } : enemyOrKey;
}

export function classifyEnemyTraits(enemyOrKey) {
  const def = resolveEnemyDef(enemyOrKey);
  if (!def) return ['standard'];
  const traits = [];
  if (def.key === 'alien_boss' || def.key === 'alien_saucer') traits.push('boss');
  if (def.flying) traits.push('flying');
  if ((def.shield || 0) > 0 || (def.maxShield || 0) > 0) traits.push('shielded');
  if ((def.armor || 0) > 0) traits.push('armored');
  if ((def.speed || 0) >= 85 || (def.rageMultiplier || 1) > 1) traits.push('fast');
  return traits.length ? traits : ['standard'];
}

export function primaryEnemyTrait(enemyOrKey) {
  const traits = classifyEnemyTraits(enemyOrKey);
  for (const trait of SPECIAL_TRAIT_ORDER) {
    if (traits.includes(trait)) return trait;
  }
  return 'standard';
}

export function forecastWave(wave) {
  if (!wave || !Array.isArray(wave.spawns) || wave.spawns.length === 0) {
    return { name: wave?.name || '', totalEnemies: 0, traits: [], summary: '' };
  }
  const counts = Object.fromEntries(ALL_TRAIT_ORDER.map((trait) => [trait, 0]));
  for (const spawn of wave.spawns) {
    const enemyTraits = classifyEnemyTraits(spawn.enemy);
    for (const trait of enemyTraits) {
      counts[trait] = (counts[trait] || 0) + 1;
    }
  }
  const activeSpecial = SPECIAL_TRAIT_ORDER.filter((trait) => counts[trait] > 0);
  const selectedKeys = activeSpecial.length ? activeSpecial : ['standard'];
  const traits = selectedKeys.map((key) => ({
    key,
    label: TRAIT_META[key].label,
    count: counts[key],
    hint: TRAIT_META[key].hint,
  }));
  return {
    name: wave.name || '',
    totalEnemies: wave.spawns.length,
    traits,
    summary: traits.map((trait) => trait.label).join(', '),
  };
}

export function nextWaveForecast(state) {
  if (!state) return null;
  if (state.freeplay) {
    const upcoming = state.phase === 'prepare' ? state.endlessWave : endlessWave(state.level, state.endlessRound + 1);
    const waveNumber = state.phase === 'prepare' ? state.endlessRound : state.endlessRound + 1;
    return {
      waveNumber,
      label: `NEXT ∞${waveNumber}`,
      isFinal: false,
      ...forecastWave(upcoming),
    };
  }
  const waves = state.level?.waves || [];
  if (!waves.length || state.waveIndex >= waves.length) return null;
  if (state.phase === 'prepare') {
    const waveNumber = state.waveIndex + 1;
    return {
      waveNumber,
      label: `NEXT W${waveNumber}`,
      isFinal: waveNumber === waves.length,
      ...forecastWave(currentWave(state)),
    };
  }
  const nextIndex = state.waveIndex + 1;
  if (nextIndex < waves.length) {
    const waveNumber = nextIndex + 1;
    return {
      waveNumber,
      label: `NEXT W${waveNumber}`,
      isFinal: waveNumber === waves.length,
      ...forecastWave(waves[nextIndex]),
    };
  }
  return {
    waveNumber: waves.length,
    label: `FINAL W${waves.length}`,
    isFinal: true,
    ...forecastWave(waves[state.waveIndex]),
  };
}

export function createLeakTracker() {
  return {
    armored: 0,
    shielded: 0,
    fast: 0,
    flying: 0,
    boss: 0,
    standard: 0,
  };
}

export function recordLeak(tracker, enemy) {
  if (!tracker || !enemy) return 'standard';
  const trait = primaryEnemyTrait(enemy);
  const damage = Math.max(0, Number(enemy.damage) || 0);
  tracker[trait] = (tracker[trait] || 0) + damage;
  return trait;
}

export function analyzeLeaks(tracker) {
  if (!tracker) return null;
  const entries = ALL_TRAIT_ORDER
    .map((trait) => ({
      trait,
      label: TRAIT_META[trait].label,
      damage: Number(tracker[trait]) || 0,
    }))
    .filter((entry) => entry.damage > 0);
  const totalDamage = entries.reduce((sum, entry) => sum + entry.damage, 0);
  if (totalDamage <= 0) return null;

  entries.sort((a, b) => b.damage - a.damage || ALL_TRAIT_ORDER.indexOf(a.trait) - ALL_TRAIT_ORDER.indexOf(b.trait));
  const breakdown = entries.map((entry) => ({
    ...entry,
    percentage: Math.round((entry.damage / totalDamage) * 100),
  }));
  const primary = breakdown[0];
  const tip = TRAIT_META[primary.trait].counter;
  return {
    totalDamage,
    primaryTrait: primary.trait,
    primaryLabel: primary.label,
    primaryDamage: primary.damage,
    percentage: primary.percentage,
    tip,
    summary: `${primary.percentage}% of base damage came from ${primary.label} aliens — ${tip}.`,
    breakdown,
  };
}
