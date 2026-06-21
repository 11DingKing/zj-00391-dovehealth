import { v4 as uuidv4 } from "uuid";
import { getDb } from "../db";
import {
  Vehicle,
  VehicleStatus,
  FrameMaterial,
  RideSession,
  HealthRecord,
  MaintenanceRecord,
  MaintenanceAlert,
} from "../models/types";
import { RideService, MIN_VALID_RIDE_KM, isValidRide } from "./rideService";
import { RecoveryService } from "./recoveryService";
import { MaintenanceService } from "./maintenanceService";
import { HealthRecordService } from "./healthRecordService";
import { VehicleRiskStats } from "../models/types";

export interface CreateVehicleParams {
  model: string;
  batch: string;
  frame_material: FrameMaterial;
  sensor_devices: string;
  maintenance_cycle_days?: number;
}

export class VehicleService {
  static getAll(status?: VehicleStatus, model?: string): Vehicle[] {
    const db = getDb();
    let sql = "SELECT * FROM vehicles WHERE 1=1";
    const params: any[] = [];

    if (status) {
      sql += " AND status = ?";
      params.push(status);
    }
    if (model) {
      sql += " AND model = ?";
      params.push(model);
    }

    sql += " ORDER BY created_at DESC";
    return db.prepare(sql).all(...params) as Vehicle[];
  }

  static getById(id: string): Vehicle | undefined {
    const db = getDb();
    return db.prepare("SELECT * FROM vehicles WHERE id = ?").get(id) as
      | Vehicle
      | undefined;
  }

  static create(params: CreateVehicleParams): Vehicle {
    const db = getDb();
    const id = uuidv4();
    const now = new Date().toISOString();
    const cycleDays = params.maintenance_cycle_days ?? 90;

    const nextMaintenance = new Date();
    nextMaintenance.setDate(nextMaintenance.getDate() + cycleDays);

    const stmt = db.prepare(`
      INSERT INTO vehicles (
        id, model, batch, frame_material, sensor_devices,
        maintenance_cycle_days, status, next_maintenance_date,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'for_sale', ?, ?, ?)
    `);

    stmt.run(
      id,
      params.model,
      params.batch,
      params.frame_material,
      params.sensor_devices,
      cycleDays,
      nextMaintenance.toISOString(),
      now,
      now,
    );

    return this.getById(id)!;
  }

  static updateStatus(
    id: string,
    status: VehicleStatus,
    riderId?: string,
  ): Vehicle | undefined {
    const db = getDb();
    const vehicle = this.getById(id);
    if (!vehicle) return undefined;

    const validTransitions: Record<VehicleStatus, VehicleStatus[]> = {
      for_sale: ["bound"],
      bound: ["maintenance", "retired", "for_sale"],
      maintenance: ["bound", "retired"],
      retired: [],
    };

    if (!validTransitions[vehicle.status].includes(status)) {
      throw new Error(
        `Invalid status transition: ${vehicle.status} -> ${status}`,
      );
    }

    const now = new Date().toISOString();
    const stmt = db.prepare(`
      UPDATE vehicles 
      SET status = ?, rider_id = ?, updated_at = ?
      WHERE id = ?
    `);

    stmt.run(status, riderId ?? null, now, id);
    return this.getById(id);
  }

  static bindRider(vehicleId: string, riderId: string): Vehicle | undefined {
    const db = getDb();
    const vehicle = this.getById(vehicleId);
    if (!vehicle) return undefined;

    if (vehicle.status !== "for_sale") {
      throw new Error("Vehicle not available for binding");
    }

    const now = new Date().toISOString();
    db.prepare(
      `
      UPDATE vehicles 
      SET status = 'bound', rider_id = ?, pending_rider_id = NULL, updated_at = ?
      WHERE id = ?
    `,
    ).run(riderId, now, vehicleId);

    return this.getById(vehicleId);
  }

  static unbindRider(vehicleId: string): Vehicle | undefined {
    const db = getDb();
    const vehicle = this.getById(vehicleId);
    if (!vehicle) return undefined;

    if (vehicle.status !== "bound") {
      throw new Error("Vehicle is not bound");
    }

    const now = new Date().toISOString();
    const stmt = db.prepare(`
      UPDATE vehicles 
      SET status = 'for_sale', rider_id = NULL, pending_rider_id = NULL, updated_at = ?
      WHERE id = ?
    `);

    stmt.run(now, vehicleId);
    return this.getById(vehicleId);
  }

