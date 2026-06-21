import { getDb } from "../db";
import { VehicleService } from "./vehicleService";

export interface ModelStats {
  model: string;
  total_vehicles: number;
  active_riders: number;
  total_rides: number;
  total_km: number;
  avg_ride_distance: number;
  total_alerts: number;
  alert_hit_rate: number;
  avg_heart_rate: number;
  avg_cadence: number;
  avg_speed: number;
}

export interface OverallStats {
  total_vehicles: number;
  total_riders: number;
  total_rides: number;
  total_km: number;
  total_alerts: number;
  vehicles_by_status: Record<string, number>;
  models: ModelStats[];
}

export class StatsService {
  static getOverallStats(): OverallStats {
    const db = getDb();

    const totalVehicles = (
      db.prepare("SELECT COUNT(*) as count FROM vehicles").get() as any
    ).count;
    const totalRiders = (
      db.prepare("SELECT COUNT(*) as count FROM riders").get() as any
    ).count;
    const totalRides = (
      db
        .prepare(
          "SELECT COUNT(*) as count FROM ride_sessions WHERE status = 'completed'",
        )
        .get() as any
    ).count;
    const totalKm = (
      db
        .prepare(
          "SELECT COALESCE(SUM(total_km), 0) as total FROM ride_sessions WHERE status = ?",
        )
        .get("completed") as any
    ).total;
    const totalAlerts = (
      db.prepare("SELECT COUNT(*) as count FROM risk_alerts").get() as any
    ).count;

    const vehiclesByStatusRows = db
      .prepare(
        `
      SELECT status, COUNT(*) as count FROM vehicles GROUP BY status
    `,
      )
      .all() as { status: string; count: number }[];

    const vehiclesByStatus: Record<string, number> = {};
    for (const row of vehiclesByStatusRows) {
      vehiclesByStatus[row.status] = row.count;
    }

    const models = this.getModelStats();

    return {
      total_vehicles: totalVehicles,
      total_riders: totalRiders,
      total_rides: totalRides,
      total_km: Number(totalKm.toFixed(2)),
      total_alerts: totalAlerts,
      vehicles_by_status: vehiclesByStatus,
      models,
    };
  }

  static getModelStats(): ModelStats[] {
    const db = getDb();
    const models = VehicleService.getDistinctModels();
    const stats: ModelStats[] = [];

    for (const model of models) {
      const modelStat = this.calculateModelStats(model);
      stats.push(modelStat);
    }

    return stats.sort((a, b) => b.total_rides - a.total_rides);
  }

  static getModelStatsByName(model: string): ModelStats | null {
    const models = VehicleService.getDistinctModels();
    if (!models.includes(model)) return null;
    return this.calculateModelStats(model);
  }

