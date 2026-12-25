-- 179_hunt_2026_12_25_facts.sql — wrong facts on screen, corrected by hand
-- (bug hunt 2026-12-25). Data only; every statement can be run again.
BEGIN;

-- Gary O'Neil was sacked on 20 Dec 2026 (ESPN, EADT); Sone Aluko is caretaker.
UPDATE public.teams SET manager_name = 'Sone Aluko', manager_photo_url = NULL,
       manager_started_on = '2026-12-20', manager_verified_at = now()
 WHERE id = 'ipswich' AND manager_name = 'Gary O''Neil';
UPDATE public.team_pages SET updated_at = now(), content = jsonb_set(content, '{cards,manager}',
         (content->'cards'->'manager') || jsonb_build_object('name', 'Sone Aluko', 'photo_url', NULL,
           'summary', 'Sone Aluko is in charge for now. Ipswich sacked Gary O''Neil on 20 December and are looking for a permanent manager.',
           'question', 'Who do you want Ipswich to bring in?'))
 WHERE team_id = 'ipswich' AND content->'cards'->'manager'->>'name' = 'Gary O''Neil';

-- Palace announced Thomas Frank on 16 Nov, not 11 Nov.
UPDATE public.teams SET manager_started_on = '2026-11-16'
 WHERE id = 'crystal_palace' AND manager_name = 'Thomas Frank' AND manager_started_on = '2026-11-11';

-- Arsenal are the champions (basics.last_title "2025-26, last season").
UPDATE public.team_pages SET updated_at = now(), content = jsonb_set(content, '{cards,manager}',
         (content->'cards'->'manager') || jsonb_build_object(
           'summary', 'Mikel Arteta took over in December 2019 and won the league with Arsenal last season. He has the squad playing with intensity and real belief.',
           'question', 'Arteta''s been there since 2019. Do you think he can win the league two years running?'))
 WHERE team_id = 'arsenal' AND content->'cards'->'manager'->>'question' LIKE '%finally gets them the title%';

-- Fulham's Joshua King is 19 (born 3 Jan 2007), not the older namesake.
UPDATE public.player_cards SET age = 19, summary = replace(summary, 'King, 34,', 'King, 19,')
 WHERE api_player_id = 389315 AND age = 34;
UPDATE public.team_pages SET updated_at = now(),
       content = replace(content::text, ' and is one of the more experienced heads in the squad.', '.')::jsonb
 WHERE team_id = 'fulham' AND content::text LIKE '%is one of the more experienced heads in the squad.%';

-- "Things he doesn't know": true for the league, or not true at all.
UPDATE public.team_insider_items SET title = 'Arsenal have not lost a home league game all season.',
       body = replace(body, 'No visiting side has taken three points there all season', 'No visiting side has taken three league points there all season')
 WHERE title = 'Arsenal have not lost a home game all season.';
UPDATE public.team_insider_items SET body = replace(body, 'home defeat at Goodison', 'home defeat at Hill Dickinson Stadium')
 WHERE id = 'e5f3bbed-0aaa-4805-807c-9eaab92a91b3';
UPDATE public.team_insider_items SET title = 'Ipswich won the First Division in 1962, in their first season in it.',
       body = 'Promoted to the top flight for the first time in 1961, Ipswich finished as champions a year later under Alf Ramsey. Ramsey went on to manage England and win the 1966 World Cup.'
 WHERE id = 'f61954b2-0129-4c07-9298-4b3721b1b963';
UPDATE public.team_insider_items SET body = replace(body, ' It was the furthest any English league club had been from its own city while still nominally the home side.', '')
 WHERE id = '6f1135d4-52ac-4cfc-997e-af44e43d5130';

-- Form lines whose count did not match the letters beside them.
UPDATE public.team_pages p SET updated_at = now(), content = jsonb_set(content, '{cards,form,form_summary}', to_jsonb(v.new))
  FROM (VALUES
    ('liverpool',    'Three wins from the last five%',  'Up and down lately, and the heavy loss to Chelsea is still a bit of a sore point for [his name].'),
    ('nottm_forest', 'One win, three draws%',           'Too many draws for [his name], who knows Forest should be picking up more points with this squad.'),
    ('sunderland',   'Three draws and a win in four%',  'Picking up points again after a couple of defeats, and [his name] can breathe a little.'),
    ('hull',         'Three wins in the last four%',    'A good few weeks for [his name], and the idea that Hull might genuinely be a top-half team is starting to feel real.'),
    ('brighton',     'Four points from the last two%',  'Back-to-back wins have [his name] feeling optimistic, especially after a wobble in the middle of the month.'),
    ('bournemouth',  'Three defeats in five%',          'A rough patch has [his name] biting his nails, and the heavy defeat to Arsenal did not help.')
  ) AS v(team_id, old, new)
 WHERE p.team_id = v.team_id AND p.content->'cards'->'form'->>'form_summary' LIKE v.old;

COMMIT;
