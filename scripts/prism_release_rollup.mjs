// The Sites DB adapter supplies rows from product_analytics_events. Only these
// bounded daily counts are written to the private operations report.
export function buildPrismRollup(events, observedAt) {
  const asOf = Date.parse(observedAt);
  if (!Number.isFinite(asOf)) throw new Error('Invalid observation time');
  const dayOf = (time) => new Date(time + 9 * 3600000).toISOString().slice(0, 10);
  const sessions = new Map();
  for (const event of events) {
    if (!Number.isSafeInteger(event.occurred_at) || !Number.isSafeInteger(event.received_at)) throw new Error('Invalid event timestamp');
    if (event.occurred_at > asOf || event.received_at > asOf) continue;
    if (!['landing_view','guest_composer_focus','guest_composer_input','guest_first_message','guest_first_response'].includes(event.event_name)) continue;
    if (typeof event.session_id !== 'string' || !Number.isSafeInteger(event.event_sequence)) throw new Error('Invalid session event');
    const group = sessions.get(event.session_id) || [];
    group.push(event);
    sessions.set(event.session_id, group);
  }
  const groups = new Map();
  for (const events of sessions.values()) {
    events.sort((a,b) => a.event_sequence-b.event_sequence || a.occurred_at-b.occurred_at);
    const entry = events.find(e => e.event_name === 'landing_view');
    if (!entry) continue;
    const day = dayOf(entry.occurred_at);
    if (day < '2026-11-26' || day > '2026-12-14' || entry.release === '2026-11-20-analytics-v1') continue;
    if (entry.release !== '2026-11-26-analytics-v2') throw new Error('Unreviewed telemetry version');
    const source = entry.source === 'kakao' ? 'kakao' : 'other';
    const landing = ['chat','upgrade'].includes(entry.context) ? entry.context : 'other';
    const key = [day,source,landing].join('/');
    const row = groups.get(key) || {day,source,landing,sessions:0,focus:0,input:0,sent:0,answered:0};
    const observed = events.filter(e => e.event_sequence >= entry.event_sequence &&
      e.occurred_at >= entry.occurred_at && dayOf(e.occurred_at) === day);
    const sent = observed.find(e => e.event_name === 'guest_first_message');
    row.sessions++;
    if (observed.some(e => e.event_name === 'guest_composer_focus')) row.focus++;
    if (observed.some(e => e.event_name === 'guest_composer_input')) row.input++;
    if (sent) {
      row.sent++;
      if (observed.some(e => e.event_name === 'guest_first_response' && e.event_sequence > sent.event_sequence && e.occurred_at >= sent.occurred_at)) row.answered++;
    }
    groups.set(key,row);
  }
  return {as_of:new Date(asOf).toISOString(), rows:[...groups.values()].sort((a,b) =>
    a.day.localeCompare(b.day) || a.source.localeCompare(b.source) || a.landing.localeCompare(b.landing))};
}

// readPage takes an offset and returns the Sites table projection (limit 25).
// A live table can shift offset pages during a scan. Deduplicate immutable
// events and reconcile both the eligible IDs and the resulting counts.
export async function readPrismSnapshot(readPage, observedAt) {
  async function pass() {
    const events = [];
    const ids = new Set();
    let offset = 0;
    for (;;) {
      const page = await readPage(offset);
      if (!page || page.table_name !== 'product_analytics_events' || page.offset !== offset ||
          page.model_projection?.truncated || !Array.isArray(page.rows) || page.model_projection?.omitted_rows !== 0)
        throw new Error('Incomplete analytics source');
      for (const item of page.rows) {
        if (typeof item.id !== 'string') throw new Error('Invalid event identifier');
        if (item.received_at > Date.parse(observedAt) || ids.has(item.id)) continue;
        ids.add(item.id);
        events.push(item);
      }
      if (page.has_more === false) break;
      const next = page.model_projection.next_offset;
      if (page.rows.length === 0 || next !== offset + page.rows.length) throw new Error('Invalid source cursor');
      offset = next;
    }
    return {snapshot:buildPrismRollup(events, observedAt),ids};
  }
  const first = await pass();
  const second = await pass();
  if (first.ids.size!==second.ids.size || [...first.ids].some(id=>!second.ids.has(id)) ||
      JSON.stringify(first.snapshot)!==JSON.stringify(second.snapshot)) throw new Error('Source changed during reconciliation');
  return second.snapshot;
}
