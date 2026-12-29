-- Публичному серверу доступно только представление storefront.offers.
CREATE SCHEMA shop;
CREATE SCHEMA vault;
CREATE SCHEMA inventory;
CREATE SCHEMA integration;
CREATE SCHEMA storefront;
REVOKE ALL ON SCHEMA shop, vault, inventory, integration, storefront FROM PUBLIC;

CREATE DOMAIN shop.code AS text CHECK (VALUE ~ '^[a-z0-9][a-z0-9_-]{0,79}$');
CREATE DOMAIN shop.kopecks AS bigint CHECK (VALUE BETWEEN 0 AND 9007199254740991);
CREATE DOMAIN shop.properties AS jsonb CHECK (jsonb_typeof(VALUE) = 'object');
CREATE TYPE shop.visibility AS ENUM ('draft','published','hidden');

CREATE TABLE shop.category (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code shop.code UNIQUE NOT NULL,
  title text NOT NULL,
  parent_id uuid REFERENCES shop.category,
  CHECK (id <> parent_id)
);
CREATE TABLE shop.collection (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code shop.code UNIQUE NOT NULL,
  title text NOT NULL
);
CREATE TABLE shop.product (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code shop.code UNIQUE NOT NULL,
  kind text NOT NULL DEFAULT 'furniture' CHECK (kind IN ('furniture','sample_kit','bundle')),
  category_id uuid REFERENCES shop.category,
  title text NOT NULL CHECK (btrim(title) <> ''),
  description text NOT NULL DEFAULT '',
  attributes shop.properties NOT NULL DEFAULT '{}',
  seo_title text, seo_description text,
  visibility shop.visibility NOT NULL DEFAULT 'draft',
  publish_at timestamptz, deleted_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX product_category ON shop.product(category_id) WHERE deleted_at IS NULL;
CREATE INDEX product_search ON shop.product USING gin(to_tsvector('russian', title || ' ' || description));
CREATE INDEX product_attributes ON shop.product USING gin(attributes);
CREATE TABLE shop.collection_item (
  collection_id uuid REFERENCES shop.collection,
  product_id uuid REFERENCES shop.product,
  PRIMARY KEY (collection_id, product_id)
);
CREATE TABLE shop.fabric (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code shop.code UNIQUE NOT NULL,
  title text NOT NULL, colour text NOT NULL, swatch_key text
);
CREATE TABLE shop.variant (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code shop.code UNIQUE NOT NULL,
  product_id uuid NOT NULL REFERENCES shop.product,
  sku text UNIQUE CHECK (btrim(sku) <> ''),
  label text NOT NULL DEFAULT '',
  fabric_id uuid REFERENCES shop.fabric,
  attributes shop.properties NOT NULL DEFAULT '{}',
  fulfillment text NOT NULL DEFAULT 'inquiry' CHECK (fulfillment IN ('stock','made_to_order','inquiry')),
  price_kopecks shop.kopecks CHECK (price_kopecks > 0),
  active boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, id)
);
CREATE INDEX variant_price ON shop.variant(price_kopecks) WHERE active;
-- Не допускаем перепривязки истории заказов и внешних ключей при редактировании карточки.
CREATE FUNCTION shop.edit_catalog() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.code) IS DISTINCT FROM (OLD.id, OLD.code) THEN
    RAISE EXCEPTION 'immutable catalog key';
  END IF;
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER product_edit BEFORE UPDATE ON shop.product
  FOR EACH ROW EXECUTE FUNCTION shop.edit_catalog();
CREATE TRIGGER variant_edit BEFORE UPDATE ON shop.variant
  FOR EACH ROW EXECUTE FUNCTION shop.edit_catalog();
CREATE FUNCTION shop.reject_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'immutable record in %', TG_TABLE_NAME;
END $$;
CREATE TRIGGER variant_model BEFORE UPDATE OF product_id ON shop.variant
  FOR EACH ROW WHEN (OLD.product_id <> NEW.product_id) EXECUTE FUNCTION shop.reject_change();

CREATE TABLE shop.bundle_item (
  bundle_id uuid REFERENCES shop.variant,
  component_id uuid REFERENCES shop.variant,
  quantity integer NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (bundle_id, component_id),
  CHECK (bundle_id <> component_id)
);
CREATE TABLE shop.sample_fabric (
  kit_id uuid REFERENCES shop.variant,
  fabric_id uuid REFERENCES shop.fabric,
  PRIMARY KEY (kit_id, fabric_id)
);
CREATE TABLE shop.content (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code shop.code UNIQUE NOT NULL,
  kind text NOT NULL CHECK (kind IN ('page','banner','project','faq','legal','landing')),
  title text NOT NULL, body text NOT NULL DEFAULT '',
  product_id uuid REFERENCES shop.product,
  seo_title text, seo_description text,
  visibility shop.visibility NOT NULL DEFAULT 'draft',
  publish_at timestamptz, expires_at timestamptz, deleted_at timestamptz,
  CHECK (expires_at > publish_at)
);
CREATE TABLE shop.media (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid REFERENCES shop.product, variant_id uuid REFERENCES shop.variant,
  content_id uuid REFERENCES shop.content, category_id uuid REFERENCES shop.category,
  CHECK (num_nonnulls(product_id,variant_id,content_id,category_id) = 1),
  object_key text NOT NULL, poster_key text, alt text NOT NULL DEFAULT '',
  position integer NOT NULL DEFAULT 0,
  kind text NOT NULL CHECK (kind IN ('image','video','model'))
);
CREATE TABLE shop.review (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES shop.product,
  variant_id uuid,
  FOREIGN KEY (product_id,variant_id) REFERENCES shop.variant(product_id,id),
  source text NOT NULL, source_key text, UNIQUE (source,source_key),
  rating smallint CHECK (rating BETWEEN 1 AND 5),
  body text NOT NULL, published_at timestamptz
);

CREATE VIEW storefront.offers WITH (security_barrier = true) AS
SELECT p.code AS product_code, p.title, v.code AS variant_code, v.label, v.price_kopecks
FROM shop.variant v JOIN shop.product p ON p.id = v.product_id
WHERE p.deleted_at IS NULL AND p.visibility = 'published'
  AND (p.publish_at IS NULL OR p.publish_at <= now()) AND v.active;
