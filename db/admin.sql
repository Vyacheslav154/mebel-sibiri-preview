-- В выделенной базе под владельцем. Отдельная роль приложения без членства в других ролях.
\set ON_ERROR_STOP on
BEGIN;
GRANT CONNECT ON DATABASE :"DBNAME" TO :"admin_role";
GRANT USAGE ON SCHEMA shop,backoffice TO :"admin_role";
GRANT SELECT ON backoffice.staff,backoffice.events,shop.product,shop.variant,shop.category TO :"admin_role";
GRANT SELECT,INSERT,UPDATE(last_counter) ON backoffice.factor_use TO :"admin_role";
GRANT INSERT(staff_id,action,entity_id) ON shop.audit TO :"admin_role";
GRANT INSERT(code,title) ON shop.category TO :"admin_role";
GRANT INSERT(code,title,description,category_id),UPDATE(title,description,visibility,category_id)
  ON shop.product TO :"admin_role";
GRANT INSERT(product_id,code,label,active),UPDATE(sku,label,price_kopecks,active) ON shop.variant TO :"admin_role";
GRANT SELECT, INSERT, DELETE, UPDATE(alt,position,photo_variant_id) ON shop.media TO :"admin_role";
GRANT SELECT,INSERT ON shop.photo_data TO :"admin_role";
GRANT UPDATE(attributes) ON shop.product,shop.variant TO :"admin_role";
COMMIT;
