-- Идентификатор покупателя может существовать и без учётной записи.
CREATE TABLE shop.customer (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE vault.account (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  login_key text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  mfa_secret_encrypted bytea,
  verified_at timestamptz, disabled_at timestamptz
);
CREATE TABLE vault.contact (
  customer_id uuid PRIMARY KEY REFERENCES shop.customer,
  account_id uuid UNIQUE REFERENCES vault.account,
  full_name text, email text, phone text
);
CREATE TABLE shop.staff (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL UNIQUE REFERENCES vault.account,
  active boolean NOT NULL DEFAULT false
);
CREATE TABLE shop.staff_role (
  staff_id uuid REFERENCES shop.staff,
  role_code shop.code,
  PRIMARY KEY (staff_id,role_code)
);
CREATE TABLE shop.role_permission (
  role_code shop.code, permission shop.code,
  PRIMARY KEY (role_code,permission)
);
CREATE TABLE shop.audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  happened_at timestamptz NOT NULL DEFAULT now(),
  staff_id uuid REFERENCES shop.staff,
  action shop.code NOT NULL, entity_id uuid NOT NULL,
  old_values shop.properties, new_values shop.properties
);
CREATE TRIGGER audit_history BEFORE UPDATE OR DELETE ON shop.audit
  FOR EACH ROW EXECUTE FUNCTION shop.reject_change();
CREATE TABLE vault.consent (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES shop.customer,
  purpose text NOT NULL CHECK (purpose IN ('personal_data','marketing','restock','cart_reminder')),
  document_version text NOT NULL, document_digest text NOT NULL,
  given_at timestamptz NOT NULL DEFAULT now(), withdrawn_at timestamptz,
  CHECK (withdrawn_at >= given_at)
);
CREATE UNIQUE INDEX consent_current ON vault.consent(customer_id,purpose) WHERE withdrawn_at IS NULL;
CREATE TABLE shop.saved_product (
  customer_id uuid REFERENCES shop.customer,
  product_id uuid REFERENCES shop.product,
  list text CHECK (list IN ('wishlist','compare')),
  PRIMARY KEY (customer_id,product_id,list)
);
CREATE TABLE shop.restock_request (
  customer_id uuid REFERENCES shop.customer,
  variant_id uuid REFERENCES shop.variant,
  requested_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz, cancelled_at timestamptz,
  PRIMARY KEY (customer_id,variant_id,requested_at)
);
CREATE UNIQUE INDEX restock_pending ON shop.restock_request(variant_id,customer_id)
  WHERE sent_at IS NULL AND cancelled_at IS NULL;
CREATE TABLE shop.promotion (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  promo_code text UNIQUE, product_id uuid REFERENCES shop.product,
  CHECK (promo_code IS NOT NULL OR product_id IS NOT NULL),
  percent_off numeric(5,2) CHECK (percent_off > 0 AND percent_off <= 100),
  amount_off shop.kopecks CHECK (amount_off > 0),
  CHECK (num_nonnulls(percent_off,amount_off) = 1),
  starts_at timestamptz NOT NULL, ends_at timestamptz CHECK (ends_at > starts_at),
  active boolean NOT NULL DEFAULT false
);
CREATE TABLE shop.cart (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid REFERENCES shop.customer,
  promotion_id uuid REFERENCES shop.promotion,
  updated_at timestamptz NOT NULL DEFAULT now(),
  reminder_at timestamptz, reminded_at timestamptz, closed_at timestamptz
);
CREATE TABLE shop.cart_item (
  cart_id uuid REFERENCES shop.cart ON DELETE CASCADE,
  variant_id uuid REFERENCES shop.variant,
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 999),
  PRIMARY KEY (cart_id,variant_id)
);

