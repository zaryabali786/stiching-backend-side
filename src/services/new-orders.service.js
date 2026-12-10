import { supabaseAdmin } from '../config/supabase.js';
import { emitTo, rooms } from '../realtime/io.js';

/** A new order exists: tell every admin and its partner, so their Orders badge and list update at once. */
export const announceOrderCreated = (order) => {
  const payload = { orderId: order.id };
  emitTo(rooms.admins, 'order:new', payload);
  if (order.partner_id) emitTo(rooms.partnerOrders(order.partner_id), 'order:new', payload);
};

/**
 * For the sidebar badge: when the newest order the caller may see was made, and how many were made after `since`
 * (the newest one the caller had already seen, as sent back by this same function).
 * `scope` limits an orders query to what the caller may see.
 */
export const newOrderStats = async (scope, since) => {
  const valid = typeof since === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(since) && !Number.isNaN(Date.parse(since));
  const [latest, newer] = await Promise.all([
    scope(supabaseAdmin.from('orders').select('created_at')).order('created_at', { ascending: false }).limit(1),
    valid ? scope(supabaseAdmin.from('orders').select('id', { count: 'exact', head: true })).gt('created_at', since) : { count: 0 },
  ]);
  return { newOrders: newer.count || 0, latestOrderAt: latest.data?.[0]?.created_at ?? null };
};
