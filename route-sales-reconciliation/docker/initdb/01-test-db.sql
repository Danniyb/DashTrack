-- Dev only: a separate database for `npm test` (the test suite wipes it).
CREATE DATABASE IF NOT EXISTS route_sales_test;
GRANT ALL ON route_sales_test.* TO 'route_sales'@'%';
