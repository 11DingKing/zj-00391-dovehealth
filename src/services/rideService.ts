import { v4 as uuidv4 } from "uuid";
import { getDb } from "../db";
import {
  RideSession,
  RideDataPoint,
  RiskAlert,
  AlertType,
  AlertSeverity,
} from "../models/types";
import { VehicleService } from "./vehicleService";
import { RiderService } from "./riderService";
import { HealthRecordService } from "./healthRecordService";
import { RecoveryService } from "./recoveryService";

export const MIN_VALID_RIDE_KM = 1.0;

export function isValidRide(km: number, durationSeconds?: number): boolean {
  if (km < MIN_VALID_RIDE_KM) return false;
  if (durationSeconds !== undefined && durationSeconds < 60) return false;
  return true;
}

export interface StartRideParams {
  vehicle_id: string;
  rider_id: string;
  is_night_ride?: boolean;
  lights_on?: boolean;
}

export interface AddDataPointParams {
  heart_rate?: number;
  cadence?: number;
  speed?: number;
  latitude?: number;
  longitude?: number;
  altitude?: number;
}

export class RideService {
  static startRide(params: StartRideParams): RideSession {
    const db = getDb();
    const id = uuidv4();
    const startTime = new Date().toISOString();

    const vehicle = VehicleService.getById(params.vehicle_id);
    if (!vehicle) throw new Error("Vehicle not found");
    if (vehicle.status !== "bound")
      throw new Error("Vehicle not bound to rider");
    if (vehicle.rider_id !== params.rider_id)
      throw new Error("Vehicle not bound to this rider");

    const rider = RiderService.getById(params.rider_id);
    if (!rider) throw new Error("Rider not found");

    const existingActive = db
      .prepare(
        `
      SELECT id FROM ride_sessions 
      WHERE (vehicle_id = ? OR rider_id = ?) AND status = 'active'
      LIMIT 1
    `,
      )
      .get(params.vehicle_id, params.rider_id) as { id: string } | undefined;
    if (existingActive) {
      throw new Error(
        "An active ride session already exists for this vehicle or rider",
      );
    }

    const isNightRide = params.is_night_ride ?? false;
    const lightsOn = params.lights_on ?? true;

    const stmt = db.prepare(`
      INSERT INTO ride_sessions (
        id, vehicle_id, rider_id, start_time,
        is_night_ride, lights_on, status
      ) VALUES (?, ?, ?, ?, ?, ?, 'active')
    `);

    stmt.run(
      id,
      params.vehicle_id,
      params.rider_id,
      startTime,
      isNightRide ? 1 : 0,
      lightsOn ? 1 : 0,
    );

    if (isNightRide && !lightsOn) {
      this.createAlert(
        id,
        params.rider_id,
        params.vehicle_id,
        "night_ride_no_lights",
        "warning",
        "夜骑未开灯，存在安全隐患，请立即开启车灯",
      );
    }

    return this.getSessionById(id)!;
  }

