CREATE OR REPLACE VIEW storefront.cards WITH (security_barrier=true) AS
SELECT o.*,p.description,p.attributes->'specs' AS specs,
  v.attributes->>'upholstery' AS upholstery, v.attributes->>'colour' AS colour,
  c.title AS category, v.sku,
  (SELECT coalesce(jsonb_agg(jsonb_build_object('id',m.id,'alt',m.alt,'variant',pv.code)
    ORDER BY m.position,m.id),'[]'::jsonb)
   FROM shop.media m JOIN shop.photo_data d ON d.media_id=m.id
   LEFT JOIN shop.variant pv ON pv.id=m.photo_variant_id
   WHERE m.kind='image' AND m.product_id=p.id AND (pv.id IS NULL OR pv.active)) AS photos, v.attributes->>'swatch' AS swatch
FROM storefront.offers o JOIN shop.product p ON p.code=o.product_code
JOIN shop.variant v ON v.code=o.variant_code LEFT JOIN shop.category c ON c.id=p.category_id;
