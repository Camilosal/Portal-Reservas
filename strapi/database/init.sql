-- Create the reservas database (run as superuser on sostenibilidad_db)
-- PGPASSWORD='Pr@yectos123' psql -h localhost -U admin -d postgres -f init.sql

SELECT 'CREATE DATABASE reservas'
WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'reservas')\gexec

-- Enable extensions
\c reservas
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
