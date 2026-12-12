-- Dev only: a separate database for `npm test` (the test suite wipes it).
CREATE DATABASE IF NOT EXISTS dashtrack_test;
GRANT ALL ON dashtrack_test.* TO 'dashtrack'@'%';
