CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('driver','operator'))
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS vehicles (
  id INTEGER PRIMARY KEY,
  model TEXT NOT NULL,
  plate TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL CHECK (category IN ('economy','comfort','crossover')),
  location TEXT NOT NULL,
  rate INTEGER NOT NULL CHECK (rate BETWEEN 1 AND 100000),
  maintenance INTEGER NOT NULL DEFAULT 0 CHECK (maintenance IN (0,1))
);
CREATE TABLE IF NOT EXISTS rentals (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  vehicle_id INTEGER NOT NULL REFERENCES vehicles(id),
  status TEXT NOT NULL CHECK (status IN ('reserved','active','finished','cancelled','expired')),
  rate INTEGER NOT NULL CHECK (rate BETWEEN 1 AND 100000),
  reserved_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL CHECK (expires_at > reserved_at),
  started_at INTEGER,
  closed_at INTEGER,
  minutes INTEGER,
  total INTEGER,
  CHECK (started_at IS NULL OR started_at >= reserved_at),
  CHECK (closed_at IS NULL OR closed_at >= COALESCE(started_at, reserved_at)),
  CHECK (
    (status='reserved' AND started_at IS NULL AND closed_at IS NULL AND minutes IS NULL AND total IS NULL) OR
    (status='active' AND started_at IS NOT NULL AND closed_at IS NULL AND minutes IS NULL AND total IS NULL) OR
    (status IN ('cancelled','expired') AND started_at IS NULL AND closed_at IS NOT NULL AND minutes IS NULL AND total IS NULL) OR
    (status='finished' AND started_at IS NOT NULL AND closed_at IS NOT NULL AND minutes IS NOT NULL AND minutes>=1 AND total IS NOT NULL AND total=rate*minutes)
  )
);
CREATE UNIQUE INDEX IF NOT EXISTS open_vehicle ON rentals(vehicle_id) WHERE status IN ('reserved','active');
CREATE UNIQUE INDEX IF NOT EXISTS open_driver ON rentals(user_id) WHERE status IN ('reserved','active');
CREATE INDEX IF NOT EXISTS rental_history ON rentals(user_id, id DESC);
CREATE INDEX IF NOT EXISTS rental_expiry ON rentals(expires_at) WHERE status='reserved';
