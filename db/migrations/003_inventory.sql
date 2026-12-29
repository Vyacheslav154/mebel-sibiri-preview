CREATE TABLE inventory.location (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code shop.code UNIQUE NOT NULL, title text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('warehouse','store','factory')),
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE inventory.balance (
  location_id uuid REFERENCES inventory.location,
  variant_id uuid REFERENCES shop.variant,
  on_hand integer NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
  reserved integer NOT NULL DEFAULT 0 CHECK (reserved BETWEEN 0 AND on_hand),
  available integer GENERATED ALWAYS AS (on_hand - reserved) STORED,
  PRIMARY KEY (location_id,variant_id)
);
CREATE INDEX available_by_variant ON inventory.balance(variant_id,location_id) WHERE available > 0;
CREATE TABLE inventory.allocation (
  line_id uuid REFERENCES shop.order_line,
  location_id uuid REFERENCES inventory.location,
  reserved integer NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  shipped integer NOT NULL DEFAULT 0 CHECK (shipped >= 0),
  expires_at timestamptz,
  PRIMARY KEY (line_id,location_id)
);
CREATE INDEX holds_due ON inventory.allocation(expires_at) WHERE reserved > 0;
CREATE TYPE inventory.action AS ENUM ('receive','write_off','reserve','release','ship');
CREATE TABLE inventory.movement (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_key text UNIQUE NOT NULL CHECK (length(operation_key) BETWEEN 1 AND 160),
  location_id uuid NOT NULL REFERENCES inventory.location,
  variant_id uuid NOT NULL REFERENCES shop.variant,
  line_id uuid,
  FOREIGN KEY (line_id,variant_id) REFERENCES shop.order_line(id,variant_id),
  action inventory.action NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  CHECK ((line_id IS NOT NULL) = (action IN ('reserve','release','ship'))),
  expires_at timestamptz, staff_id uuid REFERENCES shop.staff,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX movement_log ON inventory.movement(variant_id,location_id,created_at);
CREATE INDEX movement_line ON inventory.movement(line_id) WHERE line_id IS NOT NULL;
CREATE TRIGGER movement_history BEFORE UPDATE OR DELETE ON inventory.movement
  FOR EACH ROW EXECUTE FUNCTION shop.reject_change();

-- Единственная точка изменения остатков. AFTER INSERT не сработает для пропущенного дубля.
CREATE FUNCTION inventory.post_movement() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  stock_delta integer := 0;
  hold_delta integer := 0;
  limit_qty integer;
  state shop.order_status;
BEGIN
  CASE NEW.action
    WHEN 'receive' THEN stock_delta := NEW.quantity;
    WHEN 'write_off' THEN stock_delta := -NEW.quantity;
    WHEN 'reserve' THEN hold_delta := NEW.quantity;
    WHEN 'release' THEN hold_delta := -NEW.quantity;
    WHEN 'ship' THEN stock_delta := -NEW.quantity; hold_delta := -NEW.quantity;
  END CASE;

  IF NEW.line_id IS NOT NULL THEN
    -- Сериализуем распределение одной позиции между разными складами и отмену заказа.
    SELECT l.quantity, o.status INTO STRICT limit_qty, state
    FROM shop.order_line l JOIN shop.orders o ON o.id=l.order_id
    WHERE l.id=NEW.line_id FOR UPDATE OF o;
    IF state IN ('cancelled','completed','shipped') AND NEW.action <> 'release' THEN
      RAISE EXCEPTION 'order closed';
    END IF;
    INSERT INTO inventory.allocation(line_id,location_id)
    VALUES (NEW.line_id,NEW.location_id) ON CONFLICT DO NOTHING;
    UPDATE inventory.allocation
       SET reserved=reserved+hold_delta,
           shipped=shipped+CASE WHEN NEW.action='ship' THEN NEW.quantity ELSE 0 END,
           expires_at=CASE WHEN NEW.action='reserve' THEN NEW.expires_at ELSE expires_at END
     WHERE line_id=NEW.line_id AND location_id=NEW.location_id;
    IF (SELECT sum(reserved+shipped) FROM inventory.allocation WHERE line_id=NEW.line_id) > limit_qty THEN
      RAISE EXCEPTION 'order quantity exceeded';
    END IF;
  END IF;

  IF NEW.action='reserve' AND NOT EXISTS
    (SELECT 1 FROM inventory.location WHERE id=NEW.location_id AND active FOR SHARE) THEN
    RAISE EXCEPTION 'location disabled';
  END IF;
  INSERT INTO inventory.balance(location_id,variant_id)
  VALUES (NEW.location_id,NEW.variant_id) ON CONFLICT DO NOTHING;
  -- PostgreSQL повторно проверит условие после ожидания блокировки другой транзакции.
  UPDATE inventory.balance
     SET on_hand=on_hand+stock_delta, reserved=reserved+hold_delta
   WHERE location_id=NEW.location_id AND variant_id=NEW.variant_id
     AND available::bigint+stock_delta >= hold_delta;
  IF NOT FOUND THEN RAISE EXCEPTION 'insufficient stock'; END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER post_movement AFTER INSERT ON inventory.movement
  FOR EACH ROW EXECUTE FUNCTION inventory.post_movement();

CREATE FUNCTION inventory.order_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('cancelled','completed') THEN RAISE EXCEPTION 'order closed'; END IF;
  IF NEW.status='cancelled' THEN
    IF EXISTS (SELECT 1 FROM inventory.allocation a JOIN shop.order_line l ON l.id=a.line_id
               WHERE l.order_id=NEW.id AND a.shipped>0) THEN
      RAISE EXCEPTION 'return required after shipment';
    END IF;
    INSERT INTO inventory.movement(operation_key,location_id,variant_id,line_id,action,quantity)
    SELECT 'cancel:'||a.line_id||':'||a.location_id,a.location_id,l.variant_id,a.line_id,'release',a.reserved
    FROM inventory.allocation a JOIN shop.order_line l ON l.id=a.line_id
    WHERE l.order_id=NEW.id AND a.reserved>0 ORDER BY a.location_id,l.variant_id;
  ELSIF NEW.status IN ('shipped','completed') AND EXISTS (
    SELECT 1 FROM shop.order_line l LEFT JOIN inventory.allocation a ON a.line_id=l.id
    WHERE l.order_id=NEW.id GROUP BY l.id
    HAVING sum(a.reserved)>0 OR (l.fulfillment='stock' AND coalesce(sum(a.shipped),0)<>l.quantity)
  ) THEN
    RAISE EXCEPTION 'shipment incomplete';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER order_transition AFTER UPDATE OF status ON shop.orders
  FOR EACH ROW WHEN (NEW.status<>OLD.status) EXECUTE FUNCTION inventory.order_transition();