CREATE TYPE shop.order_status AS ENUM ('new','accepted','in_production','ready','shipped','completed','cancelled');
CREATE TABLE shop.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  request_id uuid NOT NULL UNIQUE,
  customer_id uuid REFERENCES shop.customer,
  cart_id uuid UNIQUE REFERENCES shop.cart,
  created_at timestamptz NOT NULL DEFAULT now(),
  status shop.order_status NOT NULL DEFAULT 'new',
  assigned_to uuid REFERENCES shop.staff,
  accepted_at timestamptz,
  delivery_method shop.code, payment_method shop.code,
  currency text NOT NULL DEFAULT 'RUB' CHECK (currency = 'RUB'),
  goods_kopecks shop.kopecks NOT NULL,
  promotion_id uuid REFERENCES shop.promotion,
  discount_kopecks shop.kopecks NOT NULL DEFAULT 0 CHECK (discount_kopecks <= goods_kopecks),
  -- NULL означает, что доставку ещё нужно рассчитать.
  delivery_kopecks shop.kopecks,
  total_kopecks shop.kopecks GENERATED ALWAYS AS
    (goods_kopecks - discount_kopecks + delivery_kopecks) STORED
);
CREATE INDEX customer_orders ON shop.orders(customer_id, created_at DESC);
CREATE INDEX new_orders ON shop.orders(created_at) WHERE status = 'new';
CREATE TABLE vault.order_contact (
  order_id uuid PRIMARY KEY REFERENCES shop.orders,
  recipient text NOT NULL, phone text, email text, delivery_address text,
  CHECK (phone IS NOT NULL OR email IS NOT NULL)
);
CREATE TABLE shop.order_line (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES shop.orders,
  variant_id uuid NOT NULL REFERENCES shop.variant,
  UNIQUE (order_id,variant_id), UNIQUE (id,variant_id),
  product_title text NOT NULL, variant_label text NOT NULL,
  sku text, specification shop.properties NOT NULL,
  fulfillment text NOT NULL CHECK (fulfillment IN ('stock','made_to_order')),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 999),
  unit_kopecks shop.kopecks NOT NULL CHECK (unit_kopecks > 0),
  amount_kopecks shop.kopecks GENERATED ALWAYS AS (quantity * unit_kopecks) STORED
);
CREATE TRIGGER line_history BEFORE UPDATE OR DELETE ON shop.order_line
  FOR EACH ROW EXECUTE FUNCTION shop.reject_change();

CREATE FUNCTION shop.check_goods_total() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target uuid;
BEGIN
  IF TG_TABLE_NAME = 'orders' THEN target := NEW.id; ELSE target := NEW.order_id; END IF;
  IF (SELECT goods_kopecks FROM shop.orders WHERE id=target) IS DISTINCT FROM
     (SELECT sum(amount_kopecks) FROM shop.order_line WHERE order_id=target) THEN
    RAISE EXCEPTION 'order total does not match lines';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER verify_order AFTER INSERT OR UPDATE OF goods_kopecks ON shop.orders
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION shop.check_goods_total();
CREATE CONSTRAINT TRIGGER verify_lines AFTER INSERT ON shop.order_line
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION shop.check_goods_total();

CREATE TABLE shop.order_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES shop.orders,
  happened_at timestamptz NOT NULL DEFAULT now(), actor_id uuid REFERENCES shop.staff,
  previous shop.order_status, status shop.order_status NOT NULL
);
CREATE INDEX order_timeline ON shop.order_history(order_id,id);
CREATE TRIGGER status_history BEFORE UPDATE OR DELETE ON shop.order_history
  FOR EACH ROW EXECUTE FUNCTION shop.reject_change();
CREATE TABLE shop.payment (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES shop.orders,
  provider shop.code NOT NULL, provider_key text NOT NULL, UNIQUE(provider,provider_key),
  amount_kopecks shop.kopecks NOT NULL CHECK (amount_kopecks > 0),
  status text NOT NULL CHECK (status IN ('pending','paid','failed','refunded','cancelled')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX payment_order ON shop.payment(order_id);
CREATE TABLE shop.inquiry (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL REFERENCES shop.customer,
  kind text NOT NULL CHECK (kind IN ('callback','custom','business','chat','designer')),
  assigned_to uuid REFERENCES shop.staff,
  created_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz
);
CREATE TABLE vault.inquiry_message (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inquiry_id uuid NOT NULL REFERENCES shop.inquiry,
  body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE shop.daily_metric (
  day date, event shop.code, resource text, channel shop.code,
  count bigint NOT NULL CHECK (count >= 0),
  PRIMARY KEY (day,event,resource,channel)
);
