'use strict';
// Fancy Autopilot V1 — durable queue. No timers or network calls on import.
// Items: article (with its tips) and promo. One owner decision per article.
const DDL = [
  `CREATE TABLE IF NOT EXISTS fancy_autopilot_items_v1 (
    id bigserial PRIMARY KEY,
    kind text NOT NULL CHECK (kind IN ('article','tip','promo')),
    slug text NOT NULL,
    parent_slug text,
    status text NOT NULL,
    payload jsonb NOT NULL,
    img_web bytea, img_facebook bytea, img_instagram bytea,
    created_at timestamptz NOT NULL DEFAULT now(),
    decided_at timestamptz,
    web_published_at timestamptz,
    last_posted_at timestamptz,
    post_count integer NOT NULL DEFAULT 0,
    error text,
    UNIQUE (kind, slug)
  )`,
  `CREATE TABLE IF NOT EXISTS fancy_autopilot_posts_v1 (
    slot_key text PRIMARY KEY,
    kind text NOT NULL,
    item_id bigint,
    state text NOT NULL,
    facebook_id text,
    instagram_id text,
    error text,
    created_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz
  )`,
  `CREATE TABLE IF NOT EXISTS fancy_autopilot_runs_v1 (
    run_key text PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    result jsonb
  )`
];
// Status lifecycle:
//  article: pending_review -> approved -> web_committed -> web_published | rejected | web_failed
//  tip:     pending_review -> approved (with its article) | rejected
//  promo:   pending_review -> approved | rejected
function createAutopilotStore(pool) {
  if (!pool || typeof pool.query !== 'function') throw TypeError('PostgreSQL pool required');
  const q = (sql, params) => pool.query(sql, params);
  return {
    async migrate() { for (const sql of DDL) await q(sql); },
    async insertItem({ kind, slug, parentSlug = null, payload, images = {} }) {
      const r = await q(`INSERT INTO fancy_autopilot_items_v1 (kind,slug,parent_slug,status,payload,img_web,img_facebook,img_instagram)
        VALUES ($1,$2,$3,'pending_review',$4,$5,$6,$7) ON CONFLICT (kind,slug) DO NOTHING RETURNING id`,
        [kind, slug, parentSlug, payload, images.web || null, images.facebook || null, images.instagram || null]);
      return r.rows[0] ? Number(r.rows[0].id) : null;
    },
    async knownSlugs(kind) {
      const r = await q('SELECT slug FROM fancy_autopilot_items_v1 WHERE kind=$1', [kind]);
      return r.rows.map(x => x.slug);
    },
    async countByStatus(kind, statuses) {
      const r = await q('SELECT count(*)::int AS n FROM fancy_autopilot_items_v1 WHERE kind=$1 AND status = ANY($2)', [kind, statuses]);
      return r.rows[0].n;
    },
    async listForReview() {
      const r = await q(`SELECT id,kind,slug,parent_slug,status,payload,created_at FROM fancy_autopilot_items_v1
        WHERE status='pending_review' ORDER BY kind, created_at, id`);
      return r.rows;
    },
    async overview() {
      const r = await q(`SELECT kind,status,count(*)::int AS n FROM fancy_autopilot_items_v1 GROUP BY kind,status ORDER BY kind,status`);
      const p = await q(`SELECT slot_key,kind,state,facebook_id,instagram_id,error FROM fancy_autopilot_posts_v1 ORDER BY slot_key DESC LIMIT 12`);
      return { counts: r.rows, posts: p.rows };
    },
    async getItem(id) {
      const r = await q('SELECT * FROM fancy_autopilot_items_v1 WHERE id=$1', [id]);
      return r.rows[0] || null;
    },
    async image(id, variant) {
      if (!['web', 'facebook', 'instagram'].includes(variant)) return null;
      const r = await q(`SELECT img_${variant} AS b FROM fancy_autopilot_items_v1 WHERE id=$1`, [id]);
      return r.rows[0] && r.rows[0].b ? r.rows[0].b : null;
    },
    // Single owner decision. Article decision cascades to its tips.
    async decide(id, approve) {
      const status = approve ? 'approved' : 'rejected';
      const r = await q(`UPDATE fancy_autopilot_items_v1 SET status=$2, decided_at=now()
        WHERE id=$1 AND status='pending_review' RETURNING kind,slug`, [id, status]);
      const row = r.rows[0];
      if (!row) return null;
      if (row.kind === 'article') {
        await q(`UPDATE fancy_autopilot_items_v1 SET status=$2, decided_at=now()
          WHERE kind='tip' AND parent_slug=$1 AND status='pending_review'`, [row.slug, status]);
      }
      return { kind: row.kind, slug: row.slug, status };
    },
    // Owner retry after a failed web commit: web_failed -> approved, once.
    async claimWebRetry(id) {
      const r = await q(`UPDATE fancy_autopilot_items_v1 SET status='approved', error=NULL WHERE id=$1 AND kind='article' AND status='web_failed' RETURNING id`, [id]);
      return r.rows.length === 1;
    },
    async setStatus(id, status, extra = {}) {
      await q(`UPDATE fancy_autopilot_items_v1 SET status=$2, error=$3,
        payload = payload || $4::jsonb,
        web_published_at = CASE WHEN $2='web_published' THEN now() ELSE web_published_at END
        WHERE id=$1`, [id, status, extra.error || null, JSON.stringify(extra.payload || {})]);
    },
    async itemsWithStatus(kind, status) {
      const r = await q('SELECT * FROM fancy_autopilot_items_v1 WHERE kind=$1 AND status=$2 ORDER BY decided_at, id', [kind, status]);
      return r.rows;
    },
    // Slot claim is the idempotency barrier: one row per Chicago date+hour, ever.
    async claimSlot(slotKey, kind) {
      const r = await q(`INSERT INTO fancy_autopilot_posts_v1 (slot_key,kind,state) VALUES ($1,$2,'claimed')
        ON CONFLICT (slot_key) DO NOTHING RETURNING slot_key`, [slotKey, kind]);
      return r.rows.length === 1;
    },
    async finishSlot(slotKey, fields) {
      await q(`UPDATE fancy_autopilot_posts_v1 SET state=$2,item_id=$3,facebook_id=$4,instagram_id=$5,error=$6,finished_at=now()
        WHERE slot_key=$1`, [slotKey, fields.state, fields.itemId || null, fields.facebookId || null, fields.instagramId || null, fields.error || null]);
    },
    async markPosted(id) {
      await q('UPDATE fancy_autopilot_items_v1 SET post_count=post_count+1, last_posted_at=now() WHERE id=$1', [id]);
    },
    async nextArticle() {
      const r = await q(`SELECT * FROM fancy_autopilot_items_v1 WHERE kind='article' AND status='web_published' AND post_count=0
        ORDER BY web_published_at, id LIMIT 1`);
      return r.rows[0] || null;
    },
    // Tips: approved, parent live, never twice within 21 days.
    async nextTip() {
      const r = await q(`SELECT t.*, a.payload AS parent_payload FROM fancy_autopilot_items_v1 t
        JOIN fancy_autopilot_items_v1 a ON a.kind='article' AND a.slug=t.parent_slug AND a.status='web_published'
        WHERE t.kind='tip' AND t.status='approved'
          AND (t.last_posted_at IS NULL OR t.last_posted_at < now() - interval '21 days')
          AND (a.last_posted_at IS NULL OR a.last_posted_at < now() - interval '1 day')
        ORDER BY t.post_count, t.last_posted_at NULLS FIRST, t.id LIMIT 1`);
      return r.rows[0] || null;
    },
    // Promos rotate; the same one at most every 5 days.
    async nextPromo() {
      const r = await q(`SELECT * FROM fancy_autopilot_items_v1 WHERE kind='promo' AND status='approved'
          AND (last_posted_at IS NULL OR last_posted_at < now() - interval '5 days')
        ORDER BY last_posted_at NULLS FIRST, id LIMIT 1`);
      return r.rows[0] || null;
    },
    async claimRun(runKey) {
      const r = await q('INSERT INTO fancy_autopilot_runs_v1 (run_key) VALUES ($1) ON CONFLICT DO NOTHING RETURNING run_key', [runKey]);
      return r.rows.length === 1;
    },
    async finishRun(runKey, result) {
      await q('UPDATE fancy_autopilot_runs_v1 SET result=$2 WHERE run_key=$1', [runKey, JSON.stringify(result)]);
    }
  };
}
module.exports = { createAutopilotStore, DDL };
