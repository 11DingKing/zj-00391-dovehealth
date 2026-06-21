import { v4 as uuidv4 } from "uuid";
import { getDb } from "../db";
import { MaintenanceRecord, MaintenanceAlert, Vehicle } from "../models/types";
import { VehicleService } from "./vehicleService";
import { RecoveryService } from "./recoveryService";

export interface CreateMaintenanceParams {
  vehicle_id: string;
  type: string;
  description?: string;
  performed_at?: string;
  next_due_date?: string;
  km_at_maintenance?: number;
  performed_by?: string;
}

export class MaintenanceService {
  static createRecord(params: CreateMaintenanceParams): MaintenanceRecord {
    const db = getDb();
    const vehicle = VehicleService.getById(params.vehicle_id);
    if (!vehicle) throw new Error("Vehicle not found");

    const id = uuidv4();
    const performedAt = params.performed_at ?? new Date().toISOString();

    let nextDueDate = params.next_due_date;
    if (!nextDueDate) {
      const nextDue = new Date(performedAt);
      nextDue.setDate(nextDue.getDate() + vehicle.maintenance_cycle_days);
      nextDueDate = nextDue.toISOString();
    }

    const kmAtMaintenance = params.km_at_maintenance ?? vehicle.total_km;

    db.prepare(
      `
      INSERT INTO maintenance_records (
        id, vehicle_id, type, description, performed_at,
        next_due_date, km_at_maintenance, performed_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `,
    ).run(
      id,
      params.vehicle_id,
      params.type,
      params.description ?? null,
      performedAt,
      nextDueDate,
      kmAtMaintenance,
      params.performed_by ?? null,
    );

    db.prepare(
      `
      UPDATE vehicles 
      SET last_maintenance_date = ?, next_maintenance_date = ?, updated_at = datetime('now')
      WHERE id = ?
    `,
    ).run(performedAt, nextDueDate, params.vehicle_id);

    this.resolveAlerts(params.vehicle_id);

    return this.getRecordById(id)!;
  }

  static getRecordById(id: string): MaintenanceRecord | undefined {
    const db = getDb();
    return db
      .prepare("SELECT * FROM maintenance_records WHERE id = ?")
      .get(id) as MaintenanceRecord | undefined;
  }

  static getRecordsByVehicle(vehicleId: string): MaintenanceRecord[] {
    const db = getDb();
    return db
      .prepare(
        `
      SELECT * FROM maintenance_records 
      WHERE vehicle_id = ? 
      ORDER BY performed_at DESC
    `,
      )
      .all(vehicleId) as MaintenanceRecord[];
  }

  static getRecordsByType(type: string): MaintenanceRecord[] {
    const db = getDb();
    return db
      .prepare(
        `
      SELECT * FROM maintenance_records 
      WHERE type = ? 
      ORDER BY performed_at DESC
    `,
      )
      .all(type) as MaintenanceRecord[];
  }

