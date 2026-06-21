import { getDb } from "../db";
import { VehicleService } from "./vehicleService";
import { RecoveryService } from "./recoveryService";
import { RideService, MIN_VALID_RIDE_KM } from "./rideService";
import { RideSession } from "../models/types";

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
  high_risk_rides: number;
  high_risk_rate: number;
  night_rides: number;
  night_rides_no_lights: number;
  fatigue_rides_count: number;
  vehicles_needing_early_maintenance: number;
  avg_maintenance_adjustment_days: number;
}

export interface OverallStats {
  total_vehicles: number;
  total_riders: number;
  total_rides: number;
  total_km: number;
  total_alerts: number;
  vehicles_by_status: Record<string, number>;
  models: ModelStats[];
  high_risk_summary: {
    total_high_risk_rides: number;
    total_high_risk_rate: number;
    vehicles_needing_early_maintenance: number;
    total_fatigue_alerts: number;
  };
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

    const validSessions = RideService.getCompletedSessions(true);
    const totalRides = validSessions.length;
    const totalKm = validSessions.reduce(
      (sum, s) => sum + (s.total_km || 0),
      0,
    );
    const validSessionIds = validSessions.map((s) => s.id);

    let totalAlerts = 0;
    let totalFatigueAlerts = 0;
    if (validSessionIds.length > 0) {
      const placeholders = validSessionIds.map(() => "?").join(",");
      const alertsResult = db
        .prepare(
          `
        SELECT 
          COUNT(*) as count,
          COALESCE(SUM(CASE WHEN alert_type = 'fatigue_ride' THEN 1 ELSE 0 END), 0) as fatigue_count
        FROM risk_alerts 
        WHERE ride_session_id IN (${placeholders})
      `,
        )
        .get(...validSessionIds) as { count: number; fatigue_count: number };
      totalAlerts = alertsResult.count || 0;
      totalFatigueAlerts = alertsResult.fatigue_count || 0;
    }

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

    const totalHighRiskRides = models.reduce(
      (sum, m) => sum + m.high_risk_rides,
      0,
    );
    const totalHighRiskRate =
      totalRides > 0
        ? Number(((totalHighRiskRides / totalRides) * 100).toFixed(1))
        : 0;
    const totalVehiclesNeedingEarlyMaintenance = models.reduce(
      (sum, m) => sum + m.vehicles_needing_early_maintenance,
      0,
    );

    return {
      total_vehicles: totalVehicles,
      total_riders: totalRiders,
      total_rides: totalRides,
      total_km: Number(totalKm.toFixed(2)),
      total_alerts: totalAlerts,
      vehicles_by_status: vehiclesByStatus,
      models,
      high_risk_summary: {
        total_high_risk_rides: totalHighRiskRides,
        total_high_risk_rate: totalHighRiskRate,
        vehicles_needing_early_maintenance:
          totalVehiclesNeedingEarlyMaintenance,
        total_fatigue_alerts: totalFatigueAlerts,
      },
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

    const activeVehicleIds = db
      .prepare(
        `
      SELECT id FROM vehicles WHERE model = ? AND status != 'retired'
    `,
      )
      .all(model) as { id: string }[];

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

    let validRides: RideSession[] = [];
    for (const v of activeVehicleIds) {
      validRides.push(
        ...RideService.getCompletedSessions(true, undefined, v.id),
      );
    }
    const validSessionIds = validRides.map((r) => r.id);

    const totalRides = validRides.length;
    const totalKm = validRides.reduce((sum, r) => sum + (r.total_km || 0), 0);
    const avgRideDistance = totalRides > 0 ? totalKm / totalRides : 0;
    const avgHr =
      totalRides > 0
        ? validRides.reduce((sum, r) => sum + (r.avg_heart_rate || 0), 0) /
          totalRides
        : 0;
    const avgCadence =
      totalRides > 0
        ? validRides.reduce((sum, r) => sum + (r.avg_cadence || 0), 0) /
          totalRides
        : 0;
    const avgSpeed =
      totalRides > 0
        ? validRides.reduce((sum, r) => sum + (r.avg_speed || 0), 0) /
          totalRides
        : 0;
    const nightRides = validRides.filter((r) => r.is_night_ride === 1).length;
    const nightRidesNoLights = validRides.filter(
      (r) => r.is_night_ride === 1 && r.lights_on === 0,
    ).length;

    let totalAlerts = 0;
    let fatigueRidesCount = 0;
    if (validSessionIds.length > 0) {
      const placeholders = validSessionIds.map(() => "?").join(",");
      const alertsResult = db
        .prepare(
          `
        SELECT 
          COUNT(*) as count,
          COALESCE(SUM(CASE WHEN alert_type = 'fatigue_ride' THEN 1 ELSE 0 END), 0) as fatigue_count
        FROM risk_alerts 
        WHERE ride_session_id IN (${placeholders})
      `,
        )
        .get(...validSessionIds) as { count: number; fatigue_count: number };
      totalAlerts = alertsResult.count || 0;
      fatigueRidesCount = alertsResult.fatigue_count || 0;
    }

    const alertHitRate =
      totalRides > 0
        ? Number(((totalAlerts / totalRides) * 100).toFixed(1))
        : 0;

    let highRiskRidesTotal = 0;
    let vehiclesNeedingEarlyMaintenance = 0;
    let totalMaintenanceAdjustment = 0;

    for (const vehicle of activeVehicleIds) {
      const riskStats = RecoveryService.getVehicleRiskStats(vehicle.id);
      if (riskStats) {
        highRiskRidesTotal += riskStats.high_risk_rides;
        if (
          riskStats.needs_early_maintenance === 1 &&
          riskStats.high_risk_rate >= 40
        ) {
          vehiclesNeedingEarlyMaintenance++;
        }
        totalMaintenanceAdjustment +=
          riskStats.original_maintenance_cycle -
          riskStats.suggested_maintenance_cycle;
      }
    }

    const highRiskRate =
      totalRides > 0
        ? Number(((highRiskRidesTotal / totalRides) * 100).toFixed(1))
        : 0;

    const avgMaintenanceAdjustment =
      activeVehicleIds.length > 0
        ? Number(
            (totalMaintenanceAdjustment / activeVehicleIds.length).toFixed(1),
          )
        : 0;

    return {
      model,
      total_vehicles: totalVehicles,
      active_riders: activeRiders || 0,
      total_rides: totalRides,
      total_km: Number(totalKm.toFixed(2)),
      avg_ride_distance: Number(avgRideDistance.toFixed(2)),
      total_alerts: totalAlerts,
      alert_hit_rate: alertHitRate,
      avg_heart_rate: Number(avgHr.toFixed(1)),
      avg_cadence: Number(avgCadence.toFixed(1)),
      avg_speed: Number(avgSpeed.toFixed(1)),
      high_risk_rides: highRiskRidesTotal,
      high_risk_rate: highRiskRate,
      night_rides: nightRides,
      night_rides_no_lights: nightRidesNoLights,
      fatigue_rides_count: fatigueRidesCount,
      vehicles_needing_early_maintenance: vehiclesNeedingEarlyMaintenance,
      avg_maintenance_adjustment_days: avgMaintenanceAdjustment,
    };
  }

