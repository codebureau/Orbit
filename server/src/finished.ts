/**
 * For a query on `item`: a One-off that has been done since it became one. Worked out rather than kept,
 * so whatever takes back or corrects a Done, or says it needs doing again and again, brings it back.
 */
export const FINISHED = `(EXISTS (SELECT 1 FROM item_answer
    WHERE item_id = item.id AND question = 'kind' AND value = 'service')
  AND EXISTS (SELECT 1 FROM (
      SELECT arrived_at AS at FROM item_order
        WHERE item_id = item.id AND undone_at IS NULL AND arrived_at IS NOT NULL
      UNION ALL SELECT got_at FROM running_low
        WHERE item_id = item.id AND undone_at IS NULL AND got_at IS NOT NULL AND not_got = 0)
    WHERE at >= (SELECT min(set_at) FROM past_answer
      WHERE item_id = item.id AND question = 'oneOff' AND value = 1
        AND set_at > coalesce((SELECT max(set_at) FROM past_answer
          WHERE item_id = item.id AND question = 'oneOff' AND value IS NOT 1), ''))))`;
