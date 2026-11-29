ALTER TABLE connect_branches ADD COLUMN IF NOT EXISTS destination_phone text;

-- Confirmed WhatsApp destinations for direct units and Cambuí.
-- The Cambuí number was supplied as 35 8885-0459; the Brazil country code is added.
UPDATE connect_branches SET destination_phone=COALESCE(destination_phone,CASE id
  WHEN 'braganca' THEN '5511914622444'
  WHEN 'joanopolis' THEN '5511999903346'
  WHEN 'cambui' THEN '553588850459'
  ELSE NULL END)
WHERE id IN ('braganca','joanopolis','cambui');
