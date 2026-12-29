-- Клиент может заказывать как для себя, так и от имени нескольких компаний.
CREATE TABLE shop.organization (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE vault.company_details (
  organization_id uuid PRIMARY KEY REFERENCES shop.organization,
  legal_name text NOT NULL, tax_number text, billing_address text
);
CREATE TABLE shop.company_contact (
  organization_id uuid REFERENCES shop.organization,
  customer_id uuid REFERENCES shop.customer,
  PRIMARY KEY (organization_id,customer_id)
);
ALTER TABLE shop.inquiry ADD COLUMN organization_id uuid REFERENCES shop.organization;
ALTER TABLE shop.orders
  ADD COLUMN organization_id uuid REFERENCES shop.organization,
  ADD COLUMN channel shop.code NOT NULL DEFAULT 'storefront',
  ADD COLUMN inquiry_id uuid REFERENCES shop.inquiry,
  ADD COLUMN cancellation_reason shop.code;
CREATE INDEX company_orders ON shop.orders(organization_id,created_at) WHERE organization_id IS NOT NULL;
CREATE TABLE inventory.work_order (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id uuid NOT NULL REFERENCES inventory.location,
  variant_id uuid NOT NULL REFERENCES shop.variant,
  line_id uuid, FOREIGN KEY (line_id,variant_id) REFERENCES shop.order_line(id,variant_id),
  quantity integer NOT NULL CHECK (quantity > 0),
  status text NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','started','ready','cancelled')),
  due_at timestamptz, finished_at timestamptz
);
CREATE TRIGGER sync_work AFTER INSERT OR UPDATE ON inventory.work_order
  FOR EACH ROW EXECUTE FUNCTION integration.record_change('work_order');

-- Два движения фиксируются атомарно. Повторный идентификатор не создаст вторую отправку.
CREATE TABLE inventory.transfer (
  id uuid PRIMARY KEY,
  source_id uuid NOT NULL REFERENCES inventory.location,
  target_id uuid NOT NULL REFERENCES inventory.location,
  CHECK (target_id <> source_id),
  variant_id uuid NOT NULL REFERENCES shop.variant,
  quantity integer NOT NULL CHECK (quantity > 0),
  staff_id uuid REFERENCES shop.staff,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE inventory.movement ADD COLUMN transfer_id uuid REFERENCES inventory.transfer;
CREATE UNIQUE INDEX transfer_legs ON inventory.movement(transfer_id,action) WHERE transfer_id IS NOT NULL;
CREATE FUNCTION inventory.post_transfer() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Встречные перемещения захватывают места хранения в одинаковом порядке.
  PERFORM id FROM inventory.location WHERE id IN (NEW.source_id,NEW.target_id)
    AND active ORDER BY id FOR NO KEY UPDATE;
  IF (SELECT count(*) FROM inventory.location WHERE id IN (NEW.source_id,NEW.target_id) AND active) <> 2 THEN
    RAISE EXCEPTION 'location disabled';
  END IF;
  INSERT INTO inventory.movement(operation_key,location_id,variant_id,action,quantity,transfer_id,staff_id)
  VALUES ('out:'||NEW.id,NEW.source_id,NEW.variant_id,'write_off',NEW.quantity,NEW.id,NEW.staff_id),
         ('in:'||NEW.id,NEW.target_id,NEW.variant_id,'receive',NEW.quantity,NEW.id,NEW.staff_id);
  RETURN NULL;
END $$;
CREATE TRIGGER post_transfer AFTER INSERT ON inventory.transfer
  FOR EACH ROW EXECUTE FUNCTION inventory.post_transfer();
CREATE TRIGGER transfer_history BEFORE UPDATE OR DELETE ON inventory.transfer
  FOR EACH ROW EXECUTE FUNCTION shop.reject_change();

-- Снимаем устаревшие напоминания. Отправитель повторно проверяет статус перед отправкой.
CREATE FUNCTION shop.stop_reminders() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' AND NEW.cart_id IS NOT NULL THEN
    UPDATE shop.cart SET closed_at=now(), reminder_at=NULL WHERE id=NEW.cart_id;
    UPDATE shop.notification SET cancelled_at=now()
      WHERE cart_id=NEW.cart_id AND kind='cart_reminder' AND sent_at IS NULL AND cancelled_at IS NULL;
  END IF;
  IF NEW.status<>'new' OR NEW.accepted_at IS NOT NULL THEN
    UPDATE shop.notification SET cancelled_at=now()
      WHERE order_id=NEW.id AND kind IN ('unclaimed','escalation')
        AND sent_at IS NULL AND cancelled_at IS NULL;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER stop_reminders AFTER INSERT OR UPDATE OF status,accepted_at ON shop.orders
  FOR EACH ROW EXECUTE FUNCTION shop.stop_reminders();
