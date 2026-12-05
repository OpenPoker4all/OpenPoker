-- Run with sqlite3 -readonly on an offline copy with the organizer schema.
-- Each row is an existing holding to reconcile. Do not infer ownership from a nickname.
WITH guests AS (
  SELECT id FROM users WHERE length(login)=18 AND lower(substr(login,1,6))='guest_'
    AND substr(login,15,1)='-' AND lower(substr(login,7,8)||substr(login,16,3)) NOT GLOB '*[^0-9a-f]*'
)
SELECT a.organizer_id, g.id AS user_id, 'wallet' AS holding, a.account_key AS reference, a.balance AS chips
FROM guests g JOIN organizer_chip_accounts a ON a.account_key='wallet:'||g.id WHERE a.balance>0
UNION ALL
SELECT t.organizer_id,g.id,'tournament ticket',t.id,t.price FROM guests g
JOIN organizer_chip_tickets t ON t.holder_id=g.id WHERE t.state IN ('issued','redeemed')
UNION ALL
SELECT t.organizer_id,g.id,'Spin ticket',t.id,t.price FROM guests g
JOIN organizer_chip_spin_tickets t ON t.holder_id=g.id WHERE t.state='issued';
