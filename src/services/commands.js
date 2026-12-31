'use strict';

/**
 * Allowlist of predefined delivery commands, one preset per product.
 * Products store only a preset key (delivery_action) — administrators never type free-form
 * commands, so arbitrary console execution cannot be injected through the dashboard.
 */

const { isValidMinecraftUsername } = require('../util');

const PRESETS = {
  grant_vip: {
    label: 'Kit VIP — conceder grupo "vip" (LuckPerms)',
    build: (player) => [`lp user ${player} parent add vip`],
  },
  grant_supremo: {
    label: 'Kit Supremo — conceder grupo "supremo" (LuckPerms)',
    build: (player) => [`lp user ${player} parent add supremo`],
  },
  grant_killer: {
    label: 'Kit Killer — conceder grupo "killer" (LuckPerms)',
    build: (player) => [`lp user ${player} parent add killer`],
  },
  announce_only: {
    label: 'Sem grupo — apenas anúncio de compra no servidor',
    build: (player) => [`broadcast &6[PRESTIGE] &f${player} &7adquiriu um item na loja oficial!`],
  },
  none: {
    label: 'Sem entrega automática (entrega manual pelo suporte)',
    build: () => [],
  },
};

const RESPONSE_ERROR_PATTERNS = [
  /unknown command/i,
  /unknown player/i,
  /doesn't exist/i,
  /does not exist/i,
  /invalid/i,
  /error/i,
  /exception/i,
  /no permission/i,
  /not found/i,
  /failed/i,
  /cannot/i,
  /unable to/i,
];

function isPresetKey(key) {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(PRESETS, key);
}

/**
 * Builds the exact allowlisted commands for a preset and a validated Minecraft username.
 * Returns [] for the "none" preset and throws on anything not allowlisted.
 */
function buildCommands(action, player) {
  if (!isPresetKey(action)) throw new Error('Ação de entrega fora da allowlist.');
  if (action === 'none') return [];
  if (!isValidMinecraftUsername(player)) throw new Error('Username do Minecraft inválido.');
  return PRESETS[action].build(player);
}

/** A command result only counts as successful when the server answered and did not report a failure. */
function classifyResponse(response) {
  const text = typeof response === 'string' ? response.trim() : '';
  if (!text) return { ok: false, reason: 'Servidor não retornou confirmação do comando.' };
  for (const pattern of RESPONSE_ERROR_PATTERNS) {
    if (pattern.test(text)) return { ok: false, reason: `Servidor reportou erro: ${text.slice(0, 200)}` };
  }
  return { ok: true, reason: null };
}

function presetOptions() {
  return Object.entries(PRESETS).map(([key, value]) => ({ key, label: value.label }));
}

module.exports = { PRESETS, isPresetKey, buildCommands, classifyResponse, presetOptions };
