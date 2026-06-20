import { v4 as uuidv4 } from "uuid";
import { getDb } from "../db";
import { HealthRecord, RideSession } from "../models/types";
import { RiderService } from "./riderService";

export class HealthRecordService {
  static createFromRide(sessionId: string): HealthRecord {
    const db = getDb();

    const session = db
      .prepare("SELECT * FROM ride_sessions WHERE id = ?")
      .get(sessionId) as RideSession | undefined;
    if (!session) throw new Error("Ride session not found");
    if (session.status !== "completed")
      throw new Error("Ride session not completed");

    const existing = db
      .prepare("SELECT id FROM health_records WHERE ride_session_id = ?")
      .get(sessionId);
    if (existing) throw new Error("Health record already exists for this ride");

    const dataPoints = db
      .prepare(
        `
      SELECT * FROM ride_data_points 
      WHERE session_id = ? 
      ORDER BY timestamp ASC
    `,
      )
      .all(sessionId) as any[];

    if (dataPoints.length === 0) {
      throw new Error("No data points for this ride session");
    }

    const hrValues = dataPoints
      .filter((d: any) => d.heart_rate !== null)
      .map((d: any) => d.heart_rate);
    const cadenceValues = dataPoints
      .filter((d: any) => d.cadence !== null)
      .map((d: any) => d.cadence);
    const speedValues = dataPoints
      .filter((d: any) => d.speed !== null)
      .map((d: any) => d.speed);

    const avgHr =
      hrValues.length > 0
        ? hrValues.reduce((a: number, b: number) => a + b, 0) / hrValues.length
        : null;
    const maxHr = hrValues.length > 0 ? Math.max(...hrValues) : null;
    const minHr = hrValues.length > 0 ? Math.min(...hrValues) : null;
    const avgCadence =
      cadenceValues.length > 0
        ? cadenceValues.reduce((a: number, b: number) => a + b, 0) /
          cadenceValues.length
        : null;
    const avgSpeed =
      speedValues.length > 0
        ? speedValues.reduce((a: number, b: number) => a + b, 0) /
          speedValues.length
        : null;

    const startTime = new Date(session.start_time).getTime();
    const endTime = session.end_time
      ? new Date(session.end_time).getTime()
      : Date.now();
    const durationSeconds = Math.round((endTime - startTime) / 1000);

    const rider = RiderService.getById(session.rider_id);
    let calories = null;
    if (rider && avgHr && durationSeconds > 0) {
      const durationMinutes = durationSeconds / 60;
      calories = this.calculateCalories(
        rider.age ?? 30,
        avgHr,
        durationMinutes,
        rider.gender,
      );
    }

    const heartRateZones =
      rider && hrValues.length > 0
        ? JSON.stringify(
            this.calculateHeartRateZones(
              hrValues,
              rider.max_heart_rate,
              rider.resting_heart_rate,
            ),
          )
        : null;

    const summary = this.generateSummary(
      avgHr,
      maxHr,
      avgCadence,
      avgSpeed,
      session.total_km,
      durationSeconds,
    );

    const id = uuidv4();
    const now = new Date().toISOString();
    const rideDate = new Date(session.start_time).toISOString().split("T")[0];

    db.prepare(
      `
      INSERT INTO health_records (
        id, ride_session_id, rider_id, vehicle_id, ride_date,
        duration_seconds, total_km, avg_heart_rate, max_heart_rate, min_heart_rate,
        avg_cadence, avg_speed, calories_burned, heart_rate_zones, summary, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    ).run(
      id,
      sessionId,
      session.rider_id,
      session.vehicle_id,
      rideDate,
      durationSeconds,
      session.total_km,
      avgHr,
      maxHr,
      minHr,
      avgCadence,
      avgSpeed,
      calories,
      heartRateZones,
      summary,
      now,
    );

    return this.getById(id)!;
  }

  private static calculateCalories(
    age: number,
    avgHeartRate: number,
    durationMinutes: number,
    gender: string | null,
  ): number {
    if (gender === "female") {
      return Math.round(
        (-20.4022 + 0.4472 * avgHeartRate - 0.1263 * age + 0.074) *
          durationMinutes,
      );
    }
    return Math.round(
      (-55.0969 + 0.6309 * avgHeartRate + 0.1988 * age + 0.2017) *
        durationMinutes,
    );
  }

  private static calculateHeartRateZones(
    hrValues: number[],
    maxHr: number,
    restingHr: number,
  ): Record<
    string,
    { min: number; max: number; count: number; percentage: number }
  > {
    const reserve = maxHr - restingHr;
    const zones: Record<
      string,
      { min: number; max: number; count: number; percentage: number }
    > = {
      zone1: {
        min: restingHr,
        max: Math.round(restingHr + reserve * 0.5),
        count: 0,
        percentage: 0,
      },
      zone2: {
        min: Math.round(restingHr + reserve * 0.5),
        max: Math.round(restingHr + reserve * 0.6),
        count: 0,
        percentage: 0,
      },
      zone3: {
        min: Math.round(restingHr + reserve * 0.6),
        max: Math.round(restingHr + reserve * 0.7),
        count: 0,
        percentage: 0,
      },
      zone4: {
        min: Math.round(restingHr + reserve * 0.7),
        max: Math.round(restingHr + reserve * 0.85),
        count: 0,
        percentage: 0,
      },
      zone5: {
        min: Math.round(restingHr + reserve * 0.85),
        max: maxHr,
        count: 0,
        percentage: 0,
      },
    };

    for (const hr of hrValues) {
      if (hr < zones.zone1.max) zones.zone1.count++;
      else if (hr < zones.zone2.max) zones.zone2.count++;
      else if (hr < zones.zone3.max) zones.zone3.count++;
      else if (hr < zones.zone4.max) zones.zone4.count++;
      else zones.zone5.count++;
    }

    const total = hrValues.length;
    for (const key of Object.keys(zones)) {
      zones[key].percentage = Math.round((zones[key].count / total) * 100);
    }

    return zones;
  }

  private static generateSummary(
    avgHr: number | null,
    maxHr: number | null,
    avgCadence: number | null,
    avgSpeed: number | null,
    totalKm: number,
    durationSeconds: number,
  ): string {
    const parts: string[] = [];

    if (totalKm > 0) {
      parts.push(`本次骑行 ${totalKm.toFixed(2)} 公里`);
    }

    const minutes = Math.round(durationSeconds / 60);
    if (minutes > 0) {
      parts.push(`用时 ${minutes} 分钟`);
    }

    if (avgHr !== null) {
      parts.push(`平均心率 ${Math.round(avgHr)} bpm`);
    }

    if (maxHr !== null) {
      parts.push(`最高心率 ${maxHr} bpm`);
    }

    if (avgCadence !== null) {
      parts.push(`平均踏频 ${Math.round(avgCadence)} rpm`);
    }

    if (avgSpeed !== null) {
      parts.push(`平均速度 ${avgSpeed.toFixed(1)} km/h`);
    }

    if (parts.length === 0) {
      return "本次骑行数据较少，建议下次骑行时开启更多传感器";
    }

    return parts.join("，") + "。";
  }

  static getById(id: string): HealthRecord | undefined {
    const db = getDb();
    return db.prepare("SELECT * FROM health_records WHERE id = ?").get(id) as
      | HealthRecord
      | undefined;
  }

  static getByRider(riderId: string, limit?: number): HealthRecord[] {
    const db = getDb();
    let sql =
      "SELECT * FROM health_records WHERE rider_id = ? ORDER BY ride_date DESC";
    const params: any[] = [riderId];

    if (limit) {
      sql += " LIMIT ?";
      params.push(limit);
    }

    return db.prepare(sql).all(...params) as HealthRecord[];
  }

  static getByVehicle(vehicleId: string, limit?: number): HealthRecord[] {
    const db = getDb();
    let sql =
      "SELECT * FROM health_records WHERE vehicle_id = ? ORDER BY ride_date DESC";
    const params: any[] = [vehicleId];

    if (limit) {
      sql += " LIMIT ?";
      params.push(limit);
    }

    return db.prepare(sql).all(...params) as HealthRecord[];
  }

  static getAll(limit?: number): HealthRecord[] {
    const db = getDb();
    let sql = "SELECT * FROM health_records ORDER BY ride_date DESC";
    const params: any[] = [];

    if (limit) {
      sql += " LIMIT ?";
      params.push(limit);
    }

    return db.prepare(sql).all(...params) as HealthRecord[];
  }
}