  static getRiderStats(riderId: string): any {
    const db = getDb();

    const validRides = RideService.getCompletedSessions(true, riderId);
    const validSessionIds = validRides.map((r) => r.id);

    const totalRides = validRides.length;
    const totalKm = validRides.reduce((sum, r) => sum + (r.total_km || 0), 0);
    const avgRideDistance = totalRides > 0 ? totalKm / totalRides : 0;
    const avgHr =
      totalRides > 0
        ? validRides.reduce((sum, r) => sum + (r.avg_heart_rate || 0), 0) /
          totalRides
        : 0;
    const avgCadence =
      totalRides > 0
        ? validRides.reduce((sum, r) => sum + (r.avg_cadence || 0), 0) /
          totalRides
        : 0;
    const avgSpeed =
      totalRides > 0
        ? validRides.reduce((sum, r) => sum + (r.avg_speed || 0), 0) /
          totalRides
        : 0;

    let totalAlerts = 0;
    let alertTypes: { alert_type: string; count: number }[] = [];
    if (validSessionIds.length > 0) {
      const placeholders = validSessionIds.map(() => "?").join(",");
      totalAlerts = (
        db
          .prepare(
            `SELECT COUNT(*) as count FROM risk_alerts WHERE ride_session_id IN (${placeholders})`,
          )
          .get(...validSessionIds) as any
      ).count;
      alertTypes = db
        .prepare(
          `
        SELECT alert_type, COUNT(*) as count
        FROM risk_alerts
        WHERE ride_session_id IN (${placeholders})
        GROUP BY alert_type
        ORDER BY count DESC
      `,
        )
        .all(...validSessionIds) as { alert_type: string; count: number }[];
    }

    const alertHitRate =
      totalRides > 0
        ? Number(((totalAlerts / totalRides) * 100).toFixed(1))
        : 0;

    return {
      rider_id: riderId,
      total_rides: totalRides,
      total_km: Number(totalKm.toFixed(2)),
      avg_ride_distance: Number(avgRideDistance.toFixed(2)),
      avg_heart_rate: Number(avgHr.toFixed(1)),
      avg_cadence: Number(avgCadence.toFixed(1)),
      avg_speed: Number(avgSpeed.toFixed(1)),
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
        AND total_km >= ?
        AND start_time > datetime('now', '-' || ? || ' days')
    `,
      )
      .get(MIN_VALID_RIDE_KM, days) as { count: number };
    return result.count;
  }
}
