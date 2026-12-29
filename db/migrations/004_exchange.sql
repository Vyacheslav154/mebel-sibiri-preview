-- Настройки обмена отделены от карточек. Секреты подключений хранятся вне базы.
CREATE TABLE integration.system (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code shop.code UNIQUE NOT NULL,
  kind text NOT NULL CHECK (kind IN ('crm','warehouse','marketplace','payment','production','accounting')),
  enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE integration.rule (
  system_id uuid REFERENCES integration.system,
  entity shop.code, field shop.code,
  direction text NOT NULL DEFAULT 'off' CHECK (direction IN ('off','pull','push','both')),
  priority text NOT NULL DEFAULT 'manual' CHECK (priority IN ('shop','external','manual')),
  PRIMARY KEY (system_id,entity,field)
);
CREATE TABLE integration.link (
  system_id uuid NOT NULL REFERENCES integration.system,
  external_key text NOT NULL CHECK (btrim(external_key) <> ''),
  external_version text,
  product_id uuid REFERENCES shop.product, variant_id uuid REFERENCES shop.variant,
  location_id uuid REFERENCES inventory.location, order_id uuid REFERENCES shop.orders,
  customer_id uuid REFERENCES shop.customer, inquiry_id uuid REFERENCES shop.inquiry,
  CHECK (num_nonnulls(product_id,variant_id,location_id,order_id,customer_id,inquiry_id)=1),
  entity text GENERATED ALWAYS AS (CASE
    WHEN product_id IS NOT NULL THEN 'product' WHEN variant_id IS NOT NULL THEN 'variant'
    WHEN location_id IS NOT NULL THEN 'location' WHEN order_id IS NOT NULL THEN 'order'
    WHEN customer_id IS NOT NULL THEN 'customer' ELSE 'inquiry' END) STORED,
  PRIMARY KEY (system_id,entity,external_key),
  UNIQUE (system_id,product_id), UNIQUE (system_id,variant_id), UNIQUE (system_id,location_id),
  UNIQUE (system_id,order_id), UNIQUE (system_id,customer_id), UNIQUE (system_id,inquiry_id)
);
CREATE TABLE integration.inbox (
  system_id uuid REFERENCES integration.system,
  event_key text, received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz, error_code shop.code,
  PRIMARY KEY (system_id,event_key)
);
-- Одно событие может потребоваться сразу нескольким получателям.
CREATE TABLE integration.outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entity shop.code NOT NULL, entity_id uuid NOT NULL,
  action shop.code NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE integration.delivery (
  event_id bigint REFERENCES integration.outbox,
  system_id uuid REFERENCES integration.system,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz, error_code shop.code,
  PRIMARY KEY (event_id,system_id)
);
CREATE INDEX delivery_due ON integration.delivery(next_attempt_at) WHERE delivered_at IS NULL;
CREATE FUNCTION integration.record_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  event_id bigint;
  actor uuid := nullif(current_setting('shop.actor_id',true),'')::uuid;
BEGIN
  INSERT INTO integration.outbox(entity,entity_id,action)
  VALUES (TG_ARGV[0],NEW.id,lower(TG_OP)) RETURNING id INTO event_id;
  INSERT INTO integration.delivery(event_id,system_id)
  SELECT event_id,s.id FROM integration.system s
  WHERE s.enabled AND EXISTS (SELECT 1 FROM integration.rule r
    WHERE r.system_id=s.id AND r.entity=TG_ARGV[0] AND r.direction IN ('push','both'));
  IF TG_ARGV[0]='order' THEN
    IF TG_OP='INSERT' OR OLD.status<>NEW.status THEN
      INSERT INTO shop.order_history(order_id,actor_id,previous,status)
        VALUES(NEW.id,actor,OLD.status,NEW.status);
    END IF;
  ELSIF TG_ARGV[0]='variant' AND TG_OP='UPDATE' THEN
    IF OLD.price_kopecks IS DISTINCT FROM NEW.price_kopecks THEN
      INSERT INTO shop.audit(staff_id,action,entity_id,old_values,new_values)
        VALUES(actor,'price_change',NEW.id,jsonb_build_object('kopecks',OLD.price_kopecks),
               jsonb_build_object('kopecks',NEW.price_kopecks));
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER sync_orders AFTER INSERT OR UPDATE ON shop.orders
  FOR EACH ROW EXECUTE FUNCTION integration.record_change('order');
CREATE TRIGGER sync_products AFTER INSERT OR UPDATE ON shop.product
  FOR EACH ROW EXECUTE FUNCTION integration.record_change('product');
CREATE TRIGGER sync_variants AFTER INSERT OR UPDATE ON shop.variant
  FOR EACH ROW EXECUTE FUNCTION integration.record_change('variant');
CREATE TRIGGER sync_stock AFTER INSERT ON inventory.movement
  FOR EACH ROW EXECUTE FUNCTION integration.record_change('movement');
CREATE TRIGGER sync_payments AFTER INSERT OR UPDATE ON shop.payment
  FOR EACH ROW EXECUTE FUNCTION integration.record_change('payment');
CREATE TRIGGER sync_inquiries AFTER INSERT OR UPDATE ON shop.inquiry
  FOR EACH ROW EXECUTE FUNCTION integration.record_change('inquiry');

CREATE TABLE integration.catalog_batch (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL REFERENCES shop.staff,
  approved_by uuid REFERENCES shop.staff,
  applied_at timestamptz CHECK (applied_at IS NULL OR approved_by IS NOT NULL)
);
CREATE TABLE integration.catalog_row (
  batch_id uuid REFERENCES integration.catalog_batch,
  row_number integer CHECK (row_number > 0),
  variant_code text, changes shop.properties NOT NULL, errors text[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (batch_id,row_number)
);
CREATE INDEX batch_duplicates ON integration.catalog_row(batch_id,variant_code);

CREATE TABLE shop.notification_rule (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event shop.code NOT NULL, recipient_role shop.code NOT NULL,
  channel text NOT NULL CHECK (channel IN ('email','telegram','max','panel')),
  delay_minutes integer NOT NULL DEFAULT 0 CHECK (delay_minutes >= 0),
  work_schedule shop.properties, enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE shop.notification (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), dedup_key text NOT NULL UNIQUE,
  rule_id uuid REFERENCES shop.notification_rule,
  order_id uuid REFERENCES shop.orders, inquiry_id uuid REFERENCES shop.inquiry,
  cart_id uuid REFERENCES shop.cart, variant_id uuid REFERENCES shop.variant,
  CHECK (num_nonnulls(order_id,inquiry_id,cart_id,variant_id)=1),
  customer_id uuid REFERENCES shop.customer, staff_id uuid REFERENCES shop.staff,
  CHECK (num_nonnulls(customer_id,staff_id)=1),
  kind shop.code NOT NULL, scheduled_at timestamptz NOT NULL,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  sent_at timestamptz, cancelled_at timestamptz
);
CREATE INDEX notification_due ON shop.notification(scheduled_at)
  WHERE sent_at IS NULL AND cancelled_at IS NULL;
CREATE UNIQUE INDEX one_cart_reminder ON shop.notification(cart_id) WHERE kind='cart_reminder';
