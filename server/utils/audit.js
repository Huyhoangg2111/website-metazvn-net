import * as db from '../db/index.js';

export async function logAudit({ userId, email, action, targetType, targetId, metadata, ip, userAgent }) {
  try {
    const metaStr = metadata ? JSON.stringify(metadata) : null;
    await db.run(
      `INSERT INTO audit_logs (
        actor_user_id,
        actor_email,
        action,
        target_type,
        target_id,
        metadata_json,
        ip,
        user_agent,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, strftime('%s', 'now'))`,
      [userId || null, email || null, action, targetType || null, targetId || null, metaStr, ip || null, userAgent || null]
    );
  } catch (error) {
    console.error('[Audit Log Error]', error);
  }
}

export function logRequestAudit(req, action, targetType, targetId, metadata) {
  const userId = req.user ? req.user.id : null;
  const email = req.user ? req.user.email : null;
  const ip = req.ip || req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  const userAgent = req.headers['user-agent'];
  return logAudit({ userId, email, action, targetType, targetId, metadata, ip, userAgent });
}
