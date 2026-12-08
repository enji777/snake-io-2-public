-- Optional native PostgreSQL admission read model. Apply as schema owner
-- after lifecycle-v1.sql and ranked-ledger-v1.sql. Not a hosted migration.
BEGIN;

-- Receipt outcomes are keyed by (player_id,match_id). Bound the lateral
-- evidence check by the match as well, without granting more table access.
CREATE INDEX ranked_admission_outcomes_match_v1 ON snake_lab.match_outcome(match_id,player_id);

CREATE FUNCTION snake_lab.read_ranked_admission_v1(p_account bigint) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,snake_lab,pg_temp AS $$
 SELECT jsonb_build_object('accountId',p.id,
   'rating',coalesce(current.rating,1000),'revision',coalesce(current.revision,0),
   'eligiblePriorMatches',accepted.total,'allowed',accepted.total=10)
 FROM snake_lab.account_profile p
 LEFT JOIN snake_lab.ranked_rating_v1 current ON current.account_id=p.id
 CROSS JOIN LATERAL (
   SELECT count(*)::integer AS total FROM (
     -- Match IDs are unique per account. Stop counting as soon as the
     -- admission threshold is reached; never infer participation from coins.
     SELECT 1
     FROM snake_lab.match_lifecycle_member_v1 own
     JOIN snake_lab.match_lifecycle_v1 m ON m.match_id=own.match_id
     JOIN snake_lab.match_receipts receipt ON receipt.match_id=m.match_id
     CROSS JOIN LATERAL (
       SELECT CASE WHEN m.start_payload IS JSON OBJECT WITH UNIQUE KEYS THEN m.start_payload::json END AS started,
              CASE WHEN m.finish_payload IS JSON OBJECT WITH UNIQUE KEYS THEN m.finish_payload::json END AS finished
     ) j
     CROSS JOIN LATERAL (
       SELECT CASE WHEN json_typeof(j.started->'roster')='array'
                   THEN j.started->'roster' ELSE '[]'::json END AS roster,
              CASE WHEN json_typeof(j.finished->'ranking')='array'
                   THEN j.finished->'ranking' ELSE '[]'::json END AS ranking,
              CASE WHEN json_typeof(j.finished->'awards')='array'
                   THEN j.finished->'awards' ELSE '[]'::json END AS awards
     ) evidence
     WHERE own.account_id=p.id AND m.state='final' AND m.abort_reason IS NULL
       AND receipt.settled_at IS NOT NULL AND receipt.payload=m.finish_payload
       -- In the shipped v1 writer only the ordinary timed path emits
       -- online-rules-v1 durable starts. Quick, training and free play never
       -- take it. Legacy receipts and unknown evidence do not qualify.
       AND j.started->>'rulesVersion'='online-rules-v1'
       AND j.started->>'matchId'=m.match_id AND j.started->>'owner'=m.authority::text
       AND j.started->>'policy'='daily-cap-v1' AND j.finished->>'rewardPolicy'='daily-cap-v1'
       AND j.started->>'room' ~ '^[A-HJ-NP-Z2-9]{6}$'
       AND j.started->>'arena' IN ('night','ice') AND j.finished->>'arena'=j.started->>'arena'
       AND j.finished->>'cause' IN ('time','eliminated')
       AND json_typeof(j.started->'round')='number' AND json_typeof(j.started->'seed')='number'
       AND json_typeof(j.finished->'finishedAt')='number'
       AND NOT EXISTS (SELECT 1 FROM json_each(j.started) entry
         WHERE entry.key NOT IN ('matchId','owner','room','round','arena','seed','rulesVersion','policy','roster'))
       AND NOT EXISTS (SELECT 1 FROM json_each(j.finished) entry
         WHERE entry.key NOT IN ('arena','cause','rewardPolicy','finishedAt','ranking','awards'))
       -- Conservative: every seat must have a distinct signed profile,
       -- including at least one opponent. Do not synthesize historical
       -- evidence for a guest, mixed roster, bot or ambiguous mode.
       AND json_array_length(evidence.roster) BETWEEN 2 AND 8
       AND json_array_length(evidence.roster)=json_array_length(evidence.ranking)
       AND json_array_length(evidence.roster)=json_array_length(evidence.awards)
       AND json_array_length(evidence.roster)=(SELECT count(*) FROM snake_lab.match_lifecycle_member_v1 member
         WHERE member.match_id=m.match_id)
       AND json_array_length(evidence.roster)=(SELECT count(*) FROM snake_lab.match_outcome outcome
         WHERE outcome.match_id=m.match_id)
       AND NOT EXISTS (
         SELECT 1 FROM snake_lab.match_lifecycle_member_v1 member
         LEFT JOIN snake_lab.account_profile signed ON signed.id=member.account_id
         LEFT JOIN snake_lab.match_outcome outcome
           ON outcome.match_id=member.match_id AND outcome.player_id=member.account_id
         WHERE member.match_id=m.match_id AND (
           signed.id IS NULL OR outcome.seat IS DISTINCT FROM member.seat
           OR NOT coalesce((outcome.reason='paid' AND outcome.coins BETWEEN 1 AND 10) OR
                          (outcome.reason='daily_cap' AND outcome.coins=0),false)
           OR (SELECT count(*) FROM json_array_elements(evidence.roster) s
             WHERE json_typeof(s->'account')='number' AND s->>'account'=member.account_id::text
               AND json_typeof(s->'seat')='string' AND s->>'seat'=member.seat AND s->'bot' IS NULL)<>1
           OR (SELECT count(*) FROM json_array_elements(evidence.ranking) f
             WHERE f->>'id'=member.seat AND json_typeof(f->'id')='string'
               AND json_typeof(f->'rank')='number' AND json_typeof(f->'score')='number'
               AND f->'bot' IS NULL)<>1
           OR (SELECT count(*) FROM json_array_elements(evidence.awards) a
             WHERE a->>'seat'=member.seat AND json_typeof(a->'seat')='string'
               AND json_typeof(a->'userId')='number' AND a->>'userId'=member.account_id::text
               AND json_typeof(a->'coins')='number' AND a->>'coins'='10')<>1
         )
       )
     LIMIT 10
   ) qualified
 ) accepted
 WHERE p.id=p_account AND p_account BETWEEN 1 AND 9007199254740991
$$;

REVOKE ALL ON FUNCTION snake_lab.read_ranked_admission_v1(bigint) FROM PUBLIC,snake_runtime;
GRANT EXECUTE ON FUNCTION snake_lab.read_ranked_admission_v1(bigint) TO snake_runtime;

COMMIT;
