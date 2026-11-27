import test from 'node:test';
import assert from 'node:assert/strict';
import { levels } from '../src/data/levels/index.js';
import { enemies } from '../src/data/enemies.js';
import { normalizeProfile } from '../src/systems/profile.js';
import { createInitialState, placeTower, sellTower, upgradeTower, launchWave, stepState } from '../src/game.js';
import {
  CROSSFIRE_RATE_BONUS,
  crossfirePartnersAt,
  forecastWave,
  nextWaveForecast,
  createLeakTracker,
  recordLeak,
  analyzeLeaks,
} from '../src/systems/synergy.js';
import { missionRecords } from './fixtures.mjs';

globalThis.localStorage = { getItem() { return null; }, setItem() {} };

function makeState(level = levels[0], loadout = ['handgun', 'assault_rifle', 'machine_pistol', 'beacon', 'factory', 'sniper']) {
  const profile = normalizeProfile({
    schemaVersion: 8,
    level: 20,
    missions: missionRecords(18, 1),
    skills: { loadoutSlots: 2, duplicates: 3 },
    arsenal: { loadout },
    settings: { muted: true },
  });
  const state = createInitialState(level, profile, { width: 1280, height: 720 });
  state.gold = 10000;
  return state;
}

test('Crossfire Synergy activates on orthogonal adjacency between different combat categories and never double-stacks', () => {
  const state = makeState();
  const gun = placeTower(state, 'handgun', 1, 1);
  assert.ok(gun);
  const baseRate = gun.weapon.atkSpeed;
  assert.equal(gun.crossfire.active, false);
  assert.equal(gun.crossfire.rateBonus, 0);

  // Orthogonal same weapon category does not activate Crossfire.
  const same = placeTower(state, 'handgun', 1, 2);
  assert.ok(same);
  assert.equal(gun.crossfire.active, false);
  assert.equal(same.crossfire.active, false);
  assert.equal(gun.weapon.atkSpeed, baseRate);

  // Diagonal different weapon does not activate Crossfire for `gun` at (1,1),
  // while `diag` at (2,2) IS orthogonally adjacent to `same` at (1,2).
  const diag = placeTower(state, 'assault_rifle', 2, 2);
  assert.ok(diag);
  assert.equal(gun.crossfire.active, false);
  assert.equal(gun.weapon.atkSpeed, baseRate);
  assert.equal(same.crossfire.active, true);
  assert.equal(diag.crossfire.active, true);

  // Orthogonal different combat category activates +8% fire rate on both.
  const mp = placeTower(state, 'machine_pistol', 1, 0);
  assert.ok(mp);
  assert.equal(gun.crossfire.active, true);
  assert.equal(gun.crossfire.rateBonus, CROSSFIRE_RATE_BONUS);
  assert.equal(gun.weapon.atkSpeed, Number((baseRate * (1 + CROSSFIRE_RATE_BONUS)).toFixed(2)));
  assert.equal(mp.crossfire.active, true);

  // Adding a second different adjacent combat tower does not double-stack Crossfire.
  const sniper = placeTower(state, 'sniper', 0, 1);
  assert.ok(sniper);
  assert.equal(gun.crossfire.partnerIds.length, 2);
  assert.equal(gun.weapon.atkSpeed, Number((baseRate * (1 + CROSSFIRE_RATE_BONUS)).toFixed(2)));

  // Upgrading preserves single-stack Crossfire bonus without compounding.
  const upgraded = upgradeTower(state, gun, 'tactical');
  assert.equal(upgraded, true);
  const expectedAfterUpgrade = Number((3 * 1.15 * (1 + CROSSFIRE_RATE_BONUS)).toFixed(2));
  assert.equal(gun.weapon.atkSpeed, expectedAfterUpgrade);

  // Selling one partner keeps Crossfire active via remaining partner; selling the last removes it cleanly.
  assert.equal(sellTower(state, sniper), true);
  assert.equal(gun.crossfire.active, true);
  assert.equal(gun.weapon.atkSpeed, expectedAfterUpgrade);

  assert.equal(sellTower(state, mp), true);
  assert.equal(gun.crossfire.active, false);
  assert.equal(gun.crossfire.rateBonus, 0);
  assert.equal(gun.weapon.atkSpeed, Number((3 * 1.15).toFixed(2)));
});

test('Crossfire Synergy ignores non-combat towers (Radar Beacon and Credit Factory) and previews partners accurately', () => {
  const state = makeState();
  const gun = placeTower(state, 'handgun', 1, 1);
  assert.ok(gun);
  const factory = placeTower(state, 'factory', 1, 2);
  assert.ok(factory);
  assert.equal(gun.crossfire.active, false);
  assert.equal(factory.crossfire.active, false);

  const radar = placeTower(state, 'beacon', 0, 1);
  assert.ok(radar);
  assert.equal(gun.crossfire.active, false);
  assert.equal(radar.crossfire.active, false);

  // Hover preview helper identifies valid orthogonal combat partners only.
  const arWeapon = { key: 'assault_rifle' };
  const partners = crossfirePartnersAt(state.towers, 1, 0, arWeapon);
  assert.deepEqual(partners.map((t) => t.id), [gun.id]);
  assert.deepEqual(crossfirePartnersAt(state.towers, 1, 0, { key: 'handgun' }), []);
  assert.deepEqual(crossfirePartnersAt(state.towers, 1, 0, { key: 'beacon', support: true }), []);
});