  static checkAndCreateAlerts(): MaintenanceAlert[] {
    const db = getDb();
    const vehicles = VehicleService.getAll();
    const newAlerts: MaintenanceAlert[] = [];

    for (const vehicle of vehicles) {
      if (vehicle.status === "retired" || !vehicle.next_maintenance_date)
        continue;

      const now = new Date();
      const dueDate = new Date(vehicle.next_maintenance_date);
      const daysDiff = Math.ceil(
        (dueDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24),
      );

      const existingAlert = db
        .prepare(
          `
        SELECT * FROM maintenance_alerts 
        WHERE vehicle_id = ? AND resolved = 0
      `,
        )
        .get(vehicle.id) as MaintenanceAlert | undefined;

      const vehicleRiskStats = RecoveryService.getVehicleRiskStats(vehicle.id);

      if (
        vehicleRiskStats &&
        vehicleRiskStats.needs_early_maintenance === 1 &&
        vehicleRiskStats.high_risk_rate >= 40
      ) {
        if (!existingAlert || existingAlert.alert_type !== "high_risk") {
          this.resolveAlerts(vehicle.id);
          const riskDetail = [
            vehicleRiskStats.high_risk_rides > 0
              ? `高风险骑行${vehicleRiskStats.high_risk_rides}次`
              : null,
            vehicleRiskStats.night_rides_no_lights > 0
              ? `夜骑未开灯${vehicleRiskStats.night_rides_no_lights}次`
              : null,
            vehicleRiskStats.high_hr_alerts > 0
              ? `高心率告警${vehicleRiskStats.high_hr_alerts}次`
              : null,
          ]
            .filter(Boolean)
            .join("，");

          const alert = this.createAlert(
            vehicle.id,
            "high_risk",
            `车辆 ${vehicle.model} (${vehicle.batch}) 因高风险骑行频繁（${riskDetail}），建议提前${vehicleRiskStats.original_maintenance_cycle - vehicleRiskStats.suggested_maintenance_cycle}天进行保养`,
            dueDate.toISOString(),
            Math.max(0, daysDiff),
          );
          newAlerts.push(alert);
          continue;
        }
      }

      if (daysDiff <= 7 && daysDiff > 0) {
        if (!existingAlert || existingAlert.alert_type !== "upcoming") {
          this.resolveAlerts(vehicle.id);
          const alert = this.createAlert(
            vehicle.id,
            "upcoming",
            `车辆 ${vehicle.model} (${vehicle.batch}) 将于 ${daysDiff} 天后到期保养`,
            vehicle.next_maintenance_date,
            -daysDiff,
          );
          newAlerts.push(alert);
        }
      } else if (daysDiff <= 0) {
        const daysOverdue = Math.abs(daysDiff);
        if (!existingAlert || existingAlert.alert_type !== "overdue") {
          this.resolveAlerts(vehicle.id);
          const alert = this.createAlert(
            vehicle.id,
            "overdue",
            `车辆 ${vehicle.model} (${vehicle.batch}) 已逾期 ${daysOverdue} 天未保养，请尽快安排保养`,
            vehicle.next_maintenance_date,
            daysOverdue,
          );
          newAlerts.push(alert);
        }
      }
    }

    return newAlerts;
  }

  private static createAlert(
    vehicleId: string,
    alertType: string,
    message: string,
    dueDate: string | null,
    daysOverdue: number | null,
  ): MaintenanceAlert {
    const db = getDb();
    const id = uuidv4();
    const now = new Date().toISOString();

    db.prepare(
      `
      INSERT INTO maintenance_alerts (
        id, vehicle_id, alert_type, message, due_date,
        days_overdue, triggered_at, resolved
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0)
    `,
    ).run(id, vehicleId, alertType, message, dueDate, daysOverdue, now);

    return db
      .prepare("SELECT * FROM maintenance_alerts WHERE id = ?")
      .get(id) as MaintenanceAlert;
  }

  static resolveAlerts(vehicleId: string): void {
    const db = getDb();
    db.prepare(
      "UPDATE maintenance_alerts SET resolved = 1 WHERE vehicle_id = ? AND resolved = 0",
    ).run(vehicleId);
  }

  static getAlerts(vehicleId?: string, resolved?: boolean): MaintenanceAlert[] {
    const db = getDb();
    let sql = "SELECT * FROM maintenance_alerts WHERE 1=1";
    const params: any[] = [];

    if (vehicleId) {
      sql += " AND vehicle_id = ?";
      params.push(vehicleId);
    }

    if (resolved !== undefined) {
      sql += " AND resolved = ?";
      params.push(resolved ? 1 : 0);
    }

    sql += " ORDER BY triggered_at DESC";
    return db.prepare(sql).all(...params) as MaintenanceAlert[];
  }

  static getOverdueVehicles(): Vehicle[] {
    const db = getDb();
    return db
      .prepare(
        `
      SELECT v.* FROM vehicles v
      WHERE v.status != 'retired'
        AND v.next_maintenance_date IS NOT NULL
        AND date(v.next_maintenance_date) < date('now')
      ORDER BY v.next_maintenance_date ASC
    `,
      )
      .all() as Vehicle[];
  }

  static getUpcomingMaintenance(days: number = 7): Vehicle[] {
    const db = getDb();
    return db
      .prepare(
        `
      SELECT v.* FROM vehicles v
      WHERE v.status != 'retired'
        AND v.next_maintenance_date IS NOT NULL
        AND date(v.next_maintenance_date) BETWEEN date('now') AND date('now', '+' || ? || ' days')
      ORDER BY v.next_maintenance_date ASC
    `,
      )
      .all(days) as Vehicle[];
  }
}
