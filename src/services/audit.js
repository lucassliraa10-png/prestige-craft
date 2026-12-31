'use strict';

const { run } = require('../db');
const { nowIso, uuid, clientIp } = require('../util');

function audit({ req = null, actorType = 'system', actor = null, action, entityType = null, entityId = null, details = null }) {
  let actorId = null;
  let actorEmail = null;
  if (actor) {
    actorId = actor.id || null;
    actorEmail = actor.email || null;
  }
  run(
    `INSERT INTO audit_logs (id, actor_type, actor_id, actor_email, action, entity_type, entity_id, details, ip, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      uuid(),
      actorType,
      actorId,
      actorEmail,
      String(action).slice(0, 80),
      entityType,
      entityId ? String(entityId).slice(0, 80) : null,
      details ? JSON.stringify(details).slice(0, 4000) : null,
      req ? clientIp(req) : null,
      nowIso(),
    ],
  );
}

module.exports = { audit };
