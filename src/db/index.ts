import Database from "better-sqlite3";
import path from "path";

let db: Database.Database | null = null;

export function getDb(): Database.Database {
  if (!db) {
    const dbPath = path.join(process.cwd(), "dovehealth.db");
    db = new Database(dbPath);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
  }
  return db;
}

export function initDb(): void {
  const database = getDb();

  database.exec(`
    CREATE TABLE IF NOT EXISTS vehicles (
      id TEXT PRIMARY KEY,
      model TEXT NOT NULL,
      batch TEXT NOT NULL,
      frame_material TEXT NOT NULL,
      sensor_devices TEXT NOT NULL,
      maintenance_cycle_days INTEGER NOT NULL DEFAULT 90,
      status TEXT NOT NULL DEFAULT 'for_sale',
      rider_id TEXT,
      pending_rider_id TEXT,
      last_maintenance_date TEXT,
      next_maintenance_date TEXT,
      total_km REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS riders (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      phone TEXT,
      age INTEGER,
      gender TEXT,
      max_heart_rate INTEGER,
      resting_heart_rate INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ride_sessions (
      id TEXT PRIMARY KEY,
      vehicle_id TEXT NOT NULL,
      rider_id TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT,
      total_km REAL NOT NULL DEFAULT 0,
      avg_speed REAL NOT NULL DEFAULT 0,
      avg_heart_rate REAL NOT NULL DEFAULT 0,
      avg_cadence REAL NOT NULL DEFAULT 0,
      is_night_ride INTEGER NOT NULL DEFAULT 0,
      lights_on INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active',
      FOREIGN KEY (vehicle_id) REFERENCES vehicles(id),
      FOREIGN KEY (rider_id) REFERENCES riders(id)
    );

    CREATE TABLE IF NOT EXISTS ride_data_points (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      heart_rate INTEGER,
      cadence INTEGER,
      speed REAL,
      latitude REAL,
      longitude REAL,
      altitude REAL,
      FOREIGN KEY (session_id) REFERENCES ride_sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS health_records (
      id TEXT PRIMARY KEY,
      ride_session_id TEXT NOT NULL UNIQUE,
      rider_id TEXT NOT NULL,
      vehicle_id TEXT NOT NULL,
      ride_date TEXT NOT NULL,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      total_km REAL NOT NULL DEFAULT 0,
      avg_heart_rate REAL,
      max_heart_rate REAL,
      min_heart_rate REAL,
      avg_cadence REAL,
      avg_speed REAL,
      calories_burned REAL,
      heart_rate_zones TEXT,
      summary TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (ride_session_id) REFERENCES ride_sessions(id),
      FOREIGN KEY (rider_id) REFERENCES riders(id),
      FOREIGN KEY (vehicle_id) REFERENCES vehicles(id)
    );

    CREATE TABLE IF NOT EXISTS risk_alerts (
      id TEXT PRIMARY KEY,
      ride_session_id TEXT NOT NULL,
      rider_id TEXT NOT NULL,
      vehicle_id TEXT NOT NULL,
      alert_type TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'warning',
      description TEXT NOT NULL,
      triggered_at TEXT NOT NULL,
      acknowledged INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (ride_session_id) REFERENCES ride_sessions(id),
      FOREIGN KEY (rider_id) REFERENCES riders(id),
      FOREIGN KEY (vehicle_id) REFERENCES vehicles(id)
    );

    CREATE TABLE IF NOT EXISTS maintenance_records (
      id TEXT PRIMARY KEY,
      vehicle_id TEXT NOT NULL,
      type TEXT NOT NULL,
      description TEXT,
      performed_at TEXT NOT NULL,
      next_due_date TEXT,
      km_at_maintenance REAL,
      performed_by TEXT,
      FOREIGN KEY (vehicle_id) REFERENCES vehicles(id)
    );

    CREATE TABLE IF NOT EXISTS maintenance_alerts (
      id TEXT PRIMARY KEY,
      vehicle_id TEXT NOT NULL,
      alert_type TEXT NOT NULL,
      message TEXT NOT NULL,
      due_date TEXT,
      days_overdue INTEGER,
      triggered_at TEXT NOT NULL,
      resolved INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (vehicle_id) REFERENCES vehicles(id)
    );

    CREATE INDEX IF NOT EXISTS idx_vehicles_status ON vehicles(status);
    CREATE INDEX IF NOT EXISTS idx_vehicles_rider ON vehicles(rider_id);
    CREATE INDEX IF NOT EXISTS idx_ride_sessions_vehicle ON ride_sessions(vehicle_id);
    CREATE INDEX IF NOT EXISTS idx_ride_sessions_rider ON ride_sessions(rider_id);
    CREATE INDEX IF NOT EXISTS idx_ride_data_points_session ON ride_data_points(session_id);
    CREATE INDEX IF NOT EXISTS idx_health_records_rider ON health_records(rider_id);
    CREATE INDEX IF NOT EXISTS idx_risk_alerts_session ON risk_alerts(ride_session_id);
    CREATE INDEX IF NOT EXISTS idx_maintenance_vehicle ON maintenance_records(vehicle_id);

    CREATE TABLE IF NOT EXISTS ride_recovery_suggestions (
      id TEXT PRIMARY KEY,
      rider_id TEXT NOT NULL,
      vehicle_id TEXT NOT NULL,
      latest_ride_session_id TEXT NOT NULL,
      analyzed_ride_count INTEGER NOT NULL,
      analysis_period_days INTEGER NOT NULL,
      recovery_level TEXT NOT NULL,
      scores TEXT NOT NULL,
      next_ride_suggestion TEXT NOT NULL,
      next_ride_suggestion_detail TEXT NOT NULL,
      needs_vehicle_inspection INTEGER NOT NULL DEFAULT 0,
      vehicle_inspection_reason TEXT,
      high_risk_ride_count INTEGER NOT NULL DEFAULT 0,
      maintenance_adjustment_days INTEGER NOT NULL DEFAULT 0,
      recovery_tips TEXT,
      generated_at TEXT NOT NULL,
      FOREIGN KEY (rider_id) REFERENCES riders(id),
      FOREIGN KEY (vehicle_id) REFERENCES vehicles(id),
      FOREIGN KEY (latest_ride_session_id) REFERENCES ride_sessions(id)
    );

    CREATE INDEX IF NOT EXISTS idx_recovery_rider ON ride_recovery_suggestions(rider_id);
    CREATE INDEX IF NOT EXISTS idx_recovery_vehicle ON ride_recovery_suggestions(vehicle_id);
    CREATE INDEX IF NOT EXISTS idx_recovery_generated ON ride_recovery_suggestions(generated_at DESC);
  `);

  const columns = database.prepare("PRAGMA table_info(vehicles)").all() as {
    name: string;
  }[];
  const hasPendingRiderId = columns.some((c) => c.name === "pending_rider_id");
  if (!hasPendingRiderId) {
    database.exec("ALTER TABLE vehicles ADD COLUMN pending_rider_id TEXT");
  }
}