test('Next-wave forecasting summarizes enemy traits accurately across prepare, combat, and final waves', () => {
  const mixedWave = {
    name: 'Combined arms',
    spawns: [
      { enemy: 'alien_normal', at: 0.4 },
      { enemy: 'alien_fast', at: 1.0 },
      { enemy: 'alien_tank', at: 1.6 },
      { enemy: 'alien_shielded', at: 2.2 },
      { enemy: 'alien_flyer', at: 2.8 },
      { enemy: 'alien_boss', at: 3.4 },
    ],
  };
  const forecast = forecastWave(mixedWave);
  assert.equal(forecast.totalEnemies, 6);
  assert.deepEqual(forecast.traits.map((t) => t.key), ['boss', 'flying', 'shielded', 'armored', 'fast']);
  assert.equal(forecast.summary, 'Boss, Flying, Shielded, Armored, Fast');

  // Standard-only wave shows Standard trait.
  const scoutsOnly = forecastWave(levels[0].waves[0]);
  assert.deepEqual(scoutsOnly.traits.map((t) => t.key), ['standard']);

  // State-level forecasting switches from current prepare wave to upcoming next wave during combat.
  const state = makeState(levels[0]);
  const prepIntel = nextWaveForecast(state);
  assert.equal(prepIntel.label, 'NEXT W1');
  assert.deepEqual(prepIntel.traits.map((t) => t.key), ['standard']);

  launchWave(state);
  const combatIntel = nextWaveForecast(state);
  assert.equal(combatIntel.label, 'NEXT W2');
  assert.deepEqual(combatIntel.traits.map((t) => t.key), ['fast']);

  // On final wave in combat, shows FINAL label instead of blank.
  state.waveIndex = state.level.waves.length - 1;
  const finalIntel = nextWaveForecast(state);
  assert.equal(finalIntel.label, `FINAL W${state.level.waves.length}`);
  assert.equal(finalIntel.isFinal, true);
});

test('Leak causal analysis computes trait percentages, actionable recommendations, and tracks live mission leaks cleanly', () => {
  const tracker = createLeakTracker();
  assert.equal(analyzeLeaks(tracker), null);

  // 2 armored Bulwarks (damage 3 each = 6) + 3 fast Skitters (damage 1 each = 3) => 67% Armored.
  recordLeak(tracker, enemies.alien_tank);
  recordLeak(tracker, enemies.alien_tank);
  recordLeak(tracker, enemies.alien_fast);
  recordLeak(tracker, enemies.alien_fast);
  recordLeak(tracker, enemies.alien_fast);

  const report = analyzeLeaks(tracker);
  assert.ok(report);
  assert.equal(report.totalDamage, 9);
  assert.equal(report.primaryTrait, 'armored');
  assert.equal(report.percentage, 67);
  assert.match(report.summary, /^67% of base damage came from Armored aliens — /);
  assert.match(report.summary, /Magnum|Sniper|RPG/);

  // Flying & Shielded tips match game weapon roles.
  const shieldTracker = createLeakTracker();
  recordLeak(shieldTracker, enemies.alien_shielded);
  const shieldReport = analyzeLeaks(shieldTracker);
  assert.equal(shieldReport.primaryTrait, 'shielded');
  assert.equal(shieldReport.percentage, 100);
  assert.match(shieldReport.summary, /Laser Array|Assault Rifle/);

  const flyerTracker = createLeakTracker();
  recordLeak(flyerTracker, enemies.alien_flyer);
  const flyerReport = analyzeLeaks(flyerTracker);
  assert.equal(flyerReport.primaryTrait, 'flying');
  assert.match(flyerReport.summary, /bypass mines and gas/);

  // Live mission leak tracking records traits during simulation and resets on a new mission state.
  const customLevel = {
    ...levels[0],
    lives: 10,
    track: levels[0].track.slice(0, 2),
    waves: [
      {
        id: 1,
        name: 'Breach test',
        healthScale: 1,
        reward: 0,
        spawns: [
          { enemy: 'alien_tank', at: 0 },
          { enemy: 'alien_tank', at: 0.1 },
          { enemy: 'alien_shielded', at: 0.2 },
        ],
      },
    ],
  };
  const state = makeState(customLevel);
  launchWave(state);
  for (let i = 0; i < 60 * 10 && !state.result; i += 1) {
    stepState(state, 1 / 60);
  }
  const liveReport = analyzeLeaks(state.leaksByTrait);
  assert.ok(liveReport);
  assert.equal(state.leaksByTrait.armored, 6);
  assert.equal(state.leaksByTrait.shielded, 2);
  assert.equal(liveReport.primaryTrait, 'armored');
  assert.equal(liveReport.percentage, 75);

  // Restarting creates a clean tracker with zero leaks.
  const restarted = makeState(customLevel);
  assert.equal(analyzeLeaks(restarted.leaksByTrait), null);
  assert.equal(restarted.leaksByTrait.armored, 0);
});
