-- 180_ipswich_barry_card.sql — the card says Anthony Barry is about to become
-- Ipswich's manager; the talks ended (Suffolk News, 24 Dec 2026). Data only.
-- NOT applied when written (25 Dec 2026).
UPDATE public.team_insider_items SET title = 'Ipswich nearly hired England''s assistant manager this week.',
       body = 'Anthony Barry, Thomas Tuchel''s assistant with England, was close to taking over from Gary O''Neil. Suffolk News reported on 24 December that the talks had ended, so the search goes on.',
       source_url = 'https://www.suffolknews.co.uk/ipswich/sport/report-town-s-manager-hunt-goes-on-after-barry-talks-end-9497135/'
 WHERE team_id = 'ipswich' AND title = 'England''s assistant manager is set to become Ipswich''s new manager.';
