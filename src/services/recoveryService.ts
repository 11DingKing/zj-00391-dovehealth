import { v4 as uuidv4 } from "uuid";
import { getDb } from "../db";
import {
  RideRecoverySuggestion,
  RideAnalysisScore,
  RecoveryLevel,
  NextRideSuggestion,
  RideSession,
  Rider,
  Vehicle,
  RiskAlert,
  VehicleRiskStats,
} from "../models/types";
import { RideService, MIN_VALID_RIDE_KM } from "./rideService";
import { RiderService } from "./riderService";
import { VehicleService } from "./vehicleService";
import { MaintenanceService } from "./maintenanceService";

export interface GenerateRecoveryParams {
  rider_id: string;
  vehicle_id?: string;
  lookback_days?: number;
  max_rides?: number;
}

export class RecoveryService {
  static generateRecoverySuggestion(
    params: GenerateRecoveryParams,
  ): RideRecoverySuggestion {
    const db = getDb();
    const lookbackDays = params.lookback_days ?? 14;
    const maxRides = params.max_rides ?? 5;

    const rider = RiderService.getById(params.rider_id);
    if (!rider) throw new Error("Rider not found");

    const rides = this.getRecentRidesForRider(
      params.rider_id,
      lookbackDays,
      maxRides,
    );

    if (rides.length === 0) {
      throw new Error("No recent rides found for analysis");
    }

    const latestRide = rides[0];
    const vehicleId = params.vehicle_id ?? latestRide.vehicle_id;
    const vehicle = VehicleService.getById(vehicleId);
    if (!vehicle) throw new Error("Vehicle not found");

    const vehicleRides = rides.filter((r) => r.vehicle_id === vehicleId);
    const alerts = RideService.getAllAlerts(params.rider_id, vehicleId);
    const recentAlerts = alerts.filter((a) => {
      const alertDate = new Date(a.triggered_at).getTime();
      const cutoff = Date.now() - lookbackDays * 24 * 60 * 60 * 1000;
      return alertDate > cutoff;
    });

    const scores = this.calculateAnalysisScores(
      rides,
      recentAlerts,
      rider,
      vehicle,
    );

    const highRiskRideCount = this.countHighRiskRides(rides, recentAlerts);
    const recoveryLevel = this.determineRecoveryLevel(scores.overall_score);
    const nextRideSuggestion = this.determineNextRideSuggestion(
      recoveryLevel,
      scores,
    );
    const nextRideDetail = this.generateNextRideDetail(
      nextRideSuggestion,
      scores,
      recoveryLevel,
    );

    const inspectionResult = this.checkVehicleInspectionNeed(
      vehicleRides,
      recentAlerts,
      highRiskRideCount,
      rides.length,
    );

    const maintenanceAdjustment = this.calculateMaintenanceAdjustment(
      highRiskRideCount,
      rides.length,
      vehicle.maintenance_cycle_days,
    );

    const recoveryTips = this.generateRecoveryTips(
      recoveryLevel,
      scores,
      highRiskRideCount,
    );

    const id = uuidv4();
    const now = new Date().toISOString();
    const analysisPeriodDays = this.calculateAnalysisPeriod(rides);

    db.prepare(
      `
      INSERT INTO ride_recovery_suggestions (
        id, rider_id, vehicle_id, latest_ride_session_id,
        analyzed_ride_count, analysis_period_days, recovery_level, scores,
        next_ride_suggestion, next_ride_suggestion_detail, needs_vehicle_inspection,
        vehicle_inspection_reason, high_risk_ride_count, maintenance_adjustment_days,
        recovery_tips, generated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    ).run(
      id,
      params.rider_id,
      vehicleId,
      latestRide.id,
      rides.length,
      analysisPeriodDays,
      recoveryLevel,
      JSON.stringify(scores),
      nextRideSuggestion,
      nextRideDetail,
      inspectionResult.needed ? 1 : 0,
      inspectionResult.reason,
      highRiskRideCount,
      maintenanceAdjustment,
      recoveryTips,
      now,
    );

    if (inspectionResult.needed) {
      this.createVehicleInspectionAlert(
        vehicleId,
        params.rider_id,
        latestRide.id,
        inspectionResult.reason!,
      );
    }

    if (maintenanceAdjustment > 0) {
      this.adjustMaintenanceSchedule(vehicleId, maintenanceAdjustment);
    }

    return this.getById(id)!;
  }

  private static getRecentRidesForRider(
    riderId: string,
    lookbackDays: number,
    maxRides: number,
  ): RideSession[] {
    const db = getDb();
    return db
      .prepare(
        `
      SELECT * FROM ride_sessions 
      WHERE rider_id = ? 
        AND status = 'completed'
        AND total_km >= ?
        AND start_time > datetime('now', '-' || ? || ' days')
      ORDER BY start_time DESC
      LIMIT ?
    `,
      )
      .all(riderId, MIN_VALID_RIDE_KM, lookbackDays, maxRides) as RideSession[];
  }

  private static calculateAnalysisScores(
    rides: RideSession[],
    alerts: RiskAlert[],
    rider: Rider,
    vehicle: Vehicle,
  ): RideAnalysisScore {
    const heartRateScore = this.calculateHeartRateScore(rides, alerts, rider);
    const cadenceScore = this.calculateCadenceScore(rides, alerts);
    const nightRideScore = this.calculateNightRideScore(rides, alerts);
    const routeIntensityScore = this.calculateRouteIntensityScore(rides);

    const weights = {
      heart_rate: 0.35,
      cadence: 0.2,
      night_ride: 0.2,
      route_intensity: 0.25,
    };

    const overallScore =
      heartRateScore * weights.heart_rate +
      cadenceScore * weights.cadence +
      nightRideScore * weights.night_ride +
      routeIntensityScore * weights.route_intensity;

    return {
      heart_rate_score: Math.round(heartRateScore),
      cadence_score: Math.round(cadenceScore),
      night_ride_score: Math.round(nightRideScore),
      route_intensity_score: Math.round(routeIntensityScore),
      overall_score: Math.round(overallScore),
    };
  }

  private static calculateHeartRateScore(
    rides: RideSession[],
    alerts: RiskAlert[],
    rider: Rider,
  ): number {
    if (rides.length === 0) return 100;

    let totalScore = 0;
    const maxHr = rider.max_heart_rate;
    const hrAlertCount = alerts.filter(
      (a) => a.alert_type === "high_heart_rate",
    ).length;

    for (const ride of rides) {
      if (ride.avg_heart_rate === 0) {
        totalScore += 80;
        continue;
      }

      const hrRatio = ride.avg_heart_rate / maxHr;
      let rideScore = 100;

      if (hrRatio > 0.9) {
        rideScore = 40;
      } else if (hrRatio > 0.8) {
        rideScore = 60;
      } else if (hrRatio > 0.7) {
        rideScore = 80;
      } else if (hrRatio > 0.5) {
        rideScore = 90;
      }

      totalScore += rideScore;
    }

    const avgRideScore = totalScore / rides.length;
    const alertPenalty = Math.min(hrAlertCount * 5, 30);

    return Math.max(0, Math.min(100, avgRideScore - alertPenalty));
  }

  private static calculateCadenceScore(
    rides: RideSession[],
    alerts: RiskAlert[],
  ): number {
    if (rides.length === 0) return 100;

    let totalScore = 0;
    const lowCadenceAlertCount = alerts.filter(
      (a) => a.alert_type === "low_cadence",
    ).length;

    for (const ride of rides) {
      if (ride.avg_cadence === 0) {
        totalScore += 80;
        continue;
      }

      let rideScore = 100;
      const cadence = ride.avg_cadence;

      if (cadence < 50 || cadence > 120) {
        rideScore = 50;
      } else if (cadence < 60 || cadence > 110) {
        rideScore = 70;
      } else if (cadence < 70 || cadence > 100) {
        rideScore = 85;
      } else if (cadence >= 80 && cadence <= 95) {
        rideScore = 100;
      } else {
        rideScore = 90;
      }

      totalScore += rideScore;
    }

    const avgRideScore = totalScore / rides.length;
    const alertPenalty = Math.min(lowCadenceAlertCount * 8, 25);

    return Math.max(0, Math.min(100, avgRideScore - alertPenalty));
  }

  private static calculateNightRideScore(
    rides: RideSession[],
    alerts: RiskAlert[],
  ): number {
    if (rides.length === 0) return 100;

    const nightRides = rides.filter((r) => r.is_night_ride === 1);
    const nightRidesNoLights = nightRides.filter((r) => r.lights_on === 0);
    const nightNoLightAlertCount = alerts.filter(
      (a) => a.alert_type === "night_ride_no_lights",
    ).length;

    if (nightRides.length === 0) return 100;

    let score = 100;

    const nightRideRatio = nightRides.length / rides.length;
    if (nightRideRatio > 0.6) {
      score -= 25;
    } else if (nightRideRatio > 0.4) {
      score -= 15;
    } else if (nightRideRatio > 0.2) {
      score -= 8;
    }

    const noLightRatio =
      nightRides.length > 0 ? nightRidesNoLights.length / nightRides.length : 0;
    if (noLightRatio > 0.5) {
      score -= 35;
    } else if (noLightRatio > 0.3) {
      score -= 25;
    } else if (noLightRatio > 0.1) {
      score -= 15;
    } else if (noLightRatio > 0) {
      score -= 5;
    }

    score -= nightNoLightAlertCount * 10;

    return Math.max(0, Math.min(100, score));
  }

  private static calculateRouteIntensityScore(rides: RideSession[]): number {
    if (rides.length === 0) return 100;

    let totalScore = 0;

    for (const ride of rides) {
      const distance = ride.total_km;
      const avgSpeed = ride.avg_speed;

      let distanceScore = 100;
      if (distance > 100) {
        distanceScore = 50;
      } else if (distance > 70) {
        distanceScore = 65;
      } else if (distance > 50) {
        distanceScore = 80;
      } else if (distance > 30) {
        distanceScore = 90;
      }

      let speedScore = 100;
      if (avgSpeed > 35) {
        speedScore = 60;
      } else if (avgSpeed > 28) {
        speedScore = 75;
      } else if (avgSpeed > 22) {
        speedScore = 90;
      }

      const combinedScore = distanceScore * 0.6 + speedScore * 0.4;
      totalScore += combinedScore;
    }

    const avgRideScore = totalScore / rides.length;

    const rideFrequency = rides.length / 14;
    let frequencyPenalty = 0;
    if (rideFrequency > 0.6) {
      frequencyPenalty = 15;
    } else if (rideFrequency > 0.4) {
      frequencyPenalty = 8;
    }

    return Math.max(0, Math.min(100, avgRideScore - frequencyPenalty));
  }

  private static countHighRiskRides(
    rides: RideSession[],
    alerts: RiskAlert[],
  ): number {
    let highRiskCount = 0;

    for (const ride of rides) {
      const rideAlerts = alerts.filter((a) => a.ride_session_id === ride.id);
      const dangerAlerts = rideAlerts.filter((a) => a.severity === "danger");
      const warningAlerts = rideAlerts.filter((a) => a.severity === "warning");

      if (dangerAlerts.length >= 1 || warningAlerts.length >= 3) {
        highRiskCount++;
      } else if (ride.is_night_ride === 1 && ride.lights_on === 0) {
        highRiskCount++;
      } else if (ride.avg_speed > 35 || ride.total_km > 80) {
        highRiskCount++;
      }
    }

    return highRiskCount;
  }

  private static determineRecoveryLevel(overallScore: number): RecoveryLevel {
    if (overallScore >= 85) return "excellent";
    if (overallScore >= 70) return "good";
    if (overallScore >= 55) return "fair";
    if (overallScore >= 40) return "poor";
    return "critical";
  }

  private static determineNextRideSuggestion(
    recoveryLevel: RecoveryLevel,
    scores: RideAnalysisScore,
  ): NextRideSuggestion {
    if (recoveryLevel === "critical") return "medical_consult";
    if (recoveryLevel === "poor") return "complete_rest";
    if (recoveryLevel === "fair") return "active_recovery";
    if (scores.route_intensity_score < 60 || scores.heart_rate_score < 60) {
      return "reduced_intensity";
    }
    return "normal_riding";
  }

  private static generateNextRideDetail(
    suggestion: NextRideSuggestion,
    scores: RideAnalysisScore,
    recoveryLevel: RecoveryLevel,
  ): string {
    const details: Record<NextRideSuggestion, string> = {
      normal_riding:
        "身体状态良好，可以按计划进行正常骑行。建议保持当前骑行强度，注意补充水分和电解质。",
      reduced_intensity:
        "近期骑行强度较高，建议下次骑行降低强度。可以选择平路休闲骑行，距离控制在30公里以内，平均速度不超过25km/h。",
      active_recovery:
        "身体需要恢复，建议进行主动恢复骑行。选择平缓路线，骑行时间控制在1小时内，以轻松踩踏为主，心率不超过最大心率的60%。",
      complete_rest:
        "身体疲劳度较高，建议完全休息1-2天。可以进行轻度拉伸或散步，避免任何高强度运动，保证充足睡眠。",
      medical_consult:
        "警告：身体状态异常，可能存在过度疲劳或健康风险。建议立即停止骑行，咨询医生或专业运动康复师，进行全面身体检查。",
    };

    let detail = details[suggestion];

    if (scores.heart_rate_score < 70) {
      detail +=
        " 特别注意：近期心率偏高，骑行时请密切关注心率变化，避免进入高心率区间。";
    }
    if (scores.night_ride_score < 70) {
      detail +=
        " 特别注意：近期夜骑频次较高或存在安全隐患，建议减少夜骑，如需夜骑务必开启车灯并佩戴反光装备。";
    }
    if (scores.cadence_score < 70) {
      detail +=
        " 特别注意：踏频效率偏低，建议调整档位，保持80-95rpm的高效踏频区间。";
    }

    return detail;
  }

  private static checkVehicleInspectionNeed(
    rides: RideSession[],
    alerts: RiskAlert[],
    highRiskRideCount: number,
    totalRides: number,
  ): { needed: boolean; reason: string | null } {
    if (totalRides === 0) return { needed: false, reason: null };

    const highRiskRatio = highRiskRideCount / totalRides;
    const reasons: string[] = [];

    if (highRiskRatio >= 0.6) {
      reasons.push("高风险骑行比例超过60%");
    } else if (highRiskRideCount >= 3) {
      reasons.push(`近期${highRiskRideCount}次高风险骑行`);
    }

    const speedAlerts = alerts.filter((a) => a.alert_type === "speed_exceed");
    if (speedAlerts.length >= 3) {
      reasons.push("多次超速提醒，建议检查刹车系统");
    }

    const nightNoLights = rides.filter(
      (r) => r.is_night_ride === 1 && r.lights_on === 0,
    );
    if (nightNoLights.length >= 2) {
      reasons.push("多次夜骑未开灯，建议检查车灯和电池");
    }

    const highSpeedRides = rides.filter((r) => r.avg_speed > 30);
    if (highSpeedRides.length >= 3) {
      reasons.push("多次高速骑行，建议检查轮胎磨损和刹车性能");
    }

    const longDistanceRides = rides.filter((r) => r.total_km > 60);
    if (longDistanceRides.length >= 2) {
      reasons.push("多次长距离骑行，建议检查传动系统和链条");
    }

    if (reasons.length > 0) {
      return { needed: true, reason: reasons.join("；") };
    }

    return { needed: false, reason: null };
  }

  private static calculateMaintenanceAdjustment(
    highRiskRideCount: number,
    totalRides: number,
    originalCycleDays: number,
  ): number {
    if (totalRides === 0 || highRiskRideCount === 0) return 0;

    const highRiskRatio = highRiskRideCount / totalRides;
    let adjustmentDays = 0;

    if (highRiskRatio >= 0.6) {
      adjustmentDays = Math.floor(originalCycleDays * 0.3);
    } else if (highRiskRatio >= 0.4) {
      adjustmentDays = Math.floor(originalCycleDays * 0.2);
    } else if (highRiskRatio >= 0.2) {
      adjustmentDays = Math.floor(originalCycleDays * 0.1);
    }

    return Math.min(adjustmentDays, 30);
  }

  private static adjustMaintenanceSchedule(
    vehicleId: string,
    adjustmentDays: number,
  ): void {
    const db = getDb();
    const vehicle = VehicleService.getById(vehicleId);
    if (!vehicle || !vehicle.next_maintenance_date) return;

    const originalDueDate = new Date(vehicle.next_maintenance_date);
    const adjustedDueDate = new Date(originalDueDate);
    adjustedDueDate.setDate(adjustedDueDate.getDate() - adjustmentDays);

    db.prepare(
      `
      UPDATE vehicles 
      SET next_maintenance_date = ?, updated_at = datetime('now')
      WHERE id = ?
    `,
    ).run(adjustedDueDate.toISOString(), vehicleId);

    MaintenanceService.resolveAlerts(vehicleId);
  }

  private static createVehicleInspectionAlert(
    vehicleId: string,
    riderId: string,
    sessionId: string,
    reason: string,
  ): void {
    RideService.createAlert(
      sessionId,
      riderId,
      vehicleId,
      "fatigue_ride",
      "warning",
      `车辆需要检查：${reason}，建议尽快进行车辆检查保养`,
    );
  }

  private static generateRecoveryTips(
    recoveryLevel: RecoveryLevel,
    scores: RideAnalysisScore,
    highRiskRideCount: number,
  ): string {
    const tips: string[] = [];

    const levelTips: Record<RecoveryLevel, string[]> = {
      excellent: ["继续保持规律的骑行习惯", "注意均衡饮食和充足睡眠"],
      good: ["骑行前做好热身运动", "骑行后进行适当拉伸放松"],
      fair: [
        "增加蛋白质摄入，促进肌肉恢复",
        "保证每天7-8小时睡眠",
        "可以考虑使用泡沫轴放松肌肉",
      ],
      poor: [
        "建议补充支链氨基酸(BCAA)促进恢复",
        "避免熬夜和饮酒",
        "可进行冷热水交替淋浴促进血液循环",
      ],
      critical: [
        "立即停止高强度运动",
        "尽快就医进行身体检查",
        "注意观察身体状况，如有不适及时就医",
      ],
    };

    tips.push(...levelTips[recoveryLevel]);

    if (scores.heart_rate_score < 70) {
      tips.push("建议进行心率变异性(HRV)训练，提高心肺功能");
    }
    if (scores.cadence_score < 70) {
      tips.push("建议进行踏频训练，使用锁鞋提高踩踏效率");
    }
    if (scores.night_ride_score < 70) {
      tips.push("夜骑请务必开启前后车灯，佩戴反光背心和头盔");
    }
    if (highRiskRideCount > 0) {
      tips.push("注意控制骑行速度，遵守交通规则，安全第一");
    }

    return tips.join("；");
  }

  private static calculateAnalysisPeriod(rides: RideSession[]): number {
    if (rides.length <= 1) return 1;
    const oldestRide = rides[rides.length - 1];
    const newestRide = rides[0];
    const days = Math.ceil(
      (new Date(newestRide.start_time).getTime() -
        new Date(oldestRide.start_time).getTime()) /
        (1000 * 60 * 60 * 24),
    );
    return Math.max(1, days);
  }

  static getById(id: string): RideRecoverySuggestion | undefined {
    const db = getDb();
    return db
      .prepare("SELECT * FROM ride_recovery_suggestions WHERE id = ?")
      .get(id) as RideRecoverySuggestion | undefined;
  }

  static getLatestByRider(riderId: string): RideRecoverySuggestion | undefined {
    const db = getDb();
    return db
      .prepare(
        `
      SELECT * FROM ride_recovery_suggestions 
      WHERE rider_id = ? 
      ORDER BY generated_at DESC 
      LIMIT 1
    `,
      )
      .get(riderId) as RideRecoverySuggestion | undefined;
  }

  static getLatestByVehicle(
    vehicleId: string,
  ): RideRecoverySuggestion | undefined {
    const db = getDb();
    return db
      .prepare(
        `
      SELECT * FROM ride_recovery_suggestions 
      WHERE vehicle_id = ? 
      ORDER BY generated_at DESC 
      LIMIT 1
    `,
      )
      .get(vehicleId) as RideRecoverySuggestion | undefined;
  }

  static getByRider(riderId: string, limit?: number): RideRecoverySuggestion[] {
    const db = getDb();
    let sql =
      "SELECT * FROM ride_recovery_suggestions WHERE rider_id = ? ORDER BY generated_at DESC";
    const params: any[] = [riderId];

    if (limit) {
      sql += " LIMIT ?";
      params.push(limit);
    }

    return db.prepare(sql).all(...params) as RideRecoverySuggestion[];
  }

  static getVehicleRiskStats(vehicleId: string): VehicleRiskStats | null {
    const db = getDb();
    const vehicle = VehicleService.getById(vehicleId);
    if (!vehicle) return null;

    const validRides = RideService.getCompletedSessions(
      true,
      undefined,
      vehicleId,
    );
    const lookbackDays = 30;
    const cutoffTime = Date.now() - lookbackDays * 24 * 60 * 60 * 1000;
    const recentRides = validRides.filter(
      (r) => new Date(r.start_time).getTime() > cutoffTime,
    );
    const recentSessionIds = recentRides.map((r) => r.id);

    let recentAlerts: RiskAlert[] = [];
    if (recentSessionIds.length > 0) {
      const placeholders = recentSessionIds.map(() => "?").join(",");
      recentAlerts = db
        .prepare(
          `
        SELECT * FROM risk_alerts 
        WHERE ride_session_id IN (${placeholders})
      `,
        )
        .all(...recentSessionIds) as RiskAlert[];
    }

    const totalRides = recentRides.length;
    const nightRides = recentRides.filter((r) => r.is_night_ride === 1).length;
    const nightRidesNoLights = recentRides.filter(
      (r) => r.is_night_ride === 1 && r.lights_on === 0,
    ).length;
    const highHrAlerts = recentAlerts.filter(
      (a) => a.alert_type === "high_heart_rate",
    ).length;

    const highRiskRides = this.countHighRiskRides(recentRides, recentAlerts);
    const highRiskRate =
      totalRides > 0
        ? Number(((highRiskRides / totalRides) * 100).toFixed(1))
        : 0;

    const rider =
      recentRides.length > 0
        ? RiderService.getById(recentRides[0].rider_id)
        : null;

    const avgIntensityScore =
      recentRides.length > 0
        ? this.calculateRouteIntensityScore(recentRides)
        : 100;

    const maintenanceAdjustment = this.calculateMaintenanceAdjustment(
      highRiskRides,
      totalRides,
      vehicle.maintenance_cycle_days,
    );
    const suggestedCycle = Math.max(
      30,
      vehicle.maintenance_cycle_days - maintenanceAdjustment,
    );
    const needsEarlyMaintenance = maintenanceAdjustment > 0 ? 1 : 0;

    return {
      vehicle_id: vehicleId,
      model: vehicle.model,
      total_rides: totalRides,
      high_risk_rides: highRiskRides,
      high_risk_rate: highRiskRate,
      night_rides: nightRides,
      night_rides_no_lights: nightRidesNoLights,
      high_hr_alerts: highHrAlerts,
      avg_intensity_score: Math.round(avgIntensityScore),
      suggested_maintenance_cycle: suggestedCycle,
      original_maintenance_cycle: vehicle.maintenance_cycle_days,
      needs_early_maintenance: needsEarlyMaintenance,
    };
  }

  static generateForAllVehicles(): VehicleRiskStats[] {
    const vehicles = VehicleService.getAll().filter(
      (v) => v.status !== "retired",
    );
    const stats: VehicleRiskStats[] = [];

    for (const vehicle of vehicles) {
      const vehicleStats = this.getVehicleRiskStats(vehicle.id);
      if (vehicleStats) {
        stats.push(vehicleStats);
      }
    }

    return stats.sort((a, b) => b.high_risk_rate - a.high_risk_rate);
  }
}