  static sendToMaintenance(vehicleId: string): Vehicle | undefined {
    const db = getDb();
    const vehicle = this.getById(vehicleId);
    if (!vehicle) return undefined;

    if (vehicle.status !== "bound") {
      throw new Error("Vehicle must be bound to send to maintenance");
    }

    const now = new Date().toISOString();
    db.prepare(
      `
      UPDATE vehicles 
      SET status = 'maintenance', 
          pending_rider_id = rider_id,
          rider_id = NULL,
          updated_at = ?
      WHERE id = ?
    `,
    ).run(now, vehicleId);

    return this.getById(vehicleId);
  }

  static returnFromMaintenance(vehicleId: string): Vehicle | undefined {
    const db = getDb();
    const vehicle = this.getById(vehicleId);
    if (!vehicle) return undefined;

    if (vehicle.status !== "maintenance") {
      throw new Error("Vehicle is not in maintenance");
    }

    const now = new Date().toISOString();
    if (vehicle.pending_rider_id) {
      db.prepare(
        `
        UPDATE vehicles 
        SET status = 'bound', 
            rider_id = pending_rider_id,
            pending_rider_id = NULL,
            updated_at = ?
        WHERE id = ?
      `,
      ).run(now, vehicleId);
    } else {
      db.prepare(
        `
        UPDATE vehicles 
        SET status = 'for_sale',
            pending_rider_id = NULL,
            updated_at = ?
        WHERE id = ?
      `,
      ).run(now, vehicleId);
    }

    return this.getById(vehicleId);
  }

  static retire(vehicleId: string): Vehicle | undefined {
    return this.updateStatus(vehicleId, "retired");
  }

  static addKm(vehicleId: string, km: number): void {
    const db = getDb();
    db.prepare("UPDATE vehicles SET total_km = total_km + ? WHERE id = ?").run(
      km,
      vehicleId,
    );
  }

  static getByRider(riderId: string): Vehicle[] {
    const db = getDb();
    return db
      .prepare(
        "SELECT * FROM vehicles WHERE rider_id = ? OR pending_rider_id = ? ORDER BY created_at DESC",
      )
      .all(riderId, riderId) as Vehicle[];
  }

  static getDistinctModels(): string[] {
    const db = getDb();
    const rows = db
      .prepare("SELECT DISTINCT model FROM vehicles ORDER BY model")
      .all() as { model: string }[];
    return rows.map((r) => r.model);
  }

  static getVehicleProfile(vehicleId: string): any | null {
    const db = getDb();
    const vehicle = this.getById(vehicleId);
    if (!vehicle) return null;

    const validRides = RideService.getCompletedSessions(
      true,
      undefined,
      vehicleId,
    );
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
    const alertTypes: { alert_type: string; count: number }[] = [];
    if (validSessionIds.length > 0) {
      const placeholders = validSessionIds.map(() => "?").join(",");
      const alertsResult = db
        .prepare(
          `SELECT COUNT(*) as count FROM risk_alerts WHERE ride_session_id IN (${placeholders})`,
        )
        .get(...validSessionIds) as { count: number };
      totalAlerts = alertsResult.count || 0;

      const alertTypeRows = db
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
      alertTypes.push(...alertTypeRows);
    }

    const alertHitRate =
      totalRides > 0
        ? Number(((totalAlerts / totalRides) * 100).toFixed(1))
        : 0;

    const riskStats = RecoveryService.getVehicleRiskStats(vehicleId);

    const maintenanceRecords =
      MaintenanceService.getRecordsByVehicle(vehicleId);
    const maintenanceAlerts = MaintenanceService.getAlerts(vehicleId, false);

    const healthRecords = HealthRecordService.getByVehicle(vehicleId, 10);

    const latestRecovery = RecoveryService.getLatestByVehicle(vehicleId);

    return {
      vehicle,
      ride_stats: {
        total_rides: totalRides,
        total_km: Number(totalKm.toFixed(2)),
        avg_ride_distance: Number(avgRideDistance.toFixed(2)),
        avg_heart_rate: Number(avgHr.toFixed(1)),
        avg_cadence: Number(avgCadence.toFixed(1)),
        avg_speed: Number(avgSpeed.toFixed(1)),
        night_rides: nightRides,
        night_rides_no_lights: nightRidesNoLights,
        total_alerts: totalAlerts,
        alert_hit_rate: alertHitRate,
        alert_types: alertTypes,
      },
      risk_stats: riskStats,
      maintenance: {
        records: maintenanceRecords,
        alerts: maintenanceAlerts,
      },
      recent_health_records: healthRecords,
      latest_recovery: latestRecovery ?? null,
    };
  }
}