  private static calculateModelStats(model: string): ModelStats {
    const db = getDb();

    const totalVehicles = (
      db
        .prepare(
          `
      SELECT COUNT(*) as count FROM vehicles WHERE model = ?
    `,
        )
        .get(model) as any
    ).count;

    const activeRiders = (
      db
        .prepare(
          `
      SELECT COUNT(DISTINCT COALESCE(v.rider_id, v.pending_rider_id)) as count
      FROM vehicles v
      WHERE v.model = ? 
        AND v.status != 'retired' 
        AND v.status != 'for_sale'
        AND (v.rider_id IS NOT NULL OR v.pending_rider_id IS NOT NULL)
    `,
        )
        .get(model) as any
    ).count;

    const ridesResult = db
      .prepare(
        `
      SELECT 
        COUNT(*) as total_rides,
        COALESCE(SUM(rs.total_km), 0) as total_km,
        COALESCE(AVG(rs.total_km), 0) as avg_ride_distance,
        COALESCE(AVG(rs.avg_heart_rate), 0) as avg_heart_rate,
        COALESCE(AVG(rs.avg_cadence), 0) as avg_cadence,
        COALESCE(AVG(rs.avg_speed), 0) as avg_speed
      FROM ride_sessions rs
      INNER JOIN vehicles v ON rs.vehicle_id = v.id
      WHERE v.model = ? AND rs.status = 'completed'
    `,
      )
      .get(model) as any;

    const totalAlerts = (
      db
        .prepare(
          `
      SELECT COUNT(*) as count
      FROM risk_alerts ra
      INNER JOIN vehicles v ON ra.vehicle_id = v.id
      WHERE v.model = ?
    `,
        )
        .get(model) as any
    ).count;

    const totalRides = ridesResult.total_rides || 0;
    const alertHitRate =
      totalRides > 0
        ? Number(((totalAlerts / totalRides) * 100).toFixed(1))
        : 0;

    return {
      model,
      total_vehicles: totalVehicles,
      active_riders: activeRiders || 0,
      total_rides: totalRides,
      total_km: Number(ridesResult.total_km?.toFixed(2) || 0),
      avg_ride_distance: Number(ridesResult.avg_ride_distance?.toFixed(2) || 0),
      total_alerts: totalAlerts,
      alert_hit_rate: alertHitRate,
      avg_heart_rate: Number(ridesResult.avg_heart_rate?.toFixed(1) || 0),
      avg_cadence: Number(ridesResult.avg_cadence?.toFixed(1) || 0),
      avg_speed: Number(ridesResult.avg_speed?.toFixed(1) || 0),
    };
  }

  static getRiderStats(riderId: string): any {
    const db = getDb();

    const ridesResult = db
      .prepare(
        `
      SELECT 
        COUNT(*) as total_rides,
        COALESCE(SUM(total_km), 0) as total_km,
        COALESCE(AVG(total_km), 0) as avg_ride_distance,
        COALESCE(AVG(avg_heart_rate), 0) as avg_heart_rate,
        COALESCE(AVG(avg_cadence), 0) as avg_cadence,
        COALESCE(AVG(avg_speed), 0) as avg_speed
      FROM ride_sessions
      WHERE rider_id = ? AND status = 'completed'
    `,
      )
      .get(riderId) as any;

    const totalAlerts = (
      db
        .prepare(
          `
      SELECT COUNT(*) as count FROM risk_alerts WHERE rider_id = ?
    `,
        )
        .get(riderId) as any
    ).count;

    const alertTypes = db
      .prepare(
        `
      SELECT alert_type, COUNT(*) as count
      FROM risk_alerts
      WHERE rider_id = ?
      GROUP BY alert_type
      ORDER BY count DESC
    `,
      )
      .all(riderId) as { alert_type: string; count: number }[];

    const totalRides = ridesResult.total_rides || 0;
    const alertHitRate =
      totalRides > 0
        ? Number(((totalAlerts / totalRides) * 100).toFixed(1))
        : 0;

    return {
      rider_id: riderId,
      total_rides: totalRides,
      total_km: Number(ridesResult.total_km?.toFixed(2) || 0),
      avg_ride_distance: Number(ridesResult.avg_ride_distance?.toFixed(2) || 0),
      avg_heart_rate: Number(ridesResult.avg_heart_rate?.toFixed(1) || 0),
      avg_cadence: Number(ridesResult.avg_cadence?.toFixed(1) || 0),
      avg_speed: Number(ridesResult.avg_speed?.toFixed(1) || 0),
      total_alerts: totalAlerts,
      alert_hit_rate: alertHitRate,
      alert_types: alertTypes,
    };
  }

  static getActiveRiders(days: number = 30): number {
    const db = getDb();
    const result = db
      .prepare(
        `
      SELECT COUNT(DISTINCT rider_id) as count
      FROM ride_sessions
      WHERE status = 'completed'
        AND start_time > datetime('now', '-' || ? || ' days')
    `,
      )
      .get(days) as { count: number };
    return result.count;
  }
}
