-- Галерея принадлежит модели. Снимок можно дополнительно привязать к её исполнению.
ALTER TABLE shop.media ADD COLUMN photo_variant_id uuid,
  ADD FOREIGN KEY (product_id,photo_variant_id) REFERENCES shop.variant(product_id,id),
  ADD CHECK (photo_variant_id IS NULL OR (product_id IS NOT NULL AND kind='image'));
CREATE INDEX media_order ON shop.media(product_id,position,id) WHERE kind='image';

-- В первой версии сжатые файлы и миниатюры входят в резервную копию PostgreSQL.
-- Внешний ключ объекта позволит позже вынести хранение отдельно от записей галереи.
CREATE TABLE shop.photo_data (
  media_id uuid PRIMARY KEY REFERENCES shop.media ON DELETE CASCADE,
  original_webp bytea NOT NULL CHECK(octet_length(original_webp) BETWEEN 1 AND 5242880),
  thumb_webp bytea NOT NULL CHECK(octet_length(thumb_webp) BETWEEN 1 AND 524288),
  width integer NOT NULL CHECK(width BETWEEN 1 AND 2048),
  height integer NOT NULL CHECK(height BETWEEN 1 AND 2048)
);

CREATE VIEW storefront.cards WITH (security_barrier=true) AS
SELECT o.*,p.description,p.attributes->'specs' AS specs,
  v.attributes->>'upholstery' AS upholstery, v.attributes->>'colour' AS colour,
  c.title AS category, v.sku,
  (SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'alt',m.alt,'variant',pv.code)
    ORDER BY m.position,m.id),'[]'::jsonb)
   FROM shop.media m JOIN shop.photo_data d ON d.media_id=m.id
   LEFT JOIN shop.variant pv ON pv.id=m.photo_variant_id
   WHERE m.kind='image' AND m.product_id=p.id AND (pv.id IS NULL OR pv.active)) AS photos
FROM storefront.offers o JOIN shop.product p ON p.code=o.product_code
JOIN shop.variant v ON v.code=o.variant_code LEFT JOIN shop.category c ON c.id=p.category_id;

CREATE VIEW storefront.photos WITH (security_barrier=true) AS
SELECT m.id,d.thumb_webp,d.original_webp FROM shop.media m
JOIN shop.photo_data d ON d.media_id=m.id JOIN shop.product p ON m.product_id=p.id
WHERE m.kind='image' AND EXISTS (
  SELECT 1 FROM storefront.offers o JOIN shop.variant v ON v.code=o.variant_code
  WHERE o.product_code=p.code AND (m.photo_variant_id IS NULL OR m.photo_variant_id=v.id)
);
