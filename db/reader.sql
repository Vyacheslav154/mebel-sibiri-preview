-- psql -v reader=shop_reader -f db/reader.sql
\set ON_ERROR_STOP on
BEGIN;
REVOKE ALL ON DATABASE :"DBNAME" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"DBNAME" TO :"reader";
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA storefront TO :"reader";
GRANT SELECT ON storefront.offers TO :"reader";
GRANT SELECT ON storefront.photos,storefront.cards TO :"reader";
COMMIT;