  static addDataPoint(
    sessionId: string,
    params: AddDataPointParams,
  ): RideDataPoint {
    const db = getDb();
    const session = this.getSessionById(sessionId);
    if (!session) throw new Error("Ride session not found");
    if (session.status !== "active") throw new Error("Ride session not active");

    const id = uuidv4();
    const timestamp = new Date().toISOString();

    const stmt = db.prepare(`
      INSERT INTO ride_data_points (
        id, session_id, timestamp,
        heart_rate, cadence, speed, latitude, longitude, altitude
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      id,
      sessionId,
      timestamp,
      params.heart_rate ?? null,
      params.cadence ?? null,
      params.speed ?? null,
      params.latitude ?? null,
      params.longitude ?? null,
      params.altitude ?? null,
    );

    this.analyzeDataPoint(session, params, timestamp);
    return this.getDataPointById(id)!;
  }

  private static analyzeDataPoint(
    session: RideSession,
    data: AddDataPointParams,
    timestamp: string,
  ): void {
    const rider = RiderService.getById(session.rider_id);
    if (!rider) return;

    if (data.heart_rate && data.heart_rate > rider.max_heart_rate * 0.9) {
      const recentHighHr = this.countRecentHighHeartRate(
        session.id,
        rider.max_heart_rate * 0.9,
      );
      if (recentHighHr >= 5) {
        const existingAlert = this.hasRecentAlert(
          session.id,
          "high_heart_rate",
          300,
        );
        if (!existingAlert) {
          this.createAlert(
            session.id,
            session.rider_id,
            session.vehicle_id,
            "high_heart_rate",
            "danger",
            `连续高心率警告：当前心率 ${data.heart_rate} bpm，已超过最大心率的 90%，建议减速休息`,
          );
        }
      }
    }

    if (data.cadence !== undefined && data.cadence > 0 && data.cadence < 50) {
      const recentLowCadence = this.countRecentLowCadence(session.id, 50);
      if (recentLowCadence >= 10) {
        const existingAlert = this.hasRecentAlert(
          session.id,
          "low_cadence",
          600,
        );
        if (!existingAlert) {
          this.createAlert(
            session.id,
            session.rider_id,
            session.vehicle_id,
            "low_cadence",
            "warning",
            `长时间低踏频提醒：当前踏频 ${data.cadence} rpm，建议升档以保持高效踩踏`,
          );
        }
      }
    }

    if (data.speed && data.speed > 50) {
      const existingAlert = this.hasRecentAlert(
        session.id,
        "speed_exceed",
        600,
      );
      if (!existingAlert) {
        this.createAlert(
          session.id,
          session.rider_id,
          session.vehicle_id,
          "speed_exceed",
          "warning",
          `超速提醒：当前速度 ${data.speed.toFixed(1)} km/h，请注意安全`,
        );
      }
    }
  }

  private static countRecentHighHeartRate(
    sessionId: string,
    threshold: number,
  ): number {
    const db = getDb();
    const points = db
      .prepare(
        `
      SELECT heart_rate
      FROM ride_data_points
      WHERE session_id = ? AND heart_rate IS NOT NULL
      ORDER BY timestamp DESC
      LIMIT 20
    `,
      )
      .all(sessionId) as { heart_rate: number }[];

    let consecutive = 0;
    for (const point of points) {
      if (point.heart_rate > threshold) {
        consecutive++;
      } else {
        break;
      }
    }
    return consecutive;
  }

  private static countRecentLowCadence(
    sessionId: string,
    threshold: number,
  ): number {
    const db = getDb();
    const points = db
      .prepare(
        `
      SELECT cadence
      FROM ride_data_points
      WHERE session_id = ? AND cadence IS NOT NULL AND cadence > 0
      ORDER BY timestamp DESC
      LIMIT 20
    `,
      )
      .all(sessionId) as { cadence: number }[];

    let consecutive = 0;
    for (const point of points) {
      if (point.cadence < threshold) {
        consecutive++;
      } else {
        break;
      }
    }
    return consecutive;
  }

  private static hasRecentAlert(
    sessionId: string,
    alertType: AlertType,
    seconds: number,
  ): boolean {
    const db = getDb();
    const result = db
      .prepare(
        `
      SELECT COUNT(*) as count
      FROM risk_alerts
      WHERE ride_session_id = ? 
        AND alert_type = ? 
        AND triggered_at > datetime('now', '-' || ? || ' seconds')
    `,
      )
      .get(sessionId, alertType, seconds) as { count: number };
    return result.count > 0;
  }

  static createAlert(
    sessionId: string,
    riderId: string,
    vehicleId: string,
    alertType: AlertType,
    severity: AlertSeverity,
    description: string,
  ): RiskAlert {
    const db = getDb();
    const id = uuidv4();
    const now = new Date().toISOString();

    db.prepare(
      `
      INSERT INTO risk_alerts (
        id, ride_session_id, rider_id, vehicle_id,
        alert_type, severity, description, triggered_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
    ).run(
      id,
      sessionId,
      riderId,
      vehicleId,
      alertType,
      severity,
      description,
      now,
    );

    return db
      .prepare("SELECT * FROM risk_alerts WHERE id = ?")
      .get(id) as RiskAlert;
  }

  static endRide(sessionId: string): {
    session: RideSession;
    healthRecord: any;
    recoverySuggestion?: any;
  } {
    const db = getDb();
    const session = this.getSessionById(sessionId);
    if (!session) throw new Error("Ride session not found");

    if (session.status !== "active") {
      const existingHealthRecord = db
        .prepare("SELECT * FROM health_records WHERE ride_session_id = ?")
        .get(sessionId);
      const existingRecovery = db
        .prepare(
          "SELECT * FROM ride_recovery_suggestions WHERE latest_ride_session_id = ? ORDER BY generated_at DESC LIMIT 1",
        )
        .get(sessionId);
      return {
        session,
        healthRecord: existingHealthRecord ?? null,
        recoverySuggestion: existingRecovery ?? undefined,
      };
    }

    const endTime = new Date().toISOString();
    const dataPoints = this.getDataPoints(sessionId);

    const durationMs =
      new Date(endTime).getTime() - new Date(session.start_time).getTime();
    const durationSeconds = Math.round(durationMs / 1000);

    if (dataPoints.length === 0) {
      db.prepare(
        "UPDATE ride_sessions SET end_time = ?, status = 'completed' WHERE id = ?",
      ).run(endTime, sessionId);
      return { session: this.getSessionById(sessionId)!, healthRecord: null };
    }

    const hrValues = dataPoints
      .filter((d) => d.heart_rate !== null)
      .map((d) => d.heart_rate!);
    const cadenceValues = dataPoints
      .filter((d) => d.cadence !== null)
      .map((d) => d.cadence!);
    const speedValues = dataPoints
      .filter((d) => d.speed !== null)
      .map((d) => d.speed!);

    const avgHr =
      hrValues.length > 0
        ? hrValues.reduce((a, b) => a + b, 0) / hrValues.length
        : 0;
    const avgCadence =
      cadenceValues.length > 0
        ? cadenceValues.reduce((a, b) => a + b, 0) / cadenceValues.length
        : 0;
    const avgSpeed =
      speedValues.length > 0
        ? speedValues.reduce((a, b) => a + b, 0) / speedValues.length
        : 0;

    const durationHours = durationMs / (1000 * 60 * 60);
    const totalKm = avgSpeed * durationHours;

    const validRide = isValidRide(totalKm, durationSeconds);

    db.prepare(
      `
      UPDATE ride_sessions 
      SET end_time = ?, total_km = ?, avg_speed = ?, avg_heart_rate = ?, avg_cadence = ?, status = 'completed'
      WHERE id = ?
    `,
    ).run(endTime, totalKm, avgSpeed, avgHr, avgCadence, sessionId);

    if (validRide) {
      VehicleService.addKm(session.vehicle_id, totalKm);
    }

    let healthRecord = null;
    if (validRide) {
      const existingHr = db
        .prepare("SELECT id FROM health_records WHERE ride_session_id = ?")
        .get(sessionId);
      if (!existingHr) {
        try {
          healthRecord = HealthRecordService.createFromRide(sessionId);
        } catch (e) {}
      }
    }

    let recoverySuggestion = null;
    if (validRide) {
      try {
        recoverySuggestion = RecoveryService.generateRecoverySuggestion({
          rider_id: session.rider_id,
          vehicle_id: session.vehicle_id,
        });
      } catch (e) {}
    }

    return {
      session: this.getSessionById(sessionId)!,
      healthRecord,
      recoverySuggestion,
    };
  }

  static getSessionById(id: string): RideSession | undefined {
    const db = getDb();
    return db.prepare("SELECT * FROM ride_sessions WHERE id = ?").get(id) as
      | RideSession
      | undefined;
  }

  static getDataPointById(id: string): RideDataPoint | undefined {
    const db = getDb();
    return db.prepare("SELECT * FROM ride_data_points WHERE id = ?").get(id) as
      | RideDataPoint
      | undefined;
  }

  static getDataPoints(sessionId: string): RideDataPoint[] {
    const db = getDb();
    return db
      .prepare(
        `
      SELECT * FROM ride_data_points 
      WHERE session_id = ? 
      ORDER BY timestamp ASC
    `,
      )
      .all(sessionId) as RideDataPoint[];
  }

  static getSessionsByRider(
    riderId: string,
    validOnly: boolean = false,
  ): RideSession[] {
    const db = getDb();
    let sql = `
      SELECT * FROM ride_sessions 
      WHERE rider_id = ? 
    `;
    if (validOnly) {
      sql += ` AND status = 'completed' AND total_km >= ${MIN_VALID_RIDE_KM}`;
    }
    sql += " ORDER BY start_time DESC";
    return db.prepare(sql).all(riderId) as RideSession[];
  }

  static getSessionsByVehicle(
    vehicleId: string,
    validOnly: boolean = false,
  ): RideSession[] {
    const db = getDb();
    let sql = `
      SELECT * FROM ride_sessions 
      WHERE vehicle_id = ? 
    `;
    if (validOnly) {
      sql += ` AND status = 'completed' AND total_km >= ${MIN_VALID_RIDE_KM}`;
    }
    sql += " ORDER BY start_time DESC";
    return db.prepare(sql).all(vehicleId) as RideSession[];
  }

  static getCompletedSessions(
    validOnly: boolean = true,
    riderId?: string,
    vehicleId?: string,
  ): RideSession[] {
    const db = getDb();
    let sql = "SELECT * FROM ride_sessions WHERE status = 'completed'";
    const params: any[] = [];

    if (validOnly) {
      sql += ` AND total_km >= ${MIN_VALID_RIDE_KM}`;
    }
    if (riderId) {
      sql += " AND rider_id = ?";
      params.push(riderId);
    }
    if (vehicleId) {
      sql += " AND vehicle_id = ?";
      params.push(vehicleId);
    }

    sql += " ORDER BY start_time DESC";
    return db.prepare(sql).all(...params) as RideSession[];
  }

  static getValidSessionIds(riderId?: string, vehicleId?: string): string[] {
    const sessions = this.getCompletedSessions(true, riderId, vehicleId);
    return sessions.map((s) => s.id);
  }

  static getAlerts(sessionId: string): RiskAlert[] {
    const db = getDb();
    return db
      .prepare(
        `
      SELECT * FROM risk_alerts 
      WHERE ride_session_id = ? 
      ORDER BY triggered_at DESC
    `,
      )
      .all(sessionId) as RiskAlert[];
  }

  static getAllAlerts(riderId?: string, vehicleId?: string): RiskAlert[] {
    const db = getDb();
    let sql = "SELECT * FROM risk_alerts WHERE 1=1";
    const params: any[] = [];

    if (riderId) {
      sql += " AND rider_id = ?";
      params.push(riderId);
    }
    if (vehicleId) {
      sql += " AND vehicle_id = ?";
      params.push(vehicleId);
    }

    sql += " ORDER BY triggered_at DESC";
    return db.prepare(sql).all(...params) as RiskAlert[];
  }

  static acknowledgeAlert(alertId: string): boolean {
    const db = getDb();
    const result = db
      .prepare("UPDATE risk_alerts SET acknowledged = 1 WHERE id = ?")
      .run(alertId);
    return result.changes > 0;
  }
}
