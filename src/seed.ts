import { initDb, getDb } from "./db";
import { VehicleService } from "./services/vehicleService";
import { RiderService } from "./services/riderService";
import { RideService } from "./services/rideService";
import { MaintenanceService } from "./services/maintenanceService";
import { HealthRecordService } from "./services/healthRecordService";

function generateHeartRate(base: number, variance: number): number {
  return Math.round(base + (Math.random() - 0.5) * variance * 2);
}

function generateCadence(base: number, variance: number): number {
  return Math.round(base + (Math.random() - 0.5) * variance * 2);
}

function generateSpeed(base: number, variance: number): number {
  return Number((base + (Math.random() - 0.5) * variance * 2).toFixed(1));
}

async function seed() {
  console.log("初始化数据库...");
  initDb();
  const db = getDb();

  console.log("清空现有数据...");
  db.exec(`
    DELETE FROM maintenance_alerts;
    DELETE FROM maintenance_records;
    DELETE FROM risk_alerts;
    DELETE FROM health_records;
    DELETE FROM ride_data_points;
    DELETE FROM ride_sessions;
    DELETE FROM riders;
    DELETE FROM vehicles;
  `);

  console.log("创建车辆...");
  const vehicle1 = VehicleService.create({
    model: "Pigeon Pro X1",
    batch: "FG2024-001",
    frame_material: "carbon",
    sensor_devices: "心率带,踏频器,速度传感器,GPS定位,车灯传感器",
    maintenance_cycle_days: 90,
  });

  const vehicle2 = VehicleService.create({
    model: "Pigeon Pro X1",
    batch: "FG2024-002",
    frame_material: "carbon",
    sensor_devices: "心率带,踏频器,速度传感器,GPS定位,车灯传感器",
    maintenance_cycle_days: 90,
  });

  const vehicle3 = VehicleService.create({
    model: "Pigeon Air S2",
    batch: "FG2024-003",
    frame_material: "aluminum",
    sensor_devices: "心率带,踏频器,速度传感器,GPS定位",
    maintenance_cycle_days: 120,
  });

  const vehicle4 = VehicleService.create({
    model: "Pigeon Air S2",
    batch: "FG2024-004",
    frame_material: "aluminum",
    sensor_devices: "心率带,踏频器,速度传感器,GPS定位",
    maintenance_cycle_days: 120,
  });

  const vehicle5 = VehicleService.create({
    model: "Pigeon Ultra R1",
    batch: "FG2024-005",
    frame_material: "titanium",
    sensor_devices: "心率带,踏频器,速度传感器,GPS定位,车灯传感器,功率计",
    maintenance_cycle_days: 60,
  });

  console.log("创建骑手...");
  const rider1 = RiderService.create({
    name: "张明",
    phone: "13800138001",
    age: 32,
    gender: "male",
    max_heart_rate: 188,
    resting_heart_rate: 62,
  });

  const rider2 = RiderService.create({
    name: "李雪",
    phone: "13800138002",
    age: 28,
    gender: "female",
    max_heart_rate: 192,
    resting_heart_rate: 68,
  });

  const rider3 = RiderService.create({
    name: "王浩",
    phone: "13800138003",
    age: 45,
    gender: "male",
    max_heart_rate: 175,
    resting_heart_rate: 72,
  });

  console.log("绑定车辆...");
  VehicleService.bindRider(vehicle1.id, rider1.id);
  VehicleService.bindRider(vehicle3.id, rider2.id);
  VehicleService.bindRider(vehicle5.id, rider3.id);

  console.log("创建骑行记录...");

  console.log("  骑行1: 张明 - 晨间骑行（正常）");
  {
    const startTime = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    startTime.setHours(7, 0, 0, 0);

    db.prepare(
      `
      INSERT INTO ride_sessions (
        id, vehicle_id, rider_id, start_time, is_night_ride, lights_on, status
      ) VALUES (?, ?, ?, ?, 0, 1, 'completed')
    `,
    ).run("ride-001", vehicle1.id, rider1.id, startTime.toISOString());

    const durationMinutes = 45;
    const intervalSeconds = 30;
    const points = Math.floor((durationMinutes * 60) / intervalSeconds);

    for (let i = 0; i < points; i++) {
      const ts = new Date(startTime.getTime() + i * intervalSeconds * 1000);
      const progress = i / points;
      const hrBase = 120 + Math.sin(progress * Math.PI) * 30;
      const cadBase = 85 + Math.sin(progress * Math.PI * 0.8) * 10;
      const speedBase = 25 + Math.sin(progress * Math.PI * 0.6) * 8;

      db.prepare(
        `
        INSERT INTO ride_data_points (
          id, session_id, timestamp, heart_rate, cadence, speed
        ) VALUES (?, ?, ?, ?, ?, ?)
      `,
      ).run(
        `dp-r1-${i}`,
        "ride-001",
        ts.toISOString(),
        generateHeartRate(hrBase, 8),
        generateCadence(cadBase, 5),
        generateSpeed(speedBase, 3),
      );
    }

    const endTime = new Date(startTime.getTime() + durationMinutes * 60 * 1000);
    const totalKm = 18.5;

    db.prepare(
      `
      UPDATE ride_sessions 
      SET end_time = ?, total_km = ?, avg_speed = ?, avg_heart_rate = ?, avg_cadence = ?
      WHERE id = ?
    `,
    ).run(endTime.toISOString(), totalKm, 24.7, 138, 88, "ride-001");

    VehicleService.addKm(vehicle1.id, totalKm);
    HealthRecordService.createFromRide("ride-001");
  }

  console.log("  骑行2: 张明 - 高强度间歇训练（高心率风险）");
  {
    const startTime = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
    startTime.setHours(18, 30, 0, 0);

    db.prepare(
      `
      INSERT INTO ride_sessions (
        id, vehicle_id, rider_id, start_time, is_night_ride, lights_on, status
      ) VALUES (?, ?, ?, ?, 0, 1, 'completed')
    `,
    ).run("ride-002", vehicle1.id, rider1.id, startTime.toISOString());

    const durationMinutes = 60;
    const intervalSeconds = 10;
    const points = Math.floor((durationMinutes * 60) / intervalSeconds);

    for (let i = 0; i < points; i++) {
      const ts = new Date(startTime.getTime() + i * intervalSeconds * 1000);
      const minute = (i * intervalSeconds) / 60;

      let hrBase: number;
      let cadBase: number;
      let speedBase: number;

      if (minute < 10) {
        hrBase = 110 + minute * 5;
        cadBase = 75 + minute;
        speedBase = 20 + minute;
      } else if (minute < 20) {
        hrBase = 175;
        cadBase = 100;
        speedBase = 35;
      } else if (minute < 30) {
        hrBase = 130;
        cadBase = 80;
        speedBase = 22;
      } else if (minute < 40) {
        hrBase = 178;
        cadBase = 105;
        speedBase = 38;
      } else if (minute < 50) {
        hrBase = 125;
        cadBase = 78;
        speedBase = 20;
      } else {
        hrBase = 150 - (minute - 50) * 5;
        cadBase = 85 - (minute - 50) * 2;
        speedBase = 25 - (minute - 50);
      }

      db.prepare(
        `
        INSERT INTO ride_data_points (
          id, session_id, timestamp, heart_rate, cadence, speed
        ) VALUES (?, ?, ?, ?, ?, ?)
      `,
      ).run(
        `dp-r2-${i}`,
        "ride-002",
        ts.toISOString(),
        generateHeartRate(hrBase, 5),
        generateCadence(cadBase, 4),
        generateSpeed(speedBase, 2),
      );
    }

    const endTime = new Date(startTime.getTime() + durationMinutes * 60 * 1000);
    const totalKm = 28.3;

    db.prepare(
      `
      UPDATE ride_sessions 
      SET end_time = ?, total_km = ?, avg_speed = ?, avg_heart_rate = ?, avg_cadence = ?
      WHERE id = ?
    `,
    ).run(endTime.toISOString(), totalKm, 28.3, 148, 92, "ride-002");

    VehicleService.addKm(vehicle1.id, totalKm);
    HealthRecordService.createFromRide("ride-002");

    RideService.createAlert(
      "ride-002",
      rider1.id,
      vehicle1.id,
      "high_heart_rate",
      "danger",
      "连续高心率警告：心率持续在最大心率的 90% 以上，建议减速休息",
    );
  }

  console.log("  骑行3: 李雪 - 休闲骑行（低踏频）");
  {
    const startTime = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
    startTime.setHours(10, 0, 0, 0);

    db.prepare(
      `
      INSERT INTO ride_sessions (
        id, vehicle_id, rider_id, start_time, is_night_ride, lights_on, status
      ) VALUES (?, ?, ?, ?, 0, 1, 'completed')
    `,
    ).run("ride-003", vehicle3.id, rider2.id, startTime.toISOString());

    const durationMinutes = 90;
    const intervalSeconds = 30;
    const points = Math.floor((durationMinutes * 60) / intervalSeconds);

    for (let i = 0; i < points; i++) {
      const ts = new Date(startTime.getTime() + i * intervalSeconds * 1000);

      db.prepare(
        `
        INSERT INTO ride_data_points (
          id, session_id, timestamp, heart_rate, cadence, speed
        ) VALUES (?, ?, ?, ?, ?, ?)
      `,
      ).run(
        `dp-r3-${i}`,
        "ride-003",
        ts.toISOString(),
        generateHeartRate(115, 10),
        generateCadence(45, 8),
        generateSpeed(15, 3),
      );
    }

    const endTime = new Date(startTime.getTime() + durationMinutes * 60 * 1000);
    const totalKm = 22.1;

    db.prepare(
      `
      UPDATE ride_sessions 
      SET end_time = ?, total_km = ?, avg_speed = ?, avg_heart_rate = ?, avg_cadence = ?
      WHERE id = ?
    `,
    ).run(endTime.toISOString(), totalKm, 14.7, 116, 46, "ride-003");

    VehicleService.addKm(vehicle3.id, totalKm);
    HealthRecordService.createFromRide("ride-003");

    RideService.createAlert(
      "ride-003",
      rider2.id,
      vehicle3.id,
      "low_cadence",
      "warning",
      "长时间低踏频提醒：平均踏频偏低，建议升档以保持高效踩踏",
    );
  }

  console.log("  骑行4: 李雪 - 夜骑未开灯（安全风险）");
  {
    const startTime = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    startTime.setHours(21, 0, 0, 0);

    db.prepare(
      `
      INSERT INTO ride_sessions (
        id, vehicle_id, rider_id, start_time, is_night_ride, lights_on, status
      ) VALUES (?, ?, ?, ?, 1, 0, 'completed')
    `,
    ).run("ride-004", vehicle3.id, rider2.id, startTime.toISOString());

    const durationMinutes = 40;
    const intervalSeconds = 20;
    const points = Math.floor((durationMinutes * 60) / intervalSeconds);

    for (let i = 0; i < points; i++) {
      const ts = new Date(startTime.getTime() + i * intervalSeconds * 1000);
      const progress = i / points;
      const hrBase = 130 + Math.sin(progress * Math.PI) * 20;

      db.prepare(
        `
        INSERT INTO ride_data_points (
          id, session_id, timestamp, heart_rate, cadence, speed
        ) VALUES (?, ?, ?, ?, ?, ?)
      `,
      ).run(
        `dp-r4-${i}`,
        "ride-004",
        ts.toISOString(),
        generateHeartRate(hrBase, 7),
        generateCadence(78, 6),
        generateSpeed(20, 4),
      );
    }

    const endTime = new Date(startTime.getTime() + durationMinutes * 60 * 1000);
    const totalKm = 13.2;

    db.prepare(
      `
      UPDATE ride_sessions 
      SET end_time = ?, total_km = ?, avg_speed = ?, avg_heart_rate = ?, avg_cadence = ?
      WHERE id = ?
    `,
    ).run(endTime.toISOString(), totalKm, 19.8, 142, 79, "ride-004");

    VehicleService.addKm(vehicle3.id, totalKm);
    HealthRecordService.createFromRide("ride-004");

    RideService.createAlert(
      "ride-004",
      rider2.id,
      vehicle3.id,
      "night_ride_no_lights",
      "warning",
      "夜骑未开灯，存在安全隐患，请立即开启车灯",
    );
  }

  console.log("  骑行5: 王浩 - 长距离骑行");
  {
    const startTime = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000);
    startTime.setHours(6, 30, 0, 0);

    db.prepare(
      `
      INSERT INTO ride_sessions (
        id, vehicle_id, rider_id, start_time, is_night_ride, lights_on, status
      ) VALUES (?, ?, ?, ?, 0, 1, 'completed')
    `,
    ).run("ride-005", vehicle5.id, rider3.id, startTime.toISOString());

    const durationMinutes = 180;
    const intervalSeconds = 60;
    const points = Math.floor((durationMinutes * 60) / intervalSeconds);

    for (let i = 0; i < points; i++) {
      const ts = new Date(startTime.getTime() + i * intervalSeconds * 1000);
      const progress = i / points;
      const hrBase = 125 + Math.sin(progress * Math.PI) * 15;
      const speedBase = 28 + Math.sin(progress * Math.PI * 0.5) * 6;

      db.prepare(
        `
        INSERT INTO ride_data_points (
          id, session_id, timestamp, heart_rate, cadence, speed
        ) VALUES (?, ?, ?, ?, ?, ?)
      `,
      ).run(
        `dp-r5-${i}`,
        "ride-005",
        ts.toISOString(),
        generateHeartRate(hrBase, 6),
        generateCadence(90, 5),
        generateSpeed(speedBase, 3),
      );
    }

    const endTime = new Date(startTime.getTime() + durationMinutes * 60 * 1000);
    const totalKm = 78.5;

    db.prepare(
      `
      UPDATE ride_sessions 
      SET end_time = ?, total_km = ?, avg_speed = ?, avg_heart_rate = ?, avg_cadence = ?
      WHERE id = ?
    `,
    ).run(endTime.toISOString(), totalKm, 26.2, 132, 91, "ride-005");

    VehicleService.addKm(vehicle5.id, totalKm);
    HealthRecordService.createFromRide("ride-005");
  }

  console.log("  骑行6: 王浩 - 通勤骑行");
  {
    const startTime = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000);
    startTime.setHours(8, 0, 0, 0);

    db.prepare(
      `
      INSERT INTO ride_sessions (
        id, vehicle_id, rider_id, start_time, is_night_ride, lights_on, status
      ) VALUES (?, ?, ?, ?, 0, 1, 'completed')
    `,
    ).run("ride-006", vehicle5.id, rider3.id, startTime.toISOString());

    const durationMinutes = 35;
    const intervalSeconds = 15;
    const points = Math.floor((durationMinutes * 60) / intervalSeconds);

    for (let i = 0; i < points; i++) {
      const ts = new Date(startTime.getTime() + i * intervalSeconds * 1000);

      db.prepare(
        `
        INSERT INTO ride_data_points (
          id, session_id, timestamp, heart_rate, cadence, speed
        ) VALUES (?, ?, ?, ?, ?, ?)
      `,
      ).run(
        `dp-r6-${i}`,
        "ride-006",
        ts.toISOString(),
        generateHeartRate(118, 8),
        generateCadence(75, 5),
        generateSpeed(18, 4),
      );
    }

    const endTime = new Date(startTime.getTime() + durationMinutes * 60 * 1000);
    const totalKm = 10.5;

    db.prepare(
      `
      UPDATE ride_sessions 
      SET end_time = ?, total_km = ?, avg_speed = ?, avg_heart_rate = ?, avg_cadence = ?
      WHERE id = ?
    `,
    ).run(endTime.toISOString(), totalKm, 18.0, 119, 76, "ride-006");

    VehicleService.addKm(vehicle5.id, totalKm);
    HealthRecordService.createFromRide("ride-006");
  }

  console.log("创建保养记录...");
  const pastDate = new Date();
  pastDate.setDate(pastDate.getDate() - 100);

  MaintenanceService.createRecord({
    vehicle_id: vehicle1.id,
    type: "regular",
    description: "常规保养：链条清洁润滑、刹车调整、胎压检查",
    performed_at: pastDate.toISOString(),
    performed_by: "飞鸽售后中心",
  });

  const overdueDate = new Date();
  overdueDate.setDate(overdueDate.getDate() - 15);
  db.prepare(
    `
    UPDATE vehicles 
    SET next_maintenance_date = ?, updated_at = datetime('now')
    WHERE id = ?
  `,
  ).run(overdueDate.toISOString(), vehicle3.id);

  console.log("检查保养提醒...");
  MaintenanceService.checkAndCreateAlerts();

  console.log("\n=== 种子数据创建完成 ===");
  console.log(`车辆: 5 辆`);
  console.log(`骑手: 3 名`);
  console.log(`骑行记录: 6 次`);
  console.log(`健康档案: 6 份`);
  console.log(`风险提醒: 3 条`);
  console.log(`保养记录: 1 条`);

  const alerts = MaintenanceService.getAlerts(undefined, false);
  console.log(`未解决保养提醒: ${alerts.length} 条`);
}

seed().catch(console.error);
