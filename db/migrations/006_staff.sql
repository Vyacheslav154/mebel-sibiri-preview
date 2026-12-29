CREATE SCHEMA backoffice;
REVOKE ALL ON SCHEMA backoffice FROM PUBLIC;
INSERT INTO shop.role_permission(role_code,permission) VALUES
  ('director','catalog_read'),('director','catalog_edit'),('director','price_edit'),('director','audit_read'),
  ('editor','catalog_read'),('editor','catalog_edit'),
  ('pricing','catalog_read'),('pricing','price_edit');

-- Отдельная проекция исключает покупателей. Объединение прав при нескольких ролях.
CREATE VIEW backoffice.staff WITH (security_barrier=true) AS
SELECT s.id,a.login_key,a.password_hash,a.mfa_secret_encrypted,
  array_agg(DISTINCT r.role_code::text) AS roles,
  array_agg(DISTINCT p.permission::text) AS permissions
FROM shop.staff s JOIN vault.account a ON s.account_id=a.id
JOIN shop.staff_role r ON s.id=r.staff_id
JOIN shop.role_permission p ON p.role_code=r.role_code
WHERE s.active AND a.disabled_at IS NULL AND a.mfa_secret_encrypted IS NOT NULL
GROUP BY s.id,a.id;

CREATE TABLE backoffice.factor_use (
  staff_id uuid PRIMARY KEY REFERENCES shop.staff,
  last_counter bigint NOT NULL
);
CREATE VIEW backoffice.events AS
SELECT a.id,a.staff_id, a.happened_at,a.action,a.entity_id,a.old_values,a.new_values,
       u.login_key, coalesce(p.title, vp.title, c.title) AS title
FROM shop.audit a JOIN shop.staff s ON s.id=a.staff_id JOIN vault.account u ON u.id=s.account_id
LEFT JOIN shop.product p ON p.id=a.entity_id
LEFT JOIN shop.variant v ON v.id=a.entity_id LEFT JOIN shop.product vp ON vp.id=v.product_id
LEFT JOIN shop.category c ON c.id=a.entity_id
WHERE a.action IN ('login','logout','price_change','edit_product','create_product','create_category','add_variant');

-- Запись событий запускается триггером без выдачи приложению доступа к обмену и заказам.
REVOKE EXECUTE ON FUNCTION integration.record_change() FROM PUBLIC;
ALTER FUNCTION integration.record_change() SET search_path = pg_catalog;
ALTER FUNCTION integration.record_change() SECURITY DEFINER;
